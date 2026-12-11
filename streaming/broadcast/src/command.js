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
}) {
  if (!capture || typeof capture.kind !== 'string') {
    throw new Error('capture.kind is required (desktop | window | lavfi | file)');
  }
  if (!ingestUrl) throw new Error('ingestUrl is required');

  const fps = positive(video.fps, 30);
  const args = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'warning'];

  // ---- input ----
  args.push(...captureArgs(capture));
  if (audio) args.push(...audioArgs(audio));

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

function captureArgs(capture) {
  switch (capture.kind) {
    case 'desktop':
      return [
        '-f', process.platform === 'win32' ? 'gdigrab' : 'x11grab',
        '-framerate', String(positive(capture.fps, 30)),
        '-i', capture.input ?? 'desktop',
      ];
    case 'window':
      return ['-f', 'gdigrab', '-framerate', String(positive(capture.fps, 30)), '-i', `title=${capture.title}`];
    case 'lavfi':
      return ['-re', '-f', 'lavfi', '-i', capture.input ?? 'testsrc=size=1280x720:rate=30'];
    case 'file':
      return ['-re', '-stream_loop', String(capture.loop ?? -1), '-i', capture.path];
    default:
      throw new Error(`unsupported capture.kind: ${capture.kind}`);
  }
}

function audioArgs(audio) {
  if (audio.kind === 'none') return [];
  if (audio.kind === 'device') {
    const format = audio.format ?? (process.platform === 'win32' ? 'dshow' : 'alsa');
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
