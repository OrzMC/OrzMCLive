import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THRESHOLDS, evaluate, normalize } from '../src/collect.js';

const MB = 1024 * 1024;

const version = { obsVersion: '31.0.0', obsWebSocketVersion: '5.5.2', rpcVersion: 1, platform: 'windows' };
const healthyStats = {
  activeFps: 29.97,
  averageFrameRenderTime: 12.5,
  renderSkippedFrames: 1,
  renderTotalFrames: 3000,
  outputSkippedFrames: 2,
  outputTotalFrames: 3000,
  cpuUsage: 42.5,
  memoryUsage: 900 * MB,
  availableDiskSpace: 50_000 * MB,
};
const streamingOut = { outputActive: true, outputReconnecting: false, outputDuration: 60_000, outputBytes: 5_000_000, outputTimecode: '00:01:00.000' };

test('normalizes the three OBS responses into layers', () => {
  const sample = normalize({ at: '2026-12-08T00:00:00.000Z', version, stats: healthyStats, stream: streamingOut });
  assert.equal(sample.at, '2026-12-08T00:00:00.000Z');
  assert.equal(sample.process.obsWebSocketVersion, '5.5.2');
  assert.equal(sample.encoding.availableDiskMb, 50_000);
  assert.equal(sample.transport.outputActive, true);
  assert.equal(sample.transport.outputBytes, 5_000_000);
});

test('reports ok for a healthy active output', () => {
  const sample = normalize({ version, stats: healthyStats, stream: streamingOut });
  assert.deepEqual(evaluate(sample, null), { status: 'ok', reasons: [] });
});

test('reports not-streaming when the output is inactive', () => {
  const sample = normalize({ version, stats: healthyStats, stream: { ...streamingOut, outputActive: false } });
  const verdict = evaluate(sample, null);
  assert.equal(verdict.status, 'not-streaming');
  assert.ok(verdict.reasons.includes('not-streaming'));
});

test('reports bytes-stalled when active but the byte counter does not advance', () => {
  const first = normalize({ version, stats: healthyStats, stream: streamingOut });
  const second = normalize({
    version,
    stats: { ...healthyStats, outputSkippedFrames: 4, outputTotalFrames: 3300 },
    stream: { ...streamingOut, outputBytes: 5_000_000 },
  });
  const verdict = evaluate(second, first);
  assert.equal(verdict.status, 'degraded');
  assert.ok(verdict.reasons.includes('bytes-stalled'));
});

test('reports reconnecting separately from a stall', () => {
  const sample = normalize({ version, stats: healthyStats, stream: { ...streamingOut, outputReconnecting: true } });
  const verdict = evaluate(sample, null);
  assert.ok(verdict.reasons.includes('reconnecting'));
});

test('reports low fps, render lag, cpu and disk pressure', () => {
  const sample = normalize({
    version,
    stats: { ...healthyStats, activeFps: 12, averageFrameRenderTime: 80, cpuUsage: 98, availableDiskSpace: 100 * MB },
    stream: streamingOut,
  });
  const verdict = evaluate(sample, null);
  assert.equal(verdict.status, 'degraded');
  for (const reason of ['low-fps', 'render-lag', 'cpu-high', 'disk-low']) {
    assert.ok(verdict.reasons.includes(reason), `missing ${reason}`);
  }
});

test('reports frame drops from the delta between two samples', () => {
  const first = normalize({ version, stats: { ...healthyStats, outputSkippedFrames: 0, outputTotalFrames: 1000 }, stream: streamingOut });
  const second = normalize({
    version,
    stats: { ...healthyStats, outputSkippedFrames: 100, outputTotalFrames: 2000 },
    stream: { ...streamingOut, outputBytes: 6_000_000 },
  });
  const verdict = evaluate(second, first);
  assert.ok(verdict.reasons.includes('frame-drops'));
});

test('thresholds are overridable', () => {
  const sample = normalize({ version, stats: { ...healthyStats, activeFps: 20 }, stream: streamingOut });
  assert.equal(evaluate(sample, null).status, 'degraded');
  assert.equal(evaluate(sample, null, { ...DEFAULT_THRESHOLDS, minActiveFps: 15 }).status, 'ok');
});
