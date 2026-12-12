/**
 * Environment diagnosis for a broadcast host. Pure function over an injected exec so the
 * decision logic is testable without ffmpeg installed.
 */
export function diagnoseHost({
  platform = process.platform,
  nodeVersion = process.versions.node,
  env = process.env,
  exec = () => ({ ok: false, stdout: '', stderr: '' }),
  // Windows: { id, name }. Session 0 is the non-interactive service session, where GUI capture
  // (gdigrab on a real desktop) cannot work even though processes start fine.
  session = null,
} = {}) {
  const checks = [];
  const add = (id, ok, detail, blocking = true, hint = null) => checks.push({ id, ok, detail, blocking, hint });

  const major = Number(String(nodeVersion).split('.')[0]);
  add('node', major >= 22, `Node ${nodeVersion}`, true, 'Install Node 22 or newer (needs built-in WebSocket and fetch).');

  const ffmpeg = exec('ffmpeg', ['-version']);
  const versionLine = ffmpeg.ok ? (ffmpeg.stdout.split('\n')[0] ?? '').trim() : '';
  add('ffmpeg', ffmpeg.ok, versionLine || 'ffmpeg not found', true, 'Install ffmpeg (must include libx264).');

  if (ffmpeg.ok) {
    const encoders = exec('ffmpeg', ['-hide_banner', '-encoders']);
    const hasX264 = /libx264/.test(encoders.stdout);
    add('libx264', hasX264, hasX264 ? 'libx264 available' : 'libx264 missing', true,
      'Install an ffmpeg build with libx264 (or switch to a hardware encoder and adjust the command).');
  } else {
    add('libx264', false, 'skipped: ffmpeg missing', true, 'Install ffmpeg first.');
  }

  const captureByPlatform = { win32: 'gdigrab', linux: 'x11grab', darwin: 'avfoundation' };
  const expected = captureByPlatform[platform];
  if (expected) {
    const listed = exec('ffmpeg', ['-hide_banner', '-devices']);
    const hinted = exec('ffmpeg', ['-hide_banner', '-h', `demuxer=${expected}`]);
    const present = new RegExp(expected, 'i').test(listed.stdout) || /Demuxer|AVOptions/i.test(hinted.stdout);
    add('capture-device', present, present ? `${expected} available` : `${expected} not detected`, true,
      `Use an ffmpeg build with ${expected}, or fall back to --capture file/lavfi for diagnostics.`);
  } else {
    add('capture-device', false, `unsupported platform ${platform}`, true, 'Supported: Windows, Linux, macOS.');
  }

  if (platform === 'win32') {
    if (session && Number(session.id) === 0) {
      add('interactive-session', false,
        'running in Session 0 (non-interactive service session)',
        true,
        'Start this from a signed-in desktop session: open a terminal on the desktop (or double-click streaming/host/scripts/run-local.cmd). Session 0 has no visible desktop, so gdigrab captures nothing.');
    } else if (session) {
      add('interactive-session', true, `session ${session.id}${session.name ? ' (' + session.name + ')' : ''}`);
    } else {
      add('interactive-session', true, 'session id unknown (not checked)', false);
    }
  }

  if (platform === 'linux') {
    const display = env.DISPLAY;
    add('display', Boolean(display), display ? `DISPLAY=${display}` : 'DISPLAY is not set', true,
      'Run inside a desktop session, or start Xvfb and export DISPLAY=:99.');
  }

  if (platform === 'win32') {
    const list = exec('ffmpeg', ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy']);
    const audio = (list.stderr.match(/"(.*)" \(audio\)/g) ?? []).map((line) => line.replace(/^"|" \(audio\)$/g, ''));
    add('audio-device', audio.length > 0, audio.length > 0 ? audio.slice(0, 4).join(' | ') : 'no dshow audio device',
      false, 'Enable "Stereo Mix" or install a virtual cable (VB-Audio) to capture game audio.');
  } else if (platform === 'darwin') {
    const list = exec('ffmpeg', ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', '']);
    const audio = /Audio Devices/i.test(list.stderr);
    add('audio-device', audio, audio ? 'avfoundation audio devices listed' : 'no avfoundation audio device',
      false, 'Install BlackHole/Soundflower for system audio, then pick its index.');
  } else {
    const pactl = exec('pactl', ['list', 'short', 'sources']);
    const monitors = (pactl.stdout.match(/\.monitor/g) ?? []).length;
    add('audio-device', pactl.ok && monitors > 0, pactl.ok ? `monitor sources: ${monitors}` : 'pactl unavailable',
      false, 'Install pulseaudio-utils, or create a null sink; use --audio lavfi to test without audio.');
  }

  const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy;
  add('proxy', true, proxy ? `HTTPS_PROXY=${proxy}` : 'no proxy configured', false,
    'Only needed when the host cannot reach youtube.com directly.');

  const blockingFailures = checks.filter((check) => check.blocking && !check.ok);
  return { platform, nodeVersion, ready: blockingFailures.length === 0, checks, blockingFailures };
}

export function formatHostReport(report) {
  const lines = [];
  lines.push(`host: ${report.platform}  node: ${report.nodeVersion}  ready: ${report.ready ? 'yes' : 'NO'}`);
  lines.push('');
  for (const check of report.checks) {
    const mark = check.ok ? 'ok  ' : (check.blocking ? 'FAIL' : 'warn');
    lines.push(`  [${mark}] ${check.id.padEnd(15)} ${check.detail}`);
    if (!check.ok && check.hint) lines.push(`         -> ${check.hint}`);
  }
  return lines.join('\n');
}
