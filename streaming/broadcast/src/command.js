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
  args.push(...captureArgs(capture, platform));
  if (audio) args.push(...audioArgs(audio, platform));

  // ---- encoding: YouTube wants H.264 + AAC, keyframe interval <= 4s ----
  args.push(
    '-c:v', 'libx264',
    '-preset', video.preset ?? 'veryfast',
    '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-g', String(Math.max(1, Math.round(fps * keyframeSeconds))),
    '-keyint_min', String(Math.max(1, Math.round(fps * keyframeSeconds))),
    '-sc_threshold', '0',
    '-b:v', video.bitrate ?? '4000k',
    '-maxrate', video.maxrate ?? video.bitrate ?? '4000k',
    '-bufsize', video.bufsize ?? '8000k',
    '-r', String(fps),
  );
  if (audio) {
    args.push('-c:a', 'aac', '-b:a', audio.bitrate ?? '128k', '-ar', '48000', '-ac', '2');
  } else {
    args.push('-an');
  }

  // ---- output ----
  args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', ingestUrl);

  return {
    args,
    summary: {
      capture: describeCapture(capture),
      video: { fps, bitrate: video.bitrate ?? '4000k', keyframeSeconds },
      audio: audio ? { kind: audio.kind, bitrate: audio.bitrate ?? '128k' } : null,
      ingest: redactUrl(ingestUrl),
    },
  };
}

function captureArgs(capture, platform = process.platform) {
  const fps = positive(capture.fps, 30);
  switch (capture.kind) {
    case 'desktop':
      return desktopCapture(capture, fps, platform);
    case 'window':
      if (platform !== 'win32') {
        throw new Error('window capture is only supported on Windows (gdigrab); use desktop capture here');
      }
      return ['-f', 'gdigrab', '-framerate', String(fps), '-i', `title=${capture.title}`];
    case 'lavfi':
      return ['-re', '-f', 'lavfi', '-i', capture.input ?? 'testsrc=size=1280x720:rate=30'];
    case 'file':
      return ['-re', '-stream_loop', String(capture.loop ?? -1), '-i', capture.path];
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
function desktopCapture(capture, fps, platform = process.platform) {
  if (platform === 'win32') {
    return ['-f', 'gdigrab', '-framerate', String(fps), '-i', capture.input ?? 'desktop'];
  }
  if (platform === 'darwin') {
    const index = capture.screenIndex ?? '1';
    return ['-f', 'avfoundation', '-framerate', String(fps), '-i', `${index}:none`];
  }
  const display = capture.input ?? process.env.DISPLAY ?? ':0.0';
  const args = ['-f', 'x11grab', '-framerate', String(fps)];
  if (capture.videoSize) args.push('-video_size', capture.videoSize);
  args.push('-i', display);
  return args;
}

function audioArgs(audio, platform = process.platform) {
  if (audio.kind === 'none') return [];
  if (audio.kind === 'device') {
    const format = audio.format ?? (platform === 'win32' ? 'dshow' : 'alsa');
    return ['-f', format, '-i', `audio=${audio.device}`];
  }
  if (audio.kind === 'lavfi') {
    return ['-f', 'lavfi', '-i', audio.input ?? 'sine=frequency=440:sample_rate=48000'];
  }
  throw new Error(`unsupported audio.kind: ${audio.kind}`);
}

function describeCapture(capture) {
  if (capture.kind === 'window') return { kind: 'window', title: capture.title };
  if (capture.kind === 'file') return { kind: 'file', path: capture.path };
  return { kind: capture.kind };
}

function positive(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}
