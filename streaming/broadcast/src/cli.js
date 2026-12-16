#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { buildPushCommand, validateYouTubeEncoding, YOUTUBE_INGEST } from './command.js';
import { captureFromControl, readControlFile, sourceKey } from './control.js';
import { DEFAULT_BROADCAST_THRESHOLDS, evaluateBroadcast, isCaptureOpenFailure, parseProgressBlock } from './progress.js';
import { buildLiveTitle } from './title.js';
import { DEFAULT_BACKOFF, supervise } from './supervisor.js';
import { createYouTubeLiveApi } from './youtube-live.js';
import { runLiveSession } from './live-session.js';
import { checkTcpReachable, hintForBlockedIngest } from './preflight.js';
import { ffmpegEnv } from './proxy-env.js';
import { looksUnredacted, redactSecrets, redactUrl } from '../../shared/url.js';

const USAGE = `Usage: node src/cli.js [--dry-run|--execute|--supervise] [options]

Options:
  --dry-run                  Print the ffmpeg argv (stream key redacted) and exit (default)
  --execute                  Run ffmpeg once; requires BROADCAST_INGEST_URL
  --supervise                Run ffmpeg under the restart supervisor (unattended mode)
  --capture <kind>           desktop | window | lavfi | file | image (default lavfi)
  --title <window title>     Window title for --capture window (Windows gdigrab)
  --path <file>              Media path for --capture file/image
  --control-file <file>      Host-controlled source file (game window / standby image)
  --fps <n>                  Video frame rate (default 30)
  --bitrate <rate>           Video bitrate (default 4000k)
  --output-size <WxH>        Fixed output canvas (scale + pad, e.g. 1920x1080)
  --audio <kind>             none | lavfi | device | desktop | avfoundation (default none)
                             desktop = system output: Linux pulse monitor, macOS avfoundation
                             Windows needs "Stereo Mix" or a virtual cable: use --audio device
  --audio-device <value>     Device name (Windows dshow), source (Linux pulse/alsa), index (macOS)
  --audio-sink <name>        Linux: sink whose .monitor to record (default: default)
  --audio-format <fmt>       Linux: pulse (default) or alsa
  --list-audio               Print the audio devices ffmpeg/the OS reports, then exit
  --live-api                 Create the stream/broadcast through the YouTube Live API
  --privacy <status>         unlisted (default) | private | public
  --live-resolution <res>    1080p (default) | 720p | 480p ...
  --live-frame-rate <fps>    30fps (default) | 60fps
  --live-title <title>       Broadcast/stream title (default: derived)
  --delete-after             Delete the stream and broadcast when the run ends
  --skip-preflight           Skip the TCP reachability check to the ingest host
  --stop-file <path>         Stop gracefully (complete the broadcast) when this file appears
  --ingest-proto <rtmps|rtmp> Ingest protocol: rtmps on 443 (default) or plain RTMP on 1935
  --encoder <x264|nvenc>     Video encoder: CPU (default) or NVIDIA GPU
  --out <file>               Append JSONL samples and supervisor events
  --max-runtime <seconds>    Stop the session after N seconds (clean end, code 0)
  --degraded-restart <n>     Restart after N consecutive degraded samples (default 3)
  --max-restarts <n>         Give up after N restarts inside the window (default 5)
  --health-interval <ms>     Poll platform health while pushing (default 60000; 0 disables)

Environment:
  BROADCAST_INGEST_URL       Full ingest URL including the stream key (never argv)
                             Default host: ${YOUTUBE_INGEST}

Exit codes: 0 ok / clean stop, 2 detected problem or restart budget exhausted,
3 execution/tooling failure. The stream key is never printed.`;

