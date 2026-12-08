/**
 * Stream URLs commonly embed credentials in the path or query, so neither must reach logs,
 * JSONL samples or CI artifacts. Only scheme and host are kept, which is enough to identify
 * the target without leaking it.
 */
export function redactUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return '<empty>';
  try {
    const url = new URL(raw);
    const host = url.host || '<no-host>';
    return `${url.protocol}//${host}/<redacted>`;
  } catch {
    return '<unparseable>';
  }
}
