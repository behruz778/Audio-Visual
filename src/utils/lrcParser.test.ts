import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTime,
  normalizeCacheKey,
  parseAudioFilename,
  parseLrc,
  parsePlainLyrics,
  tokenizeWords,
} from './lrcParser';

test('parseLrc parses standard, millisecond, and multi-timestamp lines in sorted order', () => {
  const sample = `[ar:The Weeknd]
[ti:Blinding Lights]
[00:12.50]I've been tryna call
[00:15.250][01:02.00]I've been on my own for long enough
[00:08.00]Yeah`;

  const parsed = parseLrc(sample);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].time, 8);
  assert.equal(parsed[0].text, 'Yeah');
  assert.equal(parsed[1].time, 12.5);
  assert.equal(parsed[2].time, 15.25);
  assert.equal(parsed[3].time, 62);
  assert.equal(parsed[3].text, "I've been on my own for long enough");
});

test('parsePlainLyrics splits lines with null timestamps and ignores blanks', () => {
  const lines = parsePlainLyrics('\nFirst line\n\n  Second line  \n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].time, null);
  assert.equal(lines[1].text, 'Second line');
});

test('normalizeCacheKey strips brackets and normalizes punctuation across scripts', () => {
  assert.equal(
    normalizeCacheKey('Sevara Nazarkhan', 'Ulug‘imsan Vatanim (Live)'),
    'sevara nazarkhan::ulug imsan vatanim',
  );
});

test('formatTime renders mm:ss cleanly and guards invalid numbers', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65.9), '1:05');
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
});

test('parseAudioFilename splits Artist - Title and handles plain filenames', () => {
  assert.deepEqual(parseAudioFilename('Miyagi - Captain.mp3'), {
    artist: 'Miyagi',
    title: 'Captain',
  });
  assert.deepEqual(parseAudioFilename('my_voice_demo.m4a'), {
    artist: 'Mahalliy ijrochi',
    title: 'my voice demo',
  });
});

test('tokenizeWords preserves punctuation and extracts multilingual clickable words', () => {
  const tokens = tokenizeWords("O‘zbekiston, hello world!");
  const words = tokens.filter((t) => t.isWord).map((t) => t.cleanWord);
  assert.deepEqual(words, ['O‘zbekiston', 'hello', 'world']);
});
