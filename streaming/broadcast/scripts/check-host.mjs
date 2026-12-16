#!/usr/bin/env node
/**
 * Prints a readiness report for a machine that is supposed to host the broadcast.
 * Exits 0 when every blocking check passes, 1 otherwise.
 *
 *   node scripts/check-host.mjs
 *   node scripts/check-host.mjs --json
 */
import { spawnSync } from 'node:child_process';
import { diagnoseHost, formatHostReport } from '../src/host-check.js';

const json = process.argv.includes('--json');

function exec(command, args) {
  // spawnSync captures stderr even on exit code 0: `ffmpeg -list_devices` prints the device list to
  // stderr and exits 0, so the old execFileSync success path lost every audio device.
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    ok: !result.error && result.status === 0,
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

function detectSession() {
  if (process.platform !== 'win32') return null;
  const id = exec('powershell', ['-NoProfile', '-Command', '(Get-Process -Id $PID).SessionId']);
  if (!id.ok) return null;
  const parsed = Number.parseInt(id.stdout.trim(), 10);
  if (!Number.isFinite(parsed)) return null;
  return { id: parsed, name: process.env.SESSIONNAME || null };
}

const report = diagnoseHost({ exec, session: detectSession() });
if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatHostReport(report));
  console.log('');
  console.log(report.ready
    ? 'All blocking checks passed. Next: docs/operations/host-acceptance-checklist.md'
    : 'Fix the FAIL items above before running a broadcast. See docs/operations/host-acceptance-checklist.md');
}
process.exitCode = report.ready ? 0 : 1;
