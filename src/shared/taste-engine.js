'use strict';

/**
 * Pure isomorphic Adaptive Taste & Cold-Start Discovery Engine for NESS Music.
 * Implements Spotify / YouTube Music-style recommendation mechanics:
 *  - Implicit & explicit signal weighting (complete, engaged, early-skip penalty, replay, like, playlist, search)
 *  - Exponential recency half-life decay (14d positive, 3d skip penalty)
 *  - Exploration vs. Exploitation stage machine (100% diverse random cold-start -> 75/25 personalized)
 *  - MMR / Diversity re-ranking (no back-to-back artist clumping, per-artist cap, skip cooldown)
 *
 * Works in Electron renderer (window.NessTasteEngine) and Node.js unit tests.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  } else {
    root.NessTasteEngine = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STORAGE_KEY = 'ness_taste_profile_v1';
  const HALF_LIFE_POS_MS = 14 * 24 * 3600 * 1000;
  const HALF_LIFE_NEG_MS = 3 * 24 * 3600 * 1000;
  const TRACK_SKIP_COOLDOWN_MS = 36 * 3600 * 1000;
  const ARTIST_SKIP_COOLDOWN_MS = 12 * 3600 * 1000;
  const REPLAY_WINDOW_MS = 7 * 24 * 3600 * 1000;

  const GENRE_META = {
    pop: { id: 'pop', title: 'Eksplorasi Pop & Hits', subtitle: 'Pop global, anthems, & rilisan hangat' },
    indie: { id: 'indie', title: 'Eksplorasi Indie & Alt', subtitle: 'Indie, alternatif, dream pop & atmosferik' },
    rock: { id: 'rock', title: 'Eksplorasi Rock & Energi', subtitle: 'Rock modern, klasik, & gitar penuh energi' },
    rnb: { id: 'rnb', title: 'Eksplorasi R&B & Soul', subtitle: 'R&B halus, neo-soul, & groove malam' },
    hiphop: { id: 'hiphop', title: 'Eksplorasi Hip-Hop & Rap', subtitle: 'Rap, trap, & beat ritmis' },
    electronic: { id: 'electronic', title: 'Eksplorasi Elektronik & Chill', subtitle: 'Synth, house, & fokus santai' },
    regional: { id: 'regional', title: 'Eksplorasi Nusantara & Asia', subtitle: 'Hits Indonesia, J-Pop, & K-Pop' }
  };

  function normStr(str) {
    return String(str || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function primaryArtist(rawArtist) {
    const cleaned = String(rawArtist || '').replace(/\s*-\s*topic$/i, '').trim();
    if (!cleaned) return '';
    return cleaned.split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)[0].trim() || cleaned;
  }

  function normalizeArtistKey(rawArtist) {
    return normStr(primaryArtist(rawArtist));
  }

  function cleanTitleForKey(rawTitle) {
    return normStr(
      String(rawTitle || '')
        .replace(/\((?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\)/gi, '')
        .replace(/\[(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\]/gi, '')
    );
  }

  function canonicalTrackKey(track) {
    if (!track || typeof track !== 'object') return '';
    const t = cleanTitleForKey(track.title);
    if (!t) return '';
    const a = normalizeArtistKey(track.artist);
    return a ? `${a}::${t}` : `::${t}`;
  }

  function trackCover(track) {
    if (!track || typeof track !== 'object') return '';
    return String(track.cover || track.thumbnail || track.localThumbnail || '').trim();
  }

  function inferGenreKey(track) {
    if (!track || typeof track !== 'object') return '';
    const explicit = String(track.genre || track._genre || '').toLowerCase().trim();
    if (explicit && GENRE_META[explicit]) return explicit;
    if (/pop/i.test(explicit)) return 'pop';
    if (/indie|alt/i.test(explicit)) return 'indie';
    if (/rock|metal|punk/i.test(explicit)) return 'rock';
    if (/r&b|rnb|soul/i.test(explicit)) return 'rnb';
    if (/hip|rap|trap/i.test(explicit)) return 'hiphop';
    if (/elec|dance|house|edm|synth|lofi|chill/i.test(explicit)) return 'electronic';
    if (/indo|jpop|kpop|asia|regional|dangdut/i.test(explicit)) return 'regional';
    return '';
  }

  function createEmptyProfile(now = Date.now(), sessionSeed = null) {
    const hasExplicitSeed = sessionSeed !== null && sessionSeed !== undefined && sessionSeed !== '' && Number.isFinite(Number(sessionSeed)) && Number(sessionSeed) > 0;
    const seed = hasExplicitSeed
      ? (Math.abs(Math.floor(Number(sessionSeed))) || 1337)
      : (Math.floor(Math.random() * 2147483640) + 1);
    return {
      version: 1,
      createdAt: now,
      updatedAt: now,
      sessionSeed: seed,
      signalCount: 0,
      artists: {},
      tracks: {},
      genres: {},
      recentSkips: [],
      recentPlays: []
    };
  }

  function ensureProfile(profile, now = Date.now()) {
    if (!profile || typeof profile !== 'object') return createEmptyProfile(now);
    if (!profile.artists || typeof profile.artists !== 'object') profile.artists = {};
    if (!profile.tracks || typeof profile.tracks !== 'object') profile.tracks = {};
    if (!profile.genres || typeof profile.genres !== 'object') profile.genres = {};
    if (!Array.isArray(profile.recentSkips)) profile.recentSkips = [];
    if (!Array.isArray(profile.recentPlays)) profile.recentPlays = [];
    if (!Number.isFinite(Number(profile.signalCount))) profile.signalCount = 0;
    if (!Number.isFinite(Number(profile.sessionSeed)) || profile.sessionSeed <= 0) {
      profile.sessionSeed = Math.floor(Math.random() * 2147483640) + 1;
    }
    return profile;
  }

  function decayValue(value, elapsedMs, halfLifeMs) {
    const v = Number(value) || 0;
    if (v === 0) return 0;
    const dt = Math.max(0, Number(elapsedMs) || 0);
    if (dt === 0 || !halfLifeMs || halfLifeMs <= 0) return v;
    return v * Math.pow(0.5, dt / halfLifeMs);
  }

  function getEffectiveArtistAffinity(rec, now = Date.now()) {
    if (!rec || typeof rec !== 'object') return 0;
    const pos = decayValue(rec.score || 0, now - (rec.lastTs || now), HALF_LIFE_POS_MS);
    const neg = decayValue(rec.negScore || 0, now - (rec.lastSkipTs || rec.lastTs || now), HALF_LIFE_NEG_MS);
    return pos - neg;
  }

  function getEffectiveGenreAffinity(rec, now = Date.now()) {
    if (!rec || typeof rec !== 'object') return 0;
    return decayValue(rec.score || 0, now - (rec.lastTs || now), HALF_LIFE_POS_MS);
  }

  function compactTrackSample(track) {
    return {
      id: String(track.resolvedYtId || track.id || ''),
      title: String(track.title || '').trim(),
      artist: String(track.artist || 'Artis').trim(),
      cover: trackCover(track),
      thumbnail: trackCover(track),
      duration: Number(track.duration) || 0,
      platform: String(track.platform || 'ytmusic'),
      url: String(track.url || ''),
      genre: inferGenreKey(track)
    };
  }

  function pruneProfile(profile) {
    const artistEntries = Object.entries(profile.artists);
    if (artistEntries.length > 160) {
      artistEntries.sort((a, b) => (b[1].lastTs || 0) - (a[1].lastTs || 0));
      profile.artists = Object.fromEntries(artistEntries.slice(0, 140));
    }
    const trackEntries = Object.entries(profile.tracks);
    if (trackEntries.length > 260) {
      trackEntries.sort((a, b) => (b[1].lastTs || 0) - (a[1].lastTs || 0));
      profile.tracks = Object.fromEntries(trackEntries.slice(0, 220));
    }
    if (profile.recentSkips.length > 80) profile.recentSkips = profile.recentSkips.slice(0, 80);
    if (profile.recentPlays.length > 100) profile.recentPlays = profile.recentPlays.slice(0, 100);
  }

  /**
   * Records a user interaction signal into the taste profile.
   * Supported eventType values:
   *  - 'play_start'     : track started playing (light positive, reversed if early_skip follows)
   *  - 'play_engaged'   : listened >= 30s (moderate positive)
   *  - 'play_complete'  : listened >= 70% or >= 90s or natural end (strong positive)
   *  - 'early_skip'     : manually skipped < 20s (strong negative penalty + cooldown)
   *  - 'replay'         : replayed same track within 7 days (strong positive bonus)
   *  - 'like'           : hearted track (strongest explicit positive)
   *  - 'unlike'         : removed heart (reverses like)
   *  - 'playlist_add'   : added/saved to playlist (strong positive)
   *  - 'search_select'  : clicked directly from search/autocomplete (explicit intent)
   */
  function recordSignal(rawProfile, eventType, track, meta = {}, now = Date.now()) {
    const profile = ensureProfile(rawProfile, now);
    if (!track || typeof track !== 'object' || !track.title) return profile;

    const aKey = normalizeArtistKey(track.artist);
    const tKey = canonicalTrackKey(track);
    const gKey = inferGenreKey(track) || (meta && meta.genre && GENRE_META[meta.genre] ? meta.genre : '');
    if (!aKey && !tKey) return profile;

    const weights = {
      play_start:    { aPos: 0.35, aNeg: 0,    tDelta: 0.4,  gDelta: 0.2,  sig: 0.35 },
      play_engaged:  { aPos: 1.4,  aNeg: 0,    tDelta: 1.5,  gDelta: 0.8,  sig: 0.85 },
      play_complete: { aPos: 3.0,  aNeg: 0,    tDelta: 3.5,  gDelta: 1.5,  sig: 1.5  },
      replay:        { aPos: 2.0,  aNeg: 0,    tDelta: 2.5,  gDelta: 1.0,  sig: 1.0  },
      like:          { aPos: 4.0,  aNeg: 0,    tDelta: 5.0,  gDelta: 2.0,  sig: 2.0  },
      unlike:        { aPos: -2.2, aNeg: 0.5,  tDelta: -3.5, gDelta: -0.8, sig: 0    },
      playlist_add:  { aPos: 3.2,  aNeg: 0,    tDelta: 4.0,  gDelta: 1.5,  sig: 1.5  },
      search_select: { aPos: 1.8,  aNeg: 0,    tDelta: 2.0,  gDelta: 0.8,  sig: 1.0  },
      early_skip:    { aPos: -0.35,aNeg: 2.2,  tDelta: -3.8, gDelta: -0.6, sig: 0.2  }
    };
    const w = weights[eventType];
    if (!w) return profile;

    let isAutoReplay = false;
    if (tKey && (eventType === 'play_engaged' || eventType === 'play_complete')) {
      const prevTrack = profile.tracks[tKey];
      if (prevTrack && prevTrack.plays >= 1 && prevTrack.lastTs && (now - prevTrack.lastTs) > 60000 && (now - prevTrack.lastTs) <= REPLAY_WINDOW_MS) {
        isAutoReplay = true;
      }
    }

    // Update artist affinity with decay-on-write
    if (aKey) {
      let aRec = profile.artists[aKey];
      if (!aRec) {
        aRec = {
          name: primaryArtist(track.artist) || track.artist,
          score: 0,
          negScore: 0,
          plays: 0,
          completes: 0,
          skips: 0,
          likes: 0,
          lastTs: now,
          lastSkipTs: 0,
          sampleTrack: compactTrackSample(track)
        };
        profile.artists[aKey] = aRec;
      } else {
        aRec.score = decayValue(aRec.score, now - (aRec.lastTs || now), HALF_LIFE_POS_MS);
        aRec.negScore = decayValue(aRec.negScore || 0, now - (aRec.lastSkipTs || aRec.lastTs || now), HALF_LIFE_NEG_MS);
      }

      aRec.score = Math.max(0, aRec.score + w.aPos + (isAutoReplay ? 1.5 : 0));
      if (w.aNeg > 0) {
        aRec.negScore = (aRec.negScore || 0) + w.aNeg;
        aRec.lastSkipTs = now;
      } else if (w.aPos >= 2.0) {
        // Strong positive interaction clears old skip penalty for this artist
        aRec.negScore = Math.max(0, (aRec.negScore || 0) * 0.35);
      }

      if (eventType === 'play_start' || eventType === 'play_engaged' || eventType === 'play_complete') aRec.plays += 1;
      if (eventType === 'play_complete') aRec.completes += 1;
      if (eventType === 'early_skip') aRec.skips += 1;
      if (eventType === 'like') aRec.likes += 1;
      if (eventType === 'unlike') aRec.likes = Math.max(0, aRec.likes - 1);
      aRec.lastTs = now;
      if (trackCover(track)) {
        aRec.sampleTrack = compactTrackSample(track);
      }
    }

    // Update track affinity
    if (tKey) {
      let tRec = profile.tracks[tKey];
      if (!tRec) {
        tRec = {
          ...compactTrackSample(track),
          score: 0,
          plays: 0,
          completes: 0,
          skips: 0,
          liked: false,
          lastTs: now,
          lastSkipTs: 0
        };
        profile.tracks[tKey] = tRec;
      } else {
        tRec.score = decayValue(tRec.score, now - (tRec.lastTs || now), HALF_LIFE_POS_MS);
        if (!tRec.cover && trackCover(track)) tRec.cover = trackCover(track);
        if (!tRec.id && (track.resolvedYtId || track.id)) tRec.id = String(track.resolvedYtId || track.id);
      }

      tRec.score = Math.max(-10, Math.min(25, tRec.score + w.tDelta + (isAutoReplay ? 1.8 : 0)));
      if (eventType === 'play_engaged' || eventType === 'play_complete') tRec.plays += 1;
      if (eventType === 'play_complete') tRec.completes += 1;
      if (eventType === 'early_skip') {
        tRec.skips += 1;
        tRec.lastSkipTs = now;
      }
      if (eventType === 'like') tRec.liked = true;
      if (eventType === 'unlike') tRec.liked = false;
      tRec.lastTs = now;
    }

    // Update genre affinity
    if (gKey && GENRE_META[gKey]) {
      let gRec = profile.genres[gKey];
      if (!gRec) {
        gRec = { score: 0, count: 0, lastTs: now };
        profile.genres[gKey] = gRec;
      } else {
        gRec.score = decayValue(gRec.score, now - (gRec.lastTs || now), HALF_LIFE_POS_MS);
      }
      gRec.score = Math.max(0, gRec.score + w.gDelta);
      if (w.gDelta > 0) gRec.count += 1;
      gRec.lastTs = now;
    }

    // Maintain skip & play cooldown queues
    if (eventType === 'early_skip' && tKey) {
      profile.recentSkips = [{ key: tKey, artistKey: aKey, ts: now }, ...profile.recentSkips.filter((x) => x.key !== tKey)].slice(0, 80);
    } else if ((eventType === 'play_complete' || eventType === 'play_engaged' || eventType === 'like') && tKey) {
      profile.recentSkips = profile.recentSkips.filter((x) => x.key !== tKey);
      profile.recentPlays = [{ key: tKey, artistKey: aKey, ts: now }, ...profile.recentPlays.filter((x) => x.key !== tKey)].slice(0, 100);
    } else if (eventType === 'play_start' && tKey) {
      profile.recentPlays = [{ key: tKey, artistKey: aKey, ts: now }, ...profile.recentPlays.filter((x) => x.key !== tKey)].slice(0, 100);
    }

    profile.signalCount = Math.max(0, (Number(profile.signalCount) || 0) + w.sig + (isAutoReplay ? 0.5 : 0));
    profile.updatedAt = now;
    pruneProfile(profile);
    return profile;
  }

  /**
   * Computes user taste maturity stage and Exploration vs. Exploitation balance.
   */
  function getMaturityStage(rawProfile, externalCounts = {}, now = Date.now()) {
    const profile = ensureProfile(rawProfile, now);
    const positiveArtists = Object.values(profile.artists).filter((a) => getEffectiveArtistAffinity(a, now) >= 0.6).length;
    const histCount = Math.max(0, Number(externalCounts.historyCount) || 0);
    const likedCount = Math.max(0, Number(externalCounts.likedCount) || 0);
    const plTrackCount = Math.max(0, Number(externalCounts.playlistTrackCount) || 0);

    const effectiveSignals = Math.max(
      Number(profile.signalCount) || 0,
      histCount * 0.7 + likedCount * 1.5 + Math.min(12, plTrackCount * 0.25)
    );

    if (effectiveSignals < 1.5 && positiveArtists === 0) {
      return {
        stage: 'cold',
        effectiveSignals: Number(effectiveSignals.toFixed(2)),
        positiveArtists,
        exploreRatio: 1.0,
        exploitRatio: 0.0
      };
    }

    if (effectiveSignals < 12) {
      // Smooth linear ramp from 72% exploration -> 32% exploration as user listens
      const t = Math.max(0, Math.min(1, (effectiveSignals - 1.5) / 10.5));
      const exploreRatio = Number((0.72 - t * 0.40).toFixed(3));
      return {
        stage: 'warming',
        effectiveSignals: Number(effectiveSignals.toFixed(2)),
        positiveArtists,
        exploreRatio,
        exploitRatio: Number((1 - exploreRatio).toFixed(3))
      };
    }

    return {
      stage: 'personalized',
      effectiveSignals: Number(effectiveSignals.toFixed(2)),
      positiveArtists,
      exploreRatio: 0.25,
      exploitRatio: 0.75
    };
  }

  // Deterministic Mulberry32 PRNG for reproducible yet per-session unique shuffling
  function mulberry32(seed) {
    let a = (Number(seed) >>> 0) || 1337;
    return function nextRand() {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seededShuffle(items, seed = 1337) {
    const arr = Array.isArray(items) ? items.slice() : [];
    const rand = mulberry32(seed);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Builds rich, session-randomized multi-genre Cold-Start discovery shelves & 4 genre-distinct mixes
   * so brand-new users see diverse live music immediately (zero empty cards, zero personal leaks).
   */
  function buildColdStartDiscovery(discoveryByGenre, fallbackCatalog = [], opts = {}) {
    const seed = Number.isFinite(Number(opts.sessionSeed)) ? Number(opts.sessionSeed) : 1337;
    const limit = Math.max(12, Number(opts.limit) || 48);
    const byGenre = (discoveryByGenre && typeof discoveryByGenre === 'object') ? discoveryByGenre : {};

    const genreOrder = seededShuffle(Object.keys(GENRE_META), seed);
    const buckets = {};
    let totalBucketTracks = 0;

    for (let gi = 0; gi < genreOrder.length; gi++) {
      const gKey = genreOrder[gi];
      const raw = Array.isArray(byGenre[gKey]) ? byGenre[gKey] : [];
      const clean = raw
        .filter((t) => t && t.title && trackCover(t))
        .map((t) => (t.genre ? t : { ...t, genre: gKey }));
      if (clean.length > 0) {
        buckets[gKey] = seededShuffle(clean, seed + (gi + 1) * 97);
        totalBucketTracks += clean.length;
      }
    }

    const fallbackShuffled = seededShuffle(
      (Array.isArray(fallbackCatalog) ? fallbackCatalog : []).filter((t) => t && t.title && trackCover(t)),
      seed + 7919
    );

    // Round-robin interleave across shuffled genre buckets for maximum diversity
    const interleaved = [];
    const seenTrack = new Set();
    const seenCover = new Set();
    const artistCount = {};
    const activeGenreKeys = Object.keys(buckets);

    const tryPush = (t, maxArtist = 2) => {
      if (!t || !t.title) return false;
      const cov = trackCover(t).toLowerCase();
      if (!cov || /icon-512x512|icon-1024/i.test(cov)) return false;
      const ck = canonicalTrackKey(t);
      const ak = normalizeArtistKey(t.artist);
      if ((ck && seenTrack.has(ck)) || seenCover.has(cov)) return false;
      if (ak && (artistCount[ak] || 0) >= maxArtist) return false;
      // Avoid back-to-back same artist
      if (ak && interleaved.length > 0 && normalizeArtistKey(interleaved[interleaved.length - 1].artist) === ak) {
        return false;
      }
      if (ck) seenTrack.add(ck);
      seenCover.add(cov);
      if (ak) artistCount[ak] = (artistCount[ak] || 0) + 1;
      interleaved.push(t);
      return true;
    };

    if (activeGenreKeys.length > 0 && totalBucketTracks > 0) {
      const maxLen = Math.max(...activeGenreKeys.map((k) => buckets[k].length));
      for (let round = 0; round < maxLen && interleaved.length < limit; round++) {
        for (const gKey of activeGenreKeys) {
          const cand = buckets[gKey][round];
          if (cand) tryPush(cand, 2);
          if (interleaved.length >= limit) break;
        }
      }
    }

    // Pad with shuffled fallback catalog if needed
    for (const cand of fallbackShuffled) {
      if (interleaved.length >= limit) break;
      tryPush(cand, 2);
    }

    // Build 4 genre-distinct Discovery Mixes
    const mixes = [];
    const usedMixCovers = new Set();
    for (const gKey of activeGenreKeys) {
      if (mixes.length >= 4) break;
      const gList = buckets[gKey];
      if (!gList || gList.length < 3) continue;
      const lead = gList.find((t) => !usedMixCovers.has(trackCover(t).toLowerCase())) || gList[0];
      const cover = trackCover(lead);
      if (cover) usedMixCovers.add(cover.toLowerCase());
      const mixTracks = gList.slice(0, 12);
      const artists = Array.from(new Set(mixTracks.map((t) => primaryArtist(t.artist)).filter(Boolean))).slice(0, 3);
      const meta = GENRE_META[gKey] || { title: `Mix Eksplorasi ${mixes.length + 1}`, subtitle: 'Pilihan acak lintas genre' };
      mixes.push({
        id: `explore-mix-${gKey}`,
        title: meta.title,
        subtitle: artists.length ? artists.join(', ') : meta.subtitle,
        seedArtist: artists[0] || '',
        genre: gKey,
        isColdStart: true,
        cover,
        tracks: mixTracks
      });
    }

    // If fewer than 4 genre buckets had enough tracks, slice interleaved pool cleanly into remaining cards
    const genericTitles = [
      'Eksplorasi Acak #1',
      'Eksplorasi Acak #2',
      'Eksplorasi Acak #3',
      'Eksplorasi Acak #4'
    ];
    let sliceOffset = 0;
    while (mixes.length < 4 && interleaved.length >= 4) {
      const idx = mixes.length;
      const chunk = [];
      for (let k = 0; k < Math.min(10, interleaved.length); k++) {
        chunk.push(interleaved[(sliceOffset + k * 2) % interleaved.length]);
      }
      sliceOffset += 3;
      const lead = chunk.find((t) => !usedMixCovers.has(trackCover(t).toLowerCase())) || chunk[0];
      const cover = trackCover(lead);
      if (cover) usedMixCovers.add(cover.toLowerCase());
      const artists = Array.from(new Set(chunk.map((t) => primaryArtist(t.artist)).filter(Boolean))).slice(0, 3);
      mixes.push({
        id: `explore-mix-fallback-${idx + 1}`,
        title: genericTitles[idx] || `Eksplorasi ${idx + 1}`,
        subtitle: artists.join(', ') || 'Lintas genre pilihan acak',
        seedArtist: artists[0] || '',
        isColdStart: true,
        cover,
        tracks: chunk
      });
    }

    return {
      tracks: interleaved,
      mixes: mixes.slice(0, 4)
    };
  }

  /**
   * MMR / Diversity Re-Ranker combining personal affinity, recency decay,
   * early-skip cooldown suppression, exploration jitter, and artist spacing.
   */
  function rerankWithDiversity(candidates, rawProfile, opts = {}, now = Date.now()) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (list.length === 0) return [];
    const profile = ensureProfile(rawProfile, now);
    const limit = Math.max(1, Number(opts.limit) || 28);
    const maxPerArtist = Math.max(1, Number(opts.maxPerArtist) || 2);
    const minArtistGap = Math.max(1, Number(opts.minArtistGap) || 2);
    const excludeKeys = opts.excludeKeys instanceof Set ? opts.excludeKeys : new Set(Array.isArray(opts.excludeKeys) ? opts.excludeKeys : []);
    const stageInfo = getMaturityStage(profile, opts.externalCounts || {}, now);
    const exploreRatio = Number.isFinite(Number(opts.exploreRatio)) ? Number(opts.exploreRatio) : stageInfo.exploreRatio;
    const rand = mulberry32((profile.sessionSeed || 1337) + Math.floor(now / 60000));

    // Build cooldown sets from recent early skips
    const skippedTrackKeys = new Set();
    const skippedArtistCounts = {};
    for (const sk of profile.recentSkips) {
      if (!sk || !sk.ts) continue;
      if (now - sk.ts <= TRACK_SKIP_COOLDOWN_MS && sk.key) {
        skippedTrackKeys.add(sk.key);
      }
      if (now - sk.ts <= ARTIST_SKIP_COOLDOWN_MS && sk.artistKey) {
        skippedArtistCounts[sk.artistKey] = (skippedArtistCounts[sk.artistKey] || 0) + 1;
      }
    }

    const recentPlayKeys = new Set(
      profile.recentPlays.slice(0, 15).map((p) => p && p.key).filter(Boolean)
    );

    const deduped = [];
    const seenKeys = new Set();
    const seenIds = new Set();

    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t || typeof t !== 'object' || !t.title) continue;
      const ck = canonicalTrackKey(t);
      const idKey = t.id ? String(t.id).toLowerCase() : '';
      if (ck && (seenKeys.has(ck) || excludeKeys.has(ck))) continue;
      if (idKey && seenIds.has(idKey)) continue;
      // Drop actively cooled-down skipped tracks unless pool is tiny
      if (ck && skippedTrackKeys.has(ck) && !opts.allowSkipped) continue;

      if (ck) seenKeys.add(ck);
      if (idKey) seenIds.add(idKey);

      const ak = normalizeArtistKey(t.artist);
      const gk = inferGenreKey(t);
      const aRec = ak ? profile.artists[ak] : null;
      const gRec = gk ? profile.genres[gk] : null;
      const aAff = aRec ? getEffectiveArtistAffinity(aRec, now) : 0;
      const gAff = gRec ? getEffectiveGenreAffinity(gRec, now) : 0;

      // Base quality by recommendation source
      const src = String(t.source || '').toLowerCase();
      let sourceScore = 1.0;
      if (src === 'ytmix') sourceScore = 3.2;
      else if (src === 'related' || src === 'deezer') sourceScore = 2.4;
      else if (src === 'dzradio' || src === 'ytmusic') sourceScore = 1.8;
      else if (src === 'genre_discover') sourceScore = 1.5;

      // Exploit score (affinity) vs Explore score (freshness + jitter)
      const exploitScore = Math.max(-6, Math.min(12, aAff * 1.45 + gAff * 0.65));
      const isNovelArtist = !aRec || aRec.plays === 0;
      const exploreScore = (isNovelArtist ? 2.2 : 0.4) + rand() * 3.0;

      let score = sourceScore + (1 - exploreRatio) * exploitScore + exploreRatio * exploreScore;

      // Strong suppression for repeatedly early-skipped artists
      if (ak && (skippedArtistCounts[ak] || 0) >= 2 && aAff < 1.5) {
        score -= 8.0;
      } else if (aAff < -0.5) {
        score += aAff * 2.5;
      }

      // Mild cooldown penalty for tracks just played
      if (ck && recentPlayKeys.has(ck)) {
        score -= 3.5;
      }

      deduped.push({ track: t, ak, gk, score });
    }

    // Greedy MMR selection: pick best scoring remaining candidate respecting artist gap & cap
    const remaining = deduped.slice();
    const selected = [];
    const selectedArtistCount = {};
    const recentArtistWindow = [];

    while (remaining.length > 0 && selected.length < limit) {
      let bestIdx = -1;
      let bestEffScore = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        const count = cand.ak ? (selectedArtistCount[cand.ak] || 0) : 0;
        if (cand.ak && count >= maxPerArtist) continue;

        let eff = cand.score;
        if (cand.ak && recentArtistWindow.includes(cand.ak)) {
          eff -= 6.5; // strongly discourage back-to-back same artist
        }
        if (count > 0) {
          eff -= count * 1.6; // diminishing returns for duplicate artist
        }
        if (eff > bestEffScore) {
          bestEffScore = eff;
          bestIdx = i;
        }
      }

      if (bestIdx < 0) break;
      const chosen = remaining.splice(bestIdx, 1)[0];
      selected.push(chosen.track);
      if (chosen.ak) {
        selectedArtistCount[chosen.ak] = (selectedArtistCount[chosen.ak] || 0) + 1;
        recentArtistWindow.push(chosen.ak);
        if (recentArtistWindow.length > minArtistGap) recentArtistWindow.shift();
      }
    }

    return selected;
  }

  /**
   * Exports a compact, privacy-safe summary of local taste affinities for POST /api/vibe.
   */
  function exportForServer(rawProfile, externalContext = {}, now = Date.now()) {
    const profile = ensureProfile(rawProfile, now);
    const stageInfo = getMaturityStage(profile, {
      historyCount: Array.isArray(externalContext.history) ? externalContext.history.length : 0,
      likedCount: Array.isArray(externalContext.liked) ? externalContext.liked.length : 0,
      playlistTrackCount: Number(externalContext.playlistTrackCount) || 0
    }, now);

    const artistRanked = Object.entries(profile.artists)
      .map(([key, rec]) => ({
        key,
        name: rec.name,
        affinity: getEffectiveArtistAffinity(rec, now),
        skips: rec.skips || 0,
        completes: rec.completes || 0,
        sampleTrack: rec.sampleTrack || null
      }));

    const topArtists = artistRanked
      .filter((a) => a.affinity >= 0.6)
      .sort((a, b) => b.affinity - a.affinity)
      .slice(0, 8);

    const avoidArtists = artistRanked
      .filter((a) => a.affinity <= -1.0 || (a.skips >= 2 && a.completes === 0 && a.affinity < 0.3))
      .map((a) => a.name);

    const seedTracks = Object.values(profile.tracks)
      .map((t) => ({
        ...t,
        effScore: decayValue(t.score || 0, now - (t.lastTs || now), HALF_LIFE_POS_MS)
      }))
      .filter((t) => t.effScore >= 0.8 && t.title)
      .sort((a, b) => b.effScore - a.effScore)
      .slice(0, 10)
      .map((t) => ({
        id: t.id || '',
        title: t.title,
        artist: t.artist,
        platform: t.platform || 'ytmusic',
        weight: Math.max(1, Math.min(6, Number(t.effScore.toFixed(2))))
      }));

    const avoidKeys = [];
    for (const sk of profile.recentSkips) {
      if (sk && sk.ts && (now - sk.ts) <= TRACK_SKIP_COOLDOWN_MS && sk.key) {
        avoidKeys.push(sk.key);
      }
    }

    const preferredGenres = Object.entries(profile.genres)
      .map(([genre, rec]) => ({ genre, score: getEffectiveGenreAffinity(rec, now) }))
      .filter((g) => g.score >= 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((g) => g.genre);

    return {
      stage: stageInfo.stage,
      exploreRatio: stageInfo.exploreRatio,
      sessionSeed: profile.sessionSeed,
      topArtists: topArtists.map((a) => ({ name: a.name, score: Number(a.affinity.toFixed(2)) })),
      seedTracks,
      avoidArtists,
      avoidKeys,
      preferredGenres
    };
  }

  function getTopTasteArtists(rawProfile, limit = 4, now = Date.now()) {
    const profile = ensureProfile(rawProfile, now);
    return Object.values(profile.artists)
      .map((rec) => ({
        name: rec.name,
        affinity: getEffectiveArtistAffinity(rec, now),
        cover: (rec.sampleTrack && rec.sampleTrack.cover) || '',
        sampleTrack: rec.sampleTrack || null,
        plays: rec.plays || 0
      }))
      .filter((a) => a.affinity >= 0.8)
      .sort((a, b) => b.affinity - a.affinity)
      .slice(0, limit);
  }

  function loadProfile(storageObj, now = Date.now()) {
    try {
      const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (store) {
        const raw = store.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            return ensureProfile(parsed, now);
          }
        }
      }
    } catch (_) {}
    return createEmptyProfile(now);
  }

  function saveProfile(profile, storageObj) {
    try {
      const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (store && profile) {
        store.setItem(STORAGE_KEY, JSON.stringify(profile));
      }
    } catch (_) {}
  }

  /**
   * One-time non-destructive hydration for existing users who already have play history/likes
   * prior to TasteEngine introduction (brand-new users have empty arrays -> stays 100% cold!).
   */
  function bootstrapFromExistingActivity(rawProfile, { history = [], liked = [] } = {}, now = Date.now()) {
    const profile = ensureProfile(rawProfile, now);
    if (profile.signalCount > 0 || Object.keys(profile.artists).length > 0) return profile;
    const hist = Array.isArray(history) ? history.slice(0, 25) : [];
    const favs = Array.isArray(liked) ? liked.slice(0, 20) : [];
    for (const t of favs) {
      recordSignal(profile, 'like', t, {}, Number(t.playedAt) || now - 24 * 3600 * 1000);
    }
    for (const t of hist) {
      recordSignal(profile, 'play_engaged', t, {}, Number(t.playedAt) || now - 12 * 3600 * 1000);
    }
    return profile;
  }

  return {
    STORAGE_KEY,
    GENRE_META,
    HALF_LIFE_POS_MS,
    HALF_LIFE_NEG_MS,
    TRACK_SKIP_COOLDOWN_MS,
    createEmptyProfile,
    normalizeArtistKey,
    canonicalTrackKey,
    inferGenreKey,
    decayValue,
    getEffectiveArtistAffinity,
    recordSignal,
    getMaturityStage,
    seededShuffle,
    buildColdStartDiscovery,
    rerankWithDiversity,
    exportForServer,
    getTopTasteArtists,
    loadProfile,
    saveProfile,
    bootstrapFromExistingActivity
  };
});
