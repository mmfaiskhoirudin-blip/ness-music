'use strict';
const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createLyricsServiceRoutes(ctx = {}, importers = {}) {
  const deps = Object.assign({}, ctx, importers);
  const {
    getActivePort,
    CUSTOM_LYRICS_DIR,
    LYRICS_DIR,
    resolveDownloadDir,
    streamMatcher,
    lyricsAligner,
    logger,
    fetch,
    MAX_BODY_BYTES,
    isSafeMediaUrl,
    lyricsCache,
    cleanTrackId,
    findCachedFile,
    safeJsonParse,
    extractYtIdFromAny,
    foldHomoglyphs,
    httpGetJson,
    directYoutubeSearch,
    fetchSoundCloudSearch,
    ytmusicSearch,
    scoreImportedCandidate,
    normalizeSpotifyEntityId,
    fetchSpotifyTrackEmbedMeta,
    fetchHtmlWithRedirects
  } = deps;

  function extractSpeedVariantKind(str) {
    const s = foldHomoglyphs(String(str || '')).toLowerCase();
    if (!s) return '';
    if (/\bnightcore\b/.test(s)) return 'nightcore';
    if (/\b(?:sped\s*up|speed\s*up)\b/.test(s)) return 'sped_up';
    if (/\b(?:slowed|daycore)\b/.test(s)) return 'slowed';
    return '';
  }

  function sanitizeForLyrics(title, artist, keepVariant = false) {
    let rawT = foldHomoglyphs(String(title || ''));
    if (!keepVariant) {
      rawT = rawT
        .replace(/[\(\[][^)\]]*\b(?:slowed|reverbed|reverb|sped\s*up|speed\s*up|nightcore|daycore)\b[^)\]]*[\)\]]/gi, ' ')
        .replace(/(?:\s*[-–—/|]\s*|\s+)\b(?:ultra\s+|super\s+)?(?:slowed(?:\s*(?:&|\+|and)\s*reverb(?:ed)?)?|reverb(?:ed)?|sped\s*up|speed\s*up|nightcore|daycore)(?:\s+(?:version|ver\.?|edit|mix|audio))?\b/gi, ' ');
    }
    let cleanTitle = rawT
      .replace(/\s*[|｜]\s*.*$/, ' ')
      .replace(/\s*[\(\[][^)\]]*(?:feat\.?|ft\.?|featuring|with|prod\.?|official|video|audio|lyrics?|visualizer|hd|hq|4k|remaster(?:ed)?|explicit|clean|original\s*version)[^)\]]*[\)\]]/gi, ' ')
      .replace(/\s+\b(?:feat\.?|ft\.?|featuring)\s+.*$/i, ' ')
      .replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?(?:\s+\d{4})?|single\s+version|album\s+version|original\s+version|radio\s+edit).*$/i, ' ')
      .replace(/official\s*(music)?\s*video|official\s*audio|lyrics|hd|4k|remastered|visualizer|clip\s*officiel|video\s*clip/gi, ' ');
    // Strip non-musical noise brackets while preserving meaningful edition tags like (6arelyhuman Remix) or (Twin Ver.)
    cleanTitle = cleanTitle.replace(/[\(\[]([^)\]]*)[\)\]]/g, (full, inner) => {
      if (/\b(?:remix|mix|vip|acoustic|live|twin\s*ver|version|edit|slowed|reverb(?:ed)?|sped\s*up|speed\s*up|nightcore|daycore)\b/i.test(inner)) {
        return ' ' + inner + ' ';
      }
      return ' ';
    });
    cleanTitle = cleanTitle
      .replace(/_/g, ' ')
      .replace(/[^\p{L}\p{N}\s.']/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    let primaryRawArtist = foldHomoglyphs(String(artist || ''))
      .replace(/^@+/, '')
      .replace(/_/g, ' ')
      .replace(/\[.*?\]|\(.*?\)/g, ' ')
      .replace(/\s*-\s*topic\b|\bvevo\b|\brecords\b|\bofficial\b/gi, ' ')
      .split(/[,;&\/]|(?:\s+\b(?:feat\.?|ft\.?|featuring|with)\b\s+)/i)[0] || '';

    let cleanArtist = primaryRawArtist
      .replace(/[^\p{L}\p{N}\s.']/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Strip parenthesized artist echo from title such as "Cupid - Twin Ver. (FIFTY FIFTY)"
    if (cleanArtist && cleanTitle.toLowerCase().endsWith(' ' + cleanArtist.toLowerCase())) {
      const trimmed = cleanTitle.slice(0, cleanTitle.length - cleanArtist.length).trim();
      if (trimmed.length >= 2) cleanTitle = trimmed;
    }

    return { cleanTitle, cleanArtist };
  }

  function logNetworkFailure(targetUrl) {
    try {
      const u = new URL(targetUrl);
      logger.log('warn', `${u.host}${u.pathname}`);
    } catch (_) {}
  }

  function decodeUtf8Chunks(chunks) {
    return Buffer.concat(chunks).toString('utf8');
  }

  function hasBrokenLyricText(text) {
    return typeof text === 'string' && text.includes('\uFFFD');
  }

  function hasWrongScriptLyrics(reqTitle, reqArtist, lyricsText) {
    if (typeof lyricsText !== 'string' || !lyricsText.trim()) return false;
    const meta = foldHomoglyphs(`${reqTitle || ''} ${reqArtist || ''}`).trim();
    const metaLetters = (meta.match(/\p{L}/gu) || []);
    if (metaLetters.length < 3) return false;
    const metaLatin = (meta.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
    // Only guard when requested track title+artist is predominantly Latin script
    if (metaLatin / metaLetters.length < 0.85) return false;

    const clean = lyricsText.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '');
    const letters = (clean.match(/\p{L}/gu) || []);
    if (letters.length < 24) return false;

    // J-Pop / Anime / City Pop and K-Pop tracks routinely have Romanized/English artist & song names
    // (e.g. "Creepy Nuts - Bling-Bang-Bang-Born", "YOASOBI - Idol", "NewJeans - Ditto") while lyrics are in Japanese Kana/Kanji or Korean Hangul
    const kanaCount = (clean.match(/[\u3040-\u30FF]/g) || []).length;
    const hangulCount = (clean.match(/[\uAC00-\uD7AF]/g) || []).length;
    if (kanaCount >= 3 || hangulCount >= 3) return false;

    // Reject Russian/Cyrillic, Indian (Devanagari/Bengali/Tamil/Telugu/etc.), Arabic, or pure non-Kana Hanzi mismatches on Latin tracks
    const foreign = (clean.match(/[\u0400-\u04FF\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF]/g) || []).length;
    return (foreign / letters.length) > 0.35;
  }

  function isInstrumentalOrBreakcore(title, artist) {
    return /\b(?:instrumental|breakcore|type\s+beat|backing\s+track|minus\s+one|minusovka|минусовка|karaoke\s+version|karaoke\s+mix)\b/i.test(`${title || ''} ${artist || ''}`);
  }

  function normalizeLyricMeta(str) {
    return foldHomoglyphs(String(str || ''))
      .toLowerCase()
      .replace(/\s*-\s*topic$/i, '')
      .replace(/\s*[|｜]\s*.*$/, ' ')
      .replace(/\s*[\(\[][^)\]]*(?:official\s*(?:music\s*)?(?:audio|video)|lyric\s*video|lyrics?|visualizer|hd|hq|4k|feat\.?|ft\.?|featuring|with|prod\.?|remaster(?:ed)?|explicit|clean|original\s*version)[^)\]]*[\)\]]/gi, ' ')
      .replace(/\s+\b(?:feat\.?|ft\.?|featuring)\s+.*$/i, ' ')
      .replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?(?:\s+\d{4})?|single\s+version|album\s+version|original\s+version|radio\s+edit)\b.*$/i, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeBaseLyricTitle(title, artist = '') {
    let s = foldHomoglyphs(String(title || ''));
    const primaryA = normalizeLyricMeta(String(artist || '').split(/[,;&\/]/)[0] || '');
    if (primaryA) {
      s = s.replace(/[\(\[]([^)\]]+)[\)\]]/g, (full, inner) => (
        normalizeLyricMeta(inner) === primaryA ? ' ' : full
      ));
    }
    s = s
      .replace(/[\(\[][^)\]]*\b(?:slowed|reverbed|reverb|sped\s*up|speed\s*up|nightcore|daycore)\b[^)\]]*[\)\]]/gi, ' ')
      .replace(/(?:\s*[-–—/|]\s*|\s+)\b(?:ultra\s+|super\s+)?(?:slowed(?:\s*(?:&|\+|and)\s*reverb(?:ed)?)?|reverb(?:ed)?|sped\s*up|speed\s*up|nightcore|daycore)(?:\s+(?:version|ver\.?|edit|mix|audio))?\b/gi, ' ');
    return normalizeLyricMeta(s);
  }

  function splitNormalizedArtists(artistStr) {
    const cleaned = foldHomoglyphs(String(artistStr || ''))
      .replace(/\s*-\s*topic\b|\bvevo\b/gi, ' ');
    const parts = cleaned
      .split(/[,;&\/×+]|\s+\b(?:feat\.?|ft\.?|featuring|with|x|vs\.?)\b\s+/i)
      .map(p => normalizeLyricMeta(p))
      .filter(Boolean);
    const full = normalizeLyricMeta(cleaned);
    if (full && !parts.includes(full)) parts.unshift(full);
    return parts;
  }

  function doLyricArtistsMatch(reqArtist, candArtist) {
    const rParts = splitNormalizedArtists(reqArtist);
    const cParts = splitNormalizedArtists(candArtist);
    if (!rParts.length || !cParts.length) return false;
    for (const r of rParts) {
      const rCompact = r.replace(/\s+/g, '');
      for (const c of cParts) {
        if (r === c) return true;
        const cCompact = c.replace(/\s+/g, '');
        if (rCompact.length >= 3 && rCompact === cCompact) return true;
      }
    }
    return false;
  }

  function isStrictLyricMatch(reqTitle, reqArtist, candTitle, candArtist, allowVariantFallback = false) {
    if (isInstrumentalOrBreakcore(reqTitle, reqArtist) || isInstrumentalOrBreakcore(candTitle, candArtist)) {
      return false;
    }
    const candCombined = foldHomoglyphs(`${candTitle || ''} ${candArtist || ''}`);
    const reqCombined = foldHomoglyphs(`${reqTitle || ''} ${reqArtist || ''}`);
    if (/\b(?:as\s+performed\s+by|performed\s+by|made\s+famous\s+by|tribute\s+to|karaoke)\b/i.test(candCombined) &&
        !/\b(?:performed\s+by|tribute\s+to|karaoke)\b/i.test(reqCombined)) {
      return false;
    }

    const reqVar = extractSpeedVariantKind(reqTitle);
    const candVar = extractSpeedVariantKind(candTitle);
    if (!allowVariantFallback) {
      if (reqVar !== candVar) return false;
    } else {
      if (candVar && candVar !== reqVar) return false;
    }

    const t1 = normalizeBaseLyricTitle(reqTitle, reqArtist);
    let t2 = normalizeBaseLyricTitle(candTitle, candArtist);
    if (!t1 || !t2) return false;

    const artistsMatch = doLyricArtistsMatch(reqArtist, candArtist);
    if (!artistsMatch) return false;

    // Handle LRCLIB entries formatted as "Artist - Title" (e.g. "Tame Impala - Let It Happen")
    if (t2 !== t1) {
      for (const aPart of splitNormalizedArtists(candArtist)) {
        if (aPart && t2.startsWith(aPart + ' ')) {
          const stripped = t2.slice(aPart.length).trim();
          if (stripped === t1) {
            t2 = stripped;
            break;
          }
        }
      }
    }
    if (t1 === t2) return true;
    // Handle "Twin Ver" vs "Twin Version" and YouTube uploader singular/plural typos (e.g. "Love potion" vs "Love Potions", "Tumblr Girl" vs "Tumblr Girls") when artist already matches
    const normLoose = (s) => s
      .replace(/\bver\b/g, 'version')
      .replace(/\b(\p{L}{4,})s\b/gu, '$1');
    return normLoose(t1) === normLoose(t2);
  }

  function getSyncedLyricsTimingBounds(lyricsText) {
    if (typeof lyricsText !== 'string' || !lyricsText) {
      return { firstVocalTs: 0, lastVocalTs: 0, maxTagTs: 0 };
    }
    let firstVocalTs = Infinity;
    let lastVocalTs = 0;
    let maxTagTs = 0;
    const tagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const rawLine of lyricsText.split(/\r?\n/)) {
      tagRe.lastIndex = 0;
      const times = [];
      let m;
      while ((m = tagRe.exec(rawLine)) !== null) {
        const min = parseInt(m[1], 10) || 0;
        const sec = parseInt(m[2], 10) || 0;
        const fracRaw = m[3] || '0';
        const frac = parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10) / 1000;
        const ts = min * 60 + sec + frac;
        times.push(ts);
        if (ts > maxTagTs) maxTagTs = ts;
      }
      const cleanTxt = rawLine.replace(tagRe, '').trim();
      if (cleanTxt && times.length > 0) {
        for (const ts of times) {
          if (ts < firstVocalTs) firstVocalTs = ts;
          if (ts > lastVocalTs) lastVocalTs = ts;
        }
      }
    }
    return {
      firstVocalTs: Number.isFinite(firstVocalTs) ? firstVocalTs : 0,
      lastVocalTs,
      maxTagTs
    };
  }

  function getSyncedLyricsLastTimestamp(lyricsText) {
    const b = getSyncedLyricsTimingBounds(lyricsText);
    return b.lastVocalTs || b.maxTagTs;
  }

  function isDurationMismatchedSyncedLyrics(lyricsText, targetDuration) {
    const dur = Number(targetDuration) || 0;
    if (dur <= 20) return false;
    const lastTs = getSyncedLyricsLastTimestamp(lyricsText);
    if (lastTs <= 0) return false;
    if (lastTs > dur + 8) return true;
    // Allow songs with long instrumental outros (e.g. Mr.Kitty - After Dark ends vocals at 148s / 259s = 57%)
    // while still blocking short 15-35s snippet LRC uploads
    if (dur > 60 && lastTs < Math.min(40, dur * 0.28)) return true;
    return false;
  }

  const lastLrclibMatchedMeta = new Map();

  function makeLrclibDurationKey(title, artist, targetDuration = 0) {
    return `${String(artist || '').trim().toLowerCase()}|${String(title || '').trim().toLowerCase()}|${Math.round(Number(targetDuration) || 0)}`;
  }

  function recordLrclibMatchedDuration(title, artist, targetDuration, matchedDuration, isVariantFallback = false) {
    const durVal = Math.round(Number(matchedDuration) || 0);
    if (durVal <= 0) return;
    const k = makeLrclibDurationKey(title, artist, targetDuration);
    if (lastLrclibMatchedMeta.size > 400) lastLrclibMatchedMeta.clear();
    lastLrclibMatchedMeta.set(k, { duration: durVal, isVariantFallback: Boolean(isVariantFallback) });
  }

  function pickBestLrcLibCandidate(list, title, artist, targetDuration = 0, opts = {}) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const allowVariantFallback = Boolean(opts && opts.allowVariantFallback);
    const dur = Number(targetDuration) || 0;
    const reqVar = extractSpeedVariantKind(title);
    const strict = list.filter(item => {
      if (!item) return false;
      const cTitle = item.trackName || item.title || item.name;
      const cArtist = item.artistName || item.artist;
      if (!isStrictLyricMatch(title, artist, cTitle, cArtist, allowVariantFallback)) return false;
      if (allowVariantFallback && reqVar && dur > 30) {
        const cDur = Number(item.duration) || 0;
        const cVar = extractSpeedVariantKind(cTitle);
        if (!cVar && cDur > 20) {
          if (reqVar === 'slowed' && !(cDur < dur * 0.97 && cDur >= dur * 0.58)) return false;
          if ((reqVar === 'sped_up' || reqVar === 'nightcore') && !(cDur > dur * 1.03 && cDur <= dur * 1.58)) return false;
        }
      }
      return true;
    });
    if (strict.length === 0) return null;

    const hasSyncedFn = (item) => Boolean(item && item.syncedLyrics && /\[\d{2}:\d{2}/.test(item.syncedLyrics));
    let candidates = strict;
    if (!allowVariantFallback && dur > 20) {
      const within6Synced = strict.filter(item => {
        if (!hasSyncedFn(item)) return false;
        const cDur = Number(item.duration) || 0;
        if (cDur <= 20 || Math.abs(cDur - dur) > 6) return false;
        const b = getSyncedLyricsTimingBounds(item.syncedLyrics);
        return b.maxTagTs <= cDur + 1.5;
      });
      if (within6Synced.length > 0) {
        candidates = within6Synced;
      }
    }

    const reqCombinedLower = foldHomoglyphs(`${title || ''} ${artist || ''}`).toLowerCase();
    const syncedStrictDurs = allowVariantFallback
      ? strict.filter((it) => hasSyncedFn(it) && Number(it.duration) > 20).map((it) => Number(it.duration))
      : [];
    const scoreItem = (item) => {
      let score = 0;
      const hasSynced = hasSyncedFn(item);
      const cDur = Number(item.duration) || 0;
      if (hasSynced) score += 10000;
      else if (item.plainLyrics) score += 100;

      // Penalize candidates from remix/sped-up/slowed albums or YouTube MV/Lyrics scraper rips when requesting studio track
      const albumLower = foldHomoglyphs(String(item.albumName || item.album || '')).toLowerCase();
      const candTitleLower = foldHomoglyphs(String(item.trackName || item.title || item.name || '')).toLowerCase();
      const wantsMv = /\b(?:official\s*(?:music\s*)?video|music\s*video|\bmv\b)\b/.test(reqCombinedLower);
      if (albumLower) {
        if (/\bremix\b/.test(albumLower) && !/\bremix\b/.test(reqCombinedLower)) score -= 800;
        if (/\bslowed\b/.test(albumLower) && !reqVar && !/\bslowed\b/.test(reqCombinedLower)) score -= 800;
        if (/\b(?:sped\s*up|speed\s*up|nightcore)\b/.test(albumLower) && !reqVar) score -= 800;
      }
      if (!wantsMv && /\b(?:official\s*(?:music\s*)?video|music\s*video|\bmv\b|lyric\s*video|lyrics\s*video)\b/.test(`${candTitleLower} ${albumLower}`)) {
        score -= 420;
      }
      // Penalize YouTube-scraped "Artist - Title" rows whose albumName literally mirrors the YouTube title
      if (!wantsMv && albumLower && candTitleLower && albumLower === candTitleLower && candTitleLower.includes(' - ')) {
        score -= 180;
      }

      if (hasSynced) {
        const bounds = getSyncedLyricsTimingBounds(item.syncedLyrics);
        const lastTs = bounds.lastVocalTs || bounds.maxTagTs;
        // Detect truncated/spoofed cand.duration where LRC tags extend past cand.duration itself (e.g. dur=192s with [03:16.79])
        if (cDur > 20 && bounds.maxTagTs > cDur + 1.5) {
          score -= 1800;
        }
        // On 1x variant fallback (e.g. d4vd - Here With Me slowed), prefer the consensus studio release duration (242s)
        // over lone trimmed MV/radio rips (221s) whose shorter tail artificially inflates lastTs/cDur coverage
        if (allowVariantFallback && cDur > 20 && syncedStrictDurs.length >= 2) {
          const peers = syncedStrictDurs.filter((d) => Math.abs(d - cDur) <= 2.5).length;
          score += Math.min(6, Math.max(0, peers - 1)) * 45;
        }
        const refDur = (!allowVariantFallback && dur > 20) ? dur : cDur;
        if (refDur > 20) {
          if (isDurationMismatchedSyncedLyrics(item.syncedLyrics, refDur)) {
            score -= 2200;
          } else {
            const cov = Math.min(0.96, lastTs / refDur);
            score += Math.round(cov * 360);
            if (!allowVariantFallback && reqVar === 'slowed' && lastTs / refDur < 0.82) {
              score -= 1100;
            }
          }
        }
      }

      if (!allowVariantFallback && dur > 20 && cDur > 20) {
        const diff = Math.abs(cDur - dur);
        score -= diff * 40;
      }
      return score;
    };

    candidates.sort((a, b) => scoreItem(b) - scoreItem(a));
    const best = candidates[0] || null;
    if (best && hasSyncedFn(best)) {
      // Compute canonical timing cluster duration across identical LRC uploads so copy-pasted 208s LRCs uploaded under dur=215s still report 208s
      const bBounds = getSyncedLyricsTimingBounds(best.syncedLyrics);
      if (bBounds.lastVocalTs > 20) {
        const clusterDurs = strict
          .filter(it => {
            if (!hasSyncedFn(it)) return false;
            const d = Number(it.duration) || 0;
            if (d <= 20) return false;
            const ib = getSyncedLyricsTimingBounds(it.syncedLyrics);
            if (ib.maxTagTs > d + 1.5) return false;
            return Math.abs(ib.firstVocalTs - bBounds.firstVocalTs) <= 0.45 && Math.abs(ib.lastVocalTs - bBounds.lastVocalTs) <= 0.65;
          })
          .map(it => Number(it.duration))
          .sort((x, y) => x - y);
        if (clusterDurs.length >= 3) {
          best._canonicalDuration = clusterDurs[Math.floor(clusterDurs.length / 2)];
        }
      }
    }
    return best;
  }

  function fetchLrclibJson(targetUrl) {
    return new Promise((resolve) => {
      const req = https.get(targetUrl, { headers: { 'User-Agent': 'devsize/2.0' }, timeout: 8000 }, (res) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try {
            resolve(JSON.parse(decodeUtf8Chunks(chunks)));
          } catch (_) {
            resolve(null);
          }
        });
      });
      req.on('timeout', () => { req.destroy(); logNetworkFailure(targetUrl); resolve(null); });
      req.on('error', () => { logNetworkFailure(targetUrl); resolve(null); });
    });
  }

  async function fetchLyricsDirect(title, artist, targetDuration = 0) {
    if (isInstrumentalOrBreakcore(title, artist)) {
      return { instrumental: true, syncedLyrics: '', plainLyrics: '' };
    }
    const dur = Math.round(Number(targetDuration) || 0);
    const reqVar = extractSpeedVariantKind(title);
    const { cleanTitle: baseCleanTitle, cleanArtist } = sanitizeForLyrics(title, artist, false);
    const { cleanTitle: varCleanTitle } = sanitizeForLyrics(title, artist, true);

    // Extract embedded "Artist - Title" when YouTube/SoundCloud uploaders put the real artist inside the track title
    // (e.g. "(OFFICIAL AUDIO) BJ Lips - Love Potions | Original Version" uploaded by channel "luca.v")
    let embeddedPair = null;
    const preCleanedForDash = foldHomoglyphs(String(title || ''))
      .replace(/\s*[|｜]\s*.*$/, ' ')
      .replace(/^\s*(?:[\(\[][^)\]]*(?:official|audio|video|lyrics?|hd|hq|4k|visualizer)[^)\]]*[\)\]]\s*)+/i, '')
      .trim();
    const dashMatch = preCleanedForDash.match(/^(.{2,42}?)(?:\s+[-\u2013\u2014]\s*|\s*[-\u2013\u2014]\s+)(.{2,})$/);
    if (dashMatch) {
      const lhs = dashMatch[1].replace(/^@+/, '').replace(/_/g, ' ').trim();
      const rhs = dashMatch[2].trim();
      if (lhs.length >= 2 && !/^(?:twin\s+ver|remaster|single|album|original\s+version|radio|live|slowed|sped|speed|nightcore|feat|ft|part|pt\.?|vol\.?|act\s)/i.test(rhs)) {
        embeddedPair = { artist: lhs, title: rhs };
      }
    }

    // Stage A: Strict match (exact variant if variant song, or exact studio track)
    const getTitle = reqVar ? varCleanTitle : baseCleanTitle;
    const durParam = dur > 20 ? `&duration=${dur}` : '';
    const directUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(getTitle)}&artist_name=${encodeURIComponent(cleanArtist)}${durParam}`;
    const directParsed = await fetchLrclibJson(directUrl);

    // For normal non-variant songs, if /api/get returns an exact synced match within ±3s, return fast!
    if (!reqVar && directParsed && isStrictLyricMatch(title, artist, directParsed.trackName || directParsed.title || directParsed.name, directParsed.artistName || directParsed.artist, false)) {
      if (directParsed.instrumental) return { instrumental: true, syncedLyrics: '', plainLyrics: '' };
      const candDur = Number(directParsed.duration) || 0;
      const durMatches = dur <= 20 || (candDur > 20 && Math.abs(candDur - dur) <= 3 && !isDurationMismatchedSyncedLyrics(directParsed.syncedLyrics, dur));
      if (directParsed.syncedLyrics && durMatches) {
        recordLrclibMatchedDuration(title, artist, dur, candDur, false);
        return directParsed.syncedLyrics;
      }
    }

    // Run /api/search so variant songs compare all candidates (avoiding poisoned 1x-pasted /api/get entries) and multi-artist / punctuation titles (Mr.Kitty, Starboy feat. Daft Punk) resolve reliably
    const searchQueryA = `${cleanArtist} ${reqVar ? varCleanTitle : baseCleanTitle}`.trim();
    const listA = await fetchLrclibJson(`https://lrclib.net/api/search?q=${encodeURIComponent(searchQueryA)}`);
    const poolA = Array.isArray(listA) ? listA.slice() : [];
    if (directParsed && typeof directParsed === 'object' && !Array.isArray(directParsed)) {
      poolA.unshift(directParsed);
    }

    const matchedA = pickBestLrcLibCandidate(poolA, title, artist, dur, { allowVariantFallback: false });
    if (matchedA) {
      if (matchedA.instrumental) return { instrumental: true, syncedLyrics: '', plainLyrics: '' };
      const hasSyncedA = Boolean(matchedA.syncedLyrics && /\[\d{2}:\d{2}/.test(matchedA.syncedLyrics));
      const lastTsA = hasSyncedA ? getSyncedLyricsLastTimestamp(matchedA.syncedLyrics) : 0;
      const effMatchedDurA = Number(matchedA._canonicalDuration || matchedA.duration) || 0;
      const isPoisonedSlowedA = reqVar === 'slowed' && dur > 30 && hasSyncedA && (lastTsA / Math.max(dur, effMatchedDurA || dur) < 0.78 || Math.abs(effMatchedDurA - dur) > 18);
      if (hasSyncedA && !isPoisonedSlowedA) {
        recordLrclibMatchedDuration(title, artist, dur, effMatchedDurA, false);
        return matchedA.syncedLyrics;
      }
      if (!reqVar && (matchedA.syncedLyrics || matchedA.plainLyrics)) {
        recordLrclibMatchedDuration(title, artist, dur, effMatchedDurA, false);
        return matchedA.syncedLyrics || matchedA.plainLyrics;
      }
    }

    // Stage A2: Non-variant YouTube/SoundCloud upload where artist is a third-party channel (e.g. "luca.v", "7clouds")
    // and the real "Artist - Song" is embedded in the video title, OR LRCLIB FTS missed a singular/plural word (e.g. "Love potion" vs "Love Potions")
    if (!reqVar) {
      const fallbackLookups = [];
      if (embeddedPair) {
        const embSan = sanitizeForLyrics(embeddedPair.title, embeddedPair.artist, false);
        if (embSan.cleanArtist && embSan.cleanTitle) {
          fallbackLookups.push({ t: embeddedPair.title, a: embeddedPair.artist, q: `${embSan.cleanArtist} ${embSan.cleanTitle}` });
        }
        if (embSan.cleanArtist && embSan.cleanArtist.length >= 3) {
          fallbackLookups.push({ t: embeddedPair.title, a: embeddedPair.artist, q: embSan.cleanArtist });
        }
      }
      if (cleanArtist && cleanArtist.length >= 3) {
        fallbackLookups.push({ t: title, a: artist, q: cleanArtist });
      }
      for (const fb of fallbackLookups) {
        const listFb = await fetchLrclibJson(`https://lrclib.net/api/search?q=${encodeURIComponent(fb.q)}`);
        const poolFb = Array.isArray(listFb) ? listFb : [];
        const matchedFb = pickBestLrcLibCandidate(poolFb, fb.t, fb.a, dur, { allowVariantFallback: false });
        if (matchedFb && (matchedFb.syncedLyrics || matchedFb.plainLyrics)) {
          const effDurFb = Number(matchedFb._canonicalDuration || matchedFb.duration) || 0;
          recordLrclibMatchedDuration(title, artist, dur, effDurFb, false);
          return matchedFb.syncedLyrics || matchedFb.plainLyrics;
        }
      }
    }

    // Stage B: Speed-variant fallback -> search clean base 1x song so client can proportionally tempo-scale timestamps
    if (reqVar) {
      const searchPairs = [{ t: title, a: artist, q: `${cleanArtist} ${baseCleanTitle}`.trim() }];
      if (embeddedPair) {
        const embSan = sanitizeForLyrics(embeddedPair.title, embeddedPair.artist, false);
        searchPairs.push({ t: `${embeddedPair.title} (${reqVar === 'slowed' ? 'slowed' : 'sped up'})`, a: embeddedPair.artist, q: `${embSan.cleanArtist} ${embSan.cleanTitle}`.trim() });
      }
      for (const sp of searchPairs) {
        if (!sp.q) continue;
        const listB = await fetchLrclibJson(`https://lrclib.net/api/search?q=${encodeURIComponent(sp.q)}`);
        const poolB = Array.isArray(listB) ? listB : [];
        const matchedB = pickBestLrcLibCandidate(poolB, sp.t, sp.a, dur, { allowVariantFallback: true });
        if (matchedB && matchedB.syncedLyrics && /\[\d{2}:\d{2}/.test(matchedB.syncedLyrics)) {
          const candVarB = extractSpeedVariantKind(matchedB.trackName || matchedB.title || '');
          const effMatchedDurB = Number(matchedB._canonicalDuration || matchedB.duration) || 0;
          recordLrclibMatchedDuration(title, artist, dur, effMatchedDurB, !candVarB);
          return matchedB.syncedLyrics;
        }
      }

      // Stage C: Title-exact + exact-duration (±4s) match for slowed/sped-up covers uploaded under remix collective names (e.g. MELON / Dance Fruits)
      if (dur > 30 && baseCleanTitle.length >= 4) {
        const varWord = reqVar === 'slowed' ? 'slowed' : (reqVar === 'nightcore' ? 'nightcore' : 'sped up');
        const listC = await fetchLrclibJson(`https://lrclib.net/api/search?q=${encodeURIComponent(`${baseCleanTitle} ${varWord}`)}`);
        if (Array.isArray(listC)) {
          const exactDurVar = listC.filter(it => {
            if (!it || !it.syncedLyrics || !/\[\d{2}:\d{2}/.test(it.syncedLyrics)) return false;
            const cTitle = it.trackName || it.title || '';
            if (extractSpeedVariantKind(cTitle) !== reqVar) return false;
            if (normalizeBaseLyricTitle(cTitle) !== normalizeBaseLyricTitle(title)) return false;
            const cDur = Number(it.duration) || 0;
            return cDur > 20 && Math.abs(cDur - dur) <= 4 && !isDurationMismatchedSyncedLyrics(it.syncedLyrics, dur);
          });
          if (exactDurVar.length > 0) {
            exactDurVar.sort((a, b) => Math.abs((Number(a.duration) || 0) - dur) - Math.abs((Number(b.duration) || 0) - dur));
            recordLrclibMatchedDuration(title, artist, dur, exactDurVar[0].duration, false);
            return exactDurVar[0].syncedLyrics;
          }
        }
      }

      if (matchedA && (matchedA.syncedLyrics || matchedA.plainLyrics)) {
        recordLrclibMatchedDuration(title, artist, dur, matchedA.duration, false);
        return matchedA.syncedLyrics || matchedA.plainLyrics;
      }
    }

    return null;
  }

  function extractGeniusLyrics(html) {
    let lyrics = '';
    const marker = 'data-lyrics-container="true"';
    let pos = 0;
    while (true) {
      const idx = html.indexOf(marker, pos);
      if (idx === -1) break;
      const contentStart = html.indexOf('>', idx) + 1;
      let depth = 1;
      let cur = contentStart;
      while (depth > 0 && cur < html.length) {
        const nextOpen = html.indexOf('<div', cur);
        const nextClose = html.indexOf('</div>', cur);
        if (nextClose === -1) break;
        if (nextOpen !== -1 && nextOpen < nextClose) {
          depth++;
          cur = nextOpen + 4;
        } else {
          depth--;
          if (depth === 0) {
            const block = html.substring(contentStart, nextClose);
            lyrics += (lyrics ? '\n' : '') + block;
            pos = nextClose + 6;
            break;
          }
          cur = nextClose + 6;
        }
      }
      if (depth > 0) break;
    }
    lyrics = lyrics.replace(/<div[^>]*data-exclude-from-selection="true"[^>]*>[\s\S]*?<\/div>/gi, '');
    let text = lyrics
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (m, dec) => String.fromCharCode(parseInt(dec, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)));

    text = text.replace(/\[(?!(?:instrumental|music|intro|outro|solo)\b)[^\]]*\]/gi, '').replace(/\n{3,}/g, '\n\n');

    const lines = text.split('\n')
      .map(l => l.trim())
      .filter(l => {
        if (/^\d*\s*Contributors/i.test(l)) return false;
        if (/(?:Lyrics|Текст песни)\s*$/i.test(l)) return false;
        if (/^You might also like$/i.test(l)) return false;
        if (/^\d*\s*Embed$/i.test(l)) return false;
        return true;
      });
    let cleanLyrics = lines.join('\n').trim();
    cleanLyrics = cleanLyrics.replace(/^(?:\[[^\]]*\]\s*)?.*?(?:Lyrics|Текст песни)\s*\n+/i, '').trim();
    const splitted = cleanLyrics.split('\n');
    if (splitted.length >= 8) {
      const half = Math.floor(splitted.length / 2);
      if (splitted.slice(0, half).join('\n').trim() === splitted.slice(half).join('\n').trim()) {
        cleanLyrics = splitted.slice(0, half).join('\n').trim();
      }
    }
    return cleanLyrics;
  }

  async function fetchGeniusLyrics(title, artist, opts = {}) {
    try {
      if (isInstrumentalOrBreakcore(title, artist)) return null;
      const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist);
      const query = (cleanTitle + ' ' + cleanArtist).trim() || ((title || '') + ' ' + (artist || '')).trim();
      if (!query) return null;

      const geniusHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
      let hits = [];
      try {
        const multiData = await httpGetJson('https://genius.com/api/search/multi?q=' + encodeURIComponent(query), 6000, geniusHeaders);
        const sections = multiData?.response?.sections || [];
        for (const sec of sections) {
          if (Array.isArray(sec?.hits)) {
            for (const h of sec.hits) {
              const url = h?.result?.url;
              if (typeof url === 'string' && url.endsWith('-lyrics')) {
                hits.push(h);
              }
            }
          }
        }
      } catch (_) {}

      if (hits.length === 0) {
        try {
          const songData = await httpGetJson('https://genius.com/api/search/song?q=' + encodeURIComponent(query), 6000, geniusHeaders);
          const secHits = songData?.response?.sections?.[0]?.hits || songData?.response?.hits;
          if (Array.isArray(secHits)) {
            for (const h of secHits) {
              const url = h?.result?.url;
              if (typeof url === 'string' && url.endsWith('-lyrics')) {
                hits.push(h);
              }
            }
          }
        } catch (_) {}
      }

      if (isInstrumentalOrBreakcore(title, artist)) return null;

      if (hits.length > 0) {
        const matchingHits = hits.filter(h => h?.result?.url && !h?.result?.instrumental && (isStrictLyricMatch(title, artist, h.result.title, h.result.artist_names) || isStrictLyricMatch(title, artist, h.result.title, h.result.primary_artist?.name)));
        if (matchingHits.length > 0) {
          const songUrl = matchingHits[0].result.url;
          try {
            const fetched = await fetchHtmlWithRedirects(songUrl, 5, 7000);
            if (fetched && fetched.body) {
              const lyrics = extractGeniusLyrics(fetched.body);
              if (lyrics) return lyrics;
            }
          } catch (_) {}
        }
      }

      if (opts && opts.noFallback) return null;
      const fb = await fetchLrcLib(title, artist).catch(() => null);
      if (fb) {
        return typeof fb === 'string' ? fb : (fb.plainLyrics || fb.syncedLyrics || null);
      }
      return null;
    } catch (_) {
      if (opts && opts.noFallback) return null;
      try {
        const fb = await fetchLrcLib(title, artist).catch(() => null);
        if (fb) {
          return typeof fb === 'string' ? fb : (fb.plainLyrics || fb.syncedLyrics || null);
        }
      } catch (__) {}
      return null;
    }
  }

  function parseYrcWords(rest) {
    const wordRegex = /\((\d+),(\d+)(?:,\d+)?\)([^\(]*)/g;
    const words = [];
    let curWord = null;
    let wMatch;
    while ((wMatch = wordRegex.exec(rest)) !== null) {
      const wStartMs = parseInt(wMatch[1], 10);
      const wDurMs = parseInt(wMatch[2], 10);
      const rawText = wMatch[3];
      const startSec = wStartMs / 1000;
      const endSec = (wStartMs + wDurMs) / 1000;
      const isCjk = /[\u4e00-\u9fa5\u3040-\u30ff]/.test(rawText);

      if (curWord && (isCjk || /[\u4e00-\u9fa5\u3040-\u30ff]/.test(curWord.text))) {
        curWord.text = curWord.text.trim();
        if (curWord.text) words.push(curWord);
        curWord = null;
      }

      if (!curWord) {
        curWord = { text: rawText, start: startSec, end: endSec };
      } else {
        curWord.text += rawText;
        curWord.end = Math.max(curWord.end, endSec);
      }

      if (/\s/.test(rawText) || isCjk) {
        curWord.text = curWord.text.trim();
        if (curWord.text) words.push(curWord);
        curWord = null;
      }
    }
    if (curWord) {
      curWord.text = curWord.text.trim();
      if (curWord.text) words.push(curWord);
    }
    return words;
  }

  function parseYrc(yrcText) {
    const lines = [];
    const lineRegex = /^\[(\d+),(\d+)\](.*)$/;

    for (const rawLine of (yrcText || '').split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const match = lineRegex.exec(trimmed);
      if (!match) continue;

      const lineStartMs = parseInt(match[1], 10);
      const lineDurMs = parseInt(match[2], 10);
      const lineStart = lineStartMs / 1000;
      const lineEnd = (lineStartMs + lineDurMs) / 1000;
      const rest = match[3];

      const words = parseYrcWords(rest);
      if (words.length > 0) {
        const fullText = words.map(w => w.text).join(' ').trim();
        if (fullText && !fullText.startsWith('作词') && !fullText.startsWith('作曲') && !fullText.startsWith('制作人')) {
          lines.push({
            start: lineStart,
            end: lineEnd,
            text: fullText,
            words: words
          });
        }
      }
    }
    return lines;
  }

  let musixmatchToken = null;
  let musixmatchTokenExpires = 0;

  async function getMusixmatchToken() {
    if (musixmatchToken && Date.now() < musixmatchTokenExpires) {
      return musixmatchToken;
    }
    try {
      const res = await fetch('https://apic-desktop.musixmatch.com/ws/1.1/token.get?app_id=web-desktop-app-v1.0', {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (res.ok) {
        const data = await res.json();
        const token = data?.message?.body?.user_token;
        if (token) {
          musixmatchToken = token;
          musixmatchTokenExpires = Date.now() + 24 * 3600 * 1000;
          return token;
        }
      }
    } catch (_) {}
    return musixmatchToken || '';
  }

  const fetchLrcLib = (title, artist, targetDuration = 0) => fetchLyricsDirect(title, artist, targetDuration);

  async function fetchMusixmatchLyrics(title, artist, opts = {}) {
    try {
      const token = await getMusixmatchToken();
      const cleanTitle = (title || '').replace(/\s*[\(\[][^\)\]]*(?:feat|ft|remix|official|audio)[^\)\]]*[\)\]]/gi, '').trim();
      const cleanArtist = (artist || '').replace(/ - Topic|VEVO/gi, '').trim();
      const qTrack = encodeURIComponent(cleanTitle || title);
      const qArtist = encodeURIComponent(cleanArtist || artist);
      const tokParam = token ? `&usertoken=${encodeURIComponent(token)}` : '';

      const macroUrl = `https://apic-desktop.musixmatch.com/ws/1.1/macro.subtitles.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
      const res = await fetch(macroUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (res.ok) {
        const data = await res.json();
        const macro = data?.message?.body?.macro_calls;
        if (macro) {
          const trackObj = macro['matcher.track.get']?.message?.body?.track || macro['track.get']?.message?.body?.track;
          if (!trackObj || !isStrictLyricMatch(title, artist, trackObj.track_name, trackObj.artist_name)) {
            return null;
          }
          const subList = macro['track.subtitles.get']?.message?.body?.subtitle_list;
          const subBody = subList?.[0]?.subtitle?.subtitle_body || '';
          const lyrBody = macro['track.lyrics.get']?.message?.body?.lyrics?.lyrics_body || '';
          if (subBody || lyrBody) {
            return { syncedLyrics: subBody || '', plainLyrics: lyrBody || '', trackName: trackObj.track_name, artistName: trackObj.artist_name };
          }
        }
      }

      const trackRes = await fetch(`https://apic-desktop.musixmatch.com/ws/1.1/matcher.track.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      }).catch(() => null);
      let matchedTrack = null;
      if (trackRes && trackRes.ok) {
        const trackData = await trackRes.json().catch(() => null);
        const trackObj = trackData?.message?.body?.track;
        matchedTrack = trackObj;
        if (!trackObj || !isStrictLyricMatch(title, artist, trackObj.track_name, trackObj.artist_name)) {
          return null;
        }
      } else {
        return null;
      }

      let synced = '';
      let plain = '';
      const subUrl = `https://apic-desktop.musixmatch.com/ws/1.1/matcher.subtitle.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
      const subRes = await fetch(subUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }).catch(() => null);
      if (subRes && subRes.ok) {
        const subData = await subRes.json().catch(() => null);
        synced = subData?.message?.body?.subtitle?.subtitle_body || '';
      }

      const lyrUrl = `https://apic-desktop.musixmatch.com/ws/1.1/matcher.lyrics.get?app_id=web-desktop-app-v1.0${tokParam}&q_track=${qTrack}&q_artist=${qArtist}`;
      const lyrRes = await fetch(lyrUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }).catch(() => null);
      if (lyrRes && lyrRes.ok) {
        const lyrData = await lyrRes.json().catch(() => null);
        plain = lyrData?.message?.body?.lyrics?.lyrics_body || '';
      }

      if (synced || plain) {
        return { syncedLyrics: synced, plainLyrics: plain, trackName: matchedTrack?.track_name, artistName: matchedTrack?.artist_name };
      }
    } catch (_) {}
    return null;
  }

  async function fetchKugouLyrics(title, artist, durationSec = 0, opts = {}) {
    try {
      const durMs = Math.round((durationSec || 0) * 1000);
      const searchUrl = `http://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(artist + ' - ' + title)}&duration=${durMs}&hash=`;
      const res = await fetch(searchUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (!res.ok) return null;
      const json = await res.json();
      const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
      const validCandidates = opts.loose ? candidates.filter(Boolean) : candidates.filter(cand =>
        cand && isStrictLyricMatch(title, artist, cand.songname || cand.filename?.split('-')[1], cand.singername || cand.filename?.split('-')[0])
      );
      if (!validCandidates.length) return null;
      const cand = validCandidates[0];
      if (!cand || !cand.id || !cand.accesskey) return null;

      const dlUrl = `http://lyrics.kugou.com/download?ver=1&client=pc&id=${cand.id}&accesskey=${cand.accesskey}&fmt=lrc&charset=utf8`;
      const dlRes = await fetch(dlUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (!dlRes.ok) return null;
      const dlJson = await dlRes.json();
      if (!dlJson || !dlJson.content) return null;

      let lrcText = Buffer.from(dlJson.content, 'base64').toString('utf8');
      // Preserve [offset:±ms] so client parser applies Kugou's exact timing shift!
      lrcText = lrcText.replace(/^\[(id|ti|ar|al|by|hash|sign|qq|total):[^\]]*\]\r?\n?/gim, '').trim();

      if (lrcText) {
        return { syncedLyrics: lrcText, plainLyrics: '', trackName: cand.song || cand.songname, artistName: cand.singer || cand.singername, duration: cand.duration ? cand.duration / 1000 : 0 };
      }
    } catch (_) {}
    return null;
  }

  function fetchNeteaseLyrics(title, artist, targetDuration, opts = {}) {
    return new Promise((resolve) => {
      if (!opts.loose && isInstrumentalOrBreakcore(title, artist)) return resolve(null);
      const cleanQuery = (title + ' ' + artist)
        .replace(/\s*\(feat\.[^)]*\)/gi, '')
        .replace(/\s*\[feat\.[^\]]*\]/gi, '')
        .replace(/\s*\(featuring[^)]*\)/gi, '')
        .replace(/\s*feat\.[^\s]+/gi, '')
        .replace(/\s*-\s*remaster(ed)?(\s*\d+)?/gi, '')
        .replace(/\s*\(live[^)]*\)/gi, '')
        .replace(/\s*\[live[^\]]*\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      const fetchLyric = (songId, meta = {}) => {
        const lyricUrl = `http://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1`;
        const lReq = http.get(lyricUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
          timeout: 8000
        }, res => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => {
            const d = decodeUtf8Chunks(chunks);
            if (res.statusCode !== 200) return resolve(null);
            try {
              const j = JSON.parse(d);
              const lrc = j.lrc && j.lrc.lyric;
              if (lrc && /\[\d{2}:\d{2}/.test(lrc)) {
                return resolve({ syncedLyrics: lrc, plainLyrics: '', ...meta });
              } else if (lrc) {
                return resolve({ syncedLyrics: '', plainLyrics: lrc, ...meta });
              }
            } catch (_) {}
            resolve(null);
          });
        });
        lReq.on('timeout', () => { lReq.destroy(); resolve(null); });
        lReq.on('error', () => resolve(null));
      };

      const searchUrl = `http://music.163.com/api/search/get/web?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`;
      const u = new URL(searchUrl);
      const sReq = http.get({
        hostname: u.hostname,
        path: u.pathname + u.search,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
        timeout: 8000
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const d = decodeUtf8Chunks(chunks);
          if (res.statusCode !== 200) return resolve(null);
          try {
            const j = JSON.parse(d);
            const songs = (j.result && j.result.songs) || [];
            const validSongs = opts.loose ? songs.filter(Boolean) : songs.filter(s =>
              s && isStrictLyricMatch(title, artist, s.name, (s.artists || s.ar || []).map(a => a.name).join(' '))
            );
            if (!validSongs.length) return resolve(null);
            const matched = validSongs.find(song => {
              if (targetDuration && targetDuration > 0) {
                const songDur = (song.dt || song.duration || 0) / 1000;
                if (Math.abs(songDur - targetDuration) > 6) return false;
              }
              return true;
            }) || validSongs[0];
            if (matched && matched.id) {
              return fetchLyric(matched.id, {
                trackName: matched.name,
                artistName: (matched.artists || matched.ar || []).map(a => a.name).join(', '),
                duration: (matched.dt || matched.duration || 0) / 1000
              });
            }
          } catch (_) {}
          resolve(null);
        });
      });
      sReq.on('timeout', () => { sReq.destroy(); resolve(null); });
      sReq.on('error', () => resolve(null));
    });
  }

  function fetchNetEaseWords(title, artist, targetDuration) {
    return new Promise((resolve) => {
      if (isInstrumentalOrBreakcore(title, artist)) return resolve(null);
      const cleanQuery = (title + ' ' + artist)
        .replace(/\s*\(feat\.[^)]*\)/gi, '')
        .replace(/\s*\[feat\.[^\]]*\]/gi, '')
        .replace(/\s*\(featuring[^)]*\)/gi, '')
        .replace(/\s*feat\.[^\s]+/gi, '')
        .replace(/\s*-\s*remaster(ed)?(\s*\d+)?/gi, '')
        .replace(/\s*\(live[^)]*\)/gi, '')
        .replace(/\s*\[live[^\]]*\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      const fetchLyric = (songId) => {
        const lyricUrl = `http://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`;
        const lReq = http.get(lyricUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
          timeout: 8000
        }, res => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => {
            const d = decodeUtf8Chunks(chunks);
            if (res.statusCode !== 200) {
              logNetworkFailure(lyricUrl);
              return resolve(null);
            }
            try {
              const j = JSON.parse(d);
              if (j.yrc && j.yrc.lyric) {
                const lines = parseYrc(j.yrc.lyric);
                if (lines.length > 0) return resolve(lines);
              }
            } catch (_) {}
            resolve(null);
          });
        });
        lReq.on('timeout', () => {
          lReq.destroy();
          logNetworkFailure(lyricUrl);
          resolve(null);
        });
        lReq.on('error', () => {
          logNetworkFailure(lyricUrl);
          resolve(null);
        });
      };

      const trySearch = (searchUrl, isWeb) => {
        const u = new URL(searchUrl);
        const sReq = http.get({
          hostname: u.hostname,
          path: u.pathname + u.search,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://music.163.com' },
          timeout: 8000
        }, res => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => {
            const d = decodeUtf8Chunks(chunks);
            if (res.statusCode !== 200) {
              logNetworkFailure(searchUrl);
              if (isWeb) {
                return trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
              }
              return resolve(null);
            }
            try {
              const j = JSON.parse(d);
              const songs = (j.result && j.result.songs) || [];
              const validSongs = songs.filter(s =>
                s && isStrictLyricMatch(title, artist, s.name, (s.artists || s.ar || []).map(a => a.name).join(' '))
              );
              if (validSongs.length > 0) {
                const matched = validSongs.find(song => {
                  if (targetDuration && targetDuration > 0) {
                    const songDur = (song.dt || song.duration || 0) / 1000;
                    if (Math.abs(songDur - targetDuration) > 3) return false;
                  }
                  return true;
                });
                if (matched && matched.id) {
                  return fetchLyric(matched.id);
                }
              }
            } catch (_) {}
            if (isWeb) {
              trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
            } else {
              resolve(null);
            }
          });
        });
        sReq.on('timeout', () => {
          sReq.destroy();
          logNetworkFailure(searchUrl);
          if (isWeb) {
            trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
          } else {
            resolve(null);
          }
        });
        sReq.on('error', () => {
          logNetworkFailure(searchUrl);
          if (isWeb) {
            trySearch(`http://music.163.com/api/search/get?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, false);
          } else {
            resolve(null);
          }
        });
      };

      trySearch(`http://music.163.com/api/search/get/web?s=${encodeURIComponent(cleanQuery)}&type=1&limit=5`, true);
    });
  }


  function legacyCustomLyricsPath(title, artist) {
    const safeName = `${(artist || 'unknown').replace(/[^\w\s-]/g, '_')}_${(title || 'untitled').replace(/[^\w\s-]/g, '_')}.lrc`.toLowerCase().replace(/\s+/g, '_');
    return path.join(CUSTOM_LYRICS_DIR, safeName);
  }

  function lyricsKey(title, artist) {
    return crypto.createHash('sha1').update(`${(artist || '').trim().toLowerCase()}\u0000${(title || '').trim().toLowerCase()}`).digest('hex').slice(0, 16);
  }

  function getCustomLyricsPath(title, artist) {
    return path.join(CUSTOM_LYRICS_DIR, lyricsKey(title, artist) + '.lrc');
  }

  function getFetchedLyricsPath(title, artist, source = 'lrclib') {
    const safeVariant = String(source || 'lrc').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    return path.join(LYRICS_DIR, `${lyricsKey(title, artist)}_${safeVariant}.lrc`);
  }

  function isLyricsExplicit(lyrics) {
    if (!lyrics || typeof lyrics !== 'string') return false;
    return /\b(fuck|fucking|fucked|fucker|fucks|shit|bitch|bitches|bitching|asshole|cunt|nigger|nigga|dick|pussy)\b|ху[йеяёюи]|пизд|залуп|муда[кч]|мудил|г[ао]ндон|дерьм|дроч|(?:^|[^а-яё])(?:бля[а-яё]*|сук[аиуео]|суч[екьяа][а-яё]*)|(?:^|[^а-яё])(?:[её]б[а-яё]+|[её]б\b|(?:вы|за|на|до|по|пере|про|разъ|раз|съ|въ|под|от|у)[её]б[а-яё]*)/i.test(lyrics);
  }

  const PICKED_LYRICS_TAG = /^\[by:riff-pick:([a-z0-9_]+)\]\r?\n/;

  function doStructuredLyricsAlignClosely(appleLines, ytmLines, maxDiffSec = 1.8) {
    if (!Array.isArray(appleLines) || !Array.isArray(ytmLines)) return false;
    const aVocals = appleLines.filter((l) => l && !l.isInstrumental && l.text && l.text.length >= 4);
    const yVocals = ytmLines.filter((l) => l && !l.isInstrumental && l.text && l.text.length >= 4);
    if (!aVocals.length || !yVocals.length) return false;
    const aFirst = aVocals[0].time;
    for (const yv of yVocals.slice(0, 4)) {
      if (Math.abs(aFirst - yv.time) <= maxDiffSec) return true;
    }
    return false;
  }

  function extractLyricsQueryMeta(title, artist) {
    const { cleanTitle, cleanArtist } = sanitizeForLyrics(title, artist, false);
    let bestTitle = cleanTitle;
    let bestArtist = cleanArtist;
    const preCleaned = foldHomoglyphs(String(title || ''))
      .replace(/\s*[|｜]\s*.*$/, ' ')
      .replace(/^\s*(?:[\(\[][^)\]]*(?:official|audio|video|lyrics?|hd|hq|4k|visualizer)[^)\]]*[\)\]]\s*)+/i, '')
      .trim();
    const dashMatch = preCleaned.match(/^(.{2,42}?)(?:\s+[-\u2013\u2014]\s*|\s*[-\u2013\u2014]\s+)(.{2,})$/);
    if (dashMatch) {
      const lhs = dashMatch[1].replace(/^@+/, '').replace(/_/g, ' ').trim();
      const rhs = dashMatch[2].trim();
      const looksChannel = /\b(?:lyrics?|lirik|terjemahan|clouds|vibes|music|tv|records|channel|official)\b/i.test(artist || '') || streamMatcher.isGenericArtist(artist);
      if (looksChannel && lhs.length >= 2 && !/^(?:twin\s+ver|remaster|single|album|original\s+version|radio|live|slowed|sped|speed|nightcore|feat|ft|part|pt\.?)/i.test(rhs)) {
        const embSan = sanitizeForLyrics(rhs, lhs, false);
        if (embSan.cleanTitle && embSan.cleanArtist) {
          bestTitle = embSan.cleanTitle;
          bestArtist = embSan.cleanArtist;
        }
      }
    }
    return { cleanTitle: bestTitle, cleanArtist: bestArtist };
  }

  async function handleLyrics(req, res, rawTitleInput, rawArtistInput, allowOnline = true, source = 'auto', duration = 0, fallbackArtistInput = '', videoIdInput = '') {
    const rawTitle = String(rawTitleInput || '');
    const rawArtist = String(rawArtistInput || '');
    const title = foldHomoglyphs(rawTitle).trim();
    const baseArtist = foldHomoglyphs(rawArtist).trim();
    const fbArtist = foldHomoglyphs(String(fallbackArtistInput || '')).trim();
    // When a Spotify playlist stores "Various Artists" or empty artist, automatically promote the verified real artist!
    const artist = (streamMatcher.isGenericArtist(baseArtist) && fbArtist && !streamMatcher.isGenericArtist(fbArtist))
      ? fbArtist
      : baseArtist;
    const normSource = source || 'auto';
    const cleanVideoId = extractYtIdFromAny(videoIdInput || '');
    // Never treat legacy placeholder 228s duration as a hard lyrics-mismatch filter
    const effectiveDuration = (Math.round(Number(duration) || 0) === 228) ? 0 : (Number(duration) || 0);
    duration = effectiveDuration;
    const durBucket = Number(duration) > 20 ? Math.round(Number(duration) / 10) * 10 : 0;
    const vidPart = cleanVideoId ? `v_${cleanVideoId}` : 'novid';
    const cacheKey = `${artist || ''}:${title || ''}:${normSource}:${vidPart}:d${durBucket}:v8`.toLowerCase();
    const isEffectiveLyricsMismatch = (lyricsText, lrcDur, isVarFb) => {
      if (isVarFb && Number(lrcDur) > 20) return isDurationMismatchedSyncedLyrics(lyricsText, lrcDur);
      return isDurationMismatchedSyncedLyrics(lyricsText, duration);
    };
    let cached = lyricsCache.get(cacheKey);
    if (cached?.promise) {
      const outcome = await cached.promise;
      if (outcome.isCustom || outcome.pickedFrom || (!hasBrokenLyricText(outcome.lyrics) && !hasWrongScriptLyrics(title, artist, outcome.lyrics) && !isEffectiveLyricsMismatch(outcome.lyrics, outcome.lyricsDuration, outcome.isVariantFallback))) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(outcome));
      }
      if (lyricsCache.get(cacheKey) === cached) lyricsCache.delete(cacheKey);
      cached = null;
    }
    if (cached) {
      if (cached.instrumental) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, instrumental: true, syncedLyrics: '', plainLyrics: '' }));
      }
      if (cached.isCustom || cached.pickedFrom || (!hasBrokenLyricText(cached.text) && !hasWrongScriptLyrics(title, artist, cached.text) && !isEffectiveLyricsMismatch(cached.text, cached.lyricsDuration, cached.isVariantFallback))) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          lyrics: cached.text,
          lines: Array.isArray(cached.lines) ? cached.lines : undefined,
          timingMode: cached.timingMode || '',
          hasWordSync: Boolean(cached.hasWordSync),
          isCustom: cached.isCustom || false,
          pickedFrom: cached.pickedFrom || '',
          isExplicit: isLyricsExplicit(cached.text),
          lyricsDuration: cached.lyricsDuration || 0,
          isVariantFallback: Boolean(cached.isVariantFallback),
          source: cached.source || ''
        }));
      }
      lyricsCache.delete(cacheKey);
    }

    let resolveLyrics;
    const lyricsPromise = new Promise(resolve => { resolveLyrics = resolve; });
    const inFlightEntry = { promise: lyricsPromise };
    lyricsCache.set(cacheKey, inFlightEntry);
    let outcome = null;
    const sendLyrics = (lyrics, isCustom = false, lyricsDuration = 0, lyricsSource = '', isVariantFallback = false, pickedFrom = '', extraMeta = null) => {
      outcome = {
        success: true,
        lyrics,
        lines: (extraMeta && Array.isArray(extraMeta.lines)) ? extraMeta.lines : undefined,
        timingMode: (extraMeta && extraMeta.timingMode) || '',
        hasWordSync: Boolean(extraMeta && extraMeta.hasWordSync),
        isCustom,
        pickedFrom: pickedFrom || '',
        isExplicit: isLyricsExplicit(lyrics),
        lyricsDuration: Number(lyricsDuration) || 0,
        isVariantFallback: Boolean(isVariantFallback),
        source: lyricsSource || pickedFrom || ''
      };
      resolveLyrics(outcome);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(outcome));
    };
    const sendInstrumental = () => {
      outcome = { success: true, instrumental: true, syncedLyrics: '', plainLyrics: '' };
      if (lyricsCache.get(cacheKey) === inFlightEntry) {
        lyricsCache.set(cacheKey, { text: '', instrumental: true, isCustom: false });
      }
      resolveLyrics(outcome);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(outcome));
    };

    try {
      let customPath = getCustomLyricsPath(rawTitle, rawArtist);
      if (!fs.existsSync(customPath)) {
        const normCustomPath = getCustomLyricsPath(title, artist);
        if (fs.existsSync(normCustomPath)) customPath = normCustomPath;
      }
      if (!fs.existsSync(customPath) && /^[\x00-\x7F]*$/.test((title || '') + (artist || ''))) {
        const legacyPath = legacyCustomLyricsPath(title, artist);
        if (fs.existsSync(legacyPath)) {
          customPath = legacyPath;
        }
      }

      if (fs.existsSync(customPath)) {
        try {
          const customLyrics = await fs.promises.readFile(customPath, 'utf-8');
          const picked = PICKED_LYRICS_TAG.exec(customLyrics);
          if (picked) {
            const text = customLyrics.slice(picked[0].length);
            const lastTs = getSyncedLyricsLastTimestamp(text);
            const estDur = lastTs > 0 ? Math.round(lastTs + 5) : 0;
            if (lyricsCache.get(cacheKey) === inFlightEntry) {
              lyricsCache.set(cacheKey, { text, isCustom: false, pickedFrom: picked[1], lyricsDuration: estDur, source: picked[1] });
            }
            return sendLyrics(text, false, estDur, picked[1], false, picked[1]);
          }
          if (lyricsCache.get(cacheKey) === inFlightEntry) {
            lyricsCache.set(cacheKey, { text: customLyrics, isCustom: true });
          }
          return sendLyrics(customLyrics, true);
        } catch (e) {}
      }

      if (isInstrumentalOrBreakcore(title, artist)) {
        return sendInstrumental();
      }

      const diskVariantKey = `${normSource}_${vidPart}_${durBucket ? `d${durBucket}_` : ''}v8`;
      let fetchedLyricsPath = getFetchedLyricsPath(title, artist, diskVariantKey);

      if (fs.existsSync(fetchedLyricsPath)) {
        try {
          const diskRaw = await fs.promises.readFile(fetchedLyricsPath, 'utf-8');
          let diskLyrics = diskRaw;
          let diskDur = 0;
          let diskVarFb = false;
          let diskLines = null;
          let diskTimingMode = '';
          let diskHasWordSync = false;
          let diskSource = 'cache';
          if (diskRaw.startsWith('{"__nessLrcMeta":')) {
            try {
              const parsedDisk = JSON.parse(diskRaw);
              diskLyrics = parsedDisk.lyrics || '';
              diskDur = Number(parsedDisk.lyricsDuration) || 0;
              diskVarFb = Boolean(parsedDisk.isVariantFallback);
              diskLines = Array.isArray(parsedDisk.lines) ? parsedDisk.lines : null;
              diskTimingMode = parsedDisk.timingMode || '';
              diskHasWordSync = Boolean(parsedDisk.hasWordSync);
              diskSource = parsedDisk.source || 'cache';
            } catch (_) {}
          }
          if (hasBrokenLyricText(diskLyrics) || hasWrongScriptLyrics(title, artist, diskLyrics) || isEffectiveLyricsMismatch(diskLyrics, diskDur, diskVarFb)) {
            await fs.promises.unlink(fetchedLyricsPath);
          } else {
            const lastTs = getSyncedLyricsLastTimestamp(diskLyrics);
            const estDur = diskDur || (lastTs > 0 ? Math.round(lastTs + 5) : 0);
            const extra = diskLines ? { lines: diskLines, timingMode: diskTimingMode, hasWordSync: diskHasWordSync } : null;
            if (lyricsCache.get(cacheKey) === inFlightEntry) {
              lyricsCache.set(cacheKey, {
                text: diskLyrics,
                lines: diskLines,
                timingMode: diskTimingMode,
                hasWordSync: diskHasWordSync,
                isCustom: false,
                lyricsDuration: estDur,
                isVariantFallback: diskVarFb,
                source: diskSource
              });
            }
            return sendLyrics(diskLyrics, false, estDur, diskSource, diskVarFb, '', extra);
          }
        } catch (e) {}
      }

      if (!allowOnline) {
        return sendLyrics('');
      }

      try {
        let rawLyrics = null;
        let successfulBackend = null;
        let structuredLines = null;
        let structuredDuration = 0;
        let structuredTimingMode = '';
        let structuredWordSync = false;
        const reqVar = extractSpeedVariantKind(title);
        const qMeta = extractLyricsQueryMeta(title, artist);

        const acceptStructured = (resObj, backendName) => {
          if (!resObj || !resObj.syncedLyrics) return false;
          if (hasBrokenLyricText(resObj.syncedLyrics) || hasWrongScriptLyrics(title, artist, resObj.syncedLyrics)) return false;
          if (isDurationMismatchedSyncedLyrics(resObj.syncedLyrics, duration)) return false;
          rawLyrics = resObj.syncedLyrics;
          successfulBackend = backendName;
          structuredLines = Array.isArray(resObj.lines) ? resObj.lines : null;
          structuredDuration = Number(resObj.duration) || 0;
          structuredTimingMode = resObj.timingMode || 'line';
          structuredWordSync = Boolean(resObj.hasWordSync);
          return true;
        };

        if (normSource === 'ytmusic') {
          const ytmNative = cleanVideoId ? await lyricsAligner.fetchYtmNativeLyrics(cleanVideoId) : null;
          if (!acceptStructured(ytmNative, 'ytmusic')) {
            rawLyrics = '';
          }
        } else if (normSource === 'apple_ttml') {
          const appleRes = await lyricsAligner.fetchBetterLyricsTtml(qMeta.cleanTitle || title, qMeta.cleanArtist || artist, duration);
          if (!acceptStructured(appleRes, 'apple_ttml')) {
            rawLyrics = '';
          }
        } else if (normSource === 'musixmatch') {
          const mm = await fetchMusixmatchLyrics(title, artist);
          rawLyrics = mm ? (mm.syncedLyrics || mm.plainLyrics || '') : '';
          successfulBackend = 'musixmatch';
        } else if (normSource === 'kugou') {
          const kg = await fetchKugouLyrics(title, artist, duration);
          rawLyrics = kg ? (kg.syncedLyrics || kg.plainLyrics || '') : '';
          successfulBackend = 'kugou';
        } else if (normSource === 'netease') {
          const ne = await fetchNeteaseLyrics(title, artist, duration);
          rawLyrics = ne ? (ne.syncedLyrics || ne.plainLyrics || '') : '';
          successfulBackend = 'netease';
        } else if (normSource === 'genius') {
          rawLyrics = await fetchGeniusLyrics(title, artist);
          successfulBackend = 'genius';
        } else if (normSource === 'lrclib') {
          const lrcLib = await fetchLrcLib(title, artist, duration);
          if (lrcLib && lrcLib.instrumental) return sendInstrumental();
          rawLyrics = typeof lrcLib === 'string' ? lrcLib : (lrcLib?.syncedLyrics || lrcLib?.plainLyrics || '');
          successfulBackend = 'lrclib';
        } else {
          let plainFallback = '';

          // Tier 1 (Standard Studio / YTMusic / Spotify / SoundCloud): First-party YTMusic MPLYt_ + Apple Music TTML!
          // Both return exact start+end timestamps & instrumental breaks (zero crowdsourced MV poisoning!).
          if (!reqVar) {
            const [ytmNative, appleRes] = await Promise.all([
              cleanVideoId ? withPromiseTimeout(lyricsAligner.fetchYtmNativeLyrics(cleanVideoId), 5500) : Promise.resolve(null),
              (qMeta.cleanTitle && qMeta.cleanArtist)
                ? withPromiseTimeout(lyricsAligner.fetchBetterLyricsTtml(qMeta.cleanTitle, qMeta.cleanArtist, duration), 5500)
                : Promise.resolve(null)
            ]);

            if (ytmNative && appleRes) {
              // If Apple TTML aligns closely with the playing videoId's native YTMusic timing, prefer Apple TTML for word-level + exact endTime!
              // If they diverge (e.g. album vs single/MV edit), prefer YTMusic native MPLYt_ because it is bound 1:1 to that exact videoId!
              if (doStructuredLyricsAlignClosely(appleRes.lines, ytmNative.lines, 1.8)) {
                if (!acceptStructured(appleRes, 'apple_ttml')) {
                  acceptStructured(ytmNative, 'ytmusic');
                }
              } else {
                if (!acceptStructured(ytmNative, 'ytmusic')) {
                  acceptStructured(appleRes, 'apple_ttml');
                }
              }
            } else if (ytmNative) {
              acceptStructured(ytmNative, 'ytmusic');
            } else if (appleRes) {
              acceptStructured(appleRes, 'apple_ttml');
            }
          }

          // Tier 2: LRCLIB (essential for speed variants, underground/indie tracks, and regional catalog)
          if (!rawLyrics) {
            const lrcLib = await fetchLrcLib(title, artist, duration);
            if (lrcLib && lrcLib.instrumental) {
              return sendInstrumental();
            }
            const lrcMetaNow = lastLrclibMatchedMeta.get(makeLrclibDurationKey(title, artist, duration)) || null;
            const lrcText = typeof lrcLib === 'string' ? lrcLib : (lrcLib?.syncedLyrics || lrcLib?.plainLyrics || '');
            if (lrcText && !hasWrongScriptLyrics(title, artist, lrcText) && !isEffectiveLyricsMismatch(lrcText, lrcMetaNow?.duration || 0, lrcMetaNow?.isVariantFallback) && /\[\d{2}:\d{2}/.test(lrcText)) {
              rawLyrics = lrcText;
              successfulBackend = 'lrclib';
            } else if (lrcText && !hasWrongScriptLyrics(title, artist, lrcText)) {
              plainFallback = plainFallback || lrcText;
            }
          }

          // Tier 3: Kugou (now preserves [offset:±ms]!), NetEase, Musixmatch (strict-guarded), Genius
          if (!rawLyrics) {
            const kg = await fetchKugouLyrics(title, artist, duration);
            if (kg?.syncedLyrics && !hasWrongScriptLyrics(title, artist, kg.syncedLyrics) && !isDurationMismatchedSyncedLyrics(kg.syncedLyrics, duration) && /\[\d{2}:\d{2}/.test(kg.syncedLyrics)) {
              rawLyrics = kg.syncedLyrics;
              successfulBackend = 'kugou';
            } else if (kg?.plainLyrics && !hasWrongScriptLyrics(title, artist, kg.plainLyrics)) {
              plainFallback = plainFallback || kg.plainLyrics;
            }
          }

          if (!rawLyrics) {
            const ne = await fetchNeteaseLyrics(title, artist, duration);
            if (ne?.syncedLyrics && !hasWrongScriptLyrics(title, artist, ne.syncedLyrics) && !isDurationMismatchedSyncedLyrics(ne.syncedLyrics, duration) && /\[\d{2}:\d{2}/.test(ne.syncedLyrics)) {
              rawLyrics = ne.syncedLyrics;
              successfulBackend = 'netease';
            } else if (ne?.plainLyrics && !hasWrongScriptLyrics(title, artist, ne.plainLyrics)) {
              plainFallback = plainFallback || ne.plainLyrics;
            }
          }

          if (!rawLyrics) {
            const mm = await fetchMusixmatchLyrics(title, artist);
            if (mm?.syncedLyrics && !hasWrongScriptLyrics(title, artist, mm.syncedLyrics) && !isDurationMismatchedSyncedLyrics(mm.syncedLyrics, duration) && /\[\d{2}:\d{2}/.test(mm.syncedLyrics)) {
              rawLyrics = mm.syncedLyrics;
              successfulBackend = 'musixmatch';
            } else if (mm?.plainLyrics && !hasWrongScriptLyrics(title, artist, mm.plainLyrics)) {
              plainFallback = plainFallback || mm.plainLyrics;
            }
          }

          if (!rawLyrics) {
            const gn = await fetchGeniusLyrics(title, artist);
            if (gn && !hasWrongScriptLyrics(title, artist, gn)) {
              rawLyrics = gn;
              successfulBackend = 'genius';
            }
          }

          if (!rawLyrics && plainFallback) {
            rawLyrics = plainFallback;
          }
        }

        if (hasBrokenLyricText(rawLyrics) || hasWrongScriptLyrics(title, artist, rawLyrics)) {
          rawLyrics = '';
          structuredLines = null;
        }

        if (rawLyrics && rawLyrics.trim().length > 0) {
          const lrcMeta = successfulBackend === 'lrclib'
            ? (lastLrclibMatchedMeta.get(makeLrclibDurationKey(title, artist, duration)) || null)
            : null;
          const lrcDur = structuredDuration || (lrcMeta ? (Number(lrcMeta.duration) || 0) : 0);
          const isVarFb = Boolean(lrcMeta && lrcMeta.isVariantFallback);
          const extra = structuredLines
            ? { lines: structuredLines, timingMode: structuredTimingMode, hasWordSync: structuredWordSync }
            : null;
          if (successfulBackend) {
            try {
              const payloadStr = JSON.stringify({
                __nessLrcMeta: 2,
                source: successfulBackend,
                lyricsDuration: lrcDur,
                isVariantFallback: isVarFb,
                timingMode: structuredTimingMode,
                hasWordSync: structuredWordSync,
                lines: structuredLines || undefined,
                lyrics: rawLyrics
              });
              await fs.promises.writeFile(fetchedLyricsPath, payloadStr, 'utf-8');
            } catch (e) {}
          }
          if (lyricsCache.get(cacheKey) === inFlightEntry) {
            lyricsCache.set(cacheKey, {
              text: rawLyrics,
              lines: structuredLines,
              timingMode: structuredTimingMode,
              hasWordSync: structuredWordSync,
              isCustom: false,
              lyricsDuration: lrcDur,
              isVariantFallback: isVarFb,
              source: successfulBackend || ''
            });
          }
          return sendLyrics(rawLyrics, false, lrcDur, successfulBackend || '', isVarFb, '', extra);
        }

        if (lyricsCache.get(cacheKey) === inFlightEntry) {
          lyricsCache.delete(cacheKey);
        }
        return sendLyrics('');
      } catch (err) {
        return sendLyrics('');
      }
    } finally {
      if (!outcome) {
        outcome = { success: true, lyrics: '', isCustom: false, isExplicit: false };
        resolveLyrics(outcome);
      }
      if (lyricsCache.get(cacheKey) === inFlightEntry) {
        lyricsCache.delete(cacheKey);
      }
    }
  }

  function withPromiseTimeout(promise, ms) {
    let timer;
    return Promise.race([
      Promise.resolve(promise).catch(() => null),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })
    ]).finally(() => clearTimeout(timer));
  }

  async function lrclibSearchOptions(title, artist) {
    const cleanTitle = foldHomoglyphs(String(title || '')).replace(/\s*[\(\[][^\)\]]*(?:official|video|audio|lyric|hq|hd|remaster)[^\)\]]*[\)\]]/gi, '').trim();
    const cleanArtist = streamMatcher.isGenericArtist(artist) ? '' : foldHomoglyphs(String(artist || '')).replace(/\s*-\s*topic\b/gi, '').trim();
    const searches = [];
    if (cleanTitle && cleanArtist) searches.push(`track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`);
    if (cleanTitle && cleanArtist) searches.push(`q=${encodeURIComponent(`${cleanArtist} ${cleanTitle}`.trim())}`);
    if (cleanTitle) searches.push(`q=${encodeURIComponent(cleanTitle)}`);
    const seen = new Set();
    const options = [];
    for (const qs of searches) {
      if (options.length >= 10) break;
      const list = await withPromiseTimeout(
        fetch(`https://lrclib.net/api/search?${qs}`, { headers: { 'User-Agent': 'NESS/1.0' } }).then(r => r.ok ? r.json() : []),
        7000
      );
      for (const item of Array.isArray(list) ? list : []) {
        const text = item && (item.syncedLyrics || item.plainLyrics);
        if (!text || seen.has(item.id) || options.length >= 10) continue;
        seen.add(item.id);
        options.push({
          provider: 'lrclib',
          title: item.trackName || cleanTitle,
          artist: item.artistName || cleanArtist,
          album: item.albumName || '',
          duration: Number(item.duration) || 0,
          lyrics: text
        });
      }
    }
    return options;
  }

  async function handleLyricsOptions(res, title, artist, duration, fallbackArtist = '', videoId = '') {
    const effArtist = (streamMatcher.isGenericArtist(artist) && fallbackArtist && !streamMatcher.isGenericArtist(fallbackArtist))
      ? fallbackArtist
      : artist;
    const effDur = (Math.round(Number(duration) || 0) === 228) ? 0 : (Number(duration) || 0);
    const cleanVid = extractYtIdFromAny(videoId || '');
    const qMeta = extractLyricsQueryMeta(title, effArtist);
    const [ytmNative, appleTtml, lrclib, musixmatch, kugou, netease, genius] = await Promise.all([
      cleanVid ? withPromiseTimeout(lyricsAligner.fetchYtmNativeLyrics(cleanVid), 6500) : Promise.resolve(null),
      (qMeta.cleanTitle && qMeta.cleanArtist)
        ? withPromiseTimeout(lyricsAligner.fetchBetterLyricsTtml(qMeta.cleanTitle, qMeta.cleanArtist, effDur), 7500)
        : Promise.resolve(null),
      withPromiseTimeout(lrclibSearchOptions(title, effArtist), 14000),
      withPromiseTimeout(fetchMusixmatchLyrics(title, effArtist), 7500),
      withPromiseTimeout(fetchKugouLyrics(title, effArtist, effDur, { loose: true }), 9000),
      withPromiseTimeout(fetchNeteaseLyrics(title, effArtist, effDur, { loose: true }), 9000),
      withPromiseTimeout(fetchGeniusLyrics(title, effArtist, { noFallback: true }), 9000)
    ]);
    const options = [];
    const addOne = (provider, found, extraLabel = '') => {
      if (!found) return;
      const text = typeof found === 'string' ? found : (found.syncedLyrics || found.plainLyrics || '');
      if (!text.trim() || hasBrokenLyricText(text)) return;
      options.push({
        provider,
        title: (typeof found === 'object' && found.trackName) || title,
        artist: (typeof found === 'object' && found.artistName) || effArtist,
        album: extraLabel || '',
        duration: (typeof found === 'object' && Number(found.duration)) || 0,
        lyrics: text
      });
    };
    addOne('ytmusic', ytmNative, 'Sinkron Video Asli');
    addOne('apple_ttml', appleTtml, appleTtml?.hasWordSync ? 'Word Sync Studio' : 'Studio Master');
    for (const opt of lrclib || []) {
      if (!hasBrokenLyricText(opt.lyrics)) options.push(opt);
    }
    addOne('musixmatch', musixmatch);
    addOne('kugou', kugou);
    addOne('netease', netease);
    addOne('genius', genius);
    for (const opt of options) opt.synced = /\[\d{1,3}:\d{2}/.test(opt.lyrics);
    // Deduplicate functionally identical lyrics (ignoring sub-second LRC timestamp jitter across album re-releases)
    const deduped = [];
    const seenSig = new Set();
    for (const opt of options) {
      const rawLyr = String(opt.lyrics || '');
      const firstTsMatch = rawLyr.match(/\[(\d{1,3}):(\d{2})(?:[.:]\d+)?\]/);
      const firstTsBucket = firstTsMatch
        ? Math.round((parseInt(firstTsMatch[1], 10) * 60 + parseInt(firstTsMatch[2], 10)) / 2)
        : -1;
      const plainSig = rawLyr
        .replace(/\[\d{1,3}:\d{2}(?:[.:]\d+)?\]/g, '')
        .replace(/<\d{1,3}:\d{2}(?:[.:]\d+)?>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
        .slice(0, 180);
      const durBucket = Math.round((Number(opt.duration) || 0) / 2);
      const sig = `${opt.provider}|${opt.synced ? 1 : 0}|${durBucket}|${firstTsBucket}|${plainSig}`;
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);
      deduped.push(opt);
    }
    // Sort first-party YTMusic & Apple TTML first, then synced matches closest to effDur
    const providerRank = (p) => (p === 'ytmusic' ? 0 : (p === 'apple_ttml' ? 1 : 2));
    deduped.sort((a, b) => {
      if (a.synced !== b.synced) return a.synced ? -1 : 1;
      const ra = providerRank(a.provider);
      const rb = providerRank(b.provider);
      if (ra !== rb) return ra - rb;
      if (effDur > 20 && a.duration > 20 && b.duration > 20) {
        return Math.abs(a.duration - effDur) - Math.abs(b.duration - effDur);
      }
      return 0;
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, options: deduped }));
  }

  async function handleLyricsAlign(req, res) {
    let body = '';
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'payload too large' }));
      }
    });
    req.on('end', async () => {
      if (aborted || res.writableEnded) return;
      try {
        const payload = safeJsonParse(body, {});
        const lines = Array.isArray(payload.lines) ? payload.lines : [];
        if (lines.length < 3) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: 1, reason: 'too_few_lines' }));
        }

        const rawTrackId = cleanTrackId(payload.resolvedId || payload.trackId || '');
        const altTrackId = cleanTrackId(payload.trackId || '');
        const rawSrc = String(payload.streamUrl || '').trim();
        const localFilePath = String(payload.localPath || '').trim();

        let audioInput = '';
        let audioIdent = rawTrackId || altTrackId || '';

        // 1. Direct local library file
        if (localFilePath && fs.existsSync(localFilePath)) {
          audioInput = localFilePath;
          audioIdent = localFilePath;
        }

        // 2. Parse /api/local-track?id=... or /api/downloaded-track?name=... directly to disk path (fastest: ~250ms, zero HTTP overhead!)
        if (!audioInput && rawSrc) {
          try {
            const parsedSrc = new URL(rawSrc, `http://127.0.0.1:${getActivePort()}`);
            if (parsedSrc.pathname === '/api/local-track') {
              const lid = cleanTrackId(parsedSrc.searchParams.get('id') || '');
              const found = lid ? await findCachedFile(lid) : null;
              if (found && fs.existsSync(found)) {
                audioInput = found;
                audioIdent = lid || found;
              }
            } else if (parsedSrc.pathname === '/api/downloaded-track') {
              const fname = path.basename(parsedSrc.searchParams.get('name') || '');
              const dlDir = resolveDownloadDir();
              if (dlDir && fname) {
                const fullDl = path.join(dlDir, fname);
                if (fs.existsSync(fullDl)) {
                  audioInput = fullDl;
                  audioIdent = fullDl;
                }
              }
            } else if (parsedSrc.pathname === '/api/audio-proxy') {
              const inner = parsedSrc.searchParams.get('url') || '';
              if (inner && /^https?:\/\//i.test(inner) && isSafeMediaUrl(inner)) {
                audioInput = inner;
              }
            } else if (parsedSrc.protocol === 'file:') {
              const fp = url.fileURLToPath(parsedSrc);
              if (fp && fs.existsSync(fp)) {
                audioInput = fp;
                audioIdent = fp;
              }
            }
          } catch (_) {}
        }

        // 3. Check local disk cache by resolvedId / trackId (prefers local file over network HTTP stream, but never overrides a verified local library file!)
        if (!audioInput || /^https?:\/\//i.test(audioInput)) {
          for (const cid of [rawTrackId, altTrackId]) {
            if (!cid) continue;
            const found = await findCachedFile(cid);
            if (found && fs.existsSync(found)) {
              audioInput = found;
              audioIdent = cid;
              break;
            }
          }
        }

        // 4. Direct safe external HTTP stream URL (e.g. SoundCloud HLS / direct googlevideo URL)
        if (!audioInput && rawSrc && /^https?:\/\//i.test(rawSrc) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)/i.test(rawSrc) && isSafeMediaUrl(rawSrc)) {
          audioInput = rawSrc;
        }

        if (!audioInput) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: 1, reason: 'no_audio_source' }));
        }

        const result = await lyricsAligner.alignLyricsWithAudio({
          audioIdent: audioIdent || `${payload.artist || ''}::${payload.title || ''}`,
          audioInput,
          lines,
          variantKind: String(payload.variantKind || ''),
          initialScale: Number(payload.initialScale) || 1.0,
          lyricsSource: String(payload.lyricsSource || ''),
          audioDuration: Number(payload.audioDuration) || 0,
          lyricsDuration: Number(payload.lyricsDuration) || 0
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: 1, error: err.message }));
      }
    });
  }

  async function handleAudioOptions(res, title, artist, duration = 0, trackId = '') {
    let effTitle = String(title || '').trim();
    let effArtist = String(artist || '').trim();
    let effDur = (Math.round(Number(duration) || 0) === 228) ? 0 : (Number(duration) || 0);
    let spotifyReference = null;
    const spId = normalizeSpotifyEntityId(trackId);
    if (spId) {
      const spRef = await fetchSpotifyTrackEmbedMeta(spId).catch(() => null);
      if (spRef) {
        spotifyReference = spRef;
        if (spRef.title && !effTitle) effTitle = spRef.title;
        if (spRef.artist && streamMatcher.isGenericArtist(effArtist)) effArtist = spRef.artist;
        if (spRef.duration > 20 && !effDur) effDur = spRef.duration;
      }
    }
    const q = `${streamMatcher.isGenericArtist(effArtist) ? '' : effArtist} ${effTitle}`.trim();
    if (!q) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, options: [], spotifyReference }));
    }
    const [ytmHits, ytHits, scHits] = await Promise.all([
      withPromiseTimeout(ytmusicSearch(q, { limit: 10, timeoutMs: 4500, maxRetries: 0, fallback: false }), 5000),
      withPromiseTimeout(directYoutubeSearch(q, false, 10), 5000),
      withPromiseTimeout(fetchSoundCloudSearch(q, 8), 5000)
    ]);
    const seen = new Set();
    const options = [];
    const pushList = (list, defaultPlat) => {
      for (const c of Array.isArray(list) ? list : []) {
        if (!c || (!c.id && !c.url)) continue;
        const plat = c.platform || defaultPlat;
        const id = String(c.id || c.videoId || '').trim();
        const key = `${plat}::${id || c.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = {
          id,
          title: c.title || '',
          artist: c.artist || '',
          duration: Number(c.duration) || 0,
          thumbnail: c.thumbnail || c.cover || (plat !== 'soundcloud' && /^[a-zA-Z0-9_-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : ''),
          platform: plat,
          url: c.url || (plat !== 'soundcloud' && /^[a-zA-Z0-9_-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : ''),
          isOfficial: plat === 'ytmusic' || /\s-\s*topic\b/i.test(c.artist || '')
        };
        item._rank = scoreImportedCandidate(effTitle || q, effArtist || '', effDur, item);
        options.push(item);
      }
    };
    pushList(ytmHits, 'ytmusic');
    pushList(ytHits, 'youtube');
    pushList(scHits, 'soundcloud');
    options.sort((a, b) => (b._rank || 0) - (a._rank || 0));
    const cleaned = options.slice(0, 24).map(({ _rank, ...rest }) => rest);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, options: cleaned, spotifyReference, resolvedQuery: { title: effTitle, artist: effArtist, duration: effDur } }));
  }

  async function handleSaveCustomLyrics(req, res, title, artist) {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', async () => {
      try {
        const { lyrics, reset } = JSON.parse(body);
        if (reset) {
          for (const p of [getCustomLyricsPath(title, artist), legacyCustomLyricsPath(title, artist)]) {
            await fs.promises.unlink(p).catch(() => {});
          }
          lyricsCache.clear();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        }
        if (typeof lyrics !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'No lyrics provided' }));
        }

        const customPath = getCustomLyricsPath(title, artist);
        await fs.promises.writeFile(customPath, lyrics, 'utf-8');

        lyricsCache.clear();

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
  }


  return {
    extractSpeedVariantKind,
    decodeUtf8Chunks,
    hasWrongScriptLyrics,
    normalizeLyricMeta,
    normalizeBaseLyricTitle,
    isStrictLyricMatch,
    isDurationMismatchedSyncedLyrics,
    pickBestLrcLibCandidate,
    fetchLyricsDirect,
    fetchGeniusLyrics,
    parseYrc,
    fetchLrcLib,
    fetchMusixmatchLyrics,
    fetchKugouLyrics,
    fetchNeteaseLyrics,
    fetchNetEaseWords,
    isLyricsExplicit,
    handleLyrics,
    handleLyricsOptions,
    handleLyricsAlign,
    handleAudioOptions,
    handleSaveCustomLyrics
  };
}

module.exports = { createLyricsServiceRoutes };
