import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clientVersionFromArgs, createLogTailer, resolveClientLogPath } from '../src/client-log.js';

test('extracts the Minecraft version from orzmc client args', () => {
  assert.equal(clientVersionFromArgs(['client', '-v', '26.3', '-u', 'cam']), '26.3');
  assert.equal(clientVersionFromArgs(['client', '--version', '26.3']), '26.3');
  assert.equal(clientVersionFromArgs(['client', '--version=26.3']), '26.3');
  assert.equal(clientVersionFromArgs(['client']), null);
});

test('prefers ORZMC_CLIENT_LOG and otherwise derives orzmc layout', () => {
  assert.equal(resolveClientLogPath({ env: { ORZMC_CLIENT_LOG: 'C:/x/latest.log' }, home: 'C:/Users/u', platform: 'win32' }), 'C:/x/latest.log');
  const derived = resolveClientLogPath({ env: {}, clientArgs: ['client', '-v', '26.3'], home: 'C:/Users/u', platform: 'win32' });
  assert.ok(derived.endsWith(join('minecraft', 'versions', '26.3', 'client', 'logs', 'latest.log')));
});

test('tails only complete new lines and ignores partial writes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orzmc-log-'));
  const file = join(dir, 'latest.log');
  try {
    writeFileSync(file, 'old line\n', 'utf8');
    const tailer = createLogTailer(file);
    assert.deepEqual(tailer.readNewLines(), ['old line']);

    appendFileSync(file, 'partial', 'utf8');
    assert.deepEqual(tailer.readNewLines(), [], 'no newline yet');
    appendFileSync(file, ' line\nnext\n', 'utf8');
    assert.deepEqual(tailer.readNewLines(), ['partial line', 'next']);
    assert.deepEqual(tailer.readNewLines(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resets the offset when the log is rotated (new client start)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orzmc-log-'));
  const file = join(dir, 'latest.log');
  try {
    writeFileSync(file, 'first session line one\nfirst session line two\n', 'utf8');
    const tailer = createLogTailer(file);
    assert.equal(tailer.readNewLines().length, 2);
    // Minecraft rotates latest.log on a new start: the file becomes shorter than the offset.
    writeFileSync(file, 'new session\n', 'utf8');
    assert.deepEqual(tailer.readNewLines(), ['new session']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
