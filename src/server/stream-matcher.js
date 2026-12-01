'use strict';

const fs = require('fs');
const path = require('path');

const GENERIC_ARTISTS = new Set([
  '',
  'unknown',
  'unknown artist',
  'various',
  'various artists',
  'va',
  'soundtrack',
  'original soundtrack',
  'ost',
  'music',
  'audio',
  'artist'
]);

const ARTIST_STOPWORDS = new Set([
  'the', 'and', 'feat', 'ft', 'featuring', 'with', 'x', 'vs',
  'official', 'topic', 'vevo', 'music', 'records', 'record',
  'entertainment', 'channel', 'tv', 'audio', 'video', 'lyrics',
  'prod', 'by', 'presents', 'studio', 'studios', 'sound', 'sounds'
]);

const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'at', 'in', 'on', 'for', 'and', 'or', 'my', 'your', 'me', 'you', 'i'
]);

const HOMOGLYPH_MAP = {
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H',
  '\u0399': 'I', '\u039A': 'K', '\u039C': 'M', '\u039D': 'N', '\u039F': 'O',
  '\u03A1': 'P', '\u03A4': 'T', '\u03A5': 'Y', '\u03A7': 'X',
  '\u03BF': 'o', '\u03B1': 'a', '\u03B5': 'e', '\u03B9': 'i', '\u03BA': 'k',
  '\u03BD': 'v', '\u03C1': 'p', '\u03C4': 't', '\u03C5': 'u', '\u03C7': 'x',
  '\u0410': 'A', '\u0412': 'B', '\u0415': 'E', '\u041A': 'K', '\u041C': 'M',
  '\u041D': 'H', '\u041E': 'O', '\u0420': 'P', '\u0421': 'C', '\u0422': 'T',
  '\u0423': 'Y', '\u0425': 'X',
  '\u0430': 'a', '\u0435': 'e', '\u043A': 'k', '\u043C': 'm', '\u043E': 'o',
  '\u0440': 'p', '\u0441': 'c', '\u0442': 't', '\u0443': 'y', '\u0445': 'x'
};

function foldText(str) {
  const s = String(str || '').normalize('NFKC');
  if (!/[A-Za-z]/.test(s)) return s;
  return s.replace(/[\u0391-\u03C7\u0410-\u0445]/g, (ch) => HOMOGLYPH_MAP[ch] || ch);
}

/**
 * Normalizes stylized leetspeak/punctuation inside words while leaving normal
 * punctuation & standalone numbers (years, track numbers) untouched.
 * Examples: "L!!!!ght" -> "Light", "P!nk" -> "Pink", "Ke$ha" -> "Kesha", "$uicideboy$" -> "suicideboys".
 */
