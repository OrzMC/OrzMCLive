import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLoginCommand,
  createLoginWatcher,
  findLoginPrompt,
  findLoginSuccess,
} from '../src/login.js';

const PASSWORD = 'super-secret-pw-123';

function watcherWith({ lines, sendKeys, options, now }) {
  let cursor = 0;
  const events = [];
  const watcher = createLoginWatcher({
    readNewLines: () => {
      const next = lines.slice(cursor);
      cursor = lines.length;
      return next;
    },
    sendKeys: sendKeys ?? (() => {}),
    password: PASSWORD,
    onEvent: (event) => events.push(event),
    options,
    now,
    delay: async () => {},
  });
  return { watcher, events };
}

test('recognises the common login prompts', () => {
  assert.ok(findLoginPrompt('Please login with /login <password>'));
  assert.ok(findLoginPrompt('请使用 /login 登录'));
  assert.ok(findLoginPrompt('You must authenticate before playing'));
  assert.equal(findLoginPrompt('Joined the game'), null);
  assert.equal(findLoginPrompt(''), null);
  assert.equal(findLoginPrompt(null), null);
});

test('recognises success lines', () => {
  assert.ok(findLoginSuccess('You are now logged in!'));
  assert.ok(findLoginSuccess('登录成功'));
  assert.equal(findLoginSuccess('Please login with /login <password>'), false);
});

test('builds the command and rejects a password that could inject extra commands', () => {
  assert.equal(buildLoginCommand(PASSWORD), `/login ${PASSWORD}`);
  assert.throws(() => buildLoginCommand(''), /empty/);
  assert.throws(() => buildLoginCommand('a\nb'), /line breaks/);
});

test('types the login command once the prompt appears, then reports success', async () => {
  const sent = [];
  const lines = ['[Server] Please login with /login <password>'];
  const { watcher, events } = watcherWith({ lines, sendKeys: (command) => sent.push(command) });

  await watcher.poll();
  assert.deepEqual(sent, [`/login ${PASSWORD}`]);
  assert.deepEqual(events.map((event) => event.event), ['login-required', 'login-attempt']);

  lines.push('[Server] You are now logged in!');
  const state = await watcher.poll();
  assert.equal(state.succeeded, true);
  assert.ok(events.some((event) => event.event === 'login-ok'));
});

test('gives up after the attempt budget and reports failure', async () => {
  const sent = [];
  let clock = 0;
  const lines = ['Please login with /login'];
  const { watcher, events } = watcherWith({
    lines,
    sendKeys: (command) => sent.push(command),
    options: { maxAttempts: 2, retryDelayMs: 0 },
    now: () => clock,
  });

  await watcher.poll();
  clock += 10_000;
  await watcher.poll();
  clock += 10_000;
  await watcher.poll();

  assert.equal(sent.length, 2, 'stops at maxAttempts');
  assert.ok(events.some((event) => event.event === 'login-failed'));
  assert.equal(watcher.state.succeeded, false);
});

test('the password never appears in any emitted event', async () => {
  const events = [];
  const lines = ['Please login with /login'];
  const watcher = createLoginWatcher({
    readNewLines: () => lines.splice(0, lines.length),
    sendKeys: () => {},
    password: PASSWORD,
    onEvent: (event) => events.push(event),
    options: { maxAttempts: 1 },
    delay: async () => {},
  });
  await watcher.poll();
  await watcher.poll();
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes(PASSWORD), 'secret leaked into events');
  assert.ok(serialized.includes('login-failed'));
});

test('run() stops early when the login succeeds', async () => {
  const lines = ['Please login with /login'];
  let polls = 0;
  const watcher = createLoginWatcher({
    readNewLines: () => {
      polls += 1;
      if (polls === 1) return ['Please login with /login'];
      return ['You are now logged in!'];
    },
    sendKeys: () => {},
    password: PASSWORD,
    delay: async () => {},
    onEvent: () => {},
  });
  const result = await watcher.run({ timeoutMs: 5_000 });
  assert.equal(result.succeeded, true);
  assert.ok(polls >= 2);
});

test('recognises the prompts seen on the real AuthMe server', () => {
  const prompts = [
    '[19:41:33] [Render thread/INFO]: [System] [CHAT] 请输入 /login <密码> 来登录',
    '[21:09:10] [Render thread/INFO]: [System] [CHAT] 请登录后继续游戏。输入 /login <密码>',
  ];
  for (const line of prompts) {
    assert.ok(findLoginPrompt(line), `should match: ${line}`);
  }
  assert.equal(findLoginPrompt('[21:05:50] [Render thread/INFO]: [System] [CHAT] 登录成功'), null);
});
