import { execFile } from 'node:child_process';

const DEFAULT_TIMEOUT_MS = 20000;

function run(command, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, error, code: error?.code ?? null, stdout: stdout ?? '', stderr: stderr ?? '' });
    });
  });
}

/** Parses the last `frame=N` value from ffmpeg -progress output. */
export function parseFramesRead(stdout) {
  let frames = 0;
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = /^frame=(\d+)$/.exec(line.trim());
    if (match) frames = Math.max(frames, Number(match[1]));
  }
  return frames;
}

/**
 * Reads stream metadata with ffprobe and then attempts to decode a short window with ffmpeg.
 * The URL is argv-only (never a shell string) and is never logged here.
 */
export async function probeStream({
  url,
  windowSeconds = 5,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  exec = run,
  ffprobeCommand = 'ffprobe',
  ffmpegCommand = 'ffmpeg',
} = {}) {
  if (typeof url !== 'string' || url.length === 0) {
    return { reachable: false, error: 'missing-url', videoStreams: 0, framesRead: 0, windowSeconds };
  }
  const timeoutUs = Math.max(1, Math.floor(timeoutMs * 1000));

  const meta = await exec(ffprobeCommand, [
    '-v', 'error',
    '-rw_timeout', String(timeoutUs),
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,avg_frame_rate',
    '-of', 'json',
    url,
  ], timeoutMs);

  if (!meta.ok) {
    const toolMissing = meta.code === 'ENOENT';
    return {
      reachable: false,
      error: toolMissing ? 'tool-missing' : 'ffprobe-failed',
      toolMissing,
      detail: tail(meta.stderr),
      videoStreams: 0,
      framesRead: 0,
      windowSeconds,
    };
  }

  let stream = null;
  try {
    stream = JSON.parse(meta.stdout)?.streams?.[0] ?? null;
  } catch {
    return { reachable: false, error: 'ffprobe-unparseable', videoStreams: 0, framesRead: 0, windowSeconds };
  }
  if (!stream) {
    return { reachable: true, codec: null, width: null, height: null, fps: null, videoStreams: 0, framesRead: 0, windowSeconds };
  }

  const decode = await exec(ffmpegCommand, [
    '-nostdin', '-hide_banner', '-nostats', '-v', 'error',
    '-rw_timeout', String(timeoutUs),
    '-i', url,
    '-t', String(windowSeconds),
    '-progress', 'pipe:1',
    '-f', 'null', '-',
  ], Math.max(timeoutMs, windowSeconds * 1000 + 5000));

  return {
    reachable: true,
    codec: stream.codec_name ?? null,
    width: stream.width ?? null,
    height: stream.height ?? null,
    fps: stream.avg_frame_rate ?? null,
    videoStreams: 1,
    framesRead: decode.ok ? parseFramesRead(decode.stdout) : 0,
    windowSeconds,
    ...(decode.ok ? {} : { decodeError: tail(decode.stderr) }),
  };
}

function tail(text) {
  return String(text).trim().split(/\r?\n/).slice(-1)[0] ?? '';
}
