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

/** Returns true when the text still contains something that looks like a stream key. */
export function looksUnredacted(text) {
  if (typeof text !== 'string') return false;
  const matches = text.match(/live2\/[^\s"']+/g) ?? [];
  return matches.some((match) => !match.startsWith('live2/<redacted>'));
}

/**
 * Removes stream keys from free text (ffmpeg stderr, platform error messages).
 * The explicit ingest URL is used first, then a generic pattern catches any other key.
 */
export function redactSecrets(text, ingestUrl) {
  let out = String(text ?? '');
  if (typeof ingestUrl === 'string' && ingestUrl.length > 0) {
    const key = ingestUrl.split('/').filter(Boolean).pop();
    if (key && key.length >= 4) out = out.split(key).join('<redacted>');
  }
  return out.replace(/live2\/[A-Za-z0-9._~-]{4,}/g, 'live2/<redacted>');
}
