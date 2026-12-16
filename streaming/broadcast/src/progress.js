export const DEFAULT_BROADCAST_THRESHOLDS = Object.freeze({
  // Rate checks only apply once the wall-clock gap between samples is long enough to be meaningful.
  minWallClockMsForRate: 1000,
  minOutputRateRatio: 0.5,
  maxDropFramesPerSample: 30,
  minFps: 20,
});

/**
 * Parses one block of `ffmpeg -progress pipe:1` output. Keys arrive as `k=v` lines and each block
 * ends with `progress=continue|end`.
 */
export function parseProgressBlock(block) {
  const fields = {};
  for (const line of String(block).split(/\r?\n/)) {
    const index = line.indexOf('=');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    fields[key] = value;
  }
  return {
    frame: int(fields.frame),
    fps: num(fields.fps),
    bitrate: parseBitrateKbps(fields.bitrate),
    totalSizeBytes: int(fields.total_size),
    outTimeMs: fields.out_time_us === undefined ? null : Math.round(Number(fields.out_time_us) / 1000),
    dropFrames: int(fields.drop_frames),
    speed: fields.speed ?? null,
    progress: fields.progress ?? null,
  };
}

/**
 * Judgement for the local push. As with OBS, "ffmpeg is running" is not health: a capture that
 * produced no new frames or a stalled output clock is reported separately.
 */
export function evaluateBroadcast(sample, previous = null, thresholds = DEFAULT_BROADCAST_THRESHOLDS, options = {}) {
  const reasons = [];
  if (!sample) {
    return { status: 'not-pushing', reasons: ['no-sample'] };
  }
  if (sample.outTimeMs === null || sample.outTimeMs === undefined) {
    reasons.push('not-pushing');
  } else if (previous?.outTimeMs !== null && previous?.outTimeMs !== undefined) {
    const advanced = sample.outTimeMs - previous.outTimeMs;
    if (advanced <= 0) {
      // ffmpeg can emit two -progress blocks at the same out_time (its cadence is shorter than the
      // 500ms sampling), which is a duplicate block, not a stall. Debounce exactly like frames.
      if (options.outputClockStaleStreak === undefined || options.outputClockStaleStreak >= 1) {
        reasons.push('output-clock-stalled');
      }
    } else if (sample.sampledAtMs !== null
        && sample.sampledAtMs !== undefined
        && previous?.sampledAtMs !== null
        && previous?.sampledAtMs !== undefined) {
      const wallDelta = sample.sampledAtMs - previous.sampledAtMs;
      if (wallDelta >= thresholds.minWallClockMsForRate
          && advanced < wallDelta * thresholds.minOutputRateRatio) {
        reasons.push('slow-output-clock');
      }
    }
  }
  if (sample.framesThisSample !== undefined && sample.framesThisSample <= 0) {
    // ffmpeg emits -progress at its own cadence, so two samples can read the same block. Only treat
    // it as a fault when the previous sample was stale too (staleStreak >= 1).
    // Callers that pass a streak get the debounce; callers that do not keep the strict verdict.
    if (options.framesStaleStreak === undefined || options.framesStaleStreak >= 1) reasons.push('no-frames-captured');
  }
  if (sample.dropFrames !== null && sample.dropFrames !== undefined
      && previous?.dropFrames !== null && previous?.dropFrames !== undefined) {
    if (sample.dropFrames - previous.dropFrames > thresholds.maxDropFramesPerSample) {
      reasons.push('dropping-frames');
    }
  }
  if (sample.fps !== null && sample.fps !== undefined && sample.fps > 0 && sample.fps < thresholds.minFps) {
    reasons.push('low-fps');
  }
  // No low-bitrate judgement: x264 picks the bitrate from scene complexity, so a dark or static
  // Minecraft scene legitimately encodes far below the target. Real stalls show up as a frozen
  // output clock or non-growing frames, which are checked above.
  const status = reasons.length === 0 ? 'ok' : (reasons.includes('not-pushing') ? 'not-pushing' : 'degraded');
  return { status, reasons };
}

function int(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBitrateKbps(value) {
  if (typeof value !== 'string') return null;
  const match = /^([\d.]+)\s*kbits\/s$/.exec(value.trim());
  return match ? Number(match[1]) : null;
}

/**
 * ffmpeg reports a stale/invalid gdigrab window title as "Error opening input file title=...".
 * Retrying the same title can never succeed; the host must re-detect the window title instead.
 */
export function isCaptureOpenFailure(stderr) {
  return /Error opening input file/i.test(String(stderr ?? ''));
}
