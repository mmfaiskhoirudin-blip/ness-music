'use strict';

/**
 * Pure isomorphic logic for the NESS Bento Glassmorphism Music Dashboard & Dynamic Island.
 * Used both in the browser renderer and in Node.js unit tests (scripts/bento-logic.test.js).
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  } else {
    root.BentoLogic = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const MONTHS_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  function getIndonesianGreeting(hour) {
    const h = Number(hour);
    if (!Number.isFinite(h)) return 'Selamat Malam';
    const norm = ((Math.floor(h) % 24) + 24) % 24;
    if (norm >= 5 && norm <= 10) return 'Selamat Pagi';
    if (norm >= 11 && norm <= 14) return 'Selamat Siang';
    if (norm >= 15 && norm <= 17) return 'Selamat Sore';
    return 'Selamat Malam';
  }

  function formatClockTime(date) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function formatIndonesianDate(date) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    return `${DAYS_ID[d.getDay()]} ${d.getDate()} ${MONTHS_ID[d.getMonth()]}`;
  }

  function formatDuration(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || s <= 0) return '0:00';
    const total = Math.floor(s);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  const INSTRUMENTAL_CUE_RE = /^(?:[\s♪♫•·.\-–—…~*]+|[\(\[\{]?\s*(?:instrumental|music|intro|outro|solo|guitar\s+solo|piano\s+solo|sax\s+solo|interlude|break|beat\s+drop|musik|instrumen)\s*[\)\]\}]?)$/i;

  function isInstrumentalLyricText(text) {
    const s = String(text || '').trim();
    if (!s) return true;
    return INSTRUMENTAL_CUE_RE.test(s);
  }

  function estimateLineVocalDuration(text) {
    const s = String(text || '').trim();
    if (!s || isInstrumentalLyricText(s)) return 0;
    const cjk = (s.match(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g) || []).length;
    const latinWords = s
      .replace(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g, ' ')
      .split(/\s+/)
      .filter(Boolean).length;
    const units = latinWords + cjk * 0.55;
    return Math.max(1.8, Math.min(6.8, 1.15 + units * 0.36));
  }

  function parseLrcLyrics(rawText, fallbackDuration = 210) {
    if (typeof rawText !== 'string' || !rawText.trim()) return [];
    const rawLines = rawText.split(/\r?\n/);
    const rawEvents = [];
    const timeTagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const offsetTagRe = /^\s*\[offset\s*:\s*([+-]?\d+(?:\.\d+)?)\s*\]/i;
    const metadataTagRe = /^\s*\[(ti|ar|al|au|by|re|ve|length|id|hash|sign|qq|total|offset)\s*:[^\]]*\]\s*$/i;

    let offsetSec = 0;
    for (const line of rawLines) {
      const om = offsetTagRe.exec(line);
      if (om) {
        const ms = Number(om[1]);
        if (Number.isFinite(ms) && Math.abs(ms) <= 60000) {
          offsetSec = ms / 1000;
        }
      }
    }

    for (const line of rawLines) {
      if (metadataTagRe.test(line)) continue;
      let match;
      const times = [];
      timeTagRe.lastIndex = 0;
      while ((match = timeTagRe.exec(line)) !== null) {
        const min = parseInt(match[1], 10) || 0;
        const sec = parseInt(match[2], 10) || 0;
        const fracRaw = match[3] || '0';
        const frac = parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10) / 1000;
        // Standard LRC spec: positive [offset:+ms] makes lyrics appear earlier (subtract from timestamp)
        const adjusted = Math.max(0, Number((min * 60 + sec + frac - offsetSec).toFixed(3)));
        times.push(adjusted);
      }
      if (times.length === 0) continue;
      // Strip inline enhanced-LRC word tags <mm:ss.xx> from display text
      const cleanText = line.replace(timeTagRe, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
      const isCue = !cleanText || isInstrumentalLyricText(cleanText);
      for (const t of times) {
        rawEvents.push({ time: t, text: isCue ? '' : cleanText, isEndCue: isCue });
      }
    }

    if (rawEvents.length > 0) {
      rawEvents.sort((a, b) => a.time - b.time);
      const synced = [];
      for (let i = 0; i < rawEvents.length; i++) {
        const ev = rawEvents[i];
        if (ev.isEndCue) {
          // Empty timestamp or explicit ♪/(Instrumental) tag closes the preceding vocal line!
          if (synced.length > 0) {
            const prev = synced[synced.length - 1];
            if (prev.endTime === undefined && ev.time > prev.time + 0.25) {
              prev.endTime = ev.time;
              prev.hasExplicitEnd = true;
            }
          }
          continue;
        }
        synced.push({ time: ev.time, text: ev.text, synced: true });
      }
      if (synced.length > 0) return synced;
    }

    const plain = rawLines
      .filter((l) => !metadataTagRe.test(l))
      .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
      .filter((l) => l.length > 0 && !isInstrumentalLyricText(l));
    if (plain.length === 0) return [];
    const dur = Number.isFinite(Number(fallbackDuration)) && Number(fallbackDuration) > 20
      ? Number(fallbackDuration)
      : 210;
    const startOffset = Math.min(8, dur * 0.05);
    const usable = Math.max(10, dur - startOffset - 6);
    const step = usable / plain.length;
    return plain.map((text, idx) => ({
      time: Number((startOffset + idx * step).toFixed(2)),
      text,
      synced: false
    }));
  }

  /**
   * Builds a rich synchronized timeline that explicitly distinguishes:
   *  - Instrumental Intro (0 -> firstVocal.time when >= 3.0s)
   *  - Sung Vocal Lines (with exact `endTime` from TTML / YTMusic / empty LRC end-tags, or syllable-estimated duration)
   *  - Mid-Song Instrumental Interludes / Solos (any vocal gap >= 3.8s)
   *  - Instrumental Outro (lastVocal.endTime -> trackDuration when >= 4.5s)
   */
  function buildLyricsTimeline(rawOrLines, opts = {}) {
    const trackDuration = Number(opts.trackDuration) || 0;
    const minIntroSec = Number.isFinite(Number(opts.minIntroSec)) ? Number(opts.minIntroSec) : 3.0;
    const minInterludeSec = Number.isFinite(Number(opts.minInterludeSec)) ? Number(opts.minInterludeSec) : 3.8;
    const minOutroSec = Number.isFinite(Number(opts.minOutroSec)) ? Number(opts.minOutroSec) : 4.5;

    let sourceLines = [];
    if (typeof rawOrLines === 'string') {
      sourceLines = parseLrcLyrics(rawOrLines, trackDuration || 210);
    } else if (Array.isArray(rawOrLines)) {
      sourceLines = rawOrLines.map((ln) => (ln ? { ...ln } : null)).filter(Boolean);
    }
    if (sourceLines.length === 0) return [];

    const hasSync = sourceLines.some((l) => l.synced !== false && Number.isFinite(Number(l.time)));
    if (!hasSync) {
      return sourceLines
        .filter((l) => !l.isInstrumental && l.text)
        .map((l) => ({
          time: Number(l.time) || 0,
          endTime: Number(l.endTime) || 0,
          text: String(l.text || ''),
          synced: false,
          isInstrumental: false,
          kind: 'vocal'
        }));
    }

    // Normalize & sort raw events (structured TTML/YTMusic lines may contain explicit isInstrumental cues)
    const normalized = sourceLines
      .filter((l) => Number.isFinite(Number(l.time)) && Number(l.time) >= 0)
      .map((l) => {
        const isCue = Boolean(l.isInstrumental) || isInstrumentalLyricText(l.text);
        const start = Number(l.time);
        const explicitEnd = Number.isFinite(Number(l.endTime)) && Number(l.endTime) > start
          ? Number(l.endTime)
          : null;
        return {
          time: start,
          endTime: explicitEnd,
          hasExplicitEnd: explicitEnd !== null && (l.hasExplicitEnd !== false),
          text: isCue ? '' : String(l.text || '').trim(),
          synced: true,
          isInstrumental: isCue,
          words: Array.isArray(l.words) && l.words.length > 0 ? l.words : undefined
        };
      })
      .sort((a, b) => a.time - b.time);

    // Extract vocal lines while letting explicit instrumental cues close the previous vocal line
    const vocals = [];
    for (let i = 0; i < normalized.length; i++) {
      const item = normalized[i];
      if (item.isInstrumental) {
        if (vocals.length > 0) {
          const prev = vocals[vocals.length - 1];
          if (!prev.hasExplicitEnd && item.time > prev.time + 0.25) {
            prev.endTime = item.time;
            prev.hasExplicitEnd = true;
          }
        }
        continue;
      }
      vocals.push(item);
    }

    if (vocals.length === 0) return [];

    // Compute reliable endTime for every vocal line
    for (let i = 0; i < vocals.length; i++) {
      const cur = vocals[i];
      const next = vocals[i + 1];
      const maxEnd = next ? next.time : (trackDuration > cur.time ? trackDuration : cur.time + 6.0);
      if (cur.hasExplicitEnd && cur.endTime !== null) {
        cur.endTime = Math.min(maxEnd, Math.max(cur.time + 0.25, cur.endTime));
      } else {
        const estDur = estimateLineVocalDuration(cur.text);
        const gapToNext = next ? (next.time - cur.time) : estDur;
        // If consecutive lines are close (normal singing flow), let line hold up to next line
        // If there is a long gap (>= estDur + minInterludeSec), close line at estimated vocal finish
        if (next && gapToNext < estDur + minInterludeSec) {
          cur.endTime = next.time;
        } else {
          cur.endTime = Number(Math.min(maxEnd, cur.time + estDur).toFixed(3));
        }
      }
    }

    const timeline = [];
    if (vocals[0].time >= minIntroSec) {
      timeline.push({
        time: 0,
        endTime: vocals[0].time,
        text: '',
        synced: true,
        isInstrumental: true,
        kind: 'intro'
      });
    }

    for (let i = 0; i < vocals.length; i++) {
      const cur = vocals[i];
      timeline.push({
        time: cur.time,
        endTime: cur.endTime,
        hasExplicitEnd: Boolean(cur.hasExplicitEnd),
        text: cur.text,
        synced: true,
        isInstrumental: false,
        kind: 'vocal',
        words: cur.words
      });

      const next = vocals[i + 1];
      if (next) {
        const gap = next.time - cur.endTime;
        if (gap >= minInterludeSec) {
          timeline.push({
            time: Number(cur.endTime.toFixed(3)),
            endTime: next.time,
            text: '',
            synced: true,
            isInstrumental: true,
            kind: 'interlude'
          });
        }
      }
    }

    const lastVocal = vocals[vocals.length - 1];
    if (trackDuration > 20 && lastVocal && (trackDuration - lastVocal.endTime) >= minOutroSec) {
      timeline.push({
        time: Number(lastVocal.endTime.toFixed(3)),
        endTime: Number(trackDuration.toFixed(2)),
        text: '',
        synced: true,
        isInstrumental: true,
        kind: 'outro'
      });
    }

    return timeline;
  }

  /**
   * Uses a 2 Hz acoustic `vocalBins` array (0..100 normalized center-vocal intensity)
   * from `/api/lyrics-align` to refine estimated (non-explicit) line end times &
   * instrumental interludes so LRC files without end tags accurately detect solos/breaks.
   */
  function refineTimelineWithVocalBins(timeline, vocalBins, opts = {}) {
    if (!Array.isArray(timeline) || timeline.length === 0 || !Array.isArray(vocalBins) || vocalBins.length < 20) {
      return timeline;
    }
    const scale = Number(opts.scale) > 0.2 ? Number(opts.scale) : 1.0;
    const offsetSec = Number(opts.offsetSec) || 0;
    const binHz = Number(opts.binHz) || 2; // 2 bins/sec (0.5s per bin)
    const minInterludeSec = Number.isFinite(Number(opts.minInterludeSec)) ? Number(opts.minInterludeSec) : 3.8;
    const trackDuration = Number(opts.trackDuration) || 0;

    // Extract only vocal lines so we can refine non-explicit endTimes and rebuild cleanly
    const vocals = timeline.filter((item) => item && !item.isInstrumental && item.synced);
    if (vocals.length < 2) return timeline;

    const quietThresh = 22; // below 22/100 normalized vocal energy = instrumental / silence
    const binAtLyricTime = (lyricSec) => {
      const audioSec = (lyricSec - offsetSec) / scale;
      const idx = Math.round(audioSec * binHz);
      if (idx < 0 || idx >= vocalBins.length) return null;
      return vocalBins[idx];
    };

    let changed = false;
    for (let i = 0; i < vocals.length; i++) {
      const cur = vocals[i];
      if (cur.hasExplicitEnd) continue;
      const next = vocals[i + 1];
      const span = next ? (next.time - cur.time) : (trackDuration > cur.time ? trackDuration - cur.time : 0);
      if (span < 6.0) continue;

      // Scan forward from cur.time + 1.5s to find the first sustained (>= 1.5s / 3 bins) vocal dropout
      const scanStart = cur.time + 1.5;
      const scanEnd = next ? (next.time - 1.0) : Math.min(cur.time + 14.0, trackDuration - 1.0);
      if (scanEnd <= scanStart + 2.0) continue;

      let quietRun = 0;
      let dropStartSec = null;
      for (let t = scanStart; t <= scanEnd; t += 0.5) {
        const v = binAtLyricTime(t);
        if (v === null) break;
        if (v <= quietThresh) {
          if (quietRun === 0) dropStartSec = t;
          quietRun++;
          if (quietRun >= 4) { // 2.0s sustained instrumental!
            const nextLimit = next ? next.time : trackDuration;
            if (nextLimit - dropStartSec >= minInterludeSec) {
              cur.endTime = Number(dropStartSec.toFixed(2));
              cur.hasExplicitEnd = true;
              changed = true;
            }
            break;
          }
        } else {
          quietRun = 0;
          dropStartSec = null;
        }
      }
    }

    if (!changed) return timeline;
    return buildLyricsTimeline(vocals, { trackDuration, minInterludeSec });
  }

  function findActiveLyricIndex(lines, currentTime) {
    if (!Array.isArray(lines) || lines.length === 0) return -1;
    const t = Number(currentTime);
    if (!Number.isFinite(t) || t < 0) return -1;
    let active = -1;
    for (let i = 0; i < lines.length; i++) {
      if (t + 0.04 >= lines[i].time) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }

  function findActiveTimelineIndex(timeline, currentTime) {
    if (!Array.isArray(timeline) || timeline.length === 0) return -1;
    const t = Number(currentTime);
    if (!Number.isFinite(t) || t < 0) return -1;
    let active = -1;
    for (let i = 0; i < timeline.length; i++) {
      // Zero artificial lead-ahead on instrumental transitions; slight 20ms snap on vocal lines
      const eps = timeline[i].isInstrumental ? 0 : 0.02;
      if (t + eps >= timeline[i].time) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }

  function extractSpeedVariantKind(str) {
    const s = String(str || '').toLowerCase();
    if (!s) return '';
    if (/\bnightcore\b/.test(s)) return 'nightcore';
    if (/\b(?:sped\s*up|speed\s*up)\b/.test(s)) return 'sped_up';
    if (/\b(?:slowed|daycore)\b/.test(s)) return 'slowed';
    return '';
  }

  function computeLyricsTimeScale(opts = {}) {
    const {
      title = '',
      streamTitle = '',
      lyricsDuration = 0,
      audioDuration = 0,
      isVariantFallback = false,
      lastLyricTimestamp = 0
    } = opts || {};

    const variant = extractSpeedVariantKind(title) || extractSpeedVariantKind(streamTitle);
    if (!variant) return 1;

    const lDur = Number(lyricsDuration) || 0;
    const aDur = Number(audioDuration) || 0;
    const lastTs = Number(lastLyricTimestamp) || 0;
    if (!Number.isFinite(lDur) || !Number.isFinite(aDur) || lDur <= 25 || aDur <= 25) {
      return 1;
    }

    // Only warp timestamps when falling back from 1x base studio lyrics onto a slowed/sped-up stream.
    // When LRCLIB already matched a dedicated slowed/sped-up LRC (isVariantFallback === false),
    // any 3-18s difference between lDur and aDur is silent outro/reverb tail, NOT tempo difference!
    if (!isVariantFallback) return 1;

    const ratio = lDur / aDur;
    if (variant === 'slowed') {
      if (ratio >= 0.62 && ratio <= 0.97) return Number(ratio.toFixed(5));
      return 1;
    }
    if (variant === 'sped_up' || variant === 'nightcore') {
      if (ratio >= 1.03 && ratio <= 1.56) return Number(ratio.toFixed(5));
      return 1;
    }
    return 1;
  }

  function buildMarqueeRows(tracks, rowCount = 3, minPerRow = 12) {
    const rows = Array.from({ length: Math.max(1, rowCount) }, () => []);
    if (!Array.isArray(tracks) || tracks.length === 0) return rows;

    const seen = new Set();
    const unique = [];
    for (const item of tracks) {
      if (!item || (!item.thumbnail && !item.cover)) continue;
      const key = String(item.id || `${item.title || ''}|${item.artist || ''}`).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(item);
    }
    if (unique.length === 0) return rows;

    unique.forEach((track, idx) => {
      rows[idx % rows.length].push(track);
    });

    return rows.map((row, rowIdx) => {
      const source = row.length > 0 ? row : unique;
      const filled = [];
      let cursor = rowIdx * 3;
      while (filled.length < minPerRow) {
        filled.push(source[cursor % source.length]);
        cursor++;
      }
      return filled;
    });
  }

  function buildDailyMixes(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return [];
    const mixConfigs = [
      { id: 'daily-mix-1', title: 'Daily Mix 1', accent: 'Chill & Late Night', accentColor: '#8B5CF6' },
      { id: 'daily-mix-2', title: 'Daily Mix 2', accent: 'Trending Hits', accentColor: '#EC4899' },
      { id: 'daily-mix-3', title: 'Daily Mix 3', accent: 'Indie & Synth', accentColor: '#F43F5E' },
      { id: 'daily-mix-4', title: 'Daily Mix 4', accent: 'Focus & Groove', accentColor: '#F59E0B' },
      { id: 'daily-mix-5', title: 'Daily Mix 5', accent: 'Fresh Discovery', accentColor: '#D946EF' }
    ];

    const valid = tracks.filter((t) => t && (t.thumbnail || t.cover));
    if (valid.length === 0) return [];

    return mixConfigs.map((cfg, idx) => {
      const mixTracks = [];
      const count = Math.min(12, Math.max(5, Math.ceil(valid.length / mixConfigs.length)));
      for (let i = 0; i < count; i++) {
        mixTracks.push(valid[(idx * 3 + i * 2) % valid.length]);
      }
      const artists = Array.from(new Set(mixTracks.map((t) => t.artist).filter(Boolean))).slice(0, 3);
      return {
        id: cfg.id,
        title: cfg.title,
        subtitle: artists.length > 0 ? artists.join(', ') : cfg.accent,
        accent: cfg.accent,
        accentColor: cfg.accentColor,
        cover: mixTracks[0].cover || mixTracks[0].thumbnail,
        tracks: mixTracks
      };
    });
  }

  /**
   * Builds Spotify-style 6-tile compact Quick Picks (Jump Back In / Made For NESS).
   */
  function buildSpotifyQuickPicks(tracks, mixes = [], region = 'us') {
    const valid = Array.isArray(tracks) ? tracks.filter((t) => t && (t.cover || t.thumbnail)) : [];
    const regionNames = { us: 'Global', id: 'Indonesia', jp: 'Jepang', kr: 'Korea' };
    const regLabel = regionNames[region] || 'Global';
    const picks = [];

    if (Array.isArray(mixes) && mixes.length > 0) {
      mixes.slice(0, 2).forEach((mix, i) => {
        picks.push({
          id: `qp-mix-${i}`,
          title: mix.title,
          subtitle: mix.subtitle,
          cover: mix.cover,
          tracks: mix.tracks
        });
      });
    }

    const definitions = [
      { id: 'qp-top50', title: `Top 50 ${regLabel}`, slice: [0, 14] },
      { id: 'qp-radar', title: 'Release Radar', slice: [2, 16] },
      { id: 'qp-viral', title: `Viral Hits ${regLabel}`, slice: [4, 18] },
      { id: 'qp-night', title: 'Late Night Vibes', slice: [6, 20] }
    ];

    definitions.forEach((def, idx) => {
      if (picks.length >= 6) return;
      const subset = valid.slice(def.slice[0], def.slice[1]);
      const list = subset.length > 0 ? subset : valid.slice(0, 10);
      if (list.length === 0) return;
      picks.push({
        id: def.id,
        title: def.title,
        subtitle: list[0].artist || 'NESS Mix',
        cover: list[idx % list.length].cover || list[idx % list.length].thumbnail,
        tracks: list
      });
    });

    return picks.slice(0, 6);
  }

  // Vibrant, Clean, Anti-Kusam 4-Color Flowing Gradient Palettes
  const MESH_PALETTES = {
    liquidgold: {
      label: 'Liquid Glass',
      c1: '#B8B8C4', // Liquid Silver Specular Ridge
      c2: '#3B3B45', // Sculpted Satin Graphite
      c3: '#18181E', // Deep Obsidian Fold
      c4: '#050507', // Jet Black Core
      g1: '#FFF96B', // Luminous Lemon Highlight
      g2: '#F6F21E', // Iconic Electric Solar Yellow
      g3: '#FDF3A7', // Warm Cream Glow
      g4: '#FFFFFF', // Pure Specular White
      accent: '#F6F21E',
      sculptural: true
    },
    sunset: {
      label: 'Vibrant Sunset',
      c1: '#6D28D9', // Deep Violet
      c2: '#D946EF', // Vibrant Magenta
      c3: '#F43F5E', // Warm Coral
      c4: '#F59E0B', // Golden Amber
      g1: '#C4B5FD',
      g2: '#F472B6',
      g3: '#FB923C',
      g4: '#FDE047',
      accent: '#FB923C'
    },
    rose: {
      label: 'Magenta Pulse',
      c1: '#7E22CE',
      c2: '#EC4899',
      c3: '#FB7185',
      c4: '#F97316',
      g1: '#A855F7',
      g2: '#F472B6',
      g3: '#FB7185',
      g4: '#FDBA74',
      accent: '#F472B6'
    },
    amber: {
      label: 'Golden Coral',
      c1: '#9333EA',
      c2: '#F43F5E',
      c3: '#F97316',
      c4: '#F59E0B',
      g1: '#C084FC',
      g2: '#FB7185',
      g3: '#FB923C',
      g4: '#FBBF24',
      accent: '#FBBF24'
    },
    aurora: {
      label: 'Electric Violet',
      c1: '#4F46E5',
      c2: '#8B5CF6',
      c3: '#D946EF',
      c4: '#EC4899',
      g1: '#818CF8',
      g2: '#A78BFA',
      g3: '#E879F9',
      g4: '#F472B6',
      accent: '#A78BFA'
    },
    neoncyber: {
      label: 'Neon Cyber',
      c1: '#0D2448',
      c2: '#1E56C5',
      c3: '#00D1FF',
      c4: '#00F0B5',
      g1: '#60A5FA',
      g2: '#22D3EE',
      g3: '#34D399',
      g4: '#A7F3D0',
      accent: '#22D3EE'
    },
    emerald: {
      label: 'Neon Emerald',
      c1: '#072E20',
      c2: '#10B981',
      c3: '#22C55E',
      c4: '#0D9488',
      g1: '#6EE7B7',
      g2: '#34D399',
      g3: '#86EFAC',
      g4: '#CCFBF1',
      accent: '#34D399'
    },
    ocean: {
      label: 'Deep Ocean',
      c1: '#0C1E3E',
      c2: '#2563EB',
      c3: '#06B6D4',
      c4: '#38BDF8',
      g1: '#93C5FD',
      g2: '#38BDF8',
      g3: '#67E8F9',
      g4: '#E0F2FE',
      accent: '#38BDF8'
    }
  };

  function clampNum(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function rgbToHsl(r, g, b) {
    const rn = clampNum(Number(r) || 0, 0, 255) / 255;
    const gn = clampNum(Number(g) || 0, 0, 255) / 255;
    const bn = clampNum(Number(b) || 0, 0, 255) / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      else if (max === gn) h = ((bn - rn) / d + 2) / 6;
      else h = ((rn - gn) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }

  function hslToHex(h, s, l) {
    const hn = (((Number(h) || 0) % 360) + 360) % 360;
    const sn = clampNum(Number(s) || 0, 0, 100) / 100;
    const ln = clampNum(Number(l) || 0, 0, 100) / 100;
    const c = (1 - Math.abs(2 * ln - 1)) * sn;
    const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
    const m = ln - c / 2;
    let r = 0; let g = 0; let b = 0;
    if (hn < 60) { r = c; g = x; }
    else if (hn < 120) { r = x; g = c; }
    else if (hn < 180) { g = c; b = x; }
    else if (hn < 240) { g = x; b = c; }
    else if (hn < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const toHex = (val) => Math.round((val + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  /**
   * Produces a clean, vibrant, anti-muddy 4-color palette (--c1..--c4 + luminous --g1..--g4)
   * from a sampled RGB cover color so track transitions stay rich and crisp.
   */
  function harmonizeAdaptiveMeshPalette(rgb, fallbackMood = 'sunset') {
    const base = MESH_PALETTES[fallbackMood] || MESH_PALETTES.sunset;
    if (!Array.isArray(rgb) || rgb.length < 3) return { ...base };
    const [rawH, rawS] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

    // If cover is monochrome/low-saturation, fall back cleanly to requested preset
    if (rawS < 18) return { ...base };

    const h = rawH;
    const s = clampNum(rawS, 68, 92);
    const c1 = hslToHex((h + 334) % 360, clampNum(s, 66, 88), 28);
    const c2 = hslToHex(h, clampNum(s + 4, 72, 94), 48);
    const c3 = hslToHex((h + 24) % 360, clampNum(s + 6, 74, 95), 54);
    const c4 = hslToHex((h + 44) % 360, clampNum(s + 4, 76, 96), 46);

    // Brighter luminous text/clock/visualizer stops synchronized to the same hues
    const g1 = hslToHex((h + 334) % 360, clampNum(s, 72, 92), 76);
    const g2 = hslToHex(h, clampNum(s + 4, 76, 94), 74);
    const g3 = hslToHex((h + 24) % 360, clampNum(s + 6, 78, 96), 72);
    const g4 = hslToHex((h + 44) % 360, clampNum(s + 4, 80, 96), 70);

    return {
      label: 'Adaptive Track',
      c1, c2, c3, c4,
      g1, g2, g3, g4,
      accent: g3
    };
  }

  /**
   * 12-hue quantized album cover palette extractor with genuine monochrome B&W detection.
   * Accepts an RGBA pixel array (Uint8ClampedArray / Array of length width * height * 4).
   */
  function extractPaletteFromRgbaPixels(pixels, width = 24, height = 24) {
    const monoPalette = {
      label: 'Adaptive Monochrome',
      c1: '#94A3B8',
      c2: '#475569',
      c3: '#1E293B',
      c4: '#090D16',
      g1: '#F1F5F9',
      g2: '#CBD5E1',
      g3: '#94A3B8',
      g4: '#FFFFFF',
      accent: '#E2E8F0',
      sculptural: true
    };
    if (!pixels || pixels.length < 4) {
      return { isMonochrome: true, palette: monoPalette };
    }

    const totalLen = Math.min(pixels.length, Math.max(1, width * height) * 4);
    const bins = Array.from({ length: 12 }, () => ({ weight: 0, sinSum: 0, cosSum: 0, sSum: 0, lSum: 0 }));
    let visibleCount = 0;
    let colorfulCount = 0;
    let midWeightSum = 0;

    for (let i = 0; i + 3 < totalLen; i += 4) {
      const a = pixels[i + 3];
      if (a < 120) continue;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      if (l < 8 || l > 94) continue;
      visibleCount++;
      if (s < 18) continue;
      colorfulCount++;

      const satWeight = s / 100;
      const lumWeight = 1 - Math.min(1, Math.abs(l - 52) / 56);
      const w = satWeight * (0.3 + 0.7 * lumWeight);
      const binIdx = Math.floor(((h % 360) + 360) % 360 / 30) % 12;
      const rad = (h * Math.PI) / 180;
      bins[binIdx].weight += w;
      bins[binIdx].sinSum += Math.sin(rad) * w;
      bins[binIdx].cosSum += Math.cos(rad) * w;
      bins[binIdx].sSum += s * w;
      bins[binIdx].lSum += l * w;
      midWeightSum += w;
    }

    if (visibleCount === 0 || (colorfulCount / visibleCount) < 0.12 || midWeightSum <= 0) {
      return { isMonochrome: true, palette: monoPalette };
    }

    let bestIdx = 0;
    for (let i = 1; i < 12; i++) {
      if (bins[i].weight > bins[bestIdx].weight) bestIdx = i;
    }
    const b1 = bins[bestIdx];
    const h1 = ((Math.atan2(b1.sinSum, b1.cosSum) * 180) / Math.PI + 360) % 360;
    const avgS1 = clampNum(b1.sSum / b1.weight, 62, 92);

    let secondIdx = -1;
    let secondWeight = 0;
    for (let i = 0; i < 12; i++) {
      if (i === bestIdx) continue;
      const binDist = Math.min(Math.abs(i - bestIdx), 12 - Math.abs(i - bestIdx));
      if (binDist < 1) continue;
      if (bins[i].weight >= b1.weight * 0.22 && bins[i].weight > secondWeight) {
        const candH = ((Math.atan2(bins[i].sinSum, bins[i].cosSum) * 180) / Math.PI + 360) % 360;
        const degDiff = Math.min(Math.abs(candH - h1), 360 - Math.abs(candH - h1));
        if (degDiff >= 30) {
          secondIdx = i;
          secondWeight = bins[i].weight;
        }
      }
    }

    const b2 = secondIdx >= 0 ? bins[secondIdx] : null;
    const h2 = b2 ? ((Math.atan2(b2.sinSum, b2.cosSum) * 180) / Math.PI + 360) % 360 : (h1 + 28) % 360;
    const avgS2 = b2 ? clampNum(b2.sSum / b2.weight, 64, 94) : clampNum(avgS1 + 4, 68, 94);

    const c1 = hslToHex(h1, clampNum(avgS1, 60, 86), 24);
    const c2 = hslToHex(h1, clampNum(avgS1 + 4, 68, 92), 46);
    const c3 = hslToHex(h2, clampNum(avgS2, 70, 94), 52);
    const c4 = hslToHex((h2 + 18) % 360, clampNum(avgS2, 72, 95), 44);

    const g1 = hslToHex(h1, clampNum(avgS1, 70, 92), 76);
    const g2 = hslToHex(h1, clampNum(avgS1 + 4, 74, 95), 72);
    const g3 = hslToHex(h2, clampNum(avgS2, 76, 96), 74);
    const g4 = hslToHex((h2 + 18) % 360, clampNum(avgS2, 78, 96), 70);

    return {
      isMonochrome: false,
      dominantHue: Math.round(h1),
      secondaryHue: Math.round(h2),
      palette: {
        label: 'Adaptive Track',
        c1, c2, c3, c4,
        g1, g2, g3, g4,
        accent: g2
      }
    };
  }

  /**
   * Returns a deterministic vibrant 4-color palette attached to track metadata immediately
   * (so switching tracks starts transitioning with zero latency before cover canvas sampling finishes).
   */
  function getTrackSeedPalette(track, fallbackMood = 'sunset') {
    if (track && track._nessPalette && track._nessPalette.c1) {
      return track._nessPalette;
    }
    const seedStr = String((track && (track.id || track.title || track.artist)) || '');
    if (!seedStr) return { ...(MESH_PALETTES[fallbackMood] || MESH_PALETTES.sunset) };

    // Curated vibrant jewel/sunset hue anchors (never brown/olive/muddy)
    const vibrantAnchors = [
      [109, 40, 217],  // Deep Violet
      [217, 70, 239],  // Vibrant Magenta
      [244, 63, 94],   // Warm Coral
      [245, 158, 11],  // Golden Amber
      [236, 72, 153],  // Hot Rose
      [99, 102, 241],  // Electric Indigo
      [249, 115, 22],  // Vivid Tangerine
      [168, 85, 247]   // Vivid Purple
    ];
    let hash = 0;
    for (let i = 0; i < seedStr.length; i++) {
      hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
    }
    const rgb = vibrantAnchors[Math.abs(hash) % vibrantAnchors.length];
    return harmonizeAdaptiveMeshPalette(rgb, fallbackMood);
  }

  function normalizeDiscoveryItems(items, limit = 10) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const seenIds = new Set();
    const seenTitles = new Set();
    const result = [];
    for (const item of items) {
      if (!item) continue;
      const art = item.cover || item.thumbnail || '';
      const title = String(item.title || item.name || '').trim();
      if (!art || !title) continue;
      const idKey = String(item.id || '').toLowerCase();
      const titleKey = title.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, '');
      if ((idKey && seenIds.has(idKey)) || (titleKey && seenTitles.has(titleKey))) continue;
      if (idKey) seenIds.add(idKey);
      if (titleKey) seenTitles.add(titleKey);
      result.push(item);
      if (result.length >= limit) break;
    }
    return result;
  }

  return {
    MESH_PALETTES,
    getIndonesianGreeting,
    formatClockTime,
    formatIndonesianDate,
    formatDuration,
    isInstrumentalLyricText,
    estimateLineVocalDuration,
    parseLrcLyrics,
    buildLyricsTimeline,
    refineTimelineWithVocalBins,
    findActiveLyricIndex,
    findActiveTimelineIndex,
    extractSpeedVariantKind,
    computeLyricsTimeScale,
    buildMarqueeRows,
    buildDailyMixes,
    buildSpotifyQuickPicks,
    rgbToHsl,
    hslToHex,
    harmonizeAdaptiveMeshPalette,
    extractPaletteFromRgbaPixels,
    getTrackSeedPalette,
    normalizeDiscoveryItems
  };
});
