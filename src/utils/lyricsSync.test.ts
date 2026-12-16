import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAmbientPaletteFromRgb,
  buildDeterministicPalette,
  computeCenteredScrollTop,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  findActiveLineIndex,
  safeParseJson,
} from './lyricsSync';
import type { LyricLine } from '../types/music';

const syncedSample: LyricLine[] = [
  { id: '1', time: 5.0, text: 'Line one' },
  { id: '2', time: 12.5, text: 'Line two' },
  { id: '3', time: 20.0, text: 'Line three' },
];

test('findActiveLineIndex resolves before-start, exact, mid-line, and trailing times', () => {
  assert.equal(findActiveLineIndex(syncedSample, 1.0), -1);
  assert.equal(findActiveLineIndex(syncedSample, 5.0), 0);
  assert.equal(findActiveLineIndex(syncedSample, 15.2), 1);
  assert.equal(findActiveLineIndex(syncedSample, 99.0), 2);
});

test('findActiveLineIndex returns -1 for unsynced lyrics', () => {
  const unsynced: LyricLine[] = [
    { id: 'a', time: null, text: 'No time' },
    { id: 'b', time: null, text: 'Still no time' },
  ];
  assert.equal(findActiveLineIndex(unsynced, 10), -1);
});

test('computeCenteredScrollTop centers active line vertically and clamps to 0', () => {
  assert.equal(computeCenteredScrollTop(500, 60, 400), 330);
  assert.equal(computeCenteredScrollTop(40, 60, 400), 0);
});

test('EQ_PRESETS provides exactly 10 presets with 10 frequency bands each', () => {
  assert.equal(EQ_FREQUENCIES.length, 10);
  assert.equal(EQ_PRESETS.length, 10);
  for (const preset of EQ_PRESETS) {
    assert.equal(preset.gains.length, 10);
  }
});

test('safeParseJson parses raw JSON, fenced markdown JSON, and returns fallback on malformed input', () => {
  assert.deepEqual(safeParseJson('{"ok":true}', { ok: false }), { ok: true });
  assert.deepEqual(
    safeParseJson('Here is result:\n```json\n{"count":3}\n```', { count: 0 }),
    { count: 3 },
  );
  assert.deepEqual(safeParseJson('not valid json', { safe: true }), { safe: true });
});

test('palette builders return valid rgb color strings', () => {
  const rgb = buildAmbientPaletteFromRgb(180, 90, 60);
  assert.match(rgb.primary, /^rgb\(\d+, \d+, \d+\)$/);
  const det = buildDeterministicPalette('Audio Visual');
  assert.match(det.accent, /^rgb\(\d+, \d+, \d+\)$/);
});
