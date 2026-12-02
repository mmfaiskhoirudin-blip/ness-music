'use strict';

/**
 * Pure stream-guard helpers for NESS Audio Engine.
 * Prevents YouTube datacenter bot-check loops (yt-dlp "Sign in to confirm you're not a bot")
 * and builds clean fallback search queries for fast, zero-error playback.
 */

const YT_BOT_BLOCK_RE = /Sign in to confirm|not a bot|LOGIN_REQUIRED|confirm your age/i;
const YT_URL_RE = /(?:^|\/\/)(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\b/i;

function isYoutubeBotBlockError(message) {
  return YT_BOT_BLOCK_RE.test(String(message || ''));
}

function isYoutubeUrl(url) {
  return YT_URL_RE.test(String(url || ''));
}

function shouldSkipYoutubeYtDlp({ url, hasCookies = false, botBlockedUntil = 0, now = Date.now() } = {}) {
  if (hasCookies) return false;
  if (!isYoutubeUrl(url)) return false;
  return Number(botBlockedUntil) > Number(now);
}

function shouldFallbackToYtDiskDownload({
  rawStreamUrl = '',
  platform = '',
  isHls = false,
  hasFfmpeg = false,
  hasCookies = false,
  botBlockedUntil = 0,
  now = Date.now()
} = {}) {
  const urlStr = String(rawStreamUrl || '');
  const plat = String(platform || '').toLowerCase();
  if (isHls || urlStr.includes('.m3u8')) return false;
  if (plat === 'soundcloud' || /soundcloud|sndcdn/i.test(urlStr)) return false;
  if (!hasCookies && Number(botBlockedUntil) > Number(now)) return false;
  if (!hasFfmpeg && isHls) return false;
  return true;
}

function buildSoundCloudFallbackQueries(artist = '', title = '', rawQuery = '') {
  const clean = (s) => String(s || '')
    .replace(/\([^)]*(?:official|video|audio|lyrics|lyric|visualizer|hd|4k|mv|feat\.?|ft\.?)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const a = clean(artist);
  const t = clean(title);
  const r = clean(rawQuery);

  const candidates = [];
  const pushUnique = (q) => {
    const val = String(q || '').trim();
    if (!val || val.length < 2) return;
    if (!candidates.some((c) => c.toLowerCase() === val.toLowerCase())) {
      candidates.push(val);
    }
  };

  if (a && t) {
    pushUnique(`${a} ${t}`);
    // Primary artist before feat/comma
    const primaryArtist = a.split(/,|&|feat\.|ft\.|x\s/i)[0].trim();
    if (primaryArtist && primaryArtist.toLowerCase() !== a.toLowerCase()) {
      pushUnique(`${primaryArtist} ${t}`);
    }
  }
  if (r) pushUnique(r);
  if (t && t.length >= 3) pushUnique(t);

  return candidates;
}

/**
 * Pure LRU pruning selector for auto-cached streams & thumbnails.
 * Protected entries (explicitOffline downloads & userSelected pinned tracks) are NEVER pruned.
 * @param {Array<{name:string, fullPath?:string, size:number, mtimeMs:number, protected?:boolean}>} entries
 * @param {number} maxBytes
 * @returns {Array} subset of unprotected entries to remove (oldest mtimeMs first)
 */
function selectAutoCacheFilesToPrune(entries, maxBytes) {
  const limit = Number(maxBytes);
  if (!Array.isArray(entries) || !Number.isFinite(limit) || limit < 0) return [];
  const candidates = entries
    .filter((e) => e && !e.protected && Number.isFinite(Number(e.size)) && Number(e.size) > 0)
    .sort((a, b) => {
      const ta = Number(a.mtimeMs) || 0;
      const tb = Number(b.mtimeMs) || 0;
      if (ta !== tb) return ta - tb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

  let totalBytes = 0;
  for (const item of candidates) totalBytes += Number(item.size);
  if (totalBytes <= limit) return [];

  const toRemove = [];
  for (const item of candidates) {
    if (totalBytes <= limit) break;
    toRemove.push(item);
    totalBytes -= Number(item.size);
  }
  return toRemove;
}

const NESS_DEFAULT_PORT = 38479;

function parseNessPortFromArgv(argv, fallback = NESS_DEFAULT_PORT) {
  if (Array.isArray(argv)) {
    const arg = argv.find((a) => typeof a === 'string' && a.startsWith('--ness-port='));
    if (arg) {
      const n = parseInt(arg.slice('--ness-port='.length), 10);
      if (Number.isFinite(n) && n > 0 && n <= 65535) return n;
    }
  }
  return fallback;
}

module.exports = {
  NESS_DEFAULT_PORT,
  parseNessPortFromArgv,
  isYoutubeBotBlockError,
  isYoutubeUrl,
  shouldSkipYoutubeYtDlp,
  shouldFallbackToYtDiskDownload,
  buildSoundCloudFallbackQueries,
  selectAutoCacheFilesToPrune
};
