'use strict';

/**
 * NESS Lyrics Precision Engine (`src/server/lyrics-aligner.js`)
 *
 * Solves cross-provider lyrics desynchronization & vocal/instrumental blind spots via 3 pillars:
 *  1. First-party / studio-curated timed lyric providers with exact start + end timestamps:
 *     - YouTube Music Native Timed Lyrics (`MPLYt_` via ANDROID_MUSIC InnerTube — bound 1:1 to playing videoId, includes `♪` instrumental cues)
 *     - BetterLyrics Apple Music TTML (`<p begin end>` + word-level `<span begin end>` — zero crowdsourced MV poisoning)
 *  2. Fast local FFmpeg 4-channel Acoustic DSP Vocal-Activity Extractor (~250-550ms):
 *     - Extracts a 10 Hz vocal probability curve from cached files OR live HTTP streams
 *     - Stereo center-channel vocal isolation (280-3400Hz Mid vs Side) + Mono formant-vs-bass fallback
 *  3. Normalized Cross-Correlation (NCC) Audio-to-Lyrics Aligner:
 *     - 1D global offset recovery across [-30s, +45s] (fixes Music Video skits, fan upload intros, SoundCloud padding, remaster shifts)
 *     - 2D tempo-scale + offset recovery for slowed/sped-up/nightcore tracks (immune to reverb outro tails)
 *     - Strict confidence gating (zero false-positive shifts on already-synced studio tracks)
 *     - Compact 2 Hz vocal-activity bins (`vocalBins`) for acoustic instrumental-break refinement
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { DATA_DIR, resolveBinary } = require('../shared/platform');

const ALIGN_CACHE_PATH = path.join(DATA_DIR, 'lyrics-align-cache.json');
const MAX_ALIGN_CACHE_ENTRIES = 400;
const MAX_CONCURRENT_FFMPEG = 2;

let alignDiskCache = null;
let alignCacheSaveTimer = null;
let activeFfmpegJobs = 0;
const ffmpegQueue = [];
const inflightAlignments = new Map();

// ============================================================================
// Persistent Disk Cache for Acoustic Alignment Results
// ============================================================================
function loadAlignCache() {
  if (alignDiskCache) return alignDiskCache;
  try {
    if (fs.existsSync(ALIGN_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(ALIGN_CACHE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        alignDiskCache = parsed;
        return alignDiskCache;
      }
    }
  } catch (_) {}
  alignDiskCache = {};
  return alignDiskCache;
}

function scheduleSaveAlignCache() {
  if (alignCacheSaveTimer) return;
  alignCacheSaveTimer = setTimeout(() => {
    alignCacheSaveTimer = null;
    try {
      if (!alignDiskCache) return;
      const keys = Object.keys(alignDiskCache);
      if (keys.length > MAX_ALIGN_CACHE_ENTRIES) {
        keys
          .sort((a, b) => (alignDiskCache[a]?.ts || 0) - (alignDiskCache[b]?.ts || 0))
          .slice(0, keys.length - MAX_ALIGN_CACHE_ENTRIES)
          .forEach((k) => delete alignDiskCache[k]);
      }
      fs.mkdirSync(path.dirname(ALIGN_CACHE_PATH), { recursive: true });
      fs.writeFileSync(ALIGN_CACHE_PATH, JSON.stringify(alignDiskCache), 'utf8');
    } catch (_) {}
  }, 1200);
  if (typeof alignCacheSaveTimer.unref === 'function') alignCacheSaveTimer.unref();
}

function hashShort(str) {
  return crypto.createHash('sha1').update(String(str || '')).digest('hex').slice(0, 14);
}

// ============================================================================
// XML / TTML Parser (Apple Music / BetterLyrics)
// ============================================================================
function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function parseTtmlTimestamp(ts) {
  if (!ts || typeof ts !== 'string') return null;
  const cleaned = ts.trim().replace(/s$/i, '');
  if (!cleaned) return null;
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

function formatLrcTimestamp(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  const wholeSec = Math.floor(rem);
  const centis = Math.min(99, Math.round((rem - wholeSec) * 100));
  return `[${String(mins).padStart(2, '0')}:${String(wholeSec).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

/**
 * Parses Apple Music TTML XML into structured lines with exact `time`, `endTime`,
 * and optional word-level `words` (`{ start, end, text }`), plus compatible LRC text
 * that explicitly encodes instrumental breaks using empty end-timestamps.
 */
