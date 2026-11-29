'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Taste = require('../src/shared/taste-engine');

const DAY_MS = 24 * 3600 * 1000;
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

test('fresh profile starts strictly cold with 100% exploration ratio and unique random sessionSeed', () => {
  const p = Taste.createEmptyProfile(NOW, 42);
  const st = Taste.getMaturityStage(p, {}, NOW);
  assert.equal(st.stage, 'cold');
  assert.equal(st.exploreRatio, 1.0);
  assert.equal(st.exploitRatio, 0.0);

  // Default null/omitted sessionSeed MUST NOT collapse to 0 / 1337
  const seeds = new Set(Array.from({ length: 8 }, () => Taste.createEmptyProfile(NOW).sessionSeed));
  assert.ok(seeds.size >= 6, `expected distinct random seeds, got ${seeds.size}`);
  assert.ok(!seeds.has(1337) || seeds.size >= 6);
});

test('early_skip after play_start results in strictly negative affinity and triggers avoidArtists + skip cooldown', () => {
  const p = Taste.createEmptyProfile(NOW, 101);
  const badTrack = { id: 'yt_bad1', title: 'Annoying Song', artist: 'SkipArtist', cover: 'a.jpg' };
  const badTrack2 = { id: 'yt_bad2', title: 'Another Skip', artist: 'SkipArtist', cover: 'b.jpg' };

  Taste.recordSignal(p, 'play_start', badTrack, {}, NOW);
  Taste.recordSignal(p, 'early_skip', badTrack, {}, NOW + 5000);
  Taste.recordSignal(p, 'play_start', badTrack2, {}, NOW + 10000);
  Taste.recordSignal(p, 'early_skip', badTrack2, {}, NOW + 15000);

  const rec = p.artists[Taste.normalizeArtistKey('SkipArtist')];
  assert.ok(rec, 'artist record created');
  const eff = Taste.getEffectiveArtistAffinity(rec, NOW + 20000);
  assert.ok(eff < -2.0, `expected negative affinity, got ${eff}`);

  const exported = Taste.exportForServer(p, {}, NOW + 20000);
  assert.ok(exported.avoidArtists.includes('SkipArtist'), 'heavily skipped artist exported to avoidArtists');
  assert.ok(exported.avoidKeys.includes(Taste.canonicalTrackKey(badTrack)), 'skipped track exported to avoidKeys');
});

test('play_complete, like, and replay smoothly transition stage cold -> warming -> personalized', () => {
  const p = Taste.createEmptyProfile(NOW, 202);
  const t1 = { id: 'v1', title: '505', artist: 'Arctic Monkeys', genre: 'rock', cover: '1.jpg' };
  const t2 = { id: 'v2', title: 'R U Mine?', artist: 'Arctic Monkeys', genre: 'rock', cover: '2.jpg' };
  const t3 = { id: 'v3', title: 'Cincin', artist: 'Hindia', genre: 'indie', cover: '3.jpg' };
  const t4 = { id: 'v4', title: 'Let It Happen', artist: 'Tame Impala', genre: 'indie', cover: '4.jpg' };

  Taste.recordSignal(p, 'play_complete', t1, {}, NOW);
  Taste.recordSignal(p, 'like', t1, {}, NOW + 1000);
  const warming = Taste.getMaturityStage(p, {}, NOW + 2000);
  assert.equal(warming.stage, 'warming');
  assert.ok(warming.exploreRatio < 0.72 && warming.exploreRatio > 0.32);

  // Add more completions & likes to cross personalized threshold (>= 12 signals)
  Taste.recordSignal(p, 'play_complete', t2, {}, NOW + 10000);
  Taste.recordSignal(p, 'like', t2, {}, NOW + 11000);
  Taste.recordSignal(p, 'play_complete', t3, {}, NOW + 20000);
  Taste.recordSignal(p, 'playlist_add', t3, {}, NOW + 21000);
  Taste.recordSignal(p, 'play_complete', t4, {}, NOW + 30000);
  Taste.recordSignal(p, 'like', t4, {}, NOW + 31000);
  // Replay t1 two hours later
  Taste.recordSignal(p, 'play_complete', t1, {}, NOW + 2 * 3600 * 1000);

  const mature = Taste.getMaturityStage(p, {}, NOW + 3 * 3600 * 1000);
  assert.equal(mature.stage, 'personalized');
  assert.equal(mature.exploreRatio, 0.25);

  const exported = Taste.exportForServer(p, {}, NOW + 3 * 3600 * 1000);
  assert.equal(exported.topArtists[0].name, 'Arctic Monkeys');
  assert.ok(exported.preferredGenres.includes('rock'));
  assert.ok(exported.preferredGenres.includes('indie'));
});

