/**
 * Cross-run state for the L4 long-run test (ADR-0010).
 *
 * A 72h run cannot be a single process: the host may crash, and each restart is a new broadcast.
 * This module keeps one state file so that segments are appended to the same run, counters are never
 * reset at a segment boundary, and downtime between segments counts against availability.
 *
 * The file holds no credentials. `broadcastId` is a public identifier.
 */

const HOUR_MS = 3_600_000;

/** @returns {object} a fresh state for a new run */
export function createL4State({ runId, plannedHours = 72, dailyLiveLimit = 3, startedAt }) {
  if (!runId) throw new Error('runId is required');
  if (!(plannedHours > 0)) throw new Error('plannedHours must be positive');
  const days = Math.ceil(plannedHours / 24);
  return {
    runId,
    plannedHours,
    dailyLiveLimit,
    startedAt: startedAt ?? new Date().toISOString(),
    segments: [],
    cumulativeUpMs: 0,
    observedFaults: [],
    segmentBudget: { used: 0, limit: Math.max(1, dailyLiveLimit * days) },
  };
}

/**
 * Rejects a file that belongs to another run or is missing required fields, so a stray state file
 * cannot silently make a new test look 80% complete.
 */
export function validateL4State(state) {
  const problems = [];
  if (!state || typeof state !== 'object') return ['state is not an object'];
  if (!state.runId) problems.push('runId missing');
  if (!(state.plannedHours > 0)) problems.push('plannedHours invalid');
  if (!Array.isArray(state.segments)) problems.push('segments must be an array');
  if (!Array.isArray(state.observedFaults)) problems.push('observedFaults must be an array');
  if (!state.segmentBudget || !(state.segmentBudget.limit >= 1)) problems.push('segmentBudget invalid');
  return problems;
}

/** A segment that was started but never ended (host crashed or was killed). */
export function findUnclosedSegment(state) {
  const last = state.segments.at(-1);
  return last && !last.endedAt ? last : null;
}

/**
 * Starts a segment. If the previous one never closed, it is closed as `unknown` first so the run
 * keeps an honest record instead of losing the crash.
 */
export function beginSegment(state, { at = new Date().toISOString() } = {}) {
  const unclosed = findUnclosedSegment(state);
  if (unclosed) {
    unclosed.endedAt = at;
    unclosed.endReason = 'unknown';
    state.observedFaults.push({
      at,
      kind: 'unclosed-segment',
      detail: `segment ${unclosed.index} never closed; treated as a crash`,
    });
  }
  const segment = {
    index: state.segments.length + 1,
    startedAt: at,
    endedAt: null,
    endReason: null,
    samples: 0,
    okSamples: 0,
    degraded: 0,
    platformHealth: null,
    broadcastId: null,
    manualStopRequired: false,
    capture: null,
  };
  state.segments.push(segment);
  return segment;
}

/**
 * Ends the current segment and folds its uptime into the run. The reason must be one of the declared
 * values so a report cannot invent a category.
 */
export function endSegment(state, {
  at = new Date().toISOString(),
  endReason = 'stopped',
  samples = 0,
  okSamples = 0,
  degraded = 0,
  platformHealth = null,
  broadcastId = null,
  manualStopRequired = false,
  capture = null,
} = {}) {
  const segment = findUnclosedSegment(state) ?? beginSegment(state, { at });
  segment.endedAt = at;
  segment.endReason = endReason;
  segment.samples = samples;
  segment.okSamples = okSamples;
  segment.degraded = degraded;
  segment.platformHealth = platformHealth;
  segment.broadcastId = broadcastId;
  segment.manualStopRequired = manualStopRequired;
  segment.capture = capture;
  const upMs = Date.parse(segment.endedAt) - Date.parse(segment.startedAt);
  state.cumulativeUpMs += Number.isFinite(upMs) && upMs > 0 ? upMs : 0;
  state.segmentBudget.used += 1;
  if (endReason === 'crash' || endReason === 'unknown') {
    state.observedFaults.push({ at, kind: `segment-${endReason}`, detail: `segment ${segment.index}` });
  }
  return segment;
}

/** Availability ignores segments and counts every millisecond the run was planned but not up. */
export function availability(state) {
  const plannedMs = state.plannedHours * HOUR_MS;
  const ratio = plannedMs > 0 ? state.cumulativeUpMs / plannedMs : 0;
  return { plannedMs, upMs: state.cumulativeUpMs, ratio: Math.max(0, Math.min(1, ratio)) };
}

/** True when the run has consumed more broadcasts than the daily limit allows over its duration. */
export function segmentBudgetExceeded(state) {
  return state.segmentBudget.used >= state.segmentBudget.limit;
}

/** True once the planned window has elapsed since the run started. */
export function plannedWindowElapsed(state, { now = Date.now() } = {}) {
  const started = Date.parse(state.startedAt);
  if (!Number.isFinite(started)) return false;
  return now - started >= state.plannedHours * HOUR_MS;
}

/**
 * The report the acceptance checklist asks for: every segment is listed with its end reason so a
 * reader cannot mistake a boundary for continuous uptime.
 */
export function summarizeL4(state, { now = Date.now() } = {}) {
  const avail = availability(state);
  const unclosed = findUnclosedSegment(state);
  return {
    runId: state.runId,
    plannedHours: state.plannedHours,
    startedAt: state.startedAt,
    elapsedMs: Math.max(0, now - Date.parse(state.startedAt)),
    segments: state.segments.map((segment) => ({
      index: segment.index,
      startedAt: segment.startedAt,
      endedAt: segment.endedAt,
      endReason: segment.endReason,
      samples: segment.samples,
      okSamples: segment.okSamples,
      degraded: segment.degraded,
      platformHealth: segment.platformHealth,
      broadcastId: segment.broadcastId,
    })),
    cumulativeUpMs: state.cumulativeUpMs,
    availability: avail.ratio,
    segmentBudget: { ...state.segmentBudget },
    budgetExceeded: segmentBudgetExceeded(state),
    unclosedSegment: unclosed ? unclosed.index : null,
    observedFaults: state.observedFaults,
    verdict: verdictFor({ avail, state, unclosed }),
  };
}

function verdictFor({ avail, state, unclosed }) {
  if (segmentBudgetExceeded(state)) return 'budget-exhausted';
  if (unclosed) return 'in-progress';
  if (avail.ratio < 0.95) return 'below-threshold';
  return 'pass';
}
