import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { checkTcpReachable, hintForBlockedIngest } from '../src/preflight.js';

function fakeSocket() {
  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.destroy = () => { socket.destroyed = true; };
  socket.setTimeout = () => {};
  return socket;
}

test('reports reachable when the socket connects', async () => {
  const socket = fakeSocket();
  const promise = checkTcpReachable({ host: 'example.com', connect: () => socket });
  socket.emit('connect');
  const result = await promise;
  assert.equal(result.ok, true);
  assert.equal(result.host, 'example.com');
  assert.equal(socket.destroyed, true);
});

test('reports the error code when the connection fails', async () => {
  const socket = fakeSocket();
  const promise = checkTcpReachable({ host: 'example.com', connect: () => socket });
  socket.emit('error', Object.assign(new Error('nope'), { code: 'ECONNREFUSED' }));
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.error, 'ECONNREFUSED');
});

test('reports a timeout', async () => {
  const socket = fakeSocket();
  const promise = checkTcpReachable({ host: 'example.com', connect: () => socket });
  socket.emit('timeout');
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.error, 'timeout');
});

test('the hint mentions the proxy limitation and alternatives', () => {
  const hint = hintForBlockedIngest('a.rtmps.youtube.com');
  assert.ok(hint.includes('TUN'));
  assert.ok(hint.includes('127.0.0.1'));
});
