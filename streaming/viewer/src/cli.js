#!/usr/bin/env node
import { appendFile } from 'node:fs/promises';
import { redactUrl } from './redact.js';
import { DEFAULT_VIEWER_THRESHOLDS, evaluateViewer } from './evaluate.js';
import { probeStream } from './ffprobe.js';

const USAGE = `Usage: node src/cli.js --url <stream-url-or-path> [options]

Options:
  --url <url>        Stream URL or local media path to probe (required)
  --window <seconds> Decode window used to count frames (default 5)
  --out <file>       Append the JSONL sample to this file
  --help             Show this help

Exit codes: 0 readable and progressing, 2 not readable/stalled, 3 tooling failure.
The target is printed redacted; the raw URL is never logged.`;

function parseArgs(argv) {
  const options = { windowSeconds: DEFAULT_VIEWER_THRESHOLDS.windowSeconds };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--url') options.url = rest.shift();
    else if (arg === '--window') options.windowSeconds = Number(rest.shift());
    else if (arg === '--out') options.out = rest.shift();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.help && !options.url) throw new Error('--url is required');
  if (!Number.isFinite(options.windowSeconds) || options.windowSeconds <= 0) {
    throw new Error('--window must be a positive number of seconds');
  }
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

  const result = await probeStream({ url: options.url, windowSeconds: options.windowSeconds });
  const thresholds = { ...DEFAULT_VIEWER_THRESHOLDS, windowSeconds: options.windowSeconds };
  const verdict = evaluateViewer(result, thresholds);
  const record = {
    at: new Date().toISOString(),
    target: redactUrl(options.url),
    layer: 'viewer',
    ...result,
    verdict,
  };
  const line = JSON.stringify(record);
  console.log(line);
  if (options.out) await appendFile(options.out, line + '\n', 'utf8');

  if (result.toolMissing) process.exitCode = 3;
  else process.exitCode = verdict.status === 'ok' ? 0 : 2;
}

await main();
