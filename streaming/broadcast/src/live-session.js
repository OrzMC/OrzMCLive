import { redactSecrets, redactUrl } from '../../shared/url.js';

/**
 * Orchestrates one unattended broadcast:
 *
 *   create stream -> create broadcast (auto start/stop) -> bind -> push -> complete -> health
 *
 * The push is injected (`push(ingestUrl)`) so the caller decides whether it is a single ffmpeg
 * session or the supervisor loop. Cleanup runs on both success and failure so a failed run never
 * leaves an unbound or half-open broadcast behind.
 */
export async function runLiveSession({
  api,
  push,
  title,
  privacyStatus = 'unlisted',
  resolution = '1080p',
  frameRate = '30fps',
  deleteAfter = false,
  ingestProto = 'rtmps',
  healthIntervalMs = 60_000,
  onEvent = () => {},
  now = () => Date.now(),
}) {
  const session = { title, startedAt: new Date(now()).toISOString(), broadcastId: null, streamId: null, health: null };
  let stream = null;
  let broadcast = null;

  const emit = (event, extra = {}) => onEvent({ event, ...session, ...extra });

  try {
    stream = await api.createStream({ title, resolution, frameRate });
    session.streamId = stream.id;
    emit('stream-created', { ingest: redactUrl(stream.ingestUrl), resolution, frameRate });

    broadcast = await api.createBroadcast({ title, privacyStatus });
    session.broadcastId = broadcast.id;
    emit('broadcast-created', { privacyStatus });

    await api.bind(broadcast.id, stream.id);
    emit('bound');

    // The ingest URL embeds the stream key; never log it directly.
    const ingestUrl = ingestProto === 'rtmp' ? (stream.rtmpIngestUrl ?? stream.ingestUrl) : stream.ingestUrl;

    // Platform health is only meaningful while data is flowing: after the push stops YouTube
    // reports noData/inactive within seconds, so the final read alone is racy. Poll during the
    // push (default 60s to stay well inside the 10k/day API quota) and keep the final read too.
    let poller = null;
    if (Number(healthIntervalMs) > 0) {
      poller = setInterval(async () => {
        try {
          const health = await api.streamHealth(stream.id);
          emit('health', { phase: 'during', health: health.status });
        } catch { /* polling is best-effort; the final read still reports */ }
      }, Number(healthIntervalMs));
      poller.unref?.();
    }
    let pushOutcome;
    try {
      pushOutcome = await push(ingestUrl);
    } finally {
      if (poller) clearInterval(poller);
    }
    emit('push-finished', { reason: pushOutcome?.reason ?? null, code: pushOutcome?.code ?? null });

    try {
      await api.transition(broadcast.id, 'complete');
      emit('broadcast-completed');
    } catch (error) {
      // enableAutoStop usually already completed it; a manual transition then fails harmlessly.
      emit('broadcast-complete-skipped', { message: redactSecrets(String(error?.message ?? error), stream.ingestUrl) });
    }

    try {
      session.health = await api.streamHealth(stream.id);
      emit('health', { phase: 'final', health: session.health.status });
    } catch (error) {
      session.health = { status: 'noData', configurationIssues: [], error: String(error?.message ?? error) };
      emit('health-unavailable', { phase: 'final', message: session.health.error });
    }

    if (deleteAfter) {
      await cleanup(api, session, emit);
    }

    return { ok: !pushOutcome || pushOutcome.reason !== 'exit', ...session, pushOutcome };
  } catch (error) {
    emit('failed', { message: redactSecrets(String(error?.message ?? error), stream?.ingestUrl) });
    // A stream created before a failed broadcast insert is unusable and would leak toward the
    // 100-stream channel limit, so remove it even when deleteAfter is off.
    if (!broadcast?.id && stream?.id) {
      try {
        await api.deleteStream(stream.id);
        emit('stream-deleted-orphan', { streamId: stream.id });
      } catch { /* best effort */ }
    }
    // Best-effort cleanup: complete the broadcast, then remove resources if asked.
    if (broadcast?.id) {
      try { await api.transition(broadcast.id, 'complete'); } catch { /* ignore */ }
    }
    if (deleteAfter) await cleanup(api, session, emit);
    throw error;
  }
}

async function cleanup(api, session, emit) {
  if (session.broadcastId) {
    try {
      await api.deleteBroadcast(session.broadcastId);
      emit('broadcast-deleted');
    } catch (error) {
      emit('broadcast-delete-failed', { message: String(error?.message ?? error) });
    }
  }
  if (session.streamId) {
    try {
      await api.deleteStream(session.streamId);
      emit('stream-deleted');
    } catch (error) {
      emit('stream-delete-failed', { message: String(error?.message ?? error) });
    }
  }
}