function parseArgs(argv) {
  const options = {
    mode: 'dry-run',
    capture: { kind: 'lavfi' },
    video: { fps: 30, bitrate: '4000k' },
    audio: null,
    degradedRestart: 3,
    maxRestarts: 5,
    audioKind: 'none',
    privacy: 'unlisted',
    liveResolution: '1080p',
    liveFrameRate: '30fps',
  };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.mode = 'dry-run';
    else if (arg === '--execute') options.mode = 'execute';
    else if (arg === '--supervise') options.mode = 'supervise';
    else if (arg === '--capture') {
      // Only set the kind here: consuming the next token would swallow a following --title/--path.
      options.capture = { kind: rest.shift() };
    } else if (arg === '--title') options.capture.title = rest.shift();
    else if (arg === '--path') options.capture.path = rest.shift();
    else if (arg === '--control-file') options.controlFile = rest.shift();
    else if (arg === '--fps') {
      // The capture side needs the same rate, otherwise gdigrab keeps grabbing 30fps and the encoder
      // duplicates frames to reach --fps (which looks stuttery, not smoother).
      const fps = Number(rest.shift());
      options.video.fps = fps;
      options.capture.fps = fps;
    }
    else if (arg === '--bitrate') options.video.bitrate = rest.shift();
    else if (arg === '--output-size') options.video.outputSize = rest.shift();
    else if (arg === '--audio') options.audioKind = rest.shift();
    else if (arg === '--audio-device') options.audioDevice = rest.shift();
    else if (arg === '--audio-sink') options.audioSink = rest.shift();
    else if (arg === '--audio-format') options.audioFormat = rest.shift();
    else if (arg === '--list-audio') options.listAudio = true;
    else if (arg === '--live-api') options.liveApi = true;
    else if (arg === '--privacy') options.privacy = rest.shift();
    else if (arg === '--live-resolution') options.liveResolution = rest.shift();
    else if (arg === '--live-frame-rate') options.liveFrameRate = rest.shift();
    else if (arg === '--live-title') options.liveTitle = rest.shift();
    else if (arg === '--delete-after') options.deleteAfter = true;
    else if (arg === '--skip-preflight') options.skipPreflight = true;
    else if (arg === '--stop-file') options.stopFile = rest.shift();
    else if (arg === '--ingest-proto') options.ingestProto = rest.shift();
    else if (arg === '--encoder') options.video.encoder = rest.shift();
    else if (arg === '--out') options.out = rest.shift();
    else if (arg === '--max-runtime') options.maxRuntimeSeconds = Number(rest.shift());
    else if (arg === '--degraded-restart') options.degradedRestart = Number(rest.shift());
    else if (arg === '--max-restarts') options.maxRestarts = Number(rest.shift());
    else if (arg === '--health-interval') options.healthIntervalMs = Number(rest.shift());
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.help) return options;
  if (options.capture.kind === 'window' && !options.capture.title) throw new Error('--capture window requires --title');
  if ((options.capture.kind === 'file' || options.capture.kind === 'image') && !options.capture.path) throw new Error(`--capture ${options.capture.kind} requires --path`);
  if (!Number.isFinite(options.video.fps) || options.video.fps <= 0) throw new Error('--fps must be positive');
  if (options.video.outputSize !== undefined) {
    const m = /^(\d+)x(\d+)$/i.exec(String(options.video.outputSize).trim());
    if (!m || Number(m[1]) <= 0 || Number(m[2]) <= 0 || Number(m[1]) % 2 !== 0 || Number(m[2]) % 2 !== 0) {
      throw new Error('--output-size must look like 1920x1080 with even dimensions');
    }
  }
  if (typeof options.video.bitrate !== 'string' || options.video.bitrate.trim() === '') {
    throw new Error('--bitrate must be a non-empty rate such as 2500k');
  }
  if (options.maxRuntimeSeconds !== undefined && !(options.maxRuntimeSeconds > 0)) throw new Error('--max-runtime must be positive');
  if (!(options.degradedRestart >= 1)) throw new Error('--degraded-restart must be >= 1');
  if (!(options.maxRestarts >= 0)) throw new Error('--max-restarts must be >= 0');
  if (options.healthIntervalMs !== undefined && !(options.healthIntervalMs >= 0)) throw new Error('--health-interval must be >= 0');
  const kinds = ['none', 'lavfi', 'device', 'desktop', 'avfoundation'];
  if (!kinds.includes(options.audioKind)) {
    throw new Error(`--audio must be one of ${kinds.join(', ')}`);
  }
  if (!['unlisted', 'private', 'public'].includes(options.privacy)) {
    throw new Error('--privacy must be unlisted, private or public');
  }
  if (!/^\d{3,4}p$/.test(options.liveResolution)) throw new Error('--live-resolution must look like 1080p or 720p');
  if (!['30fps', '60fps'].includes(options.liveFrameRate)) throw new Error('--live-frame-rate must be 30fps or 60fps');
  options.audio = options.audioKind === 'none'
    ? null
    : {
      kind: options.audioKind,
      ...(options.audioDevice ? { device: options.audioDevice } : {}),
      ...(options.audioSink ? { sink: options.audioSink } : {}),
      ...(options.audioFormat ? { format: options.audioFormat } : {}),
    };
  return options;
}

