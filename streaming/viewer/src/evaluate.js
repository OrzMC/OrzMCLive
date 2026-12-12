export const DEFAULT_VIEWER_THRESHOLDS = Object.freeze({
  windowSeconds: 5,
  minFramesPerWindow: 25,
});

/**
 * Viewer-side judgement: can an independent client actually read frames?
 * `reachable=false` means ffprobe/ffmpeg could not open the stream at all.
 */
export function evaluateViewer(result, thresholds = DEFAULT_VIEWER_THRESHOLDS) {
  const reasons = [];
  if (result?.reachable !== true) {
    reasons.push('unreachable');
  } else if (!result.videoStreams) {
    reasons.push('no-video');
  } else if ((result.framesRead ?? 0) < thresholds.minFramesPerWindow) {
    reasons.push('stalled');
  }
  return { status: reasons.length === 0 ? 'ok' : (reasons[0] === 'unreachable' ? 'unreachable' : 'degraded'), reasons };
}