function foldStylizedWords(str) {
  const s = foldText(str);
  if (!s) return s;
  return s
    .replace(/([A-Za-z])[!|]+([A-Za-z])/g, '$1i$2')
    .replace(/([A-Za-z])@([A-Za-z])/g, '$1a$2')
    .replace(/(^|\s)@([A-Za-z]{2,})/g, '$1a$2')
    .replace(/([A-Za-z])\$+([A-Za-z])/g, '$1s$2')
    .replace(/(^|[\s([{"'])\$+([A-Za-z]{2,})/g, '$1s$2')
    .replace(/([A-Za-z]{2,})\$+(?=$|[\s)\]}"',.!?])/g, '$1s')
    .replace(/([A-Za-z])3([A-Za-z])/g, '$1e$2');
}

function normalizeTokenText(str) {
  return foldStylizedWords(str)
    .replace(/ё/gi, 'е')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYtId(urlOrId) {
  const s = String(urlOrId || '').trim();
  if (!s || /^(cand_|dz_|it_|sp_|ym_|alb_|local_|track_|trk_|sc_|dz-|it-)/i.test(s)) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/embed\/|\/v\/)([a-zA-Z0-9_-]{11})/);
  return (m && !/^(cand_|dz_|it_|sp_|ym_|sc_)/i.test(m[1])) ? m[1] : '';
}

function normalizePlatform(platform, trackUrl = '', cleanId = '') {
  const p = String(platform || '').toLowerCase().trim();
  const u = String(trackUrl || '').toLowerCase();
  const id = String(cleanId || '').trim();
  if (p === 'soundcloud' || u.includes('soundcloud.com') || /^sc_/i.test(id)) return 'soundcloud';
  if (p === 'spotify' || /^sp_/i.test(id)) return 'spotify';
  if (p === 'deezer' || /^dz[-_]/i.test(id)) return 'deezer';
  if (p === 'itunes' || /^it[-_]/i.test(id)) return 'itunes';
  if (p === 'youtube') return 'youtube';
  if (p === 'ytmusic') return 'ytmusic';
  if (p === 'local') return 'local';
  if (extractYtId(id) || u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  return p || 'ytmusic';
}

/**
 * Returns true when the requested track points to a specific native playable
 * source (a SoundCloud track URL/ID or a real 11-char YouTube/YT Music videoId).
 * Tracks with an explicit playable source MUST NEVER be hijacked by fuzzy
 * title/artist disk caches or cross-platform saved-source lookups.
 */
function hasExplicitPlayableSource({ platform = '', cleanId = '', trackUrl = '' } = {}) {
  const normPlat = normalizePlatform(platform, trackUrl, cleanId);
  if (normPlat === 'soundcloud') {
    return Boolean(
      (trackUrl && /soundcloud\.com/i.test(trackUrl)) ||
      (cleanId && /^(?:sc_)?\d{5,}$/.test(String(cleanId).trim()))
    );
  }
  if (normPlat === 'youtube' || normPlat === 'ytmusic') {
    return Boolean(extractYtId(cleanId) || extractYtId(trackUrl));
  }
  return false;
}

/**
 * Quality-aware RAM cache key that ALWAYS isolates platforms, explicit IDs,
 * SoundCloud URLs, catalog track IDs, and duration buckets.
 */
function buildIsolatedStreamCacheKey({ platform = '', cleanId = '', trackUrl = '', title = '', artist = '', duration = 0, quality = 'high' } = {}) {
  const normPlat = normalizePlatform(platform, trackUrl, cleanId);
  const normQ = normalizeQualityTier(quality);
  const cid = String(cleanId || '').trim().toLowerCase();
  const curl = String(trackUrl || '').trim().toLowerCase();

  if (normPlat === 'soundcloud') {
    const scIdent = curl || cid || `${normalizeTokenText(artist)}::${normalizeTokenText(title)}`;
    return `sc::${scIdent}::${normQ}`;
  }
  const ytId = extractYtId(cleanId) || extractYtId(trackUrl);
  if (ytId && (normPlat === 'youtube' || normPlat === 'ytmusic')) {
    return `${normPlat}::${ytId.toLowerCase()}::${normQ}`;
  }
  if (cid) {
    return `${normPlat}::${cid}::${normQ}`;
  }
  const durBucket = Number(duration) > 20 ? Math.round(Number(duration) / 5) * 5 : 0;
  return `${normPlat}::${normalizeTokenText(artist)}::${normalizeTokenText(title)}::d${durBucket}::${normQ}`;
}

/**
 * Strict saved-source key for catalog-only tracks (Spotify/Deezer/iTunes).
 * Never uses title-only matching so covers/remixes/other platforms can never collide.
 */
function buildCatalogSourceKey({ platform = '', cleanId = '', artist = '', title = '', duration = 0 } = {}) {
  const normPlat = normalizePlatform(platform, '', cleanId);
  const cid = String(cleanId || '').trim();
  if (cid && /^(?:sp_|dz_|dz-|it_|it-|ym_)/i.test(cid)) {
    return `id::${cid}`;
  }
  const a = normalizeTokenText(artist);
  const t = normalizeTokenText(title);
  if (!t) return '';
  const durBucket = Number(duration) > 20 ? Math.round(Number(duration) / 10) * 10 : 0;
  return `${normPlat}::${a || 'unknown'}::${t}${durBucket ? `::d${durBucket}` : ''}`;
}

function normalizeQualityTier(q) {
  const s = String(q || 'high').toLowerCase().trim();
  if (s === 'max') return 'lossless';
  if (s === 'lossless' || s === 'high' || s === 'medium' || s === 'low') return s;
  return 'high';
}

/**
 * Ensures cached audio on disk is only served if it matches the requested quality tier
 * (so switching between Low / Medium / High / Lossless genuinely changes audio quality).
 */
function isCachedQualityCompatible(cachedQuality, requestedQuality, filePath = '') {
  const reqQ = normalizeQualityTier(requestedQuality);
  const ext = path.extname(String(filePath || '')).toLowerCase();
  // True lossless local files satisfy every quality tier
  if (ext === '.flac' || ext === '.wav' || ext === '.alac') return true;

  const cachedQ = cachedQuality ? normalizeQualityTier(cachedQuality) : '';
  if (!cachedQ) {
    // Legacy cache entry without cachedQuality tag: only accept for high/medium if container matches
    if (reqQ === 'low') return false;
    if (reqQ === 'lossless') return ext === '.webm' || ext === '.opus';
    if (reqQ === 'high') return ext === '.webm' || ext === '.opus';
    if (reqQ === 'medium') return ext === '.m4a' || ext === '.mp3';
    return false;
  }
  if (cachedQ === reqQ) return true;
  // Lossless and high share 48kHz Opus on free online streams; medium (128k AAC) and low (49k AAC) stay strictly separate
  if ((reqQ === 'lossless' || reqQ === 'high') && (cachedQ === 'lossless' || cachedQ === 'high')) {
    return ext === '.webm' || ext === '.opus';
  }
  return false;
}

function extractCoreTitleTokens(title) {
  const raw = String(title || '');
  // Prefer the stem outside parentheticals/brackets first so "(One Step From Heaven)" doesn't hijack "I Really Want to Stay at Your House"
  const stem = raw
    .replace(/\s*[\(\[][^)\]]*[\)\]]\s*/g, ' ')
    .replace(/\s*(?:feat\.?|ft\.?|featuring)\s+.+$/i, ' ');
  const primary = normalizeTokenText(stem || raw)
    .split(' ')
    .filter((w) => w.length >= 2 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w));
  const meaningful = primary.filter((w) => !TITLE_STOPWORDS.has(w));
  // If stripping stopwords leaves only 1 generic word (e.g. "Someone to you" -> ["someone"]),
  // keep all tokens >= 2 chars so "Someone to you" cannot falsely match "Someone to everyone".
  return meaningful.length >= 2 ? meaningful : primary;
}

function extractArtistSegments(artist) {
  const raw = foldText(String(artist || ''))
    .replace(/\s*-\s*topic\b/gi, '')
    .replace(/\b(?:vevo|official|records|music\s*channel)\b/gi, '')
    .trim();
  if (!raw) return [];
  const normWhole = normalizeTokenText(raw);
  if (GENERIC_ARTISTS.has(normWhole)) return [];

  const parts = raw
    .split(/[,;&\/+]|\s+(?:feat\.?|ft\.?|featuring|with|x|×)\s+/i)
    .map((p) => normalizeTokenText(p))
    .filter((p) => p && !GENERIC_ARTISTS.has(p));

  return Array.from(new Set(parts));
}

const LEGIT_LABEL_CHANNEL_RE = /\b(?:records|recordings|vevo|official|soundtrack|ost|entertainment|label|music\s*group|publishing|topics?|auto-generated)\b/i;
const IMPOSTOR_CHANNEL_RE = /\b(?:type\s*beat|free\s*beat|beats?|karaoke|backing|tribute|cover|clips?|funks?|rushline|mashups?|lyrics?|lirik|terjemahan|instrumental)\b/i;

function artistHasOverlap(reqArtist, candArtist, candTitle) {
  const segments = extractArtistSegments(reqArtist);
  if (segments.length === 0) return { checked: false, matched: true, channelMatched: true, ratio: 1 };

  const cArt = normalizeTokenText(candArtist);
  const cArtCompact = cArt.replace(/\s+/g, '');
  const cTit = normalizeTokenText(candTitle);
  const cCombined = `${cArt} ${cTit}`.trim();
  if (!cCombined) return { checked: true, matched: false, channelMatched: false, ratio: 0 };

  const cCompact = cCombined.replace(/\s+/g, '');

  const hasWordBoundary = (haystack, needle) => {
    if (!needle) return false;
    if (needle.length <= 5 && /^[a-z0-9]+$/i.test(needle)) {
      return (` ${haystack} `).includes(` ${needle} `);
    }
    return haystack.includes(needle);
  };

  const matchIn = (haystack, haystackCompact) => {
    if (!haystack) return { matched: false, ratio: 0 };
    for (const seg of segments) {
      const segCompact = seg.replace(/\s+/g, '');
      if (segCompact.length >= 2 && (hasWordBoundary(haystack, seg) || (segCompact.length >= 6 && haystackCompact.includes(segCompact)))) {
        return { matched: true, ratio: 1 };
      }
      const tokens = seg.split(' ').filter((w) => !ARTIST_STOPWORDS.has(w) && (w.length >= 2 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w)));
      if (tokens.length > 0) {
        const hits = tokens.filter((tok) => hasWordBoundary(haystack, tok)).length;
        if (hits === tokens.length) return { matched: true, ratio: 1 };
        // For multi-word names (e.g. "Rosa Walton" vs "Rosa"), require >= 50% and at least one distinctive 4+ char token
        if (tokens.length >= 2 && hits >= Math.ceil(tokens.length * 0.5) && tokens.some((tok) => tok.length >= 4 && hasWordBoundary(haystack, tok))) {
          return { matched: true, ratio: hits / tokens.length };
        }
      }
    }
    return { matched: false, ratio: 0 };
  };

  const channelRes = cArt ? matchIn(cArt, cArtCompact) : { matched: false, ratio: 0 };
  if (channelRes.matched) {
    return { checked: true, matched: true, channelMatched: true, ratio: channelRes.ratio };
  }

  const combinedRes = matchIn(cCombined, cCompact);
  if (!cArt) {
    return { checked: true, matched: combinedRes.matched, channelMatched: false, ratio: combinedRes.ratio };
  }

  // When uploader/channel has ZERO overlap with the requested artist (e.g. "ASTIYAN" uploading "My Chemical Romance Helena"),
  // only allow title-echo matching for genuine record labels, official/VEVO/OST channels (e.g. "Lakeshore Records").
  const rawCandArt = foldText(String(candArtist || ''));
  const isLegitLabel = LEGIT_LABEL_CHANNEL_RE.test(rawCandArt) && !IMPOSTOR_CHANNEL_RE.test(rawCandArt);
  if (isLegitLabel && combinedRes.matched) {
    return { checked: true, matched: true, channelMatched: false, isLabelChannel: true, ratio: combinedRes.ratio };
  }

  return { checked: true, matched: false, channelMatched: false, ratio: 0 };
}

const EXTRA_TITLE_IGNORED_WORDS = new Set([
  'official', 'audio', 'video', 'music', 'lyrics', 'lyric', 'lirik', 'terjemahan',
  'mv', 'm', 'v', 'hd', 'hq', '4k', 'uhd', 'ver', 'version', 'single', 'album',
  'ep', 'lp', 'remaster', 'remastered', 'explicit', 'clean', 'uncensored',
  'original', 'studio', 'track', 'song', 'full', 'topic', 'vevo', 'records',
  'visualizer', 'visualiser', 'clip', 'sub', 'indo', 'eng', 'subtitles', 'ost'
]);

const NON_MUSIC_MEDIA_RE = /\b(?:featured\s*cinematics?|cinematics?|story\s*cinematic|game\s*cinematic|character\s*trailer|cinematic\s*trailer|official\s*trailer|launch\s*trailer|teaser\s*trailer|story\s*teaser|character\s*demo|boss\s*theme\s*showcase|collected\s*miscellany|ost\s*preview|album\s*preview|highlight\s*medley|crossfade\s*demo|version\s*\d+(?:\.\d+)?\s*(?:trailer|pv|teaser)|trailer|teaser|cutscene|gameplay|walkthrough|reaction|review)\b/i;

function isWordBoundaryMatch(cFull, cWords, tok) {
  if (!tok) return false;
  if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(tok)) {
    return cFull.includes(tok);
  }
  for (const w of cWords) {
    if (w === tok) return true;
    if (tok.length >= 4 && (w === `${tok}s` || tok === `${w}s` || w === `${tok}es` || tok === `${w}es`)) {
      return true;
    }
  }
  return false;
}

function titleCoreOverlapRatio(reqTitle, candTitle, candArtist = '') {
  const reqTokens = extractCoreTitleTokens(reqTitle);
  if (reqTokens.length === 0) return 1;
  const cFull = normalizeTokenText(`${candTitle || ''} ${candArtist || ''}`);
  if (!cFull) return 0;
  const cWords = cFull.split(' ').filter(Boolean);
  const cCompact = cFull.replace(/\s+/g, '');
  const reqJoined = reqTokens.join('');
  if (reqTokens.length >= 2 && reqJoined.length >= 6 && cCompact.includes(reqJoined)) {
    return 1;
  }
  let hits = 0;
  for (const tok of reqTokens) {
    if (isWordBoundaryMatch(cFull, cWords, tok)) hits++;
  }
  return hits / reqTokens.length;
}

function extractUnexpectedCandTokens(reqTitle, reqArtist, candTitle) {
  let cleanCand = String(candTitle || '')
    .replace(/\s*[\(\[][^)\]]*[\)\]]\s*/g, ' ')
    .replace(/\b(?:feat\.?|ft\.?|featuring)\s+[^-|–—]+?(?=\s*[-–—|])/gi, ' ')
    .replace(/\s*(?:feat\.?|ft\.?|featuring)\s+.+$/i, ' ');
  // If formatted as "Artist - Song", prefer analyzing the title side when reqTitle tokens match it cleanly
  const dashParts = cleanCand.split(/\s+[-–—]\s+/);
  if (dashParts.length === 2) {
    const reqSet = new Set(extractCoreTitleTokens(reqTitle));
    const p0Hits = normalizeTokenText(dashParts[0]).split(' ').filter((w) => reqSet.has(w)).length;
    const p1Hits = normalizeTokenText(dashParts[1]).split(' ').filter((w) => reqSet.has(w)).length;
    if (p1Hits > p0Hits && p1Hits > 0) cleanCand = dashParts[1];
    else if (p0Hits > p1Hits && p0Hits > 0) cleanCand = dashParts[0];
  }
  const candWords = normalizeTokenText(cleanCand).split(' ').filter((w) => w.length >= 2);
  if (candWords.length === 0) return [];

  const reqTitleWords = new Set(normalizeTokenText(reqTitle).split(' ').filter(Boolean));
  const reqArtistWords = new Set(normalizeTokenText(reqArtist).split(' ').filter(Boolean));

  const unexpected = [];
  for (const w of candWords) {
    if (/^(?:19|20)\d{2}$/.test(w)) continue;
    if (TITLE_STOPWORDS.has(w) || ARTIST_STOPWORDS.has(w) || EXTRA_TITLE_IGNORED_WORDS.has(w)) continue;
    if (reqTitleWords.has(w) || reqArtistWords.has(w)) continue;
    let inflected = false;
    if (w.length >= 4) {
      for (const rw of reqTitleWords) {
        if (w === `${rw}s` || rw === `${w}s` || w === `${rw}es` || rw === `${w}es`) {
          inflected = true;
          break;
        }
      }
    }
    if (!inflected) unexpected.push(w);
  }
  return unexpected;
}

