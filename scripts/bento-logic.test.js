'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MESH_PALETTES,
  getIndonesianGreeting,
  formatClockTime,
  formatIndonesianDate,
  formatDuration,
  parseLrcLyrics,
  findActiveLyricIndex,
  buildMarqueeRows,
  buildDailyMixes,
  buildSpotifyQuickPicks,
  harmonizeAdaptiveMeshPalette,
  extractPaletteFromRgbaPixels,
  getTrackSeedPalette,
  normalizeDiscoveryItems,
  extractSpeedVariantKind,
  computeLyricsTimeScale
} = require('../src/shared/bento-logic');

test('getIndonesianGreeting maps time of day accurately', () => {
  assert.equal(getIndonesianGreeting(7), 'Selamat Pagi');
  assert.equal(getIndonesianGreeting(12), 'Selamat Siang');
  assert.equal(getIndonesianGreeting(16), 'Selamat Sore');
  assert.equal(getIndonesianGreeting(21), 'Selamat Malam');
  assert.equal(getIndonesianGreeting(2), 'Selamat Malam');
});

test('formatClockTime and formatIndonesianDate format clock cleanly', () => {
  const d = new Date(2026, 9, 25, 21, 29, 0); // Oct 25, 2026 (Sunday)
  assert.equal(formatClockTime(d), '21:29');
  assert.equal(formatIndonesianDate(d), 'Minggu 25 Oktober');
  assert.equal(formatDuration(72), '1:12');
  assert.equal(formatDuration(467), '7:47');
  assert.equal(formatDuration(-5), '0:00');
});

test('parseLrcLyrics and findActiveLyricIndex handle synced LRC and plain text', () => {
  const sample = `[00:10.50] First line\n[00:15.00] Second line\n[00:22.25] Third line`;
  const parsed = parseLrcLyrics(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].time, 10.5);
  assert.equal(parsed[1].text, 'Second line');
  assert.equal(findActiveLyricIndex(parsed, 5), -1);
  assert.equal(findActiveLyricIndex(parsed, 11), 0);
  assert.equal(findActiveLyricIndex(parsed, 15.2), 1);
  assert.equal(findActiveLyricIndex(parsed, 30), 2);

  const plain = parseLrcLyrics('Line A\nLine B\nLine C', 120);
  assert.equal(plain.length, 3);
  assert.equal(plain[0].synced, false);
  assert.ok(plain[1].time > plain[0].time);
});

test('buildMarqueeRows distributes tracks into 3 dense rows for infinite looping', () => {
  const sampleTracks = Array.from({ length: 8 }, (_, i) => ({
    id: `t${i}`,
    title: `Song ${i}`,
    artist: `Artist ${i}`,
    thumbnail: `https://example.com/${i}.jpg`
  }));
  const rows = buildMarqueeRows(sampleTracks, 3, 10);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.length >= 10);
  }
});

test('buildDailyMixes and buildSpotifyQuickPicks build curated shelves cleanly', () => {
  const sampleTracks = Array.from({ length: 15 }, (_, i) => ({
    id: `m${i}`,
    title: `Track ${i}`,
    artist: `Artist ${i}`,
    thumbnail: `https://example.com/m${i}.jpg`
  }));
  const mixes = buildDailyMixes(sampleTracks);
  assert.equal(mixes.length, 5);
  assert.equal(mixes[0].title, 'Daily Mix 1');
  assert.ok(mixes[0].tracks.length >= 5);
  assert.ok(mixes[0].cover.includes('https://'));

  const picks = buildSpotifyQuickPicks(sampleTracks, mixes, 'id');
  assert.equal(picks.length, 6);
  assert.ok(picks.some((p) => p.title.includes('Indonesia')));
  assert.ok(picks[0].tracks.length > 0);
});

