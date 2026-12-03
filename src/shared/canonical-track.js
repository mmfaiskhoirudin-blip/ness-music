'use strict';

/**
 * Shared Canonical Track & NESS Connect Payload Serializer (Node + Browser UMD).
 * Decouples track identity from ephemeral IP-locked stream URLs so Desktop,
 * Smart TV Cast, and Mobile Remote/App always reference the exact same song
 * and honor userSelected audio overrides.
 */
(function initCanonicalTrack(root) {
  function pickString(val, maxLen = 240) {
    if (val === null || val === undefined) return '';
    return String(val).trim().slice(0, maxLen);
  }

  function pickPositiveNumber(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function toCanonicalTrack(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = pickString(raw._origId || raw.canonicalId || raw.id || '', 120);
    const title = pickString(raw.title || raw.name || '', 200);
    const artist = pickString(raw.artist || raw.channel || '', 200);
    if (!id && !title) return null;

    const platform = pickString(raw._origPlatform || raw.platform || raw.source || 'ytmusic', 40).toLowerCase();
    const duration = Math.round(pickPositiveNumber(raw.duration || raw.durationSec));
    const rawThumb = pickString(raw.thumbnail || raw.cover || raw.artwork || '', 1024);
    const thumbnail = /^https?:\/\/[^\s"'<>]+$/i.test(rawThumb) ? rawThumb : '';

    let resolvedSource = null;
    if (raw._sourceMeta && typeof raw._sourceMeta === 'object' && raw._sourceMeta.id) {
      resolvedSource = {
        platform: pickString(raw._sourceMeta.platform || platform, 40).toLowerCase(),
        id: pickString(raw._sourceMeta.id, 120),
        title: pickString(raw._sourceMeta.title || '', 200),
        userSelected: Boolean(raw._sourceMeta.userSelected)
      };
    } else if (raw.resolvedSource && typeof raw.resolvedSource === 'object' && raw.resolvedSource.id) {
      resolvedSource = {
        platform: pickString(raw.resolvedSource.platform || platform, 40).toLowerCase(),
        id: pickString(raw.resolvedSource.id, 120),
        title: pickString(raw.resolvedSource.title || '', 200),
        userSelected: Boolean(raw.resolvedSource.userSelected)
      };
    } else if (raw.resolvedYtId && /^[A-Za-z0-9_-]{11}$/.test(String(raw.resolvedYtId))) {
      resolvedSource = {
        platform: 'ytmusic',
        id: String(raw.resolvedYtId),
        title: '',
        userSelected: false
      };
    }

    return {
      canonicalId: id || `${platform}:${artist.toLowerCase()}::${title.toLowerCase()}`,
      id: id || `${platform}:${artist.toLowerCase()}::${title.toLowerCase()}`,
      title: title || 'Tanpa Judul',
      artist: artist || 'Artis Tidak Diketahui',
      album: pickString(raw.album || '', 200),
      duration,
      thumbnail,
      platform,
      url: pickString(raw.url || raw.spotifyUrl || '', 1024),
      isExplicit: Boolean(raw.isExplicit || raw.explicit),
      resolvedSource
    };
  }

  function sanitizeRemoteQueue(queue, activeIndex = 0, maxItems = 40) {
    if (!Array.isArray(queue) || queue.length === 0) return [];
    const start = Math.max(0, Math.min(queue.length - 1, Number(activeIndex) || 0));
    const windowStart = Math.max(0, start - 3);
    const slice = queue.slice(windowStart, windowStart + maxItems);
    const out = [];
    for (let i = 0; i < slice.length; i++) {
      const c = toCanonicalTrack(slice[i]);
      if (!c) continue;
      out.push(Object.assign(c, { queueIndex: windowStart + i }));
    }
    return out;
  }

  function serializeRemoteLyrics(lines, maxLines = 220) {
    if (!Array.isArray(lines) || lines.length === 0) return [];
    const out = [];
    const cap = Math.min(lines.length, maxLines);
    for (let i = 0; i < cap; i++) {
      const l = lines[i];
      if (!l || typeof l !== 'object') continue;
      out.push({
        time: Number.isFinite(Number(l.time)) ? Number(Number(l.time).toFixed(3)) : 0,
        endTime: Number.isFinite(Number(l.endTime)) ? Number(Number(l.endTime).toFixed(3)) : 0,
        text: pickString(l.text || '', 240),
        synced: Boolean(l.synced),
        isInstrumental: Boolean(l.isInstrumental),
        kind: pickString(l.kind || '', 24)
      });
    }
    return out;
  }

  const api = {
    toCanonicalTrack,
    sanitizeRemoteQueue,
    serializeRemoteLyrics
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.NessCanonicalTrack = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
