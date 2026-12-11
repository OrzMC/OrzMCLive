#!/usr/bin/env node
/**
 * Prints a readiness report for a machine that is supposed to host the broadcast.
 * Exits 0 when every blocking check passes, 1 otherwise.
 *
 *   node scripts/check-host.mjs
 *   node scripts/check-host.mjs --json
 */
import { execFileSync } from 'node:child_process';
import { diagnoseHost, formatHostReport } from '../src/host-check.js';

const json = process.argv.includes('--json');

function exec(command, args) {
  try {
    const stdout = execFileSync(command, args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, stdout: String(stdout), stderr: '' };
  } catch (error) {
    return { ok: false, stdout: String(error?.stdout ?? ''), stderr: String(error?.stderr ?? '') };
  }
}

const report = diagnoseHost({ exec });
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
