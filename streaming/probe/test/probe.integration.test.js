import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, ObsAuthError } from '../src/obs-client.js';
import { startMockObsServer } from '../testing/mock-obs-server.js';

const PASSWORD = 'integration-test-password';

const responses = {
  GetVersion: { obsVersion: '31.0.0', obsWebSocketVersion: '5.5.2', rpcVersion: 1, platform: 'linux' },
  GetStats: {
    activeFps: 30,
    averageFrameRenderTime: 10,
    renderSkippedFrames: 0,
    renderTotalFrames: 900,
    outputSkippedFrames: 0,
    outputTotalFrames: 900,
    cpuUsage: 20,
    memoryUsage: 1024,
    availableDiskSpace: 1024 * 1024,
  },
  GetStreamStatus: { outputActive: true, outputReconnecting: false, outputDuration: 1000, outputBytes: 1000, outputTimecode: '00:00:01.000' },
};

test('identifies with the password and reads the three read-only requests', async () => {
  const server = await startMockObsServer({ password: PASSWORD, responses });
  const client = await connect({ url: server.url, password: PASSWORD });
  try {
    assert.equal(client.handshake.negotiatedRpcVersion, 1);
    const version = await client.request('GetVersion');
    assert.equal(version.obsWebSocketVersion, '5.5.2');
    const stats = await client.request('GetStats');
    assert.equal(stats.activeFps, 30);
    const stream = await client.request('GetStreamStatus');
    assert.equal(stream.outputActive, true);
    assert.deepEqual(server.requests.map((entry) => entry.requestType), ['GetVersion', 'GetStats', 'GetStreamStatus']);
  } finally {
    client.close();
    await server.close();
  }
});

test('rejects a wrong password', async () => {
  const server = await startMockObsServer({ password: PASSWORD, responses });
  await assert.rejects(
    () => connect({ url: server.url, password: 'wrong-password', timeoutMs: 800 }),
    /closed|timed out/i,
  );
  await server.close();
});

test('fails clearly when a password is required but not provided', async () => {
  const server = await startMockObsServer({ password: PASSWORD, responses });
  await assert.rejects(
    () => connect({ url: server.url, password: undefined, timeoutMs: 800 }),
    (error) => error instanceof ObsAuthError && /OBS_WEBSOCKET_PASSWORD/.test(error.message),
  );
  await server.close();
});

test('surfaces a failed request instead of hanging', async () => {
  const server = await startMockObsServer({ password: null, responses });
  const client = await connect({ url: server.url, password: undefined });
  try {
    await assert.rejects(() => client.request('GetNotAllowed'), /failed: code=204/);
  } finally {
    client.close();
    await server.close();
  }
});
