import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, redactUrl, looksUnredacted } from '../../shared/url.js';

const KEY = 'abcd-efgh-ijkl-mnop-qrst';
const ingest = `rtmps://a.rtmps.youtube.com/live2/${KEY}`;

test('redacts the ingest key from arbitrary text', () => {
  const stderr = `Error opening output file ${ingest}. Error opening output files: Error number -138`;
  const out = redactSecrets(stderr, ingest);
  assert.ok(!out.includes(KEY));
  assert.ok(out.includes('live2/<redacted>'));
  assert.ok(out.includes('Error number -138'));
});

test('redacts any live2 key even without the known ingest URL', () => {
  const out = redactSecrets('failed: rtmps://a.rtmps.youtube.com/live2/zzzz-yyyy-xxxx-wwww', undefined);
  assert.ok(!out.includes('zzzz-yyyy-xxxx-wwww'));
  assert.equal(looksUnredacted(out), false);
});

test('leaves non-secret text untouched', () => {
  assert.equal(redactSecrets('frame=120 fps=30', ingest), 'frame=120 fps=30');
  assert.equal(redactUrl(ingest), 'rtmps://a.rtmps.youtube.com/<redacted>');
});
