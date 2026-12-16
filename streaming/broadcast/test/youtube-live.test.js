import test from 'node:test';
import assert from 'node:assert/strict';
import { createYouTubeLiveApi, YouTubeApiError } from '../src/youtube-live.js';
import { runLiveSession } from '../src/live-session.js';
import { looksUnredacted, redactSecrets } from '../../shared/url.js';

const KEY = 'api-test-secret-key';
const INGEST = `rtmps://a.rtmps.youtube.com/live2/${KEY}`;

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname + (parsed.search || '');
    calls.push({ url: String(url), method: options.method ?? 'GET', body: options.body, headers: options.headers ?? {} });
    const key = `${options.method ?? 'GET'} ${parsed.pathname}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected request: ${key}`);
    const result = typeof handler === 'function' ? handler({ query: parsed.searchParams, options }) : handler;
    return {
      ok: (result.status ?? 200) < 400,
      status: result.status ?? 200,
      json: async () => result.body ?? {},
    };
  };
  return { fetchImpl, calls };
}

const credentials = { clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh' };

function tokenRoute() {
  return { body: { access_token: 'access', expires_in: 3600 } };
}

test('refreshes an access token once and reuses it', async () => {
  const { fetchImpl, calls } = fakeFetch({
    'POST /token': tokenRoute(),
    'GET /youtube/v3/liveStreams': { body: { items: [{ id: 's1', status: { healthStatus: { status: 'good', configurationIssues: [] } } }] } },
  });
  const api = createYouTubeLiveApi({ ...credentials, fetchImpl });
  await api.streamHealth('s1');
  await api.streamHealth('s1');
  assert.equal(calls.filter((call) => call.url.includes('/token')).length, 1);
  assert.ok(calls[1].headers.authorization === 'Bearer access');
});

test('reports a token failure with the provider reason', async () => {
  const { fetchImpl } = fakeFetch({
    'POST /token': { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } },
  });
  const api = createYouTubeLiveApi({ ...credentials, fetchImpl });
  await assert.rejects(() => api.streamHealth('s1'), (error) => {
    assert.ok(error instanceof YouTubeApiError);
    assert.match(error.message, /invalid_grant/);
    assert.equal(error.reason, 'invalid_grant');
    return true;
  });
});

test('creates a stream, broadcast, bind and health in the documented shape', async () => {
  const { fetchImpl, calls } = fakeFetch({
    'POST /token': tokenRoute(),
    'POST /youtube/v3/liveStreams': {
      body: {
        id: 's1',
        snippet: { title: 'MC' },
        cdn: { ingestionInfo: { ingestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: KEY } },
      },
    },
    'POST /youtube/v3/liveBroadcasts': { body: { id: 'b1', snippet: { title: 'MC' } } },
    'POST /youtube/v3/liveBroadcasts/bind': { body: { id: 'b1' } },
    'POST /youtube/v3/liveBroadcasts/transition': { body: { id: 'b1', status: { lifeCycleStatus: 'complete' } } },
    'GET /youtube/v3/liveStreams': {
      body: { items: [{ id: 's1', status: { healthStatus: { status: 'ok', configurationIssues: [{ type: 'video', reason: 'bad_video', severity: 'error' }] } } }] },
    },
  });
  const api = createYouTubeLiveApi({ ...credentials, fetchImpl });

  const stream = await api.createStream({ title: 'MC', resolution: '720p', frameRate: '30fps' });
  assert.equal(stream.ingestUrl, INGEST);

  const broadcast = await api.createBroadcast({ title: 'MC', privacyStatus: 'unlisted' });
  await api.bind(broadcast.id, stream.id);
  const transition = await api.transition(broadcast.id, 'complete');
  const health = await api.streamHealth(stream.id);

  assert.equal(transition.status, 'complete');
  assert.equal(health.status, 'ok');
  assert.deepEqual(health.configurationIssues, [{ type: 'video', reason: 'bad_video', severity: 'error' }]);

  const streamInsert = calls.find((call) => call.url.includes('/liveStreams') && call.method === 'POST');
  const body = JSON.parse(streamInsert.body);
  assert.equal(body.cdn.ingestionType, 'rtmp');
  assert.equal(body.cdn.resolution, '720p');
  assert.equal(body.cdn.frameRate, '30fps');

  const broadcastInsert = calls.find((call) => call.url.includes('/liveBroadcasts') && call.method === 'POST');
  const broadcastBody = JSON.parse(broadcastInsert.body);
  assert.equal(broadcastBody.contentDetails.enableAutoStart, true);
  assert.equal(broadcastBody.contentDetails.enableAutoStop, true);
  assert.equal(broadcastBody.status.privacyStatus, 'unlisted');
});

test('runs the full session and records health without leaking the key', async () => {
  const events = [];
  const pushed = [];
  const api = {
    createStream: async () => ({ id: 's1', ingestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: KEY, ingestUrl: INGEST }),
    createBroadcast: async () => ({ id: 'b1' }),
    bind: async () => ({}),
    transition: async () => ({}),
    streamHealth: async () => ({ status: 'good', configurationIssues: [] }),
  };
  const result = await runLiveSession({
    api,
    title: 'MC',
    push: async (ingestUrl) => {
      pushed.push(ingestUrl);
      return { reason: 'ended', code: 0 };
    },
    onEvent: (event) => events.push(event),
  });

  assert.equal(pushed.length, 1);
  assert.equal(pushed[0], INGEST);
  assert.equal(result.ok, true);
  assert.equal(result.health.status, 'good');
  assert.ok(events.some((event) => event.event === 'bound'));
  assert.ok(events.some((event) => event.event === 'push-finished'));

  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes(KEY), 'session events must not contain the stream key');
  assert.equal(looksUnredacted(serialized), false);
});

test('completes and cleans up when the push fails', async () => {
  const events = [];
  const transitions = [];
  const deleted = [];
  const api = {
    createStream: async () => ({ id: 's1', ingestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: KEY, ingestUrl: INGEST }),
    createBroadcast: async () => ({ id: 'b1' }),
    bind: async () => ({}),
    transition: async (id, status) => { transitions.push(status); return {}; },
    streamHealth: async () => ({ status: 'noData', configurationIssues: [] }),
    deleteBroadcast: async (id) => { deleted.push(`b:${id}`); },
    deleteStream: async (id) => { deleted.push(`s:${id}`); },
  };
  await assert.rejects(
    () => runLiveSession({ api, title: 'MC', deleteAfter: true, push: async () => { throw new Error('ffmpeg exploded'); }, onEvent: (event) => events.push(event) }),
    /ffmpeg exploded/,
  );
  assert.deepEqual(transitions, ['complete']);
  assert.deepEqual(deleted, ['b:b1', 's:s1']);
  const failedEvent = events.find((event) => event.event === 'failed');
  assert.ok(failedEvent);
  assert.ok(!JSON.stringify(events).includes(KEY));
});

test('redacts the key if a platform error echoes it', () => {
  const message = `bind failed for ${INGEST}`;
  assert.ok(!redactSecrets(message, INGEST).includes(KEY));
});
