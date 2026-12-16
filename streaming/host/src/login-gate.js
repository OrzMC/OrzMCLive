/**
 * Login gate that must resolve before the host starts a broadcast.
 *
 * Requirement: the password is typed BEFORE going live. If the server asks for `/login`, we either
 * authenticate (password from the environment, never argv/logs) or block the broadcast entirely.
 * A failed or missing login must never leave the host streaming the login prompt or an empty world.
 */
import { createLogTailer } from './client-log.js';
import { buildLoginCommand, findLoginPrompt, findLoginSuccess } from './login.js';

export const LOGIN_GATE_DEFAULTS = Object.freeze({
  // Server prompts arrive ~1s after joining; if none shows up in this window, login is not required.
  promptGraceMs: 6_000,
  passwordTimeoutMs: 60_000,
  manualTimeoutMs: 600_000,
  maxAttempts: 3,
  retryDelayMs: 4_000,
  pollIntervalMs: 500,
});

export function createLoginGate({
  logPath,
  password = '',
  manual = false,
  sendKeys = async () => {},
  onEvent = () => {},
  shouldStop = () => false,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  tailer: providedTailer = null,
  options = {},
} = {}) {
  if (!providedTailer && !logPath) throw new Error('logPath is required');
  const config = { ...LOGIN_GATE_DEFAULTS, ...options };
  const tailer = providedTailer ?? createLogTailer(logPath);
  const state = {
    prompted: false,
    succeeded: false,
    failed: false,
    notRequired: false,
    attempts: 0,
    lastAttemptAt: 0,
    lastPrompt: null,
    reason: null,
  };

  const emit = (event, extra = {}) => onEvent({ event, at: new Date(now()).toISOString(), ...extra });

  function snapshot() {
    return {
      prompted: state.prompted,
      succeeded: state.succeeded,
      failed: state.failed,
      notRequired: state.notRequired,
      attempts: state.attempts,
      reason: state.reason,
      lastPrompt: state.lastPrompt,
    };
  }

  function handleLines(lines) {
    for (const line of lines ?? []) {
      if (findLoginSuccess(line)) {
        if (!state.succeeded) {
          state.succeeded = true;
          state.failed = false;
          state.reason = null;
          emit('login-ok', { attempts: state.attempts });
        }
        continue;
      }
      const prompt = findLoginPrompt(line);
      if (prompt) {
        state.lastPrompt = prompt;
        if (!state.prompted) {
          state.prompted = true;
          emit('login-required', { prompt });
        }
      }
    }
  }

  function fail(reason) {
    if (!state.failed) {
      state.failed = true;
      state.reason = reason;
      emit('login-failed', { attempts: state.attempts, reason });
    }
    return { ok: false, reason: state.reason, state: snapshot() };
  }

  async function sendAttempt() {
    state.attempts += 1;
    state.lastAttemptAt = now();
    emit('login-attempt', { attempt: state.attempts });
    try {
      await sendKeys(buildLoginCommand(password));
    } catch {
      // Never include the command (it contains the password) in any emitted event.
      emit('login-send-failed', { attempt: state.attempts });
    }
  }

  /**
   * Resolves `{ ok: true, state }` when the account is authenticated, or when the server never
   * asked for a login. Resolves `{ ok: false, reason }` on timeout / missing password / attempts
   * exhausted — callers must not start the broadcast in that case.
   */
  async function ensureReady() {
    const startedAt = now();
    const noPromptDeadline = startedAt + config.promptGraceMs;
    const hardDeadline = startedAt + (password ? config.passwordTimeoutMs : config.manualTimeoutMs);

    for (;;) {
      if (shouldStop()) return { ok: false, reason: 'stopped', state: snapshot() };
      handleLines(tailer.readNewLines());
      if (state.succeeded) return { ok: true, state: snapshot() };

      if (state.prompted) {
        if (password) {
          if (state.attempts >= config.maxAttempts) {
            // One last read before declaring failure: the last attempt may have just succeeded.
            handleLines(tailer.readNewLines());
            if (state.succeeded) return { ok: true, state: snapshot() };
            return fail('attempts-exhausted');
          }
          const due = state.attempts === 0 || now() - state.lastAttemptAt >= config.retryDelayMs;
          if (due) await sendAttempt();
          if (now() >= hardDeadline) {
            handleLines(tailer.readNewLines());
            if (state.succeeded) return { ok: true, state: snapshot() };
            return fail('timeout');
          }
        } else if (manual) {
          if (now() >= hardDeadline) {
            handleLines(tailer.readNewLines());
            if (state.succeeded) return { ok: true, state: snapshot() };
            return fail('timeout');
          }
        } else {
          return fail('password-missing');
        }
      } else if (now() >= noPromptDeadline) {
        handleLines(tailer.readNewLines());
        if (state.succeeded) return { ok: true, state: snapshot() };
        if (!state.prompted) {
          state.notRequired = true;
          state.succeeded = true;
          emit('login-not-required');
          return { ok: true, state: snapshot() };
        }
      }
      await sleep(config.pollIntervalMs);
    }
  }

  return {
    ensureReady,
    async poll() {
      handleLines(tailer.readNewLines());
      return snapshot();
    },
    state: snapshot,
  };
}