function parseTtmlLyrics(ttmlXml) {
  if (typeof ttmlXml !== 'string' || !ttmlXml.includes('<p')) return null;
  const timingMode = ((ttmlXml.match(/itunes:timing="([^"]+)"/i) || [])[1] || 'Line').toLowerCase();
  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
  const lines = [];
  let pMatch;

  while ((pMatch = pRegex.exec(ttmlXml)) !== null) {
    const pAttrs = pMatch[1] || '';
    const pInner = pMatch[2] || '';
    const begin = parseTtmlTimestamp((pAttrs.match(/\bbegin="([^"]+)"/i) || [])[1]);
    const end = parseTtmlTimestamp((pAttrs.match(/\bend="([^"]+)"/i) || [])[1]);
    if (begin === null) continue;

    // Strip nested background-vocal wrapper tags while keeping inner text legible
    const words = [];
    let sMatch;
    spanRegex.lastIndex = 0;
    while ((sMatch = spanRegex.exec(pInner)) !== null) {
      const sAttrs = sMatch[1] || '';
      const sContent = sMatch[2] || '';
      // Skip outer wrapper spans that contain nested <span> children (e.g. x-bg containers)
      if (/<span\b/i.test(sContent)) continue;
      const wStart = parseTtmlTimestamp((sAttrs.match(/\bbegin="([^"]+)"/i) || [])[1]);
      const wEnd = parseTtmlTimestamp((sAttrs.match(/\bend="([^"]+)"/i) || [])[1]);
      const wText = decodeXmlEntities(sContent.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (wText && wStart !== null) {
        words.push({
          text: wText,
          start: Number(wStart.toFixed(3)),
          end: Number((wEnd !== null && wEnd >= wStart ? wEnd : wStart + 0.35).toFixed(3))
        });
      }
    }

    const fullText = decodeXmlEntities(
      pInner
        .replace(/<span\b[^>]*ttm:role="x-bg"[^>]*>([\s\S]*?)<\/span>/gi, ' ($1) ')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, '')
    ).replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();

    if (!fullText) continue;
    const isMusicCue = /^[\s♪♫•·.\-–—]+$/.test(fullText);
    const resolvedEnd = (end !== null && end > begin)
      ? Number(end.toFixed(3))
      : (words.length > 0 ? words[words.length - 1].end : null);

    lines.push({
      time: Number(begin.toFixed(3)),
      endTime: resolvedEnd,
      text: isMusicCue ? '' : fullText,
      synced: true,
      isInstrumental: isMusicCue,
      words: (!isMusicCue && words.length > 0) ? words : undefined
    });
  }

  if (lines.length === 0) return null;
  lines.sort((a, b) => a.time - b.time);

  const syncedVocalCount = lines.filter((l) => !l.isInstrumental && l.text).length;
  if (syncedVocalCount < 2) return null;

  const lastLine = lines[lines.length - 1];
  const estDuration = Math.round((lastLine.endTime || lastLine.time) + 4);

  return {
    timingMode: timingMode === 'word' || lines.some((l) => l.words && l.words.length > 0) ? 'word' : 'line',
    lines,
    lrc: structuredLinesToLrc(lines),
    duration: estDuration,
    hasWordSync: lines.some((l) => Array.isArray(l.words) && l.words.length > 0)
  };
}

/**
 * Serializes structured lines (with exact `endTime` and `isInstrumental` cues)
 * into clean standard LRC text that preserves exact vocal end timestamps using
 * explicit empty timestamp lines `[mm:ss.xx]` whenever there is a >= 3.2s gap.
 */
function structuredLinesToLrc(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return '';
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (!cur || !Number.isFinite(cur.time)) continue;
    if (cur.isInstrumental || !cur.text) {
      out.push(formatLrcTimestamp(cur.time));
      continue;
    }
    out.push(`${formatLrcTimestamp(cur.time)}${cur.text}`);
    const next = lines[i + 1];
    if (Number.isFinite(cur.endTime) && cur.endTime > cur.time + 0.3) {
      const gapToNext = next && Number.isFinite(next.time) ? (next.time - cur.endTime) : 99;
      if (gapToNext >= 3.2) {
        out.push(formatLrcTimestamp(cur.endTime));
      }
    }
  }
  return out.join('\n');
}

// ============================================================================
// Provider 1: YouTube Music Native Timed Lyrics (`MPLYt_` via ANDROID_MUSIC)
// ============================================================================
async function fetchJsonWithTimeout(url, opts = {}, timeoutMs = 6500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }, opts.headers || {}),
      body: opts.body,
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function findTimedLyricsData(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj.timedLyricsData) && obj.timedLyricsData.length > 0) {
    return obj.timedLyricsData;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const hit = findTimedLyricsData(val);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Fetches first-party synced lyrics directly from YouTube Music for a specific 11-char videoId.
 * Returns exact start/end timestamps + explicit `♪` instrumental cues bound 1:1 to that audio stream.
 */
async function fetchYtmNativeLyrics(videoId) {
  const vid = String(videoId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return null;

  const clientCtx = {
    client: {
      clientName: 'ANDROID_MUSIC',
      clientVersion: '7.21.50',
      hl: 'en',
      gl: 'US'
    }
  };

  const nextJson = await fetchJsonWithTimeout('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'https://music.youtube.com',
      'Referer': 'https://music.youtube.com/'
    },
    body: JSON.stringify({ context: clientCtx, videoId: vid, isAudioOnly: true })
  }, 5500);

  if (!nextJson) return null;
  const browseMatch = JSON.stringify(nextJson).match(/MPLYt_[A-Za-z0-9_-]+/);
  if (!browseMatch) return null;
  const browseId = browseMatch[0];

  const browseJson = await fetchJsonWithTimeout('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'https://music.youtube.com',
      'Referer': 'https://music.youtube.com/'
    },
    body: JSON.stringify({ context: clientCtx, browseId })
  }, 6000);

  if (!browseJson) return null;
  const timedData = findTimedLyricsData(browseJson);
  if (!timedData || timedData.length === 0) return null;

  const lines = [];
  let timedCount = 0;
  for (const item of timedData) {
    if (!item) continue;
    const rawText = String(item.lyricLine || '').trim();
    const cue = item.cueRange;
    const startMs = cue && cue.startTimeMilliseconds !== undefined ? Number(cue.startTimeMilliseconds) : NaN;
    const endMs = cue && cue.endTimeMilliseconds !== undefined ? Number(cue.endTimeMilliseconds) : NaN;
    if (!Number.isFinite(startMs)) continue;
    timedCount++;
    const isMusicCue = !rawText || /^[\s♪♫•·.\-–—]+$/.test(rawText);
    const startSec = Number((startMs / 1000).toFixed(3));
    const endSec = (Number.isFinite(endMs) && endMs > startMs) ? Number((endMs / 1000).toFixed(3)) : null;
    lines.push({
      time: startSec,
      endTime: endSec,
      text: isMusicCue ? '' : rawText,
      synced: true,
      isInstrumental: isMusicCue
    });
  }

  const vocalLines = lines.filter((l) => !l.isInstrumental && l.text);
  if (timedCount < 3 || vocalLines.length < 2) return null;

  lines.sort((a, b) => a.time - b.time);
  const last = lines[lines.length - 1];
  const estDuration = Math.round((last.endTime || last.time) + 4);

  return {
    provider: 'ytmusic',
    browseId,
    videoId: vid,
    timingMode: 'line',
    hasWordSync: false,
    lines,
    syncedLyrics: structuredLinesToLrc(lines),
    duration: estDuration
  };
}

