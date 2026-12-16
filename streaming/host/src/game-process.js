/**
 * `orzmc client` is a launcher: it starts the JVM and exits with code 0. Treating that exit as
 * "the client died" makes the host restart it in a loop and spawn many game instances.
 *
 * This module watches the actual game process instead:
 *   1. wait until a Minecraft game process appears (or the launcher failed),
 *   2. wait until it disappears,
 * and exposes a stop hook for the runner's shutdown path.
 */
export function waitForGameExit({
  detect,
  sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  intervalMs = 2000,
  appearsTimeoutMs = 180_000,
  shouldStop = () => false,
  now = () => Date.now(),
} = {}) {
  return (async () => {
    const start = now();
    for (;;) {
      if (shouldStop()) return 'stopped';
      if (detect().length > 0) break;
      if (now() - start > appearsTimeoutMs) return 'never-appeared';
      await sleep(intervalMs);
    }
    for (;;) {
      if (shouldStop()) return 'stopped';
      if (detect().length === 0) return 'exited';
      await sleep(intervalMs);
    }
  })();
}
