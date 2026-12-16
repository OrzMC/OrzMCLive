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
import { execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createHostRunner } from '../src/client-runner.js';
import { applyUsernameArg, splitArgs } from '../src/args.js';
import { hasTitleArg, isInGameTitle, replaceTitleArg } from '../src/window-title.js';
import { waitForGameExit } from '../src/game-process.js';
import { createLogTailer, resolveClientLogPath } from '../src/client-log.js';
import { createLoginGate } from '../src/login-gate.js';
import { createL4Tracker } from '../src/l4-host.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BROADCAST_CLI = resolve(HERE, '../../broadcast/src/cli.js');
const LOGIN_SCRIPT = join(HERE, 'send-login.ps1');
const STREAM_CONTROL = join(tmpdir(), `orzmc-stream-control-${process.pid}.json`);
const STANDBY_IMAGE = process.env.HOST_STANDBY_IMAGE || resolve(HERE, '../../broadcast/assets/reconnecting-1080p.png');
const WINDOW_WATCH_SCRIPT = join(HERE, 'watch-window.ps1');
const execFileAsync = promisify(execFile);
const OUT = process.env.HOST_OUT;

const CLIENT_BIN = process.env.ORZMC_CLIENT_BIN ?? 'orzmc';
const CLIENT_ARGS_RAW = process.env.ORZMC_CLIENT_ARGS ?? 'client -v 26.3 -u <camera-account>';
const BROADCAST_ARGS_RAW = process.env.BROADCAST_ARGS
  ?? '--live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted';

function log(event) {
  const record = { at: new Date().toISOString(), type: 'host-event', ...event };
  console.log(JSON.stringify(record));
  // Synchronous append: concurrent appendFile calls lost login-blocked events at process exit, and
  // the JSONL is the audit trail for the pre-broadcast login gate.
  if (OUT) {
    try { appendFileSync(OUT, JSON.stringify(record) + '\n', 'utf8'); } catch { /* logging must not kill the host */ }
  }
}

// Writes the source control file consumed by the long-lived broadcast process. Switching between
// the game window and the standby image does not restart the RTMP/live session, so the YouTube
// broadcast/watch link stays continuous while the Minecraft client reconnects.
let streamControlState = null;
let streamControlGeneration = 0;
let streamControlCurrent = { mode: 'standby', title: null };
function writeStreamControl(payload) {
  const generation = payload.generation ?? streamControlGeneration;
  const next = payload.mode === 'game'
    ? { mode: 'game', title: payload.title, generation }
    : { mode: 'standby', image: STANDBY_IMAGE, generation };
  streamControlCurrent = { mode: next.mode, title: next.title ?? null };
  const key = JSON.stringify(next);
  if (key === streamControlState) return;
  streamControlState = key;
  try { writeFileSync(STREAM_CONTROL, key, 'utf8'); } catch { /* best effort */ }
  log({ event: 'stream-control', mode: next.mode, title: next.title ?? undefined, generation });
}

