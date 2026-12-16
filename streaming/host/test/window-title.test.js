import test from 'node:test';
import assert from 'node:assert/strict';
import { hasTitleArg, isInGameTitle, replaceTitleArg } from '../src/window-title.js';

test('replaces an existing --title value', () => {
  const args = ['--live-api', '--supervise', '--capture', 'window', '--title', 'Minecraft 26.3', '--fps', '30'];
  const out = replaceTitleArg(args, 'Minecraft 26.3 - Multiplayer (3rd-party Server)');
  assert.equal(out[out.indexOf('--title') + 1], 'Minecraft 26.3 - Multiplayer (3rd-party Server)');
  assert.equal(args[args.indexOf('--title') + 1], 'Minecraft 26.3', 'input must not be mutated');
  assert.equal(out.length, args.length);
});

test('leaves args untouched when there is no --title or no detected title', () => {
  const args = ['--capture', 'desktop', '--fps', '30'];
  assert.deepEqual(replaceTitleArg(args, 'Minecraft'), args);
  assert.deepEqual(replaceTitleArg(['--title', 'x'], null), ['--title', 'x']);
  assert.equal(hasTitleArg(args), false);
  assert.equal(hasTitleArg(['--title', 'x']), true);
});

test('distinguishes the main-menu title from an in-game window title', () => {
  assert.equal(isInGameTitle('Minecraft 26.3'), false);
  assert.equal(isInGameTitle('Minecraft 26.3 - Multiplayer (3rd-party Server)'), true);
  assert.equal(isInGameTitle('Minecraft 26.3 - Singleplayer'), true);
  assert.equal(isInGameTitle(null), false);
});