/**
 * Strict candidate verification used for:
 *  - Verifying cached/saved YouTube IDs against the requested track
 *  - Filtering Spotify/Deezer/iTunes search candidates before playback
 * Prevents cover artists ("Aftertone" vs "Rosa Walton") and wrong songs
 * ("One Step from Heaven" by The Adventures vs "I Really Want to Stay at Your House (One Step From Heaven)")
 * from ever passing as a match.
 */
function verifyCandidateMatchesTarget({
  candTitle = '',
  candArtist = '',
  candDuration = 0,
  reqTitle = '',
  reqArtist = '',
  reqDuration = 0,
  isBadTitleFn = null
} = {}) {
  if (!reqTitle || !candTitle) return { ok: true, reason: 'insufficient_meta' };

  if (typeof isBadTitleFn === 'function' && isBadTitleFn(`${candTitle} ${candArtist}`, reqTitle, reqArtist)) {
    return { ok: false, reason: 'bad_variant_or_garbage' };
  }

  // 1. Core title stem check (outside parentheticals)
  const reqCoreTokens = extractCoreTitleTokens(reqTitle);
  const coreRatio = titleCoreOverlapRatio(reqTitle, candTitle, candArtist);
  const minCoreRatio = reqCoreTokens.length <= 3 ? 0.72 : 0.55;
  if (coreRatio < minCoreRatio) {
    return { ok: false, reason: 'title_stem_mismatch', coreRatio };
  }

  // 2. Strict artist check when reqArtist is specific (not Various Artists / empty)
  const artCheck = artistHasOverlap(reqArtist, candArtist, candTitle);
  if (artCheck.checked && !artCheck.matched) {
    return { ok: false, reason: 'artist_mismatch', coreRatio };
  }

  // 2b. Guard against trailers / cutscenes / previews and unrequested extra core title words
  // (e.g. "L!!!!ght" vs "SAVING LIGHT - 3.0 Cinematic Trailer", or "All Night" vs "Party All Night")
  const rawReqAllCheck = foldText(`${reqTitle} ${reqArtist}`);
  const rawCandAllCheck = foldText(`${candTitle} ${candArtist}`);
  if (NON_MUSIC_MEDIA_RE.test(rawCandAllCheck) && !NON_MUSIC_MEDIA_RE.test(rawReqAllCheck)) {
    return { ok: false, reason: 'unwanted_non_music_media', coreRatio };
  }
  const unexpectedWords = extractUnexpectedCandTokens(reqTitle, reqArtist, candTitle);
  if (
    (reqCoreTokens.length <= 2 && unexpectedWords.length >= 1) ||
    (reqCoreTokens.length >= 3 && unexpectedWords.length >= Math.max(2, Math.ceil(reqCoreTokens.length * 0.8)))
  ) {
    return { ok: false, reason: 'extra_title_words', unexpectedWords, coreRatio };
  }

  // 3. Producer beats, AI covers, keyboard/instrument covers, & unrequested speed/muffled edits guard
  const rawReqAll = foldText(`${reqTitle} ${reqArtist}`);
  const rawCandAll = foldText(`${candTitle} ${candArtist}`);
  const rawCandArt = foldText(candArtist);
  const rawReqArt = foldText(reqArtist);

  if (/\b(?:type\s*beat|free\s*beat|beats\s*by|prod\.?\s*by)\b/i.test(rawCandAll) && !/\b(?:type\s*beat|free\s*beat|beats\s*by|prod\.?\s*by)\b/i.test(rawReqAll)) {
    return { ok: false, reason: 'unwanted_producer_beat' };
  }
  if (/\bbeats\b/i.test(rawCandArt) && !/\bbeats?\b/i.test(rawReqArt) && !/\bbeats\b/i.test(rawReqAll)) {
    return { ok: false, reason: 'unwanted_producer_beat' };
  }
  if ((/\((?:fast|slow)\)|\[(?:fast|slow)\]|\bfast\s+version\b/i).test(rawCandAll) && !(/\((?:fast|slow)\)|\[(?:fast|slow)\]|\bfast\s+version\b/i).test(rawReqAll)) {
    return { ok: false, reason: 'unwanted_speed_variant' };
  }

  const editionWords = [
    'city pop', 'acoustic', 'piano', 'lofi', 'lo fi', 'orchestra', 'orchestral', 'epic version',
    'metal', 'jazz', 'eurobeat', 'phonk', 'drill', 'synthwave',
    'ai cover', 'suno', 'udio', 'korg', 'pa800', 'pa700', 'pa600', 'yamaha psr', 'organ tunggal',
    'backing version', 'backing track', 'karaoke version', 'minus one',
    'drum cover', 'guitar cover', 'piano cover', 'bass cover', 'violin cover', 'fingerstyle',
    'muffed', 'muffled', 'bassboosted', 'bass boosted', 'pitched', 'instrumental'
  ];
  const normReq = normalizeTokenText(`${reqTitle} ${reqArtist}`);
  const normCand = normalizeTokenText(`${candTitle} ${candArtist}`);
  for (const ed of editionWords) {
    const inReq = normReq.includes(ed);
    const inCand = normCand.includes(ed);
    if (inCand && !inReq) {
      return { ok: false, reason: `unwanted_edition_${ed.replace(/\s+/g, '_')}` };
    }
    if (inReq && !inCand && ed !== 'instrumental' && ed !== 'backing version') {
      return { ok: false, reason: `missing_edition_${ed.replace(/\s+/g, '_')}` };
    }
  }

  // 4. Severe duration mismatch guard (>50s off for standard studio tracks)
  const tDur = Number(reqDuration) || 0;
  const cDur = Number(candDuration) || 0;
  if (tDur > 40 && cDur > 20) {
    const diff = Math.abs(tDur - cDur);
    if (diff > 55) {
      return { ok: false, reason: 'duration_mismatch', diff };
    }
  }

  return { ok: true, reason: 'ok', coreRatio };
}

