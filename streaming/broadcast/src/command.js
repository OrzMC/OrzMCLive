import { redactUrl } from '../../shared/url.js';

export const YOUTUBE_INGEST = 'rtmps://a.rtmps.youtube.com/live2';

/**
 * Builds the ffmpeg argv for a single-source push. Returns an array (never a shell string) so the
 * stream key cannot be interpreted as shell syntax, plus a redacted summary for logs.
 */
export function buildPushCommand({
  capture,
  video = {},
  audio = null,
  ingestUrl,
  keyframeSeconds = 2,
  platform = process.platform,
}) {
  if (!capture || typeof capture.kind !== 'string') {
    throw new Error('capture.kind is required (desktop | window | lavfi | file)');
  }
  if (!ingestUrl) throw new Error('ingestUrl is required');

  const fps = positive(video.fps, 30);
  const args = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'warning'];

  // ---- input ----
  // macOS can capture screen and system audio from one avfoundation input, which avoids
  // two independent clocks drifting apart. Windows/Linux need one input per source.
  const sharedAvf = platform === 'darwin' && capture.kind === 'desktop' && audio?.kind === 'avfoundation';
  args.push(...captureArgs(capture, platform, sharedAvf ? audio : null));
  if (audio && !sharedAvf) args.push(...audioArgs(audio, platform));
  // YouTube does not start a broadcast for a video-only stream: a host without a capture device
  // (servers, CI, Windows hosts with no loopback) was left ready with healthStatus=noData. Feed an
  // anullsrc track instead of using -an so the ingest always carries audio.
  const silentAudio = !audio;
  if (silentAudio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  }
  args.push('-map', '0:v:0', '-map', silentAudio ? '1:a:0' : (sharedAvf ? '0:a:0' : '1:a:0'));

  // ---- encoding: YouTube Live encoder settings (H.264 High, 2s keyframe, CBR) ----
  // zerolatency was dropping B-frames and lookahead, which is exactly what makes a live picture look
  // soft and blocky at the same bitrate. Defaults now follow the platform guidance; --tune and
  // --preset are still available for hosts that cannot afford the extra CPU.
  const bitrate = video.bitrate ?? '6000k';
  const gop = String(Math.max(1, Math.round(fps * keyframeSeconds)));
  const encoder = video.encoder === 'nvenc' ? 'h264_nvenc' : 'libx264';
  // H.264 level caps the macroblock rate: 4.1 tops out at 1080p30, 1080p60 needs 4.2.
  const h264Level = fps > 30 ? '4.2' : '4.1';
  if (encoder === 'h264_nvenc') {
    // GPU encoding for hosts where x264 cannot keep up with 1080p60: the picture no longer stutters
    // because the CPU is busy, and at 9 Mbps Turing NVENC is close to x264 veryfast quality.
    args.push(
      '-c:v', 'h264_nvenc',
      '-preset', video.preset ?? 'p5',
      '-tune', video.tune ?? 'hq',
      '-rc', 'cbr',
      '-profile:v', 'high',
      '-level', h264Level,
      '-pix_fmt', 'yuv420p',
      // h264_nvenc has no keyint_min/sc_threshold (x264-only): a fixed -g is enough.
      '-g', gop,
      '-b:v', bitrate,
      '-maxrate', video.maxrate ?? bitrate,
      '-bufsize', video.bufsize ?? deriveBufsize(bitrate),
      '-bf', '3',
      '-spatial-aq', '1',
      '-temporal-aq', '1',
      '-rc-lookahead', '20',
      '-r', String(fps),
    );
  } else {
    args.push(
      '-c:v', 'libx264',
      '-preset', video.preset ?? 'faster',
      '-profile:v', 'high',
      '-level', h264Level,
      '-pix_fmt', 'yuv420p',
      '-g', gop,
      '-keyint_min', gop,
      '-sc_threshold', '0',
      '-b:v', bitrate,
      // CBR with a 2x buffer keeps the encoder from starving during busy scenes.
      '-minrate', video.minrate ?? bitrate,
      '-maxrate', video.maxrate ?? bitrate,
      '-bufsize', video.bufsize ?? deriveBufsize(bitrate),
      '-x264-params', 'nal-hrd=cbr:force-cfr=1',
      '-bf', '3',
      '-r', String(fps),
    );
    if (video.tune) args.push('-tune', video.tune);
  }
  // A fixed output canvas keeps the encoded resolution constant even when the captured window is
  // resized mid-stream (gdigrab keeps its initial buffer size otherwise, which mixes stale pixels
  // with the new frame size). Without --output-size keep the legacy even-dimension scale.
  const outputSize = parseOutputSize(video.outputSize);
  if (outputSize) {
    args.push('-vf', `scale=${outputSize.width}:${outputSize.height}:force_original_aspect_ratio=decrease,pad=${outputSize.width}:${outputSize.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`);
  } else {
    args.push('-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2');
  }
  args.push('-c:a', 'aac', '-b:a', audio?.bitrate ?? '192k', '-ar', '48000', '-ac', '2');

  // ---- output ----
  args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', ingestUrl);

  return {
    args,
    summary: {
      capture: describeCapture(capture),
      video: {
        fps,
        bitrate,
        keyframeSeconds,
        encoder: encoder === 'h264_nvenc' ? 'nvenc' : 'x264',
        preset: video.preset ?? (encoder === 'h264_nvenc' ? 'p5' : 'faster'),
        profile: 'high',
        outputSize: outputSize ? `${outputSize.width}x${outputSize.height}` : null,
        rateControl: 'cbr',
        tune: video.tune ?? null,
      },
      audio: audio ? { kind: audio.kind, device: audio.device ?? null, bitrate: audio.bitrate ?? '192k' } : { kind: 'silent' },
      ingest: redactUrl(ingestUrl),
    },
  };
}

