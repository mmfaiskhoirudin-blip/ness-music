'use strict';

/**
 * Live Online Search Autocomplete & Instant Song/Artist Suggestions Engine for NESS.
 * Combines YouTube Music InnerTube `music/get_search_suggestions` (~70-180ms:
 * real-time query completions / kata penyambung + direct playable songs & artists)
 * with fast Deezer / SoundCloud track enrichment (~250-350ms, capped at 750ms).
 */
const https = require('https');

const SUGGEST_CACHE_TTL_MS = 3 * 60 * 1000;
const SUGGEST_CACHE_MAX = 240;
const suggestCache = new Map();

const keepAliveAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 15000
});

const SPAM_SUGGEST_RE = /\b(ai\s*cover|ai\s*generated|ai\s*song|suno|udio|type\s*beat|free\s*beat|ringtone|sound\s*effect|1\s*hour|10\s*hours|karaoke|backing\s*track)\b/i;

function clearSuggestCache() {
  suggestCache.clear();
}

function setSuggestCache(key, value) {
  if (suggestCache.has(key)) suggestCache.delete(key);
  suggestCache.set(key, { value, expiresAt: Date.now() + SUGGEST_CACHE_TTL_MS });
  while (suggestCache.size > SUGGEST_CACHE_MAX) {
    const oldest = suggestCache.keys().next().value;
    suggestCache.delete(oldest);
  }
}

function getSuggestCache(key) {
  const hit = suggestCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    suggestCache.delete(key);
    return null;
  }
  return hit.value;
}

function normText(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalTrackKey(artist, title) {
  const cleanTitle = normText(
    String(title || '')
      .replace(/[\(\[]\s*(?:feat\.?|ft\.?|with)\s+[^\)\]]+[\)\]]/gi, '')
      .replace(/\((?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\)/gi, '')
      .replace(/\[(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|lyrics?|audio|visualizer|hd|hq|4k)\]/gi, '')
  );
  const primaryArtist = normText(
    String(artist || '')
      .replace(/\s*-\s*topic$/i, '')
      .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
  );
  if (!cleanTitle) return '';
  return `${primaryArtist}::${cleanTitle}`;
}

function upgradeThumbUrl(urlStr) {
  const s = String(urlStr || '').trim();
  if (!s) return '';
  if (/googleusercontent\.com|ggpht\.com/i.test(s)) {
    return s.replace(/=w\d+-h\d+[^&]*$/i, '=w300-h300-l90-rj');
  }
  return s;
}

function parseYtmSearchSuggestions(json) {
  const queries = [];
  const artists = [];
  const tracks = [];
  const seenQueries = new Set();
  const seenArtists = new Set();
  const seenVids = new Set();

  const sections = Array.isArray(json?.contents) ? json.contents : [];
  for (const sec of sections) {
    const items = Array.isArray(sec?.searchSuggestionsSectionRenderer?.contents)
      ? sec.searchSuggestionsSectionRenderer.contents
      : [];

    for (const entry of items) {
      const sug = entry?.searchSuggestionRenderer;
      if (sug) {
        const text = (Array.isArray(sug.suggestion?.runs) ? sug.suggestion.runs.map((r) => r.text || '').join('') : '')
          || sug.navigationEndpoint?.searchEndpoint?.query
          || '';
        const clean = text.trim();
        const key = clean.toLowerCase();
        if (clean && !seenQueries.has(key)) {
          seenQueries.add(key);
          queries.push(clean);
        }
        continue;
      }

      const item = entry?.musicResponsiveListItemRenderer;
      if (!item) continue;
      const cols = Array.isArray(item.flexColumns) ? item.flexColumns : [];
      const runsOf = (idx) => (cols[idx]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs) || [];
      const title = runsOf(0).map((r) => r.text || '').join('').trim();
      if (!title) continue;

      const subRuns = runsOf(1);
      const subFull = subRuns.map((r) => r.text || '').join('').trim();
      const subParts = subFull
        .split(/\s*[•·]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);

      const thumbs = item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : '';
      const cover = upgradeThumbUrl(rawThumb);

      const vid = item.playlistItemData?.videoId
        || item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId
        || item.navigationEndpoint?.watchEndpoint?.videoId
        || '';
      const browseId = item.navigationEndpoint?.browseEndpoint?.browseId || '';

      if (vid && /^[A-Za-z0-9_-]{11}$/.test(vid)) {
        if (seenVids.has(vid)) continue;
        seenVids.add(vid);

        const typeToken = subParts[0] || '';
        const isTypePrefix = /^(song|video|single|ep|lagu|musik)$/i.test(typeToken);
        const rawParts = isTypePrefix ? subParts.slice(1) : subParts.slice(0);
        const filteredParts = rawParts.filter((p) => !(/\b(plays|views|diputar|kali|streams|listening|ditonton)\b|^\d+(?:[.,]\d+)?\s*[KMB]$/i.test(p) || /^\d+:\d{2}$/.test(p)));
        const rawArtist = filteredParts[0] || '';
        const artist = rawArtist.replace(/\s*-\s*topic$/i, '').trim() || 'Artis';
        const playsPart = subParts.find((p) => /\b(plays|views|diputar|kali|streams)\b/i.test(p)) || '';

        if (SPAM_SUGGEST_RE.test(`${title} ${artist}`)) continue;

        tracks.push({
          id: vid,
          title,
          artist,
          duration: 0,
          cover: cover || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          thumbnail: cover || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          platform: 'ytmusic',
          source: 'ytmusic',
          url: `https://www.youtube.com/watch?v=${vid}`,
          plays: playsPart
        });
      } else if (browseId && (/^UC|^FE/i.test(browseId) || /monthly audience|artist|artis|subscriber/i.test(subFull))) {
        const aKey = normText(title);
        if (!aKey || seenArtists.has(aKey)) continue;
        seenArtists.add(aKey);
        artists.push({
          name: title,
          subtitle: subFull || 'Artis',
          cover,
          browseId
        });
      }
    }
  }

  return { queries, artists, tracks };
}

