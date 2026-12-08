import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { startMockObsServer } from '../probe/testing/mock-obs-server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../probe/src/cli.js');
const PASSWORD = 'lab-password';

const version = { obsVersion: '31.0.0', obsWebSocketVersion: '5.5.2', rpcVersion: 1, platform: 'linux' };
const stats = {
  activeFps: 30,
  averageFrameRenderTime: 8,
  renderSkippedFrames: 0,
  renderTotalFrames: 600,
  outputSkippedFrames: 0,
  outputTotalFrames: 600,
  cpuUsage: 20,
  memoryUsage: 1024,
  availableDiskSpace: 4 * 1024 * 1024 * 1024,
};

function runCli(args, { url, password } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, OBS_WEBSOCKET_URL: url, OBS_WEBSOCKET_PASSWORD: password ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

/**
 * Runs `watch` with --out under a hard timeout, then reads whatever was written. Using execFile's
 * timeout avoids depending on manual signal handling and on stdout flushing on the runner.
 */
async function runWatchFixedWindow(args, { url, password, timeoutMs = 4000 }) {
  const dir = mkdtempSync(join(tmpdir(), 'orzmc-lab-'));
  const out = join(dir, 'samples.jsonl');
  let stderr = '';
  try {
    await new Promise((resolvePromise) => {
      execFile(process.execPath, [CLI, ...args, '--out', out], {
        env: { ...process.env, OBS_WEBSOCKET_URL: url, OBS_WEBSOCKET_PASSWORD: password ?? '' },
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
      }, (error, _stdout, stderrText) => {
        if (error) stderr = String(stderrText || error.message);
        resolvePromise();
      });
    });

    let text = '';
    try {
      text = readFileSync(out, 'utf8');
    } catch {
      text = '';
    }
    const samples = text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
    return { samples, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('once reports not-streaming with exit code 2 when the output is inactive', async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: { outputActive: false, outputReconnecting: false, outputBytes: 0 },
    },
  });
  try {
    const result = await runCli(['once'], { url: server.url, password: PASSWORD });
    assert.equal(result.code, 2, result.stderr);
    const sample = JSON.parse(result.stdout.trim());
    assert.equal(sample.verdict.status, 'not-streaming');
    assert.ok(sample.verdict.reasons.includes('not-streaming'));
  } finally {
    await server.close();
  }
});

test('once reports ok with exit code 0 for a healthy push', async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: { outputActive: true, outputReconnecting: false, outputBytes: 1000 },
    },
  });
  try {
    const result = await runCli(['once'], { url: server.url, password: PASSWORD });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout.trim()).verdict.status, 'ok');
  } finally {
    await server.close();
  }
});

test('watch detects a stalled byte counter on the second sample', { timeout: 40000 }, async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: ({ index }) => ({
        outputActive: true,
        outputReconnecting: false,
        outputBytes: index === 0 ? 1000 : 1000,
      }),
    },
  });
  try {
    const result = await runWatchFixedWindow(['watch', '--interval', '0.5'], {
      url: server.url,
      password: PASSWORD,
    });
    assert.ok(result.samples.length >= 2, `samples=${JSON.stringify(result.samples)} stderr=${result.stderr}`);
    assert.equal(result.samples[0].verdict.status, 'ok');
    assert.equal(result.samples[1].verdict.status, 'degraded');
    assert.ok(result.samples[1].verdict.reasons.includes('bytes-stalled'));
    assert.ok(result.samples[1].transport.outputActive);
  } finally {
    await server.close();
  }
});

test('watch keeps ok while bytes advance', { timeout: 40000 }, async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: ({ index }) => ({
        outputActive: true,
        outputReconnecting: false,
        outputBytes: 1000 + index * 500,
      }),
    },
  });
  try {
    const result = await runWatchFixedWindow(['watch', '--interval', '0.5'], {
      url: server.url,
      password: PASSWORD,
    });
    assert.ok(result.samples.length >= 3, `samples=${JSON.stringify(result.samples)} stderr=${result.stderr}`);
    assert.deepEqual(
      result.samples.slice(0, 3).map((sample) => sample.verdict.status),
      ['ok', 'ok', 'ok'],
    );
  } finally {
    await server.close();
  }
});

test('reports exit code 3 when OBS is unreachable', async () => {
  const result = await runCli(['once'], { url: 'ws://127.0.0.1:1', password: 'x' });
  assert.equal(result.code, 3);
  assert.match(result.stderr, /connection failed/i);
});

test('rejects unknown flags', async () => {
  const result = await runCli(['--nope'], { url: 'ws://127.0.0.1:1' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /unknown argument/i);
});
