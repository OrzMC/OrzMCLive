#!/usr/bin/env node
import { setTimeout as delay } from 'node:timers/promises';
import { appendFile } from 'node:fs/promises';
import { connect } from './obs-client.js';
import { DEFAULT_THRESHOLDS, evaluate, normalize } from './collect.js';

const USAGE = `Usage: node src/cli.js [once|watch] [options]

Options:
  --interval <seconds>   Sampling interval for watch mode (default 5)
  --out <file>           Append JSONL samples to this file
  --url <ws url>         obs-websocket URL (default env OBS_WEBSOCKET_URL or ws://127.0.0.1:4455)
  --help                 Show this help

Environment:
  OBS_WEBSOCKET_URL       Overrides the default URL
  OBS_WEBSOCKET_PASSWORD  Required when OBS has authentication enabled

Exit codes: 0 ok, 2 detected problem, 3 connection/authentication failure.
Read-only: only GetVersion, GetStats and GetStreamStatus are ever sent.`;

function parseArgs(argv) {
  const options = { mode: 'once', intervalSeconds: 5 };
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    if (arg === 'once' || arg === 'watch') options.mode = arg;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--interval') options.intervalSeconds = Number(rest.shift());
    else if (arg === '--out') options.out = rest.shift();
    else if (arg === '--url') options.url = rest.shift();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(options.intervalSeconds) || options.intervalSeconds <= 0) {
    throw new Error('--interval must be a positive number of seconds');
  }
  return options;
}

async function sampleOnce(client) {
  const [version, stats, stream] = await Promise.all([
    client.request('GetVersion'),
    client.request('GetStats'),
    client.request('GetStreamStatus'),
  ]);
  return normalize({ version, stats, stream });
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

  let client;
  try {
    client = await connect({ url: options.url });
  } catch (error) {
    console.error(`obs-websocket connection failed: ${error.message}`);
    process.exitCode = 3;
    return;
  }

  let previous = null;
  let worst = 'ok';
  try {
    do {
      const sample = await sampleOnce(client);
      const verdict = evaluate(sample, previous, DEFAULT_THRESHOLDS);
      const record = { ...sample, verdict };
      const line = JSON.stringify(record);
      console.log(line);
      if (options.out) await appendFile(options.out, line + '\n', 'utf8');
      if (verdict.status === 'not-streaming') worst = 'not-streaming';
      else if (verdict.status === 'degraded' && worst === 'ok') worst = 'degraded';
      previous = record;
      if (options.mode === 'watch') await delay(options.intervalSeconds * 1000);
    } while (options.mode === 'watch');
  } catch (error) {
    console.error(`sampling failed: ${error.message}`);
    process.exitCode = 3;
    return;
  } finally {
    client.close();
  }

  process.exitCode = worst === 'ok' ? 0 : 2;
}

await main();
