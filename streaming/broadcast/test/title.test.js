import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLiveTitle, formatLocalTimestamp } from '../src/title.js';

test('uses the host local time in the default broadcast title', () => {
  // Constructing via local components keeps the assertion timezone-independent.
  const date = new Date(2026, 11, 15, 19, 41);
  assert.equal(formatLocalTimestamp(date), '2026-12-15 19:41');
  assert.equal(
    buildLiveTitle({ capture: { kind: 'window', title: 'Minecraft 26.3' }, now: date }),
    'OrzMC window:Minecraft 26.3 2026-12-15 19:41',
  );
});

test('pads single-digit months, days, hours and minutes', () => {
  assert.equal(formatLocalTimestamp(new Date(2026, 0, 5, 9, 7)), '2026-01-05 09:07');
});

test('an explicit --live-title wins unchanged', () => {
  assert.equal(buildLiveTitle({ capture: { kind: 'lavfi' }, liveTitle: '自定义标题' }), '自定义标题');
});