function prefixRelevanceScore(query, text, artist = '') {
  const q = normText(query);
  if (!q) return 0;
  const t = normText(text);
  const a = normText(artist);
  let score = 0;

  if (t === q) score += 120;
  else if (t.startsWith(q)) score += 90;
  else if (t.split(' ').some((w) => w.startsWith(q))) score += 55;
  else if (t.includes(q)) score += 30;

  if (a) {
    if (a === q) score += 100;
    else if (a.startsWith(q)) score += 75;
    else if (a.split(' ').some((w) => w.startsWith(q))) score += 45;
    else if (a.includes(q)) score += 20;
  }

  return score;
}

function rankAndMergeSuggestions(query, ytmData, extraTracks = [], opts = {}) {
  const maxQueries = Math.max(1, Math.min(8, Number(opts.maxQueries) || 6));
  const maxArtists = Math.max(0, Math.min(4, Number(opts.maxArtists) || 2));
  const maxTracks = Math.max(1, Math.min(10, Number(opts.maxTracks) || 6));
  const qNorm = normText(query);

  const queriesOut = [];
  const seenQ = new Set();
  for (const raw of (Array.isArray(ytmData?.queries) ? ytmData.queries : [])) {
    const clean = String(raw || '').trim();
    const k = normText(clean);
    if (!k || seenQ.has(k)) continue;
    seenQ.add(k);
    queriesOut.push({
      text: clean,
      score: prefixRelevanceScore(qNorm, clean) + (queriesOut.length === 0 ? 15 : 0)
    });
  }
  queriesOut.sort((a, b) => b.score - a.score);
  const finalQueries = queriesOut.slice(0, maxQueries).map((x) => x.text);

  const finalArtists = (Array.isArray(ytmData?.artists) ? ytmData.artists : []).slice(0, maxArtists);

  // Merge YTMusic direct tracks first (already have 11-char videoId!), then enrichment tracks
  const merged = [];
  const seenKeys = new Set();
  const seenIds = new Set();

  const pushTrack = (t, sourceBonus) => {
    if (!t || !t.title) return;
    if (SPAM_SUGGEST_RE.test(`${t.title} ${t.artist || ''}`)) return;
    const ck = canonicalTrackKey(t.artist, t.title);
    const idKey = t.id ? String(t.id).toLowerCase() : '';
    if ((ck && seenKeys.has(ck)) || (idKey && seenIds.has(idKey))) return;
    if (ck) seenKeys.add(ck);
    if (idKey) seenIds.add(idKey);

    const rel = prefixRelevanceScore(qNorm, t.title, t.artist);
    merged.push({
      track: {
        id: String(t.id || ''),
        title: String(t.title || '').trim(),
        artist: String(t.artist || 'Artis').trim(),
        duration: Number(t.duration) || 0,
        cover: t.cover || t.thumbnail || '',
        thumbnail: t.thumbnail || t.cover || '',
        platform: t.platform || 'ytmusic',
        source: t.source || t.platform || 'ytmusic',
        url: t.url || (t.id && /^[A-Za-z0-9_-]{11}$/.test(t.id) ? `https://www.youtube.com/watch?v=${t.id}` : ''),
        plays: t.plays || ''
      },
      score: rel + sourceBonus
    });
  };

  (Array.isArray(ytmData?.tracks) ? ytmData.tracks : []).forEach((t, idx) => {
    pushTrack(t, 45 - idx * 4);
  });
  (Array.isArray(extraTracks) ? extraTracks : []).forEach((t, idx) => {
    pushTrack(t, 24 - idx * 3);
  });

  merged.sort((a, b) => b.score - a.score);
  const finalTracks = merged.slice(0, maxTracks).map((x) => x.track);

  return {
    queries: finalQueries,
    artists: finalArtists,
    tracks: finalTracks
  };
}

