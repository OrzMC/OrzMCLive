const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://www.googleapis.com/youtube/v3';

export class YouTubeApiError extends Error {
  constructor(message, { status, reason } = {}) {
    super(message);
    this.name = 'YouTubeApiError';
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Minimal YouTube Live API client (Data API v3). Zero dependencies: uses the runtime's fetch,
 * which is injectable so the whole workflow can be tested offline.
 *
 * The stream key is returned by the API in `cdn.ingestionInfo.streamName`. It is kept in memory
 * only: callers build the ingest URL, and every log line must go through redactSecrets().
 */
export function createYouTubeLiveApi({
  clientId,
  clientSecret,
  refreshToken,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  if (!clientId || !clientSecret || !refreshToken) {
    throw new YouTubeApiError('Missing OAuth credentials: YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN are required');
  }
  if (typeof fetchImpl !== 'function') {
    throw new YouTubeApiError('No fetch implementation available (Node 18+ is required)');
  }

  let cached = { token: null, expiresAt: 0 };

  async function accessToken() {
    if (cached.token && cached.expiresAt > now() + 30_000) return cached.token;
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const response = await fetchImpl(OAUTH_TOKEN_URL, {
      signal: AbortSignal.timeout(20_000),
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token) {
      throw new YouTubeApiError(
        `OAuth refresh failed (${response.status}): ${payload.error ?? 'unknown error'}${payload.error_description ? ' - ' + payload.error_description : ''}`,
        { status: response.status, reason: payload.error },
      );
    }
    cached = { token: payload.access_token, expiresAt: now() + (payload.expires_in ?? 3600) * 1000 };
    return cached.token;
  }

  async function call(method, path, { query, body } = {}) {
    const url = new URL(API_BASE + path);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));
    const token = await accessToken();
    const response = await fetchImpl(url, {
      method,
      signal: AbortSignal.timeout(20_000),
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = payload.error ?? {};
      const message = error.message ?? `HTTP ${response.status}`;
      const reason = error.errors?.[0]?.reason ?? error.status;
      throw new YouTubeApiError(`${method} ${path} failed (${response.status}): ${message}`, { status: response.status, reason });
    }
    return payload;
  }

  return {
    /** Creates a reusable stream; returns the ids plus the ingest URL (contains the secret key). */
    async createStream({ title, resolution = '1080p', frameRate = '30fps' }) {
      const payload = await call('POST', '/liveStreams', {
        query: { part: 'snippet,cdn,status' },
        body: {
          snippet: { title },
          cdn: { ingestionType: 'rtmp', resolution, frameRate },
        },
      });
      const cdn = payload.cdn ?? {};
      const info = cdn.ingestionInfo ?? {};
      if (!info.ingestionAddress || !info.streamName) {
        throw new YouTubeApiError('liveStreams.insert did not return an ingestion address/key');
      }
      const address = String(info.ingestionAddress);
      // YouTube accepts the same stream key on the TLS endpoint; prefer it so the key is not
      // sent in clear text. Only rewrite the documented rtmp host.
      const secureAddress = address.replace(/^rtmp:\/\/a\.rtmp\.youtube\.com\/live2$/, 'rtmps://a.rtmps.youtube.com/live2');
      const rtmpUrl = `rtmp://a.rtmp.youtube.com/live2/${info.streamName}`;
      return {
        id: payload.id,
        title: payload.snippet?.title ?? title,
        ingestionAddress: secureAddress,
        streamName: info.streamName,
        ingestUrl: `${secureAddress}/${info.streamName}`,
        // Plaintext RTMP on 1935 is the fallback for hosts where a proxy/TUN cannot carry RTMPS.
        rtmpIngestUrl: rtmpUrl,
        tls: secureAddress !== address,
      };
    },

    /** Creates a broadcast that starts and stops automatically when the stream arrives/stops. */
    async createBroadcast({ title, privacyStatus = 'unlisted', scheduledStartTime }) {
      const payload = await call('POST', '/liveBroadcasts', {
        query: { part: 'snippet,status,contentDetails' },
        body: {
          snippet: { title, scheduledStartTime: scheduledStartTime ?? new Date().toISOString() },
          status: { privacyStatus, selfDeclaredMadeForKids: false },
          contentDetails: { enableAutoStart: true, enableAutoStop: true, recordFromStart: true },
        },
      });
      return { id: payload.id, title: payload.snippet?.title ?? title };
    },

    async bind(broadcastId, streamId) {
      await call('POST', '/liveBroadcasts/bind', {
        query: { id: broadcastId, part: 'id,contentDetails', streamId },
      });
      return { broadcastId, streamId };
    },

    /** broadcastStatus: 'testing' | 'live' | 'complete' */
    async transition(broadcastId, broadcastStatus) {
      const payload = await call('POST', '/liveBroadcasts/transition', {
        query: { broadcastStatus, id: broadcastId, part: 'id,status' },
      });
      return { id: payload.id, status: payload.status?.lifeCycleStatus ?? broadcastStatus };
    },

    /** Platform-side health: good | ok | bad | noData, plus configuration issues. */
    async streamHealth(streamId) {
      const payload = await call('GET', '/liveStreams', { query: { part: 'id,status', id: streamId } });
      const status = payload.items?.[0]?.status ?? {};
      const health = status.healthStatus ?? {};
      return {
        status: health.status ?? 'noData',
        configurationIssues: (health.configurationIssues ?? []).map((issue) => ({
          type: issue.type,
          reason: issue.reason,
          severity: issue.severity,
        })),
        streamStatus: status.streamStatus ?? null,
      };
    },

    async listBroadcasts({ broadcastStatus = 'all' } = {}) {
      const payload = await call('GET', '/liveBroadcasts', {
        query: { part: 'id,snippet,status', broadcastStatus, maxResults: 25 },
      });
      return (payload.items ?? []).map((item) => ({
        id: item.id,
        title: item.snippet?.title ?? null,
        lifeCycleStatus: item.status?.lifeCycleStatus ?? null,
        privacyStatus: item.status?.privacyStatus ?? null,
        scheduledStartTime: item.snippet?.scheduledStartTime ?? null,
      }));
    },

    async listStreams() {
      // liveStreams.list is what makes orphan cleanup possible: a stream is created before the
      // broadcast, so a failed broadcast insert leaves a stream nothing will ever bind.
      const all = [];
      let pageToken = null;
      do {
        const payload = await call('GET', '/liveStreams', {
          query: {
            part: 'id,snippet,cdn,status',
            mine: 'true',
            maxResults: '50',
            ...(pageToken ? { pageToken } : {}),
          },
        });
        all.push(...(payload.items ?? []));
        pageToken = payload.nextPageToken ?? null;
      } while (pageToken);
      return all.map((item) => ({
        id: item.id,
        title: item.snippet?.title ?? null,
        streamName: item.cdn?.ingestionInfo?.streamName ?? null,
        status: item.status?.streamStatus ?? null,
      }));
    },

    async deleteStream(streamId) {
      await call('DELETE', '/liveStreams', { query: { id: streamId } });
    },

    async deleteBroadcast(broadcastId) {
      await call('DELETE', '/liveBroadcasts', { query: { id: broadcastId } });
    },
  };
}
