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

test('feeds a silent anullsrc track when audio is disabled', () => {
  const { args } = buildPushCommand({ capture: { kind: 'lavfi' }, ingestUrl: ingest });
  const joined = args.join(' ');
  assert.ok(!args.includes('-an'), '-an would leave the stream video-only');
  assert.ok(joined.includes('anullsrc=channel_layout=stereo'), 'silent audio source is present');
  assert.ok(joined.includes('-c:a aac'), 'the silent track is still encoded as AAC');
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

test('maps video and a Windows dshow device explicitly', () => {
  const { args } = buildPushCommand({
    capture: { kind: 'window', title: 'Minecraft*' },
    audio: { kind: 'device', device: 'CABLE Output (VB-Audio Virtual Cable)' },
    ingestUrl: ingest,
    platform: 'win32',
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('-f dshow'));
  assert.ok(args.includes('audio=CABLE Output (VB-Audio Virtual Cable)'));
  assert.ok(joined.includes('-map 0:v:0 -map 1:a:0'));
  assert.ok(joined.includes('-c:a aac'));
});

test('uses the pulse monitor source for Linux desktop audio', () => {
  const withSink = buildPushCommand({
    capture: { kind: 'desktop' },
    audio: { kind: 'desktop', sink: 'alsa_output.pci-0000_00_1f.3' },
    ingestUrl: ingest,
    platform: 'linux',
  }).args.join(' ');
  assert.ok(withSink.includes('-f pulse -i alsa_output.pci-0000_00_1f.3.monitor'));

  const explicit = buildPushCommand({
    capture: { kind: 'desktop' },
    audio: { kind: 'device', device: 'my_monitor', format: 'alsa' },
    ingestUrl: ingest,
    platform: 'linux',
  }).args.join(' ');
  assert.ok(explicit.includes('-f alsa -i my_monitor'));
});

test('macOS pairs screen and audio in a single avfoundation input', () => {
  const { args } = buildPushCommand({
    capture: { kind: 'desktop' },
    audio: { kind: 'avfoundation', device: '2' },
    ingestUrl: ingest,
    platform: 'darwin',
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('-f avfoundation -framerate 30 -i 1:2'));
  assert.equal(joined.split('-f avfoundation').length - 1, 1, 'must not open avfoundation twice');
  assert.ok(joined.includes('-map 0:v:0 -map 0:a:0'));
});

test('macOS can also take audio as a separate avfoundation input', () => {
  const joined = buildPushCommand({
    capture: { kind: 'desktop' },
    audio: { kind: 'device', device: '0' },
    ingestUrl: ingest,
    platform: 'darwin',
  }).args.join(' ');
  assert.ok(joined.includes('-i 1:none'), 'screen input carries no audio in this mode');
  assert.ok(joined.includes('-i none:0'), 'audio comes from a second avfoundation input');
  assert.ok(joined.includes('-map 0:v:0 -map 1:a:0'));
});

test('rejects desktop audio on Windows with actionable guidance', () => {
  assert.throws(
    () => buildPushCommand({ capture: { kind: 'desktop' }, audio: { kind: 'desktop' }, ingestUrl: ingest, platform: 'win32' }),
    /Stereo Mix|virtual cable/,
  );
});

test('rejects a Windows device without a name', () => {
  assert.throws(
    () => buildPushCommand({ capture: { kind: 'desktop' }, audio: { kind: 'device' }, ingestUrl: ingest, platform: 'win32' }),
    /--audio-device/,
  );
});

test('the audio summary records the device but keeps no secrets', () => {
  const { summary } = buildPushCommand({
    capture: { kind: 'desktop' },
    audio: { kind: 'device', device: 'CABLE Output' },
    ingestUrl: ingest,
    platform: 'win32',
  });
  assert.equal(summary.audio.device, 'CABLE Output');
  assert.ok(!JSON.stringify(summary).includes(KEY));
});