/**
 * Purges legacy poisoned cache entries and __sources mappings where the saved
 * source's real artist/title does not match the track it was saved under
 * (e.g. "Aftertone" cached for "Rosa Walton", or "The Adventures" cached for
 * "I Really Want To Stay At Your House (One Step From Heaven)").
 */
function purgeMismatchedMetadataEntries(trackMetadataIndex, cacheDir, isBadTitleFn = null) {
  if (!trackMetadataIndex || typeof trackMetadataIndex !== 'object') return { removed: 0, dirty: false };
  let removed = 0;
  let dirty = false;
  const exts = ['.opus', '.webm', '.m4a', '.mp3'];
  const idsToDeleteFiles = new Set();

  if (trackMetadataIndex.__sources && typeof trackMetadataIndex.__sources === 'object') {
    for (const [k, val] of Object.entries(trackMetadataIndex.__sources)) {
      if (!val || typeof val !== 'object') continue;
      const sm = val.sourceMeta || {};
      if (val.userSelected === true || sm.userSelected === true) continue;
      const reqTitle = val.title || '';
      const reqArtist = val.artist || '';
      const candTitle = sm.title || '';
      const candArtist = sm.artist || '';
      const isGenericArtistKey = /^(?:various artists|unknown artist)::/i.test(k);
      const check = (reqTitle && candTitle)
        ? verifyCandidateMatchesTarget({ candTitle, candArtist, reqTitle, reqArtist, isBadTitleFn })
        : { ok: true };

      if (isGenericArtistKey || !check.ok) {
        if (val.resolvedId) {
          idsToDeleteFiles.add(String(val.resolvedId));
          idsToDeleteFiles.add(`sc_${String(val.resolvedId).replace(/^sc_/i, '')}`);
        }
        delete trackMetadataIndex.__sources[k];
        removed++;
        dirty = true;
      }
    }
  }

  for (const [id, meta] of Object.entries(trackMetadataIndex)) {
    if (id === '__sources' || !meta || typeof meta !== 'object') continue;
    const sm = meta.sourceMeta || {};
    if (meta.userSelected === true || sm.userSelected === true) continue;
    const reqTitle = meta.title || '';
    const reqArtist = meta.artist || '';
    const candTitle = sm.title || '';
    const candArtist = sm.artist || '';
    const isGenericArtistReq = GENERIC_ARTISTS.has(normalizeTokenText(reqArtist)) && Boolean(candArtist);
    const isGenericSuspicious = isGenericArtistReq && (
      /^trk_/i.test(id) ||
      IMPOSTOR_CHANNEL_RE.test(foldText(`${candArtist} ${candTitle}`)) ||
      GENERIC_ARTISTS.has(normalizeTokenText(candArtist))
    );
    const check = (reqTitle && candTitle)
      ? verifyCandidateMatchesTarget({ candTitle, candArtist, reqTitle, reqArtist, isBadTitleFn })
      : { ok: true };

    if (!check.ok || isGenericSuspicious) {
      idsToDeleteFiles.add(id);
      idsToDeleteFiles.add(`sc_${String(id).replace(/^sc_/i, '')}`);
      if (sm.id) {
        idsToDeleteFiles.add(String(sm.id));
        idsToDeleteFiles.add(`sc_${String(sm.id).replace(/^sc_/i, '')}`);
      }
      delete trackMetadataIndex[id];
      removed++;
      dirty = true;
    }
  }

  if (cacheDir && idsToDeleteFiles.size > 0 && fs.existsSync(cacheDir)) {
    for (const cid of idsToDeleteFiles) {
      const safe = String(cid || '').replace(/[^a-zA-Z0-9_-]/g, '_');
      if (!safe) continue;
      for (const ext of exts) {
        try {
          const fp = path.join(cacheDir, `${safe}${ext}`);
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        } catch (_) {}
      }
    }
  }

  return { removed, dirty };
}

