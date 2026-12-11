import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPushCommand, YOUTUBE_INGEST } from '../src/command.js';
import { redactUrl, looksUnredacted } from '../../shared/url.js';

const KEY = 'unit-test-stream-key-should-never-appear';
const ingest = `${YOUTUBE_INGEST}/${KEY}`;

test('builds a YouTube-compatible H.264/AAC command', () => {
  const { args } = buildPushCommand({ capture: { kind: 'lavfi' }, video: { fps: 30, bitrate: '6000k' }, audio: { kind: 'lavfi' }, ingestUrl: ingest });
  const joined = args.join(' ');
  assert.ok(joined.includes('-c:v libx264'));
  assert.ok(joined.includes('-pix_fmt yuv420p'));
  assert.ok(joined.includes('-g 60'), 'keyframe interval should be 2s at 30fps');
  assert.ok(joined.includes('-c:a aac'));
  assert.ok(joined.includes('-f flv'));
  assert.equal(args.at(-1), ingest);
});

test('uses -an and no audio encoder when audio is disabled', () => {
  const { args } = buildPushCommand({ capture: { kind: 'lavfi' }, ingestUrl: ingest });
  assert.ok(args.includes('-an'));
  assert.ok(!args.includes('-c:a'));
});

test('supports window capture with an explicit title on Windows', () => {
  const { args } = buildPushCommand({ capture: { kind: 'window', title: 'Minecraft*' }, ingestUrl: ingest, platform: 'win32' });
  assert.ok(args.includes('title=Minecraft*'));
  assert.ok(args.includes('gdigrab'));
});

test('window capture is rejected off Windows', () => {
  for (const platform of ['linux', 'darwin']) {
    assert.throws(
      () => buildPushCommand({ capture: { kind: 'window', title: 'Minecraft*' }, ingestUrl: ingest, platform }),
      /only supported on Windows/,
    );
  }
});

test('desktop capture uses the platform-appropriate input', () => {
  const win = buildPushCommand({ capture: { kind: 'desktop' }, ingestUrl: ingest, platform: 'win32' }).args.join(' ');
  assert.ok(win.includes('-f gdigrab'));
  assert.ok(win.includes('-i desktop'));

  const linux = buildPushCommand({ capture: { kind: 'desktop' }, ingestUrl: ingest, platform: 'linux' }).args.join(' ');
  assert.ok(linux.includes('-f x11grab'));
  assert.ok(linux.includes('-i :0.0'), 'linux must pass a display name, never the word desktop');

  const linuxWithDisplay = buildPushCommand({
    capture: { kind: 'desktop', input: ':99.0', videoSize: '1280x720' },
    ingestUrl: ingest,
    platform: 'linux',
  }).args.join(' ');
  assert.ok(linuxWithDisplay.includes('-video_size 1280x720'));
  assert.ok(linuxWithDisplay.includes('-i :99.0'));

  const mac = buildPushCommand({ capture: { kind: 'desktop' }, ingestUrl: ingest, platform: 'darwin' }).args.join(' ');
  assert.ok(mac.includes('-f avfoundation'));
  assert.ok(mac.includes('-i 1:none'));
});

test('rejects unsupported capture kinds and a missing ingest URL', () => {
  assert.throws(() => buildPushCommand({ capture: { kind: 'magic' }, ingestUrl: ingest }), /unsupported capture.kind/);
  assert.throws(() => buildPushCommand({ capture: { kind: 'lavfi' } }), /ingestUrl is required/);
  assert.throws(() => buildPushCommand({}), /capture.kind is required/);
});

test('the summary never contains the stream key', () => {
  const { summary } = buildPushCommand({ capture: { kind: 'lavfi' }, ingestUrl: ingest });
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes(KEY));
  assert.equal(summary.ingest, redactUrl(ingest));
  assert.equal(looksUnredacted(JSON.stringify(summary)), false);
});
