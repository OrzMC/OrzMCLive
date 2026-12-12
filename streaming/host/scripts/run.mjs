#!/usr/bin/env node
/**
 * Unattended host runner: starts the Minecraft client (offline mode via the orzmc CLI by
 * default), waits for it to settle, then starts the broadcast, and keeps both alive.
 *
 * Configuration (environment variables):
 *   ORZMC_CLIENT_BIN          client executable (default: orzmc)
 *   ORZMC_CLIENT_ARGS         client arguments, space separated with optional quotes
 *                             (default: client -v 26.3 -u <camera-account>)
 *   BROADCAST_ARGS            arguments passed to streaming/broadcast/src/cli.js
 *                             (default: --live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted)
 *   CLIENT_READY_DELAY_MS     wait after launching the client before pushing (default 25000)
 *   CLIENT_RESTART_DELAY_MS   delay before relaunching a dead client (default 15000)
 *   BROADCAST_RESTART_DELAY_MS delay before restarting a finished push (default 5000)
 *   MAX_CLIENT_RESTARTS       give up after N client restarts in the window (default 5)
 *   HOST_OUT                  optional JSONL path for runner events
 *
 * The client is started with an argv array (never a shell string), so a config value cannot turn
 * into a shell injection.
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHostRunner } from '../src/client-runner.js';
import { splitArgs } from '../src/args.js';
import { hasTitleArg, replaceTitleArg } from '../src/window-title.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BROADCAST_CLI = resolve(HERE, '../../broadcast/src/cli.js');
const OUT = process.env.HOST_OUT;

const CLIENT_BIN = process.env.ORZMC_CLIENT_BIN ?? 'orzmc';
const CLIENT_ARGS_RAW = process.env.ORZMC_CLIENT_ARGS ?? 'client -v 26.3 -u <camera-account>';
const BROADCAST_ARGS_RAW = process.env.BROADCAST_ARGS
  ?? '--live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted';

function log(event) {
  const record = { at: new Date().toISOString(), type: 'host-event', ...event };
  console.log(JSON.stringify(record));
  if (OUT) void appendFile(OUT, JSON.stringify(record) + '\n', 'utf8');
}

/**
 * Detects the Minecraft window title on Windows. The title changes after joining a server, so
 * re-detecting on every broadcast start keeps the capture target correct across restarts.
 */
function detectWindowTitle() {
  if (process.platform !== 'win32') return null;
  try {
    const title = execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      "(Get-Process java -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'Minecraft*' } | Select-Object -First 1 -ExpandProperty MainWindowTitle)",
    ], { encoding: 'utf8', timeout: 15_000 }).trim();
    return title || null;
  } catch {
    return null;
  }
}

function spawnTracked(command, args, label) {
  const child = spawn(command, args, { stdio: 'inherit', env: process.env });
  log({ event: 'spawned', target: label, command, args: args.map((arg) => (arg.length > 60 ? arg.slice(0, 57) + '...' : arg)) });
  const exited = new Promise((resolvePromise) => {
    child.on('close', (code, signal) => {
      log({ event: 'exited', target: label, code, signal });
      resolvePromise({ code, signal });
    });
    child.on('error', (error) => {
      log({ event: 'spawn-failed', target: label, message: String(error?.message ?? error) });
      resolvePromise({ code: null, signal: null, error });
    });
  });
  return {
    exited,
    stop: () => new Promise((resolvePromise) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolvePromise();
        return;
      }
      child.once('close', () => resolvePromise());
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 10_000);
    }),
  };
}

let stopped = false;
const stop = () => {
  stopped = true;
  log({ event: 'signal', message: 'stopping host runner' });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const clientArgs = splitArgs(CLIENT_ARGS_RAW);
const broadcastArgs = splitArgs(BROADCAST_ARGS_RAW);

if (clientArgs.some((arg) => /<[a-z-]+>/.test(arg))) {
  console.error('Set ORZMC_CLIENT_ARGS to your own client command, for example:');
  console.error('  ORZMC_CLIENT_ARGS="client -v 26.3 -u <your-camera-account>"');
  console.error('(Offline mode: the username is the account identity. Do not reuse a player account.)');
  process.exit(2);
}

log({ event: 'config', clientBin: CLIENT_BIN, clientArgs, broadcastArgs });

const runner = createHostRunner({
  startClient: () => spawnTracked(CLIENT_BIN, clientArgs, 'client'),
  startBroadcast: () => {
    let args = broadcastArgs;
    if (hasTitleArg(broadcastArgs)) {
      const detected = detectWindowTitle();
      if (detected) {
        args = replaceTitleArg(broadcastArgs, detected);
        log({ event: 'capture-title', source: 'detected', title: detected });
      } else {
        log({ event: 'capture-title', source: 'configured', title: broadcastArgs[broadcastArgs.indexOf('--title') + 1] ?? null });
      }
    }
    return spawnTracked(process.execPath, [BROADCAST_CLI, ...args], 'broadcast');
  },
  isStopped: () => stopped,
  onEvent: (event) => log(event),
  options: {
    clientReadyDelayMs: Number(process.env.CLIENT_READY_DELAY_MS ?? 25_000),
    clientRestartDelayMs: Number(process.env.CLIENT_RESTART_DELAY_MS ?? 15_000),
    broadcastRestartDelayMs: Number(process.env.BROADCAST_RESTART_DELAY_MS ?? 5_000),
    maxClientRestarts: Number(process.env.MAX_CLIENT_RESTARTS ?? 5),
  },
});

const result = await runner.run();
log({ event: 'finished', result });
process.exitCode = result.state === 'stopped' ? 0 : 1;
