import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../src/cli.js');
const KEY = 'cli-test-stream-key-must-not-leak';

function run(args, env = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test('dry-run prints the argv with the stream key redacted', { timeout: 20000 }, async () => {
  const result = await run(['--dry-run', '--capture', 'lavfi', '--audio', 'lavfi'], {
    BROADCAST_INGEST_URL: `rtmps://a.rtmps.youtube.com/live2/${KEY}`,
  });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!result.stdout.includes(KEY), 'stream key leaked into stdout');
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.mode, 'dry-run');
  assert.equal(parsed.summary.ingest, 'rtmps://a.rtmps.youtube.com/<redacted>');
  assert.ok(parsed.argv.at(-1).endsWith('/<redacted>'));
  assert.ok(parsed.argv.join(' ').includes('-c:v libx264'));
});

test('execute refuses to run without BROADCAST_INGEST_URL', { timeout: 20000 }, async () => {
  const result = await run(['--execute'], { BROADCAST_INGEST_URL: '' });
  assert.equal(result.code, 3);
  assert.match(result.stderr, /BROADCAST_INGEST_URL is required/);
});

test('window capture requires a title', { timeout: 20000 }, async () => {
  const result = await run(['--capture', 'window']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--capture window requires --title/);
});