function isGenericArtist(artist) {
  const norm = normalizeTokenText(artist);
  return !norm || GENERIC_ARTISTS.has(norm);
}

/**
 * Legacy Spotify/playlist imports stored a bogus placeholder duration of 228s
 * (3:48) on 85%+ of tracks. Treating 228s as a hard duration filter causes
 * official shorter/longer tracks (e.g. 112s, 126s, 162s) to be falsely rejected.
 */
function isLikelyPlaceholderDuration(duration, { hasExplicitSource = false, cleanId = '' } = {}) {
  const d = Math.round(Number(duration) || 0);
  if (d <= 0) return true;
  if (d === 228 && !hasExplicitSource && !extractYtId(cleanId)) return true;
  return false;
}

/**
 * Orphan disk cache files (empty/missing metadata entry) or catalog-prefixed
 * (`sp_*`, `sc_sp_*`, `dz_*`, `it_*`, `trk_*`) cache files lacking verified sourceMeta
 * cannot be validated against the target source and must be treated as unverified.
 */
function isUnverifiedLegacyTrackCache(cachedId, indexedMeta) {
  const cid = String(cachedId || '').trim();
  const isCatalogOrLegacy = /^(?:trk_|sp_|sc_sp_|dz_|dz-|it_|it-|ym_)/i.test(cid);
  if (!isCatalogOrLegacy) return false;
  if (!indexedMeta || typeof indexedMeta !== 'object' || Object.keys(indexedMeta).length === 0) {
    return true;
  }
  const sm = indexedMeta.sourceMeta || {};
  const realYt = extractYtId(sm.id || indexedMeta.resolvedId || indexedMeta.id || '');
  if (realYt) return false;
  const plat = String(sm.platform || indexedMeta.platform || '').toLowerCase();
  if (plat === 'soundcloud' && (/^\d{5,}$/.test(String(sm.id || '')) || /soundcloud\.com/i.test(String(sm.url || '')))) {
    return false;
  }
  return true;
}

