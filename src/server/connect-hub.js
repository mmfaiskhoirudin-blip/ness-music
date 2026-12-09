'use strict';

/**
 * NESS Connect Hub — Local-First Cross-Device Remote Control & Playback Sync
 *
 * Security & Architecture Invariants:
 *  - Runs on dedicated LAN port (default 38480), isolated from internal 127.0.0.1:38479 API.
 *  - Same-origin protection (no wildcard CORS) + sessionToken required on all control/search/art routes.
 *  - Pairing via 24-hex QR pairToken or rate-limited 6-digit PIN; explicit /connect/unpair revocation.
 *  - Pure RFC 6455 WebSocket (mandatory client masking, control-frame validation, head buffer,
 *    bounded fragments, serialized per-client command queue).
 *  - DNS-pinned anti-SSRF artwork proxy (blocks IPv4/IPv6 private/loopback/ULA/CGNAT, max 3 redirects,
 *    strict raster image MIME allowlist, nosniff + CSP sandbox, 8 MB cap).
 *  - Bridges Smart TV Cast (Chromecast / DLNA via castManager) for Desktop + Mobile + TV control.
 */
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { toCanonicalTrack, sanitizeRemoteQueue, serializeRemoteLyrics } = require('../shared/canonical-track');

const CONNECT_DEFAULT_PORT = 38480;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_FRAME_BYTES = 256 * 1024;
const MAX_HTTP_BODY_BYTES = 128 * 1024;
const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;
const MAX_SESSIONS = 24;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ALLOWED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|gif|avif)\b/i;

function timingSafeStrEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sa, 'utf8'), Buffer.from(sb, 'utf8'));
  } catch (_) {
    return false;
  }
}

function isPrivateOrBlockedIp(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice(7);
    if (net.isIPv4(rest)) return isPrivateOrBlockedIp(rest);
    const hexParts = rest.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return isPrivateOrBlockedIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    const p = ip.split('.').map((n) => parseInt(n, 10));
    if (p.length !== 4 || p.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
    const [a, b] = p;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    const firstHextet = parseInt(ip.split(':')[0] || '0', 16);
    if (!Number.isFinite(firstHextet)) return true;
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstHextet & 0xff00) === 0xff00) return true; // multicast
    return false;
  }

  return true;
}

function encodeWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ''), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeUInt32BE(Math.floor(len / 0x100000000), 2);
    header.writeUInt32BE(len >>> 0, 6);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsText(str) {
  return encodeWsFrame(0x1, Buffer.from(String(str || ''), 'utf8'));
}

function encodeWsPong(buf) {
  const safe = Buffer.isBuffer(buf) ? buf.slice(0, 125) : Buffer.alloc(0);
  return encodeWsFrame(0xA, safe);
}

function encodeWsPing(buf) {
  const safe = Buffer.isBuffer(buf) ? buf.slice(0, 125) : Buffer.alloc(0);
  return encodeWsFrame(0x9, safe);
}

function encodeWsClose(code = 1000, reason = '') {
  const rBuf = Buffer.from(String(reason || ''), 'utf8').slice(0, 100);
  const body = Buffer.allocUnsafe(2 + rBuf.length);
  body.writeUInt16BE(code, 0);
  rBuf.copy(body, 2);
  return encodeWsFrame(0x8, body);
}

function parseWsFrames(buffer, opts = {}) {
  const requireMask = Boolean(opts && opts.requireMask);
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = Boolean(b0 & 0x80);
    const rsv = b0 & 0x70;
    const opcode = b0 & 0x0f;
    const masked = Boolean(b1 & 0x80);
    let payloadLen = b1 & 0x7f;
    let hdrLen = 2;

    if (rsv !== 0) {
      return { frames, remaining: Buffer.alloc(0), error: 'Reserved bits set', closeCode: 1002 };
    }
    if (requireMask && !masked) {
      return { frames, remaining: Buffer.alloc(0), error: 'Client frames must be masked', closeCode: 1002 };
    }
    const isControl = (opcode & 0x8) !== 0;
    if (isControl && (!fin || payloadLen > 125)) {
      return { frames, remaining: Buffer.alloc(0), error: 'Invalid control frame', closeCode: 1002 };
    }

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      hdrLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      const hi = buffer.readUInt32BE(offset + 2);
      const lo = buffer.readUInt32BE(offset + 6);
      payloadLen = hi * 0x100000000 + lo;
      hdrLen = 10;
    }

    if (payloadLen > MAX_WS_FRAME_BYTES) {
      return { frames, remaining: Buffer.alloc(0), error: 'Frame too large', closeCode: 1009 };
    }

    const maskOffset = offset + hdrLen;
    const dataOffset = maskOffset + (masked ? 4 : 0);
    const frameEnd = dataOffset + payloadLen;
    if (frameEnd > buffer.length) break;

    const payload = Buffer.allocUnsafe(payloadLen);
    if (masked) {
      const m0 = buffer[maskOffset];
      const m1 = buffer[maskOffset + 1];
      const m2 = buffer[maskOffset + 2];
      const m3 = buffer[maskOffset + 3];
      for (let i = 0; i < payloadLen; i++) {
        const m = (i & 3) === 0 ? m0 : ((i & 3) === 1 ? m1 : ((i & 3) === 2 ? m2 : m3));
        payload[i] = buffer[dataOffset + i] ^ m;
      }
    } else {
      buffer.copy(payload, 0, dataOffset, frameEnd);
    }

    frames.push({ fin, opcode, payload });
    offset = frameEnd;
  }
  return { frames, remaining: buffer.slice(offset), error: null, closeCode: 1000 };
}

function getPreferredLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(ifaces || {})) {
    if (!Array.isArray(addrs)) continue;
    const isVirtual = /vEthernet|WSL|Loopback|VirtualBox|VMware|Tailscale|ZeroTier|Hyper-V|Hamachi|Docker/i.test(name);
    for (const addr of addrs) {
      if (!addr || addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue;
      const isPrivate =
        addr.address.startsWith('192.168.') ||
        addr.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(addr.address);
      const priority = (isVirtual ? 10 : 0) + (isPrivate ? 0 : 5) + (/wi-?fi|wlan|ethernet/i.test(name) ? -2 : 0);
      candidates.push({ address: addr.address, name, priority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates.length > 0 ? candidates[0].address : '127.0.0.1';
}

function createConnectHub(deps = {}) {
  const {
    getInternalPort = () => 38479,
    getServerToken = () => '',
    castManager = null,
    remoteHtmlPath = path.join(__dirname, '..', 'renderer', 'remote.html'),
    tvHtmlPath = path.join(__dirname, '..', 'renderer', 'tv.html'),
    appVersion = '1.2.0',
    logger = null
  } = deps;

  const desktopId = 'ness-pc-' + crypto.createHash('sha1').update(`${os.hostname()}-${process.platform}`).digest('hex').slice(0, 8);
  const desktopName = os.hostname() || 'NESS Desktop';

  let hubServer = null;
  let hubPort = 0;
  let enabled = false;
  let mdnsInstance = null;
  let heartbeatTimer = null;

  let pairToken = crypto.randomBytes(12).toString('hex');
  let pairPin = String(crypto.randomInt(100000, 1000000));
  const sessions = new Map(); // sessionToken -> { id, name, userAgent, createdAt, lastSeenAt }
  const wsClients = new Map(); // wsObj -> wsObj
  const desktopSseClients = new Set();
  const failedPinAttempts = new Map(); // ip -> { count, resetAt }

  let rev = 1;
  let leaseEpoch = 1;
  let streamRev = 0;
  let lastLyricsKey = '';
  let lastQueueSig = '';
  let audioOwnerClientId = null;
  let audioOwnerClientName = '';
  let currentDesktopStreamUrl = '';
  let desktopPlaylists = [];

  const playbackState = {
    rev: 1,
    leaseEpoch: 1,
    streamRev: 0,
    desktopId,
    desktopName,
    activeTarget: 'desktop',
    audioOwnerClientId: null,
    audioOwnerClientName: '',
    hasAudioStream: false,
    castDevice: null,
    track: null,
    isPlaying: false,
    positionMs: 0,
    durationMs: 0,
    playbackRate: 1.0,
    updatedAtMs: Date.now(),
    volume: 0.85,
    muted: false,
    shuffle: false,
    repeat: 'off',
    liked: false,
    lyrics: {
      trackKey: '',
      hasSync: false,
      provider: '',
      offsetSec: 0,
      timeScale: 1,
      lines: []
    },
    queue: [],
    queueIndex: 0
  };

  function hasLiveClient(clientId) {
    if (!clientId) return false;
    for (const meta of wsClients.values()) {
      if (meta.clientId === clientId && !meta.socket.destroyed) return true;
    }
    for (const sess of sessions.values()) {
      if (sess.id === clientId && (Date.now() - sess.lastSeenAt) < 120000) return true;
    }
    return false;
  }

  function getConnectedClientSummary() {
    const out = [];
    const seen = new Set();
    for (const meta of wsClients.values()) {
      if (seen.has(meta.clientId)) continue;
      seen.add(meta.clientId);
      out.push({
        id: meta.clientId,
        name: meta.name,
        connectedAt: meta.connectedAt,
        isAudioOwner: Boolean(audioOwnerClientId && audioOwnerClientId === meta.clientId)
      });
    }
    return out;
  }

  function buildFullSnapshot() {
    const castSt = castManager && typeof castManager.getStatus === 'function' ? castManager.getStatus() : null;
    const activeCastDev = castSt && castSt.activeCast && castSt.activeCast.device
      ? {
          id: castSt.activeCast.device.id,
          name: castSt.activeCast.device.name,
          protocol: castSt.activeCast.protocol
        }
      : null;
    let activeTarget = 'desktop';
    if (activeCastDev) {
      activeTarget = 'cast';
    } else if (audioOwnerClientId && hasLiveClient(audioOwnerClientId)) {
      activeTarget = 'phone';
    } else if (audioOwnerClientId) {
      audioOwnerClientId = null;
      audioOwnerClientName = '';
    }
    return {
      ...playbackState,
      activeTarget,
      audioOwnerClientId: activeTarget === 'phone' ? audioOwnerClientId : null,
      audioOwnerClientName: activeTarget === 'phone' ? audioOwnerClientName : '',
      hasAudioStream: Boolean(currentDesktopStreamUrl),
      streamRev,
      castDevice: activeCastDev,
      connectedClients: getConnectedClientSummary(),
      playlistCount: desktopPlaylists.length
    };
  }

  function buildLightPatch() {
    const full = buildFullSnapshot();
    const { lyrics, queue, ...rest } = full;
    return {
      ...rest,
      lyricsTrackKey: lyrics ? lyrics.trackKey : '',
      lyricsCount: lyrics && Array.isArray(lyrics.lines) ? lyrics.lines.length : 0,
      queueCount: Array.isArray(queue) ? queue.length : 0
    };
  }

  function emitCommandToDesktop(cmd) {
    const msg = `data: ${JSON.stringify(cmd)}\n\n`;
    for (const res of Array.from(desktopSseClients)) {
      try {
        res.write(msg);
      } catch (_) {
        desktopSseClients.delete(res);
      }
    }
  }

  if (castManager && typeof castManager.setStatusListener === 'function') {
    castManager.setStatusListener((evt) => {
      if (!evt || typeof evt !== 'object') return;
      if (evt.type === 'castStatus') {
        if (evt.state === 'playing') playbackState.isPlaying = true;
        else if (evt.state === 'paused') playbackState.isPlaying = false;
        if (Number.isFinite(Number(evt.currentTime))) {
          playbackState.positionMs = Math.max(0, Math.round(Number(evt.currentTime) * 1000));
        }
        rev += 1;
        playbackState.rev = rev;
        playbackState.updatedAtMs = Date.now();
        broadcastToRemotes('STATE_PATCH', buildLightPatch());
        emitCommandToDesktop({
          type: 'castStatus',
          state: evt.state,
          currentTime: evt.currentTime,
          activeCast: evt.activeCast || null
        });
      } else if (evt.type === 'castEnded') {
        emitCommandToDesktop({ type: 'castEnded' });
      } else if (evt.type === 'castDisconnected') {
        leaseEpoch += 1;
        playbackState.leaseEpoch = leaseEpoch;
        emitCommandToDesktop({ type: 'castChanged', activeCast: null });
        broadcastToRemotes('STATE_PATCH', buildLightPatch());
      }
    });
  }

  function removeClient(client, broadcastChange = true) {
    if (!wsClients.delete(client)) return;
    try { if (!client.socket.destroyed) client.socket.destroy(); } catch (_) {}
    let releasedAudio = false;
    if (audioOwnerClientId && client.clientId === audioOwnerClientId) {
      let stillConnected = false;
      for (const other of wsClients.values()) {
        if (other.clientId === audioOwnerClientId && !other.socket.destroyed) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        audioOwnerClientId = null;
        audioOwnerClientName = '';
        leaseEpoch += 1;
        playbackState.leaseEpoch = leaseEpoch;
        releasedAudio = true;
      }
    }
    if (broadcastChange) {
      emitCommandToDesktop({ type: 'clientsChanged', clients: getConnectedClientSummary() });
      if (releasedAudio) {
        emitCommandToDesktop({ type: 'outputTargetChanged', target: 'desktop' });
      }
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
    }
  }

  function sendWsJson(client, obj) {
    if (!client || client.socket.destroyed) return;
    try {
      client.socket.write(encodeWsText(JSON.stringify(obj)));
    } catch (_) {
      removeClient(client, true);
    }
  }

  function broadcastToRemotes(type, payload) {
    if (wsClients.size === 0) return;
    const frame = encodeWsText(JSON.stringify({ type, payload, serverNowMs: Date.now() }));
    const dead = [];
    for (const client of Array.from(wsClients.keys())) {
      if (client.socket.destroyed) {
        dead.push(client);
        continue;
      }
      try {
        client.socket.write(frame);
      } catch (_) {
        dead.push(client);
      }
    }
    for (const d of dead) removeClient(d, true);
  }

  function pruneExpiredMaps() {
    const now = Date.now();
    for (const [ip, rec] of failedPinAttempts.entries()) {
      if (!rec || now > rec.resetAt) failedPinAttempts.delete(ip);
    }
    for (const [tok, sess] of sessions.entries()) {
      if (!sess || now - sess.lastSeenAt > SESSION_TTL_MS) {
        sessions.delete(tok);
      }
    }
    while (sessions.size > MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (!oldestKey) break;
      sessions.delete(oldestKey);
    }
  }

  function updateDesktopState(patch = {}) {
    if (!patch || typeof patch !== 'object') return playbackState;
    let sendFull = false;

    if ('track' in patch) {
      const nextTrack = patch.track ? toCanonicalTrack(patch.track) : null;
      const prevId = playbackState.track ? playbackState.track.canonicalId : '';
      const nextId = nextTrack ? nextTrack.canonicalId : '';
      if (prevId !== nextId) sendFull = true;
      playbackState.track = nextTrack;
    }
    if (typeof patch.isPlaying === 'boolean') playbackState.isPlaying = patch.isPlaying;
    if (Number.isFinite(Number(patch.positionMs))) playbackState.positionMs = Math.max(0, Math.round(Number(patch.positionMs)));
    if (Number.isFinite(Number(patch.durationMs))) playbackState.durationMs = Math.max(0, Math.round(Number(patch.durationMs)));
    if (Number.isFinite(Number(patch.playbackRate)) && Number(patch.playbackRate) > 0) {
      playbackState.playbackRate = Number(patch.playbackRate);
    }
    if (Number.isFinite(Number(patch.volume))) {
      playbackState.volume = Math.max(0, Math.min(1, Number(patch.volume)));
    }
    if (typeof patch.muted === 'boolean') playbackState.muted = patch.muted;
    if (typeof patch.shuffle === 'boolean') playbackState.shuffle = patch.shuffle;
    if (typeof patch.repeat === 'string' && ['off', 'all', 'one'].includes(patch.repeat)) {
      playbackState.repeat = patch.repeat;
    }
    if (typeof patch.liked === 'boolean') playbackState.liked = patch.liked;
    if (Number.isFinite(Number(patch.queueIndex))) {
      playbackState.queueIndex = Math.max(0, Math.floor(Number(patch.queueIndex)));
    }
    if (Array.isArray(patch.queue)) {
      const sanitized = sanitizeRemoteQueue(patch.queue, playbackState.queueIndex, 40);
      const qSig = sanitized.map((t) => `${t.queueIndex}:${t.canonicalId}`).join('|');
      if (qSig !== lastQueueSig) {
        lastQueueSig = qSig;
        playbackState.queue = sanitized;
        sendFull = true;
      }
    }
    if (patch.lyrics && typeof patch.lyrics === 'object') {
      const tk = String(patch.lyrics.trackKey || '');
      const lines = Array.isArray(patch.lyrics.lines) ? serializeRemoteLyrics(patch.lyrics.lines, 240) : playbackState.lyrics.lines;
      const nextKey = `${tk}:${lines.length}:${patch.lyrics.provider || ''}:${Number(patch.lyrics.offsetSec) || 0}`;
      if (nextKey !== lastLyricsKey) {
        lastLyricsKey = nextKey;
        playbackState.lyrics = {
          trackKey: tk,
          hasSync: Boolean(patch.lyrics.hasSync),
          provider: String(patch.lyrics.provider || ''),
          offsetSec: Number(patch.lyrics.offsetSec) || 0,
          timeScale: Number(patch.lyrics.timeScale) || 1,
          lines
        };
        sendFull = true;
      }
    }

    if (typeof patch.streamUrl === 'string') {
      const nextStream = patch.streamUrl.trim();
      if (nextStream !== currentDesktopStreamUrl) {
        currentDesktopStreamUrl = nextStream;
        streamRev += 1;
        playbackState.streamRev = streamRev;
        playbackState.hasAudioStream = Boolean(currentDesktopStreamUrl);
        sendFull = true;
      }
    }
    if (Array.isArray(patch.playlists)) {
      desktopPlaylists = patch.playlists.slice(0, 60).map((pl, idx) => {
        const tracks = Array.isArray(pl.tracks)
          ? pl.tracks.slice(0, 400).map((t) => toCanonicalTrack(t)).filter(Boolean)
          : [];
        return {
          id: String(pl.id || `pl_${idx}`),
          name: String(pl.name || 'Playlist').slice(0, 80),
          cover: String(pl.cover || (tracks[0] && tracks[0].thumbnail) || ''),
          trackCount: tracks.length,
          tracks
        };
      });
    }
    if (patch.activeOutput === 'desktop' && audioOwnerClientId) {
      audioOwnerClientId = null;
      audioOwnerClientName = '';
      leaseEpoch += 1;
      playbackState.leaseEpoch = leaseEpoch;
    }

    rev += 1;
    playbackState.rev = rev;
    playbackState.updatedAtMs = Date.now();

    if (sendFull) {
      broadcastToRemotes('STATE_SNAPSHOT', buildFullSnapshot());
    } else {
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
    }
    return playbackState;
  }

  function checkPinRateLimit(ip) {
    const now = Date.now();
    const rec = failedPinAttempts.get(ip);
    if (!rec || now > rec.resetAt) return true;
    return rec.count < 10;
  }

  function recordPinFailure(ip) {
    const now = Date.now();
    const rec = failedPinAttempts.get(ip);
    if (!rec || now > rec.resetAt) {
      failedPinAttempts.set(ip, { count: 1, resetAt: now + 60000 });
    } else {
      rec.count += 1;
    }
    if (failedPinAttempts.size > 200) pruneExpiredMaps();
  }

  function guessDeviceLabel(ua) {
    const s = String(ua || '');
    if (/iPhone/i.test(s)) return 'iPhone';
    if (/iPad/i.test(s)) return 'iPad';
    if (/Android/i.test(s)) return 'HP Android';
    if (/Windows/i.test(s)) return 'Browser Windows';
    if (/Macintosh/i.test(s)) return 'Mac';
    return 'Perangkat Remote';
  }

  function pairClient({ token, pin, deviceName, userAgent, ip }) {
    pruneExpiredMaps();
    const cleanPin = String(pin || '').replace(/\D+/g, '').trim();
    const cleanTok = String(token || '').trim();
    const tokenOk = cleanTok && timingSafeStrEqual(cleanTok, pairToken);
    let pinOk = false;

    if (!tokenOk) {
      if (!checkPinRateLimit(ip || 'unknown')) {
        return { ok: false, status: 429, error: 'Terlalu banyak percobaan PIN. Coba lagi 1 menit.' };
      }
      pinOk = cleanPin.length === 6 && timingSafeStrEqual(cleanPin, pairPin);
      if (!pinOk) {
        recordPinFailure(ip || 'unknown');
        return { ok: false, status: 401, error: 'PIN atau tautan QR tidak valid.' };
      }
    }

    const sessionToken = crypto.randomBytes(24).toString('hex');
    const clientId = 'rem_' + crypto.randomBytes(6).toString('hex');
    const friendly = String(deviceName || '').trim().slice(0, 48) || guessDeviceLabel(userAgent);
    const now = Date.now();
    sessions.set(sessionToken, {
      id: clientId,
      name: friendly,
      userAgent: String(userAgent || '').slice(0, 160),
      createdAt: now,
      lastSeenAt: now
    });
    pruneExpiredMaps();
    return {
      ok: true,
      status: 200,
      sessionToken,
      clientId,
      desktopId,
      desktopName,
      state: buildFullSnapshot()
    };
  }

  function validateSession(token) {
    const t = String(token || '').trim();
    if (!t) return null;
    const sess = sessions.get(t);
    if (!sess) return null;
    if (Date.now() - sess.lastSeenAt > SESSION_TTL_MS) {
      sessions.delete(t);
      return null;
    }
    sess.lastSeenAt = Date.now();
    return sess;
  }

  function unpairSession(token) {
    const t = String(token || '').trim();
    if (!t) return false;
    const sess = sessions.get(t);
    const deleted = sessions.delete(t);
    let releasedAudio = false;
    if (sess && audioOwnerClientId && sess.id === audioOwnerClientId) {
      audioOwnerClientId = null;
      audioOwnerClientName = '';
      leaseEpoch += 1;
      playbackState.leaseEpoch = leaseEpoch;
      releasedAudio = true;
    }
    for (const client of Array.from(wsClients.keys())) {
      if (client.sessionToken === t) {
        try { client.socket.write(encodeWsClose(4001, 'Session revoked')); } catch (_) {}
        removeClient(client, true);
      }
    }
    if (releasedAudio) {
      emitCommandToDesktop({ type: 'outputTargetChanged', target: 'desktop' });
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
    }
    return deleted;
  }

  function resetPairing() {
    pairToken = crypto.randomBytes(12).toString('hex');
    pairPin = String(crypto.randomInt(100000, 1000000));
    sessions.clear();
    const hadPhoneAudio = Boolean(audioOwnerClientId);
    audioOwnerClientId = null;
    audioOwnerClientName = '';
    for (const client of Array.from(wsClients.keys())) {
      try { client.socket.write(encodeWsClose(4001, 'Pairing reset')); } catch (_) {}
      removeClient(client, false);
    }
    leaseEpoch += 1;
    playbackState.leaseEpoch = leaseEpoch;
    emitCommandToDesktop({ type: 'clientsChanged', clients: [] });
    if (hadPhoneAudio) emitCommandToDesktop({ type: 'outputTargetChanged', target: 'desktop' });
    return getInfo();
  }

  async function executeRemoteCommand(cmd, session) {
    if (!cmd || typeof cmd !== 'object') {
      return { ok: false, error: 'Invalid command payload' };
    }
    const action = String(cmd.action || cmd.type || '').trim();
    if (!action) return { ok: false, error: 'Missing action' };

    const castSt = castManager && typeof castManager.getStatus === 'function' ? castManager.getStatus() : null;
    const castActive = Boolean(castSt && castSt.activeCast && castSt.activeCast.device);

    if (action === 'castDiscover' && castManager) {
      const res = await castManager.discoverDevices(2500).catch((e) => ({ ok: false, error: e.message, devices: [] }));
      return { ok: true, devices: Array.isArray(res.devices) ? res.devices : [], activeCast: castSt?.activeCast || null };
    }

    if (action === 'setOutputTarget') {
      const target = String(cmd.target || 'desktop').trim().toLowerCase();
      if (target === 'desktop') {
        if (castActive && castManager) {
          await castManager.controlCast({ action: 'stop' }).catch(() => {});
        }
        audioOwnerClientId = null;
        audioOwnerClientName = '';
        leaseEpoch += 1;
        playbackState.leaseEpoch = leaseEpoch;
        emitCommandToDesktop({ type: 'outputTargetChanged', target: 'desktop' });
        broadcastToRemotes('STATE_SNAPSHOT', buildFullSnapshot());
        return { ok: true, activeTarget: 'desktop', leaseEpoch };
      }
      if (target === 'phone') {
        if (!session || !session.id) {
          return { ok: false, error: 'Sesi HP tidak ditemukan' };
        }
        if (castActive && castManager) {
          await castManager.controlCast({ action: 'stop' }).catch(() => {});
        }
        audioOwnerClientId = session.id;
        audioOwnerClientName = session.name || 'HP Remote';
        leaseEpoch += 1;
        playbackState.leaseEpoch = leaseEpoch;
        emitCommandToDesktop({
          type: 'outputTargetChanged',
          target: 'phone',
          clientId: audioOwnerClientId,
          clientName: audioOwnerClientName
        });
        broadcastToRemotes('STATE_SNAPSHOT', buildFullSnapshot());
        return { ok: true, activeTarget: 'phone', audioOwnerClientId, leaseEpoch };
      }
      if (target === 'cast' && cmd.deviceId && castManager) {
        audioOwnerClientId = null;
        audioOwnerClientName = '';
        leaseEpoch += 1;
        playbackState.leaseEpoch = leaseEpoch;
        emitCommandToDesktop({ type: 'outputTargetChanged', target: 'cast', deviceId: String(cmd.deviceId) });
        emitCommandToDesktop({
          type: 'castConnect',
          deviceId: String(cmd.deviceId),
          fromClient: session ? session.name : 'Remote'
        });
        broadcastToRemotes('STATE_PATCH', buildLightPatch());
        return { ok: true, activeTarget: 'cast', forwarded: true, leaseEpoch };
      }
      return { ok: false, error: 'Target perangkat tidak valid' };
    }

    if (action === 'castStop' && castManager) {
      const out = await castManager.controlCast({ action: 'stop' }).catch((e) => ({ ok: false, error: e.message }));
      audioOwnerClientId = null;
      audioOwnerClientName = '';
      leaseEpoch += 1;
      playbackState.leaseEpoch = leaseEpoch;
      emitCommandToDesktop({ type: 'castChanged', activeCast: null });
      emitCommandToDesktop({ type: 'outputTargetChanged', target: 'desktop' });
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
      return out;
    }

    if (action === 'castConnect' && castManager && cmd.deviceId) {
      audioOwnerClientId = null;
      audioOwnerClientName = '';
      leaseEpoch += 1;
      playbackState.leaseEpoch = leaseEpoch;
      emitCommandToDesktop({
        type: 'castConnect',
        deviceId: String(cmd.deviceId),
        fromClient: session ? session.name : 'Remote'
      });
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
      return { ok: true, forwarded: true };
    }

    // Smart TV active -> route directly to castManager.controlCast using exact `value` contract
    if (castActive && ['play', 'pause', 'toggle', 'seek', 'volume'].includes(action)) {
      const castAction = action === 'toggle'
        ? (playbackState.isPlaying ? 'pause' : 'play')
        : action;
      const castValue = castAction === 'seek'
        ? (Number.isFinite(Number(cmd.positionSec)) ? Math.max(0, Number(cmd.positionSec)) : 0)
        : (castAction === 'volume' && Number.isFinite(Number(cmd.value))
          ? Math.max(0, Math.min(1, Number(cmd.value)))
          : undefined);
      const castPayload = {
        action: castAction,
        value: castValue,
        serverToken: getServerToken()
      };
      const out = await castManager.controlCast(castPayload).catch((e) => ({ ok: false, error: e.message }));
      if (castAction === 'play') playbackState.isPlaying = true;
      if (castAction === 'pause') playbackState.isPlaying = false;
      if (castAction === 'seek' && Number.isFinite(castValue)) {
        playbackState.positionMs = Math.round(castValue * 1000);
      }
      if (castAction === 'volume' && Number.isFinite(castValue)) {
        playbackState.volume = castValue;
      }
      rev += 1;
      playbackState.rev = rev;
      playbackState.updatedAtMs = Date.now();
      broadcastToRemotes('STATE_PATCH', buildLightPatch());
      emitCommandToDesktop({
        type: 'remoteCommand',
        action: castAction,
        payload: Object.assign({}, cmd, { value: castValue }),
        mirroredFromCast: true,
        fromClient: session ? session.name : 'Remote'
      });
      return out;
    }

    const allowedDesktopActions = new Set([
      'play', 'pause', 'toggle', 'next', 'prev', 'seek', 'volume', 'mute',
      'shuffle', 'repeat', 'like', 'playTrack', 'enqueue', 'playQueueIndex', 'playPlaylistTrack'
    ]);
    if (!allowedDesktopActions.has(action)) {
      return { ok: false, error: `Unsupported action: ${action}` };
    }

    const sanitizedPayload = { ...cmd };
    if (cmd.track) {
      sanitizedPayload.track = toCanonicalTrack(cmd.track);
    }

    if (action === 'play') playbackState.isPlaying = true;
    else if (action === 'pause') playbackState.isPlaying = false;
    else if (action === 'toggle') playbackState.isPlaying = !playbackState.isPlaying;
    else if (action === 'seek' && Number.isFinite(Number(cmd.positionSec))) {
      playbackState.positionMs = Math.max(0, Math.round(Number(cmd.positionSec) * 1000));
    } else if (action === 'volume' && Number.isFinite(Number(cmd.value))) {
      playbackState.volume = Math.max(0, Math.min(1, Number(cmd.value)));
    }
    rev += 1;
    playbackState.rev = rev;
    playbackState.updatedAtMs = Date.now();
    broadcastToRemotes('STATE_PATCH', buildLightPatch());

    emitCommandToDesktop({
      type: 'remoteCommand',
      action,
      payload: sanitizedPayload,
      fromClient: session ? session.name : 'Remote'
    });
    return { ok: true, rev, leaseEpoch };
  }

  function proxyInternalSearch(query, platform = 'ytmusic', limit = 15) {
    return new Promise((resolve) => {
      const port = getInternalPort();
      const token = getServerToken();
      const reqPath = `/api/search?q=${encodeURIComponent(query)}&platform=${encodeURIComponent(platform)}&limit=${Math.max(1, Math.min(25, Number(limit) || 15))}`;
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers: token ? { 'x-riff-token': token } : {},
        timeout: 12000
      }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; if (raw.length > 512 * 1024) req.destroy(); });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw || '{}');
            const list = Array.isArray(parsed.tracks)
              ? parsed.tracks
              : (Array.isArray(parsed.results) ? parsed.results : (Array.isArray(parsed) ? parsed : []));
            const tracks = list.map(toCanonicalTrack).filter(Boolean);
            resolve({ ok: true, tracks });
          } catch (_) {
            resolve({ ok: false, tracks: [], error: 'Gagal memproses hasil pencarian' });
          }
        });
      });
      req.on('error', (e) => resolve({ ok: false, tracks: [], error: e.message }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, tracks: [], error: 'Search timeout' }); });
      req.end();
    });
  }

  async function proxyArtwork(targetUrl, res, redirectsLeft = 3) {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (_) {
      res.writeHead(400);
      return res.end();
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      res.writeHead(400);
      return res.end();
    }

    const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    const isInternalThumb = (host === '127.0.0.1' || host === 'localhost') &&
      Number(parsed.port) === Number(getInternalPort()) &&
      parsed.pathname === '/api/local-thumbnail';

    let pinnedRecords = null;

    if (!isInternalThumb) {
      if (!host || host === 'localhost' || host.endsWith('.local')) {
        res.writeHead(403);
        return res.end();
      }
      if (net.isIP(host)) {
        if (isPrivateOrBlockedIp(host)) {
          res.writeHead(403);
          return res.end();
        }
        pinnedRecords = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }];
      } else {
        let records;
        try {
          records = await dns.promises.lookup(host, { all: true });
        } catch (_) {
          res.writeHead(502);
          return res.end();
        }
        if (!Array.isArray(records) || records.length === 0) {
          res.writeHead(502);
          return res.end();
        }
        for (const rec of records) {
          if (isPrivateOrBlockedIp(rec.address)) {
            res.writeHead(403);
            return res.end();
          }
        }
        pinnedRecords = records.map((rec) => ({
          address: rec.address,
          family: rec.family || (net.isIPv6(rec.address) ? 6 : 4)
        }));
      }
    }

    const mod = parsed.protocol === 'https:' ? https : http;
    const reqOpts = {
      timeout: 7000,
      headers: { 'User-Agent': 'Mozilla/5.0 NESS-Connect/1.1' }
    };
    if (pinnedRecords && pinnedRecords.length > 0) {
      reqOpts.lookup = (_h, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (opts && typeof opts === 'object' && opts.all) {
          return callback(null, pinnedRecords);
        }
        return callback(null, pinnedRecords[0].address, pinnedRecords[0].family);
      };
    }

    const req = mod.get(parsed.href, reqOpts, (up) => {
      if (up.statusCode && up.statusCode >= 300 && up.statusCode < 400 && up.headers.location) {
        up.resume();
        if (redirectsLeft <= 0) {
          res.writeHead(502);
          return res.end();
        }
        let nextUrl;
        try {
          nextUrl = new URL(up.headers.location, parsed).href;
        } catch (_) {
          res.writeHead(400);
          return res.end();
        }
        return proxyArtwork(nextUrl, res, redirectsLeft - 1);
      }
      if (up.statusCode !== 200) {
        up.resume();
        res.writeHead(404);
        return res.end();
      }
      const ct = String(up.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME_RE.test(ct)) {
        up.resume();
        res.writeHead(415);
        return res.end();
      }
      const contentLen = parseInt(up.headers['content-length'] || '0', 10);
      if (Number.isFinite(contentLen) && contentLen > MAX_ARTWORK_BYTES) {
        up.resume();
        res.writeHead(413);
        return res.end();
      }

      res.writeHead(200, {
        'Content-Type': ct,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
        'Cache-Control': 'public, max-age=86400'
      });

      let streamed = 0;
      up.on('data', (chunk) => {
        streamed += chunk.length;
        if (streamed > MAX_ARTWORK_BYTES) {
          req.destroy();
          if (!res.writableEnded) res.destroy();
          return;
        }
        if (!res.writableEnded) res.write(chunk);
      });
      up.on('end', () => {
        if (!res.writableEnded) res.end();
      });
      up.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
    });

    res.on('close', () => {
      if (!req.destroyed) req.destroy();
    });
    req.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } });
    req.on('timeout', () => { req.destroy(); if (!res.headersSent) { res.writeHead(504); res.end(); } });
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let body = '';
      let done = false;
      const finish = (err, val) => {
        if (done) return;
        done = true;
        if (err) reject(err);
        else resolve(val);
      };
      req.on('data', (c) => {
        if (done) return;
        body += c;
        if (body.length > MAX_HTTP_BODY_BYTES) {
          req.destroy();
          finish(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        }
      });
      req.on('end', () => {
        try { finish(null, body ? JSON.parse(body) : {}); }
        catch (_) { finish(null, {}); }
      });
      req.on('error', (err) => finish(err));
      req.on('close', () => {
        if (!done) finish(new Error('Connection closed'));
      });
    });
  }

  function isSameOriginAllowed(req) {
    const origin = req.headers.origin;
    if (!origin || origin === 'null') return true;
    try {
      const o = new URL(origin);
      const reqHost = String(req.headers.host || '').toLowerCase();
      return o.host.toLowerCase() === reqHost;
    } catch (_) {
      return false;
    }
  }

  function handleWsUpgrade(req, socket, head) {
    if (!isSameOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    let parsed;
    try {
      parsed = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    } catch (_) {
      socket.destroy();
      return;
    }

    if (parsed.pathname !== '/ws/connect') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = parsed.searchParams.get('token') || req.headers['x-ness-connect-token'] || '';
    const session = validateSession(token);
    if (!session) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const wsKey = req.headers['sec-websocket-key'];
    if (!wsKey || typeof wsKey !== 'string') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(wsKey.trim() + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = {
      socket,
      sessionToken: token,
      clientId: session.id,
      name: session.name,
      connectedAt: Date.now(),
      alive: true
    };
    wsClients.set(client, client);
    emitCommandToDesktop({ type: 'clientsChanged', clients: getConnectedClientSummary() });

    let rxBuf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    let fragChunks = [];
    let fragBytes = 0;
    let fragOpcode = 0;
    let cmdChain = Promise.resolve();

    sendWsJson(client, {
      type: 'STATE_SNAPSHOT',
      selfClientId: client.clientId,
      selfClientName: client.name,
      payload: buildFullSnapshot(),
      serverNowMs: Date.now()
    });

    const processRxBuffer = () => {
      const parsedFrames = parseWsFrames(rxBuf, { requireMask: true });
      if (parsedFrames.error) {
        try { socket.write(encodeWsClose(parsedFrames.closeCode || 1002, parsedFrames.error)); socket.end(); } catch (_) {}
        return;
      }
      rxBuf = parsedFrames.remaining;

      for (const f of parsedFrames.frames) {
        if (f.opcode === 0x8) {
          try { socket.write(encodeWsClose(1000, 'bye')); socket.end(); } catch (_) {}
          return;
        }
        if (f.opcode === 0x9) {
          try { socket.write(encodeWsPong(f.payload)); } catch (_) {}
          continue;
        }
        if (f.opcode === 0xA) {
          client.alive = true;
          continue;
        }
        if (f.opcode === 0x1 || f.opcode === 0x2) {
          if (fragOpcode !== 0) {
            try { socket.write(encodeWsClose(1002, 'Unexpected new data frame')); socket.end(); } catch (_) {}
            return;
          }
          fragOpcode = f.opcode;
          fragChunks = [f.payload];
          fragBytes = f.payload.length;
        } else if (f.opcode === 0x0) {
          if (fragOpcode === 0) {
            try { socket.write(encodeWsClose(1002, 'Unexpected continuation frame')); socket.end(); } catch (_) {}
            return;
          }
          fragBytes += f.payload.length;
          if (fragBytes > MAX_WS_FRAME_BYTES) {
            try { socket.write(encodeWsClose(1009, 'Message too large')); socket.end(); } catch (_) {}
            return;
          }
          fragChunks.push(f.payload);
        } else {
          try { socket.write(encodeWsClose(1002, 'Unknown opcode')); socket.end(); } catch (_) {}
          return;
        }

        if (f.fin) {
          const completedOpcode = fragOpcode;
          const completedBuf = Buffer.concat(fragChunks);
          fragOpcode = 0;
          fragChunks = [];
          fragBytes = 0;

          if (completedOpcode !== 0x1) continue;
          let msg;
          try { msg = JSON.parse(completedBuf.toString('utf8')); } catch (_) { continue; }
          if (msg.type === 'PING') {
            sendWsJson(client, { type: 'PONG', serverNowMs: Date.now() });
          } else if (msg.type === 'REQUEST_SNAPSHOT') {
            sendWsJson(client, {
      type: 'STATE_SNAPSHOT',
      selfClientId: client.clientId,
      selfClientName: client.name,
      payload: buildFullSnapshot(),
      serverNowMs: Date.now()
    });
          } else if (msg.type === 'CMD') {
            cmdChain = cmdChain
              .then(() => executeRemoteCommand(msg.payload || msg, session))
              .then((res) => {
                sendWsJson(client, { type: 'CMD_ACK', reqId: msg.reqId || '', payload: res, serverNowMs: Date.now() });
              })
              .catch(() => {});
          }
        }
      }
    };

    if (rxBuf.length > 0) processRxBuffer();

    socket.on('data', (chunk) => {
      client.alive = true;
      rxBuf = Buffer.concat([rxBuf, chunk]);
      processRxBuffer();
    });

    const cleanup = () => removeClient(client, true);
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);
  }

  async function handleLanRequest(req, res) {
    if (!isSameOriginAllowed(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Cross-origin request rejected' }));
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    let parsed;
    try {
      parsed = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    } catch (_) {
      res.writeHead(400);
      return res.end('Bad Request');
    }

    const pathname = parsed.pathname;

    if ((pathname === '/' || pathname === '/remote') && req.method === 'GET') {
      try {
        const html = fs.readFileSync(remoteHtmlPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(html);
      } catch (_) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        return res.end('Remote UI unavailable');
      }
    }

    if (pathname === '/tv' && req.method === 'GET') {
      try {
        const html = fs.readFileSync(tvHtmlPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(html);
      } catch (_) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        return res.end('TV Display UI unavailable');
      }
    }

    if (pathname === '/favicon.ico' && req.method === 'GET') {
      res.writeHead(204);
      return res.end();
    }

    if (pathname === '/manifest.json' && req.method === 'GET') {
      const manifest = {
        name: 'NESS Connect Remote',
        short_name: 'NESS Remote',
        start_url: '/remote',
        display: 'standalone',
        background_color: '#0B0B0F',
        theme_color: '#0B0B0F',
        description: 'Kontrol pemutar NESS Desktop & Smart TV dari HP.'
      };
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      return res.end(JSON.stringify(manifest));
    }

    if (pathname === '/connect/info' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({
        ok: true,
        protocol: 'ness-connect/1',
        desktopId,
        desktopName,
        version: appVersion,
        wsPath: '/ws/connect'
      }));
    }

    if (pathname === '/connect/pair' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = pairClient({
          token: body.pairToken || body.token || '',
          pin: body.pin || '',
          deviceName: body.deviceName || '',
          userAgent: req.headers['user-agent'] || '',
          ip: req.socket && req.socket.remoteAddress
        });
        res.writeHead(result.status || 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    }

    if (pathname === '/connect/art' && req.method === 'GET') {
      const tok = parsed.searchParams.get('token') || req.headers['x-ness-connect-token'] || '';
      if (!validateSession(tok)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      }
      const target = parsed.searchParams.get('url') || '';
      return proxyArtwork(target, res, 3);
    }

    const sessionTok = req.headers['x-ness-connect-token'] || parsed.searchParams.get('token') || '';
    const session = validateSession(sessionTok);
    if (!session) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Sesi tidak valid. Scan QR atau masukkan PIN kembali.' }));
    }

    if (pathname === '/connect/unpair' && req.method === 'POST') {
      unpairSession(sessionTok);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (pathname === '/connect/state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({
        ok: true,
        selfClientId: session.id,
        selfClientName: session.name,
        state: buildFullSnapshot(),
        serverNowMs: Date.now()
      }));
    }

    if (pathname === '/connect/command' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const out = await executeRemoteCommand(body, session);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    }

    if (pathname === '/connect/search' && req.method === 'GET') {
      const q = String(parsed.searchParams.get('q') || '').trim();
      const platform = String(parsed.searchParams.get('platform') || 'ytmusic').trim();
      if (!q) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, tracks: [] }));
      }
      const out = await proxyInternalSearch(q, platform, 15);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(out));
    }

    if (pathname === '/connect/playlists' && req.method === 'GET') {
      const summaries = desktopPlaylists.map((pl) => ({
        id: pl.id,
        name: pl.name,
        cover: pl.cover,
        trackCount: pl.trackCount
      }));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, playlists: summaries }));
    }

    if (pathname.startsWith('/connect/playlists/') && req.method === 'GET') {
      const plId = decodeURIComponent(pathname.slice('/connect/playlists/'.length));
      const found = desktopPlaylists.find((pl) => pl.id === plId);
      if (!found) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Playlist tidak ditemukan' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, playlist: found }));
    }

    if (pathname === '/connect/audio-stream' && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!currentDesktopStreamUrl || !/^https?:\/\//i.test(currentDesktopStreamUrl)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Belum ada stream audio aktif' }));
      }
      let upParsed;
      try {
        upParsed = new URL(currentDesktopStreamUrl);
      } catch (_) {
        res.writeHead(400);
        return res.end();
      }
      const isInternalLocal = (upParsed.hostname === '127.0.0.1' || upParsed.hostname === 'localhost') &&
        Number(upParsed.port) === Number(getInternalPort()) &&
        (upParsed.pathname.startsWith('/api/audio-proxy') || upParsed.pathname.startsWith('/api/local-track'));
      if (!isInternalLocal && upParsed.protocol !== 'https:') {
        res.writeHead(403);
        return res.end();
      }
      const mod = upParsed.protocol === 'https:' ? https : http;
      const upHeaders = { 'User-Agent': 'Mozilla/5.0 NESS-Connect/1.2' };
      if (req.headers.range) upHeaders.Range = req.headers.range;
      if (isInternalLocal && getServerToken()) {
        upHeaders['x-riff-token'] = getServerToken();
      }
      const upReq = mod.request(currentDesktopStreamUrl, { method: req.method, headers: upHeaders, timeout: 15000 }, (upRes) => {
        const outHeaders = {
          'Content-Type': upRes.headers['content-type'] || 'audio/webm',
          'Accept-Ranges': upRes.headers['accept-ranges'] || 'bytes',
          'Cache-Control': 'no-store'
        };
        if (upRes.headers['content-length']) outHeaders['Content-Length'] = upRes.headers['content-length'];
        if (upRes.headers['content-range']) outHeaders['Content-Range'] = upRes.headers['content-range'];
        res.writeHead(upRes.statusCode || 200, outHeaders);
        if (req.method === 'HEAD') {
          upRes.resume();
          return res.end();
        }
        upRes.pipe(res);
      });
      upReq.on('timeout', () => {
        upReq.destroy();
        if (!res.headersSent) res.writeHead(504);
        if (!res.writableEnded) res.end();
      });
      upReq.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        if (!res.writableEnded) res.end();
      });
      res.on('close', () => { try { upReq.destroy(); } catch (_) {} });
      upReq.end();
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  }

  function startMdnsAdvertisement(port) {
    stopMdnsAdvertisement();
    try {
      const createMdns = require('multicast-dns');
      const lanIp = getPreferredLanIp();
      const serviceType = '_ness-connect._tcp.local';
      const instanceName = `${desktopId}.${serviceType}`;
      const hostName = `${desktopId}.local`;
      const mdns = createMdns();
      mdns.on('error', () => {});
      mdns.on('query', (query) => {
        const wants = (query.questions || []).some((q) => {
          const n = String(q.name || '').toLowerCase();
          return n === serviceType || n === instanceName.toLowerCase() || n === hostName.toLowerCase();
        });
        if (!wants) return;
        try {
          mdns.respond({
            answers: [
              { name: serviceType, type: 'PTR', ttl: 120, data: instanceName },
              { name: instanceName, type: 'SRV', ttl: 120, data: { port, weight: 0, priority: 10, target: hostName } },
              { name: instanceName, type: 'TXT', ttl: 120, data: [`id=${desktopId}`, `name=${desktopName}`, `ver=${appVersion}`, `port=${port}`] },
              { name: hostName, type: 'A', ttl: 120, data: lanIp }
            ]
          });
        } catch (_) {}
      });
      mdnsInstance = mdns;
    } catch (_) {}
  }

  function stopMdnsAdvertisement() {
    if (mdnsInstance) {
      try { mdnsInstance.destroy(); } catch (_) {}
      mdnsInstance = null;
    }
  }

  function start(requestedPort = CONNECT_DEFAULT_PORT) {
    if (hubServer && hubServer.listening) {
      enabled = true;
      return Promise.resolve(getInfo());
    }
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        Promise.resolve(handleLanRequest(req, res)).catch(() => {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Internal error' }));
          }
        });
      });
      srv.on('upgrade', handleWsUpgrade);

      const onListening = () => {
        const addr = srv.address();
        hubPort = addr && typeof addr === 'object' ? addr.port : requestedPort;
        hubServer = srv;
        enabled = true;
        startMdnsAdvertisement(hubPort);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          pruneExpiredMaps();
          for (const client of Array.from(wsClients.keys())) {
            if (!client.alive || client.socket.destroyed) {
              removeClient(client, true);
              continue;
            }
            client.alive = false;
            try { client.socket.write(encodeWsPing()); } catch (_) { removeClient(client, true); }
          }
        }, 25000);
        if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
        try { if (logger) logger.log('info', `NESS Connect Hub listening on 0.0.0.0:${hubPort}`); } catch (_) {}
        resolve(getInfo());
      };

      srv.once('listening', onListening);
      srv.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE' && requestedPort !== 0) {
          srv.listen(0, '0.0.0.0');
        } else {
          reject(err);
        }
      });

      srv.listen(requestedPort, '0.0.0.0');
    });
  }

  function stop() {
    enabled = false;
    stopMdnsAdvertisement();
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const client of Array.from(wsClients.keys())) {
      try { client.socket.write(encodeWsClose(1001, 'Hub stopped')); } catch (_) {}
      removeClient(client, false);
    }
    for (const res of Array.from(desktopSseClients)) {
      try { res.end(); } catch (_) {}
      desktopSseClients.delete(res);
    }
    const srv = hubServer;
    hubServer = null;
    hubPort = 0;
    if (!srv || !srv.listening) return Promise.resolve();
    return new Promise((resolve) => srv.close(() => resolve()));
  }

  function attachDesktopEventStream(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    desktopSseClients.add(res);
    res.write(`data: ${JSON.stringify({ type: 'connected', clients: getConnectedClientSummary() })}\n\n`);
    req.on('close', () => desktopSseClients.delete(res));
  }

  function getInfo() {
    const lanIp = getPreferredLanIp();
    const baseUrl = hubPort ? `http://${lanIp}:${hubPort}/remote` : '';
    const pairUrl = baseUrl ? `${baseUrl}?pair=${pairToken}` : '';
    const tvUrl = hubPort ? `http://${lanIp}:${hubPort}/tv` : '';
    const tvPairUrl = tvUrl ? `${tvUrl}?pair=${pairToken}` : '';
    const snap = buildFullSnapshot();
    return {
      ok: true,
      enabled: Boolean(enabled && hubServer && hubServer.listening),
      port: hubPort,
      lanIp,
      desktopId,
      desktopName,
      pin: pairPin,
      pairToken,
      remoteUrl: baseUrl,
      pairUrl,
      tvUrl,
      tvPairUrl,
      activeTarget: snap.activeTarget,
      audioOwnerClientId: snap.audioOwnerClientId,
      audioOwnerClientName: snap.audioOwnerClientName,
      clients: getConnectedClientSummary(),
      rev,
      leaseEpoch
    };
  }

  return {
    start,
    stop,
    getInfo,
    resetPairing,
    unpairSession,
    updateDesktopState,
    attachDesktopEventStream,
    executeRemoteCommand,
    pairClient
  };
}

module.exports = {
  CONNECT_DEFAULT_PORT,
  createConnectHub,
  encodeWsFrame,
  encodeWsText,
  parseWsFrames,
  isPrivateOrBlockedIp
};
