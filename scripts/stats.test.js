'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Stats = require('../src/renderer/stats.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);

test('weeklyStats returns clean empty metrics for empty or invalid history', () => {
  const empty = Stats.weeklyStats([], NOW);
  assert.equal(empty.totalListenSec, 0);
  assert.equal(empty.trackCount, 0);
  assert.equal(empty.topArtist, null);
  assert.equal(empty.topTrack, null);
  assert.deepEqual(empty.topArtists, []);

  const nil = Stats.weeklyStats(null, NOW);
  assert.equal(nil.trackCount, 0);
});

test('weeklyStats filters strictly to the last 7 days and computes top artist & track', () => {
  const history = [
    { id: 't1', title: 'Let It Happen', artist: 'Tame Impala', duration: 268, cover: 'c1.jpg', playedAt: NOW - 1 * DAY_MS },
    { id: 't1', title: 'Let It Happen', artist: 'Tame Impala', duration: 268, cover: 'c1.jpg', playedAt: NOW - 2 * DAY_MS },
    { id: 't2', title: 'Borderline', artist: 'Tame Impala', duration: 237, cover: 'c2.jpg', playedAt: NOW - 3 * DAY_MS },
    { id: 't3', title: 'Sweater Weather', artist: 'The Neighbourhood', duration: 240, cover: 'c3.jpg', playedAt: NOW - 6 * DAY_MS },
    // Older than 7 days -> must be excluded
    { id: 't4', title: 'Old Track', artist: 'The Neighbourhood', duration: 300, cover: 'c4.jpg', playedAt: NOW - 9 * DAY_MS },
    { id: 't4', title: 'Old Track', artist: 'The Neighbourhood', duration: 300, cover: 'c4.jpg', playedAt: NOW - 12 * DAY_MS },
    // Untimed entry excluded by default
    { id: 't5', title: 'No Time', artist: 'Daft Punk', duration: 200, cover: 'c5.jpg' }
  ];

  const res = Stats.weeklyStats(history, NOW);
  assert.equal(res.trackCount, 4);
  assert.equal(res.totalListenSec, 268 + 268 + 237 + 240);
  assert.equal(res.topArtist.name, 'Tame Impala');
  assert.equal(res.topArtist.plays, 3);
  assert.equal(res.topTrack.title, 'Let It Happen');
  assert.equal(res.topTrack.plays, 2);
  assert.equal(res.topTrack.cover, 'c1.jpg');
  assert.equal(res.topArtists.length, 2);
  assert.equal(res.topArtists[0].name, 'Tame Impala');
  assert.equal(res.topArtists[1].name, 'The Neighbourhood');
});

test('formatListenDuration formats seconds cleanly in Indonesian', () => {
  assert.equal(Stats.formatListenDuration(0), '0 mnt');
  assert.equal(Stats.formatListenDuration(1800), '30 mnt');
  assert.equal(Stats.formatListenDuration(3600), '1 jam');
  assert.equal(Stats.formatListenDuration(5400), '1 jam 30 mnt');
});

test('buildUniqueMosaicTracks returns up to 39 unique covers with zero duplicates', () => {
  const hist = [
    { id: 'a', title: 'A', artist: 'Art1', cover: 'https://img/1.jpg' },
    { id: 'a_dup', title: 'A2', artist: 'Art1', cover: 'https://img/1.jpg' }, // duplicate cover
    { id: 'b', title: 'B', artist: 'Art2', cover: 'https://img/2.jpg' }
  ];
  const catalog = Array.from({ length: 50 }, (_, i) => ({
    id: `cat_${i}`,
    title: `Song ${i}`,
    artist: `Artist ${i % 10}`,
    cover: `https://img/cat_${i}.jpg`
  }));

  const mosaic = Stats.buildUniqueMosaicTracks([hist, catalog], 39);
  assert.equal(mosaic.length, 39);
  const coverSet = new Set(mosaic.map((t) => t.cover));
  assert.equal(coverSet.size, 39);
  assert.equal(mosaic[0].id, 'a');
  assert.equal(mosaic[1].id, 'b');
});