export function parseOutputSize(value) {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d+)x(\d+)$/i.exec(String(value).trim());
  if (!match) throw new Error('--output-size must look like 1920x1080');
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!(width > 0) || !(height > 0) || width % 2 !== 0 || height % 2 !== 0) {
    throw new Error('--output-size must be positive even dimensions');
  }
  return { width, height };
}

function deriveBufsize(bitrate) {
  const match = /^(\d+)([kKmM]?)$/.exec(String(bitrate));
  if (!match) return '12000k';
  const value = Number(match[1]) * (match[2].toLowerCase() === 'm' ? 1000 : 1);
  return `${value * 2}k`;
}

function captureArgs(capture, platform = process.platform, sharedAudio = null) {
  const fps = positive(capture.fps, 30);
  switch (capture.kind) {
    case 'desktop':
      return desktopCapture(capture, fps, platform, sharedAudio);
    case 'window':
      if (platform !== 'win32') {
        throw new Error('window capture is only supported on Windows (gdigrab); use desktop capture here');
      }
      // A larger thread queue keeps gdigrab feeding frames while the dshow audio device hiccups.
      return ['-thread_queue_size', '1024', '-f', 'gdigrab', '-framerate', String(fps), '-i', `title=${capture.title}`];
    case 'lavfi':
      return ['-re', '-f', 'lavfi', '-i', capture.input ?? 'testsrc=size=1280x720:rate=30'];
    case 'file':
      return ['-re', '-stream_loop', String(capture.loop ?? -1), '-i', capture.path];
    case 'image':
      // Still image used as the standby screen while the Minecraft client reconnects.
      return ['-loop', '1', '-framerate', String(fps), '-i', capture.path];
    default:
      throw new Error(`unsupported capture.kind: ${capture.kind}`);
  }
}

/**
 * Desktop capture differs per platform:
 *   Windows: gdigrab "desktop"
 *   Linux:   x11grab against $DISPLAY (a display name, not the word "desktop")
 *   macOS:   avfoundation, screen index on the video side and "none" for audio
 */
function desktopCapture(capture, fps, platform = process.platform, sharedAudio = null) {
  if (platform === 'win32') {
    return ['-f', 'gdigrab', '-framerate', String(fps), '-i', capture.input ?? 'desktop'];
  }
  if (platform === 'darwin') {
    const screen = capture.screenIndex ?? '1';
    const audioIndex = sharedAudio ? String(sharedAudio.device ?? '0') : 'none';
    return ['-f', 'avfoundation', '-framerate', String(fps), '-i', `${screen}:${audioIndex}`];
  }
  const display = capture.input ?? process.env.DISPLAY ?? ':0.0';
  const args = ['-f', 'x11grab', '-framerate', String(fps)];
  if (capture.videoSize) args.push('-video_size', capture.videoSize);
  args.push('-i', display);
  return args;
}