// ============================================================================
// Provider 2: BetterLyrics Apple Music TTML (Word-Level Studio Master Lyrics)
// ============================================================================
async function fetchBetterLyricsTtml(title, artist, durationSec = 0) {
  const cleanT = String(title || '').trim();
  const cleanA = String(artist || '').trim();
  if (!cleanT || !cleanA) return null;

  const qs = new URLSearchParams({ s: cleanT, a: cleanA });
  if (Number(durationSec) > 20) qs.set('d', String(Math.round(Number(durationSec))));

  const data = await fetchJsonWithTimeout(`https://lyrics-api.boidu.dev/getLyrics?${qs.toString()}`, {}, 6500);
  if (!data || typeof data.ttml !== 'string' || !data.ttml.includes('<p')) return null;

  const parsed = parseTtmlLyrics(data.ttml);
  if (!parsed) return null;

  return {
    provider: 'apple_ttml',
    timingMode: parsed.timingMode,
    hasWordSync: parsed.hasWordSync,
    lines: parsed.lines,
    syncedLyrics: parsed.lrc,
    duration: parsed.duration
  };
}

// ============================================================================
// Acoustic DSP Vocal Activity Extractor (FFmpeg 4-Channel 10Hz Profile)
// ============================================================================
function acquireFfmpegSlot() {
  if (activeFfmpegJobs < MAX_CONCURRENT_FFMPEG) {
    activeFfmpegJobs++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    ffmpegQueue.push(resolve);
  });
}

