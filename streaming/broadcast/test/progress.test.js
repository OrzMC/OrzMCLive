import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BROADCAST_THRESHOLDS, evaluateBroadcast, isCaptureOpenFailure, parseProgressBlock } from '../src/progress.js';

const block = (overrides = {}) => [
  `frame=${overrides.frame ?? 300}`,
  `fps=${overrides.fps ?? 29.9}`,
  `bitrate=${overrides.bitrate ?? '4500.2kbits/s'}`,
  `total_size=${overrides.totalSize ?? 1234567}`,
  `out_time_us=${overrides.outTimeUs ?? 10000000}`,
  `drop_frames=${overrides.dropFrames ?? 0}`,
  `speed=${overrides.speed ?? '1.0x'}`,
  'progress=continue',
  '',
].join('\n');

test('parses an ffmpeg progress block', () => {
  const sample = parseProgressBlock(block());
  assert.equal(sample.frame, 300);
  assert.equal(sample.fps, 29.9);
  assert.equal(sample.bitrate, 4500.2);
  assert.equal(sample.outTimeMs, 10000);
  assert.equal(sample.dropFrames, 0);
  assert.equal(sample.progress, 'continue');
});

test('reports ok for an advancing output clock', () => {
  const first = parseProgressBlock(block({ outTimeUs: 10000000 }));
  const second = parseProgressBlock(block({ outTimeUs: 15000000, frame: 450 }));
  assert.deepEqual(evaluateBroadcast(second, first), { status: 'ok', reasons: [] });
});

test('reports not-pushing when the output clock is missing', () => {
  const sample = parseProgressBlock(block());
  sample.outTimeMs = null;
  assert.equal(evaluateBroadcast(sample, null).status, 'not-pushing');
});

test('reports a stalled output clock', () => {
  const first = parseProgressBlock(block({ outTimeUs: 10000000 }));
  const second = parseProgressBlock(block({ outTimeUs: 10000000 }));
  const verdict = evaluateBroadcast(second, first);
  assert.equal(verdict.status, 'degraded');
  assert.ok(verdict.reasons.includes('output-clock-stalled'));
});

test('debounces a duplicated output-clock block instead of calling it a stall', () => {
  const first = parseProgressBlock(block({ outTimeUs: 10000000 }));
  const second = parseProgressBlock(block({ outTimeUs: 10000000 }));
  // First repeat: the previous sample had a different clock, so a single duplicate is debounced.
  assert.deepEqual(evaluateBroadcast(second, first, undefined, { outputClockStaleStreak: 0 }), { status: 'ok', reasons: [] });
  // Second repeat in a row: the clock has really stopped.
  const verdict = evaluateBroadcast(second, first, undefined, { outputClockStaleStreak: 1 });
  assert.ok(verdict.reasons.includes('output-clock-stalled'));
  // Callers that pass no streak keep the strict verdict.
  assert.ok(evaluateBroadcast(second, first).reasons.includes('output-clock-stalled'));
});

test('does not judge rate on sub-second sample gaps', () => {
  const first = { ...parseProgressBlock(block({ outTimeUs: 1000000 })), sampledAtMs: 1000 };
  const second = { ...parseProgressBlock(block({ outTimeUs: 1500000 })), sampledAtMs: 1500 };
  assert.deepEqual(evaluateBroadcast(second, first), { status: 'ok', reasons: [] });
});

test('reports slow-output-clock when the clock lags the wall clock', () => {
  const first = { ...parseProgressBlock(block({ outTimeUs: 1000000 })), sampledAtMs: 1000 };
  const second = { ...parseProgressBlock(block({ outTimeUs: 1300000 })), sampledAtMs: 3000 };
  const verdict = evaluateBroadcast(second, first);
  assert.equal(verdict.status, 'degraded');
  assert.ok(verdict.reasons.includes('slow-output-clock'));
});

test('accepts an output clock that keeps up with the wall clock', () => {
  const first = { ...parseProgressBlock(block({ outTimeUs: 1000000 })), sampledAtMs: 1000 };
  const second = { ...parseProgressBlock(block({ outTimeUs: 3000000 })), sampledAtMs: 3000 };
  assert.deepEqual(evaluateBroadcast(second, first), { status: 'ok', reasons: [] });
});

test('reports frame drops and low fps but never low bitrate', () => {
  const first = parseProgressBlock(block({ dropFrames: 0 }));
  const second = parseProgressBlock(block({ dropFrames: 100, fps: 12, bitrate: '120.0kbits/s', outTimeUs: 16000000 }));
  const verdict = evaluateBroadcast(second, first);
  for (const reason of ['dropping-frames', 'low-fps']) {
    assert.ok(verdict.reasons.includes(reason), `missing ${reason}`);
  }
  assert.ok(!verdict.reasons.includes('low-bitrate'), 'a low bitrate alone is not a fault');
});

test('reports no-frames-captured when the window produced nothing', () => {
  const sample = parseProgressBlock(block({ frame: 0 }));
  sample.framesThisSample = 0;
  assert.ok(evaluateBroadcast(sample, null).reasons.includes('no-frames-captured'));
});

test('thresholds are overridable', () => {
  const first = parseProgressBlock(block({ dropFrames: 0 }));
  const second = parseProgressBlock(block({ dropFrames: 100, outTimeUs: 16000000 }));
  assert.ok(evaluateBroadcast(second, first).reasons.includes('dropping-frames'));
  assert.deepEqual(
    evaluateBroadcast(second, first, { ...DEFAULT_BROADCAST_THRESHOLDS, maxDropFramesPerSample: 1000 }),
    { status: 'ok', reasons: [] },
  );
});

test('recognizes a capture-open failure from ffmpeg stderr', () => {
  assert.equal(isCaptureOpenFailure('Error opening input file title=Minecraft 26.3.\nError opening input files: I/O error'), true);
  assert.equal(isCaptureOpenFailure('Error opening output file rtmp://...'), false);
  assert.equal(isCaptureOpenFailure(''), false);
});
