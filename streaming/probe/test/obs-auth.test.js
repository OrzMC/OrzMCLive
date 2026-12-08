import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { obsAuthentication } from '../src/obs-auth.js';

const PASSWORD = 'unit-test-password';
const SALT = 'unit-test-salt';
const CHALLENGE = 'unit-test-challenge';

test('follows the documented obs-websocket 5.x formula', () => {
  const secret = createHash('sha256').update(PASSWORD + SALT, 'utf8').digest('base64');
  const expected = createHash('sha256').update(secret + CHALLENGE, 'utf8').digest('base64');
  assert.equal(obsAuthentication(PASSWORD, SALT, CHALLENGE), expected);
  assert.equal(obsAuthentication(PASSWORD, SALT, CHALLENGE).length, 44);
});

test('depends on both the salt and the challenge', () => {
  const base = obsAuthentication(PASSWORD, SALT, CHALLENGE);
  assert.notEqual(base, obsAuthentication(PASSWORD, SALT + 'x', CHALLENGE));
  assert.notEqual(base, obsAuthentication(PASSWORD, SALT, CHALLENGE + 'x'));
  assert.notEqual(base, obsAuthentication(PASSWORD + 'x', SALT, CHALLENGE));
});