/**
 * Lists audio devices with the platform's native tool. ffmpeg prints device tables to stderr,
 * so both streams are shown; a non-zero exit is expected (the probe input is a dummy).
 */
function listAudioDevices() {
  const platform = process.platform;
  let command;
  let args;
  if (platform === 'win32') {
    command = 'ffmpeg';
    args = ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'];
  } else if (platform === 'darwin') {
    command = 'ffmpeg';
    args = ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''];
  } else {
    command = 'pactl';
    args = ['list', 'short', 'sources'];
  }
  console.log(`# ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) {
    console.error(`Cannot list audio devices: ${result.error.message}`);
    console.error('Windows/macOS: install ffmpeg. Linux: install pulseaudio-utils (pactl) or pass --audio-format alsa.');
    process.exitCode = 3;
    return;
  }
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  console.log(output || '(no devices reported)');
  console.log('');
  console.log('Hint: use --audio device --audio-device "<entry>" with one of the names above.');
  if (platform === 'linux') {
    console.log('      For system sound pick a source ending in ".monitor", or use --audio desktop --audio-sink <sink>.');
  }
}

function liveTitle(options) {
  return buildLiveTitle({ capture: options.capture, liveTitle: options.liveTitle });
}

const YOUTUBE_INGEST_HOST = 'a.rtmps.youtube.com';
const YOUTUBE_RTMP_HOST = 'a.rtmp.youtube.com';

async function runLiveMode(options) {
  if (!options.skipPreflight) {
    const useRtmp = options.ingestProto === 'rtmp';
    const target = useRtmp ? `rtmp://${YOUTUBE_RTMP_HOST}:1935` : `rtmps://${YOUTUBE_INGEST_HOST}:443`;
    let host = useRtmp ? YOUTUBE_RTMP_HOST : YOUTUBE_INGEST_HOST;
    let port = useRtmp ? 1935 : 443;
    try {
      const parsed = new URL(target);
      host = parsed.hostname;
      port = Number(parsed.port || 443);
    } catch {
      // fall back to the defaults above
    }
    const reachable = await checkTcpReachable({ host, port });
    if (!reachable.ok) {
      console.error(`推流前预检失败: ${host}:${port} (${reachable.error})`);
      console.error(hintForBlockedIngest(host));
      process.exitCode = 2;
      return;
    }
    console.log(JSON.stringify({ type: 'live-event', event: 'preflight-ok', host, port }));
  }

  const credentials = {
    clientId: process.env.YOUTUBE_CLIENT_ID,
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET,
    refreshToken: process.env.YOUTUBE_REFRESH_TOKEN,
  };
  if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken) {
    console.error('--live-api requires YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN.');
    console.error('Generate them once with: node scripts/authorize-youtube.mjs');
    console.error('Step-by-step guide: docs/operations/byo-oauth-setup.md');
    process.exitCode = 3;
    return;
  }

  const encoding = validateYouTubeEncoding({
    resolution: options.liveResolution,
    frameRate: options.liveFrameRate,
    bitrate: options.video.bitrate,
  });
  if (encoding.checked && !encoding.ok) {
    console.error(`bitrate ${options.video.bitrate} is outside YouTube's recommended range for ${encoding.key} (${encoding.minKbps}-${encoding.maxKbps} kbps)`);
    emitEvent(options, {
      event: 'settings-warning',
      message: `bitrate ${options.video.bitrate} outside official range ${encoding.minKbps}-${encoding.maxKbps} kbps for ${encoding.key}`,
    });
  }

  const api = createYouTubeLiveApi(credentials);
  const state = { stopped: false, child: null, attempt: 0 };
  let stopWatcher = null;
  if (options.stopFile) {
    // Windows terminates a child on SIGTERM instead of raising it, so a stop file is the portable
    // way for the host runner to ask for a graceful shutdown (broadcast completion + health read).
    stopWatcher = setInterval(() => {
      try {
        if (existsSync(options.stopFile)) {
          state.stopped = true;
          if (state.child) state.child.kill('SIGTERM');
        }
      } catch { /* ignore */ }
    }, 500);
  }
  const stop = () => {
    state.stopped = true;
    if (state.child) state.child.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  // runLiveSession calls push(ingestUrl) with a string; keep this signature in sync.
  const push = (ingestUrl) => (options.mode === 'supervise'
    ? supervise({
      runSession: ({ attempt }) => runPushSession({ options, ingestUrl, attempt, state }),
      backoff: DEFAULT_BACKOFF,
      maxRestarts: options.maxRestarts,
      onEvent: (event) => emitSupervisorEvent(options, event),
      isStopped: () => state.stopped,
    })
    : runPushSession({ options, ingestUrl, attempt: 1, state }));

  try {
    const result = await runLiveSession({
      api,
      push,
      title: liveTitle(options),
      privacyStatus: options.privacy,
      resolution: options.liveResolution,
      frameRate: options.liveFrameRate,
      deleteAfter: options.deleteAfter,
      ingestProto: options.ingestProto === 'rtmp' ? 'rtmp' : 'rtmps',
      healthIntervalMs: options.healthIntervalMs,
      onEvent: (event) => emitEvent(options, event),
    });
    process.exitCode = result.ok ? 0 : 2;
  } catch (error) {
    console.error(String(error?.message ?? error));
    process.exitCode = 3;
  } finally {
    if (stopWatcher) clearInterval(stopWatcher);
  }
}