function releaseFfmpegSlot() {
  activeFfmpegJobs = Math.max(0, activeFfmpegJobs - 1);
  if (ffmpegQueue.length > 0 && activeFfmpegJobs < MAX_CONCURRENT_FFMPEG) {
    activeFfmpegJobs++;
    const next = ffmpegQueue.shift();
    if (typeof next === 'function') next();
  }
}

/**
 * Decodes up to `maxSec` seconds of a local file OR HTTP audio stream via FFmpeg
 * into 4 parallel 8kHz mono analysis bands (Mid-Vocal 280-3400Hz, Side-Instrumental
 * 280-3400Hz, Bass <220Hz, Fullband) and computes a 10 Hz vocal activity curve.
 */
async function extractAudioVocalProfile(inputPathOrUrl, opts = {}) {
  const ffmpegBin = resolveBinary('ffmpeg');
  if (!ffmpegBin) return { ok: false, reason: 'ffmpeg_unavailable' };
  const target = String(inputPathOrUrl || '').trim();
  if (!target) return { ok: false, reason: 'empty_input' };

  const isHttp = /^https?:\/\//i.test(target);
  if (!isHttp && !fs.existsSync(target)) {
    return { ok: false, reason: 'file_not_found' };
  }

  const maxSec = Math.max(45, Math.min(240, Number(opts.maxSec) || 160));
  const timeoutMs = Number(opts.timeoutMs) || (isHttp ? 14000 : 10000);

  await acquireFfmpegSlot();
  const t0 = Date.now();
  try {
    const rawPcm = await new Promise((resolve, reject) => {
      const args = [
        '-v', 'error',
        ...(isHttp ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2'] : []),
        '-t', String(maxSec),
        '-i', target,
        '-filter_complex',
        '[0:a]aformat=channel_layouts=stereo,asplit=4[a1][a2][a3][a4];' +
        '[a1]pan=mono|c0=0.5*c0+0.5*c1,highpass=f=280,lowpass=f=3400[mid];' +
        '[a2]pan=mono|c0=0.5*c0-0.5*c1,highpass=f=280,lowpass=f=3400[side];' +
        '[a3]pan=mono|c0=0.5*c0+0.5*c1,lowpass=f=220[bass];' +
        '[a4]pan=mono|c0=0.5*c0+0.5*c1[full];' +
        '[mid][side][bass][full]amerge=inputs=4[out]',
        '-map', '[out]',
        '-ar', '8000',
        '-f', 's16le',
        'pipe:1'
      ];

      const proc = spawn(ffmpegBin, args, { windowsHide: true });
      const chunks = [];
      let totalBytes = 0;
      const MAX_BYTES = 28 * 1024 * 1024;
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { proc.kill('SIGKILL'); } catch (_) {}
        reject(new Error('ffmpeg_timeout'));
      }, timeoutMs);

      proc.stdout.on('data', (chunk) => {
        if (totalBytes + chunk.length <= MAX_BYTES) {
          chunks.push(chunk);
          totalBytes += chunk.length;
        }
      });
      proc.stderr.on('data', () => {});
      proc.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0 && totalBytes >= 6400) {
          resolve(Buffer.concat(chunks, totalBytes));
        } else {
          reject(new Error(`ffmpeg_exit_${code}`));
        }
      });
    });

    return computeVocalProfileFromPcm(rawPcm, Date.now() - t0);
  } catch (err) {
    return { ok: false, elapsedMs: Date.now() - t0, reason: err.message || 'ffmpeg_error' };
  } finally {
    releaseFfmpegSlot();
  }
}

/**
 * Pure-JS DSP feature extraction from 4-channel 8kHz s16le PCM buffer.
 * Exported directly so unit tests can test synthetic audio waveforms deterministically.
 */
