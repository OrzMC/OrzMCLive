import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { parseProgressBlock } from '../src/progress.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const skip = !hasFfmpeg && 'ffmpeg not installed';

/**
 * Proves the parser matches real ffmpeg `-progress pipe:1` output. Nothing is pushed anywhere:
 * the encoder writes to the null muxer.
 */
test('parses real ffmpeg progress output from a local encode', { skip, timeout: 60000 }, async () => {
  const child = spawn('ffmpeg', [
    '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error',
    '-re', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10',
    '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-progress', 'pipe:1', '-f', 'null', '-',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise((resolvePromise) => child.on('close', resolvePromise));

  assert.equal(code, 0, stderr);
  const blocks = stdout
    .split(/(?=^frame=)/m)
    .map((block) => block.trim())
    .filter((block) => block.startsWith('frame='))
    .map((block) => parseProgressBlock(block));

  const dump = () => `blocks=${JSON.stringify(blocks)}\nstdout=${JSON.stringify(stdout.slice(0, 800))}\nstderr=${stderr.slice(-400)}`;
  assert.ok(blocks.length >= 2, `expected at least 2 progress blocks, got ${blocks.length}\n${dump()}`);
  assert.ok(blocks.at(-1).frame > blocks[0].frame, `frame counter should advance\n${dump()}`);

  // out_time_us is present in every supported ffmpeg major, but the very first block may be 0 on
  // slower runners, so only require present values and a non-regressing tail.
  const timings = blocks.map((sample) => sample.outTimeMs).filter((value) => typeof value === 'number');
  assert.ok(timings.length >= 2, `progress blocks should carry out_time_us\n${dump()}`);
  const tail = timings.slice(-2);
  assert.ok(tail[1] >= tail[0], `output clock should not go backwards: ${JSON.stringify(timings)}\n${dump()}`);
  const frames = blocks.map((sample) => sample.frame).filter((value) => typeof value === 'number');
  assert.equal(frames.length, blocks.length, `every block should carry a frame counter\n${dump()}`);
});