function postYtmSuggestionsRaw(query, gl = 'ID', timeoutMs = 1600) {
  const body = JSON.stringify({
    input: query,
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20250101.01.00',
        hl: 'en',
        gl: /^[A-Z]{2}$/.test(gl) ? gl : 'ID'
      }
    }
  });

  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = https.request({
        hostname: 'music.youtube.com',
        path: '/youtubei/v1/music/get_search_suggestions?prettyPrint=false',
        method: 'POST',
        family: 4,
        agent: keepAliveAgent,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'Origin': 'https://music.youtube.com',
          'Referer': 'https://music.youtube.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return done(null);
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try { done(JSON.parse(raw)); } catch (_) { done(null); }
        });
      });
      req.setTimeout(timeoutMs, () => { req.destroy(); done(null); });
      req.on('error', () => done(null));
      req.write(body);
      req.end();
    } catch (_) {
      done(null);
    }
  });
}

function fetchDeezerInstantTracks(query, limit = 6, timeoutMs = 750) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = https.request({
        hostname: 'api.deezer.com',
        path: `/search/track?q=${encodeURIComponent(query)}&limit=${Math.max(1, Math.min(10, limit))}`,
        method: 'GET',
        family: 4,
        agent: keepAliveAgent,
        timeout: timeoutMs,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return done([]);
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const json = JSON.parse(raw);
            const list = Array.isArray(json?.data) ? json.data : [];
            const mapped = list.map((item) => {
              const cover = item.album?.cover_medium || item.album?.cover_big || item.album?.cover || '';
              return {
                id: item.id ? `dz-${item.id}` : '',
                title: item.title || '',
                artist: item.artist?.name || 'Artis',
                duration: Number(item.duration) || 0,
                cover,
                thumbnail: cover,
                platform: 'ytmusic',
                source: 'deezer',
                url: ''
              };
            }).filter((t) => t.title && t.artist);
            done(mapped);
          } catch (_) {
            done([]);
          }
        });
      });
      req.setTimeout(timeoutMs, () => { req.destroy(); done([]); });
      req.on('error', () => done([]));
      req.end();
    } catch (_) {
      done([]);
    }
  });
}

function resolveRegionGl(region) {
  const r = String(region || '').trim().toLowerCase();
  if (r === 'id') return 'ID';
  if (r === 'jp') return 'JP';
  if (r === 'kr') return 'KR';
  if (r === 'us') return 'US';
  if (/^[a-z]{2}$/.test(r)) return r.toUpperCase();
  return 'ID';
}

async function fetchSearchSuggestions(query, opts = {}) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ || cleanQ.length > 100) {
    return { success: true, query: cleanQ, queries: [], artists: [], tracks: [] };
  }
  // Skip URLs pasted into search input
  if (/^(?:https?:\/\/|open\.spotify\.com\/|spotify:)/i.test(cleanQ)) {
    return { success: true, query: cleanQ, queries: [], artists: [], tracks: [] };
  }

  const platform = String(opts.platform || 'rifflibrary').toLowerCase();
  const gl = resolveRegionGl(opts.region);
  const cacheKey = `${platform}|${gl}|${cleanQ.toLowerCase()}`;
  const cached = getSuggestCache(cacheKey);
  if (cached) return cached;

  const ytmPromise = postYtmSuggestionsRaw(cleanQ, gl, 1600)
    .then((json) => (json ? parseYtmSearchSuggestions(json) : { queries: [], artists: [], tracks: [] }))
    .catch(() => ({ queries: [], artists: [], tracks: [] }));

  let extraPromise;
  if (platform === 'soundcloud' && typeof opts.soundCloudSearchFn === 'function') {
    extraPromise = Promise.race([
      Promise.resolve(opts.soundCloudSearchFn(cleanQ, 6)).catch(() => []),
      new Promise((r) => setTimeout(() => r([]), 850))
    ]).then((arr) => (Array.isArray(arr) ? arr.slice(0, 6).map((t) => ({
      ...t,
      platform: 'soundcloud',
      source: 'soundcloud',
      cover: t.cover || t.thumbnail || ''
    })) : []));
  } else {
    extraPromise = fetchDeezerInstantTracks(cleanQ, 6, 750).catch(() => []);
  }

  const [ytmData, extraTracks] = await Promise.all([ytmPromise, extraPromise]);
  const merged = rankAndMergeSuggestions(cleanQ, ytmData, extraTracks, {
    maxQueries: 6,
    maxArtists: 2,
    maxTracks: 6
  });

  const payload = {
    success: true,
    query: cleanQ,
    platform,
    queries: merged.queries,
    artists: merged.artists,
    tracks: merged.tracks
  };

  if (payload.queries.length > 0 || payload.tracks.length > 0 || payload.artists.length > 0) {
    setSuggestCache(cacheKey, payload);
  }
  return payload;
}

module.exports = {
  fetchSearchSuggestions,
  parseYtmSearchSuggestions,
  rankAndMergeSuggestions,
  clearSuggestCache,
  canonicalTrackKey,
  prefixRelevanceScore
};
