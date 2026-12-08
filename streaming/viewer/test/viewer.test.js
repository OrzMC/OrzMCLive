import test from 'node:test';
import assert from 'node:assert/strict';
import { redactUrl } from '../src/redact.js';
import { parseFramesRead, probeStream } from '../src/ffprobe.js';
import { DEFAULT_VIEWER_THRESHOLDS, evaluateViewer } from '../src/evaluate.js';

test('redacts credentials in path and query', () => {
  assert.equal(redactUrl('https://live.example.com/live/secret-token?key=super-secret'), 'https://live.example.com/<redacted>');
  assert.equal(redactUrl('rtmp://127.0.0.1:1935/live/probe'), 'rtmp://127.0.0.1:1935/<redacted>');
  assert.equal(redactUrl(''), '<empty>');
  assert.equal(redactUrl('/tmp/local-file.mp4'), '<unparseable>');
});

test('parses the last frame counter from ffmpeg progress output', () => {
  assert.equal(parseFramesRead('frame=0\nframe=42\nframe=150\nprogress=end\n'), 150);
  assert.equal(parseFramesRead(''), 0);
});

test('judges unreachable, no-video, stalled and ok', () => {
  assert.equal(evaluateViewer({ reachable: false }).status, 'unreachable');
  assert.equal(evaluateViewer({ reachable: true, videoStreams: 0 }).status, 'degraded');
  assert.ok(evaluateViewer({ reachable: true, videoStreams: 1, framesRead: 3 }).reasons.includes('stalled'));
  assert.deepEqual(evaluateViewer({ reachable: true, videoStreams: 1, framesRead: 150 }), { status: 'ok', reasons: [] });
});

test('thresholds are overridable per window', () => {
  const result = { reachable: true, videoStreams: 1, framesRead: 10 };
  assert.equal(evaluateViewer(result).status, 'degraded');
  assert.equal(evaluateViewer(result, { ...DEFAULT_VIEWER_THRESHOLDS, minFramesPerWindow: 5 }).status, 'ok');
});

const okMeta = JSON.stringify({ streams: [{ codec_name: 'h264', width: 1280, height: 720, avg_frame_rate: '30/1' }] });

test('probeStream reads metadata then counts decoded frames', async () => {
  const calls = [];
  const exec = async (command, args) => {
    calls.push({ command, args });
    if (command === 'ffprobe') return { ok: true, stdout: okMeta, stderr: '', code: null };
    return { ok: true, stdout: 'frame=150\nprogress=end\n', stderr: '', code: null };
  };
  const result = await probeStream({ url: 'https://example.invalid/live/x', exec });
  assert.equal(result.reachable, true);
  assert.equal(result.codec, 'h264');
  assert.equal(result.framesRead, 150);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args.slice(-1), ['https://example.invalid/live/x']);
  assert.ok(calls[0].args.includes('-rw_timeout'));
});

test('probeStream reports a tool-missing state when ffprobe is absent', async () => {
  const exec = async () => ({ ok: false, stdout: '', stderr: 'spawn ffprobe ENOENT', code: 'ENOENT' });
  const result = await probeStream({ url: 'https://example.invalid/live/x', exec });
  assert.equal(result.reachable, false);
  assert.equal(result.toolMissing, true);
  assert.equal(result.error, 'tool-missing');
});

test('probeStream reports no video stream without decoding', async () => {
  const exec = async (command) => (command === 'ffprobe'
    ? { ok: true, stdout: JSON.stringify({ streams: [] }), stderr: '', code: null }
    : { ok: true, stdout: '', stderr: '', code: null });
  const result = await probeStream({ url: 'file:///tmp/none.mp4', exec });
  assert.equal(result.videoStreams, 0);
  assert.equal(evaluateViewer(result).status, 'degraded');
});

test('probeStream degrades when ffmpeg cannot read frames', async () => {
  const exec = async (command) => (command === 'ffprobe'
    ? { ok: true, stdout: okMeta, stderr: '', code: null }
    : { ok: false, stdout: '', stderr: 'Input/output error', code: 1 });
  const result = await probeStream({ url: 'file:///tmp/none.mp4', exec });
  assert.equal(result.framesRead, 0);
  assert.ok(evaluateViewer(result).reasons.includes('stalled'));
});
