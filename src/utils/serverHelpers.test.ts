import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TtlCache,
  cleanYouTubeTitle,
  decodeHtmlEntities,
  dedupeTrackList,
  deduplicateLines,
  detectSourceLangForTranslation,
  extractYouTubeItemsFromHtml,
  parseClockDuration,
  pickBestFullAudioMatch,
  scoreTrackRelevance,
} from './serverHelpers.ts';

test('parseClockDuration converts mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(parseClockDuration('3:42'), 222);
  assert.equal(parseClockDuration('1:02:05'), 3725);
  assert.equal(parseClockDuration('LIVE'), 0);
});

test('cleanYouTubeTitle strips official suffixes and extracts artist/title', () => {
  const res = cleanYouTubeTitle('Konsta - Qahramonlar (Official Music Video) | Premyera', 'Konsta Uz');
  assert.equal(res.artist, 'Konsta');
  assert.equal(res.title, 'Qahramonlar');

  const noDash = cleanYouTubeTitle('Blinding Lights (Official Audio)', 'The Weeknd - Topic');
  assert.equal(noDash.artist, 'The Weeknd');
  assert.equal(noDash.title, 'Blinding Lights');
});

test('extractYouTubeItemsFromHtml filters shorts and extracts valid music videos', () => {
  const mockData = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: 'shortVid123',
                        title: { runs: [{ text: 'Short clip' }] },
                        ownerText: { runs: [{ text: 'Shorts' }] },
                        lengthText: { simpleText: '0:25' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'abc12345678',
                        title: { runs: [{ text: 'Sevara Nazarkhan - Ulugimsan Vatanim (Official Audio)' }] },
                        ownerText: { runs: [{ text: 'Sevara Official' }] },
                        lengthText: { simpleText: '4:12' },
                        thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg' }] },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const html = `<html><script>var ytInitialData = ${JSON.stringify(mockData)};</script></html>`;
  const items = extractYouTubeItemsFromHtml(html, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].videoId, 'abc12345678');
  assert.equal(items[0].artist, 'Sevara Nazarkhan');
  assert.equal(items[0].title, 'Ulugimsan Vatanim');
  assert.equal(items[0].duration, 252);
});

test('detectSourceLangForTranslation detects Russian, Uzbek, Turkish, and English', () => {
  assert.equal(detectSourceLangForTranslation('Я буду помнить тебя всегда'), 'ru');
  assert.equal(detectSourceLangForTranslation("Men seni yuragim bilan kutaman, yo'q dema"), 'uz');
  assert.equal(detectSourceLangForTranslation('Güneş doğarken şarkı söylüyorum'), 'tr');
  assert.equal(detectSourceLangForTranslation('I have been on my own for long enough'), 'en');
});

test('decodeHtmlEntities decodes entities and strips HTML tags', () => {
  assert.equal(
    decodeHtmlEntities('Men yolg&#39;izman &amp; &quot;<b>baxtli</b>&quot;'),
    `Men yolg'izman & "baxtli"`,
  );
});

test('deduplicateLines compresses repeated chorus lines and maps indices accurately', () => {
  const { uniqueLines, lineUniqueIndices } = deduplicateLines([
    { time: 1, text: 'Ooh, I am blinded by the lights' },
    { time: 4, text: 'No, I cannot sleep until I feel your touch' },
    { time: 8, text: 'Ooh, I am blinded by the lights' },
  ]);
  assert.equal(uniqueLines.length, 2);
  assert.deepEqual(lineUniqueIndices, [0, 1, 0]);
});

test('TtlCache returns cached item before expiry and evicts expired items', () => {
  const cache = new TtlCache<string>(2);
  cache.set('k1', 'v1', 5000);
  assert.equal(cache.get('k1'), 'v1');
  cache.set('k2', 'v2', -10);
  assert.equal(cache.get('k2'), undefined);
});

