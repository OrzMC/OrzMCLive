import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBackoff, DEFAULT_BACKOFF, supervise } from '../src/supervisor.js';

test('backoff grows exponentially, is capped and jitters deterministically', () => {
  const mid = { ...DEFAULT_BACKOFF, random: () => 0.5 };
  assert.equal(computeBackoff(1, mid), 1000);
  assert.equal(computeBackoff(2, mid), 2000);
  assert.equal(computeBackoff(3, mid), 4000);
  assert.equal(computeBackoff(10, mid), 30000, 'capped at maxMs');
  assert.equal(computeBackoff(1, { ...mid, random: () => 0 }), 800, 'negative jitter');
  assert.equal(computeBackoff(1, { ...mid, random: () => 1 }), 1200, 'positive jitter');
});

function harness(outcomes, { maxRestarts = 5, stoppedAfter = Infinity } = {}) {
  const events = [];
  let calls = 0;
  const sleeps = [];
  return {
    events,
    sleeps,
    run: () => supervise({
      runSession: async () => {
        calls += 1;
        const outcome = outcomes[Math.min(calls - 1, outcomes.length - 1)];
        return outcome;
      },
      backoff: { ...DEFAULT_BACKOFF, random: () => 0.5 },
      maxRestarts,
      restartWindowMs: 10 * 60 * 1000,
      now: () => 1_000,
      sleep: async (ms) => { sleeps.push(ms); },
      isStopped: () => calls >= stoppedAfter,
      onEvent: (event) => events.push(event),
    }),
    get calls() { return calls; },
  };
}

test('a scheduled clean end completes without restarting', async () => {
  const h = harness([{ reason: 'ended', code: 0 }]);
  const result = await h.run();
  assert.equal(result.state, 'completed');
  assert.equal(h.calls, 1);
  assert.deepEqual(h.events.map((event) => event.event), ['session-start', 'session-exit', 'completed']);
});

test('a crashed session is retried with backoff', async () => {
  const h = harness([{ reason: 'exit', code: 1 }, { reason: 'ended', code: 0 }]);
  const result = await h.run();
  assert.equal(result.state, 'completed');
  assert.equal(h.calls, 2);
  assert.deepEqual(h.sleeps, [1000]);
  assert.ok(h.events.some((event) => event.event === 'restart-scheduled' && event.reason === 'exit'));
});

test('a degraded session triggers a restart', async () => {
  const h = harness([{ reason: 'degraded' }, { reason: 'ended', code: 0 }]);
  const result = await h.run();
  assert.equal(result.state, 'completed');
  assert.ok(h.events.some((event) => event.event === 'restart-scheduled' && event.reason === 'degraded'));
});

test('gives up after the restart budget is exhausted', async () => {
  const h = harness([{ reason: 'exit', code: 1 }], { maxRestarts: 2 });
  const result = await h.run();
  assert.equal(result.state, 'failed');
  assert.equal(result.restartsInWindow, 2);
  const giveUp = h.events.find((event) => event.event === 'given-up');
  assert.equal(giveUp.reason, 'restart-limit');
  assert.equal(h.calls, 3, 'one initial attempt plus two restarts');
});

test('an exception inside a session is treated as a failure signal', async () => {
  const events = [];
  let calls = 0;
  const result = await supervise({
    runSession: async () => {
      calls += 1;
      if (calls === 1) throw new Error('spawn failed');
      return { reason: 'ended', code: 0 };
    },
    backoff: { ...DEFAULT_BACKOFF, random: () => 0.5 },
    maxRestarts: 3,
    now: () => 1_000,
    sleep: async () => {},
    onEvent: (event) => events.push(event),
  });
  assert.equal(result.state, 'completed');
  assert.ok(events.some((event) => event.event === 'session-exit' && event.reason === 'exception'));
});

test('a stop signal ends the loop without scheduling a restart', async () => {
  const h = harness([{ reason: 'exit', code: 1 }], { stoppedAfter: 1 });
  const result = await h.run();
  assert.equal(result.state, 'stopped');
  assert.ok(!h.events.some((event) => event.event === 'restart-scheduled'));
});

test('a capture-open failure returns to the host instead of burning the restart budget', async () => {
  const h = harness([{ reason: 'capture-error', code: -5 }]);
  const result = await h.run();
  assert.equal(result.state, 'failed');
  assert.equal(result.reason, 'capture-error');
  assert.equal(h.calls, 1);
  assert.equal(h.sleeps.length, 0);
  assert.ok(h.events.some((event) => event.event === 'capture-failed'));
  assert.ok(!h.events.some((event) => event.event === 'given-up'));
});

test('a source switch restarts the push immediately without consuming the budget', async () => {
  const h = harness([{ reason: 'source-changed' }, { reason: 'source-changed' }, { reason: 'ended', code: 0 }], { maxRestarts: 0 });
  const result = await h.run();
  assert.equal(result.state, 'completed');
  assert.equal(h.calls, 3);
  assert.equal(h.sleeps.length, 0);
  assert.equal(h.events.filter((event) => event.event === 'source-switch').length, 2);
});
