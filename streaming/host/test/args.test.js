import test from 'node:test';
import assert from 'node:assert/strict';
import { applyUsernameArg, splitArgs } from '../src/args.js';

test('splits quoted client arguments without a shell', () => {
  assert.deepEqual(splitArgs('client -v 26.3 -u "camera bot" -s example.org'), [
    'client', '-v', '26.3', '-u', 'camera bot', '-s', 'example.org',
  ]);
});

test('ORZMC_ACCOUNT overrides -u / --username in the client args', () => {
  const base = ['client', '-v', '26.3', '-u', '<camera-account>', '-s', 'example.org'];
  const out = applyUsernameArg(base, 'camera_bot');
  assert.deepEqual(out, ['client', '-v', '26.3', '-u', 'camera_bot', '-s', 'example.org']);
  assert.equal(base[4], '<camera-account>', 'input must not be mutated');
  assert.deepEqual(applyUsernameArg(['client', '--username=old'], 'new'), ['client', '--username=new']);
});

test('appends -u when the client args do not carry a username', () => {
  assert.deepEqual(applyUsernameArg(['client', '-v', '26.3', '-s', 'example.org'], 'cam'), [
    'client', '-v', '26.3', '-s', 'example.org', '-u', 'cam',
  ]);
});

test('leaves args untouched for an empty account', () => {
  const base = ['client', '-v', '26.3'];
  assert.deepEqual(applyUsernameArg(base, ''), base);
  assert.deepEqual(applyUsernameArg(base, '   '), base);
  assert.deepEqual(applyUsernameArg(base, null), base);
});