test('harmonizeAdaptiveMeshPalette and getTrackSeedPalette produce vibrant anti-kusam 4-color tokens', () => {
  assert.equal(MESH_PALETTES.sunset.c1, '#6D28D9');
  assert.equal(MESH_PALETTES.sunset.c2, '#D946EF');
  assert.equal(MESH_PALETTES.sunset.c3, '#F43F5E');
  assert.equal(MESH_PALETTES.sunset.c4, '#F59E0B');

  const adapted = harmonizeAdaptiveMeshPalette([255, 0, 0], 'sunset');
  assert.match(adapted.c1, /^#[0-9a-f]{6}$/i);
  assert.match(adapted.c2, /^#[0-9a-f]{6}$/i);
  assert.match(adapted.c3, /^#[0-9a-f]{6}$/i);
  assert.match(adapted.c4, /^#[0-9a-f]{6}$/i);
  assert.match(adapted.g1, /^#[0-9a-f]{6}$/i);
  assert.match(adapted.g4, /^#[0-9a-f]{6}$/i);

  // Low-saturation gray falls back cleanly to vibrant preset instead of muddy gray
  const grayFallback = harmonizeAdaptiveMeshPalette([120, 120, 118], 'rose');
  assert.equal(grayFallback.c1, MESH_PALETTES.rose.c1);

  const seed = getTrackSeedPalette({ id: 'abc123', title: 'Let It Happen', artist: 'Tame Impala' }, 'sunset');
  assert.match(seed.c1, /^#[0-9a-f]{6}$/i);
  assert.match(seed.g2, /^#[0-9a-f]{6}$/i);

  assert.equal(MESH_PALETTES.neoncyber.c3, '#00D1FF');
  assert.equal(MESH_PALETTES.emerald.c2, '#10B981');
  assert.equal(MESH_PALETTES.ocean.c2, '#2563EB');

  // Emerald green hue (~140deg) MUST preserve green instead of snapping to purple/orange
  const greenAdapted = harmonizeAdaptiveMeshPalette([16, 185, 129], 'sunset');
  assert.ok(greenAdapted.c2 !== MESH_PALETTES.sunset.c2);

  // extractPaletteFromRgbaPixels: emerald cover
  const emeraldPixels = new Uint8ClampedArray(24 * 24 * 4);
  for (let i = 0; i < emeraldPixels.length; i += 4) {
    emeraldPixels[i] = 16;
    emeraldPixels[i + 1] = 185;
    emeraldPixels[i + 2] = 110;
    emeraldPixels[i + 3] = 255;
  }
  const emeraldRes = extractPaletteFromRgbaPixels(emeraldPixels, 24, 24);
  assert.equal(emeraldRes.isMonochrome, false);
  assert.ok(emeraldRes.dominantHue >= 120 && emeraldRes.dominantHue <= 170);

  // extractPaletteFromRgbaPixels: cyan + coral-orange dual-hue cover
  const dualPixels = new Uint8ClampedArray(24 * 24 * 4);
  for (let i = 0; i < dualPixels.length; i += 4) {
    const isCyan = (i / 4) % 2 === 0;
    dualPixels[i] = isCyan ? 0 : 249;
    dualPixels[i + 1] = isCyan ? 209 : 115;
    dualPixels[i + 2] = isCyan ? 255 : 22;
    dualPixels[i + 3] = 255;
  }
  const dualRes = extractPaletteFromRgbaPixels(dualPixels, 24, 24);
  assert.equal(dualRes.isMonochrome, false);
  const hueSep = Math.min(Math.abs(dualRes.dominantHue - dualRes.secondaryHue), 360 - Math.abs(dualRes.dominantHue - dualRes.secondaryHue));
  assert.ok(hueSep >= 30);

  // extractPaletteFromRgbaPixels: genuine monochrome B&W cover stays neutral sculptural monochrome
  const bwPixels = new Uint8ClampedArray(24 * 24 * 4);
  for (let i = 0; i < bwPixels.length; i += 4) {
    const shade = (i / 4) % 2 === 0 ? 48 : 196;
    bwPixels[i] = shade;
    bwPixels[i + 1] = shade;
    bwPixels[i + 2] = shade;
    bwPixels[i + 3] = 255;
  }
  const bwRes = extractPaletteFromRgbaPixels(bwPixels, 24, 24);
  assert.equal(bwRes.isMonochrome, true);
  assert.equal(bwRes.palette.c1, '#94A3B8');
});

test('normalizeDiscoveryItems filters invalid items and deduplicates cleanly', () => {
  const items = [
    { id: '1', title: 'Alpha', artist: 'A', cover: 'https://img/1.jpg' },
    { id: '1', title: 'Alpha dup', artist: 'A', cover: 'https://img/1.jpg' },
    { id: '2', title: '', artist: 'No Title', cover: 'https://img/2.jpg' },
    { id: '3', title: 'No Cover', artist: 'B', cover: '' },
    { id: '4', title: 'Beta', artist: 'C', thumbnail: 'https://img/4.jpg' }
  ];
  const clean = normalizeDiscoveryItems(items, 5);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].title, 'Alpha');
  assert.equal(clean[1].title, 'Beta');
});

test('extractSpeedVariantKind and computeLyricsTimeScale handle slowed, sped-up, and directional guards', () => {
  assert.equal(extractSpeedVariantKind('Love Potions Slowed and Reverbed'), 'slowed');
  assert.equal(extractSpeedVariantKind('Cupid - Twin Ver. (Sped Up Version)'), 'sped_up');
  assert.equal(extractSpeedVariantKind('AngelWithAShotgun (Nightcore)'), 'nightcore');
  assert.equal(extractSpeedVariantKind('Rap God'), '');

  // Normal studio track never warps timestamps
  assert.equal(computeLyricsTimeScale({
    title: 'Rap God',
    lyricsDuration: 364,
    audioDuration: 360,
    isVariantFallback: false
  }), 1);

  // Slowed track falling back to 1x base lyrics (173s base -> 208s slowed audio = 0.83173x)
  const slowedFallbackScale = computeLyricsTimeScale({
    title: 'Love Potions Slowed and Reverbed',
    lyricsDuration: 173,
    audioDuration: 208,
    isVariantFallback: true
  });
  assert.ok(Math.abs(slowedFallbackScale - (173 / 208)) < 0.001);

  // Directional guard rejects full-length 240s lyrics on an abridged 155s "slowed" EDM cover
  assert.equal(computeLyricsTimeScale({
    title: 'Sweater Weather (Slowed + Reverb)',
    lyricsDuration: 240,
    audioDuration: 155,
    isVariantFallback: true
  }), 1);

  // Sped-up track falling back to 1x base lyrics (174s base -> 145s sped-up audio = 1.2x)
  const spedFallbackScale = computeLyricsTimeScale({
    title: 'Cupid (Sped Up)',
    lyricsDuration: 174,
    audioDuration: 145,
    isVariantFallback: true
  });
  assert.ok(Math.abs(spedFallbackScale - 1.2) < 0.001);

  // Dedicated slowed LRC (isVariantFallback: false) never warps timestamps due to trimmed silent outro tails (e.g. 192s vs 208s)
  assert.equal(computeLyricsTimeScale({
    title: 'Love Potions Slowed and Reverbed',
    lyricsDuration: 192,
    audioDuration: 207.7,
    isVariantFallback: false,
    lastLyricTimestamp: 187.7
  }), 1);
});

test('server stream & lyric matchers block homoglyph karaoke, wrong remixes, and match collabs/outros', () => {
  const srv = require('../src/server/server');

  // Homoglyph Greek Alpha karaoke detection
  assert.equal(
    srv.isBadFallbackCandidateTitle('Lose Yourself (\u0391s performed by Eminem) Pop Music Workshop', 'Lose Yourself', 'Eminem'),
    true
  );

  // Missing slowed variant detection (blocks 6arelyhuman Remix when user requested Slowed and Reverbed)
  assert.equal(
    srv.isBadFallbackCandidateTitle('Love Potions (6arelyhuman Remix) BJ Lips', 'Love Potions Slowed and Reverbed', 'BJ Lips'),
    true
  );

  const realSlowedScore = srv.scoreImportedCandidate(
    'Love Potions Slowed and Reverbed',
    'BJ Lips, princess paparazzi',
    208,
    { title: 'BJ Lips - Love Potions (Slowed & Reverbed)', artist: 'BJ Lips', duration: 208 }
  );
  const wrongRemixScore = srv.scoreImportedCandidate(
    'Love Potions Slowed and Reverbed',
    'BJ Lips, princess paparazzi',
    208,
    { title: 'Love Potions (6arelyhuman Remix)', artist: 'BJ Lips', duration: 189 }
  );
  assert.ok(realSlowedScore > 100);
  assert.ok(wrongRemixScore < -80);

  // Collab "(feat. Daft Punk)" and multi-artist matching
  assert.equal(
    srv.isStrictLyricMatch('Starboy (feat. Daft Punk)', 'The Weeknd', 'Starboy', 'The Weeknd, Daft Punk'),
    true
  );
  assert.equal(
    srv.isStrictLyricMatch('Love Potions Slowed and Reverbed', 'BJ Lips, princess paparazzi, BJ Lips HDD', 'Love Potions (Slowed & Reverbed)', 'BJ Lips'),
    true
  );
  assert.equal(
    srv.isStrictLyricMatch('After Dark', 'Mr.Kitty', 'After Dark', 'Mr.Kitty'),
    true
  );
  assert.equal(
    srv.isStrictLyricMatch('Love potion (Lyrics)', 'BJ Lips', 'Love Potions', 'BJ Lips'),
    true
  );
  assert.equal(
    srv.isStrictLyricMatch('Tumblr Girl', 'G-Eazy', 'Tumblr Girls (feat. Christoph Andersson)', 'G-Eazy'),
    true
  );
  assert.equal(
    srv.isStrictLyricMatch('Tumblr Girls (Lyrics) ft. Christoph Andersson', '@G_Eazy', 'Tumblr Girls (feat. Christoph Andersson)', 'G-Eazy'),
    true
  );

  // Instrumental outro song (Mr.Kitty - After Dark: lastTs 148s on 259s song) is NOT rejected
  assert.equal(
    srv.isDurationMismatchedSyncedLyrics('[00:19.00] I see you\n[02:28.10] As the hours pass', 259),
    false
  );
  // Poisoned snippet (lastTs 22s on 200s song) IS rejected
  assert.equal(
    srv.isDurationMismatchedSyncedLyrics('[00:05.00] Intro\n[00:22.00] Cut', 200),
    true
  );

  // Poisoned slowed upload (dur 208s but unscaled 1x lastTs 156s) loses to genuine slowed upload (lastTs 187.7s)
  const bestSlowed = srv.pickBestLrcLibCandidate([
    { id: 1, trackName: 'Love Potions Slowed and Reverbed', artistName: 'BJ Lips', duration: 208, syncedLyrics: '[00:15.00] A\n[02:36.09] End early' },
    { id: 2, trackName: 'Love Potions (Slowed & Reverbed)', artistName: 'BJ Lips', duration: 208, syncedLyrics: '[00:18.30] A\n[03:07.72] Real slowed end' }
  ], 'Love Potions Slowed and Reverbed', 'BJ Lips, princess paparazzi', 208);
  assert.equal(bestSlowed.id, 2);

  // Stylized Mathematical Unicode artist names (e.g. SoundCloud "𝑷𝑨𝑺𝑻𝑬𝑳 𝑮𝑯𝑶𝑺𝑻") normalize cleanly via NFKC
  assert.equal(srv.foldHomoglyphs('𝑷𝑨𝑺𝑻𝑬𝑳 𝑮𝑯𝑶𝑺𝑻'), 'PASTEL GHOST');
  assert.equal(srv.isStrictLyricMatch('DARK BEACH', '𝑷𝑨𝑺𝑻𝑬𝑳 𝑮𝑯𝑶𝑺𝑻', 'Dark Beach', 'Pastel Ghost'), true);

  // J-Pop & K-Pop songs with Romanized/English title+artist are NOT falsely flagged as wrong-script lyrics
  assert.equal(
    srv.hasWrongScriptLyrics(
      'Bling-Bang-Bang-Born',
      'Creepy Nuts',
      '[00:01.00] チート、Gifted、荒技、Wanted\n[00:05.00] 禁忌、禁じ手、明らか盲点\n[00:09.00] 反則、異次元、この世のもんじゃねぇです'
    ),
    false
  );
  assert.equal(
    srv.hasWrongScriptLyrics(
      'Ditto',
      'NewJeans',
      '[00:05.00] 훌쩍 커버렸어 함께한 기억처럼\n[00:10.00] 널 보는 내 마음은 어느새 여름 지나 가을'
    ),
    false
  );
  // Unrelated Cyrillic lyrics on a Latin song ARE still rejected
  assert.equal(
    srv.hasWrongScriptLyrics(
      'After Dark',
      'Mr.Kitty',
      '[00:05.00] Я вижу тебя в темноте каждую ночь когда луна светит ярко над городом'
    ),
    true
  );

  // Search relevance ranks requested slowed+reverb artist ahead of unrelated artist covers and studio ahead of live concert
  const rankedSlowed = srv.cleanSearchResults([
    { id: 'wrong1', title: 'Here With Me', artist: 'Tanuki Miihi', duration: 268, platform: 'ytmusic' },
    { id: 'right1', title: 'd4vd - Here With Me (Slowed + Reverb)', artist: 'd4vd', duration: 282, platform: 'youtube' }
  ], 'd4vd Here With Me slowed reverb');
  assert.equal(rankedSlowed[0].id, 'right1');

  const rankedStudioVsLive = srv.cleanSearchResults([
    { id: 'live1', title: 'Reality Club - Anything You Want ft. Lomba Sihir | Live from (10) years of Reality Club', artist: 'REALITY CLUB', duration: 255, platform: 'youtube' },
    { id: 'studio1', title: 'Reality Club - Anything You Want (Official Lyric Video)', artist: 'REALITY CLUB', duration: 238, platform: 'youtube' }
  ], 'Reality Club Anything You Want');
  assert.equal(rankedStudioVsLive[0].id, 'studio1');

  // Songs whose real title includes "Live" (e.g. "Live Forever") are NOT penalized as live concerts
  const oasisRes = srv.cleanSearchResults([
    { id: 'oasis1', title: 'Live Forever (Remastered)', artist: 'Oasis', duration: 276, platform: 'ytmusic' },
    { id: 'oasis2', title: 'Wonderwall', artist: 'Oasis', duration: 258, platform: 'ytmusic' }
  ], 'Oasis Live Forever');
  assert.equal(oasisRes[0].id, 'oasis1');

  // SoundCloud stream quality labels report honest MP3 / Opus specs
  assert.equal(
    srv.describeStreamQualityMeta('https://cf-media.sndcdn.com/abc.128.mp3?Policy=xyz', 'lossless', 222, false).label,
    'SoundCloud · 128 kbps MP3'
  );
  assert.equal(
    srv.describeStreamQualityMeta('https://cf-hls-opus-media.sndcdn.com/playlist.m3u8', 'lossless', 222, false).label,
    'SoundCloud · 48 kHz Opus (~96 kbps)'
  );

  // Variant fallback consensus duration prefers canonical studio album duration (242s) over lone trimmed MV rip (221s)
  const bestBaseForSlowed = srv.pickBestLrcLibCandidate([
    { id: 10, trackName: 'Here With Me', artistName: 'd4vd', duration: 221, syncedLyrics: '[00:30.30] Watch the sunrise\n[03:31.00] Here with me' },
    { id: 11, trackName: 'Here With Me', artistName: 'd4vd', duration: 242, syncedLyrics: '[00:30.30] Watch the sunrise\n[03:31.00] Here with me' },
    { id: 12, trackName: 'Here With Me', artistName: 'd4vd', duration: 242, syncedLyrics: '[00:30.30] Watch the sunrise\n[03:31.00] Here with me' },
    { id: 13, trackName: 'Here With Me', artistName: 'd4vd', duration: 242, syncedLyrics: '[00:30.30] Watch the sunrise\n[03:31.00] Here with me' }
  ], 'Here With Me (slowed + reverb)', 'd4vd', 307, { allowVariantFallback: true });
  assert.equal(bestBaseForSlowed.duration, 242);
});