test('buildHistoryDailyMixes creates 4 mixes from top 4 artists in history and falls back cleanly', () => {
  const history = [
    { id: '1', title: 'S1', artist: 'Artist A', duration: 200, cover: 'a.jpg', playedAt: NOW - DAY_MS },
    { id: '2', title: 'S2', artist: 'Artist A', duration: 200, cover: 'a2.jpg', playedAt: NOW - DAY_MS },
    { id: '3', title: 'S3', artist: 'Artist B', duration: 200, cover: 'b.jpg', playedAt: NOW - DAY_MS },
    { id: '4', title: 'S4', artist: 'Artist C', duration: 200, cover: 'c.jpg', playedAt: NOW - DAY_MS },
    { id: '5', title: 'S5', artist: 'Artist D', duration: 200, cover: 'd.jpg', playedAt: NOW - DAY_MS },
    { id: '6', title: 'S6', artist: 'Artist E', duration: 200, cover: 'e.jpg', playedAt: NOW - 2 * DAY_MS }
  ];
  const catalog = Array.from({ length: 12 }, (_, i) => ({
    id: `c_${i}`, title: `Cat ${i}`, artist: `Trend ${i}`, duration: 190, cover: `cat${i}.jpg`
  }));

  const mixes = Stats.buildHistoryDailyMixes(history, catalog, NOW);
  assert.equal(mixes.length, 4);
  assert.equal(mixes[0].seedArtist, 'Artist A');
  assert.equal(mixes[1].seedArtist, 'Artist B');
  assert.equal(mixes[2].seedArtist, 'Artist C');
  assert.equal(mixes[3].seedArtist, 'Artist D');
  assert.ok(mixes.every((m) => m.tracks.length > 0 && Boolean(m.cover)));

  // Fallback when history has 1 artist matching catalog[0] must produce 4 unique covers
  const singleHistMixes = Stats.buildHistoryDailyMixes([
    { id: 'c_0', title: 'Cat 0', artist: 'Trend 0', duration: 190, cover: 'cat0.jpg', playedAt: NOW }
  ], catalog, NOW);
  assert.equal(singleHistMixes.length, 4);
  assert.equal(new Set(singleHistMixes.map((m) => m.cover)).size, 4);

  // Fallback when history is empty
  const fallbackMixes = Stats.buildHistoryDailyMixes([], catalog, NOW);
  assert.equal(fallbackMixes.length, 4);
  assert.ok(fallbackMixes.every((m) => m.tracks.length > 0));
});

test('buildCuratedMarqueeRows maps Row 1 Playlist, Row 2 Riwayat, Row 3 Saran Musik with alternating directions', () => {
  const pl = Array.from({ length: 6 }, (_, i) => ({
    id: `pl_${i}`, title: `PL ${i}`, artist: 'A', cover: `https://img/pl_${i}.jpg`
  }));
  const hist = Array.from({ length: 5 }, (_, i) => ({
    id: `h_${i}`, title: `Hist ${i}`, artist: 'B', cover: `https://img/h_${i}.jpg`
  }));
  const sugg = Array.from({ length: 8 }, (_, i) => ({
    id: `s_${i}`, title: `Sugg ${i}`, artist: 'C', cover: `https://img/s_${i}.jpg`
  }));

  const rows = Stats.buildCuratedMarqueeRows({
    playlistTracks: pl,
    historyTracks: hist,
    suggestionTracks: sugg
  }, 12);

  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, 'playlist');
  assert.equal(rows[0].dir, 'left');
  assert.equal(rows[0].tracks.length, 12);
  assert.equal(rows[0].tracks[0].id, 'pl_0');

  assert.equal(rows[1].id, 'history');
  assert.equal(rows[1].dir, 'right');
  assert.equal(rows[1].tracks.length, 12);
  assert.equal(rows[1].tracks[0].id, 'h_0');

  assert.equal(rows[2].id, 'suggestions');
  assert.equal(rows[2].dir, 'left');
  assert.equal(rows[2].tracks.length, 12);
  assert.equal(rows[2].tracks[0].id, 's_0');

  // Graceful fallback when history is empty or sparse (1 track) + 0 playlists -> distinct covers, no 14x repeat
  const emptyHistRows = Stats.buildCuratedMarqueeRows({
    playlistTracks: pl,
    historyTracks: [],
    suggestionTracks: sugg
  }, 10);
  assert.equal(emptyHistRows[1].tracks.length, 10);

  const sparseRows = Stats.buildCuratedMarqueeRows({
    playlistTracks: [],
    historyTracks: [hist[0]],
    suggestionTracks: sugg
  }, 10);
  assert.ok(new Set(sparseRows[1].tracks.map((t) => t.cover)).size >= 8);
  assert.notEqual(sparseRows[0].tracks[0].cover, sparseRows[2].tracks[0].cover);
});

