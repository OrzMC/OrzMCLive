import test from 'node:test';
import assert from 'node:assert/strict';
import {
  availability,
  beginSegment,
  createL4State,
  endSegment,
  findUnclosedSegment,
  plannedWindowElapsed,
  segmentBudgetExceeded,
  summarizeL4,
  validateL4State,
} from '../src/l4-state.js';

const T0 = '2026-12-20T10:00:00.000Z';

test('a new run starts empty with a budget derived from the daily limit', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 72, dailyLiveLimit: 3, startedAt: T0 });
  assert.equal(state.segments.length, 0);
  assert.equal(state.cumulativeUpMs, 0);
  assert.equal(state.segmentBudget.limit, 9, '3 days x 3 broadcasts');
  assert.deepEqual(validateL4State(state), []);
});

test('ending a segment adds its uptime and consumes one broadcast', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 72, startedAt: T0 });
  beginSegment(state, { at: T0 });
  endSegment(state, {
    at: '2026-12-20T11:00:00.000Z',
    endReason: 'crash',
    samples: 100,
    okSamples: 98,
    degraded: 2,
    platformHealth: 'good',
  });
  assert.equal(state.cumulativeUpMs, 3_600_000);
  assert.equal(state.segmentBudget.used, 1);
  assert.equal(state.segments.length, 1);
  assert.equal(state.observedFaults[0].kind, 'segment-crash');
});

test('an unclosed segment is detected and closed as unknown on the next start', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 72, startedAt: T0 });
  beginSegment(state, { at: T0 });
  assert.equal(findUnclosedSegment(state).index, 1);

  const second = beginSegment(state, { at: '2026-12-20T12:00:00.000Z' });
  assert.equal(second.index, 2);
  assert.equal(state.segments[0].endedAt, '2026-12-20T12:00:00.000Z');
  assert.equal(state.segments[0].endReason, 'unknown');
  assert.ok(state.observedFaults.some((f) => f.kind === 'unclosed-segment'));
  // The crash is not silently credited as uptime: only the closed segments count.
  assert.equal(state.cumulativeUpMs, 0);
});

test('availability counts downtime between segments and never exceeds 100%', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 72, startedAt: T0 });
  beginSegment(state, { at: T0 });
  endSegment(state, { at: '2026-12-20T10:30:00.000Z' });
  // 30 minutes up out of 72 hours is ~0.69%
  const one = availability(state);
  assert.equal(one.upMs, 1_800_000);
  assert.ok(one.ratio > 0.006 && one.ratio < 0.008);

  // A boundary does not reset the start: the only thing that grows is upMs.
  beginSegment(state, { at: '2026-12-20T11:00:00.000Z' });
  endSegment(state, { at: '2026-12-20T11:30:00.000Z' });
  const two = availability(state);
  assert.equal(two.upMs, 3_600_000, 'the 30 minute downtime is not counted as up');
  assert.equal(two.plannedMs, 72 * 3_600_000);
});

test('the broadcast budget is enforced so a crash loop cannot be mistaken for a pass', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 24, dailyLiveLimit: 1, startedAt: T0 });
  assert.equal(state.segmentBudget.limit, 1);
  beginSegment(state, { at: T0 });
  endSegment(state, { at: '2026-12-20T11:00:00.000Z', endReason: 'crash' });
  assert.equal(segmentBudgetExceeded(state), true);
  assert.equal(summarizeL4(state).verdict, 'budget-exhausted');
});

test('the planned window elapses after plannedHours', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 2, startedAt: T0 });
  assert.equal(plannedWindowElapsed(state, { now: Date.parse('2026-12-20T11:00:00Z') }), false);
  assert.equal(plannedWindowElapsed(state, { now: Date.parse('2026-12-20T12:00:01Z') }), true);
});

test('the summary lists every segment so boundaries cannot be read as continuous uptime', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 1, startedAt: T0 });
  beginSegment(state, { at: T0 });
  endSegment(state, {
    at: '2026-12-20T11:00:00.000Z',
    endReason: 'crash',
    samples: 10,
    okSamples: 9,
    degraded: 1,
    platformHealth: 'noData',
    broadcastId: 'abc',
  });
  const summary = summarizeL4(state, { now: Date.parse('2026-12-20T11:30:00Z') });
  assert.equal(summary.segments.length, 1);
  assert.equal(summary.segments[0].endReason, 'crash');
  assert.equal(summary.segments[0].platformHealth, 'noData');
  assert.equal(summary.availability, 1);
  assert.equal(summary.unclosedSegment, null);
  assert.equal(summary.verdict, 'pass');
});

test('an in-progress run reports in-progress rather than a premature pass', () => {
  const state = createL4State({ runId: 'r1', plannedHours: 72, startedAt: T0 });
  beginSegment(state, { at: T0 });
  const summary = summarizeL4(state, { now: Date.parse('2026-12-20T11:00:00Z') });
  assert.equal(summary.unclosedSegment, 1);
  assert.equal(summary.verdict, 'in-progress');
});

test('a state file from another run or with broken fields is rejected', () => {
  assert.deepEqual(validateL4State(null), ['state is not an object']);
  const bad = createL4State({ runId: 'r1', plannedHours: 72, startedAt: T0 });
  bad.segments = {};
  assert.ok(validateL4State(bad).includes('segments must be an array'));
  assert.throws(() => createL4State({ plannedHours: 72 }), /runId is required/);
});
