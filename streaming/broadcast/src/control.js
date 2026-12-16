/**
 * Stream source control file (host → broadcast process).
 *
 * The host keeps one broadcast process alive for the whole run and writes this small JSON file to
 * tell it which source to push: the game window (`game` + title) or a standby image while the
 * Minecraft client reconnects. The broadcast process switches ffmpeg inputs without restarting the
 * RTMP/live session, so the YouTube broadcast/watch link stays continuous.
 */
import { readFileSync } from 'node:fs';

export function readControlFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export function captureFromControl(control, { fps = 30 } = {}) {
  if (!control || typeof control !== 'object') return null;
  const generation = Number.isFinite(control.generation) ? control.generation : 0;
  if (control.mode === 'game' && typeof control.title === 'string' && control.title.trim() !== '') {
    return { kind: 'window', title: control.title, fps, generation };
  }
  if (control.mode === 'standby' && typeof control.image === 'string' && control.image.trim() !== '') {
    return { kind: 'image', path: control.image, fps, generation };
  }
  return null;
}

export function sourceKey(capture) {
  if (!capture) return 'none';
  // generation lets the host force an ffmpeg input restart (e.g. after a window resize) without
  // changing the broadcast/live session.
  return `${capture.kind}:${capture.title ?? capture.path ?? ''}:${capture.generation ?? 0}`;
}
