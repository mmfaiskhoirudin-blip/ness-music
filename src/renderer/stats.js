'use strict';

/**
 * Pure isomorphic listening statistics, 39-cover unique mosaic builder,
 * and history-driven 4 Daily Mixes generator for NESS Home (T5).
 * Works in Electron renderer (window.NessStats) and Node.js unit tests.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  } else {
    root.NessStats = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  function primaryArtistName(rawArtist) {
    const str = String(rawArtist || '').trim();
    if (!str) return '';
    return str.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim() || str;
  }

  function normKey(str) {
    return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function cleanSongTitleForKey(rawTitle) {
    return normKey(
      String(rawTitle || '')
        .replace(/\((?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\)/gi, '')
        .replace(/\[(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\]/gi, '')
    );
  }

  function canonicalSongKey(track) {
    if (!track || typeof track !== 'object') return '';
    const title = cleanSongTitleForKey(track.title);
    if (!title) return '';
    const artist = normKey(primaryArtistName(String(track.artist || '').replace(/\s*-\s*topic$/i, '')));
    return artist ? `song:${artist}|${title}` : `song:|${title}`;
  }

  function trackIdentity(track) {
    if (!track) return '';
    if (track.id) return `id:${String(track.id).toLowerCase()}`;
    return `ta:${normKey(track.artist)}|${normKey(track.title)}`;
  }

  function trackCoverUrl(track) {
    if (!track) return '';
    return String(track.cover || track.thumbnail || track.localThumbnail || '').trim();
  }

  /**
   * Computes 7-day listening statistics from a play history array.
   * Pure function: never reads Date.now() if `now` is provided.
   *
   * @param {Array<object>} history - Play events ({ id, title, artist, duration, cover, playedAt })
   * @param {number} [now] - Reference epoch timestamp in ms
   * @param {object} [options] - Optional { includeUntimed: boolean }
   * @returns {{ totalListenSec: number, trackCount: number, topArtist: object|null, topTrack: object|null, topArtists: Array<object> }}
   */
  function weeklyStats(history, now, options) {
    const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const includeUntimed = Boolean(options && options.includeUntimed);
    if (!Array.isArray(history) || history.length === 0) {
      return {
        totalListenSec: 0,
        trackCount: 0,
        topArtist: null,
        topTrack: null,
        topArtists: []
      };
    }

    const cutoff = refNow - WEEK_MS;
    const artistMap = new Map();
    const trackMap = new Map();
    let totalListenSec = 0;
    let trackCount = 0;

    for (const entry of history) {
      if (!entry || typeof entry !== 'object') continue;
      const rawTs = entry.playedAt ?? entry.timestamp ?? entry.ts;
      const hasTs = rawTs !== undefined && rawTs !== null && Number.isFinite(Number(rawTs));
      if (hasTs) {
        const ts = Number(rawTs);
        if (ts < cutoff || ts > refNow + 60000) continue;
      } else if (!includeUntimed) {
        continue;
      }

      const rawDur = Number(entry.duration);
      const durSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(rawDur, 7200) : 180;
      totalListenSec += durSec;
      trackCount += 1;

      const artistDisplay = primaryArtistName(entry.artist);
      if (artistDisplay) {
        const aKey = normKey(artistDisplay);
        let aRec = artistMap.get(aKey);
        if (!aRec) {
          aRec = {
            name: artistDisplay,
            plays: 0,
            totalSec: 0,
            cover: trackCoverUrl(entry),
            tracks: []
          };
          artistMap.set(aKey, aRec);
        }
        aRec.plays += 1;
        aRec.totalSec += durSec;
        if (!aRec.cover) aRec.cover = trackCoverUrl(entry);
        aRec.tracks.push(entry);
      }

      const titleDisplay = String(entry.title || '').trim();
      if (titleDisplay) {
        const tKey = canonicalSongKey(entry) || trackIdentity(entry);
        let tRec = trackMap.get(tKey);
        if (!tRec) {
          tRec = {
            id: entry.id || '',
            title: titleDisplay,
            artist: entry.artist || artistDisplay || 'Artis',
            cover: trackCoverUrl(entry),
            duration: durSec,
            plays: 0,
            totalSec: 0,
            track: entry
          };
          trackMap.set(tKey, tRec);
        }
        tRec.plays += 1;
        tRec.totalSec += durSec;
        if (!tRec.cover) tRec.cover = trackCoverUrl(entry);
      }
    }

    const sortedArtists = Array.from(artistMap.values()).sort((a, b) => {
      if (b.plays !== a.plays) return b.plays - a.plays;
      if (b.totalSec !== a.totalSec) return b.totalSec - a.totalSec;
      return a.name.localeCompare(b.name);
    });

    const sortedTracks = Array.from(trackMap.values()).sort((a, b) => {
      if (b.plays !== a.plays) return b.plays - a.plays;
      if (b.totalSec !== a.totalSec) return b.totalSec - a.totalSec;
      return a.title.localeCompare(b.title);
    });

    return {
      totalListenSec: Math.round(totalListenSec),
      trackCount,
      topArtist: sortedArtists[0]
        ? {
            name: sortedArtists[0].name,
            plays: sortedArtists[0].plays,
            totalSec: Math.round(sortedArtists[0].totalSec),
            cover: sortedArtists[0].cover
          }
        : null,
      topTrack: sortedTracks[0]
        ? {
            id: sortedTracks[0].id,
            title: sortedTracks[0].title,
            artist: sortedTracks[0].artist,
            cover: sortedTracks[0].cover,
            duration: sortedTracks[0].duration,
            plays: sortedTracks[0].plays,
            track: sortedTracks[0].track
          }
        : null,
      topArtists: sortedArtists.slice(0, 4).map((a) => ({
        name: a.name,
        plays: a.plays,
        totalSec: Math.round(a.totalSec),
        cover: a.cover,
        tracks: a.tracks
      }))
    };
  }

  function formatListenDuration(totalSec) {
    const sec = Math.max(0, Math.round(Number(totalSec) || 0));
    if (sec === 0) return '0 mnt';
    const totalMin = Math.max(1, Math.round(sec / 60));
    if (totalMin < 60) return `${totalMin} mnt`;
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return mins > 0 ? `${hours} jam ${mins} mnt` : `${hours} jam`;
  }

  /**
   * Builds a strictly deduplicated list of up to `limit` (default 39) tracks with unique covers
   * by scanning ordered track sources (history -> favorites/library -> user playlists -> catalog).
   */
  function buildUniqueMosaicTracks(sources, limit = 39) {
    const maxCount = Math.max(1, Number(limit) || 39);
    const result = [];
    const seenTrackKeys = new Set();
    const seenCovers = new Set();

    const listOfLists = Array.isArray(sources) ? sources : [];
    for (const source of listOfLists) {
      if (!Array.isArray(source)) continue;
      for (const track of source) {
        if (!track || typeof track !== 'object') continue;
        const cover = trackCoverUrl(track);
        if (!cover || /icon-512x512|icon-1024/i.test(cover)) continue;
        const tKey = trackIdentity(track);
        const cKey = cover.toLowerCase();
        if ((tKey && seenTrackKeys.has(tKey)) || seenCovers.has(cKey)) continue;
        if (tKey) seenTrackKeys.add(tKey);
        seenCovers.add(cKey);
        result.push(track);
        if (result.length >= maxCount) return result;
      }
    }
    return result;
  }

  /**
   * Builds 4 Daily Mixes seeded from top 4 artists in play history, falling back cleanly
   * to catalog/trending tracks when history has fewer than 4 distinct artists.
   */
  function buildHistoryDailyMixes(history, catalogTracks, now) {
    const catalog = Array.isArray(catalogTracks)
      ? catalogTracks.filter((t) => t && trackCoverUrl(t))
      : [];
    const hist = Array.isArray(history)
      ? history.filter((t) => t && trackCoverUrl(t))
      : [];

    // Use 7-day top artists first, then broaden to all-time history if < 4 artists
    const week = weeklyStats(hist, now, { includeUntimed: false });
    let topArtists = week.topArtists.slice();
    if (topArtists.length < 4 && hist.length > 0) {
      const allTime = weeklyStats(hist, now, { includeUntimed: true });
      const existingNames = new Set(topArtists.map((a) => normKey(a.name)));
      for (const a of allTime.topArtists) {
        if (!existingNames.has(normKey(a.name))) {
          existingNames.add(normKey(a.name));
          topArtists.push(a);
        }
        if (topArtists.length >= 4) break;
      }
    }

    const mixes = [];
    const usedArtistNames = new Set();
    const pool = [...hist, ...catalog];

    // Seed mixes from top history artists
    for (let i = 0; i < Math.min(4, topArtists.length); i++) {
      const artist = topArtists[i];
      const aKey = normKey(artist.name);
      usedArtistNames.add(aKey);

      const mixTracks = [];
      const seen = new Set();
      const pushUnique = (t) => {
        if (!t || !trackCoverUrl(t)) return;
        const k = trackIdentity(t);
        if (seen.has(k)) return;
        seen.add(k);
        mixTracks.push(t);
      };

      // Artist's own tracks first
      artist.tracks.forEach(pushUnique);
      pool.forEach((t) => {
        if (normKey(primaryArtistName(t.artist)) === aKey) pushUnique(t);
      });
      // Pad mix to up to 10 tracks with companion tracks from pool
      for (let j = 0; j < pool.length && mixTracks.length < 10; j++) {
        pushUnique(pool[(i * 3 + j) % pool.length]);
      }

      if (mixTracks.length === 0) continue;
      const companionArtists = Array.from(new Set(mixTracks.map((t) => primaryArtistName(t.artist)).filter(Boolean))).slice(0, 3);
      mixes.push({
        id: `daily-mix-${mixes.length + 1}`,
        title: `Mix Harian ${mixes.length + 1}`,
        subtitle: companionArtists.join(', ') || artist.name,
        seedArtist: artist.name,
        cover: artist.cover || trackCoverUrl(mixTracks[0]),
        tracks: mixTracks
      });
    }

    // Fallback mixes from catalog / trending when history has fewer than 4 artists
    const fallbackMoods = ['Trending Pilihan', 'Santai & Fokus', 'Indie & Synth', 'Eksplorasi Baru'];
    const usedCovers = new Set(mixes.map((m) => String(m.cover || '').toLowerCase()).filter(Boolean));
    let fallbackCursor = 0;
    while (mixes.length < 4 && catalog.length > 0) {
      const idx = mixes.length;
      const mixTracks = [];
      const seen = new Set();
      const targetLen = Math.min(10, catalog.length);

      // Prefer a lead track whose artist & cover haven't been used on an earlier Daily Mix card
      let leadIdx = -1;
      for (let probe = 0; probe < catalog.length; probe++) {
        const ci = (fallbackCursor + probe) % catalog.length;
        const cand = catalog[ci];
        const aKey = normKey(primaryArtistName(cand.artist));
        const cKey = trackCoverUrl(cand).toLowerCase();
        if ((!aKey || !usedArtistNames.has(aKey)) && (!cKey || !usedCovers.has(cKey))) {
          leadIdx = ci;
          break;
        }
      }
      if (leadIdx < 0) {
        for (let probe = 0; probe < catalog.length; probe++) {
          const ci = (fallbackCursor + probe) % catalog.length;
          const cKey = trackCoverUrl(catalog[ci]).toLowerCase();
          if (cKey && !usedCovers.has(cKey)) {
            leadIdx = ci;
            break;
          }
        }
      }
      if (leadIdx >= 0) {
        const lead = catalog[leadIdx];
        seen.add(trackIdentity(lead));
        mixTracks.push(lead);
        const aKey = normKey(primaryArtistName(lead.artist));
        if (aKey) usedArtistNames.add(aKey);
        const cKey = trackCoverUrl(lead).toLowerCase();
        if (cKey) usedCovers.add(cKey);
        fallbackCursor = (leadIdx + 1) % catalog.length;
      }

      for (let step = 0; step < catalog.length && mixTracks.length < targetLen; step++) {
        const cand = catalog[(fallbackCursor + step * 2) % catalog.length];
        const k = trackIdentity(cand);
        if (!seen.has(k)) {
          seen.add(k);
          mixTracks.push(cand);
        }
      }
      fallbackCursor = (fallbackCursor + 3) % catalog.length;
      if (mixTracks.length === 0) break;
      const artists = Array.from(new Set(mixTracks.map((t) => primaryArtistName(t.artist)).filter(Boolean))).slice(0, 3);
      mixes.push({
        id: `daily-mix-${idx + 1}`,
        title: `Mix Harian ${idx + 1}`,
        subtitle: artists.join(', ') || fallbackMoods[idx] || 'Mix Pilihan',
        seedArtist: artists[0] || '',
        cover: trackCoverUrl(mixTracks[0]),
        tracks: mixTracks
      });
    }

    return mixes.slice(0, 4);
  }

  /**
   * Builds 3 curated rows for the continuously moving alternating album wall:
   * - Row 1 (left): Playlist tracks
   * - Row 2 (right): Play history tracks
   * - Row 3 (left): Music suggestions / recommendations
   */
  function buildCuratedMarqueeRows(input, minPerRow = 14) {
    const opts = input && typeof input === 'object' ? input : {};
    const targetLen = Math.max(6, Number(minPerRow) || 14);
    const strictRows = Boolean(opts.strictRows);
    const maxPlaylistTracks = Math.max(targetLen, Number(opts.maxPlaylistTracks) || 500);
    const maxHistoryTracks = Math.max(targetLen, Number(opts.maxHistoryTracks) || 120);
    const maxSuggestionTracks = Math.max(targetLen, Number(opts.maxSuggestionTracks) || 48);
    const playlistPool = Array.isArray(opts.playlistTracks) ? opts.playlistTracks : [];
    const historyPool = Array.isArray(opts.historyTracks) ? opts.historyTracks : [];
    const suggestionPool = Array.isArray(opts.suggestionTracks) ? opts.suggestionTracks : [];
    const likedPool = Array.isArray(opts.likedTracks) ? opts.likedTracks : [];

    const collectUnique = (lists, excludeKeys = null, limit = targetLen, dedupeCovers = true) => {
      const out = [];
      const seenKeys = new Set();
      const seenCovers = new Set();
      for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const t of list) {
          if (!t || typeof t !== 'object') continue;
          const cover = trackCoverUrl(t);
          if (dedupeCovers && (!cover || /icon-512x512|icon-1024/i.test(cover))) continue;
          if (!dedupeCovers && (!t.title && !t.id && !cover)) continue;
          const tKey = trackIdentity(t) || (t.id ? `id:${String(t.id).toLowerCase()}` : '');
          const sKey = canonicalSongKey(t);
          const cKey = cover ? cover.toLowerCase() : '';
          if (excludeKeys && ((tKey && excludeKeys.has(tKey)) || (sKey && excludeKeys.has(sKey)))) continue;
          if ((tKey && seenKeys.has(tKey)) || (sKey && seenKeys.has(sKey))) continue;
          if (dedupeCovers && cKey && seenCovers.has(cKey)) continue;
          if (tKey) seenKeys.add(tKey);
          if (sKey) seenKeys.add(sKey);
          if (cKey) seenCovers.add(cKey);
          out.push(t);
          if (out.length >= limit) return out;
        }
      }
      return out;
    };

    if (strictRows) {
      const strictPlaylist = collectUnique([playlistPool], null, maxPlaylistTracks, false);
      const strictHistory = collectUnique([historyPool], null, maxHistoryTracks, false);
      const excludeFromSuggestions = new Set();
      const addTrackKeys = (setObj, t) => {
        const tk = trackIdentity(t);
        const sk = canonicalSongKey(t);
        if (tk) setObj.add(tk);
        if (sk) setObj.add(sk);
      };
      strictHistory.forEach((t) => addTrackKeys(excludeFromSuggestions, t));
      strictPlaylist.forEach((t) => addTrackKeys(excludeFromSuggestions, t));
      let strictSuggestions = collectUnique([suggestionPool], excludeFromSuggestions, maxSuggestionTracks, true);
      if (strictSuggestions.length === 0 && suggestionPool.length > 0) {
        const histOnlyExclude = new Set();
        strictHistory.slice(0, 30).forEach((t) => addTrackKeys(histOnlyExclude, t));
        strictSuggestions = collectUnique([suggestionPool], histOnlyExclude, maxSuggestionTracks, false);
      }

      return [
        {
          id: 'playlist',
          label: opts.playlistLabel || 'Playlist',
          dir: 'left',
          hasNativeData: strictPlaylist.length > 0,
          tracks: strictPlaylist
        },
        {
          id: 'history',
          label: 'Riwayat',
          dir: 'right',
          hasNativeData: strictHistory.length > 0,
          tracks: strictHistory
        },
        {
          id: 'suggestions',
          label: 'Saran Musik',
          dir: 'left',
          hasNativeData: strictSuggestions.length > 0,
          tracks: strictSuggestions
        }
      ];
    }

    const rotateList = (arr, shift) => {
      if (!Array.isArray(arr) || arr.length <= 1) return arr ? arr.slice() : [];
      const s = ((shift % arr.length) + arr.length) % arr.length;
      return arr.slice(s).concat(arr.slice(0, s));
    };

    const padRow = (primary, fallbacks, offset = 0) => {
      const filled = [];
      const seenKeys = new Set();
      const seenCovers = new Set();
      const pushIfFresh = (t) => {
        if (!t || typeof t !== 'object') return false;
        const cover = trackCoverUrl(t);
        if (!cover) return false;
        const tKey = trackIdentity(t);
        const cKey = cover.toLowerCase();
        if ((tKey && seenKeys.has(tKey)) || seenCovers.has(cKey)) return false;
        if (tKey) seenKeys.add(tKey);
        seenCovers.add(cKey);
        filled.push(t);
        return true;
      };

      // 1. Place the row's own native items first
      for (const item of primary) {
        if (filled.length >= targetLen) break;
        pushIfFresh(item);
      }
      // 2. If native items < targetLen (e.g. only 1-3 played songs so far), fill remaining slots with rotated unique fallback tracks instead of repeating 1 cover 14x!
      if (filled.length < targetLen) {
        const extraPool = rotateList(collectUnique(fallbacks, null, targetLen * 3), offset);
        for (const item of extraPool) {
          if (filled.length >= targetLen) break;
          pushIfFresh(item);
        }
      }
      if (filled.length === 0) return [];
      // 3. Only repeat cyclically if the entire combined catalog is smaller than targetLen
      const baseLen = filled.length;
      let cursor = 0;
      while (filled.length < targetLen) {
        filled.push(filled[cursor % baseLen]);
        cursor += 1;
      }
      return filled;
    };

    const row1Unique = collectUnique([playlistPool, likedPool], null, targetLen);
    const row1Keys = new Set(row1Unique.map((t) => trackIdentity(t)).filter(Boolean));
    const row2Unique = collectUnique([historyPool], null, targetLen);
    const row3Fresh = collectUnique([suggestionPool], row1Keys, targetLen);
    const row3Unique = row3Fresh.length >= 4
      ? row3Fresh
      : collectUnique([suggestionPool, likedPool, playlistPool], null, targetLen);

    return [
      {
        id: 'playlist',
        label: 'Playlist',
        dir: 'left',
        hasNativeData: playlistPool.length > 0,
        tracks: padRow(row1Unique, [likedPool, suggestionPool, historyPool], 5)
      },
      {
        id: 'history',
        label: 'Riwayat',
        dir: 'right',
        hasNativeData: historyPool.length > 0,
        tracks: padRow(row2Unique, [likedPool, playlistPool, suggestionPool], 10)
      },
      {
        id: 'suggestions',
        label: 'Saran Musik',
        dir: 'left',
        hasNativeData: suggestionPool.length > 0,
        tracks: padRow(row3Unique, [suggestionPool, playlistPool, historyPool], 0)
      }
    ];
  }

  return {
    WEEK_MS,
    weeklyStats,
    formatListenDuration,
    buildUniqueMosaicTracks,
    buildCuratedMarqueeRows,
    buildHistoryDailyMixes
  };
});
