import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createL4Tracker, readL4StateFile, readSegmentStats, writeL4StateFile } from '../src/l4-host.js';

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'orzmc-l4-'));
}

test('creates a state file, begins and ends a segment with stats from the JSONL slice', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    const outPath = join(dir, 'host.jsonl');
    const events = [];
    const now = () => Date.parse('2026-12-20T10:00:00Z');
    const tracker = createL4Tracker({ statePath, outPath, env: { HOST_L4_RUN_ID: 'l4-test', HOST_PLANNED_HOURS: '72' }, onEvent: (e) => events.push(e), now });
    tracker.loadOrCreate();
    assert.ok(events.some((e) => e.event === 'l4-state-created' && e.runId === 'l4-test'));

    const info = tracker.startSegment({ at: '2026-12-20T10:00:00.000Z' });
    writeFileSync(outPath, [
      JSON.stringify({ type: 'live-event', event: 'broadcast-created', broadcastId: 'b1' }),
      JSON.stringify({ type: 'sample', verdict: { status: 'ok' }, capture: { kind: 'window' } }),
      JSON.stringify({ type: 'sample', verdict: { status: 'ok' } }),
      JSON.stringify({ type: 'sample', verdict: { status: 'degraded' } }),
      JSON.stringify({ type: 'live-event', event: 'health', phase: 'during', health: 'good' }),
      JSON.stringify({ type: 'live-event', event: 'health', phase: 'final', health: 'noData' }),
    ].join('\n') + '\n');
    tracker.endSegmentFor({ segmentInfo: info, at: '2026-12-20T11:00:00.000Z', endReason: 'scheduled' });

    const saved = readL4StateFile(statePath);
    assert.equal(saved.segments.length, 1);
    assert.equal(saved.segments[0].samples, 3);
    assert.equal(saved.segments[0].okSamples, 2);
    assert.equal(saved.segments[0].degraded, 1);
    assert.equal(saved.segments[0].broadcastId, 'b1');
    assert.equal(saved.segments[0].platformHealth, 'good');
    assert.deepEqual(saved.segments[0].capture, { kind: 'window' });
    assert.equal(saved.cumulativeUpMs, 3_600_000);
    assert.equal(saved.segmentBudget.used, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resuming the same run keeps counters and closes an unclosed segment as unknown', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    const outPath = join(dir, 'host.jsonl');
    const events = [];
    const tracker1 = createL4Tracker({ statePath, outPath, env: { HOST_L4_RUN_ID: 'l4-resume' }, onEvent: () => {} });
    tracker1.loadOrCreate();
    tracker1.startSegment({ at: '2026-12-20T10:00:00.000Z' });

    const tracker2 = createL4Tracker({ statePath, outPath, env: { HOST_L4_RUN_ID: 'l4-resume' }, onEvent: (e) => events.push(e) });
    tracker2.loadOrCreate();
    const info2 = tracker2.startSegment({ at: '2026-12-20T12:00:00.000Z' });
    assert.equal(info2.index, 2);
    const saved = readL4StateFile(statePath);
    assert.equal(saved.segments[0].endReason, 'unknown');
    assert.equal(saved.observedFaults[0].kind, 'unclosed-segment');
    assert.ok(events.some((e) => e.event === 'l4-unclosed-closed' && e.segment === 1));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses a state file from another run and an exhausted budget', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    const tracker = createL4Tracker({ statePath, env: { HOST_L4_RUN_ID: 'run-a' }, onEvent: () => {} });
    tracker.loadOrCreate();
    const other = createL4Tracker({ statePath, env: { HOST_L4_RUN_ID: 'run-b' }, onEvent: () => {} });
    assert.throws(() => other.loadOrCreate(), /belongs to run run-a/);

    const saved = readL4StateFile(statePath);
    saved.segmentBudget.used = saved.segmentBudget.limit;
    writeL4StateFile(statePath, saved);
    const exhausted = createL4Tracker({ statePath, env: { HOST_L4_RUN_ID: 'run-a' }, onEvent: () => {} });
    exhausted.loadOrCreate();
    assert.throws(() => exhausted.startSegment(), (error) => error.l4Failed === true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stops starting segments once the planned window elapsed', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    let clock = Date.parse('2026-12-20T10:00:00Z');
    const tracker = createL4Tracker({ statePath, env: { HOST_L4_RUN_ID: 'l4-window', HOST_PLANNED_HOURS: '1' }, onEvent: () => {}, now: () => clock });
    tracker.loadOrCreate();
    clock += 2 * 3_600_000;
    assert.throws(() => tracker.startSegment(), (error) => error.l4Complete === true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSegmentStats only counts records after the offset', () => {
  const dir = tempDir();
  try {
    const outPath = join(dir, 'host.jsonl');
    const first = JSON.stringify({ type: 'sample', verdict: { status: 'ok' } }) + '\n';
    writeFileSync(outPath, first);
    const offset = Buffer.byteLength(first);
    writeFileSync(outPath, first + JSON.stringify({ type: 'sample', verdict: { status: 'degraded' } }) + '\n', 'utf8');
    const stats = readSegmentStats(outPath, offset);
    assert.equal(stats.samples, 1);
    assert.equal(stats.okSamples, 0);
    assert.equal(stats.degraded, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed broadcast setup does not consume the broadcast budget', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    const outPath = join(dir, 'host.jsonl');
    const events = [];
    const tracker = createL4Tracker({ statePath, outPath, env: { HOST_L4_RUN_ID: 'l4-setup-fail' }, onEvent: (e) => events.push(e) });
    tracker.loadOrCreate();
    const info = tracker.startSegment({ at: '2026-12-20T10:00:00.000Z' });
    // Failed before any live-event/sample was written (e.g. OAuth invalid_grant / capture error).
    tracker.endSegmentFor({ segmentInfo: info, at: '2026-12-20T10:00:05.000Z', endReason: 'crash' });
    const saved = readL4StateFile(statePath);
    assert.equal(saved.segments.length, 0);
    assert.equal(saved.segmentBudget.used, 0);
    assert.equal(saved.cumulativeUpMs, 0);
    assert.equal(saved.observedFaults.at(-1).kind, 'broadcast-setup-failed');
    assert.ok(events.some((e) => e.event === 'l4-segment-discarded'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('records an out-of-band client-disconnect fault in the state file', () => {
  const dir = tempDir();
  try {
    const statePath = join(dir, 'state.json');
    const tracker = createL4Tracker({ statePath, env: { HOST_L4_RUN_ID: 'l4-fault' }, onEvent: () => {} });
    tracker.loadOrCreate();
    tracker.addFault('client-disconnect', 'Client disconnected with reason: Disconnected');
    const saved = readL4StateFile(statePath);
    assert.equal(saved.observedFaults.at(-1).kind, 'client-disconnect');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
