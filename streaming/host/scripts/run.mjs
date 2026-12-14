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
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHostRunner } from '../src/client-runner.js';
import { splitArgs } from '../src/args.js';
import { hasTitleArg, replaceTitleArg } from '../src/window-title.js';
import { waitForGameExit } from '../src/game-process.js';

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
/**
 * gdigrab fails with "Error opening input file title=..." until the game window actually exists and
 * is renderable, and the supervisor burns through its restart budget while the client is still
 * starting. Probe with a single-frame capture before handing the title to the broadcast.
 */
function waitForCapturable(title, timeoutMs = 90_000) {
  if (!title || process.platform !== 'win32') return Promise.resolve(true);
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolvePromise) => {
    const attempt = () => {
      try {
        execFileSync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'gdigrab', '-i', `title=${title}`,
          '-frames:v', '1', '-f', 'null', '-',
        ], { timeout: 20_000, stdio: 'ignore' });
        resolvePromise(true);
        return;
      } catch { /* not capturable yet */ }
      if (Date.now() > deadline) { resolvePromise(false); return; }
      setTimeout(attempt, 3_000);
    };
    attempt();
  });
}

/**
 * Minecraft keeps a remembered window size and ignores options.txt overrideWidth, so a headless host
 * ends up pushing 854x480. HOST_WINDOW_SIZE=1920x1080 resizes the client area before the push starts.
 */
function resizeWindow(title, size) {
  if (!size || !title || process.platform !== 'win32') return null;
  const match = /^(\d+)x(\d+)$/.exec(String(size).trim());
  if (!match) return null;
  const script = fileURLToPath(new URL('./resize-window.ps1', import.meta.url));
  try {
    const out = execFileSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Title', title, '-Width', match[1], '-Height', match[2],
    ], { encoding: 'utf8', timeout: 30_000 }).trim();
    return out || null;
  } catch (error) {
    return `failed: ${String(error?.message ?? error).slice(0, 80)}`;
  }
}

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

/**
 * gdigrab's `title=` is an exact window-title match: the `Minecraft*` default never matches, so the
 * configured value must never reach ffmpeg. On a cold start the client needs 30-60s to create its
 * window, so wait for a real title instead of probing once and falling back to the pattern.
 */
function waitForWindowTitle({ timeoutMs = 120_000, intervalMs = 2_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolvePromise) => {
    const attempt = () => {
      const title = detectWindowTitle();
      if (title) { resolvePromise(title); return; }
      if (Date.now() > deadline) { resolvePromise(null); return; }
      setTimeout(attempt, intervalMs);
    };
    attempt();
  });
}

/** PIDs of the actual game processes (the launcher exits, the JVM keeps running). */
function detectGameProcesses() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        "(Get-Process java -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'Minecraft*' } | Select-Object -ExpandProperty Id)",
      ], { encoding: 'utf8', timeout: 15_000 }).trim();
      return out.split(/\s+/).filter(Boolean).map(Number);
    }
    const out = execFileSync('pgrep', ['-f', 'net.minecraft.client.main.Main'], { encoding: 'utf8', timeout: 15_000 }).trim();
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

