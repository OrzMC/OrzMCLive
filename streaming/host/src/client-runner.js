/**
 * Tier-1 supervision for the broadcast host: keeps the Minecraft client and the push process
 * alive and couples them correctly.
 *
 * Coupling matters: when the client restarts, the window disappears, so the capture source must
 * be restarted too. When only the push dies, the client stays up and only the push is restarted
 * (its own supervisor handles ffmpeg/network retries inside a session).
 *
 * Everything is injected so the policy can be tested without spawning real processes.
 */
export const DEFAULTS = Object.freeze({
  clientReadyDelayMs: 30_000,
  clientRestartDelayMs: 15_000,
  broadcastRestartDelayMs: 5_000,
  maxClientRestarts: 5,
  restartWindowMs: 30 * 60 * 1000,
});

export function createHostRunner({
  startClient,
  startBroadcast,
  sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  now = () => Date.now(),
  isStopped = () => false,
  onEvent = () => {},
  options = {},
  waitForExit = (handle) => handle.exited,
  // Resolves when the operator asks the runner to stop. Polling for a stop flag would spin the
  // event loop when sleeps are injected in tests, so the caller supplies an explicit signal.
  stopPromise = new Promise(() => {}),
} = {}) {
  const config = { ...DEFAULTS, ...options };
  const clientRestarts = [];
  let client = null;
  let broadcast = null;

  const stopHandle = async (handle, name) => {
    if (!handle) return;
    try {
      onEvent({ event: 'stopping', target: name });
      await handle.stop();
    } catch (error) {
      onEvent({ event: 'stop-failed', target: name, message: String(error?.message ?? error) });
    }
  };

  // A push that keeps dying immediately (rate-limited API, wrong key) must not be retried every
  // 5s forever: each attempt costs a stream insert, so back off exponentially up to 5 minutes.
  let broadcastFailStreak = 0;
  let broadcastStartedAt = 0;

  return {
    async run() {
      try {
        for (;;) {
          if (isStopped()) break;

          if (!client) {
            client = startClient();
            onEvent({ event: 'client-started', at: now() });
            if (config.clientReadyDelayMs > 0) await sleep(config.clientReadyDelayMs);
          }
          if (isStopped()) break;

          broadcast = await startBroadcast();
          broadcastStartedAt = now();
          onEvent({ event: 'broadcast-started', at: now() });

          const winner = await Promise.race([
            waitForExit(client).then(() => 'client'),
            waitForExit(broadcast).then(() => 'broadcast'),
            stopPromise.then(() => 'stopped'),
          ]);
          onEvent({ event: 'exit-detected', source: winner, at: now() });

          await stopHandle(broadcast, 'broadcast');
          broadcast = null;

          if (winner === 'stopped' || isStopped()) break;

          if (winner === 'broadcast') {
            // The push ended (given-up or normal end); the client is still running.
            const timestamp = now();
            while (clientRestarts.length > 0 && timestamp - clientRestarts[0] > config.restartWindowMs) {
              clientRestarts.shift();
            }
            const ranMs = timestamp - broadcastStartedAt;
            broadcastFailStreak = ranMs >= 60_000 ? 0 : broadcastFailStreak + 1;
            const backoffMs = Math.min(
              config.broadcastRestartDelayMs * 2 ** broadcastFailStreak,
              config.broadcastRestartMaxDelayMs ?? 300_000,
            );
            onEvent({ event: 'broadcast-restart-scheduled', delayMs: backoffMs, failStreak: broadcastFailStreak, at: timestamp });
            await sleep(backoffMs);
            // Keep the client running: the window is still there, only the push ended.
            continue;
          }

          // The client died: restart it, which also recreates the window for the next broadcast.
          await stopHandle(client, 'client');
          client = null;
          const timestamp = now();
          while (clientRestarts.length > 0 && timestamp - clientRestarts[0] > config.restartWindowMs) {
            clientRestarts.shift();
          }
          if (clientRestarts.length >= config.maxClientRestarts) {
            onEvent({ event: 'given-up', target: 'client', restartsInWindow: clientRestarts.length, at: timestamp });
            break;
          }
          clientRestarts.push(timestamp);
          onEvent({ event: 'client-restart-scheduled', delayMs: config.clientRestartDelayMs, restartsInWindow: clientRestarts.length, at: timestamp });
          await sleep(config.clientRestartDelayMs);
        }
      } finally {
        await stopHandle(broadcast, 'broadcast');
        await stopHandle(client, 'client');
        onEvent({ event: 'stopped', at: now() });
      }
      return { state: 'stopped', clientRestarts: clientRestarts.length };
    },
  };
}
