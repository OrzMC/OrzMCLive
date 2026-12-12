import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForGameExit } from '../src/game-process.js';

const noSleep = async () => {};

test('waits for the game to appear, then returns when it disappears', async () => {
  const sequence = [[], [], [101], [101], []];
  let index = 0;
  const detect = () => sequence[Math.min(index++, sequence.length - 1)];
  const outcome = await waitForGameExit({ detect, sleep: noSleep });
  assert.equal(outcome, 'exited');
});

test('returns stopped when the runner is asked to stop', async () => {
  let calls = 0;
  const outcome = await waitForGameExit({
    detect: () => (calls++ === 0 ? [] : [101]),
    sleep: noSleep,
    shouldStop: () => calls > 2,
  });
  assert.equal(outcome, 'stopped');
});

test('gives up when the game never appears', async () => {
  let clock = 0;
  const outcome = await waitForGameExit({
    detect: () => [],
    sleep: async () => { clock += 1000; },
    now: () => clock,
    appearsTimeoutMs: 3000,
  });
  assert.equal(outcome, 'never-appeared');
});

test('stays in the running state while the game is alive', async () => {
  let ticks = 0;
  const outcome = await waitForGameExit({
    detect: () => [101],
    sleep: async () => {},
    shouldStop: () => ++ticks > 5,
  });
  assert.equal(outcome, 'stopped');
  assert.ok(ticks > 5);
});