function stopGameProcesses() {
  try {
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        "Get-Process java -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'Minecraft*' } | Stop-Process -Force",
      ], { encoding: 'utf8', timeout: 20_000 });
    } else {
      execFileSync('pkill', ['-f', 'net.minecraft.client.main.Main'], { encoding: 'utf8', timeout: 20_000 });
    }
  } catch {
    // nothing running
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
let releaseStop;
const stopPromise = new Promise((resolvePromise) => { releaseStop = resolvePromise; });
const stop = (reason = 'signal') => {
  if (stopped) return;
  stopped = true;
  log({ event: 'stopping', message: 'stopping host runner', reason });
  releaseStop?.(reason);
};

// Windows terminates a Node process on SIGTERM instead of raising it, so a scheduled stop is the
// reliable way to shut down gracefully (used by tests and by timed broadcasts).
const maxRuntimeMs = Number(process.env.HOST_MAX_RUNTIME_MS ?? 0);
if (Number.isFinite(maxRuntimeMs) && maxRuntimeMs > 0) {
  log({ event: 'max-runtime-scheduled', ms: maxRuntimeMs });
  setTimeout(() => stop('max-runtime'), maxRuntimeMs);
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

const clientArgs = splitArgs(CLIENT_ARGS_RAW);
const broadcastArgs = splitArgs(BROADCAST_ARGS_RAW);

if (!broadcastArgs.includes('--live-api')) {
  // Fixed stream key mode: fail loudly instead of pushing to a placeholder URL.
  const ingest = process.env.BROADCAST_INGEST_URL ?? '';
  if (!ingest || ingest.includes('<') || !/^rtmps?:\/\//.test(ingest)) {
    console.error('固定直播码模式需要 BROADCAST_INGEST_URL。请在 host.env.ps1 里把 <STREAM_KEY> 换成真实直播码：');
    console.error('  $env:BROADCAST_INGEST_URL = "rtmp://a.rtmp.youtube.com/live2/你的直播码"');
    console.error('（不想用固定码就把 BROADCAST_ARGS 换回 --live-api 那一行。）');
    process.exit(2);
  }
}

if (clientArgs.some((arg) => /<[a-z-]+>/.test(arg))) {
  console.error('Set ORZMC_CLIENT_ARGS to your own client command, for example:');
  console.error('  ORZMC_CLIENT_ARGS="client -v 26.3 -u <your-camera-account>"');
  console.error('(Offline mode: the username is the account identity. Do not reuse a player account.)');
  process.exit(2);
}

log({ event: 'config', clientBin: CLIENT_BIN, clientArgs, broadcastArgs });

const runner = createHostRunner({
  startClient: () => {
    const launcher = spawnTracked(CLIENT_BIN, clientArgs, 'client-launcher');
    const exited = (async () => {
      const result = await launcher.exited;
      if (result.code !== 0) {
        log({ event: 'launcher-failed', code: result.code, signal: result.signal });
        return result;
      }
      log({ event: 'launcher-finished', message: 'launcher exited; monitoring the game process' });
      const outcome = await waitForGameExit({
        detect: detectGameProcesses,
        shouldStop: () => stopped,
      });
      log({ event: 'game-monitor-ended', outcome });
      return { code: 0, outcome };
    })();
    return {
      exited,
      stop: async () => {
        await launcher.stop();
        stopGameProcesses();
      },
    };
  },
  startBroadcast: async () => {
    let args = broadcastArgs;
    const stopFile = join(tmpdir(), `orzmc-broadcast-stop-${process.pid}`);
    try { if (existsSync(stopFile)) unlinkSync(stopFile); } catch { /* ignore */ }
    if (!args.includes('--stop-file')) args = [...args, '--stop-file', stopFile];
    // Without --out the broadcast samples go to stdout only, and summarize-jsonl sees zero samples.
    if (process.env.HOST_OUT && !args.includes('--out')) args = [...args, '--out', process.env.HOST_OUT];
    if (hasTitleArg(broadcastArgs)) {
      // Never hand the `Minecraft*` pattern to ffmpeg: wait until the window exists and use its real title.
      const detected = await waitForWindowTitle();
      if (detected) {
        args = replaceTitleArg(args, detected);
        log({ event: 'capture-title', source: 'detected', title: detected });
      } else {
        const configured = broadcastArgs[broadcastArgs.indexOf('--title') + 1] ?? null;
        log({ event: 'capture-title', source: 'none', title: configured, waitedMs: 120_000 });
        throw new Error(`game window not found within 120s (configured title: ${configured})`);
      }
    }
    let captureTitle = args[args.indexOf('--title') + 1] ?? null;
    if (process.env.HOST_WINDOW_SIZE) {
      log({ event: 'window-resize', requested: process.env.HOST_WINDOW_SIZE, result: resizeWindow(captureTitle, process.env.HOST_WINDOW_SIZE) });
      // Resizing makes the client rebuild its window; the old title (or handle) becomes invalid and
      // gdigrab fails with 'Error opening input file title=...'. Re-detect after it settles.
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 3_000));
      const afterResize = detectWindowTitle();
      if (afterResize && afterResize !== captureTitle) {
        captureTitle = afterResize;
        args = replaceTitleArg(args, afterResize);
        log({ event: 'capture-title', source: 'after-resize', title: afterResize });
      }
    }
    // The title changes between the main menu and the server (and again when the client rebuilds its
    // window). A failed capture usually means the title moved under us, so re-detect and retry instead
    // of handing gdigrab a stale exact title.
    let captured = false;
    for (let attempt = 1; attempt <= 3 && !captured; attempt += 1) {
      captured = await waitForCapturable(captureTitle, 45_000);
      if (captured) break;
      const current = detectWindowTitle();
      if (current && current !== captureTitle) {
        captureTitle = current;
        args = replaceTitleArg(args, current);
        log({ event: 'capture-title', source: 'retry', title: current, attempt });
      } else {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 3_000));
      }
    }
    log({ event: 'capture-ready', title: captureTitle, ready: captured });
    if (!captured) throw new Error(`capture not ready after retries: ${captureTitle}`);
    const handle = spawnTracked(process.execPath, [BROADCAST_CLI, ...args], 'broadcast');
    return {
      exited: handle.exited,
      stop: async () => {
        // Ask the broadcast to finish cleanly (complete + health), then fall back to a hard stop.
        try { writeFileSync(stopFile, 'stop'); } catch { /* ignore */ }
        const outcome = await Promise.race([
          handle.exited.then(() => 'exited'),
          new Promise((resolvePromise) => setTimeout(() => resolvePromise('timeout'), 45_000)),
        ]);
        log({ event: 'broadcast-stop', outcome });
        if (outcome === 'timeout') await handle.stop();
        try { if (existsSync(stopFile)) unlinkSync(stopFile); } catch { /* ignore */ }
      },
    };
  },
  isStopped: () => stopped,
  stopPromise,
  onEvent: (event) => log(event),
  options: {
    clientReadyDelayMs: Number(process.env.CLIENT_READY_DELAY_MS ?? 25_000),
    clientRestartDelayMs: Number(process.env.CLIENT_RESTART_DELAY_MS ?? 15_000),
    broadcastRestartDelayMs: Number(process.env.BROADCAST_RESTART_DELAY_MS ?? 5_000),
    broadcastRestartMaxDelayMs: Number(process.env.BROADCAST_RESTART_MAX_DELAY_MS ?? 300_000),
    maxClientRestarts: Number(process.env.MAX_CLIENT_RESTARTS ?? 5),
  },
});

const result = await runner.run();
log({ event: 'finished', result });
if (!broadcastArgs.includes('--live-api')) {
  // The fixed-key path never transitions the broadcast, so the channel keeps showing it as live.
  const message = '固定直播码模式不会自动结束直播：请到 YouTube Studio 手动停止本次直播。';
  log({ event: 'manual-stop-required', message });
  console.error(message);
}

// Leave nothing behind: a lingering timer or pipe keeps the process alive after the summary.
process.exit(result.state === 'stopped' ? 0 : 1);