test('exponential recency decay prioritizes recent taste over 30-day-old taste', () => {
  const p = Taste.createEmptyProfile(NOW - 35 * DAY_MS, 303);
  const oldTrack = { id: 'old1', title: 'Old Hit', artist: 'Old Artist', cover: 'o.jpg' };
  const freshTrack = { id: 'new1', title: 'New Hit', artist: 'Fresh Artist', cover: 'n.jpg' };

  Taste.recordSignal(p, 'like', oldTrack, {}, NOW - 30 * DAY_MS);
  Taste.recordSignal(p, 'like', freshTrack, {}, NOW);

  const oldAff = Taste.getEffectiveArtistAffinity(p.artists[Taste.normalizeArtistKey('Old Artist')], NOW);
  const freshAff = Taste.getEffectiveArtistAffinity(p.artists[Taste.normalizeArtistKey('Fresh Artist')], NOW);
  assert.ok(freshAff > oldAff * 3, `fresh (${freshAff}) should strongly exceed 30d-old (${oldAff})`);
});

test('buildColdStartDiscovery produces randomized multi-genre tracks and 4 unique-cover exploration mixes', () => {
  const makeGenre = (g, count) => Array.from({ length: count }, (_, i) => ({
    id: `${g}_${i}`,
    title: `${g.toUpperCase()} Track ${i}`,
    artist: `${g} Artist ${i}`,
    genre: g,
    cover: `https://img/${g}_${i}.jpg`
  }));
  const byGenre = {
    pop: makeGenre('pop', 8),
    indie: makeGenre('indie', 8),
    rock: makeGenre('rock', 8),
    rnb: makeGenre('rnb', 8),
    hiphop: makeGenre('hiphop', 8),
    electronic: makeGenre('electronic', 8)
  };

  const runA = Taste.buildColdStartDiscovery(byGenre, [], { sessionSeed: 1111, limit: 30 });
  const runB = Taste.buildColdStartDiscovery(byGenre, [], { sessionSeed: 9999, limit: 30 });

  assert.equal(runA.tracks.length, 30);
  assert.equal(runA.mixes.length, 4);
  assert.equal(new Set(runA.mixes.map((m) => m.cover)).size, 4);
  assert.ok(new Set(runA.tracks.slice(0, 12).map((t) => t.genre)).size >= 4, 'top 12 cold-start tracks span >= 4 genres');

  // Different session seeds must produce different randomized orders
  const sigA = runA.tracks.slice(0, 8).map((t) => t.id).join(',');
  const sigB = runB.tracks.slice(0, 8).map((t) => t.id).join(',');
  assert.notEqual(sigA, sigB, 'distinct fresh user sessions get distinct random music order');
});

test('rerankWithDiversity prevents consecutive same-artist clumping and excludes skipped tracks', () => {
  const p = Taste.createEmptyProfile(NOW, 505);
  const fav = { id: 'f1', title: 'Fav 1', artist: 'Tulus', genre: 'regional', cover: 'f1.jpg' };
  const skipped = { id: 'sk1', title: 'Skipped Track', artist: 'BadGuy', genre: 'pop', cover: 'sk1.jpg' };
  Taste.recordSignal(p, 'like', fav, {}, NOW);
  Taste.recordSignal(p, 'play_complete', fav, {}, NOW + 1000);
  Taste.recordSignal(p, 'early_skip', skipped, {}, NOW + 2000);

  const candidates = [
    { id: 'c1', title: 'Tulus A', artist: 'Tulus', source: 'ytmix', cover: 'c1.jpg' },
    { id: 'c2', title: 'Tulus B', artist: 'Tulus', source: 'ytmix', cover: 'c2.jpg' },
    { id: 'c3', title: 'Tulus C', artist: 'Tulus', source: 'ytmix', cover: 'c3.jpg' },
    { id: 'sk1', title: 'Skipped Track', artist: 'BadGuy', source: 'ytmix', cover: 'sk1.jpg' },
    { id: 'c4', title: 'Hindia Song', artist: 'Hindia', source: 'related', cover: 'c4.jpg' },
    { id: 'c5', title: 'Nadin Song', artist: 'Nadin Amizah', source: 'related', cover: 'c5.jpg' },
    { id: 'c6', title: 'Feast Song', artist: 'Feast', source: 'related', cover: 'c6.jpg' }
  ];

  const ranked = Taste.rerankWithDiversity(candidates, p, { limit: 6, maxPerArtist: 2, minArtistGap: 2 }, NOW + 5000);
  assert.ok(!ranked.some((t) => t.id === 'sk1'), 'recently skipped track must be filtered out');
  const tulusCount = ranked.filter((t) => t.artist === 'Tulus').length;
  assert.ok(tulusCount <= 2, `per-artist cap <= 2 respected (got ${tulusCount})`);
  for (let i = 1; i < ranked.length; i++) {
    assert.notEqual(ranked[i].artist, ranked[i - 1].artist, 'same artist should not appear back-to-back');
  }
});
