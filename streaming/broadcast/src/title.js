/**
 * Default broadcast title. The timestamp must be the operator's local time: viewers in Studio and
 * the channel's own broadcast list read it as wall-clock time, and a UTC label looked hours off on
 * a UTC+8 host.
 */
export function formatLocalTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function buildLiveTitle({ capture, liveTitle, now = new Date() } = {}) {
  if (liveTitle) return liveTitle;
  const kind = capture?.kind === 'window' ? `window:${capture.title}` : capture?.kind ?? 'capture';
  return `OrzMC ${kind} ${formatLocalTimestamp(now)}`;
}