function emitSupervisorEvent(options, event) {
  // Keep supervisor records distinguishable from live-session records: the JSONL report counts
  // restarts by type=supervisor-event, so reusing type=live-event here hid every restart.
  const record = { type: 'supervisor-event', at: new Date().toISOString(), ...event };
  console.log(JSON.stringify(record));
  void writeLine(options.out, record);
}

function emitEvent(options, event) {
  const record = { type: 'live-event', at: new Date().toISOString(), ...event };
  console.log(JSON.stringify(record));
  void writeLine(options.out, record);
}

async function writeLine(file, record) {
  if (!file) return;
  await appendFile(file, JSON.stringify(record) + '\n', 'utf8');
}

async function emitSample(options, summary, sample, verdict) {
  const record = {
    type: 'sample',
    at: new Date().toISOString(),
    layer: 'broadcast',
    capture: summary.capture,
    ingest: summary.ingest,
    encoding: { fps: sample.fps, bitrateKbps: sample.bitrate, frames: sample.frame },
    transport: { outTimeMs: sample.outTimeMs, totalSizeBytes: sample.totalSizeBytes, dropFrames: sample.dropFrames, speed: sample.speed },
    verdict,
  };
  console.log(JSON.stringify(record));
  await writeLine(options.out, record);
}

function resolveCapture(options) {
  if (options.controlFile) {
    const fromControl = captureFromControl(readControlFile(options.controlFile), { fps: options.video.fps });
    if (fromControl) return fromControl;
  }
  return options.capture;
}