test('scoreTrackRelevance ranks real The Weeknd and Konsta tracks above bootlegs', () => {
  const realWeeknd = scoreTrackRelevance(
    { title: 'Blinding Lights', artist: 'The Weeknd', audioUrl: 'https://a.m4a' },
    'Blinding Lights The Weeknd',
    1,
  );
  const bootleg = scoreTrackRelevance(
    { title: 'Blinding Lights The Weeknd', artist: 'Pancadão GD Som', audioUrl: 'https://b.m4a' },
    'Blinding Lights The Weeknd',
    0,
  );
  assert.ok(realWeeknd > bootleg, `Expected ${realWeeknd} > ${bootleg}`);

  const realKonsta = scoreTrackRelevance(
    { title: 'Insonlar', artist: 'Konsta', audioUrl: 'https://c.m4a' },
    'Konsta',
    1,
  );
  const wrongArtist = scoreTrackRelevance(
    { title: 'Konsta', artist: 'Serkan Eles', audioUrl: 'https://d.m4a' },
    'Konsta',
    0,
  );
  assert.ok(realKonsta > wrongArtist, `Expected ${realKonsta} > ${wrongArtist}`);
});

test('dedupeTrackList collapses duplicate track IDs across localized storefronts and merges YouTube IDs', () => {
  const deduped = dedupeTrackList([
    {
      id: 'itunes-1683108764',
      title: 'Kometa',
      artist: 'JONY',
      audioUrl: 'https://preview.m4a',
      artworkUrl: 'https://is1-ssl.mzstatic.com/600x600bb.jpg',
    },
    {
      id: 'itunes-1683108764',
      title: 'Комета',
      artist: 'JONY',
      audioUrl: 'https://preview.m4a',
      artworkUrl: 'https://is1-ssl.mzstatic.com/600x600bb.jpg',
    },
    {
      id: 'yt-abc12345678',
      title: 'Kometa (Official Audio)',
      artist: 'JONY',
      youtubeVideoId: 'abc12345678',
      artworkUrl: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg',
    },
  ]);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'itunes-1683108764');
  assert.equal(deduped[0].youtubeVideoId, 'abc12345678');
  assert.equal(deduped[0].artworkUrl, 'https://is1-ssl.mzstatic.com/600x600bb.jpg');
});

test('pickBestFullAudioMatch prefers exact studio recording and rejects wrong artist or karaoke', () => {
  const bestWeeknd = pickBestFullAudioMatch(
    [
      {
        title: 'Blinding Lights (Karaoke Version)',
        artist: 'The Weeknd',
        duration: 201,
        streamUrl: 'https://cdn.example.com/karaoke.mp4',
      },
      {
        title: 'Blinding Lights',
        artist: 'The Weeknd',
        duration: 200,
        streamUrl: 'https://cdn.example.com/studio.mp4',
      },
    ],
    'The Weeknd',
    'Blinding Lights',
  );
  assert.ok(bestWeeknd);
  assert.equal(bestWeeknd.streamUrl, 'https://cdn.example.com/studio.mp4');

  const wrongArtist = pickBestFullAudioMatch(
    [
      {
        title: 'Konsta',
        artist: 'Guy Voitier',
        duration: 185,
        streamUrl: 'https://cdn.example.com/wrong.mp4',
      },
    ],
    'Konsta',
    'Insonlar',
  );
  assert.equal(wrongArtist, null);
});

test('dedupeTrackList merges Deezer, iTunes, and YouTube duplicates by artist+title keeping best artwork and audio', () => {
  const merged = dedupeTrackList([
    {
      id: 'deezer-999',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      audioUrl: 'https://cdns-preview.dzcdn.net/preview.mp3',
      artworkUrl: 'https://e-cdns-images.dzcdn.net/images/cover/500x500.jpg',
      source: 'deezer',
    },
    {
      id: 'itunes-1499378116',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      audioUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
      artworkUrl: 'https://is1-ssl.mzstatic.com/600x600bb.jpg',
      source: 'itunes',
    },
    {
      id: 'yt-XwxLwG2_Sxk',
      title: 'Blinding Lights (Official Audio)',
      artist: 'The Weeknd',
      youtubeVideoId: 'XwxLwG2_Sxk',
      artworkUrl: 'https://i.ytimg.com/vi/XwxLwG2_Sxk/hqdefault.jpg',
      source: 'youtube',
    },
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].youtubeVideoId, 'XwxLwG2_Sxk');
  assert.equal(merged[0].audioUrl, 'https://cdns-preview.dzcdn.net/preview.mp3');
  assert.equal(merged[0].artworkUrl, 'https://e-cdns-images.dzcdn.net/images/cover/500x500.jpg');
});
