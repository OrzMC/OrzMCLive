export const DEFAULT_THRESHOLDS = Object.freeze({
  minActiveFps: 25,
  maxAverageFrameRenderTimeMs: 33,
  maxOutputSkippedRatio: 0.01,
  minAvailableDiskMb: 2048,
  maxCpuPercent: 90,
});

const BYTES_PER_MB = 1024 * 1024;

function mb(bytes) {
  return typeof bytes === 'number' ? Math.round((bytes / BYTES_PER_MB) * 100) / 100 : null;
}

/**
 * Turns the three obs-websocket responses into one layered sample. The layer names match
 * ADR-0005 (process / encoding / transport) so evidence can be compared across platforms.
 */
export function normalize({ at = new Date().toISOString(), version, stats, stream }) {
  return {
    at,
    process: {
      obsVersion: version?.obsVersion ?? null,
      obsWebSocketVersion: version?.obsWebSocketVersion ?? null,
      rpcVersion: version?.rpcVersion ?? null,
      platform: version?.platform ?? null,
    },
    encoding: {
      activeFps: num(stats?.activeFps),
      averageFrameRenderTimeMs: num(stats?.averageFrameRenderTime),
      renderSkippedFrames: num(stats?.renderSkippedFrames),
      renderTotalFrames: num(stats?.renderTotalFrames),
      outputSkippedFrames: num(stats?.outputSkippedFrames),
      outputTotalFrames: num(stats?.outputTotalFrames),
      cpuUsage: num(stats?.cpuUsage),
      memoryUsageMb: mb(stats?.memoryUsage),
      availableDiskMb: mb(stats?.availableDiskSpace),
    },
    transport: {
      outputActive: stream?.outputActive === true,
      outputReconnecting: stream?.outputReconnecting === true,
      outputDurationMs: num(stream?.outputDuration),
      outputBytes: num(stream?.outputBytes),
      outputTimecode: stream?.outputTimecode ?? null,
    },
  };
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Pure judgement on one sample plus the previous sample. `outputActive=true` only proves the local
 * push connection; a stalled byte counter is reported separately so it cannot be mistaken for health.
 */
export function evaluate(sample, previous = null, thresholds = DEFAULT_THRESHOLDS) {
  const reasons = [];
  const transport = sample?.transport ?? {};
  const encoding = sample?.encoding ?? {};

  if (transport.outputActive !== true) {
    reasons.push('not-streaming');
  } else {
    if (encoding.activeFps !== null && encoding.activeFps !== undefined && encoding.activeFps < thresholds.minActiveFps) {
      reasons.push('low-fps');
    }
    if (encoding.averageFrameRenderTimeMs !== null
        && encoding.averageFrameRenderTimeMs !== undefined
        && encoding.averageFrameRenderTimeMs > thresholds.maxAverageFrameRenderTimeMs) {
      reasons.push('render-lag');
    }
    const previousTransport = previous?.transport;
    const previousEncoding = previous?.encoding;
    if (previousTransport?.outputBytes !== null
        && previousTransport?.outputBytes !== undefined
        && transport.outputBytes !== null
        && transport.outputBytes !== undefined
        && transport.outputBytes <= previousTransport.outputBytes) {
      reasons.push('bytes-stalled');
    }
    if (previousEncoding?.outputSkippedFrames !== null
        && previousEncoding?.outputSkippedFrames !== undefined
        && encoding.outputSkippedFrames !== null
        && encoding.outputSkippedFrames !== undefined) {
      const skipped = encoding.outputSkippedFrames - previousEncoding.outputSkippedFrames;
      const total = (encoding.outputTotalFrames ?? 0) - (previousEncoding.outputTotalFrames ?? 0);
      if (total > 0 && skipped / total > thresholds.maxOutputSkippedRatio) {
        reasons.push('frame-drops');
      }
    }
  }
  if (transport.outputReconnecting === true) reasons.push('reconnecting');
  if (encoding.availableDiskMb !== null && encoding.availableDiskMb !== undefined
      && encoding.availableDiskMb < thresholds.minAvailableDiskMb) {
    reasons.push('disk-low');
  }
  if (encoding.cpuUsage !== null && encoding.cpuUsage !== undefined && encoding.cpuUsage > thresholds.maxCpuPercent) {
    reasons.push('cpu-high');
  }

  const status = reasons.length === 0 ? 'ok' : (reasons.includes('not-streaming') ? 'not-streaming' : 'degraded');
  return { status, reasons };
}
