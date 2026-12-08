import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probeStream } from '../src/ffprobe.js';
import { evaluateViewer } from '../src/evaluate.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const hasFfprobe = spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0;
const skip = !(hasFfmpeg && hasFfprobe) && 'ffmpeg/ffprobe not installed';

test('reads a locally generated clip and judges it healthy', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orzmc-viewer-'));
  const file = join(dir, 'clip.mp4');
  try {
    const generated = spawnSync('ffmpeg', [
      '-nostdin', '-hide_banner', '-v', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=30',
      '-t', '1', '-pix_fmt', 'yuv420p', file,
    ], { timeout: 60000 });
    assert.equal(generated.status, 0, String(generated.stderr));

    const result = await probeStream({ url: file, windowSeconds: 1 });
    assert.equal(result.reachable, true, JSON.stringify(result));
    assert.equal(result.codec, 'h264');
    assert.ok(result.framesRead >= 25, `framesRead=${result.framesRead}`);
    assert.deepEqual(evaluateViewer(result, { windowSeconds: 1, minFramesPerWindow: 25 }), { status: 'ok', reasons: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('judges a missing local file as unreachable', { skip }, async () => {
  const result = await probeStream({ url: join(tmpdir(), 'orzmc-does-not-exist.mp4'), windowSeconds: 1 });
  assert.equal(result.reachable, false);
  assert.notEqual(result.toolMissing, true);
  assert.equal(evaluateViewer(result).status, 'unreachable');
});