test('buildCuratedMarqueeRows strictRows mode preserves all 188 playlist songs, zero cross-fill, and clean empty state', () => {
  // 1. Brand-new user -> all 3 rows strictly empty
  const freshUserRows = Stats.buildCuratedMarqueeRows({
    strictRows: true,
    playlistTracks: [],
    historyTracks: [],
    suggestionTracks: []
  });
  assert.equal(freshUserRows[0].tracks.length, 0);
  assert.equal(freshUserRows[1].tracks.length, 0);
  assert.equal(freshUserRows[2].tracks.length, 0);

  // 2. Full 188-track playlist (including songs sharing same album cover) -> ALL 188 rendered, 2 history songs -> ONLY 2 rendered
  const bigPlaylist = Array.from({ length: 188 }, (_, i) => ({
    id: `sp_${i}`,
    title: `Track Number ${i + 1}`,
    artist: `Artist ${i % 12}`,
    // Simulate albums where multiple songs share an album cover
    cover: `https://i.scdn.co/image/album_${Math.floor(i / 4)}.jpg`
  }));
  const twoPlayed = [
    { id: 'h_1', title: 'Satu Bulan', artist: 'Bernadya', cover: 'https://img/bernadya.jpg' },
    { id: 'h_2', title: 'Hati-Hati di Jalan', artist: 'Tulus', cover: 'https://img/tulus.jpg' }
  ];
  const onlineSugg = Array.from({ length: 20 }, (_, i) => ({
    id: `ytm_${i}`,
    title: `Rekomendasi ${i + 1}`,
    artist: `Indie Artist ${i}`,
    cover: `https://img/rec_${i}.jpg`
  }));

  const strict = Stats.buildCuratedMarqueeRows({
    strictRows: true,
    maxPlaylistTracks: 500,
    playlistTracks: bigPlaylist,
    historyTracks: twoPlayed,
    suggestionTracks: [twoPlayed[0], ...onlineSugg]
  });

  assert.equal(strict[0].tracks.length, 188, 'Row 1 must include all 188 playlist songs without truncating to 14 or dropping shared album covers');
  assert.equal(strict[1].tracks.length, 2, 'Row 2 must show only the 2 actually played songs without repeating or cross-filling');
  // 3. Cross-ID deduplication: same song with YouTube ID vs empty Spotify import ID must NOT repeat in Riwayat or leak into Saran Musik
  const mixedIdHistory = [
    { id: '9INRcE53uuY', title: 'Lady Killers II', artist: 'G-Eazy', cover: 'https://img/geazy1.jpg' },
    { id: '', title: 'Lady Killers II', artist: 'G-Eazy - Topic', cover: 'https://img/geazy2.jpg' },
    { id: 'vid_jvke', title: 'golden hour (Official Music Video)', artist: 'JVKE', cover: 'https://img/jvke1.jpg' },
    { id: '', title: 'golden hour', artist: 'JVKE', cover: 'https://img/jvke2.jpg' }
  ];
  const mixedIdSugg = [
    { id: 'ytm_dup_pl', title: 'Track Number 151', artist: 'Artist 6', cover: 'https://img/dup151.jpg' },
    { id: 'ytm_dup_hist', title: 'Lady Killers II', artist: 'G-Eazy', cover: 'https://img/dup_hist.jpg' },
    { id: 'ytm_fresh_1', title: 'Midnight City', artist: 'M83', cover: 'https://img/m83.jpg' }
  ];
  const crossDedup = Stats.buildCuratedMarqueeRows({
    strictRows: true,
    maxPlaylistTracks: 500,
    playlistTracks: bigPlaylist,
    historyTracks: mixedIdHistory,
    suggestionTracks: mixedIdSugg
  });
  assert.equal(crossDedup[1].tracks.length, 2, 'Cross-ID duplicate history entries must merge cleanly to 2 unique songs');
  assert.equal(crossDedup[2].tracks.length, 1, 'Songs already in 188-song playlist (even past index 60) or history must be excluded from suggestions');
  assert.equal(crossDedup[2].tracks[0].title, 'Midnight City');
});
