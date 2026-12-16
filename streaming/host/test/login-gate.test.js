import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoginGate } from '../src/login-gate.js';

const PASSWORD = 'gate-secret-pw-987';
const PROMPT = '[20:31:25] [Render thread/INFO]: [System] [CHAT] 请输入 /login <密码> 来登录';
const SUCCESS = '[20:31:36] [Render thread/INFO]: [System] [CHAT] 登录成功';

function queueTailer(lines) {
  return { readNewLines: () => lines.splice(0, lines.length) };
}

const fast = {
  promptGraceMs: 20,
  passwordTimeoutMs: 200,
  manualTimeoutMs: 200,
  maxAttempts: 2,
  retryDelayMs: 0,
  pollIntervalMs: 2,
};

test('auto-login types the command after a prompt and waits for success', async () => {
  const lines = [PROMPT];
  const sent = [];
  const events = [];
  const gate = createLoginGate({
    tailer: queueTailer(lines),
    password: PASSWORD,
    sendKeys: async (command) => {
      sent.push(command);
      lines.push(SUCCESS);
    },
    onEvent: (event) => events.push(event),
    options: fast,
    sleep: (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  });
  const result = await gate.ensureReady();
  assert.equal(result.ok, true);
  assert.deepEqual(sent, [`/login ${PASSWORD}`]);
  assert.deepEqual(events.map((event) => event.event), ['login-required', 'login-attempt', 'login-ok']);
  assert.ok(!JSON.stringify(events).includes(PASSWORD), 'password must never enter events');
});

test('prompt without a password blocks the broadcast instead of typing into a live chat', async () => {
  const sent = [];
  const events = [];
  const gate = createLoginGate({
    tailer: queueTailer([PROMPT]),
    password: '',
    manual: false,
    sendKeys: async (command) => sent.push(command),
    onEvent: (event) => events.push(event),
    options: fast,
  });
  const result = await gate.ensureReady();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'password-missing');
  assert.deepEqual(sent, [], 'must not send anything without a configured password');
  assert.ok(events.some((event) => event.event === 'login-failed' && event.reason === 'password-missing'));
});

test('manual mode waits for a human login without sending keys', async () => {
  const lines = [PROMPT];
  const sent = [];
  const events = [];
  let polls = 0;
  const tailer = {
    readNewLines: () => {
      polls += 1;
      if (polls === 3) lines.push(SUCCESS);
      return lines.splice(0, lines.length);
    },
  };
  const gate = createLoginGate({
    tailer,
    password: '',
    manual: true,
    sendKeys: async (command) => sent.push(command),
    onEvent: (event) => events.push(event),
    options: fast,
  });
  const result = await gate.ensureReady();
  assert.equal(result.ok, true);
  assert.deepEqual(sent, []);
  assert.ok(events.some((event) => event.event === 'login-ok'));
});

test('proceeds without login when the server never prompts', async () => {
  const events = [];
  const gate = createLoginGate({
    tailer: queueTailer([]),
    password: PASSWORD,
    onEvent: (event) => events.push(event),
    options: fast,
  });
  const result = await gate.ensureReady();
  assert.equal(result.ok, true);
  assert.equal(result.state.notRequired, true);
  assert.ok(events.some((event) => event.event === 'login-not-required'));
});

test('gives up after the attempt budget without leaking the password', async () => {
  const sent = [];
  const events = [];
  const gate = createLoginGate({
    tailer: queueTailer([PROMPT]),
    password: PASSWORD,
    sendKeys: async (command) => sent.push(command),
    onEvent: (event) => events.push(event),
    options: { ...fast, maxAttempts: 2 },
  });
  const result = await gate.ensureReady();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'attempts-exhausted');
  assert.equal(sent.length, 2);
  assert.ok(!JSON.stringify(events).includes(PASSWORD));
});