function computeVocalProfileFromPcm(buf, elapsedMs = 0) {
  const totalSamples = Math.floor(buf.length / 8); // 4 channels * 2 bytes
  const hop = 800; // 100ms at 8kHz -> 10 Hz frame rate
  const frames = Math.floor(totalSamples / hop);
  if (frames < 50) return { ok: false, elapsedMs, reason: 'audio_too_short' };

  const midArr = new Float32Array(frames);
  const sideArr = new Float32Array(frames);
  const bassArr = new Float32Array(frames);
  const fullRms = new Float32Array(frames);
  let totalMid = 0;
  let totalSide = 0;

  for (let f = 0; f < frames; f++) {
    let sMid = 0;
    let sSide = 0;
    let sBass = 0;
    let sFull = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i++) {
      const off = (base + i) * 8;
      const m = buf.readInt16LE(off) / 32768;
      const s = buf.readInt16LE(off + 2) / 32768;
      const b = buf.readInt16LE(off + 4) / 32768;
      const fl = buf.readInt16LE(off + 6) / 32768;
      sMid += m * m;
      sSide += s * s;
      sBass += b * b;
      sFull += fl * fl;
    }
    midArr[f] = Math.sqrt(sMid / hop);
    sideArr[f] = Math.sqrt(sSide / hop);
    bassArr[f] = Math.sqrt(sBass / hop);
    fullRms[f] = Math.sqrt(sFull / hop);
    totalMid += midArr[f];
    totalSide += sideArr[f];
  }

  const isMono = totalMid > 0 && (totalSide / totalMid) < 0.06;
  const vocalRaw = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const rMid = midArr[f];
    const rSide = sideArr[f];
    const rBass = bassArr[f];
    const rFull = fullRms[f];
    if (rFull < 0.008) {
      vocalRaw[f] = 0;
      continue;
    }
    if (isMono) {
      const vocalDom = rMid / (rMid + rBass + 0.015);
      vocalRaw[f] = rMid * vocalDom;
    } else {
      const centerExcess = Math.max(0, rMid - 0.85 * rSide);
      const bandDom = Math.min(1.5, rMid / (rFull + 0.01));
      vocalRaw[f] = centerExcess * (0.5 + 0.5 * bandDom);
    }
  }

  // Smooth with 5-frame (0.5s) moving average
  const vocalCurve = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    let cnt = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = f + k;
      if (idx >= 0 && idx < frames) {
        sum += vocalRaw[idx];
        cnt++;
      }
    }
    vocalCurve[f] = sum / cnt;
  }

  // Detect leading silence duration (first sustained audio above -38 dBFS)
  let audioStartSec = 0;
  for (let f = 0; f < frames - 3; f++) {
    if (fullRms[f] > 0.012 && fullRms[f + 1] > 0.012 && fullRms[f + 2] > 0.012) {
      audioStartSec = Number((f * 0.1).toFixed(2));
      break;
    }
  }

  // Build compact 2 Hz vocal bins (0..100 normalized percentile) for frontend instrumental refinement
  const sorted = Array.from(vocalCurve).sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0.01;
  const p10 = sorted[Math.floor(sorted.length * 0.10)] || 0;
  const span = Math.max(1e-5, p95 - p10);
  const binCount = Math.floor(frames / 5); // 5 frames of 100ms = 500ms per bin (2 Hz)
  const vocalBins = new Array(binCount);
  for (let b = 0; b < binCount; b++) {
    let sum = 0;
    for (let k = 0; k < 5; k++) sum += vocalCurve[b * 5 + k];
    const norm = Math.max(0, Math.min(1, ((sum / 5) - p10) / span));
    vocalBins[b] = Math.round(norm * 100);
  }

  return {
    ok: true,
    elapsedMs,
    frames,
    durationAnalyzedSec: Number((frames * 0.1).toFixed(1)),
    isMono,
    audioStartSec,
    vocalCurve,
    vocalBins
  };
}

// ============================================================================
// Normalized Cross-Correlation (NCC) Audio-to-Lyrics Aligner
// ============================================================================
function estimateLineVocalDurationSec(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  const cjk = (s.match(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g) || []).length;
  const latinWords = s
    .replace(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const units = latinWords + cjk * 0.55;
  return Math.max(1.8, Math.min(6.8, 1.15 + units * 0.36));
}

function buildLyricsVocalMask(lines, totalFrames, scale = 1.0) {
  const mask = new Float32Array(totalFrames);
  if (!Array.isArray(lines) || lines.length === 0) return mask;
  const s = Number(scale) > 0.2 ? Number(scale) : 1.0;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || ln.isInstrumental || !ln.text) continue;
    const start = (Number(ln.time) || 0) / s;
    let end = Number.isFinite(Number(ln.endTime)) && Number(ln.endTime) > Number(ln.time)
      ? (Number(ln.endTime) / s)
      : NaN;
    if (!Number.isFinite(end)) {
      let nextStart = start + 6.8;
      for (let j = i + 1; j < lines.length; j++) {
        if (Number.isFinite(Number(lines[j]?.time))) {
          nextStart = Number(lines[j].time) / s;
          break;
        }
      }
      const est = estimateLineVocalDurationSec(ln.text) / s;
      end = Math.min(nextStart, start + est);
    }
    if (end <= start) continue;
    const f0 = Math.max(0, Math.floor(start * 10));
    const f1 = Math.min(totalFrames, Math.ceil(end * 10));
    for (let f = f0; f < f1; f++) mask[f] = 1.0;
  }
  return mask;
}

