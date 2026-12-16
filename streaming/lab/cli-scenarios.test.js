import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { startMockObsServer } from '../probe/testing/mock-obs-server.js';
import { connect } from '../probe/src/obs-client.js';
import { evaluate, normalize } from '../probe/src/collect.js';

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

/** Samples the mock through the real client, exactly like the CLI watch loop does. */
async function sampleTwice(server, { password }) {
  const client = await connect({ url: server.url, password });
  const samples = [];
  try {
    for (let index = 0; index < 2; index += 1) {
      const [version, stats, stream] = await Promise.all([
        client.request('GetVersion'),
        client.request('GetStats'),
        client.request('GetStreamStatus'),
      ]);
      const sample = normalize({ version, stats, stream });
      samples.push({ ...sample, verdict: evaluate(sample, samples[index - 1] ?? null) });
    }
    return samples;
  } finally {
    client.close();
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

test('the watch sampling loop detects a stalled byte counter on the second sample', { timeout: 15000 }, async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: () => ({ outputActive: true, outputReconnecting: false, outputBytes: 1000 }),
    },
  });
  try {
    const samples = await sampleTwice(server, { password: PASSWORD });
    assert.equal(samples[0].verdict.status, 'ok');
    assert.equal(samples[1].verdict.status, 'degraded');
    assert.ok(samples[1].verdict.reasons.includes('bytes-stalled'));
    assert.ok(samples[1].transport.outputActive);
  } finally {
    await server.close();
  }
});

test('the watch sampling loop stays ok while bytes advance', { timeout: 15000 }, async () => {
  const server = await startMockObsServer({
    password: PASSWORD,
    responses: {
      GetVersion: version,
      GetStats: stats,
      GetStreamStatus: ({ index }) => ({ outputActive: true, outputReconnecting: false, outputBytes: 1000 + index * 500 }),
    },
  });
  try {
    const samples = await sampleTwice(server, { password: PASSWORD });
    assert.deepEqual(samples.map((sample) => sample.verdict.status), ['ok', 'ok']);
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