/**
 * Audio sources differ per platform:
 *   none          no audio track (-an)
 *   lavfi         generated tone (tests)
 *   device        one named device:
 *                   Windows  dshow  audio="<device name>"
 *                   Linux    pulse/alsa  <source>
 *                   macOS    avfoundation  none:<index>
 *   desktop       system output (loopback):
 *                   Linux    pulse  <sink>.monitor
 *                   macOS    avfoundation  none:<index>
 *                   Windows  not available through ffmpeg dshow; use "Stereo Mix" or a virtual cable
 *   avfoundation  macOS only: paired with the screen input so both come from one device
 */
function audioArgs(audio, platform = process.platform) {
  switch (audio.kind) {
    case 'none':
      return [];
    case 'lavfi':
      return ['-f', 'lavfi', '-i', audio.input ?? 'sine=frequency=440:sample_rate=48000'];
    case 'device':
      return deviceAudio(audio, platform);
    case 'desktop':
      return desktopAudio(audio, platform);
    case 'avfoundation':
      if (platform !== 'darwin') throw new Error('audio kind avfoundation is macOS only');
      return ['-f', 'avfoundation', '-i', 'none:' + String(audio.device ?? '0')];
    default:
      throw new Error(`unsupported audio.kind: ${audio.kind}`);
  }
}

function deviceAudio(audio, platform) {
  if (platform === 'win32') {
    if (!audio.device) {
      throw new Error('Windows audio needs --audio-device "<dshow device name>" (run --list-audio to list them)');
    }
    // 50ms dshow buffer: the Windows default makes ffmpeg block on a busy Stereo Mix/virtual cable.
    return ['-f', 'dshow', '-audio_buffer_size', '50', '-i', 'audio=' + audio.device];
  }
  if (platform === 'darwin') {
    return ['-f', 'avfoundation', '-i', 'none:' + String(audio.device ?? '0')];
  }
  return ['-f', audio.format ?? 'pulse', '-i', audio.device ?? 'default'];
}

function desktopAudio(audio, platform) {
  if (platform === 'linux') {
    const source = audio.device ?? String(audio.sink ?? 'default') + '.monitor';
    return ['-f', 'pulse', '-i', source];
  }
  if (platform === 'darwin') {
    return ['-f', 'avfoundation', '-i', 'none:' + String(audio.device ?? '0')];
  }
  throw new Error('Windows cannot capture desktop audio through ffmpeg dshow; enable "Stereo Mix" or a virtual cable and pass it as --audio-device');
}
function describeCapture(capture) {
  if (capture.kind === 'window') return { kind: 'window', title: capture.title };
  if (capture.kind === 'file') return { kind: 'file', path: capture.path };
  if (capture.kind === 'image') return { kind: 'image', path: capture.path };
  return { kind: capture.kind };
}

function positive(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * YouTube Live recommended video bitrate ranges (kbps), from the platform's live encoder settings.
 * 1080p30 = 3000–6000 kbps (current host profile); 1080p60 = 4500–9000 kbps.
 */
export const YOUTUBE_VIDEO_BITRATE_KBPS = Object.freeze({
  '2160p30': [13000, 34000], '2160p60': [20000, 51000],
  '1440p30': [6000, 13000], '1440p60': [9000, 18000],
  '1080p30': [3000, 6000], '1080p60': [4500, 9000],
  '720p30': [1500, 4000], '720p60': [2250, 6000],
  '480p30': [500, 2000], '480p60': [750, 3000],
  '360p30': [400, 1000], '360p60': [600, 1500],
  '240p30': [300, 700],
});

/** Parses `6000k` / `6M` / `6000000` into kbps; returns null for unrecognised values. */
export function parseBitrateKbps(value) {
  const match = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 'm') return amount * 1000;
  if (unit === 'k') return amount;
  return amount / 1000;
}

export function validateYouTubeEncoding({ resolution = '1080p', frameRate = '30fps', bitrate } = {}) {
  const fps = Number(String(frameRate).replace(/fps$/i, ''));
  const key = `${resolution}${Number.isFinite(fps) ? fps : 30}`;
  const range = YOUTUBE_VIDEO_BITRATE_KBPS[key];
  const kbps = parseBitrateKbps(bitrate);
  if (!range) return { ok: true, key, kbps, checked: false };
  if (kbps === null) return { ok: false, key, kbps, minKbps: range[0], maxKbps: range[1], checked: true, reason: 'bitrate-unparseable' };
  const ok = kbps >= range[0] && kbps <= range[1];
  return {
    ok,
    key,
    kbps,
    minKbps: range[0],
    maxKbps: range[1],
    checked: true,
    reason: ok ? null : 'outside-official-range',
  };
}