// Force the broadcast process to restart its capture input (same broadcast/RTMP session) so a
// resized window is re-opened at its new size instead of leaving gdigrab's old buffer contents.
function requestCaptureRefresh(reason) {
  if (streamControlCurrent.mode !== 'game' || !streamControlCurrent.title) return;
  streamControlGeneration += 1;
  log({ event: 'capture-refresh', reason, generation: streamControlGeneration });
  writeStreamControl({ mode: 'game', title: streamControlCurrent.title, generation: streamControlGeneration });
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

/** Waits until the window title shows that the client actually joined a world/server. */
function waitForInGameTitle({ timeoutMs = 90_000, intervalMs = 2_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolvePromise) => {
    const attempt = () => {
      const title = detectWindowTitle();
      if (isInGameTitle(title)) { resolvePromise(title); return; }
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
  // Never hand the login password to the game client or ffmpeg: only the login script needs it.
  const childEnv = { ...process.env };
  delete childEnv.ORZMC_LOGIN_PASSWORD;
  const child = spawn(command, args, { stdio: 'inherit', env: childEnv });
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
let stopReason = null;
let releaseStop;
const stopPromise = new Promise((resolvePromise) => { releaseStop = resolvePromise; });
const stop = (reason = 'signal') => {
  if (stopped) return;
  stopped = true;
  stopReason = reason;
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

// The camera account lives in its own env var so it can be changed without editing the arg list.
const rawClientArgs = splitArgs(CLIENT_ARGS_RAW);
const account = (process.env.ORZMC_ACCOUNT ?? '').trim();
const clientArgs = account ? applyUsernameArg(rawClientArgs, account) : rawClientArgs;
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

// ---------- login-before-broadcast gate (ADR-0011) ----------
// The password must be typed BEFORE going live: never start ffmpeg while the server is still asking
// for /login (otherwise the login prompt, or worse the typed password, would appear on stream).
const clientLogPath = resolveClientLogPath({ env: process.env, clientArgs });
const loginPassword = process.env.ORZMC_LOGIN_PASSWORD ?? '';
const manualLogin = process.env.ORZMC_REQUIRE_MANUAL_LOGIN === '1';
let loginGatePassed = false;
let clientDisconnected = false;

async function sendLoginKeys(command) {
  if (typeof command !== 'string' || !command.startsWith('/login ')) {
    throw new Error('unexpected login command');
  }
  if (process.platform !== 'win32') {
    throw new Error('login key injection is currently implemented for Windows desktop sessions only');
  }
  // The script reads ORZMC_LOGIN_PASSWORD from the environment; the secret is never in argv.
  await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', LOGIN_SCRIPT], {
    timeout: 30_000,
    env: process.env,
    windowsHide: true,
  });
}

async function ensureLoginBeforeBroadcast() {
  if (loginGatePassed) return;
  if (stopped) throw new Error('stopped before login');
  const waitUntil = Date.now() + 10_000;
  while (!existsSync(clientLogPath) && Date.now() < waitUntil) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  if (!existsSync(clientLogPath)) {
    log({ event: 'login-log-missing', path: clientLogPath });
    if (loginPassword || manualLogin) {
      throw new Error('client log not found; refusing to start broadcast without login verification');
    }
    loginGatePassed = true;
    return;
  }
  log({
    event: 'login-waiting',
    logPath: clientLogPath,
    mode: loginPassword ? 'auto' : (manualLogin ? 'manual' : 'detect-only'),
  });
  const gate = createLoginGate({
    logPath: clientLogPath,
    password: loginPassword,
    manual: manualLogin,
    sendKeys: sendLoginKeys,
    shouldStop: () => stopped,
    onEvent: (event) => log(event),
    options: {
      promptGraceMs: Number(process.env.ORZMC_LOGIN_PROMPT_GRACE_MS ?? 6_000),
      passwordTimeoutMs: Number(process.env.ORZMC_LOGIN_TIMEOUT_MS ?? 60_000),
      manualTimeoutMs: Number(process.env.ORZMC_LOGIN_MANUAL_TIMEOUT_MS ?? 600_000),
    },
  });
  const result = await gate.ensureReady();
  if (!result.ok) {
    if (result.reason === 'stopped') throw new Error('stopped while waiting for login');
    log({ event: 'login-blocked-broadcast', reason: result.reason });
    stop('login-failed');
    throw new Error(`login did not complete before broadcast: ${result.reason}`);
  }
  loginGatePassed = true;
}

// ---------- L4 long-run state (ADR-0010 option C) ----------
const l4StatePath = (process.env.HOST_L4_STATE ?? '').trim();
const l4 = l4StatePath
  ? createL4Tracker({ statePath: l4StatePath, env: process.env, outPath: OUT, onEvent: (event) => log(event) })
  : null;
if (l4) {
  try {
    l4.loadOrCreate();
  } catch (error) {
    log({ event: 'l4-state-error', message: String(error?.message ?? error) });
    process.exit(2);
  }
}

// ---------- persistent stream across client restarts ----------
// One broadcast process lives for the whole host run. On a client disconnect it switches to the
// standby image (stream stays live); after the client reconnects and login succeeds it switches
// back to the game window. Segment/L4 lifetime follows the broadcast process, not the client.
let activeStream = null;
let windowWatcher = null;
if (!existsSync(STANDBY_IMAGE)) {
  log({ event: 'standby-image-missing', path: STANDBY_IMAGE });
}
writeStreamControl({ mode: 'standby' });

// Watch the Minecraft client-area size. gdigrab keeps its initial buffer size, so resizing the
// window mid-stream makes old/new frame sizes mix; restarting just the ffmpeg input fixes it.
if (process.platform === 'win32' && existsSync(WINDOW_WATCH_SCRIPT)) {
  windowWatcher = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOW_WATCH_SCRIPT], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  let watcherBuffer = '';
  let lastWindowSize = null;
  windowWatcher.stdout.on('data', (chunk) => {
    watcherBuffer += chunk;
    let index;
    while ((index = watcherBuffer.indexOf('\n')) >= 0) {
      const line = watcherBuffer.slice(0, index).trim();
      watcherBuffer = watcherBuffer.slice(index + 1);
      if (!line || line === lastWindowSize) continue;
      const previous = lastWindowSize;
      lastWindowSize = line;
      if (previous !== null && line !== 'none' && previous !== 'none') {
        log({ event: 'window-size-changed', from: previous, to: line });
        requestCaptureRefresh('window-resize');
      }
    }
  });
  windowWatcher.on('error', () => {});
}

async function stopActiveStreamHard() {
  if (!activeStream) return;
  const current = activeStream;
  try { writeFileSync(current.stopFile, 'stop'); } catch { /* ignore */ }
  const outcome = await Promise.race([
    current.finalized.then(() => 'exited'),
    new Promise((resolvePromise) => setTimeout(() => resolvePromise('timeout'), 20_000)),
  ]);
  if (outcome === 'timeout' && current.childHandle) await current.childHandle.stop();
  activeStream = null;
  if (windowWatcher) { try { windowWatcher.kill(); } catch { /* ignore */ } windowWatcher = null; }
  try { if (existsSync(STREAM_CONTROL)) unlinkSync(STREAM_CONTROL); } catch { /* ignore */ }
}

const runner = createHostRunner({
  startClient: () => {
    loginGatePassed = false;
    clientDisconnected = false;
    const launcher = spawnTracked(CLIENT_BIN, clientArgs, 'client-launcher');

    // Mid-run disconnects: the client process stays alive at the main menu, so waitForGameExit alone
    // would never notice. Watch the client log for disconnect lines once the player is in-game; if the
    // client does not get back in-game within 20s, end the client handle so the runner restarts it.
    let stopMonitor = () => {};
    let forceResolve;
    const forced = new Promise((resolvePromise) => { forceResolve = resolvePromise; });
    let monitorTimer = null;
    let monitorTailer = null;
    let armed = false;
    let disconnectSince = 0;
    const stopClientMonitor = () => {
      if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
    };
    stopMonitor = stopClientMonitor;
    const failClient = (reason) => {
      if (clientDisconnected) return;
      clientDisconnected = true;
      log({ event: 'client-disconnect-confirmed', reason });
      stopClientMonitor();
      stopGameProcesses();
      forceResolve({ code: 0, outcome: 'disconnected' });
    };
    monitorTimer = setInterval(() => {
      if (stopped) return;
      if (!armed) {
        const title = detectWindowTitle();
        if (isInGameTitle(title)) {
          armed = true;
          monitorTailer = createLogTailer(clientLogPath);
          log({ event: 'client-monitor-armed', title });
        }
        return;
      }
      if (monitorTailer) {
        for (const line of monitorTailer.readNewLines()) {
          if (/Client disconnected with reason|Disconnected from server|Connection lost|Lost connection/i.test(line)) {
            if (!disconnectSince) {
              disconnectSince = Date.now();
              log({ event: 'client-disconnect-observed', detail: line.slice(0, 160) });
              writeStreamControl({ mode: 'standby' });
              l4?.addFault?.('client-disconnect', line.slice(0, 140).trim());
            }
          }
        }
      }
      if (disconnectSince && Date.now() - disconnectSince >= 20_000) {
        const title = detectWindowTitle();
        if (isInGameTitle(title)) {
          log({ event: 'client-reconnected', title });
          writeStreamControl({ mode: 'game', title });
          disconnectSince = 0;
        } else {
          failClient('left-server');
        }
      }
    }, 2_000);
    monitorTimer.unref?.();

    const naturalExited = (async () => {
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
    naturalExited.then(() => stopClientMonitor(), () => stopClientMonitor());
    const exited = Promise.race([naturalExited, forced]);
    return {
      exited,
      stop: async () => {
        stopClientMonitor();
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
    // Keep the encoded resolution fixed (scale + pad) regardless of the captured window size.
    const outputSize = (process.env.HOST_OUTPUT_SIZE ?? process.env.HOST_WINDOW_SIZE ?? '1920x1080').trim();
    if (outputSize && !args.includes('--output-size')) args = [...args, '--output-size', outputSize];
    let captureTitle = null;
    if (hasTitleArg(broadcastArgs)) {
      // Never hand the `Minecraft*` pattern to ffmpeg: wait until the window exists and use its real title.
      const detected = await waitForWindowTitle();
      if (detected) {
        captureTitle = detected;
        args = replaceTitleArg(args, detected);
        log({ event: 'capture-title', source: 'detected', title: detected });
      } else {
        const configured = broadcastArgs[broadcastArgs.indexOf('--title') + 1] ?? null;
        log({ event: 'capture-title', source: 'none', title: configured, waitedMs: 120_000 });
        throw new Error(`game window not found within 120s (configured title: ${configured})`);
      }
      // When the client is told to connect (`-s`), the main-menu title changes while joining. Pushing
      // before that transition leaves ffmpeg with a stale exact title and it exits with
      // "Error opening input file". Wait for the in-game title first.
      const expectJoin = clientArgs.some((arg) => arg === '-s' || arg === '--server' || arg.startsWith('--server='));
      if (expectJoin) {
        const inGame = await waitForInGameTitle();
        if (inGame) {
          captureTitle = inGame;
          args = replaceTitleArg(args, inGame);
          log({ event: 'capture-title', source: 'in-game', title: inGame });
        } else {
          log({ event: 'capture-title', source: 'in-game-timeout', title: captureTitle });
          // Never fall through to streaming the main menu / disconnect screen.
          throw new Error(`client did not enter the game within timeout (title: ${captureTitle})`);
        }
      }
    }
    if (!captureTitle) captureTitle = args[args.indexOf('--title') + 1] ?? null;
    if (clientDisconnected) throw new Error('client left the server; waiting for the runner to restart it');
    await ensureLoginBeforeBroadcast();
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
    if (activeStream && !activeStream.exitedResolved) {
      // The broadcast process survived the client restart in standby mode: switch it back to the
      // freshly joined game window without restarting the RTMP/live session.
      writeStreamControl({ mode: 'game', title: captureTitle });
      log({ event: 'stream-resumed', title: captureTitle });
      return activeStream.handle;
    }

    writeStreamControl({ mode: 'game', title: captureTitle });
    const l4Segment = l4 ? l4.startSegment({ at: new Date().toISOString() }) : null;
    const spawnArgs = args.includes('--control-file') ? args : [...args, '--control-file', STREAM_CONTROL];
    const handle = spawnTracked(process.execPath, [BROADCAST_CLI, ...spawnArgs], 'broadcast');
    const streamRef = { handle: null, exitedResolved: false, finalized: null, stopFile, childHandle: handle };
    let stopRequested = false;
    const finalized = handle.exited.then(async (info) => {
      streamRef.exitedResolved = true;
      if (l4 && l4Segment) {
        let endReason;
        if (stopRequested) endReason = stopReason === 'max-runtime' ? 'scheduled' : (stopReason ? 'stopped' : 'crash');
        else endReason = info?.code === 0 ? 'stopped' : 'crash';
        try {
          l4.endSegmentFor({
            segmentInfo: l4Segment,
            endReason,
            manualStopRequired: !broadcastArgs.includes('--live-api'),
          });
        } catch (error) {
          log({ event: 'l4-segment-end-failed', message: String(error?.message ?? error) });
        }
      }
      if (activeStream === streamRef) activeStream = null;
      return info;
    });
    streamRef.finalized = finalized;
    const realStop = async () => {
      // Ask the broadcast to finish cleanly (complete + health), then fall back to a hard stop.
      try { writeFileSync(stopFile, 'stop'); } catch { /* ignore */ }
      const outcome = await Promise.race([
        handle.exited.then(() => 'exited'),
        new Promise((resolvePromise) => setTimeout(() => resolvePromise('timeout'), 45_000)),
      ]);
      log({ event: 'broadcast-stop', outcome });
      if (outcome === 'timeout') await handle.stop();
      try { if (existsSync(stopFile)) unlinkSync(stopFile); } catch { /* ignore */ }
      await finalized;
    };
    const runnerHandle = {
      exited: finalized,
      stop: async () => {
        // When the host is still running (client died/restarted), keep the stream alive on standby.
        if (!stopped && !streamRef.exitedResolved) {
          writeStreamControl({ mode: 'standby' });
          log({ event: 'stream-standby', reason: 'client-restart' });
          return;
        }
        stopRequested = true;
        await realStop();
      },
    };
    streamRef.handle = runnerHandle;
    activeStream = streamRef;
    return runnerHandle;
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

let result;
try {
  result = await runner.run();
} catch (error) {
  log({ event: 'runner-failed', message: String(error?.message ?? error) });
  await stopActiveStreamHard();
  process.exit(error?.l4Complete ? 0 : 1);
}
await stopActiveStreamHard();
log({ event: 'finished', result });
if (!broadcastArgs.includes('--live-api')) {
  // The fixed-key path never transitions the broadcast, so the channel keeps showing it as live.
  const message = '固定直播码模式不会自动结束直播：请到 YouTube Studio 手动停止本次直播。';
  log({ event: 'manual-stop-required', message });
  console.error(message);
}

// Leave nothing behind: a lingering timer or pipe keeps the process alive after the summary.
process.exit(result.state === 'stopped' ? 0 : 1);
