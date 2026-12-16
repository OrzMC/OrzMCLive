/**
 * Host wiring for the L4 long-run state (ADR-0010, option C).
 *
 * One segment = one broadcast launch: start when the host starts a broadcast, end when that
 * broadcast process exits (normally or by crash). The state file survives host restarts, so a
 * crash is closed as `unknown` on the next start and the budget/downtime accounting never resets.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  beginSegment,
  createL4State,
  endSegment,
  findUnclosedSegment,
  plannedWindowElapsed,
  segmentBudgetExceeded,
  summarizeL4,
  validateL4State,
} from './l4-state.js';

export function readL4StateFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Atomic write so a crash mid-save cannot leave a half-written state file. */
export function writeL4StateFile(path, state) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmp, path);
}

/**
 * Aggregates the JSONL records a single broadcast segment wrote (from its start offset):
 * sample counts, broadcastId, platform health (preferring `during` good/ok) and capture summary.
 */
export function readSegmentStats(outPath, offset = 0) {
  const stats = {
    samples: 0,
    okSamples: 0,
    degraded: 0,
    platformHealth: null,
    broadcastId: null,
    capture: null,
    healthStates: {},
  };
  if (!outPath || !existsSync(outPath)) return stats;
  let text;
  try {
    text = readFileSync(outPath).subarray(Math.max(0, offset)).toString('utf8');
  } catch {
    return stats;
  }
  const duringHealthy = [];
  let lastHealth = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.type === 'sample') {
      stats.samples += 1;
      const status = record.verdict?.status;
      if (status === 'ok') stats.okSamples += 1;
      else if (status === 'degraded' || status === 'not-pushing') stats.degraded += 1;
      if (!stats.capture && record.capture) stats.capture = record.capture;
    } else if (record.type === 'live-event') {
      if (record.event === 'broadcast-created' && record.broadcastId) stats.broadcastId = record.broadcastId;
      if (record.event === 'health' && record.health) {
        stats.healthStates[record.health] = (stats.healthStates[record.health] ?? 0) + 1;
        lastHealth = record.health;
        if (record.phase === 'during' && (record.health === 'good' || record.health === 'ok')) duringHealthy.push(record.health);
      }
    }
  }
  stats.platformHealth = duringHealthy.at(-1) ?? lastHealth;
  return stats;
}

export function createL4Tracker({
  statePath,
  env = process.env,
  outPath = null,
  now = () => Date.now(),
  onEvent = () => {},
} = {}) {
  if (!statePath) return null;
  let state = null;

  const iso = (ms = now()) => new Date(ms).toISOString();

  function loadOrCreate() {
    if (existsSync(statePath)) {
      const existing = readL4StateFile(statePath);
      const problems = validateL4State(existing);
      if (problems.length > 0) throw new Error(`L4 state invalid: ${problems.join('; ')}`);
      const requested = env.HOST_L4_RUN_ID;
      if (requested && requested !== existing.runId) {
        throw new Error(`L4 state belongs to run ${existing.runId}, not ${requested}`);
      }
      state = existing;
      const summary = summarizeL4(state, { now: now() });
      onEvent({
        event: 'l4-state-loaded',
        runId: state.runId,
        segments: state.segments.length,
        budgetUsed: state.segmentBudget.used,
        budgetLimit: state.segmentBudget.limit,
        availability: summary.availability,
        verdict: summary.verdict,
      });
    } else {
      const runId = env.HOST_L4_RUN_ID || `l4-${iso().slice(0, 10).replace(/-/g, '')}`;
      state = createL4State({
        runId,
        plannedHours: Number(env.HOST_PLANNED_HOURS ?? 72),
        dailyLiveLimit: Number(env.HOST_L4_DAILY_LIMIT ?? 3),
        startedAt: iso(),
      });
      writeL4StateFile(statePath, state);
      onEvent({
        event: 'l4-state-created',
        runId: state.runId,
        plannedHours: state.plannedHours,
        budgetLimit: state.segmentBudget.limit,
      });
    }
    return state;
  }

  function startSegment({ at = iso() } = {}) {
    if (!state) loadOrCreate();
    if (plannedWindowElapsed(state, { now: now() })) {
      const summary = summarizeL4(state, { now: now() });
      onEvent({ event: 'l4-window-elapsed', runId: state.runId, availability: summary.availability });
      const error = new Error('L4 planned window elapsed; not starting a new broadcast');
      error.l4Complete = true;
      throw error;
    }
    if (segmentBudgetExceeded(state)) {
      onEvent({
        event: 'l4-budget-exhausted',
        runId: state.runId,
        budgetUsed: state.segmentBudget.used,
        budgetLimit: state.segmentBudget.limit,
      });
      const error = new Error('L4 segment budget exhausted');
      error.l4Failed = true;
      throw error;
    }
    const unclosed = findUnclosedSegment(state);
    const segment = beginSegment(state, { at });
    if (unclosed) {
      onEvent({ event: 'l4-unclosed-closed', segment: unclosed.index, reason: 'unknown' });
    }
    writeL4StateFile(statePath, state);
    const offset = outPath && existsSync(outPath) ? statSync(outPath).size : 0;
    onEvent({ event: 'l4-segment-begin', index: segment.index, startedAt: segment.startedAt });
    return { index: segment.index, offset };
  }

  function endSegmentFor({ segmentInfo, at = iso(), endReason = 'stopped', manualStopRequired = false } = {}) {
    if (!state || !segmentInfo) return null;
    const stats = readSegmentStats(outPath, segmentInfo.offset);
    // An attempt that never created a broadcast (OAuth/API failure, capture-title error before
    // push) must not consume the daily broadcast budget or count as a live segment.
    if (!stats.broadcastId && stats.samples === 0) {
      const index = state.segments.findIndex((item) => item.index === segmentInfo.index && !item.endedAt);
      if (index >= 0) state.segments.splice(index, 1);
      state.observedFaults.push({
        at,
        kind: 'broadcast-setup-failed',
        detail: `attempt ${segmentInfo.index} failed before a broadcast was created (${endReason})`,
      });
      writeL4StateFile(statePath, state);
      onEvent({ event: 'l4-segment-discarded', index: segmentInfo.index, endReason });
      return null;
    }
    const segment = endSegment(state, {
      at,
      endReason,
      samples: stats.samples,
      okSamples: stats.okSamples,
      degraded: stats.degraded,
      platformHealth: stats.platformHealth,
      broadcastId: stats.broadcastId,
      manualStopRequired,
      capture: stats.capture,
    });
    writeL4StateFile(statePath, state);
    const summary = summarizeL4(state, { now: now() });
    onEvent({
      event: 'l4-segment-end',
      index: segment.index,
      endReason,
      samples: stats.samples,
      okSamples: stats.okSamples,
      degraded: stats.degraded,
      platformHealth: stats.platformHealth,
      broadcastId: stats.broadcastId,
      availability: summary.availability,
      budgetUsed: state.segmentBudget.used,
      budgetLimit: state.segmentBudget.limit,
    });
    return segment;
  }

  /** Records an out-of-band fault (e.g. a client disconnect recovered by the standby stream). */
  function addFault(kind, detail = '', at = iso()) {
    if (!state || !kind) return;
    state.observedFaults.push({ at, kind, detail });
    writeL4StateFile(statePath, state);
    onEvent({ event: 'l4-fault-recorded', kind });
  }

  return {
    loadOrCreate,
    startSegment,
    endSegmentFor,
    addFault,
    get state() {
      return state;
    },
  };
}
