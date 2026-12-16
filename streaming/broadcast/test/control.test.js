import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureFromControl, readControlFile, sourceKey } from '../src/control.js';

test('builds the capture spec from the host control file', () => {
  assert.deepEqual(captureFromControl({ mode: 'game', title: 'Minecraft 26.3 - Multiplayer' }, { fps: 30 }), {
    kind: 'window', title: 'Minecraft 26.3 - Multiplayer', fps: 30, generation: 0,
  });
  assert.deepEqual(captureFromControl({ mode: 'standby', image: 'C:/x/standby.png' }, { fps: 30 }), {
    kind: 'image', path: 'C:/x/standby.png', fps: 30, generation: 0,
  });
  assert.equal(captureFromControl({ mode: 'game', title: '' }), null);
  assert.equal(captureFromControl(null), null);
});

test('source keys distinguish game titles from the standby image', () => {
  assert.notEqual(sourceKey({ kind: 'window', title: 'a' }), sourceKey({ kind: 'window', title: 'b' }));
  assert.notEqual(sourceKey({ kind: 'window', title: 'a' }), sourceKey({ kind: 'image', path: 'standby.png' }));
  assert.equal(sourceKey({ kind: 'window', title: 'a' }), sourceKey({ kind: 'window', title: 'a' }));
});

test('reads a control file and tolerates missing/invalid files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orzmc-control-'));
  try {
    const file = join(dir, 'control.json');
    writeFileSync(file, JSON.stringify({ mode: 'standby', image: 'x.png' }));
    assert.deepEqual(readControlFile(file), { mode: 'standby', image: 'x.png' });
    writeFileSync(file, '{bad json');
    assert.equal(readControlFile(file), null);
    assert.equal(readControlFile(join(dir, 'missing.json')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the control generation forces a source switch for the same window title', async () => {
  const a = captureFromControl({ mode: 'game', title: 'Minecraft 26.3 - Multiplayer', generation: 1 }, { fps: 30 });
  const b = captureFromControl({ mode: 'game', title: 'Minecraft 26.3 - Multiplayer', generation: 2 }, { fps: 30 });
  assert.notEqual(sourceKey(a), sourceKey(b));
});
