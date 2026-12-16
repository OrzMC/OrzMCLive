import test from 'node:test';
import assert from 'node:assert/strict';
import { runLiveSession } from '../src/live-session.js';

const KEY = 'live-session-test-key';
const RTMPS = `rtmps://a.rtmps.youtube.com/live2/${KEY}`;
const RTMP = `rtmp://a.rtmp.youtube.com/live2/${KEY}`;

function mockApi({ failBroadcast = false } = {}) {
  const calls = { deletedStreams: [], deletedBroadcasts: [], transitions: [] };
  return {
    calls,
    async createStream() {
      return { id: 's1', ingestUrl: RTMPS, rtmpIngestUrl: RTMP };
    },
    async createBroadcast() {
      if (failBroadcast) throw new Error('POST /liveBroadcasts failed (403): rate limited');
      return { id: 'b1' };
    },
    async bind() {},
    async transition(_id, status) { calls.transitions.push(status); },
    async streamHealth() { return { status: 'good' }; },
    async deleteStream(id) { calls.deletedStreams.push(id); },
    async deleteBroadcast(id) { calls.deletedBroadcasts.push(id); },
  };
}

test('pushes to the plaintext RTMP ingest when ingestProto is rtmp', async () => {
  const api = mockApi();
  let pushed = null;
  const session = await runLiveSession({
    api,
    push: async (url) => { pushed = url; return { reason: 'exit', code: 0 }; },
    title: 't',
    ingestProto: 'rtmp',
    onEvent: () => {},
  });
  assert.equal(pushed, RTMP);
  assert.equal(session.health.status, 'good');
  assert.deepEqual(api.calls.transitions, ['complete']);
});

test('defaults to RTMPS', async () => {
  const api = mockApi();
  let pushed = null;
  await runLiveSession({
    api,
    push: async (url) => { pushed = url; return { reason: 'exit', code: 0 }; },
    title: 't',
    onEvent: () => {},
  });
  assert.equal(pushed, RTMPS);
});

test('deletes the orphan stream when the broadcast cannot be created', async () => {
  const api = mockApi({ failBroadcast: true });
  const events = [];
  await assert.rejects(
    runLiveSession({
      api,
      push: async () => ({ reason: 'exit', code: 0 }),
      title: 't',
      onEvent: (event) => events.push(event.event),
    }),
    /rate limited/,
  );
  assert.deepEqual(api.calls.deletedStreams, ['s1'], 'orphan stream must be removed');
  assert.deepEqual(api.calls.deletedBroadcasts, [], 'no broadcast was created');
  assert.ok(events.includes('stream-deleted-orphan'));
});

test('polls platform health while the push is running as well as after it stops', async () => {
  const api = mockApi();
  const events = [];
  await runLiveSession({
    api,
    push: async () => {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 30));
      return { reason: 'ended', code: 0 };
    },
    title: 't',
    healthIntervalMs: 5,
    onEvent: (event) => events.push(event),
  });
  const health = events.filter((event) => event.event === 'health');
  assert.ok(health.some((event) => event.phase === 'during' && event.health === 'good'));
  assert.ok(health.some((event) => event.phase === 'final'));
});
