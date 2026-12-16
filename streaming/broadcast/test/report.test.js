import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, formatReportMarkdown } from '../src/report.js';
import { diagnoseHost, formatHostReport } from '../src/host-check.js';

const sample = (at, status, reasons = []) => ({ type: 'sample', at, verdict: { status, reasons } });

test('summarises availability, streaks and restarts', () => {
  const records = [
    { type: 'live-event', at: '2026-01-01T00:00:00.000Z', event: 'broadcast-created', broadcastId: 'b1', streamId: 's1' },
    { type: 'supervisor-event', at: '2026-01-01T00:00:01.000Z', event: 'session-start', attempt: 1 },
    sample('2026-01-01T00:00:02.000Z', 'ok'),
    sample('2026-01-01T00:00:03.000Z', 'degraded', ['slow-output-clock']),
    sample('2026-01-01T00:00:04.000Z', 'degraded', ['slow-output-clock']),
    sample('2026-01-01T00:00:05.000Z', 'ok'),
    { type: 'supervisor-event', at: '2026-01-01T00:00:06.000Z', event: 'restart-scheduled', attempt: 1, delayMs: 1000 },
    sample('2026-01-01T00:00:07.000Z', 'ok'),
    { type: 'live-event', at: '2026-01-01T00:00:08.000Z', event: 'health', health: 'good', broadcastId: 'b1', streamId: 's1' },
    { type: 'live-event', at: '2026-01-01T00:00:09.000Z', event: 'broadcast-completed', broadcastId: 'b1' },
  ];
  const report = summarize(records);
  assert.equal(report.samples.total, 5);
  assert.equal(report.samples.ok, 3);
  assert.equal(report.samples.degraded, 2);
  assert.equal(report.availability, 0.6);
  assert.equal(report.longestDegradedStreak, 2);
  assert.equal(report.restarts, 1);
  assert.equal(report.reasons['slow-output-clock'], 2);
  assert.equal(report.live.health, 'good');
  assert.equal(report.live.broadcastId, 'b1');
  assert.equal(report.live.completed, true);
  assert.equal(report.failed, false);
  assert.ok(formatReportMarkdown(report).includes('good'));
});

test('marks a run failed on give-up or not-pushing', () => {
  const giveUp = summarize([
    { type: 'supervisor-event', event: 'given-up', at: '2026-01-01T00:00:01.000Z' },
    sample('2026-01-01T00:00:02.000Z', 'ok'),
  ]);
  assert.equal(giveUp.failed, true);

  const notPushing = summarize([sample('2026-01-01T00:00:02.000Z', 'not-pushing', ['not-pushing'])]);
  assert.equal(notPushing.failed, true);
});

test('handles an empty log', () => {
  const report = summarize([]);
  assert.equal(report.samples.total, 0);
  assert.equal(report.availability, 0);
  assert.equal(report.startedAt, null);
});

const okExec = (command, args) => {
  if (command === 'ffmpeg' && args[0] === '-version') return { ok: true, stdout: 'ffmpeg version 8.0\n', stderr: '' };
  if (command === 'ffmpeg' && args.includes('-encoders')) return { ok: true, stdout: ' V....D libx264\n', stderr: '' };
  if (command === 'ffmpeg') return { ok: true, stdout: 'Demuxer x11grab\n', stderr: '' };
  if (command === 'pactl') return { ok: true, stdout: 'alsa_output.x.monitor\n', stderr: '' };
  return { ok: false, stdout: '', stderr: '' };
};

test('host diagnosis passes for a ready Linux host', () => {
  const report = diagnoseHost({ platform: 'linux', nodeVersion: '24.1.0', env: { DISPLAY: ':0' }, exec: okExec });
  assert.equal(report.ready, true);
  assert.equal(report.blockingFailures.length, 0);
  assert.ok(formatHostReport(report).includes('ready: yes'));
});

test('host diagnosis blocks on a missing ffmpeg and reports hints', () => {
  const report = diagnoseHost({ platform: 'linux', nodeVersion: '20.0.0', env: {}, exec: () => ({ ok: false, stdout: '', stderr: '' }) });
  assert.equal(report.ready, false);
  const ids = report.blockingFailures.map((check) => check.id);
  for (const id of ['node', 'ffmpeg', 'libx264', 'capture-device', 'display']) assert.ok(ids.includes(id), `missing ${id}`);
  const text = formatHostReport(report);
  assert.ok(text.includes('FAIL'));
  assert.ok(text.includes('Install ffmpeg'));
});

test('host diagnosis warns but does not block on missing audio', () => {
  const report = diagnoseHost({
    platform: 'linux',
    nodeVersion: '24.0.0',
    env: { DISPLAY: ':1' },
    exec: (command, args) => (command === 'pactl' ? { ok: false, stdout: '', stderr: '' } : okExec(command, args)),
  });
  assert.equal(report.ready, true);
  assert.ok(report.checks.find((check) => check.id === 'audio-device').ok === false);
});

test('blocks Windows hosts that run in Session 0', () => {
  const exec = (command, args) => {
    if (command === 'ffmpeg' && args[0] === '-version') return { ok: true, stdout: 'ffmpeg version 8.0\n', stderr: '' };
    if (command === 'ffmpeg' && args.includes('-encoders')) return { ok: true, stdout: ' libx264\n', stderr: '' };
    if (command === 'ffmpeg' && args.includes('-devices')) return { ok: true, stdout: 'gdigrab\n', stderr: '' };
    if (command === 'ffmpeg') return { ok: true, stdout: 'gdigrab\n', stderr: '' };
    return { ok: true, stdout: '', stderr: '' };
  };

  const serviceSession = diagnoseHost({ platform: 'win32', nodeVersion: '24.0.0', env: {}, exec, session: { id: 0, name: null } });
  assert.equal(serviceSession.ready, false);
  assert.ok(serviceSession.blockingFailures.some((check) => check.id === 'interactive-session'));
  assert.ok(formatHostReport(serviceSession).includes('Session 0'));

  const desktopSession = diagnoseHost({ platform: 'win32', nodeVersion: '24.0.0', env: {}, exec, session: { id: 1, name: 'Console' } });
  assert.equal(desktopSession.ready, true);
  assert.ok(desktopSession.checks.find((check) => check.id === 'interactive-session').ok);
});

test('prefers the health measured while pushing over a post-stop noData read', () => {
  const report = summarize([
    { type: 'live-event', at: '2026-01-01T00:00:00.000Z', event: 'broadcast-created', broadcastId: 'b1', streamId: 's1' },
    sample('2026-01-01T00:00:01.000Z', 'ok'),
    { type: 'live-event', at: '2026-01-01T00:00:02.000Z', event: 'health', phase: 'during', health: 'good' },
    { type: 'live-event', at: '2026-01-01T00:00:03.000Z', event: 'health', phase: 'final', health: 'noData' },
  ]);
  assert.equal(report.live.health, 'good');
});
