import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostRunner } from '../src/client-runner.js';
import { splitArgs } from '../src/args.js';

function harness() {
  const made = [];
  const factory = (label) => () => {
    let resolveExit;
    const exited = new Promise((resolvePromise) => { resolveExit = resolvePromise; });
    const handle = {
      label,
      exited,
      stopped: false,
      stop: async () => { handle.stopped = true; },
      die: () => resolveExit({ code: 1 }),
    };
    made.push(handle);
    return handle;
  };
  let stopResolve;
  const stopPromise = new Promise((resolvePromise) => { stopResolve = resolvePromise; });
  return {
    made,
    stopPromise,
    stop: () => stopResolve('stop'),
    startClient: factory('client'),
    startBroadcast: factory('broadcast'),
    clients: () => made.filter((handle) => handle.label === 'client'),
    broadcasts: () => made.filter((handle) => handle.label === 'broadcast'),
  };
}

const tick = (ms = 10) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await tick(5);
  }
  throw new Error('condition not met in time');
}

test('a dead push is restarted while the client stays up', async () => {
  const h = harness();
  const events = [];
  const runner = createHostRunner({
    startClient: h.startClient,
    startBroadcast: h.startBroadcast,
    stopPromise: h.stopPromise,
    onEvent: (event) => events.push(event),
    options: { clientReadyDelayMs: 0, broadcastRestartDelayMs: 0 },
  });
  const running = runner.run();
  await waitFor(() => h.broadcasts().length === 1);
  h.broadcasts()[0].die();
  await waitFor(() => h.broadcasts().length === 2);
  h.stop();
  await running;
  assert.equal(h.clients().length, 1, 'client is not restarted when only the push dies');
  assert.equal(h.broadcasts().length, 2);
  assert.ok(h.broadcasts()[0].stopped, 'the finished push is stopped');
  assert.ok(events.some((event) => event.event === 'broadcast-restart-scheduled'));
});

test('a dead client stops the push and relaunches both', async () => {
  const h = harness();
  const runner = createHostRunner({
    startClient: h.startClient,
    startBroadcast: h.startBroadcast,
    stopPromise: h.stopPromise,
    options: { clientReadyDelayMs: 0, clientRestartDelayMs: 0 },
  });
  const running = runner.run();
  await waitFor(() => h.broadcasts().length === 1);
  h.clients()[0].die();
  await waitFor(() => h.clients().length === 2);
  await waitFor(() => h.broadcasts().length === 2);
  h.stop();
  await running;
  assert.equal(h.broadcasts()[0].stopped, true, 'the old push must stop before the client restarts');
});

test('gives up after the client restart budget is exhausted', async () => {
  const h = harness();
  const events = [];
  const runner = createHostRunner({
    startClient: h.startClient,
    startBroadcast: h.startBroadcast,
    stopPromise: h.stopPromise,
    onEvent: (event) => events.push(event),
    options: { clientReadyDelayMs: 0, clientRestartDelayMs: 0, maxClientRestarts: 1 },
  });
  const running = runner.run();
  // maxClientRestarts=1 means: first client dies -> one relaunch -> second death exhausts the budget.
  await waitFor(() => h.clients().length === 1);
  h.clients()[0].die();
  await waitFor(() => h.clients().length === 2);
  h.clients()[1].die();
  await running;
  assert.ok(events.some((event) => event.event === 'given-up'));
});

test('a stop signal stops both children without restarting', async () => {
  const h = harness();
  const runner = createHostRunner({
    startClient: h.startClient,
    startBroadcast: h.startBroadcast,
    stopPromise: h.stopPromise,
    options: { clientReadyDelayMs: 0 },
  });
  const running = runner.run();
  await waitFor(() => h.broadcasts().length === 1);
  h.stop();
  await running;
  assert.equal(h.clients().length, 1);
  assert.equal(h.broadcasts().length, 1);
  for (const handle of h.made) assert.equal(handle.stopped, true, `${handle.label} must be stopped`);
});

test('splitArgs honours quotes and never involves a shell', () => {
  assert.deepEqual(splitArgs('client -v 26.3 -u joker'), ['client', '-v', '26.3', '-u', 'joker']);
  assert.deepEqual(splitArgs('--title "Minecraft 26.3" --fps 30'), ['--title', 'Minecraft 26.3', '--fps', '30']);
  assert.deepEqual(splitArgs("--title 'a b'"), ['--title', 'a b']);
  assert.deepEqual(splitArgs('  '), []);
  assert.deepEqual(splitArgs('a; rm -rf /'), ['a;', 'rm', '-rf', '/']);
});