/**
 * Runs one ffmpeg push session. Resolves with the outcome the supervisor acts on:
 *   { reason: 'ended', code: 0 }      scheduled end (--max-runtime)
 *   { reason: 'stopped' }             operator signal, do not restart
 *   { reason: 'degraded' }            consecutive unhealthy samples, restart
 *   { reason: 'exit', code }          ffmpeg exited on its own
 */
async function runPushSession({ options, ingestUrl, attempt, state }) {
  const capture = resolveCapture(options);
  const { args, summary } = buildPushCommand({
    capture,
    video: options.video,
    audio: options.audio,
    ingestUrl,
  });

  // RTMPS through ffmpeg's httpproxy drops after a few KB; on a TUN host the proxy variables must
  // be hidden so ffmpeg follows the system route. ORZMC_FFMPEG_KEEP_PROXY=1 keeps them.
  const child = spawn('ffmpeg', [...args, '-progress', 'pipe:1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: ffmpegEnv(process.env, { keepProxy: process.env.ORZMC_FFMPEG_KEEP_PROXY === '1' }),
  });
  state.child = child;
  state.attempt = attempt;

  // Watch the host's control file: a source change switches the capture input without restarting
  // the outer live session (same broadcast / watch link).
  let endedBySourceChange = false;
  let sourceTimer = null;
  if (options.controlFile) {
    const initialKey = sourceKey(capture);
    sourceTimer = setInterval(() => {
      const nextKey = sourceKey(resolveCapture(options));
      if (nextKey !== initialKey) {
        endedBySourceChange = true;
        if (state.child) state.child.kill('SIGTERM');
      }
    }, 500);
    sourceTimer.unref?.();
  }

  let buffer = '';
  let previous = null;
  let degradedStreak = 0;
  let framesStaleStreak = 0;
  let outputClockStaleStreak = 0;
  let stderrTail = '';
  let endedByRuntime = false;
  let endedByDegraded = false;
  // The encoder ramps up from 0 fps and NVENC needs a moment to initialise, so the first samples look
  // degraded on every start. Restarting on that made a self-inflicted loop: each restart warmed up again.
  const sessionStartedAt = Date.now();
  const warmupMs = Number(process.env.ORZMC_WARMUP_MS ?? 15_000);

  const runtimeTimer = options.maxRuntimeSeconds
    ? setTimeout(() => {
      endedByRuntime = true;
      child.kill('SIGTERM');
    }, options.maxRuntimeSeconds * 1000)
    : null;

  const handleBlock = async (block) => {
    const parsed = parseProgressBlock(block);
    const sample = {
      ...parsed,
      sampledAtMs: Date.now(),
      framesThisSample: previous === null || parsed.frame === null ? null : parsed.frame - previous.frame,
    };
    const verdict = evaluateBroadcast(sample, previous, DEFAULT_BROADCAST_THRESHOLDS, { framesStaleStreak, outputClockStaleStreak });
    await emitSample(options, summary, sample, verdict);
    const withinWarmup = Date.now() - sessionStartedAt < warmupMs;
    if (verdict.status === 'ok' || withinWarmup) {
      degradedStreak = 0;
    } else {
      degradedStreak += 1;
      if (degradedStreak >= options.degradedRestart && !endedByDegraded) {
        endedByDegraded = true;
        child.kill('SIGTERM');
      }
    }
    framesStaleStreak = sample.framesThisSample !== undefined && sample.framesThisSample <= 0
      ? framesStaleStreak + 1
      : 0;
    outputClockStaleStreak = sample.outTimeMs !== null
      && sample.outTimeMs !== undefined
      && previous?.outTimeMs !== null
      && previous?.outTimeMs !== undefined
      && sample.outTimeMs <= previous.outTimeMs
      ? outputClockStaleStreak + 1
      : 0;
    previous = { ...sample };
  };

  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('progress=')) >= 0) {
      const end = buffer.indexOf('\n', index);
      if (end < 0) break;
      const block = buffer.slice(0, end + 1);
      buffer = buffer.slice(end + 1);
      void handleBlock(block);
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-2000);
  });

  const code = await new Promise((resolvePromise) => child.on('close', resolvePromise));
  if (runtimeTimer) clearTimeout(runtimeTimer);
  if (sourceTimer) clearInterval(sourceTimer);
  state.child = null;

  if (state.stopped) return { reason: 'stopped' };
  if (endedByRuntime) return { reason: 'ended', code: 0 };
  if (endedByDegraded) return { reason: 'degraded' };
  if (endedBySourceChange) return { reason: 'source-changed' };
  if (code !== 0) {
    const signed = typeof code === 'number' && code > 0x7fffffff ? code - 0x100000000 : code;
    console.error(`ffmpeg exited with code ${signed}: ${redactSecrets(stderrTail, ingestUrl).split('\n').slice(-3).join(' | ')}`);
    if (isCaptureOpenFailure(stderrTail)) {
      if (options.controlFile && sourceKey(resolveCapture(options)) !== sourceKey(capture)) {
        return { reason: 'source-changed' };
      }
      return { reason: 'capture-error', code: signed };
    }
  }
  return { reason: code === 0 ? 'ended' : 'exit', code };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }

  if (options.listAudio) {
    listAudioDevices();
    return;
  }

  if (options.liveApi) {
    await runLiveMode(options);
    return;
  }

  const ingestUrl = process.env.BROADCAST_INGEST_URL;
  if (options.mode !== 'dry-run' && !ingestUrl) {
    console.error('BROADCAST_INGEST_URL is required for --execute/--supervise (it is never passed on argv).');
    process.exitCode = 3;
    return;
  }

  if (options.mode === 'dry-run') {
    const { args, summary } = buildPushCommand({
      capture: options.capture,
      video: options.video,
      audio: options.audio,
      ingestUrl: ingestUrl ?? `${YOUTUBE_INGEST}/DRY-RUN-KEY`,
    });
    const printable = args.map((arg) => (arg === (ingestUrl ?? `${YOUTUBE_INGEST}/DRY-RUN-KEY`) ? redactUrl(arg) : arg));
    if (looksUnredacted(printable.join(' '))) {
      console.error('Refusing to print: the dry-run argv still contains an unredacted stream key.');
      process.exitCode = 3;
      return;
    }
    console.log(JSON.stringify({ mode: 'dry-run', summary, argv: printable }, null, 2));
    return;
  }

  const state = { stopped: false, child: null, attempt: 0 };
  const stop = () => {
    state.stopped = true;
    if (state.child) state.child.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  // Fixed-key mode needs the same portable stop signal as --live-api: the host runner cannot rely on
  // SIGTERM reaching the child on Windows, so it writes a stop file. Without this watcher the runner
  // waited its full 45s grace period and had to hard-kill every shutdown.
  let stopWatcher = null;
  if (options.stopFile) {
    stopWatcher = setInterval(() => {
      try {
        if (existsSync(options.stopFile)) stop();
      } catch { /* ignore */ }
    }, 500);
  }

  try {
    if (options.mode === 'execute') {
      const outcome = await runPushSession({ options, ingestUrl, attempt: 1, state });
      process.exitCode = outcome.reason === 'stopped' || outcome.reason === 'ended' ? 0 : (outcome.code === 0 ? 0 : 2);
      return;
    }

    const result = await supervise({
      runSession: ({ attempt }) => runPushSession({ options, ingestUrl, attempt, state }),
      backoff: DEFAULT_BACKOFF,
      maxRestarts: options.maxRestarts,
      onEvent: (event) => {
        const record = { type: 'supervisor-event', at: new Date().toISOString(), ...event };
        console.log(JSON.stringify(record));
        void writeLine(options.out, record);
      },
      isStopped: () => state.stopped,
    });

    process.exitCode = result.state === 'failed' ? 2 : 0;
  } finally {
    if (stopWatcher) clearInterval(stopWatcher);
  }
}

await main();
