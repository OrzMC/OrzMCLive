/**
 * Unattended `/login` for servers that require AuthMe-style authentication (ADR-0011).
 *
 * The agent only has the seam: it reads new client-log lines, recognises a login prompt, and asks an
 * injected `sendKeys` to type the command. The real keystroke injection lives in the host script so
 * this module stays testable and never touches the password beyond handing it to that one callback.
 *
 * The password must never appear in an event, an error message, or a log line.
 */

export const DEFAULT_LOGIN_PROMPTS = Object.freeze([
  /please\s+(?:log\s*in|login|authenticate)/i,
  /please\s+use\s+\/login/i,
  /\/login\s*<password>|use\s+\/login/i,
  /please\s+login\s+with\s+\/login/i,
  /must\s+(?:log\s*in|login|authenticate)/i,
  /authenticate\s+before/i,
  /请(?:先)?登录|请使用\s*\/login|请输入\s*\/login|输入\s*\/login\s*<密码>|登录后(?:才能|方可)/,
]);

export const DEFAULT_LOGIN_SUCCESS = Object.freeze([
  /logged\s+in\s+successfully/i,
  /successfully\s+logged\s+in/i,
  /now\s+logged\s+in/i,
  /login\s+successful/i,
  /登录成功|已登录|欢迎回来/,
]);

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 4_000;

/** Returns the matched prompt text, or null. Case-insensitive; the first matching pattern wins. */
export function findLoginPrompt(line, prompts = DEFAULT_LOGIN_PROMPTS) {
  if (typeof line !== 'string' || line.length === 0) return null;
  for (const pattern of prompts) {
    const match = pattern.exec(line);
    if (match) return match[0];
  }
  return null;
}

/** Returns true when the line reports a successful login. */
export function findLoginSuccess(line, patterns = DEFAULT_LOGIN_SUCCESS) {
  if (typeof line !== 'string' || line.length === 0) return false;
  return patterns.some((pattern) => pattern.test(line));
}

/**
 * Builds the command typed into chat. It is exposed for tests and for logging the *shape* of the
 * command, never the secret.
 */
export function buildLoginCommand(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('login password is empty');
  }
  // A newline would let the password inject extra chat commands.
  if (/[\r\n]/.test(password)) {
    throw new Error('login password must not contain line breaks');
  }
  return `/login ${password}`;
}

/**
 * Login state machine.
 *
 * @param {object} deps
 * @param {() => string[]|Promise<string[]>} deps.readNewLines  returns lines appended since the last call
 * @param {(command: string) => void|Promise<void>} deps.sendKeys types the command into the game chat
 * @param {string} deps.password                                secret, never logged
 * @param {(event: object) => void} [deps.onEvent]              receives login-* events without the password
 * @param {object} [deps.options]
 */
export function createLoginWatcher({
  readNewLines,
  sendKeys,
  password,
  onEvent = () => {},
  options = {},
  now = () => Date.now(),
  delay = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
}) {
  if (typeof readNewLines !== 'function') throw new Error('readNewLines is required');
  if (typeof sendKeys !== 'function') throw new Error('sendKeys is required');
  if (typeof password !== 'string' || password.length === 0) throw new Error('password is required');

  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const prompts = options.prompts ?? DEFAULT_LOGIN_PROMPTS;
  const successPatterns = options.successPatterns ?? DEFAULT_LOGIN_SUCCESS;

  const state = {
    prompted: false,
    attempts: 0,
    succeeded: false,
    failed: false,
    lastAttemptAt: 0,
    lastPrompt: null,
  };

  async function handleLines(lines) {
    for (const line of lines ?? []) {
      if (findLoginSuccess(line, successPatterns)) {
        if (!state.succeeded) {
          state.succeeded = true;
          state.failed = false;
          onEvent({ event: 'login-ok', at: new Date(now()).toISOString(), attempts: state.attempts });
        }
        continue;
      }
      const prompt = findLoginPrompt(line, prompts);
      if (!prompt) continue;
      state.lastPrompt = prompt;
      if (!state.prompted) {
        state.prompted = true;
        onEvent({ event: 'login-required', at: new Date(now()).toISOString(), prompt });
      }
    }
  }

  /**
   * Attempts are driven by time, not by new prompt lines: a server usually prints the login hint once,
   * so waiting for another line would never retry after a dropped keystroke.
   */
  async function maybeAttempt() {
    if (!state.prompted || state.succeeded || state.failed) return;
    if (state.attempts >= maxAttempts) {
      state.failed = true;
      onEvent({
        event: 'login-failed',
        at: new Date(now()).toISOString(),
        attempts: state.attempts,
        // Shape only: never the secret.
        command: '/login <password>',
      });
      return;
    }
    if (state.attempts > 0 && now() - state.lastAttemptAt < retryDelayMs) return;
    state.attempts += 1;
    state.lastAttemptAt = now();
    onEvent({ event: 'login-attempt', at: new Date(now()).toISOString(), attempt: state.attempts });
    await sendKeys(buildLoginCommand(password));
  }

  return {
    /** One poll: read whatever the client wrote since the last call, then retry if still pending. */
    async poll() {
      const lines = await readNewLines();
      await handleLines(lines);
      await maybeAttempt();
      return snapshot();
    },
    /** Convenience for hosts: poll until success, failure, or the deadline. */
    async run({ timeoutMs = 60_000 } = {}) {
      const deadline = now() + timeoutMs;
      while (!state.succeeded && !state.failed && now() < deadline) {
        await this.poll();
        if (state.succeeded || state.failed) break;
        await delay(1_000);
      }
      if (!state.succeeded && !state.failed) {
        state.failed = true;
        onEvent({ event: 'login-failed', at: new Date(now()).toISOString(), attempts: state.attempts, reason: 'timeout' });
      }
      return snapshot();
    },
    get state() {
      return snapshot();
    },
  };

  function snapshot() {
    return {
      prompted: state.prompted,
      attempts: state.attempts,
      succeeded: state.succeeded,
      failed: state.failed,
      // Exposed only so the host can decide whether to block the push; it is not a secret.
      lastPrompt: state.lastPrompt,
    };
  }
}
