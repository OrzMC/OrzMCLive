export const DEFAULT_BACKOFF = Object.freeze({
  baseMs: 1000,
  maxMs: 30000,
  factor: 2,
  jitterRatio: 0.2,
});

/**
 * Exponential backoff with jitter. `random` is injectable so tests are deterministic.
 * attempt 1 -> baseMs, attempt 2 -> base*factor, capped at maxMs.
 */
export function computeBackoff(attempt, options = {}) {
  const { baseMs, maxMs, factor, jitterRatio } = { ...DEFAULT_BACKOFF, ...options };
  const random = options.random ?? Math.random;
  const raw = Math.min(maxMs, baseMs * Math.pow(factor, Math.max(0, attempt - 1)));
  const jitter = raw * jitterRatio * (random() * 2 - 1);
  return Math.max(0, Math.round(raw + jitter));
}

/**
 * Unattended supervision loop.
 *
 * `runSession` runs one push attempt and resolves when it ends:
 *   { reason: 'ended' | 'degraded' | 'exit', code?: number }
 *
 * The supervisor only decides whether to restart, how long to wait, and when to give up.
 * That keeps all process/progress handling inside the session (see cli.js) and makes the
 * policy testable without spawning ffmpeg.
 */
export async function supervise({
  runSession,
  backoff = DEFAULT_BACKOFF,
  maxRestarts = 5,
  restartWindowMs = 5 * 60 * 1000,
  onEvent = () => {},
  sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  now = Date.now,
  isStopped = () => false,
}) {
  const restarts = [];
  let attempt = 0;

  for (;;) {
    if (isStopped()) {
      onEvent({ event: 'stopped', attempt, reason: 'signal' });
      return { state: 'stopped', attempt };
    }

    attempt += 1;
    onEvent({ event: 'session-start', attempt, at: now() });

    let outcome;
    try {
      outcome = await runSession({ attempt });
    } catch (error) {
      outcome = { reason: 'exception', message: String(error?.message ?? error) };
    }

    onEvent({ event: 'session-exit', attempt, reason: outcome?.reason ?? 'unknown', code: outcome?.code ?? null, at: now() });

    if (isStopped()) {
      onEvent({ event: 'stopped', attempt, reason: 'signal' });
      return { state: 'stopped', attempt };
    }

    // A source switch (game window <-> standby image) is planned, not a failure: restart the push
    // immediately with the new input and do not consume the restart budget.
    if (outcome?.reason === 'source-changed') {
      onEvent({ event: 'source-switch', attempt, at: now() });
      continue;
    }

    // A clean end of the scheduled run (for example --max-runtime) is not a failure.
    if (outcome?.reason === 'ended' && outcome?.code === 0) {
      onEvent({ event: 'completed', attempt, at: now() });
      return { state: 'completed', attempt };
    }

    // A capture input that cannot be opened (stale window title) will not heal by retrying the same
    // title: hand control back to the host runner, which re-detects the window title and restarts us.
    if (outcome?.reason === 'capture-error') {
      onEvent({ event: 'capture-failed', attempt, code: outcome?.code ?? null, at: now() });
      return { state: 'failed', attempt, reason: 'capture-error' };
    }

    const timestamp = now();
    while (restarts.length > 0 && timestamp - restarts[0] > restartWindowMs) restarts.shift();
    if (restarts.length >= maxRestarts) {
      onEvent({
        event: 'given-up',
        attempt,
        reason: 'restart-limit',
        restartsInWindow: restarts.length,
        windowMs: restartWindowMs,
        at: timestamp,
      });
      return { state: 'failed', attempt, restartsInWindow: restarts.length };
    }

    const delayMs = computeBackoff(attempt, backoff);
    restarts.push(timestamp);
    onEvent({
      event: 'restart-scheduled',
      attempt,
      nextAttempt: attempt + 1,
      delayMs,
      reason: outcome?.reason ?? 'unknown',
      restartsInWindow: restarts.length,
      at: timestamp,
    });

    await sleep(delayMs);
  }
}