function zNormalize(arr) {
  const N = arr.length;
  let mean = 0;
  for (let i = 0; i < N; i++) mean += arr[i];
  mean /= Math.max(1, N);
  let variance = 0;
  for (let i = 0; i < N; i++) {
    const d = arr[i] - mean;
    variance += d * d;
  }
  const std = Math.sqrt(variance / Math.max(1, N));
  if (std < 1e-6) return null;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = (arr[i] - mean) / std;
  return out;
}

function searchLagRange(vNorm, lNorm, minShiftSec, maxShiftSec) {
  const N = vNorm.length;
  const minLag = Math.round(minShiftSec * 10);
  const maxLag = Math.round(maxShiftSec * 10);
  let bestLag = 0;
  let bestCorr = -Infinity;
  let zeroCorr = 0;
  let sumCorr = 0;
  let sumCorrSq = 0;
  let lagCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const i0 = Math.max(0, -lag);
    const i1 = Math.min(N, N - lag);
    const cnt = i1 - i0;
    if (cnt < 120) continue;
    for (let i = i0; i < i1; i++) {
      sum += lNorm[i] * vNorm[i + lag];
    }
    const corr = sum / cnt;
    if (lag === 0) zeroCorr = corr;
    sumCorr += corr;
    sumCorrSq += corr * corr;
    lagCount++;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (lagCount === 0) {
    return { shiftSec: 0, bestCorr: 0, zeroCorr: 0, corrGain: 0, peakZ: 0 };
  }
  const meanC = sumCorr / lagCount;
  const stdC = Math.sqrt(Math.max(1e-9, (sumCorrSq / lagCount) - meanC * meanC));
  const peakZ = (bestCorr - meanC) / stdC;

  return {
    shiftSec: Number((bestLag / 10).toFixed(2)),
    bestCorr: Number(bestCorr.toFixed(4)),
    zeroCorr: Number(zeroCorr.toFixed(4)),
    corrGain: Number((bestCorr - zeroCorr).toFixed(4)),
    peakZ: Number(peakZ.toFixed(2))
  };
}

/**
 * Aligns parsed lyrics lines against an extracted audio vocal profile.
 * Returns:
 *   - `shiftSec`: positive when audio is DELAYED relative to lyrics (e.g. +14s MV intro),
 *     so renderer should apply `autoOffsetSec = -shiftSec` in `effectiveTime = audioTime * scale + offset`.
 *   - `autoOffsetSec`: exact ready-to-apply offset (`-shiftSec`) if confidence gate passes, else `0`.
 *   - `autoScale`: tempo scale if `variantKind` is slowed/sped_up/nightcore and 2D search improves sync.
 */
