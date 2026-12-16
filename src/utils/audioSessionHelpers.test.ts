import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPositionStatePayload,
  chooseNextTrackFromQueue,
  isEqFlat,
  resolveArtworkUrl,
} from './audioSessionHelpers.ts';

test('isEqFlat detects flat zero bands vs active EQ adjustments', () => {
  assert.equal(isEqFlat([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), true);
  assert.equal(isEqFlat([0, 0, 0, 0.001, 0, 0, 0, 0, 0, 0]), true);
  assert.equal(isEqFlat([4, 3, 1, 0, 0, 0, 0, 0, 0, 0]), false);
  assert.equal(isEqFlat([0, 0, 0, 0, 0, -2.5, 0, 0, 0, 0]), false);
});

test('buildPositionStatePayload strictly guards invalid or out-of-range duration/position', () => {
  assert.deepEqual(buildPositionStatePayload(45, 200), {
    duration: 200,
    playbackRate: 1,
    position: 45,
  });
  assert.equal(buildPositionStatePayload(205, 200), null);
  assert.equal(buildPositionStatePayload(-1, 200), null);
  assert.equal(buildPositionStatePayload(10, 0), null);
  assert.equal(buildPositionStatePayload(10, Number.NaN), null);
  assert.equal(buildPositionStatePayload(10, Number.POSITIVE_INFINITY), null);
});

test('resolveArtworkUrl converts relative asset paths to absolute URLs for lock-screen metadata', () => {
  assert.equal(
    resolveArtworkUrl('/src/assets/cover.jpg', 'https://audio-visual.vercel.app'),
    'https://audio-visual.vercel.app/src/assets/cover.jpg',
  );
  assert.equal(
    resolveArtworkUrl('https://cdn.example.com/art.jpg', 'https://audio-visual.vercel.app'),
    'https://cdn.example.com/art.jpg',
  );
  assert.equal(resolveArtworkUrl('', 'https://audio-visual.vercel.app'), '');
});

test('chooseNextTrackFromQueue wraps cleanly and returns null for single-track queues', () => {
  const tracks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(chooseNextTrackFromQueue(tracks, 'a')?.id, 'b');
  assert.equal(chooseNextTrackFromQueue(tracks, 'c')?.id, 'a');
  assert.equal(chooseNextTrackFromQueue([{ id: 'only' }], 'only'), null);
  assert.equal(chooseNextTrackFromQueue([], 'a'), null);
});
