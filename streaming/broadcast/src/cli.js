#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { buildPushCommand, YOUTUBE_INGEST } from './command.js';
import { DEFAULT_BROADCAST_THRESHOLDS, evaluateBroadcast, parseProgressBlock } from './progress.js';
import { looksUnredacted, redactUrl } from '../../shared/url.js';

const USAGE = `Usage: node src/cli.js [--dry-run|--execute] [options]

Options:
  --dry-run              Print the ffmpeg argv (stream key redacted) and exit (default)
  --execute              Actually run ffmpeg; requires BROADCAST_INGEST_URL
  --capture <kind>       desktop | window | lavfi | file (default lavfi, test pattern)
  --title <window title> Window title for --capture window (Windows gdigrab)
  --path <file>          Media path for --capture file
  --fps <n>              Video frame rate (default 30)
  --bitrate <rate>       Video bitrate (default 4000k)
  --audio <none|lavfi>   Audio source (default none)
  --out <file>           Append JSONL samples while running

Environment:
  BROADCAST_INGEST_URL   Full ingest URL including the stream key (never passed on argv)
                         Default host: ${YOUTUBE_INGEST}

Exit codes: 0 ok, 2 detected problem, 3 execution/tooling failure.
The stream key is never printed: the argv summary and all JSONL fields use a redacted URL.`;

function parseArgs(argv) {
  const options = { mode: 'dry-run', capture: { kind: 'lavfi' }, video: { fps: 30, bitrate: '4000k' }, audio: null };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.mode = 'dry-run';
    else if (arg === '--execute') options.mode = 'execute';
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
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.help) return options;
  if (options.capture.kind === 'window' && !options.capture.title) throw new Error('--capture window requires --title');
  if (options.capture.kind === 'file' && !options.capture.path) throw new Error('--capture file requires --path');
  if (!Number.isFinite(options.video.fps) || options.video.fps <= 0) throw new Error('--fps must be positive');
  return options;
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
  if (options.mode === 'execute' && !ingestUrl) {
    console.error('BROADCAST_INGEST_URL is required with --execute (it is never passed on argv).');
    process.exitCode = 3;
    return;
  }

  const { args, summary } = buildPushCommand({
    capture: options.capture,
    video: options.video,
    audio: options.audio,
    ingestUrl: ingestUrl ?? `${YOUTUBE_INGEST}/DRY-RUN-KEY`,
  });

  if (options.mode === 'dry-run') {
    const printable = args.map((arg) => (arg === ingestUrl ? redactUrl(arg) : arg));
    if (looksUnredacted(printable.join(' '))) {
      console.error('Refusing to print: the dry-run argv still contains an unredacted stream key.');
      process.exitCode = 3;
      return;
    }
    console.log(JSON.stringify({ mode: 'dry-run', summary, argv: printable }, null, 2));
    return;
  }

  console.log(JSON.stringify({ mode: 'execute', summary }));

  const child = spawn('ffmpeg', [...args, '-progress', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  let previous = null;
  let worst = 'ok';
  let stderrTail = '';

  const emit = async (sample) => {
    const verdict = evaluateBroadcast(sample, previous, DEFAULT_BROADCAST_THRESHOLDS);
    const record = {
      at: new Date().toISOString(),
      layer: 'broadcast',
      capture: summary.capture,
      ingest: summary.ingest,
      encoding: { fps: sample.fps, bitrateKbps: sample.bitrate, frames: sample.frame },
      transport: { outTimeMs: sample.outTimeMs, totalSizeBytes: sample.totalSizeBytes, dropFrames: sample.dropFrames, speed: sample.speed },
      verdict,
    };
    const line = JSON.stringify(record);
    console.log(line);
    if (options.out) await appendFile(options.out, line + '\n', 'utf8');
    if (verdict.status === 'not-pushing') worst = 'not-pushing';
    else if (verdict.status === 'degraded' && worst === 'ok') worst = 'degraded';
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
      void emit(parseProgressBlock(block));
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-2000);
  });

  const code = await new Promise((resolvePromise) => child.on('close', resolvePromise));
  if (code !== 0) {
    console.error(`ffmpeg exited with code ${code}: ${stderrTail.split('\n').slice(-3).join(' | ')}`);
    process.exitCode = 3;
    return;
  }
  process.exitCode = worst === 'ok' ? 0 : 2;
}

await main();
