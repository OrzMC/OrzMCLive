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
  args.push('-c:a', 'aac', '-b:a', audio?.bitrate ?? '128k', '-ar', '48000', '-ac', '2');

  // ---- output ----
  args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', ingestUrl);

  return {
    args,
    summary: {
      capture: describeCapture(capture),
      video: { fps, bitrate: video.bitrate ?? '4000k', keyframeSeconds },
      audio: audio ? { kind: audio.kind, device: audio.device ?? null, bitrate: audio.bitrate ?? '128k' } : { kind: 'silent' },
      ingest: redactUrl(ingestUrl),
    },
  };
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
  return { kind: capture.kind };
}

function positive(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}
