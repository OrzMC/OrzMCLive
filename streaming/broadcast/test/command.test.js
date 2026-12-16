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

test('nvenc uses the GPU encoder with level 4.2 at 60fps', () => {
  const { args, summary } = buildPushCommand({
    capture: { kind: 'lavfi' },
    video: { fps: 60, bitrate: '9000k', encoder: 'nvenc' },
    audio: { kind: 'lavfi' },
    ingestUrl: ingest,
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('-c:v h264_nvenc'));
  assert.ok(joined.includes('-level 4.2'), '1080p60 needs level 4.2');
  assert.ok(joined.includes('-rc cbr'));
  assert.ok(joined.includes('-g 120'), '2s keyframe at 60fps');
  assert.ok(!joined.includes('-sc_threshold'), 'x264-only flag must not reach nvenc');
  assert.ok(!joined.includes('-keyint_min'), 'x264-only flag must not reach nvenc');
  assert.ok(!joined.includes('-x264-params'), 'x264 params must not reach nvenc');
  assert.equal(summary.video.encoder, 'nvenc');
  assert.equal(summary.video.preset, 'p5');
});

test('x264 keeps level 4.1 at 30fps and reports the CBR settings', () => {
  const { args, summary } = buildPushCommand({
    capture: { kind: 'lavfi' },
    video: { fps: 30, bitrate: '6000k' },
    audio: { kind: 'lavfi' },
    ingestUrl: ingest,
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('-c:v libx264'));
  assert.ok(joined.includes('-level 4.1'));
  assert.ok(joined.includes('nal-hrd=cbr'));
  assert.equal(summary.video.encoder, 'x264');
  assert.equal(summary.video.rateControl, 'cbr');
});

test('validates YouTube official bitrate ranges for the live profile', async () => {
  const { parseBitrateKbps, validateYouTubeEncoding } = await import('../src/command.js');
  assert.equal(parseBitrateKbps('6000k'), 6000);
  assert.equal(parseBitrateKbps('6M'), 6000);
  assert.equal(parseBitrateKbps('6000000'), 6000);
  assert.equal(parseBitrateKbps('nope'), null);

  assert.equal(validateYouTubeEncoding({ resolution: '1080p', frameRate: '30fps', bitrate: '6000k' }).ok, true);
  assert.equal(validateYouTubeEncoding({ resolution: '1080p', frameRate: '30fps', bitrate: '4000k' }).ok, true);
  const tooHigh = validateYouTubeEncoding({ resolution: '1080p', frameRate: '30fps', bitrate: '9000k' });
  assert.equal(tooHigh.ok, false);
  assert.equal(tooHigh.reason, 'outside-official-range');
  const tooLow = validateYouTubeEncoding({ resolution: '1080p', frameRate: '30fps', bitrate: '2500k' });
  assert.equal(tooLow.ok, false);
  assert.equal(validateYouTubeEncoding({ resolution: '1080p', frameRate: '60fps', bitrate: '9000k' }).ok, true);
  assert.equal(validateYouTubeEncoding({ resolution: '720p', frameRate: '30fps', bitrate: '2500k' }).ok, true);
});

test('image capture loops a still image at the requested frame rate', async () => {
  const { buildPushCommand } = await import('../src/command.js');
  const { args, summary } = buildPushCommand({
    capture: { kind: 'image', path: 'standby.png' },
    video: { fps: 30, bitrate: '6000k' },
    audio: null,
    ingestUrl: 'rtmp://127.0.0.1:1935/live/x',
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('-loop 1'));
  assert.ok(joined.includes('-framerate 30'));
  assert.ok(joined.includes('-i standby.png'));
  assert.deepEqual(summary.capture, { kind: 'image', path: 'standby.png' });
  assert.ok(joined.includes('anullsrc'), 'standby keeps an audio track for YouTube');
});

test('--output-size scales and pads to a constant canvas even if capture resolution changes', async () => {
  const { buildPushCommand, parseOutputSize } = await import('../src/command.js');
  assert.deepEqual(parseOutputSize('1920x1080'), { width: 1920, height: 1080 });
  assert.throws(() => parseOutputSize('1920x1079'), /even/);
  const { args, summary } = buildPushCommand({
    capture: { kind: 'window', title: 'Minecraft 26.3' },
    video: { fps: 30, bitrate: '6000k', outputSize: '1920x1080' },
    audio: null,
    ingestUrl: 'rtmps://a.rtmps.youtube.com/live2/x',
    platform: 'win32',
  });
  const joined = args.join(' ');
  assert.ok(joined.includes('scale=1920:1080:force_original_aspect_ratio=decrease'));
  assert.ok(joined.includes('pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1'));
  assert.equal(summary.video.outputSize, '1920x1080');
});