function alignLyricsToVocalProfile(profile, lines, opts = {}) {
  if (!profile || !profile.ok || !profile.vocalCurve || !Array.isArray(lines) || lines.length < 3) {
    return { ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: 1, shiftSec: 0 };
  }

  const variantKind = String(opts.variantKind || '').toLowerCase();
  const lyricsSource = String(opts.lyricsSource || '').toLowerCase();
  const audioDuration = Number(opts.audioDuration) || 0;
  const lyricsDuration = Number(opts.lyricsDuration) || 0;
  const initialScale = (Number(opts.initialScale) > 0.5 && Number(opts.initialScale) < 1.65)
    ? Number(opts.initialScale)
    : 1.0;

  // First-party YouTube Music timed lyrics (MPLYt_) are authored 1:1 for that exact playing videoId.
  // Never shift timestamps on non-variant tracks; still return vocalBins for interlude refinement.
  if (!variantKind && lyricsSource === 'ytmusic') {
    return {
      ok: true,
      autoApplied: false,
      autoOffsetSec: 0,
      autoScale: 1,
      shiftSec: 0,
      bestCorr: 0,
      zeroCorr: 0,
      corrGain: 0,
      peakZ: 0,
      audioStartSec: profile.audioStartSec,
      isMono: profile.isMono,
      durationAnalyzedSec: profile.durationAnalyzedSec,
      elapsedMs: profile.elapsedMs,
      vocalBins: profile.vocalBins
    };
  }

  // Soft-compress center-channel dynamic range so intimate verse vocals aren't dwarfed by loud choruses
  const compressedCurve = new Float32Array(profile.vocalCurve.length);
  for (let i = 0; i < profile.vocalCurve.length; i++) {
    compressedCurve[i] = Math.sqrt(Math.max(0, profile.vocalCurve[i]));
  }
  const vNorm = zNormalize(compressedCurve);
  if (!vNorm) {
    return { ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: 1, shiftSec: 0 };
  }

  const N = vNorm.length;

  // Baseline 1D alignment at initialScale
  const baseMask = buildLyricsVocalMask(lines, N, initialScale);
  const baseLNorm = zNormalize(baseMask);
  if (!baseLNorm) {
    return { ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: initialScale, shiftSec: 0 };
  }

  let best = searchLagRange(vNorm, baseLNorm, -30, 45);
  let bestScale = initialScale;

  // 2D tempo-scale refinement ONLY for slowed / sped-up / nightcore variants.
  // Keep shift tightly anchored to [-2.5s, +3.0s] so scale and shift cannot trade off
  // and alias onto a later verse/chorus on heavily reverbed edits!
  if (variantKind === 'slowed' || variantKind === 'sped_up' || variantKind === 'nightcore') {
    const hasSeedScale = Math.abs(initialScale - 1.0) >= 0.03;
    const baseMin = variantKind === 'slowed' ? 0.68 : 1.04;
    const baseMax = variantKind === 'slowed' ? 0.96 : 1.46;
    const sMin = hasSeedScale ? Math.max(baseMin, initialScale - 0.07) : baseMin;
    const sMax = hasSeedScale ? Math.min(baseMax, initialScale + 0.07) : baseMax;
    const baseSeeded = searchLagRange(vNorm, baseLNorm, -2.5, 3.0);
    best = baseSeeded;
    let best2d = { ...baseSeeded, scale: initialScale };
    for (let s = sMin; s <= sMax + 0.001; s += 0.01) {
      const m = buildLyricsVocalMask(lines, N, s);
      const ln = zNormalize(m);
      if (!ln) continue;
      const r = searchLagRange(vNorm, ln, -2.5, 3.0);
      if (r.bestCorr > best2d.bestCorr + 0.01) {
        best2d = { ...r, scale: Number(s.toFixed(4)) };
      }
    }
    // Fine local refinement around best2d.scale
    for (let s = Math.max(sMin, best2d.scale - 0.01); s <= Math.min(sMax, best2d.scale + 0.01); s += 0.002) {
      const m = buildLyricsVocalMask(lines, N, s);
      const ln = zNormalize(m);
      if (!ln) continue;
      const r = searchLagRange(vNorm, ln, -2.5, 3.0);
      if (r.bestCorr > best2d.bestCorr) {
        best2d = { ...r, scale: Number(s.toFixed(4)) };
      }
    }
    const min2dGain = hasSeedScale ? 0.12 : 0.05;
    const min2dCorr = hasSeedScale ? 0.45 : 0.34;
    if (best2d.bestCorr >= min2dCorr && best2d.bestCorr > best.bestCorr + min2dGain) {
      best = best2d;
      bestScale = best2d.scale;
    }
  }

  // Strict confidence gate (prevents verse-to-chorus aliasing on dynamic ballads)
  const scaleChanged = Math.abs(bestScale - initialScale) >= 0.02;
  const shiftSignificant = Math.abs(best.shiftSec) >= 0.8;
  const minCorrForShift = Math.abs(best.shiftSec) >= 6.0 ? 0.36 : 0.30;
  const strongShiftConfidence =
    shiftSignificant &&
    best.bestCorr >= minCorrForShift &&
    best.corrGain >= 0.065 &&
    best.peakZ >= 2.0;

  // Large Music Video intro (>= 4s shift) with clear correlation gain
  const largeMvConfidence =
    Math.abs(best.shiftSec) >= 4.0 &&
    best.bestCorr >= minCorrForShift &&
    best.corrGain >= 0.14 &&
    best.peakZ >= 2.2;

  // Trimmed/shifted SoundCloud or fan rip where zeroCorr is near zero and optimal shift jumps >= +0.20
  const massiveJumpConfidence =
    Math.abs(best.shiftSec) >= 2.0 &&
    best.bestCorr >= Math.max(0.32, minCorrForShift) &&
    best.corrGain >= 0.20 &&
    best.peakZ >= 1.75;

  let shiftPassed = Boolean(strongShiftConfidence || largeMvConfidence || massiveJumpConfidence);

  // Guard 1: Very large positive shifts (>= 18s..45s MV intros) must never contradict known durations
  // (e.g. a 242s studio audio vs 246s lyrics cannot possibly contain a +45s MV intro!),
  // and must show crisp correlation + peakZ
  if (shiftPassed && best.shiftSec >= 18.0) {
    const durContradicts = audioDuration > 30 && lyricsDuration > 30 && (audioDuration - lyricsDuration) < (best.shiftSec * 0.45 - 4.0);
    const durMatchesIntro = audioDuration > 30 && lyricsDuration > 30 && (audioDuration - lyricsDuration) >= best.shiftSec * 0.55;
    const highConfShift = !durContradicts && best.bestCorr >= 0.46 && best.peakZ >= 2.8;
    const durConfShift = durMatchesIntro && best.bestCorr >= 0.36 && best.peakZ >= 2.3;
    if (!highConfShift && !durConfShift) {
      shiftPassed = false;
    }
  }

  // Guard 2: Large negative shifts (<= -10s) require high correlation & crisp peakZ
  if (shiftPassed && best.shiftSec <= -10.0) {
    if (!(best.bestCorr >= 0.46 && best.peakZ >= 2.8)) {
      shiftPassed = false;
    }
  }

  // Guard 3: Physical timeline boundary — reject shifts that push the last vocal line past the end of audio
  if (shiftPassed && audioDuration > 30) {
    let lastVocalTime = 0;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!ln || ln.isInstrumental || !ln.text) continue;
      const t = Number(ln.time) || 0;
      if (t > lastVocalTime) lastVocalTime = t;
    }
    const shiftedEnd = (lastVocalTime / bestScale) + best.shiftSec;
    if (shiftedEnd > audioDuration + 6.0) {
      shiftPassed = false;
    }
  }

  const autoApplied = Boolean(shiftPassed || (scaleChanged && best.bestCorr >= 0.34));
  const autoOffsetSec = shiftPassed
    ? Number((-best.shiftSec).toFixed(2))
    : 0;

  return {
    ok: true,
    autoApplied,
    autoOffsetSec,
    autoScale: Number(bestScale.toFixed(4)),
    shiftSec: best.shiftSec,
    bestCorr: best.bestCorr,
    zeroCorr: best.zeroCorr,
    corrGain: best.corrGain,
    peakZ: best.peakZ,
    audioStartSec: profile.audioStartSec,
    isMono: profile.isMono,
    durationAnalyzedSec: profile.durationAnalyzedSec,
    elapsedMs: profile.elapsedMs,
    vocalBins: profile.vocalBins
  };
}

