#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { buildPushCommand, YOUTUBE_INGEST } from './command.js';
import { DEFAULT_BROADCAST_THRESHOLDS, evaluateBroadcast, parseProgressBlock } from './progress.js';
import { DEFAULT_BACKOFF, supervise } from './supervisor.js';
import { looksUnredacted, redactSecrets, redactUrl } from '../../shared/url.js';

const USAGE = `Usage: node src/cli.js [--dry-run|--execute|--supervise] [options]

Options:
  --dry-run                  Print the ffmpeg argv (stream key redacted) and exit (default)
  --execute                  Run ffmpeg once; requires BROADCAST_INGEST_URL
  --supervise                Run ffmpeg under the restart supervisor (unattended mode)
  --capture <kind>           desktop | window | lavfi | file (default lavfi)
  --title <window title>     Window title for --capture window (Windows gdigrab)
  --path <file>              Media path for --capture file
  --fps <n>                  Video frame rate (default 30)
  --bitrate <rate>           Video bitrate (default 4000k)
  --audio <none|lavfi>       Audio source (default none)
  --out <file>               Append JSONL samples and supervisor events
  --max-runtime <seconds>    Stop the session after N seconds (clean end, code 0)
  --degraded-restart <n>     Restart after N consecutive degraded samples (default 3)
  --max-restarts <n>         Give up after N restarts inside the window (default 5)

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
  };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.mode = 'dry-run';
    else if (arg === '--execute') options.mode = 'execute';
    else if (arg === '--supervise') options.mode = 'supervise';
    else if (arg === '--capture') {
      const kind = rest.shift();
      options.capture = { kind };
      if (kind === 'window') options.capture.title = rest.shift();
      if (kind === 'file') options.capture.path = rest.shift();
    } else if (arg === '--title') options.capture.title = rest.shift();
    else if (arg === '--path') options.capture.path = rest.shift();
    else if (arg === '--fps') options.video.fps = Number(rest.shift());
    else if (arg === '--bitrate') options.video.bitrate = rest.shift();
    else if (arg === '--audio') {
      const kind = rest.shift();
      options.audio = kind === 'none' ? null : { kind };
    } else if (arg === '--out') options.out = rest.shift();
    else if (arg === '--max-runtime') options.maxRuntimeSeconds = Number(rest.shift());
    else if (arg === '--degraded-restart') options.degradedRestart = Number(rest.shift());
    else if (arg === '--max-restarts') options.maxRestarts = Number(rest.shift());
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.help) return options;
  if (options.capture.kind === 'window' && !options.capture.title) throw new Error('--capture window requires --title');
  if (options.capture.kind === 'file' && !options.capture.path) throw new Error('--capture file requires --path');
  if (!Number.isFinite(options.video.fps) || options.video.fps <= 0) throw new Error('--fps must be positive');
  if (typeof options.video.bitrate !== 'string' || options.video.bitrate.trim() === '') {
    throw new Error('--bitrate must be a non-empty rate such as 2500k');
  }
  if (options.maxRuntimeSeconds !== undefined && !(options.maxRuntimeSeconds > 0)) throw new Error('--max-runtime must be positive');
  if (!(options.degradedRestart >= 1)) throw new Error('--degraded-restart must be >= 1');
  if (!(options.maxRestarts >= 0)) throw new Error('--max-restarts must be >= 0');
  return options;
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

/**
 * Runs one ffmpeg push session. Resolves with the outcome the supervisor acts on:
 *   { reason: 'ended', code: 0 }      scheduled end (--max-runtime)
 *   { reason: 'stopped' }             operator signal, do not restart
 *   { reason: 'degraded' }            consecutive unhealthy samples, restart
 *   { reason: 'exit', code }          ffmpeg exited on its own
 */
async function runPushSession({ options, ingestUrl, attempt, state }) {
  const { args, summary } = buildPushCommand({
    capture: options.capture,
    video: options.video,
    audio: options.audio,
    ingestUrl,
  });

  const child = spawn('ffmpeg', [...args, '-progress', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  state.child = child;
  state.attempt = attempt;

  let buffer = '';
  let previous = null;
  let degradedStreak = 0;
  let stderrTail = '';
  let endedByRuntime = false;
  let endedByDegraded = false;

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
    const verdict = evaluateBroadcast(sample, previous, DEFAULT_BROADCAST_THRESHOLDS);
    await emitSample(options, summary, sample, verdict);
    if (verdict.status === 'ok') {
      degradedStreak = 0;
    } else {
      degradedStreak += 1;
      if (degradedStreak >= options.degradedRestart && !endedByDegraded) {
        endedByDegraded = true;
        child.kill('SIGTERM');
      }
    }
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
  state.child = null;

  if (state.stopped) return { reason: 'stopped' };
  if (endedByRuntime) return { reason: 'ended', code: 0 };
  if (endedByDegraded) return { reason: 'degraded' };
  if (code !== 0) {
    const signed = typeof code === 'number' && code > 0x7fffffff ? code - 0x100000000 : code;
    console.error(`ffmpeg exited with code ${signed}: ${redactSecrets(stderrTail, ingestUrl).split('\n').slice(-3).join(' | ')}`);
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
}

await main();