function purgeUnverifiedLegacyCacheFiles(cacheDir, trackMetadataIndex) {
  if (!cacheDir || !fs.existsSync(cacheDir)) return { removed: 0, dirty: false };
  const marker = path.join(cacheDir, '.trk-verified-v3');
  if (fs.existsSync(marker)) return { removed: 0, dirty: false };
  let removed = 0;
  let dirty = false;
  try {
    const files = fs.readdirSync(cacheDir);
    for (const name of files) {
      if (!/\.(opus|webm|m4a|mp3)$/i.test(name) || name.includes('.temp.')) continue;
      const base = path.basename(name, path.extname(name));
      const meta = trackMetadataIndex && trackMetadataIndex[base];
      if (isUnverifiedLegacyTrackCache(base, meta)) {
        try { fs.unlinkSync(path.join(cacheDir, name)); } catch (_) {}
        if (trackMetadataIndex && trackMetadataIndex[base]) {
          delete trackMetadataIndex[base];
          dirty = true;
        }
        removed++;
      }
    }
    fs.writeFileSync(marker, String(Date.now()));
  } catch (_) {}
  return { removed, dirty };
}

module.exports = {
  foldText,
  foldStylizedWords,
  normalizeTokenText,
  extractYtId,
  normalizePlatform,
  normalizeQualityTier,
  hasExplicitPlayableSource,
  buildIsolatedStreamCacheKey,
  buildCatalogSourceKey,
  isCachedQualityCompatible,
  extractCoreTitleTokens,
  extractArtistSegments,
  artistHasOverlap,
  titleCoreOverlapRatio,
  verifyCandidateMatchesTarget,
  purgeMismatchedMetadataEntries,
  isGenericArtist,
  isLikelyPlaceholderDuration,
  isUnverifiedLegacyTrackCache,
  purgeUnverifiedLegacyCacheFiles
};