/**
 * High-level cached alignment entrypoint for `/api/lyrics-align`.
 */
async function alignLyricsWithAudio({
  audioIdent,
  audioInput,
  lines,
  variantKind = '',
  initialScale = 1.0,
  lyricsSource = '',
  audioDuration = 0,
  lyricsDuration = 0
}) {
  if (!audioInput || !Array.isArray(lines) || lines.length < 3) {
    return { ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: initialScale, reason: 'insufficient_input' };
  }
  const lyricsSig = hashShort(
    lines
      .filter((l) => l && !l.isInstrumental && l.text)
      .slice(0, 12)
      .map((l) => `${Number(l.time).toFixed(1)}:${String(l.text).slice(0, 20)}`)
      .join('|')
  );
  const srcTag = String(lyricsSource || 'auto').toLowerCase();
  const cacheKey = `${hashShort(audioIdent || audioInput)}:${lyricsSig}:${variantKind || 'std'}:${srcTag}:v2`;
  const disk = loadAlignCache();
  if (disk[cacheKey] && disk[cacheKey].ok) {
    return { ...disk[cacheKey], fromCache: true };
  }

  if (inflightAlignments.has(cacheKey)) {
    return inflightAlignments.get(cacheKey);
  }

  const job = (async () => {
    const profile = await extractAudioVocalProfile(audioInput, { maxSec: 165 });
    if (!profile.ok) {
      return { ok: false, autoApplied: false, autoOffsetSec: 0, autoScale: initialScale, reason: profile.reason };
    }
    const aligned = alignLyricsToVocalProfile(profile, lines, {
      variantKind,
      initialScale,
      lyricsSource,
      audioDuration,
      lyricsDuration
    });
    if (aligned.ok) {
      disk[cacheKey] = {
        ...aligned,
        ts: Date.now()
      };
      scheduleSaveAlignCache();
    }
    return aligned;
  })();

  inflightAlignments.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inflightAlignments.delete(cacheKey);
  }
}

module.exports = {
  parseTtmlLyrics,
  parseTtmlTimestamp,
  structuredLinesToLrc,
  fetchYtmNativeLyrics,
  fetchBetterLyricsTtml,
  extractAudioVocalProfile,
  computeVocalProfileFromPcm,
  alignLyricsToVocalProfile,
  alignLyricsWithAudio,
  estimateLineVocalDurationSec,
  buildLyricsVocalMask
};
