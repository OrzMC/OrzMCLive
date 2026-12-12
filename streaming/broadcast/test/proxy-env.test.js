import test from 'node:test';
import assert from 'node:assert/strict';
import { ffmpegEnv, PROXY_ENV_KEYS } from '../src/proxy-env.js';

test('strips proxy variables for ffmpeg by default', () => {
  const env = { PATH: '/usr/bin', HTTPS_PROXY: 'http://127.0.0.1:7897', https_proxy: 'x', ALL_PROXY: 'y' };
  const out = ffmpegEnv(env);
  for (const key of PROXY_ENV_KEYS) assert.equal(out[key], undefined, `${key} must be removed`);
  assert.equal(out.PATH, '/usr/bin');
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897', 'input must not be mutated');
});

test('keeps proxy variables when explicitly requested', () => {
  const env = { HTTPS_PROXY: 'http://127.0.0.1:7897' };
  assert.equal(ffmpegEnv(env, { keepProxy: true }).HTTPS_PROXY, 'http://127.0.0.1:7897');
});
