const http = require('http');
const https = require('https');
const keepAliveHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 32,
  maxFreeSockets: 10,
  family: 4
});
const url = require('url');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require("child_process");
const { StringDecoder } = require("string_decoder");
const dns = require('dns');
const net = require('net');

const os = require('os');
const PORT = 38479;
let ACTIVE_PORT = PORT;
const { DATA_DIR, CACHE_DIR, CUSTOM_LYRICS_DIR, LYRICS_DIR, THUMBNAILS_DIR, METADATA_PATH, LIBRARY_DIR, LIBRARY_PATH, ytDlpCommand, resolveDownloadDir, defaultDownloadDir, resolveBinary, clearBinaryCache, cookieJarHasYtLogin } = require('../shared/platform');
const {
  isYoutubeBotBlockError,
  isYoutubeUrl,
  shouldSkipYoutubeYtDlp,
  shouldFallbackToYtDiskDownload,
  buildSoundCloudFallbackQueries,
  selectAutoCacheFilesToPrune
} = require('../shared/stream-guard');
const streamMatcher = require('./stream-matcher');
const lyricsAligner = require('./lyrics-aligner');
const searchSuggest = require('./search-suggest');
const castManager = require('./cast-manager');
const btManager = require('./bt-manager');
const YT_COOKIES_FILE = path.join(DATA_DIR, 'yt-cookies.txt');
const DEFAULTS_FILE = path.join(__dirname, '../renderer/defaults.json');

let ytBotBlockedUntil = 0;
function markYtBotBlocked(durationMs = 10 * 60 * 1000) {
  if (!hasYtLoginCookies()) {
    ytBotBlockedUntil = Math.max(ytBotBlockedUntil, Date.now() + durationMs);
  }
}
function isYtBotBlocked() {
  return !hasYtLoginCookies() && ytBotBlockedUntil > Date.now();
}

const FIREFOX_AUTH_UA = process.platform === 'darwin'
  ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:136.0) Gecko/20100101 Firefox/136.0'
  : (process.platform === 'linux'
      ? 'Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0'
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0');

const GOOGLE_AUTH_STEALTH_SCRIPT = `
(() => {
  const host = (window.location && window.location.hostname) || '';
  if (!/google\\.|youtube\\.|gstatic\\.|accounts\\./i.test(host) && host !== '') return;
  try {
    const rejectWebAuthn = () => Promise.reject(new DOMException('The operation either timed out or was not allowed.', 'NotSupportedError'));
    try { delete window.PublicKeyCredential; } catch (_) {}
    try {
      Object.defineProperty(window, 'PublicKeyCredential', {
        get: () => undefined,
        set: () => {},
        configurable: true
      });
    } catch (_) {}
    if (navigator.credentials) {
      try {
        Object.defineProperty(navigator, 'credentials', {
          value: {
            get: rejectWebAuthn,
            create: rejectWebAuthn,
            store: rejectWebAuthn,
            preventSilentAccess: () => Promise.resolve()
          },
          configurable: true
        });
      } catch (_) {
        try {
          navigator.credentials.get = rejectWebAuthn;
          navigator.credentials.create = rejectWebAuthn;
        } catch (__) {}
      }
    }
    try { Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true }); } catch (_) {}
    try { Object.defineProperty(navigator, 'vendor', { get: () => '', configurable: true }); } catch (_) {}
    try { delete window.chrome; } catch (_) { try { window.chrome = undefined; } catch (__) {} }
  } catch (_) {}
})();
`;

const patchedAuthSessions = new WeakSet();
function patchSessionForGoogleAuth(ses) {
  if (!ses || patchedAuthSessions.has(ses)) return;
  patchedAuthSessions.add(ses);
  try {
    if (ses.webRequest && typeof ses.webRequest.onBeforeSendHeaders === 'function') {
      ses.webRequest.onBeforeSendHeaders(
        { urls: ['*://*.google.com/*', '*://*.youtube.com/*', '*://*.googleapis.com/*', '*://*.gstatic.com/*'] },
        (details, callback) => {
          const reqHeaders = Object.assign({}, details.requestHeaders || {});
          for (const k of Object.keys(reqHeaders)) {
            const lower = k.toLowerCase();
            if (lower.startsWith('sec-ch-ua') || lower === 'x-requested-with' || lower === 'x-browser-channel' || lower === 'x-browser-year' || lower === 'x-browser-validation' || lower === 'x-client-data') {
              delete reqHeaders[k];
            }
          }
          if (details.url && /accounts\.google\.com|youtube\.com\/signin/i.test(details.url)) {
            reqHeaders['User-Agent'] = FIREFOX_AUTH_UA;
          }
          callback({ requestHeaders: reqHeaders });
        }
      );
    }
  } catch (_) {}
}

async function exportSessionCookiesToYtFile(ses) {
  if (!ses || !ses.cookies) return false;
  try {
    const allCookies = await ses.cookies.get({});
    const ytGoogleCookies = (allCookies || []).filter(c => c && c.domain && (c.domain.includes('youtube.com') || c.domain.includes('google.com')));
    const hasAuth = ytGoogleCookies.some(c => c.name === 'SAPISID' || c.name === '__Secure-3PAPISID' || c.name === 'SID' || c.name === '__Secure-1PSID' || c.name === 'LOGIN_INFO');
    if (!hasAuth) return false;

    const lines = ['# Netscape HTTP Cookie File'];
    for (const c of ytGoogleCookies) {
      const dom = c.domain.startsWith('.') ? c.domain : '.' + c.domain;
      const includeSub = dom.startsWith('.') ? 'TRUE' : 'FALSE';
      const cPath = c.path || '/';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const exp = c.expirationDate ? Math.floor(c.expirationDate) : (Math.floor(Date.now() / 1000) + 31536000);
      lines.push(`${dom}\t${includeSub}\t${cPath}\t${secure}\t${exp}\t${c.name}\t${c.value}`);
      if (dom.includes('google.com') && ['SID', 'HSID', 'SSID', 'APISID', 'SAPISID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-1PAPISID', '__Secure-3PAPISID'].includes(c.name)) {
        lines.push(`.youtube.com\tTRUE\t/\t${secure}\t${exp}\t${c.name}\t${c.value}`);
      }
    }
    const content = lines.join('\n') + '\n';
    if (cookieJarHasYtLogin(content)) {
      fs.writeFileSync(YT_COOKIES_FILE, content, 'utf8');
      ytCookieCache = { mtime: -1, valid: false };
      return true;
    }
  } catch (_) {}
  return false;
}

function attachGoogleAuthStealthToWindow(win) {
  if (!win || win.isDestroyed() || !win.webContents) return;
  const wc = win.webContents;
  if (wc._riffGoogleAuthPatched) return;
  wc._riffGoogleAuthPatched = true;

  try {
    patchSessionForGoogleAuth(wc.session);
  } catch (_) {}

  const applyCdpStealth = async () => {
    if (win.isDestroyed() || wc.isDestroyed()) return;
    try {
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach('1.3');
      }
      await wc.debugger.sendCommand('Page.enable').catch(() => {});
      await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: GOOGLE_AUTH_STEALTH_SCRIPT
      }).catch(() => {});
      try {
        await wc.debugger.sendCommand('WebAuthn.enable', { enableUI: false });
        await wc.debugger.sendCommand('WebAuthn.addVirtualAuthenticator', {
          options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: false,
            hasUserVerification: false,
            isUserVerified: false,
            automaticPresenceSimulation: false
          }
        });
      } catch (_) {}
    } catch (_) {}
  };

  wc.on('did-start-navigation', (event, navUrl, isInPlace, isMainFrame) => {
    if (!navUrl) return;
    if (/accounts\.google\.com|youtube\.com\/signin|accounts\.youtube\.com/i.test(navUrl)) {
      applyCdpStealth();
      try {
        if (wc.debugger.isAttached()) {
          wc.debugger.sendCommand('Network.enable').catch(() => {});
          wc.debugger.sendCommand('Network.setUserAgentOverride', {
            userAgent: FIREFOX_AUTH_UA,
            acceptLanguage: 'en-US,en;q=0.9,ru;q=0.8',
            platform: process.platform === 'darwin' ? 'MacIntel' : (process.platform === 'linux' ? 'Linux x86_64' : 'Win32')
          }).catch(() => {});
        }
      } catch (_) {}
      try { wc.executeJavaScript(GOOGLE_AUTH_STEALTH_SCRIPT, true).catch(() => {}); } catch (_) {}
    }
  });

  wc.on('dom-ready', () => {
    if (win.isDestroyed() || wc.isDestroyed()) return;
    const curUrl = wc.getURL() || '';
    if (/google\.com|youtube\.com/i.test(curUrl)) {
      try { wc.executeJavaScript(GOOGLE_AUTH_STEALTH_SCRIPT, true).catch(() => {}); } catch (_) {}
      exportSessionCookiesToYtFile(wc.session).catch(() => {});
    }
  });

  wc.on('did-navigate', () => {
    if (win.isDestroyed() || wc.isDestroyed()) return;
    const curUrl = wc.getURL() || '';
    if (/google\.com|youtube\.com/i.test(curUrl)) {
      exportSessionCookiesToYtFile(wc.session).catch(() => {});
    }
  });
}

if (process.versions && process.versions.electron) {
  try {
    const { app, session } = require('electron');
    if (app && app.commandLine) {
      app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
      app.commandLine.appendSwitch('disable-features', 'WebAuthentication,WebAuthn,WebAuthenticationConditionalUI');
    }
    if (app) {
      app.on('browser-window-created', (_, win) => {
        attachGoogleAuthStealthToWindow(win);
      });
      app.whenReady().then(() => {
        if (session && session.defaultSession) {
          patchSessionForGoogleAuth(session.defaultSession);
        }
      }).catch(() => {});
    }
  } catch (_) {}
}

let ytCookieCache = { mtime: -1, valid: false };
function hasYtLoginCookies() {
  try {
    if (!fs.existsSync(YT_COOKIES_FILE)) {
      ytCookieCache = { mtime: -1, valid: false };
      return false;
    }
    const stat = fs.statSync(YT_COOKIES_FILE);
    if (stat.mtimeMs === ytCookieCache.mtime) return ytCookieCache.valid;
    const txt = fs.readFileSync(YT_COOKIES_FILE, 'utf8');
    const valid = cookieJarHasYtLogin(txt);
    ytCookieCache = { mtime: stat.mtimeMs, valid };
    return valid;
  } catch (_) {
    return false;
  }
}

function getYtAuthHeaders(origin = 'https://www.youtube.com') {
  try {
    if (!fs.existsSync(YT_COOKIES_FILE)) return null;
    const raw = fs.readFileSync(YT_COOKIES_FILE, 'utf8');
    const cookiePairs = [];
    let sapisid = '';
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length >= 7) {
        const domain = parts[0];
        const name = parts[5];
        const val = parts[6];
        if (domain.includes('youtube.com')) {
          cookiePairs.push(`${name}=${val}`);
          if (name === 'SAPISID' || (!sapisid && name === '__Secure-3PAPISID')) {
            sapisid = val;
          }
        }
      }
    }
    if (!sapisid || !cookiePairs.length) return null;
    const ts = Math.floor(Date.now() / 1000);
    const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
    return {
      'Cookie': cookiePairs.join('; '),
      'Authorization': `SAPISIDHASH ${ts}_${hash}`,
      'Origin': origin,
      'X-Origin': origin,
      'X-Goog-AuthUser': '0'
    };
  } catch (_) {
    return null;
  }
}

const I18N_DIR = path.join(DATA_DIR, 'i18n');
try { fs.mkdirSync(I18N_DIR, { recursive: true }); } catch (_) {}
try {
  const files = fs.readdirSync(I18N_DIR);
  for (const f of files) {
    const p = path.join(I18N_DIR, f);
    const content = fs.readFileSync(p, 'utf8');
    if (content.includes('linux.do')) fs.unlinkSync(p);
  }
} catch (_) {}

const I18N_FIX = {
  ru: {
    'About': 'О приложении',
    'About the artist': 'Об исполнителе',
    'Follow': 'Подписаться',
    'Following': 'Вы подписаны',
    'Word': 'Слово',
    'Line': 'Строка',
    'Default output': 'Устройство по умолчанию',
    'No local tracks in library yet.': 'В библиотеке пока нет локальных треков.',
    'Add files': 'Добавить файлы'
  }
};

function i18nValueBroken(key, value) {
  if (typeof value !== 'string') return true;
  const v = value.trim();
  if (!v) return true;
  if (v.indexOf(String.fromCharCode(0xFFFD)) !== -1) return true;
  if (/https?:\/\/|linux\.do/i.test(v)) return true;
  return false;
}
const logger = require('../shared/logger');
const { getSystemAudioOutputInfo } = require('../shared/audio-output');

let serverActiveProxy = '';

function checkProxyAlive(proxyUrl, timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (!proxyUrl) return resolve(false);
    try {
      const u = new URL(proxyUrl.includes('://') ? proxyUrl : ('socks5://' + proxyUrl));
      const port = parseInt(u.port, 10);
      const host = u.hostname || '127.0.0.1';
      if (!port) return resolve(false);
      const sock = net.connect({ host, port, timeout: timeoutMs });
      let done = false;
      const finish = (ok) => { if (done) return; done = true; try { sock.destroy(); } catch (_) {} resolve(ok); };
      sock.on('connect', () => finish(true));
      sock.on('timeout', () => finish(false));
      sock.on('error', () => finish(false));
    } catch (_) {
      resolve(false);
    }
  });
}

const _nativeFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
function riffFetch(...args) {
  if (serverActiveProxy && typeof global.riffSessionFetch === 'function') {
    return global.riffSessionFetch(...args);
  }
  return _nativeFetch ? _nativeFetch(...args) : Promise.reject(new Error('fetch not available'));
}
globalThis.fetch = riffFetch;
const fetch = riffFetch;

function stripYoutubeTopic(artist) {
  if (!artist || typeof artist !== 'string') return artist || '';
  return artist.endsWith(' - Topic') ? artist.slice(0, -8).trim() : artist;
}

function boundMap(map, maxSize = 35) {
  if (!map) return;
  if (map instanceof Map) {
    while (map.size > maxSize) {
      const firstKey = map.keys().next().value;
      map.delete(firstKey);
    }
  } else if (typeof map === 'object') {
    const keys = Object.keys(map);
    if (keys.length > maxSize) {
      for (let i = 0; i < keys.length - maxSize; i++) {
        delete map[keys[i]];
      }
    }
  }
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const SAFE_MEDIA_URL = /^https?:\/\//i;

function isSafeMediaUrl(value) {
  return typeof value === 'string' && SAFE_MEDIA_URL.test(value);
}

function ipv4IsPrivate(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateIp(address) {
  const kind = net.isIP(address);
  if (kind === 4) {
    const p = address.split('.').map(Number);
    return ipv4IsPrivate(p[0], p[1]);
  }
  if (kind === 6) {
    const h = address.toLowerCase();
    if (h === '::' || h === '::1') return true;
    if (h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) return true;
    if (h.startsWith('fc') || h.startsWith('fd')) return true;
    const mapped = h.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (mapped) return ipv4IsPrivate(Number(mapped[1]), Number(mapped[2]));
    return false;
  }
  return true;
}

function normalizeNumericHost(h) {
  if (/^\d+$/.test(h) && h.length < 11) {
    const n = Number(h);
    if (n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    }
  }
  const hex = h.match(/^0x([0-9a-f]+)$/);
  if (hex) {
    const n = parseInt(hex[1], 16);
    if (n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    }
  }
  return null;
}

async function isPrivateHost(hostname) {
  let host = (hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const numeric = normalizeNumericHost(host);
  if (numeric) host = numeric;
  if (net.isIP(host)) return isPrivateIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true });
    if (!addrs.length) return true;
    return addrs.some((a) => isPrivateIp(a.address));
  } catch (e) {
    return true;
  }
}

function streamFileToResponse(stream, res) {
  stream.on('error', () => {
    if (!res.headersSent) {
      try { res.writeHead(500); } catch (e) {}
    }
    try { res.end('Error reading file'); } catch (e) {}
    try { stream.destroy(); } catch (e) {}
  });
  res.on('close', () => { try { stream.destroy(); } catch (e) {} });
  stream.pipe(res);
}

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

function parseByteRange(rangeHeader, fileSize) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
  if (!match) return null;
  const startRaw = match[1];
  const endRaw = match[2];
  if (startRaw === '' && endRaw === '') return null;
  let start;
  let end;
  if (startRaw === '') {
    const suffix = parseInt(endRaw, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = parseInt(startRaw, 10);
    end = endRaw === '' ? fileSize - 1 : parseInt(endRaw, 10);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) return null;
  if (end >= fileSize) end = fileSize - 1;
  return { start, end };
}

if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
if (!fs.existsSync(CUSTOM_LYRICS_DIR)) fs.mkdirSync(CUSTOM_LYRICS_DIR, { recursive: true });
if (!fs.existsSync(LYRICS_DIR)) fs.mkdirSync(LYRICS_DIR, { recursive: true });
// Upstream Riff 45a5793 + NESS v3: one-time cleanup of stale downloaded lyrics cache so
// songs fetched with old fuzzy LRCLIB or dummy 228s duration get clean fresh lyrics
// (user custom & picked lyrics live in CUSTOM_LYRICS_DIR and are always preserved).
try {
  const lyrMarker = path.join(LYRICS_DIR, '.ness-lyrics-clean-v3');
  if (!fs.existsSync(lyrMarker)) {
    for (const name of fs.readdirSync(LYRICS_DIR)) {
      if (name.endsWith('.lrc')) {
        try { fs.unlinkSync(path.join(LYRICS_DIR, name)); } catch (_) {}
      }
    }
    fs.writeFileSync(lyrMarker, String(Date.now()));
  }
} catch (_) {}
if (!fs.existsSync(THUMBNAILS_DIR)) fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
if (!fs.existsSync(LIBRARY_DIR)) fs.mkdirSync(LIBRARY_DIR, { recursive: true });

let trackMetadataIndex = {};
try {
  if (fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = JSON.parse(fs.readFileSync(METADATA_PATH, 'utf-8'));
  }
} catch (e) {
  trackMetadataIndex = {};
}
try {
  const legacySweep = streamMatcher.purgeUnverifiedLegacyCacheFiles(CACHE_DIR, trackMetadataIndex);
  if (legacySweep && legacySweep.dirty) {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  }
} catch (_) {}

function getMetaCacheId(artist, title) {
  const key = getTrackNormalizedKey(artist || 'unknown artist', title);
  if (!key || key === '::' || key.endsWith('::')) return '';
  return 'trk_' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
}

function saveTrackSource(artist, title, sourceData, opts = {}) {
  if (!title || !sourceData) return;
  const key = streamMatcher.buildCatalogSourceKey({
    platform: opts.platform || sourceData.platform || 'spotify',
    cleanId: opts.cleanId || '',
    artist: artist || 'unknown artist',
    title,
    duration: opts.duration || 0
  });
  if (!key || key === '::' || key.endsWith('::')) return;
  if (!trackMetadataIndex.__sources || typeof trackMetadataIndex.__sources !== 'object') {
    trackMetadataIndex.__sources = {};
  }
  const existing = trackMetadataIndex.__sources[key];
  const isManual = Boolean(sourceData.userSelected || (sourceData.sourceMeta && sourceData.sourceMeta.userSelected));
  if (existing && (existing.userSelected || (existing.sourceMeta && existing.sourceMeta.userSelected)) && !isManual && !opts.forceOverwriteUserPin) {
    return;
  }
  const nextSourceMeta = sourceData.sourceMeta
    ? (isManual ? { ...sourceData.sourceMeta, userSelected: true } : { ...sourceData.sourceMeta })
    : (existing && existing.sourceMeta ? { ...existing.sourceMeta } : null);
  trackMetadataIndex.__sources[key] = {
    ...(existing || {}),
    ...sourceData,
    userSelected: isManual,
    sourceMeta: nextSourceMeta,
    artist: artist || '',
    title: title || '',
    duration: Number(opts.duration) || Number(sourceData.duration) || 0,
    updatedAt: Date.now()
  };
  try {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  } catch (_) {}
}

async function evictAllCachesForTrack({ cleanId = '', prevId = '', artist = '', title = '', origPlatform = '', deleteSavedSource = false } = {}) {
  const candidates = new Set();
  const addIdVariants = (rawId) => {
    const c = cleanTrackId(rawId);
    if (!c) return;
    candidates.add(c);
    const bare = c.replace(/^sc_/i, '');
    if (bare) {
      candidates.add(bare);
      candidates.add(`sc_${bare}`);
    }
  };
  addIdVariants(cleanId);
  addIdVariants(prevId);
  const metaCid = (title || artist) ? getMetaCacheId(artist, title) : '';
  if (metaCid) candidates.add(metaCid);

  for (const [k, v] of Object.entries(trackMetadataIndex || {})) {
    if (k === '__sources' || !v || typeof v !== 'object') continue;
    const smId = v.sourceMeta && v.sourceMeta.id ? cleanTrackId(v.sourceMeta.id) : '';
    const rId = v.resolvedId ? cleanTrackId(v.resolvedId) : '';
    const sameId = candidates.has(k) || (smId && candidates.has(smId)) || (rId && candidates.has(rId));
    const sameMeta = Boolean(title && artist && v.title === title && v.artist === artist);
    if (sameId || sameMeta) {
      addIdVariants(k);
      if (smId) addIdVariants(smId);
      if (rId) addIdVariants(rId);
      delete trackMetadataIndex[k];
    }
  }

  const audioExts = ['.opus', '.webm', '.m4a', '.mp3', '.flac', '.wav'];
  if (fs.existsSync(CACHE_DIR)) {
    for (const cid of candidates) {
      const safe = String(cid || '').replace(/[^a-zA-Z0-9_-]/g, '_');
      if (!safe) continue;
      for (const ext of audioExts) {
        try {
          const fp = path.join(CACHE_DIR, `${safe}${ext}`);
          if (fs.existsSync(fp)) await fs.promises.unlink(fp);
        } catch (_) {}
      }
    }
  }
  const byMetaPath = (!cleanId && (title || artist)) ? findCachedFileByMeta(title, artist) : null;
  try { if (byMetaPath && fs.existsSync(byMetaPath)) await fs.promises.unlink(byMetaPath); } catch (_) {}

  if (deleteSavedSource && (title || cleanId)) {
    deleteSavedTrackSource(artist, title, { platform: origPlatform, cleanId });
    deleteSavedTrackSource(artist, title, { platform: 'soundcloud', cleanId });
    deleteSavedTrackSource(artist, title, { platform: 'spotify', cleanId });
  }
  try { streamUrlCache.clear(); } catch (_) {}
  try {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  } catch (_) {}
}

function getSavedTrackSource(artist, title, opts = {}) {
  if (!title && !opts.cleanId) return null;
  if (!trackMetadataIndex.__sources || typeof trackMetadataIndex.__sources !== 'object') return null;
  const strictKey = streamMatcher.buildCatalogSourceKey({
    platform: opts.platform || '',
    cleanId: opts.cleanId || '',
    artist: artist || 'unknown artist',
    title: title || '',
    duration: opts.duration || 0
  });
  if (strictKey && trackMetadataIndex.__sources[strictKey]) return trackMetadataIndex.__sources[strictKey];
  // Legacy fallback ONLY when exact artist+title match (NEVER title-only across different artists/platforms!)
  const normKey = (artist && title) ? getTrackNormalizedKey(artist, title) : '';
  if (normKey && !/^(?:various artists|unknown artist)::/i.test(normKey) && trackMetadataIndex.__sources[normKey]) {
    return trackMetadataIndex.__sources[normKey];
  }
  return null;
}

function deleteSavedTrackSource(artist, title, opts = {}) {
  let dirty = false;
  const strictKey = streamMatcher.buildCatalogSourceKey({
    platform: opts.platform || '',
    cleanId: opts.cleanId || '',
    artist: artist || '',
    title: title || '',
    duration: opts.duration || 0
  });
  if (strictKey && trackMetadataIndex.__sources && trackMetadataIndex.__sources[strictKey]) {
    delete trackMetadataIndex.__sources[strictKey];
    dirty = true;
  }
  const key = getTrackNormalizedKey(artist, title);
  if (key && key !== '::' && trackMetadataIndex.__sources && trackMetadataIndex.__sources[key]) {
    delete trackMetadataIndex.__sources[key];
    dirty = true;
  }
  if (dirty) {
    try {
      fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
    } catch (_) {}
  }
}

function saveTrackMetadata(cleanId, meta) {
  if (!cleanId) return;
  trackMetadataIndex[cleanId] = {
    ...(trackMetadataIndex[cleanId] || {}),
    ...meta,
    lastPlayed: Date.now()
  };
  try {
    fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8');
  } catch (e) {}
}

let libraryIndex = {};
try {
  if (fs.existsSync(LIBRARY_PATH)) {
    libraryIndex = JSON.parse(fs.readFileSync(LIBRARY_PATH, 'utf-8'));
  }
} catch (e) {
  libraryIndex = {};
}

function saveLibraryIndex() {
  try {
    fs.writeFileSync(LIBRARY_PATH, JSON.stringify(libraryIndex, null, 2), 'utf-8');
  } catch (e) {}
}

const searchCache = new Map();
const streamUrlCache = new Map();
const streamCache = streamUrlCache;
const urlCache = streamUrlCache;
const streamInfoInflight = new Map();
const lyricsCache = new Map();
const artistCache = new Map();
const vibeCache = new Map();
const ytArtistCache = new Map();
const scClientCache = new Map();
const downloadingSet = new Set();
const prefetchingSet = new Set();
const downloadInFlight = new Map();

[lyricsCache, searchCache, streamUrlCache, artistCache, scClientCache].forEach(m => {
  const origSet = m.set.bind(m);
  m.set = function(k, v) {
    const res = origSet(k, v);
    boundMap(m, m === streamUrlCache ? 150 : 35);
    return res;
  };
});

const AUTO_TRACK_CACHE_MAX_BYTES = 250 * 1024 * 1024;
const AUTO_THUMB_CACHE_MAX_BYTES = 35 * 1024 * 1024;
let lastDiskPruneAt = 0;
let diskPruneInFlight = false;

function buildProtectedCacheIdSet() {
  const protectedIds = new Set();
  const addId = (raw) => {
    const cid = cleanTrackId(raw || '');
    if (cid) protectedIds.add(cid);
  };
  try {
    for (const [key, entry] of Object.entries(trackMetadataIndex || {})) {
      if (key === '__sources' || !entry || typeof entry !== 'object') continue;
      const isProtected = Boolean(
        entry.explicitOffline ||
        entry.userSelected ||
        (entry.sourceMeta && entry.sourceMeta.userSelected)
      );
      if (isProtected) {
        addId(key);
        addId(entry.id);
        addId(entry.resolvedId);
        if (entry.sourceMeta && entry.sourceMeta.id) addId(entry.sourceMeta.id);
      }
    }
    const sources = trackMetadataIndex && trackMetadataIndex.__sources;
    if (sources && typeof sources === 'object') {
      for (const src of Object.values(sources)) {
        if (!src || typeof src !== 'object') continue;
        if (src.userSelected || (src.sourceMeta && src.sourceMeta.userSelected)) {
          addId(src.resolvedId);
          if (src.sourceMeta && src.sourceMeta.id) addId(src.sourceMeta.id);
        }
      }
    }
  } catch (_) {}
  return protectedIds;
}

async function pruneAutoDiskCache({
  maxAutoTracksBytes = AUTO_TRACK_CACHE_MAX_BYTES,
  maxThumbBytes = AUTO_THUMB_CACHE_MAX_BYTES
} = {}) {
  if (diskPruneInFlight) return { removedTracks: 0, removedThumbs: 0, freedBytes: 0 };
  diskPruneInFlight = true;
  let removedTracks = 0;
  let removedThumbs = 0;
  let freedBytes = 0;
  try {
    const protectedIds = buildProtectedCacheIdSet();

    // 1. Prune oldest unprotected auto-cached track files in CACHE_DIR
    if (fs.existsSync(CACHE_DIR)) {
      const names = await fs.promises.readdir(CACHE_DIR);
      const trackEntries = [];
      for (const name of names) {
        if (!/.(webm|m4a|mp3|ogg|opus|flac|wav)$/i.test(name) || name.includes('.temp')) continue;
        const fullPath = path.join(CACHE_DIR, name);
        const baseId = cleanTrackId(path.basename(name, path.extname(name)));
        if (!baseId) continue;
        try {
          const st = await fs.promises.stat(fullPath);
          if (!st.isFile()) continue;
          const isProt = protectedIds.has(baseId) || downloadingSet.has(baseId);
          trackEntries.push({ name, baseId, fullPath, size: st.size, mtimeMs: st.mtimeMs, protected: isProt });
        } catch (_) {}
      }
      const pruneTracks = selectAutoCacheFilesToPrune(trackEntries, maxAutoTracksBytes);
      let metaDirty = false;
      for (const item of pruneTracks) {
        try {
          await fs.promises.unlink(item.fullPath);
          removedTracks++;
          freedBytes += item.size;
          const existingMeta = trackMetadataIndex[item.baseId];
          if (existingMeta && !existingMeta.explicitOffline && !existingMeta.userSelected && !(existingMeta.sourceMeta && existingMeta.sourceMeta.userSelected)) {
            delete trackMetadataIndex[item.baseId];
            metaDirty = true;
          }
        } catch (_) {}
      }
      if (metaDirty) {
        try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
      }
    }

    // 2. Prune oldest thumbnails in THUMBNAILS_DIR above cap
    if (fs.existsSync(THUMBNAILS_DIR)) {
      const names = await fs.promises.readdir(THUMBNAILS_DIR);
      const thumbEntries = [];
      for (const name of names) {
        if (name.includes('.temp')) continue;
        const fullPath = path.join(THUMBNAILS_DIR, name);
        try {
          const st = await fs.promises.stat(fullPath);
          if (!st.isFile()) continue;
          thumbEntries.push({ name, fullPath, size: st.size, mtimeMs: st.mtimeMs, protected: false });
        } catch (_) {}
      }
      const pruneThumbs = selectAutoCacheFilesToPrune(thumbEntries, maxThumbBytes);
      for (const item of pruneThumbs) {
        try {
          await fs.promises.unlink(item.fullPath);
          removedThumbs++;
          freedBytes += item.size;
        } catch (_) {}
      }
    }

    lastDiskPruneAt = Date.now();
    if (removedTracks > 0 || removedThumbs > 0) {
      logger.log('INFO', `[CachePrune] Evicted ${removedTracks} auto-cached tracks and ${removedThumbs} thumbnails (${(freedBytes / 1048576).toFixed(1)} MB freed; offline & pinned tracks preserved)`);
    }
  } catch (_) {} finally {
    diskPruneInFlight = false;
  }
  return { removedTracks, removedThumbs, freedBytes };
}

const initialDiskPruneTimer = setTimeout(() => {
  pruneAutoDiskCache().catch(() => {});
}, 15000);
initialDiskPruneTimer.unref();

const cacheMaintenanceTimer = setInterval(() => {
  boundMap(searchCache, 20);
  boundMap(lyricsCache, 30);
  if (Date.now() - lastDiskPruneAt >= 10 * 60 * 1000) {
    pruneAutoDiskCache().catch(() => {});
  }
  if (global.gc) { try { global.gc(); } catch (_) {} }
}, 300000);
cacheMaintenanceTimer.unref();

const MAX_CACHE_ENTRIES = 500;
function cacheSet(map, key, value, max = MAX_CACHE_ENTRIES) {
  if (!map.has(key) && map.size >= max) {
    map.delete(map.keys().next().value);
  }
  map.set(key, value);
  boundMap(map, 35);
}

let currentAppState = {};
const sseClients = new Set();
const YT_PLAYER_CLIENTS = ['default', 'android_vr'];
const YT_EXTRACTOR_ARGS = 'youtube:player_client=' + YT_PLAYER_CLIENTS.join(',');
const ytContentLengthByUrl = new Map();
function rememberYtContentLength(u, len) {
  const n = parseInt(len, 10);
  if (!u || !n) return;
  ytContentLengthByUrl.set(u, n);
  if (ytContentLengthByUrl.size > 300) ytContentLengthByUrl.delete(ytContentLengthByUrl.keys().next().value);
}
let lastGoodYtClient = null;

let _bgYtDlpActive = 0;
const _bgYtDlpQueue = [];
function bgYtDlp(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      _bgYtDlpActive++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        _bgYtDlpActive--;
        if (_bgYtDlpQueue.length > 0) _bgYtDlpQueue.shift()();
      });
    };
    if (_bgYtDlpActive < 1) { run(); } else { _bgYtDlpQueue.push(run); }
  });
}

function broadcastSSE(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(msg);
    } catch (e) {
      sseClients.delete(client);
    }
  }
}

function cleanTrackId(id) {
  return (id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function findCachedFile(trackId) {
  const cleanId = cleanTrackId(trackId);
  if (!cleanId) return null;
  const extensions = ['.opus', '.webm', '.m4a', '.mp3'];
  for (const ext of extensions) {
    const filePath = path.join(CACHE_DIR, `${cleanId}${ext}`);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 16000 || (cleanId.startsWith('tt_') && stat.size > 1000)) {
        const now = new Date();
        try {
          await fs.promises.utimes(filePath, now, now);
        } catch (e) {}
        return filePath;
      }
    } catch (e) {}
  }
  for (const ext of extensions) {
    const filePath = path.join(LIBRARY_DIR, `${cleanId}${ext}`);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 1000) {
        return filePath;
      }
    } catch (e) {}
  }
  return null;
}

function findCachedFileByMeta(title, artist) {
  if (!fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = {};
  }
  if (!title) return null;
  const extensions = ['.opus', '.webm', '.m4a', '.mp3'];
  const metaCacheId = getMetaCacheId(artist, title);
  if (metaCacheId) {
    for (const ext of extensions) {
      const fp = path.join(CACHE_DIR, `${metaCacheId}${ext}`);
      try {
        if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
      } catch (_) {}
    }
  }
  const savedSrc = getSavedTrackSource(artist, title);
  if (savedSrc && savedSrc.resolvedId) {
    const cleanSaved = cleanTrackId(savedSrc.resolvedId);
    for (const ext of extensions) {
      const fp = path.join(CACHE_DIR, `${cleanSaved}${ext}`);
      try {
        if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
      } catch (_) {}
    }
  }
  const targetTitle = stripBracketTranslation(title).toLowerCase().trim();
  const targetArtist = (artist || '').toLowerCase().trim();
  const targetKey = getTrackNormalizedKey(artist, title);
  for (const [cid, meta] of Object.entries(trackMetadataIndex)) {
    if (cid === '__sources' || !meta) continue;
    const metaTitle = stripBracketTranslation(meta.title || '').toLowerCase().trim();
    const metaArtist = (meta.artist || '').toLowerCase().trim();
    const directMatch = metaTitle === targetTitle && (!artist || !meta.artist || metaArtist === targetArtist || metaArtist.includes(targetArtist) || targetArtist.includes(metaArtist));
    const keyMatch = Boolean(targetKey && getTrackNormalizedKey(meta.artist, meta.title) === targetKey);
    if (directMatch || keyMatch) {
      for (const ext of extensions) {
        const fp = path.join(CACHE_DIR, `${cid}${ext}`);
        try {
          if (fs.existsSync(fp) && fs.statSync(fp).size > 16000) return fp;
        } catch (_) {}
      }
    }
  }
  return null;
}

async function pruneDiskCache() {
  try {
    const files = await fs.promises.readdir(CACHE_DIR);
    const now = Date.now();
    for (const file of files) {
      const fullPath = path.join(CACHE_DIR, file);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (file.includes('.temp.')) {
          if (now - stat.mtimeMs > 10 * 60 * 1000) {
            await fs.promises.unlink(fullPath);
          }
          continue;
        }
        if (stat.size < 1000) {
          await fs.promises.unlink(fullPath);
          continue;
        }
      } catch (e) {}
    }
  } catch (e) {
    console.warn('Prune cache error:', e);
  }
}

pruneDiskCache();

function parseDurationSeconds(str) {
  if (!str) return 0;
  const parts = str.split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function isSpamOrUnofficial(title, duration, channelName = '') {
  if (duration && (duration < 90 || duration > 420)) return true;

  const t = (title || '').toLowerCase();
  const c = (channelName || '').toLowerCase();
  const combined = `${t} ${c}`;

  const nonMusicWordPatterns = [
    /\blecture\b/i,
    /\btalk\b/i,
    /\bconversation\b/i,
    /\bin conversation\b/i,
    /\bacademy\b/i,
    /\bmasterclass\b/i,
    /\bdocumentary\b/i,
    /\bbehind the scenes\b/i,
    /\bmaking of\b/i,
    /\bexplained\b/i,
    /\bhistory of\b/i,
    /\bhow to\b/i,
    /\bnews\b/i,
    /\blive stream\b/i,
    /\blivestream\b/i,
    /\bfull concert\b/i,
    /\bfull set\b/i,
    /\blive at\b/i,
    /\bofficial video essay\b/i
  ];
  if (nonMusicWordPatterns.some(pat => pat.test(combined))) return true;

  const nonMusicPatterns = [
    /\bepisode\s*\d+/i,
    /\bseason\s*\d+/i,
    /\bs\d+e\d+\b/i,
    /\bep\s*\.?\s*\d+\b/i,
    /\bseries\b/i,
    /\btrailer\b/i,
    /\bteaser\b/i,
    /\bfull movie\b/i,
    /\bshort film\b/i,
    /\bpodcast\b/i,
    /\bgameplay\b/i,
    /\bwalkthrough\b/i,
    /\bplaythrough\b/i,
    /\breview\b/i,
    /\breaction\b/i,
    /\binterview\b/i,
    /\baudiobook\b/i,
    /\bvlog\b/i,
    /\bunboxing\b/i,
    /\btutorial\b/i,
    /\bparody\b/i
  ];
  if (nonMusicPatterns.some(pat => pat.test(combined))) return true;

  const badKeywords = [
    '1 hour', '2 hours', '10 hours', 'hour loop', 'hours loop',
    'full album', 'discography', 'ost compilation', 'soundtrack compilation',
    'playlist mix', 'dj set', 'type beat', 'slowed + reverb', 'slowed down',
    'sped up', 'bass boosted', 'nightcore', 'reaction to', 'reacting to'
  ];
  if (badKeywords.some(bad => combined.includes(bad))) return true;

  return false;
}

function safeJsonParse(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch (error) {
    return fallback;
  }
}

const MUSICAL_BRACKET_TAG_RE = /^(?:(?:feat\.?|ft\.?|featuring|prod\.?|produced\s+by|with|w\/|vs\.?)\b.*|(?:[\w\s.&'-]+\s+)?(?:remix|mix|edit|version|ver\.?|vip|dub|bootleg|mashup|rework|flip|refix)|live(?:\s+at\b.*|\s+from\b.*|\s+\d{4})?|acoustic|unplugged|demo|piano|guitar|orchestral|instrumental|karaoke|a\s*cappella|acapella|slowed(?:\s*\+?\s*reverb)?|reverb|sped\s+up|speed\s+up|nightcore|daycore|bass\s+boosted|8d|remaster(?:ed)?(?:\s+\d{4})?|deluxe|bonus(?:\s+track)?|extended|radio|club|original|short|full|explicit|clean|censored|uncensored|mono|stereo|ost\b.*|soundtrack|theme|(?:part|pt\.?|vol\.?|ch\.?|chapter|act|ep\.?)\s*[\d\w]+|v\d+(?:\.\d+)?|\d{4})$/i;

function stripBracketTranslation(title) {
  if (!title || typeof title !== 'string') return title || '';
  const baseWithoutBrackets = title.replace(/\s*\([^()]*\)/g, '').replace(/\s*\[[^\[\]]*\]/g, '').trim();
  if (!baseWithoutBrackets) return title.trim();
  const hasCyrillicBase = /[а-яёіїєґ]/i.test(baseWithoutBrackets);
  const hasNonLatinBase = hasCyrillicBase || /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(baseWithoutBrackets);
  if (!hasNonLatinBase) return title.trim();

  const cyrSelfTags = {
    'интро': 'intro',
    'аутро': 'outro',
    'интерлюдия': 'interlude',
    'скит': 'skit',
    'фристайл': 'freestyle',
    'сниппет': 'snippet'
  };
  const normBaseLower = baseWithoutBrackets.toLowerCase().replace(/ё/g, 'е').trim();

  const filterBracket = (match, inner) => {
    const cleanInner = String(inner || '').trim();
    if (!cleanInner) return match;
    const hasLatin = /[a-zA-Z]/.test(cleanInner);
    const hasCyr = /[а-яёіїєґ]/i.test(cleanInner);
    if (!hasLatin || hasCyr) return match;
    const lowerInner = cleanInner.toLowerCase();
    if (cyrSelfTags[normBaseLower] === lowerInner) return '';
    if (/^(?:intro|outro|interlude|skit|freestyle|snippet)$/i.test(cleanInner)) return match;
    if (MUSICAL_BRACKET_TAG_RE.test(cleanInner)) return match;
    if (/\b(?:feat\.?|ft\.?|featuring|prod\.?|remix|slowed|reverb|sped\s+up|nightcore|live|version|edit|ost)\b/i.test(cleanInner)) return match;
    return '';
  };

  return title
    .replace(/\s*\(([^()]+)\)/g, filterBracket)
    .replace(/\s*\[([^\[\]]+)\]/g, filterBracket)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function getTitleOnlyKey(title) {
  let t = stripBracketTranslation(String(title || '')).replace(/ё/gi, 'е').toLowerCase();
  t = t.replace(/\s*\([^)]*official[^)]*\)/gi, '')
       .replace(/\s*\[[^\]]*\]/gi, '')
       .replace(/\s*\([^)]*(video|audio|remaster(ed)?|lyrics?|visualizer)[^)]*\)/gi, '');
  t = t.replace(/\s*(feat\.?|ft\.?)\s+[^(\[-]+/gi, '')
       .replace(/\s*\((feat\.?|ft\.?)[^)]*\)/gi, '');
  t = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

function getTrackNormalizedKey(artist, title) {
  let a = String(artist || '').replace(/ё/gi, 'е');
  a = a.replace(/-\s*topic\b/gi, '')
       .replace(/\b(vevo|official|records|topic)\b/gi, '');
  const parts = a.split(/[,;&\/]|\s+(?:feat\.?|ft\.?|with|x|×)\s+/i);
  a = (parts.find(p => p.trim().length > 0) || '').trim().toLowerCase();
  a = a.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const t = getTitleOnlyKey(String(title || '').replace(/ё/gi, 'е'));
  return `${a}::${t}`;
}

const YTM_CLIENT_VERSION = '1.20250101.01.00';

function getCoreTitleRoot(title) {
  let t = String(title || '').toLowerCase().replace(/ё/gi, 'е');
  t = t.replace(/\s*(feat\.?|ft\.?)\s+[^(\[-]+/gi, ' ');
  t = t.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  t = t.replace(/\b(slowed|reverb|sped\s+up|speed\s+up|nightcore|remix|edit|version|prod|feat|ft|official|audio|video|lyrics)\b/gi, ' ');
  t = t.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

function getNormalizedPrimaryArtist(artist) {
  let a = String(artist || '').replace(/ё/gi, 'е');
  a = a.replace(/-\s*topic\b/gi, '')
       .replace(/\b(vevo|official|records|topic)\b/gi, '');
  const parts = a.split(/[,;&\/]|\s+(?:feat\.?|ft\.?|with|x|×)\s+/i);
  a = (parts.find(p => p.trim().length > 0) || '').trim().toLowerCase();
  return a.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function isDuplicateOrVariantTrack(a, b) {
  if (!a || !b) return false;
  const artA = getNormalizedPrimaryArtist(a.artist);
  const artB = getNormalizedPrimaryArtist(b.artist);
  if (!artA || !artB || artA !== artB) return false;

  const rA = getCoreTitleRoot(a.title);
  const rB = getCoreTitleRoot(b.title);
  if (!rA || !rB) return false;
  if (rA === rB) return true;

  const minLen = Math.min(rA.length, rB.length);
  if (minLen >= 6 && (rA.includes(rB) || rB.includes(rA))) return true;

  const tokensA = rA.split(' ').filter(Boolean);
  const tokensB = rB.split(' ').filter(Boolean);
  if (!tokensA.length || !tokensB.length) return false;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let common = 0;
  for (const tok of setA) {
    if (setB.has(tok)) common++;
  }
  const maxTokens = Math.max(setA.size, setB.size);
  if (maxTokens > 0 && (common / maxTokens) >= 0.65) return true;
  const dice = (2 * common) / (setA.size + setB.size);
  if (dice >= 0.65) return true;

  return false;
}

function normalizeTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const title = String(track.title || '').trim();
  const artist = String(track.artist || '').trim();
  const id = String(track.id || track.url || `${artist.toLowerCase()}:${title.toLowerCase()}`).trim();
  if (!id && !title) return null;
  return {
    id,
    title: title || 'untitled',
    artist: artist || 'unknown artist',
    duration: Number(track.duration) || 0,
    thumbnail: track.thumbnail || '',
    url: track.url || '',
    platform: track.platform || 'soundcloud',
    searchQuery: track.searchQuery || ''
  };
}

function normalizeArtistName(name) {
  return String(name || '')
    .replace(/\b(official|vevo|records|topic)\b/gi, '')
    .replace(/[^\w\s&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function trackFingerprint(track) {
  const clean = normalizeTrack(track);
  if (!clean) return '';
  return getTrackNormalizedKey(clean.artist, clean.title);
}

function scoreSearchTrackRelevance(track, query, originalIndex = 0) {
  const qNorm = foldHomoglyphs(String(query || '')).toLowerCase().trim();
  if (!qNorm) return -originalIndex;

  const rawTitle = foldHomoglyphs(String(track?.title || ''));
  const rawArtist = foldHomoglyphs(String(track?.artist || ''));
  const titleNorm = rawTitle.toLowerCase();
  const artistNorm = rawArtist.toLowerCase();
  const combinedNorm = `${artistNorm} ${titleNorm}`;

  const qTokens = qNorm
    .split(/[^\p{L}\p{N}]+/gu)
    .filter((tok) => tok.length >= 2 && !/^(official|music|video|audio|lyrics?|hd|hq|4k)$/i.test(tok));

  let score = 0;
  if (qTokens.length > 0) {
    let matched = 0;
    let artistMatched = 0;
    for (const tok of qTokens) {
      if (combinedNorm.includes(tok)) matched++;
      if (tok.length >= 3 && artistNorm.includes(tok)) artistMatched++;
    }
    const coverage = matched / qTokens.length;
    score += Math.round(coverage * 120);
    if (coverage === 1) score += 24;
    else if (coverage < 0.55) score -= 55;
    if (artistMatched > 0) score += 20;
  }

  const qSlowed = /\bslowed\b/i.test(qNorm);
  const cSlowed = /\bslowed\b/i.test(combinedNorm);
  if (qSlowed) score += cSlowed ? 48 : -65;
  else if (cSlowed) score -= 48;

  const qReverb = /\breverb(?:ed)?\b/i.test(qNorm);
  const cReverb = /\breverb(?:ed)?\b/i.test(combinedNorm);
  if (qReverb) score += cReverb ? 22 : -18;
  else if (cReverb && !qSlowed) score -= 35;

  const qSped = /\b(?:sped\s*up|speed\s*up|nightcore|daycore)\b/i.test(qNorm);
  const cSped = /\b(?:sped\s*up|speed\s*up|nightcore|daycore)\b/i.test(combinedNorm);
  if (qSped) score += cSped ? 48 : -65;
  else if (cSped) score -= 48;

  const qRemix = /\bremix\b/i.test(qNorm);
  const cRemix = /\bremix\b/i.test(combinedNorm);
  if (qRemix) score += cRemix ? 36 : -40;
  else if (cRemix) score -= 42;

  const unreqNoiseRe = /\b(?:8d|karaoke|instrumental|acapella|cover|tribute|mashup)\b/i;
  if (!unreqNoiseRe.test(qNorm) && unreqNoiseRe.test(combinedNorm)) {
    score -= 52;
  }

  const liveQueryRe = /\b(?:live|concert|session|tour|boiler\s*room|tiny\s*desk)\b/i;
  const liveTitleRe = /(?:\|\s*live\b|\blive\s+(?:from|at|in|on|session|performance|version|concert|tour)\b|\(\s*live(?:\s+[^)]*)?\)|\[\s*live(?:\s+[^\]]*)?\])/i;
  if (!liveQueryRe.test(qNorm) && liveTitleRe.test(rawTitle)) {
    score -= 54;
  }

  score -= Math.min(32, originalIndex * 2);
  return score;
}

function cleanSearchResults(tracks, query) {
  const seenIds = new Set();
  const seenTracks = new Set();
  const deduped = (Array.isArray(tracks) ? tracks : [])
    .filter((track) => {
      const clean = normalizeTrack(track);
      if (!clean) return false;
      if (/\b\d+\s*(?:hours?|hrs?)\b/i.test(clean.title) ||
          /\b(?:playlist|compilation)\s+of\b/i.test(clean.title)) return false;
      const idKey = clean.id ? `${clean.platform}:${clean.id}` : '';
      const fingerprint = trackFingerprint(track);
      if (idKey && seenIds.has(idKey)) return false;
      if (fingerprint && seenTracks.has(fingerprint)) return false;
      if (idKey) seenIds.add(idKey);
      if (fingerprint) seenTracks.add(fingerprint);
      return true;
    });

  const qTrim = String(query || '').trim();
  if (!qTrim || deduped.length < 2) return deduped;

  return deduped
    .map((item, idx) => ({ item, idx, score: scoreSearchTrackRelevance(item, qTrim, idx) }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map((entry) => entry.item);
}

const recentlyRecommendedTrackIds = new Set();
const recentlyRecommendedKeys = new Set();

function normalizeSoundCloudUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const dec = decodeURIComponent(rawUrl);
    const m = dec.match(/soundcloud:tracks:(\d+)/i);
    if (m && m[1]) return 'https://api.soundcloud.com/tracks/' + m[1];
  } catch (_) {}
  return rawUrl;
}

function extractYtIdFromAny(urlOrId) {
  const s = String(urlOrId || '').trim();
  if (!s || /^(cand_|dz_|it_|sp_|ym_|alb_|local_|track_|dz-|it-)/i.test(s)) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/embed\/|\/v\/)([a-zA-Z0-9_-]{11})/);
  return (m && !/^(cand_|dz_|it_|sp_|ym_)/i.test(m[1])) ? m[1] : '';
}

function isStreamCacheExpired(cached) {
  if (!cached || !cached.timestamp) return true;
  const rawUrl = cached.data && (cached.data.rawStreamUrl || cached.data.streamUrl);
  if (typeof rawUrl === 'string') {
    const m = rawUrl.match(/(?:[?&]|%3F|%26)expire(?:=|%3D)(\d+)/i);
    if (m && m[1]) {
      const expSec = parseInt(m[1], 10);
      if (Number.isFinite(expSec) && expSec > 0) {
        return Date.now() >= expSec * 1000;
      }
    }
  }
  return (Date.now() - cached.timestamp >= 7200000);
}

function evictStreamCache(rawUrl) {
  for (const [k, v] of streamUrlCache.entries()) {
    if (isStreamCacheExpired(v)) {
      streamUrlCache.delete(k);
      continue;
    }
    if (rawUrl && v && v.data && (v.data.rawStreamUrl === rawUrl || v.data.streamUrl === rawUrl || (typeof v.data.streamUrl === 'string' && v.data.streamUrl.includes(encodeURIComponent(rawUrl))))) {
      streamUrlCache.delete(k);
    }
  }
}

function verifyStreamPlayable(streamUrl, userAgent, redirectsLeft = 3) {
  return new Promise((resolve) => {
    if (!streamUrl || typeof streamUrl !== 'string') return resolve(false);
    if (streamUrl.includes('.m3u8')) return resolve(true);
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const parsed = new URL(streamUrl);
      const cParam = (parsed.searchParams.get('c') || '').toUpperCase();
      let ua = userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';
      if (!userAgent) {
        if (cParam === 'IOS') ua = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';
        else if (cParam === 'ANDROID_VR') ua = 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
      }
      const req = https.request(streamUrl, {
        method: 'GET',
        agent: keepAliveHttpsAgent,
        family: 4,
        timeout: 5000,
        headers: {
          'Host': parsed.host,
          'Range': 'bytes=0-0',
          'User-Agent': ua,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-us,en;q=0.5'
        }
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, streamUrl).toString();
          return verifyStreamPlayable(nextUrl, ua, redirectsLeft - 1).then(done);
        }
        if (res.statusCode === 200 || res.statusCode === 206) {
          res.destroy();
          return done(true);
        }
        res.destroy();
        return done(false);
      });
      req.on('timeout', () => { req.destroy(); done(false); });
      req.on('error', () => done(false));
      req.end();
    } catch (_) {
      done(false);
    }
  });
}
const verifyGoogleVideoStream = verifyStreamPlayable;

let cachedYtVisitorData = '';
let cachedYtVisitorTs = 0;
async function getYtVisitorData() {
  if (cachedYtVisitorData && (Date.now() - cachedYtVisitorTs < 30 * 60 * 1000)) return cachedYtVisitorData;
  try {
    const r = await fetch('https://www.youtube.com/sw.js_data', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(2500)
    });
    if (r.ok) {
      const txt = await r.text();
      const m = txt.match(/["']([Cgt][a-zA-Z0-9_%-]{10,60})["']/);
      if (m && m[1]) {
        cachedYtVisitorData = m[1];
        cachedYtVisitorTs = Date.now();
        return cachedYtVisitorData;
      }
    }
  } catch (_) {}
  return cachedYtVisitorData;
}

const ytVideoDetailsCache = new Map();

function rememberYtVideoDetails(vid, title, author, durationSec = 0) {
  if (!vid || !title) return;
  if (ytVideoDetailsCache.size > 400) ytVideoDetailsCache.clear();
  ytVideoDetailsCache.set(String(vid), {
    title: String(title),
    author: String(author || '').replace(/\s*-\s*Topic$/i, '').trim(),
    duration: Number(durationSec) || 0
  });
}

function fetchYoutubeOembedMeta(videoId) {
  const vid = extractYtIdFromAny(videoId);
  if (!vid) return Promise.resolve(null);
  if (ytVideoDetailsCache.has(vid)) return Promise.resolve(ytVideoDetailsCache.get(vid));
  return new Promise((resolve) => {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`;
    const req = https.get(oembedUrl, {
      timeout: 2200,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(decodeUtf8Chunks(chunks));
          if (parsed && parsed.title) {
            rememberYtVideoDetails(vid, parsed.title, parsed.author_name || '', 0);
            return resolve(ytVideoDetailsCache.get(vid));
          }
        } catch (_) {}
        resolve(null);
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

async function verifyYoutubeIdMatchesTarget(videoId, reqTitle, reqArtist, reqDuration = 0) {
  const vid = extractYtIdFromAny(videoId);
  if (!vid || !reqTitle) return { ok: true, meta: null };
  const meta = ytVideoDetailsCache.get(vid) || await fetchYoutubeOembedMeta(vid);
  if (!meta || !meta.title) return { ok: true, meta: null };
  const strict = streamMatcher.verifyCandidateMatchesTarget({
    candTitle: meta.title,
    candArtist: meta.author || '',
    candDuration: meta.duration || 0,
    reqTitle,
    reqArtist: reqArtist || '',
    reqDuration: Number(reqDuration) || 0,
    isBadTitleFn: isBadFallbackCandidateTitle
  });
  if (!strict.ok) {
    return { ok: false, meta, reason: strict.reason };
  }
  const candScore = scoreImportedCandidate(reqTitle, reqArtist || '', Number(reqDuration) || 0, {
    title: meta.title,
    artist: meta.author || '',
    duration: meta.duration || 0
  });
  if (candScore < -30) {
    return { ok: false, meta, reason: 'low_score' };
  }
  return { ok: true, meta };
}

function describeStreamQualityMeta(streamUrlOrPath, requestedQuality = 'high', durationSec = 0, isLocalFile = false, fileSize = 0) {
  const tier = String(requestedQuality || 'high').toLowerCase();
  const raw = String(streamUrlOrPath || '');
  const dur = Math.max(0, Number(durationSec) || 0);

  if (isLocalFile) {
    const ext = path.extname(raw).toLowerCase();
    const estKbps = (fileSize > 0 && dur > 10) ? Math.round((fileSize * 8) / (dur * 1000)) : 0;
    if (ext === '.flac') {
      return {
        tier,
        codec: 'FLAC Lossless',
        container: 'flac',
        sampleRateHz: 48000,
        bitDepth: 24,
        bitrateKbps: estKbps || 1100,
        isLossless: true,
        isHiRes: true,
        label: `FLAC Lossless · ${estKbps ? estKbps + ' kbps · ' : ''}48 kHz`
      };
    }
    if (ext === '.wav' || ext === '.alac') {
      return {
        tier,
        codec: ext === '.wav' ? 'WAV PCM Lossless' : 'ALAC Lossless',
        container: ext.slice(1),
        sampleRateHz: 48000,
        bitDepth: 24,
        bitrateKbps: estKbps || 1411,
        isLossless: true,
        isHiRes: true,
        label: `${ext === '.wav' ? 'WAV PCM' : 'ALAC'} Lossless · 48 kHz`
      };
    }
    if (ext === '.webm' || ext === '.opus') {
      return {
        tier,
        codec: 'Opus 48 kHz VBR',
        container: 'webm',
        sampleRateHz: 48000,
        bitDepth: 24,
        bitrateKbps: estKbps || 160,
        isLossless: false,
        isHiRes: true,
        isOnlineMax: true,
        label: `${tier === 'lossless' || tier === 'max' ? 'Studio Direct' : 'Hi-Fi'} · 48 kHz Opus${estKbps ? ' (~' + estKbps + ' kbps)' : ''}`
      };
    }
    return {
      tier,
      codec: ext === '.mp3' ? 'MP3' : 'AAC-LC',
      container: ext.replace('.', '') || 'm4a',
      sampleRateHz: 44100,
      bitDepth: 16,
      bitrateKbps: estKbps || 128,
      isLossless: false,
      isHiRes: false,
      label: `Cache Lokal · ${estKbps || 128} kbps ${ext === '.mp3' ? 'MP3' : 'AAC'}`
    };
  }

  let itag = '';
  let mime = '';
  let clen = 0;
  let urlDur = dur;
  try {
    const u = new URL(raw);
    itag = u.searchParams.get('itag') || '';
    mime = decodeURIComponent(u.searchParams.get('mime') || '');
    clen = Number(u.searchParams.get('clen') || 0);
    const dParam = parseFloat(u.searchParams.get('dur') || '0');
    if (dParam > 5) urlDur = dParam;
  } catch (_) {}

  const calcKbps = (clen > 0 && urlDur > 5) ? Math.round((clen * 8) / (urlDur * 1000)) : 0;
  const isOpus = itag === '251' || itag === '774' || itag === '250' || itag === '249' || /webm|opus/i.test(mime) || /\.opus(\?|$)/i.test(raw);
  const isFlac = /flac/i.test(mime) || /\.flac(\?|$)/i.test(raw);

  if (/sndcdn\.com|soundcloud\.com|soundcloud\.cloud/i.test(raw)) {
    const isScOpus = /opus/i.test(raw) || /opus/i.test(mime);
    if (isScOpus) {
      return {
        tier,
        codec: 'SoundCloud Opus',
        container: 'opus',
        sampleRateHz: 48000,
        bitDepth: 24,
        bitrateKbps: 96,
        isLossless: false,
        isHiRes: false,
        label: 'SoundCloud · 48 kHz Opus (~96 kbps)'
      };
    }
    return {
      tier,
      codec: 'MP3',
      container: 'mp3',
      sampleRateHz: 44100,
      bitDepth: 16,
      bitrateKbps: 128,
      isLossless: false,
      isHiRes: false,
      label: 'SoundCloud · 128 kbps MP3'
    };
  }

  if (isFlac) {
    return {
      tier,
      codec: 'FLAC Lossless',
      container: 'flac',
      sampleRateHz: 48000,
      bitDepth: 24,
      bitrateKbps: calcKbps || 1050,
      isLossless: true,
      isHiRes: true,
      label: 'FLAC Lossless · 24-bit / 48 kHz'
    };
  }

  if (isOpus) {
    const kbps = calcKbps || (itag === '774' ? 256 : (itag === '251' ? 160 : (itag === '250' ? 70 : 52)));
    const hiRes = kbps >= 115 || itag === '251' || itag === '774';
    return {
      tier,
      codec: hiRes ? 'Opus 48 kHz VBR' : 'Opus Low VBR',
      container: 'webm',
      sampleRateHz: 48000,
      bitDepth: 24,
      bitrateKbps: kbps,
      isLossless: false,
      isHiRes: hiRes,
      isOnlineMax: hiRes,
      label: `${(tier === 'lossless' || tier === 'max') && hiRes ? 'Studio Direct (Online Max)' : (hiRes ? 'Hi-Fi' : 'Hemat Data')} · 48 kHz Opus (~${kbps} kbps)`
    };
  }

  const aacKbps = calcKbps || (itag === '141' ? 256 : (itag === '140' ? 128 : (itag === '139' || tier === 'low' ? 48 : 128)));
  const isLowAac = itag === '139' || aacKbps <= 72;
  return {
    tier,
    codec: raw.includes('.mp3') ? 'MP3' : 'AAC-LC',
    container: raw.includes('.mp3') ? 'mp3' : 'm4a',
    sampleRateHz: aacKbps >= 192 ? 48000 : (isLowAac ? 22050 : 44100),
    bitDepth: aacKbps >= 192 ? 24 : 16,
    bitrateKbps: aacKbps,
    isLossless: false,
    isHiRes: aacKbps >= 192,
    label: `${aacKbps >= 192 ? 'Studio AAC' : (isLowAac ? 'Hemat Data' : 'Standar')} · ${aacKbps} kbps ${raw.includes('.mp3') ? 'MP3' : 'AAC'}`
  };
}

async function fetchDirectYoutubeStreamServer(videoId, quality = 'high') {
  const vid = extractYtIdFromAny(videoId);
  if (!vid) return null;
  if (isYtBotBlocked()) return null;
  const visitorData = await getYtVisitorData();
  const clients = [
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      androidSdkVersion: 32,
      osName: 'Android',
      osVersion: '12L',
      userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip'
    },
    {
      clientName: 'ANDROID_MUSIC',
      clientVersion: '7.27.52',
      androidSdkVersion: 34,
      userAgent: 'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; en_US; Quest 3) gzip',
      host: 'music.youtube.com'
    }
  ];

  const authHeaders = getYtAuthHeaders('https://www.youtube.com');
  if (authHeaders) {
    clients.unshift({
      clientName: 'TVHTML5',
      clientVersion: '7.20250312.16.00',
      userAgent: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
      extraHeaders: authHeaders
    });
  }

  const extractAudioFromPlayerResponse = (data) => {
    if (data && data.videoDetails && data.videoDetails.videoId && data.videoDetails.title) {
      rememberYtVideoDetails(
        data.videoDetails.videoId,
        data.videoDetails.title,
        data.videoDetails.author || '',
        Number(data.videoDetails.lengthSeconds) || 0
      );
    }
    if (data.playabilityStatus && data.playabilityStatus.status !== 'OK') {
      // Do NOT mark yt-dlp globally bot-blocked from stale unauthenticated InnerTube clients
      // (IOS/ANDROID_MUSIC often return LOGIN_REQUIRED even when local yt-dlp resolves cleanly).
      throw new Error('playability: ' + (data.playabilityStatus.status || 'UNPLAYABLE'));
    }
    const adaptive = (data.streamingData && data.streamingData.adaptiveFormats) || [];
    const muxed = (data.streamingData && data.streamingData.formats) || [];
    const allFormats = [...adaptive, ...muxed];
    const audioFormats = allFormats.filter(f => f && f.url && !f.signatureCipher && !f.cipher && typeof f.mimeType === 'string' && f.mimeType.startsWith('audio/'));
    if (audioFormats.length > 0) {
      let pool = audioFormats.slice();
      if (quality === 'low') {
        pool.sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
      } else if (quality === 'lossless' || quality === 'max' || quality === 'high') {
        const scoreHiFi = (f) => {
          const sr = Number(f.audioSampleRate) || 0;
          const mime = String(f.mimeType || '').toLowerCase();
          const aq = String(f.audioQuality || '').toUpperCase();
          const br = Number(f.bitrate || f.averageBitrate) || 0;
          let s = br;
          if (sr >= 48000) s += 55000;
          if (mime.includes('flac') || mime.includes('alac')) s += 250000;
          else if (mime.includes('opus') || mime.includes('webm')) s += 38000;
          if (aq.includes('HIGH')) s += 45000;
          else if (aq.includes('MEDIUM')) s += 15000;
          if (f.itag === 774) s += 90000;
          else if (f.itag === 141) s += 80000;
          else if (f.itag === 251) s += 42000;
          return s;
        };
        pool.sort((a, b) => scoreHiFi(b) - scoreHiFi(a));
        const top = pool[0];
        // Prevent iOS 128k 44.1kHz AAC from racing ahead of 48kHz Opus when user requested High (Hi-Fi) or Lossless / Studio Direct
        if ((quality === 'lossless' || quality === 'max' || quality === 'high') && top && top.itag === 140 && Number(top.audioSampleRate || 0) < 48000) {
          throw new Error('skip_128k_m4a_for_hires');
        }
      } else {
        const m4a = audioFormats.filter(f => f.mimeType.includes('mp4') || f.mimeType.includes('m4a'));
        const webm = audioFormats.filter(f => f.mimeType.includes('webm') || f.mimeType.includes('opus'));
        pool = m4a.length > 0 ? m4a : webm.length > 0 ? webm : audioFormats;
        pool.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      }
      return pool[0].url;
    }
    const itag18 = muxed.find(f => f && f.itag === 18 && f.url && !f.signatureCipher && !f.cipher);
    if (itag18) return itag18.url;
    throw new Error('no audio formats');
  };

  const queryClient = async (c) => {
    const clientPayload = {
      clientName: c.clientName,
      clientVersion: c.clientVersion,
      hl: 'en',
      gl: 'US'
    };
    if (visitorData && !c.extraHeaders) clientPayload.visitorData = visitorData;
    if (c.androidSdkVersion) clientPayload.androidSdkVersion = c.androidSdkVersion;
    if (c.deviceMake) clientPayload.deviceMake = c.deviceMake;
    if (c.deviceModel) clientPayload.deviceModel = c.deviceModel;
    if (c.osName) clientPayload.osName = c.osName;
    if (c.osVersion) clientPayload.osVersion = c.osVersion;

    const ctx = { client: clientPayload };
    if (c.embedded) ctx.thirdParty = { embedUrl: 'https://www.youtube.com/' };

    const bodyPayload = JSON.stringify({
      videoId: vid,
      context: ctx,
      contentCheckOk: true,
      racyCheckOk: true
    });

    const reqHeaders = Object.assign({
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'User-Agent': c.userAgent,
      'X-Goog-Api-Format-Version': '2'
    }, c.extraHeaders || (visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}));

    if (serverActiveProxy) {
      const targetUrl = 'https://' + (c.host || 'www.youtube.com') + '/youtubei/v1/player?prettyPrint=false';
      const fetchOpts = {
        method: 'POST',
        headers: reqHeaders,
        body: bodyPayload
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        fetchOpts.signal = AbortSignal.timeout(2200);
      }
      const res = await riffFetch(targetUrl, fetchOpts);
      if (!res.ok) throw new Error('status ' + res.status);
      const data = await res.json();
      const chosenUrl = extractAudioFromPlayerResponse(data);
      const ok = await verifyStreamPlayable(chosenUrl, c.userAgent);
      if (!ok) throw new Error(c.clientName + ' 403');
      return chosenUrl;
    }

    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: c.host || 'www.youtube.com',
        path: '/youtubei/v1/player?prettyPrint=false',
        method: 'POST',
        agent: keepAliveHttpsAgent,
        family: 4,
        timeout: 4000,
        headers: reqHeaders
      }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { raw += chunk; });
        res.on('end', async () => {
          if (res.statusCode !== 200) return reject(new Error('status ' + res.statusCode));
          try {
            const data = JSON.parse(raw);
            const chosenUrl = extractAudioFromPlayerResponse(data);
            const ok = await verifyStreamPlayable(chosenUrl, c.userAgent);
            if (!ok) return reject(new Error(c.clientName + ' 403'));
            resolve(chosenUrl);
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
      req.write(bodyPayload);
      req.end();
    });
  };

  try {
    return await Promise.any(clients.map(queryClient));
  } catch (_) {
    return null;
  }
}

async function resolveScTranscodingServer(trackObj, cid, quality = 'high') {
  if (!trackObj || !trackObj.media || !Array.isArray(trackObj.media.transcodings)) return null;
  const list = trackObj.media.transcodings.filter(t => !t.snipped);
  const scoreSc = (t) => {
    const mime = String(t.format?.mime_type || '').toLowerCase();
    const proto = String(t.format?.protocol || '').toLowerCase();
    if (/encrypted/i.test(mime)) return -999;
    let s = 0;
    if (t.quality === 'hq') s += 60;
    if (quality === 'lossless' || quality === 'max' || quality === 'high') {
      if (mime.includes('opus') || mime.includes('ogg')) s += 40;
      else if (mime.includes('mp4') || mime.includes('aac')) s += 32;
      if (proto === 'progressive') s += 20;
    } else {
      if (proto === 'progressive') s += 45;
    }
    return s;
  };
  const sorted = list.slice().sort((a, b) => scoreSc(b) - scoreSc(a));
  const chosen = sorted[0] || list[0];
  if (!chosen || !chosen.url || chosen.snipped === true) return null;
  const sep = chosen.url.includes('?') ? '&' : '?';
  const auth = trackObj.track_authorization ? `&track_authorization=${encodeURIComponent(trackObj.track_authorization)}` : '';
  const res = await fetch(`${chosen.url}${sep}client_id=${cid}${auth}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const j = await res.json();
  const u = (j && j.url) ? j.url : null;
  if (!u || u.includes('/preview/') || u.includes('cf-preview-media')) return null;
  return u;
}

let serverScClientId = 'tHVbSbDP4TaoMbPppngv6Tdry83vNbMQ';
let serverScClientIdTs = 0;
scClientCache.set('clientId', serverScClientId);
boundMap(scClientCache, 35);

async function refreshSoundCloudClientId(force = false) {
  if (!force && serverScClientId && (Date.now() - serverScClientIdTs < 30 * 60 * 1000)) {
    return serverScClientId;
  }
  try {
    const html = await fetch('https://soundcloud.com', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' }
    }).then(r => r.text());
    const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]);
    for (let i = scripts.length - 1; i >= Math.max(0, scripts.length - 5); i--) {
      try {
        const js = await fetch(scripts[i]).then(r => r.text());
        const m = js.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{32})["']/);
        if (m && m[1]) {
          serverScClientId = m[1];
          serverScClientIdTs = Date.now();
          scClientCache.set('clientId', serverScClientId);
          boundMap(scClientCache, 35);
          return serverScClientId;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return serverScClientId;
}

const refreshServerScClientId = () => refreshSoundCloudClientId(true);

const scStreamMetaByUrl = new Map();
function rememberScStreamMeta(streamUrl, tObj) {
  if (!streamUrl || !tObj) return;
  const rawThumb = tObj.artwork_url || (tObj.user && tObj.user.avatar_url) || '';
  const thumbnail = rawThumb ? rawThumb.replace('-large', '-t500x500') : '';
  scStreamMetaByUrl.set(streamUrl, {
    id: String(tObj.id || ''),
    title: tObj.title || '',
    artist: (tObj.user && (tObj.user.username || tObj.user.name)) || (tObj.publisher_metadata && tObj.publisher_metadata.artist) || '',
    thumbnail: thumbnail || rawThumb,
    url: normalizeSoundCloudUrl(tObj.permalink_url || (tObj.id ? `https://api.soundcloud.com/tracks/${tObj.id}` : '')),
    platform: 'soundcloud'
  });
  boundMap(scStreamMetaByUrl, 100);
}

const HOMOGLYPH_LOOKALIKE_MAP = {
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I', '\u039A': 'K', '\u039C': 'M', '\u039D': 'N', '\u039F': 'O', '\u03A1': 'P', '\u03A4': 'T', '\u03A5': 'Y', '\u03A7': 'X',
  '\u03B1': 'a', '\u03B2': 'b', '\u03B5': 'e', '\u03B7': 'h', '\u03B9': 'i', '\u03BA': 'k', '\u03BC': 'm', '\u03BD': 'n', '\u03BF': 'o', '\u03C1': 'p', '\u03C4': 't', '\u03C5': 'y', '\u03C7': 'x',
  '\u0410': 'A', '\u0412': 'B', '\u0415': 'E', '\u041A': 'K', '\u041C': 'M', '\u041D': 'H', '\u041E': 'O', '\u0420': 'P', '\u0421': 'C', '\u0422': 'T', '\u0423': 'Y', '\u0425': 'X',
  '\u0430': 'a', '\u0435': 'e', '\u043A': 'k', '\u043C': 'm', '\u043E': 'o', '\u0440': 'p', '\u0441': 'c', '\u0442': 't', '\u0443': 'y', '\u0445': 'x'
};

function foldHomoglyphs(str) {
  const s = String(str || '').normalize('NFKC');
  if (!/[A-Za-z]/.test(s)) return s;
  return s.replace(/[\u0391-\u03C7\u0410-\u0445]/g, (ch) => HOMOGLYPH_LOOKALIKE_MAP[ch] || ch);
}

function isBadFallbackCandidateTitle(candTitle, targetTitle = '', targetArtist = '') {
  const c = foldHomoglyphs(String(candTitle || '')).toLowerCase();
  const t = foldHomoglyphs(`${String(targetTitle || '')} ${String(targetArtist || '')}`).toLowerCase();
  if (!c) return true;
  const hardGarbage = [
    /\bpart\s*looped\b/i,
    /\bloop(?:ed)?\b/i,
    /\btik\s*tok(?:\s+version|\s+edit|\s+sped|\s+audio)?\b/i,
    /\btradu[cç][aã]o\b/i,
    /\b\d+\s*(?:hours?|hrs?)\b/i,
    /\b(?:compilation|megamix|full\s*album)\b/i,
    /\b(?:snippet|teaser|leaked\s+snippet)\b/i,
    /\b(?:as\s+performed\s+by|performed\s+by|made\s+famous\s+by|originally\s+performed\s+by|in\s+the\s+style\s+of|tribute\s+to|karaoke\s+version|backing\s+track|backing\s+version|minus\s+one)\b/i,
    /\b(?:type\s*beat|free\s*beat|beats\s*by|prod\.?\s*by|ai\s*cover|suno|udio|korg|pa800|pa700|pa600|yamaha\s*psr|organ\s*tunggal)\b/i,
    /\b(?:guitar|piano|drum|bass|violin|ukulele|flute|sax(?:ophone)?)\s+cover\b/i,
    /\b(?:fingerstyle|muffed|muffled|bass\s*boosted|bassboosted|sped\s*up\s*\+\s*pitched)\b/i,
    /\((?:fast|slow)\)|\[(?:fast|slow)\]|\bfast\s+version\b/i
  ];
  for (const re of hardGarbage) {
    if (re.test(c) && !re.test(t)) return true;
  }
  // Reject candidates missing explicitly requested speed variants (e.g. standard/remix audio for a Slowed & Reverbed song)
  if (/\bslowed\b/i.test(t) && !/\bslowed\b/i.test(c)) return true;
  if (/\b(?:sped\s*up|speed\s*up|nightcore)\b/i.test(t) && !/\b(?:sped\s*up|speed\s*up|nightcore)\b/i.test(c)) return true;

  const guardedMods = [
    /\bslowed\b/i,
    /\breverb(?:ed)?\b/i,
    /\bsped\s*up\b/i,
    /\bspeed\s*up\b/i,
    /\bnightcore\b/i,
    /\b8d\b/i,
    /\bkaraoke\b/i,
    /\binstrumental\b/i,
    /\bacapella\b/i,
    /\bremix\b/i,
    /\bmashup\b/i
  ];
  for (const re of guardedMods) {
    if (re.test(c) && !re.test(t)) return true;
  }
  // Only reject "cover" when the candidate does NOT match the explicitly requested artist
  // (so clicking a specific cover artist like "Leia Memoria" on Spotify still resolves her cover!)
  if (/\bcover\b/i.test(c) && !/\bcover\b/i.test(t)) {
    const artCheck = streamMatcher.artistHasOverlap(targetArtist, '', candTitle);
    if (!artCheck.checked || !artCheck.matched) return true;
  }
  return false;
}

function isPoisonedSavedSource(savedSrc, reqPlatform, reqTitle, reqArtist) {
  if (!savedSrc || typeof savedSrc !== 'object') return false;
  if (savedSrc.userSelected === true || (savedSrc.sourceMeta && savedSrc.sourceMeta.userSelected === true)) {
    return false;
  }
  const savedPlat = String(savedSrc.platform || (savedSrc.sourceMeta && savedSrc.sourceMeta.platform) || '').toLowerCase();
  const savedTitle = String((savedSrc.sourceMeta && savedSrc.sourceMeta.title) || '');
  const savedArtist = String((savedSrc.sourceMeta && savedSrc.sourceMeta.artist) || '');
  if (savedTitle && reqTitle) {
    const check = streamMatcher.verifyCandidateMatchesTarget({
      candTitle: savedTitle,
      candArtist: savedArtist,
      reqTitle,
      reqArtist,
      isBadTitleFn: isBadFallbackCandidateTitle
    });
    if (!check.ok) return true;
  }
  if (!savedTitle && /\b(?:slowed|reverbed|reverb|sped\s*up|speed\s*up|nightcore)\b/i.test(String(reqTitle || ''))) {
    return true;
  }
  // Self-heal non-SoundCloud tracks (Spotify, YTMusic, YouTube) that were previously forced onto
  // SoundCloud fallbacks during false bot-block blackouts, once YouTube Music is healthy again.
  const normReqPlat = String(reqPlatform || '').toLowerCase();
  if (normReqPlat !== 'soundcloud' && savedPlat === 'soundcloud' && !isYtBotBlocked()) {
    return true;
  }
  return false;
}

function purgePoisonedSoundCloudCacheOnBoot() {
  try {
    let dirty = false;
    const poisonedIds = new Set();

    // 1. Clean poisoned SoundCloud fallback entries from __sources so Spotify/YTM tracks resolve to official YTM masters
    if (trackMetadataIndex && trackMetadataIndex.__sources && typeof trackMetadataIndex.__sources === 'object') {
      for (const [key, val] of Object.entries(trackMetadataIndex.__sources)) {
        if (!val || typeof val !== 'object') continue;
        if (val.userSelected === true || (val.sourceMeta && val.sourceMeta.userSelected === true)) continue;
        const plat = String(val.platform || (val.sourceMeta && val.sourceMeta.platform) || '').toLowerCase();
        const sTitle = String((val.sourceMeta && val.sourceMeta.title) || '');
        const sArtist = String((val.sourceMeta && val.sourceMeta.artist) || '');
        const isBadTitle = sTitle && isBadFallbackCandidateTitle(`${sTitle} ${sArtist}`, val.title || '', val.artist || '');
        if (plat === 'soundcloud' || isBadTitle) {
          if (val.resolvedId) poisonedIds.add(String(val.resolvedId));
          delete trackMetadataIndex.__sources[key];
          dirty = true;
        }
      }
    }

    // 2. Clean poisoned SoundCloud fallback disk cache entries & audio files (sp_*, trk_*, dz_*, it_*, or bad titles)
    if (trackMetadataIndex && typeof trackMetadataIndex === 'object') {
      for (const [id, meta] of Object.entries(trackMetadataIndex)) {
        if (id === '__sources' || !meta || typeof meta !== 'object') continue;
        if (meta.userSelected === true || (meta.sourceMeta && meta.sourceMeta.userSelected === true)) continue;
        const plat = String(meta.platform || (meta.sourceMeta && meta.sourceMeta.platform) || '').toLowerCase();
        const sTitle = String((meta.sourceMeta && meta.sourceMeta.title) || '');
        const sArtist = String((meta.sourceMeta && meta.sourceMeta.artist) || '');
        const isNonScId = /^(?:sp_|dz_|it_|trk_)/i.test(id);
        const isBadTitle = sTitle && isBadFallbackCandidateTitle(`${sTitle} ${sArtist}`, meta.title || '', meta.artist || '');
        if ((plat === 'soundcloud' && (isNonScId || isBadTitle || poisonedIds.has(id))) || isBadTitle) {
          poisonedIds.add(id);
          if (meta.sourceMeta && meta.sourceMeta.id) poisonedIds.add(String(meta.sourceMeta.id));
          delete trackMetadataIndex[id];
          dirty = true;
        }
      }
    }

    if (fs.existsSync(CACHE_DIR)) {
      const files = fs.readdirSync(CACHE_DIR);
      for (const f of files) {
        if (!/\.(opus|webm|m4a|mp3)$/i.test(f) || f.includes('.temp.')) continue;
        const base = path.basename(f, path.extname(f));
        const meta = trackMetadataIndex[base];
        const hasValidMeta = Boolean(meta && typeof meta === 'object' && Object.keys(meta).length > 0);
        if (poisonedIds.has(base) || !hasValidMeta) {
          try { fs.unlinkSync(path.join(CACHE_DIR, f)); } catch (_) {}
        }
      }
    }

    const mismatchPurge = streamMatcher.purgeMismatchedMetadataEntries(
      trackMetadataIndex,
      CACHE_DIR,
      isBadFallbackCandidateTitle
    );
    if (mismatchPurge.dirty) dirty = true;

    if (dirty) {
      try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
    }
  } catch (_) {}
}
purgePoisonedSoundCloudCacheOnBoot();

async function fetchDirectSoundCloudStreamServer(scUrlOrId, queryFallback, targetMeta = null) {
  let cid = await refreshSoundCloudClientId(false);
  const norm = normalizeSoundCloudUrl(scUrlOrId || '');
  const idMatch = String(norm).match(/(?:tracks\/|^)(\d{6,})/i);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (idMatch && idMatch[1]) {
        const r = await fetch(`https://api-v2.soundcloud.com/tracks/${idMatch[1]}?client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (r.status === 401 || r.status === 403) { cid = await refreshServerScClientId(); continue; }
        if (r.ok) {
          const tObj = await r.json();
          const u = await resolveScTranscodingServer(tObj, cid);
          if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
            rememberScStreamMeta(u, tObj);
            return u;
          }
        }
      }
      if (norm && /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^/]+\/[^/?#]+/i.test(norm)) {
        const resv = await fetch(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(norm)}&client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resv.status === 401 || resv.status === 403) { cid = await refreshServerScClientId(); continue; }
        if (resv.ok) {
          const tObj = await resv.json();
          const u = await resolveScTranscodingServer(tObj, cid);
          if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
            rememberScStreamMeta(u, tObj);
            return u;
          }
        }
      }
      if (queryFallback) {
        const queries = Array.isArray(queryFallback)
          ? queryFallback
          : buildSoundCloudFallbackQueries('', '', queryFallback);
        const targetTitle = targetMeta && targetMeta.title ? String(targetMeta.title) : '';
        const targetArtist = targetMeta && targetMeta.artist ? String(targetMeta.artist) : '';
        const targetDur = targetMeta && Number(targetMeta.duration) > 0 ? Number(targetMeta.duration) : 0;
        for (const qItem of queries.slice(0, 3)) {
          const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(qItem)}&limit=10&client_id=${cid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          if (sr.status === 401 || sr.status === 403) { cid = await refreshServerScClientId(); continue; }
          if (sr.ok) {
            const sj = await sr.json();
            const col = (sj && Array.isArray(sj.collection)) ? sj.collection : [];
            const playable = col.filter(t => t && t.policy !== 'SNIP' && t.duration > 30000 && !t.snipped);
            let ordered = playable;
            if (targetTitle) {
              ordered = playable
                .filter((t) => {
                  const scArtist = (t.user && (t.user.username || t.user.name)) || (t.publisher_metadata && t.publisher_metadata.artist) || '';
                  return !isBadFallbackCandidateTitle(`${t.title || ''} ${scArtist}`, targetTitle, targetArtist);
                })
                .map((t) => {
                  const scArtist = (t.user && (t.user.username || t.user.name)) || (t.publisher_metadata && t.publisher_metadata.artist) || '';
                  const cand = {
                    title: t.title || '',
                    artist: scArtist,
                    duration: Math.round((Number(t.duration) || 0) / 1000)
                  };
                  return { t, score: scoreImportedCandidate(targetTitle, targetArtist, targetDur, cand) };
                })
                .filter((item) => item.score >= 15)
                .sort((a, b) => b.score - a.score)
                .map((item) => item.t);
            }
            for (const pick of ordered.slice(0, 3)) {
              const u = await resolveScTranscodingServer(pick, cid);
              if (u && !u.includes('/preview/') && !u.includes('cf-preview-media')) {
                rememberScStreamMeta(u, pick);
                return u;
              }
            }
          }
        }
      }
      break;
    } catch (_) {}
  }
  return null;
}

async function fetchFallbackPreviewStreamServer(artist, title, rawQuery = '') {
  const queries = buildSoundCloudFallbackQueries(artist, title, rawQuery);
  for (const qItem of queries.slice(0, 2)) {
    try {
      const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(qItem)}&entity=song&limit=3`, {
        signal: AbortSignal.timeout(3500)
      });
      if (!r.ok) continue;
      const j = await r.json();
      const hit = (j && Array.isArray(j.results)) ? j.results.find((x) => x && x.previewUrl) : null;
      if (hit && hit.previewUrl) return hit.previewUrl;
    } catch (_) {}
  }
  return null;
}

async function searchSoundcloud(query, limit = 14) {
  const cacheKey = `sc:${limit}:${String(query || '').trim().toLowerCase()}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }

  const searchPromise = (async () => {
    const args = [
      `scsearch${limit}:${query}`,
      '--dump-single-json',
      '--flat-playlist',
      '--skip-download',
      '--no-warnings',
      '--no-check-certificates'
    ];
    try {
      const raw = await executeYtDlp(args, 18000);
      const data = JSON.parse(raw);
      const entries = (data.entries || []).map((item) => {
        let thumbnail = '';
        if (item.thumbnails && item.thumbnails.length > 0) {
          thumbnail = item.thumbnails[item.thumbnails.length - 1].url;
        } else if (item.thumbnail) {
          thumbnail = item.thumbnail;
        }

        const cleanTitle = (item.title || 'untitled');
        const cleanArtist = (item.uploader || item.channel || item.artist || 'unknown artist');
        const trackUrl = normalizeSoundCloudUrl(item.webpage_url || item.url || '');

        return {
          id: String(item.id || Math.random().toString(36).substring(2)),
          title: cleanTitle,
          artist: cleanArtist,
          duration: item.duration || 0,
          thumbnail: thumbnail,
          url: trackUrl,
          platform: 'soundcloud'
        };
      });

      if (entries.length > 0) {
        searchCache.set(cacheKey, entries);
        setTimeout(() => { searchCache.delete(cacheKey); }, 300000);
      } else if (searchCache.get(cacheKey) === searchPromise) {
        searchCache.delete(cacheKey);
      }
      return entries;
    } catch (err) {
      if (searchCache.get(cacheKey) === searchPromise) {
        searchCache.delete(cacheKey);
      }
      return [];
    }
  })();
  searchCache.set(cacheKey, searchPromise);
  return searchPromise;
}

function buildDiscoveryQueries(profile, seeds = []) {
  const profileArtists = (profile?.topArtists || []).map(a => typeof a === 'string' ? a : a?.name).filter(Boolean);
  const seedArtists = (Array.isArray(seeds) ? seeds : []).map(s => typeof s === 'string' ? s : s?.artist).filter(Boolean);
  const allArtists = Array.from(new Set([...profileArtists, ...seedArtists]));
  const shuffled = [...allArtists].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 4);
}

function scoreDiscoveryCandidate(track, profile, heardKeys, heardIds, avoid) {
  const normalized = normalizeTrack(track);
  if (!normalized) return null;
  const key = getTrackNormalizedKey(normalized.artist, normalized.title);
  if (!normalized.id) return null;

  if (!/^[a-zA-Z0-9_-]{11}$/.test(normalized.id)) return null;

  if (heardIds && heardIds.has(normalized.id)) return null;
  if (key && heardKeys && heardKeys.has(key)) return null;
  if (heardKeys && (heardKeys instanceof Set || Array.isArray(heardKeys))) {
    for (const hk of heardKeys) {
      const idx = hk.indexOf('::');
      if (idx !== -1) {
        if (isDuplicateOrVariantTrack(normalized, { artist: hk.slice(0, idx), title: hk.slice(idx + 2) })) {
          return null;
        }
      }
    }
  }
  if (recentlyRecommendedTrackIds && recentlyRecommendedTrackIds.has(normalized.id)) return null;
  if (key && recentlyRecommendedKeys && recentlyRecommendedKeys.has(key)) return null;

  const candArtist = normalizeArtistName(normalized.artist);
  if (avoid) {
    if (avoid.ids instanceof Set && avoid.ids.has(normalized.id)) return null;
    if (avoid.keys instanceof Set && key && avoid.keys.has(key)) return null;
    if (avoid.artists instanceof Set && candArtist && avoid.artists.has(candArtist)) return null;
  }

  if (typeof normalized.duration !== 'number' || normalized.duration <= 0 || normalized.duration > 720) return null;
  if (isSpamOrUnofficial(normalized.title, normalized.duration, normalized.artist)) return null;

  if (!normalized.thumbnail) {
    normalized.thumbnail = `https://i.ytimg.com/vi/${normalized.id}/hqdefault.jpg`;
  }
  if (!normalized.thumbnail) return null;

  if (!normalized.url) {
    normalized.url = `https://www.youtube.com/watch?v=${normalized.id}`;
  }

  let score = 1.0;

  const source = track.source || normalized.source;
  if (source === 'ytmix') {
    score += 5.0;
  } else if (source === 'related' || source === 'deezer') {
    score += 3.5;
  } else if (source === 'dzradio') {
    score += 2.0;
  }

  const topArtists = (profile?.topArtists || []).map(a => typeof a === 'string' ? a : a?.name).filter(Boolean);
  if (topArtists.some(a => {
    const na = normalizeArtistName(a);
    if (candArtist && na) return candArtist.includes(na) || na.includes(candArtist);
    return normalized.artist && a && normalized.artist.toLowerCase().includes(String(a).toLowerCase());
  })) {
    score += 4.0;
  }

  const seedArtists = (profile?.seedArtists || []).map(a => typeof a === 'string' ? a : (a?.artist || a?.name)).filter(Boolean);
  if (seedArtists.some(a => {
    const na = normalizeArtistName(a);
    if (candArtist && na) return candArtist.includes(na) || na.includes(candArtist);
    return normalized.artist && a && normalized.artist.toLowerCase().includes(String(a).toLowerCase());
  })) {
    score += 3.0;
  }

  score += Math.random() * 0.15;

  return {
    ...normalized,
    source,
    score
  };
}

async function httpGetJson(url, timeoutMs = 6000, extraHeaders = {}) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const mod = parsed.protocol === 'http:' ? http : https;
      const headers = Object.assign({ 'User-Agent': 'Riff' }, extraHeaders);
      const req = mod.get(url, { family: 4, headers, timeout: timeoutMs }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return resolve(null);
        }
        let data = '';
        let bytesRead = 0;
        res.on('data', chunk => {
          bytesRead += chunk.length;
          if (bytesRead > 1024 * 1024) {
            res.destroy();
            return resolve(null);
          }
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (_) {
            resolve(null);
          }
        });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
      req.on('error', () => {
        resolve(null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

const dzArtistIdCache = new Map();

async function dzArtistId(name) {
  if (!name || typeof name !== 'string' || !name.trim()) return null;
  const clean = normalizeArtistName(name);
  const cacheKey = clean || name.trim().toLowerCase();
  const cached = dzArtistIdCache.get(cacheKey);
  if (cached && Date.now() < cached.expires) {
    return cached.id;
  }
  if (cached?.promise) {
    return cached.promise;
  }

  const lookupPromise = (async () => {
    try {
      const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(name.trim())}&limit=5`;
      const data = await httpGetJson(url, 6000);
      const artists = Array.isArray(data?.data) ? data.data : [];
      let match = clean ? artists.find(a => normalizeArtistName(a?.name) === clean) : artists.find(a => String(a?.name || '').toLowerCase().includes(name.trim().toLowerCase()));
      if (!match && artists[0]) {
        const firstNorm = normalizeArtistName(artists[0].name);
        if (clean && firstNorm.includes(clean)) {
          match = artists[0];
        } else if (!clean && String(artists[0].name || '').toLowerCase().includes(name.trim().toLowerCase())) {
          match = artists[0];
        }
      }
      const id = match?.id ? String(match.id) : null;
      dzArtistIdCache.set(cacheKey, { id, expires: Date.now() + 24 * 3600 * 1000 });
      return id;
    } catch (_) {
      if (dzArtistIdCache.get(cacheKey)?.promise === lookupPromise) {
        dzArtistIdCache.delete(cacheKey);
      }
      return null;
    }
  })();
  dzArtistIdCache.set(cacheKey, { promise: lookupPromise, expires: 0 });
  return lookupPromise;
}

async function dzRelatedTracks(artist) {
  try {
    const id = await dzArtistId(artist);
    if (!id) return [];
    const relUrl = `https://api.deezer.com/artist/${encodeURIComponent(id)}/related?limit=25`;
    const relData = await httpGetJson(relUrl, 6000);
    const relatedList = (relData?.data || []).slice().sort(() => Math.random() - 0.5).slice(0, 6);
    if (relatedList.length === 0) return [];

    const tracksNested = await Promise.all(relatedList.map(async (relArtist, relatedIndex) => {
      try {
        if (!relArtist?.id) return [];
        const topUrl = `https://api.deezer.com/artist/${encodeURIComponent(relArtist.id)}/top?limit=15`;
        const topData = await httpGetJson(topUrl, 6000);
        const topTracks = (topData?.data || []).slice().sort(() => Math.random() - 0.5).slice(0, 4);
        const match = 1 - (relatedIndex / 12) * 0.6;
        return topTracks
          .filter(item => !isSpamOrUnofficial(item?.title, item?.duration, item?.artist?.name || relArtist.name))
          .map(item => ({
            artist: item?.artist?.name || relArtist.name || 'unknown artist',
            title: item?.title || 'untitled',
            duration: Number(item?.duration) || 0,
            thumbnail: item?.album?.cover_xl || item?.album?.cover_big || item?.album?.cover_medium || '',
            match,
            source: 'deezer'
          }));
      } catch (_) {
        return [];
      }
    }));
    return tracksNested.flat();
  } catch (_) {
    return [];
  }
}

async function dzRadioTracks(artist) {
  try {
    const id = await dzArtistId(artist);
    if (!id) return [];
    const radUrl = `https://api.deezer.com/artist/${encodeURIComponent(id)}/radio?limit=40`;
    const radData = await httpGetJson(radUrl, 6000);
    const items = (radData?.data || []).slice().sort(() => Math.random() - 0.5).slice(0, 25);
    return items
      .filter(item => !isSpamOrUnofficial(item?.title, item?.duration, item?.artist?.name))
      .map(item => ({
        artist: item?.artist?.name || 'unknown artist',
        title: item?.title || 'untitled',
        duration: Number(item?.duration) || 0,
        thumbnail: item?.album?.cover_xl || item?.album?.cover_big || item?.album?.cover_medium || '',
        match: 0.7,
        source: 'deezer'
      }));
  } catch (_) {
    return [];
  }
}

async function ytmNextRequest(reqBody, timeoutMs = 6000) {
  const body = JSON.stringify(reqBody);
  const headers = {
    'Content-Type': 'application/json',
    'Origin': 'https://music.youtube.com',
    'Referer': 'https://music.youtube.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  };

  if (typeof global.riffSessionFetch === 'function') {
    try {
      const res = await global.riffSessionFetch('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res && res.ok) return await res.json();
    } catch (_) {}
  }

  return new Promise((resolve) => {
    try {
      const req = https.request({
        hostname: 'music.youtube.com',
        path: '/youtubei/v1/next?prettyPrint=false',
        method: 'POST',
        family: 4,
        timeout: timeoutMs,
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(body)
        }
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return resolve(null);
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (_) {
            resolve(null);
          }
        });
      });
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.on('error', () => resolve(null));
      req.write(body);
      req.end();
    } catch (_) {
      resolve(null);
    }
  });
}

const ytMixCache = new Map();

async function ytMixTracks(seed) {
  if (!seed || (!seed.artist && !seed.title)) return [];
  const cleanArtist = stripYoutubeTopic(seed.artist || '').trim();
  const cleanTitle = String(seed.title || '').trim();
  if (!cleanArtist && !cleanTitle) return [];
  const cacheKey = `${cleanArtist}::${cleanTitle}`.toLowerCase();
  if (!cacheKey || cacheKey === '::') return [];

  const cached = ytMixCache.get(cacheKey);
  if (cached && Date.now() < cached.expires) {
    return cached.tracks;
  }
  if (cached?.promise) {
    return cached.promise;
  }

  const lookupPromise = (async () => {
    try {
      let vid = extractYtIdFromAny(seed.id);
      if (!vid && (cleanArtist || cleanTitle)) {
        const query = (cleanArtist && cleanTitle) ? `${cleanArtist} - ${cleanTitle}` : (cleanArtist || cleanTitle);
        const resolved = await searchYtmTracks(query, 1).catch(() => []);
        if (resolved && resolved[0] && resolved[0].id) {
          vid = extractYtIdFromAny(resolved[0].id);
        }
      }

      const results = [];

      const nextPromise = vid ? ytmNextRequest({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: typeof YTM_CLIENT_VERSION !== 'undefined' ? YTM_CLIENT_VERSION : '1.20250101.01.00',
            hl: 'en',
            gl: 'US'
          }
        },
        videoId: vid,
        playlistId: 'RDAMVM' + vid,
        isAudioOnly: true
      }, 5000).catch(() => null) : Promise.resolve(null);

      const lfmUrl = 'https://ws.audioscrobbler.com/2.0/?method=track.getsimilar&artist=' + encodeURIComponent(cleanArtist) + '&track=' + encodeURIComponent(cleanTitle) + '&api_key=4cb074e4b8ec4ee9ad3eb37d6f7eb240&format=json&limit=12';
      const lastfmPromise = (cleanArtist && cleanTitle) ? httpGetJson(lfmUrl, 4000).catch(() => null) : Promise.resolve(null);

      const [nextData, lastfmData] = await Promise.all([nextPromise, lastfmPromise]);

      if (nextData) {
        const playlistContents = nextData?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents;
        if (Array.isArray(playlistContents)) {
          playlistContents.forEach((wrap, index) => {
            const p = wrap?.playlistPanelVideoRenderer;
            if (!p || !p.videoId) return;
            if (p.videoId === seed.id || p.videoId === vid) return;
            const title = p.title?.runs?.[0]?.text || '';
            const artist = stripYoutubeTopic(p.longBylineText?.runs?.[0]?.text || p.shortBylineText?.runs?.[0]?.text || '');
            const lengthStr = p.lengthText?.runs?.[0]?.text || '';
            const duration = typeof parseYtmDuration === 'function' ? parseYtmDuration(lengthStr) : 0;
            if (!title) return;
            if (isSpamOrUnofficial(title, duration, artist)) return;
            const thumbs = p.thumbnail?.thumbnails || [];
            let thumbnail = (thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${p.videoId}/hqdefault.jpg`) || '';
            thumbnail = thumbnail.replace(/=w\d+-h\d+[^&]*$/, '=w544-h544');
            results.push({
              id: p.videoId,
              title,
              artist: artist || cleanArtist,
              duration,
              thumbnail,
              url: `https://www.youtube.com/watch?v=${p.videoId}`,
              platform: 'youtube',
              isCached: false,
              match: 1 - (index / 40) * 0.4,
              source: 'ytmix',
              playable: true
            });
          });
        }
      }

      if (lastfmData) {
        const lfmRaw = lastfmData?.similartracks?.track;
        const lfmTracks = Array.isArray(lfmRaw) ? lfmRaw : (lfmRaw && typeof lfmRaw === 'object' ? [lfmRaw] : []);
        for (const item of lfmTracks) {
          const title = item.name || item.title;
          const artist = (typeof item.artist === 'string' ? item.artist : item.artist?.name) || '';
          if (!title || !artist) continue;
          const duration = Number(item.duration) || 0;
          if (isSpamOrUnofficial(title, duration, artist)) continue;
          const match = Number(item.match) || 0.7;
          const thumbs = Array.isArray(item.image) ? item.image : [];
          const thumbnail = (thumbs.find(x => x?.size === 'extralarge') || thumbs[thumbs.length - 1])?.['#text'] || '';
          results.push({
            title,
            artist,
            duration,
            thumbnail,
            match,
            source: 'ytmix',
            playable: true
          });
        }
      }

      const dedupedResults = [];
      const seedObj = { artist: cleanArtist, title: cleanTitle };
      for (const t of results) {
        if (isDuplicateOrVariantTrack(t, seedObj)) continue;
        if (dedupedResults.some(existing => isDuplicateOrVariantTrack(t, existing))) continue;
        dedupedResults.push(t);
      }

      ytMixCache.set(cacheKey, { expires: Date.now() + 30 * 60 * 1000, tracks: dedupedResults });
      return dedupedResults;
    } catch (_) {
      ytMixCache.delete(cacheKey);
      return [];
    }
  })();
  ytMixCache.set(cacheKey, { expires: 0, promise: lookupPromise });
  return lookupPromise;
}

async function gatherCandidates(seeds) {
  const seedList = (Array.isArray(seeds) ? seeds : []).slice(0, 4);
  const perSeed = await Promise.all(seedList.map(async (seed) => {
    const weight = Number(seed?.weight) || 1;
    const [ytmix, dzRel, dzRad] = await Promise.all([
      ytMixTracks(seed).catch(() => []),
      dzRelatedTracks(seed?.artist).catch(() => []),
      dzRadioTracks(seed?.artist).catch(() => [])
    ]);
    const list = [];
    (ytmix || []).forEach(t => {
      list.push({ ...t, source: 'ytmix', match: (Number(t.match) || 0.7) * 1.3, seedWeight: weight });
    });
    (dzRel || []).forEach(t => {
      list.push({ ...t, source: 'related', seedWeight: weight });
    });
    (dzRad || []).forEach(t => {
      list.push({ ...t, source: 'dzradio', seedWeight: weight });
    });
    return list;
  }));
  return perSeed.flat();
}

function rankCandidates(cands, profile, heardKeys, avoid, limit = 10) {
  const avoidKeys = avoid?.keys instanceof Set ? avoid.keys : new Set();
  const avoidArtists = avoid?.artists instanceof Set ? avoid.artists : new Set();
  const avoidIds = avoid?.ids instanceof Set ? avoid.ids : new Set();
  const heardKeySet = heardKeys instanceof Set ? heardKeys : new Set();

  const grouped = new Map();
  for (const c of (cands || [])) {
    if (c && (c.platform === 'youtube' || c.source === 'ytmix' || !c.platform)) {
      c.artist = stripYoutubeTopic(c.artist);
    }
    const artist = c.artist || '';
    const title = c.title || '';
    const key = getTrackNormalizedKey(artist, title);
    if (!key) continue;
    if (heardKeySet.has(key)) continue;
    if (c.id && avoidIds.has(c.id)) continue;
    if (recentlyRecommendedKeys && recentlyRecommendedKeys.has(key)) continue;
    if (avoidKeys.has(key)) continue;

    const normArtist = normalizeArtistName(artist);
    if (avoidArtists.has(normArtist)) continue;

    let isHeardDup = false;
    for (const hk of heardKeySet) {
      const idx = hk.indexOf('::');
      if (idx !== -1) {
        if (isDuplicateOrVariantTrack(c, { artist: hk.slice(0, idx), title: hk.slice(idx + 2) })) {
          isHeardDup = true;
          break;
        }
      }
    }
    if (isHeardDup) continue;

    const weight = Number(c.seedWeight) || 1;
    const match = Number(c.match) || 0.5;
    let baseScore = 1.0;
    if (c.source === 'ytmix') {
      baseScore = 8.0;
    } else if (c.source === 'related' || c.source === 'deezer') {
      baseScore = 6.0;
    } else if (c.source === 'dzradio') {
      baseScore = 4.0;
    } else {
      baseScore = 1.0;
    }
    const scoreVal = (baseScore + match) * weight;

    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        title,
        artist,
        normArtist,
        scoreSum: scoreVal,
        sources: new Set([c.source]),
        bestCand: c
      });
    } else {
      const g = grouped.get(key);
      g.scoreSum += scoreVal;
      g.sources.add(c.source);
      if (c.playable && !g.bestCand.playable) {
        g.bestCand = c;
      }
    }
  }

  const topArtistNames = new Set(
    (profile?.topArtists || [])
      .map(a => typeof a === 'string' ? a : a?.name)
      .filter(Boolean)
      .map(normalizeArtistName)
  );
  const isCyrillicProfile = profile?.dominantScript === 'Cyrillic';

  const scoredList = [];
  for (const entry of grouped.values()) {
    let score = entry.scoreSum;
    const isTop = topArtistNames.has(entry.normArtist) || Array.from(topArtistNames).some(a => entry.normArtist.includes(a) || a.includes(entry.normArtist));
    score += isTop ? 3.0 : 0.0;
    if (isCyrillicProfile && /[\u0400-\u04FF]/.test(entry.title)) {
      score += 0.3;
    }
    score += Math.random() * 0.1;

    scoredList.push({
      ...entry.bestCand,
      key: entry.key,
      normArtist: entry.normArtist,
      isTop,
      rankScore: score
    });
  }

  scoredList.sort((a, b) => b.rankScore - a.rankScore);

  const targetCount = (limit || 10) * 2;
  const artistCounts = {};
  const result = [];

  for (const item of scoredList) {
    const aKey = item.normArtist || item.artist?.toLowerCase() || 'unknown';
    const aCount = artistCounts[aKey] || 0;
    if (aCount >= 2) continue;

    if (result.some(existing => isDuplicateOrVariantTrack(item, existing))) continue;

    artistCounts[aKey] = aCount + 1;
    result.push(item);
    if (result.length >= targetCount) break;
  }

  return result;
}

const resolvedCache = new Map();

async function resolveCandidate(c) {
  if (!c) return null;
  if (c.id && /^[a-zA-Z0-9_-]{11}$/.test(c.id)) {
    return {
      ...c,
      id: c.id,
      duration: Number(c.duration) || 180,
      thumbnail: c.thumbnail || 'https://i.ytimg.com/vi/' + c.id + '/hqdefault.jpg',
      url: 'https://www.youtube.com/watch?v=' + c.id,
      platform: 'youtube',
      source: c.source
    };
  }

  const cacheKey = getTrackNormalizedKey(c.artist, c.title);
  let hit = cacheKey ? resolvedCache.get(cacheKey) : null;
  if (!hit) {
    const hits = await searchYtmTracks(`${c.artist} - ${c.title}`, 5).catch(() => []);
    let bestHit = null;
    let bestScore = -Infinity;
    for (const h of (hits || [])) {
      if (!h || !h.id || !/^[a-zA-Z0-9_-]{11}$/.test(h.id)) continue;
      const score = scoreImportedCandidate(c.title, c.artist, c.duration, h);
      if (score >= 45 && score > bestScore) {
        bestScore = score;
        bestHit = h;
      }
    }
    if (!bestHit) return null;
    hit = bestHit;
    if (cacheKey) {
      resolvedCache.set(cacheKey, hit);
      boundMap(resolvedCache, 200);
    }
  }

  return {
    ...c,
    id: hit.id,
    duration: Number(hit.duration) || Number(c.duration) || 180,
    thumbnail: hit.thumbnail || c.thumbnail || 'https://i.ytimg.com/vi/' + hit.id + '/hqdefault.jpg',
    url: 'https://www.youtube.com/watch?v=' + hit.id,
    platform: 'youtube',
    source: c.source
  };
}

function pickWeightedSeeds(seeds, count = 4) {
  const pool = [...seeds];
  const picked = [];
  while (picked.length < count && pool.length > 0) {
    const totalWeight = pool.reduce((acc, s) => acc + (Number(s.weight) || 1), 0);
    let r = Math.random() * totalWeight;
    let selectedIdx = 0;
    for (let i = 0; i < pool.length; i++) {
      r -= (Number(pool[i].weight) || 1);
      if (r <= 0) {
        selectedIdx = i;
        break;
      }
    }
    picked.push(pool[selectedIdx]);
    pool.splice(selectedIdx, 1);
  }
  return picked;
}

async function recommendVibeTracks(historyTracks, favoriteTracks, platform = 'youtube', limit = 10, clientProfile = null, extra = {}) {
  if (extra?.refresh) {
    vibeCache.clear();
    ytMixCache.clear();
    recentlyRecommendedTrackIds.clear();
    recentlyRecommendedKeys.clear();
  }
  const normalizedHistory = (historyTracks || []).map(normalizeTrack).filter(Boolean);
  const normalizedFavorites = (favoriteTracks || []).map(normalizeTrack).filter(Boolean);
  const totalUserTracks = normalizedFavorites.length + normalizedHistory.length;
  const hasExtraSeeds = Array.isArray(extra?.seeds) && extra.seeds.length > 0;

  const heardIds = new Set();
  const heardKeys = new Set();
  [...normalizedHistory, ...normalizedFavorites].forEach(track => {
    if (track.id) heardIds.add(track.id);
    const key = getTrackNormalizedKey(track.artist, track.title);
    if (key) heardKeys.add(key);
  });

  const artistCounts = {};
  let cyrillicCount = 0;
  const durations = [];

  [...normalizedFavorites, ...normalizedHistory].forEach(t => {
    if (t.artist && t.artist.trim()) {
      const a = normalizeArtistName(t.artist);
      artistCounts[a] = (artistCounts[a] || 0) + 1;
    }
    if (t.title && /[\u0400-\u04FF]/.test(t.title)) cyrillicCount++;
    if (t.duration > 0) durations.push(t.duration);
  });

  const sortedArtists = Object.entries(artistCounts)
    .sort((a, b) => b[1] - a[1])
    .map(e => e[0]);

  const profile = {
    topArtists: (clientProfile?.topArtists && clientProfile.topArtists.length > 0) ? clientProfile.topArtists : sortedArtists.slice(0, 5),
    dominantScript: clientProfile?.dominantScript || (cyrillicCount > (normalizedFavorites.length + normalizedHistory.length) * 0.35 ? 'Cyrillic' : 'Latin'),
    typicalDuration: clientProfile?.avgDuration || (durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 210),
    trackCount: totalUserTracks
  };

  if (totalUserTracks < 1 && !hasExtraSeeds) {
    return {
      profile,
      tracks: []
    };
  }

  let candidateSeeds = [];
  if (hasExtraSeeds) {
    candidateSeeds = extra.seeds.map(s => ({
      artist: s.artist || '',
      title: s.title || '',
      id: s.id || '',
      platform: s.platform || 'youtube',
      weight: Number(s.weight) || 1
    }));
  } else {
    const seedMap = new Map();
    normalizedFavorites.forEach(t => {
      const k = getTrackNormalizedKey(t.artist, t.title);
      if (k && !seedMap.has(k)) {
        seedMap.set(k, { artist: t.artist, title: t.title, id: t.id, platform: t.platform || 'youtube', weight: 3 });
      }
    });
    normalizedHistory.forEach(t => {
      const k = getTrackNormalizedKey(t.artist, t.title);
      if (k && !seedMap.has(k)) {
        seedMap.set(k, { artist: t.artist, title: t.title, id: t.id, platform: t.platform || 'youtube', weight: 1 });
      }
    });
    candidateSeeds = Array.from(seedMap.values()).slice(0, 8);
  }

  const chosenSeeds = pickWeightedSeeds(candidateSeeds, 4);
  profile.seedArtists = chosenSeeds.map(s => s.artist).filter(Boolean);

  const avoidKeys = new Set(Array.isArray(extra?.avoid?.keys) ? extra.avoid.keys : []);
  const avoidArtists = new Set(
    (Array.isArray(extra?.avoid?.artists) ? extra.avoid.artists : [])
      .map(normalizeArtistName)
      .filter(Boolean)
  );
  const rawAvoidIds = Array.isArray(extra?.avoid?.ids)
    ? extra.avoid.ids
    : (Array.isArray(extra?.avoid) ? extra.avoid : (Array.isArray(extra?.ids) ? extra.ids : []));
  const avoidIds = new Set(
    rawAvoidIds.map(id => typeof id === 'string' ? id.trim() : (id?.id ? String(id.id).trim() : '')).filter(Boolean)
  );
  const avoid = { keys: avoidKeys, artists: avoidArtists, ids: avoidIds };
  avoid.keys.length = (extra?.avoid?.keys && typeof extra.avoid.keys.length === 'number') ? extra.avoid.keys.length : avoidKeys.size;
  avoid.artists.length = (extra?.avoid?.artists && typeof extra.avoid.artists.length === 'number') ? extra.avoid.artists.length : avoidArtists.size;
  avoid.ids.length = avoidIds.size;
  const avoidHash = `${avoid.keys.length}:${avoid.artists.length}:${avoid.ids.length}`;

  const sortedSeedKeys = chosenSeeds.map(s => getTrackNormalizedKey(s.artist, s.title) || s.id).sort().join('|');
  const cacheKey = sortedSeedKeys ? `${sortedSeedKeys}#avoid:${avoidHash}` : '';
  if (!extra?.refresh && cacheKey && vibeCache.has(cacheKey)) {
    const cached = vibeCache.get(cacheKey);
    if (cached && Date.now() < cached.expires) {
      const filtered = (cached.tracks || []).filter(t => {
        const k = getTrackNormalizedKey(t.artist, t.title);
        return !recentlyRecommendedTrackIds.has(t.id) && (!k || !recentlyRecommendedKeys.has(k));
      });
      if (filtered.length >= limit) {
        return { profile, tracks: filtered.slice(0, limit) };
      }
    }
  }

  let finalTracks = [];
  try {
    const cands = await gatherCandidates(chosenSeeds);
    (cands || []).forEach(c => {
      if (c && (c.platform === 'youtube' || c.source === 'ytmix' || !c.platform)) {
        c.artist = stripYoutubeTopic(c.artist);
      }
    });
    const ranked = rankCandidates(cands, profile, heardKeys, avoid, limit);
    let rIdx = 0;
    const resolveWorker = async () => {
      while (rIdx < ranked.length && finalTracks.length < limit) {
        const c = ranked[rIdx++];
        if (!c) break;
        try {
          const track = await resolveCandidate(c);
          if (track) {
            const scored = scoreDiscoveryCandidate(track, profile, heardKeys, heardIds, avoid);
            if (scored) {
              const k = getTrackNormalizedKey(scored.artist, scored.title);
              const a = normalizeArtistName(scored.artist);
              const aCount = finalTracks.filter(t => normalizeArtistName(t.artist) === a).length;
              if (aCount < 2 && k && !finalTracks.some(t => getTrackNormalizedKey(t.artist, t.title) === k || isDuplicateOrVariantTrack(t, scored))) {
                if (finalTracks.length < limit) {
                  finalTracks.push(scored);
                }
              }
            }
          }
        } catch (_) {}
      }
    };
    const concurrency = Math.min(4, ranked.length);
    if (concurrency > 0) {
      await Promise.all(Array.from({ length: concurrency }, () => resolveWorker()));
    }
  } catch (_) {}

  if (finalTracks.length < limit) {
    const queries = buildDiscoveryQueries(profile, chosenSeeds);
    if (queries.length > 0) {
      const rawAllowedArtists = [
        ...(profile?.topArtists || []).map(a => typeof a === 'string' ? a : a?.name),
        ...(profile?.seedArtists || []).map(a => typeof a === 'string' ? a : (a?.artist || a?.name)),
        ...chosenSeeds.map(s => s.artist)
      ].filter(Boolean);

      const resultsArr = await Promise.all(queries.slice(0, 4).map(q => searchYtmTracks(q, 16)));
      const fallbackMap = new Map();
      for (const results of resultsArr) {
        if (Array.isArray(results)) {
          for (const track of results) {
            if (!track || !track.duration || track.duration <= 0) continue;
            const candArtist = normalizeArtistName(track.artist);
            const matchesArtist = rawAllowedArtists.some(a => {
              const na = normalizeArtistName(a);
              if (candArtist && na) return candArtist === na || candArtist.includes(na) || na.includes(candArtist);
              return track.artist && a && (track.artist.toLowerCase().includes(String(a).toLowerCase()) || String(a).toLowerCase().includes(track.artist.toLowerCase()));
            });
            if (!matchesArtist) continue;
            const scored = scoreDiscoveryCandidate(track, profile, heardKeys, heardIds, avoid);
            if (scored) {
              const k = getTrackNormalizedKey(scored.artist, scored.title);
              if (k && !finalTracks.some(t => getTrackNormalizedKey(t.artist, t.title) === k)) {
                if (!fallbackMap.has(k) || fallbackMap.get(k).score < scored.score) {
                  fallbackMap.set(k, scored);
                }
              }
            }
          }
        }
      }
      const rankedFallback = Array.from(fallbackMap.values()).sort((a, b) => b.score - a.score);
      const artistTrackCount = {};
      for (const t of rankedFallback) {
        if (finalTracks.length >= limit) break;
        const a = normalizeArtistName(t.artist);
        const curCount = finalTracks.filter(ft => normalizeArtistName(ft.artist) === a).length;
        if (curCount < 2 && (artistTrackCount[a] || 0) < 2) {
          artistTrackCount[a] = (artistTrackCount[a] || 0) + 1;
          const k = getTrackNormalizedKey(t.artist, t.title);
          if (k && !finalTracks.some(ft => getTrackNormalizedKey(ft.artist, ft.title) === k || isDuplicateOrVariantTrack(ft, t))) {
            finalTracks.push(t);
          }
        }
      }
    }
  }

  if (finalTracks.length === 0 && candidateSeeds.length === 0 && (!profile.topArtists || profile.topArtists.length === 0)) {
    const genericQueries = ['Top Hits 2026', 'Trending Music', 'Pop Hits'];
    const genericResults = await Promise.all(genericQueries.slice(0, 2).map(q => searchYtmTracks(q, 16)));
    const genericMap = new Map();
    for (const results of genericResults) {
      if (Array.isArray(results)) {
        for (const track of results) {
          if (!track || !track.duration || track.duration <= 0) continue;
          const scored = scoreDiscoveryCandidate(track, profile, heardKeys, heardIds, avoid);
          if (scored) {
            const k = getTrackNormalizedKey(scored.artist, scored.title);
            if (k && !finalTracks.some(t => getTrackNormalizedKey(t.artist, t.title) === k)) {
              if (!genericMap.has(k) || genericMap.get(k).score < scored.score) {
                genericMap.set(k, scored);
              }
            }
          }
        }
      }
    }
    const rankedGeneric = Array.from(genericMap.values()).sort((a, b) => b.score - a.score);
    for (const t of rankedGeneric) {
      if (finalTracks.length >= limit) break;
      const a = normalizeArtistName(t.artist);
      const curCount = finalTracks.filter(ft => normalizeArtistName(ft.artist) === a).length;
      if (curCount < 2) {
        const k = getTrackNormalizedKey(t.artist, t.title);
        if (k && !finalTracks.some(ft => getTrackNormalizedKey(ft.artist, ft.title) === k || isDuplicateOrVariantTrack(ft, t))) {
          finalTracks.push(t);
        }
      }
    }
  }

  const seenFinalTracks = [];
  finalTracks = finalTracks.filter(track => {
    if (!track) return false;
    const k = getTrackNormalizedKey(track.artist, track.title);
    if (!k) return false;
    if (seenFinalTracks.some(ft => getTrackNormalizedKey(ft.artist, ft.title) === k || isDuplicateOrVariantTrack(ft, track))) return false;
    const a = normalizeArtistName(track.artist);
    const aCount = seenFinalTracks.filter(ft => normalizeArtistName(ft.artist) === a).length;
    if (aCount >= 2) return false;
    seenFinalTracks.push(track);
    return true;
  }).slice(0, limit);

  finalTracks.forEach(track => {
    recentlyRecommendedTrackIds.add(track.id);
    const nKey = getTrackNormalizedKey(track.artist, track.title);
    if (nKey) recentlyRecommendedKeys.add(nKey);
    if (recentlyRecommendedTrackIds.size > 100) {
      const first = recentlyRecommendedTrackIds.values().next().value;
      recentlyRecommendedTrackIds.delete(first);
    }
    if (recentlyRecommendedKeys.size > 100) {
      const firstK = recentlyRecommendedKeys.values().next().value;
      recentlyRecommendedKeys.delete(firstK);
    }
  });

  if (cacheKey && finalTracks.length > 0) {
    vibeCache.set(cacheKey, {
      expires: Date.now() + 20 * 60 * 1000,
      tracks: finalTracks
    });
  }

  return {
    profile,
    tracks: finalTracks
  };
}

function isTextExplicit(text) {
  if (!text) return false;
  return /\bexplicit\b|\[e\]|\(e\)|\[explicit\]|\(explicit\)|\b18\+\b|\[18\+\]|\(18\+\)|\b\+18\b|\[\+18\]|\(\+18\)|\buncensored\b|\[uncensored\]|\(uncensored\)|\bdirty\b|\[dirty\]|\(dirty\)|без\s+цензуры|нецензурн|\bмат\b/i.test(text) || (typeof isLyricsExplicit === 'function' && isLyricsExplicit(text));
}

function directYoutubeSearch(query, isMusic = false, limit = 40) {
  const filterSpam = !!isMusic;
  return new Promise((resolve) => {
    const bodyPayload = JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } },
      query
    });

    const req = https.request({
      hostname: 'www.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      agent: keepAliveHttpsAgent,
      family: 4,
      timeout: 8000,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyPayload),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    }, (res) => {
      let raw = '';
      const dec = new StringDecoder('utf8');
      res.on('data', chunk => { raw += dec.write(chunk); });
      res.on('end', async () => {
        try {
          const json = JSON.parse(raw);
          const contents = json.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ||
                           json.contents?.sectionListRenderer?.contents || [];
          const tracks = [];

          searchLoop:
          for (const section of contents) {
            const items = section.itemSectionRenderer?.contents || [];
            for (const item of items) {
              if (tracks.length >= limit) break searchLoop;
              const v = item.videoRenderer;
              if (v && v.videoId) {
                const vidId = v.videoId;
                const title = (v.title?.runs?.[0]?.text || 'untitled');
                if (!item.uploader && !item.channel && !item.artist && v.ownerText?.runs?.[0]?.text) {
                  item.artist = v.ownerText.runs[0].text;
                }
                const artist = stripYoutubeTopic(item.uploader || item.channel || item.artist || 'Unknown Artist');
                const durStr = v.lengthText?.simpleText || '0:00';
                const durSec = parseDurationSeconds(durStr);
                const thumbs = v.thumbnail?.thumbnails || [];
                const thumbnail = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : '';

                if (filterSpam && isSpamOrUnofficial(title, durSec, artist)) {
                  continue;
                }

                const isCached = await findCachedFile(vidId);
                const isExplicit = Boolean(
                  (v.badges && v.badges.some(b => {
                    const mb = b.metadataBadgeRenderer;
                    return mb && (/explicit|18\+/i.test(mb.label || '') || /explicit/i.test(mb.style || '') || /explicit/i.test(mb.accessibilityData?.label || ''));
                  })) || isTextExplicit(title)
                );

                tracks.push({
                  id: vidId,
                  title: title,
                  artist: artist,
                  duration: durSec,
                  thumbnail: thumbnail,
                  url: `https://www.youtube.com/watch?v=${vidId}`,
                  platform: 'youtube',
                  isCached: !!isCached,
                  isExplicit: isExplicit
                });
              }
            }
          }
          resolve(tracks);
        } catch (e) {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.write(bodyPayload);
    req.end();
  });
}

function executeYtDlp(args, timeoutMs = 15000, opts = {}) {
  return new Promise((resolve, reject) => {
    const cleanEnv = Object.assign({}, process.env);
    {
      const home = os.homedir();
      const extra = ['/usr/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.deno/bin'), '/opt/homebrew/bin'];
      const cur = (cleanEnv.PATH || '').split(path.delimiter).filter(Boolean);
      for (const d of extra) if (!cur.includes(d)) cur.push(d);
      cleanEnv.PATH = cur.join(path.delimiter);
    }
    let finalArgs = Array.isArray(args) ? [...args] : [];
    const prependFlags = [];
    let cookieJarPath = null;
    const cleanupCookieJar = () => {
      if (!cookieJarPath) return;
      const p = cookieJarPath;
      cookieJarPath = null;
      try { fs.unlinkSync(p); } catch (_) {}
    };
    if (!finalArgs.includes('--force-ipv4')) prependFlags.push('--force-ipv4');
    if (!finalArgs.includes('--geo-bypass')) prependFlags.push('--geo-bypass');
    if (!opts.noCookies && hasYtLoginCookies() && !finalArgs.includes('--cookies')) {
      try {
        cookieJarPath = path.join(DATA_DIR, `.yt-cookies-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
        fs.copyFileSync(YT_COOKIES_FILE, cookieJarPath);
        prependFlags.push('--cookies', cookieJarPath);
      } catch (_) {
        prependFlags.push('--cookies', YT_COOKIES_FILE);
      }
    }
    if (prependFlags.length > 0) {
      finalArgs.unshift(...prependFlags);
    }
    const hasProxy = finalArgs.some(a => typeof a === 'string' && (a === '--proxy' || a.startsWith('--proxy=')));
    if (!hasProxy) {
      if (serverActiveProxy && typeof serverActiveProxy === 'string' && serverActiveProxy.trim()) {
        finalArgs.unshift('--proxy', serverActiveProxy.trim());
      } else {
        delete cleanEnv.HTTP_PROXY;
        delete cleanEnv.HTTPS_PROXY;
        delete cleanEnv.ALL_PROXY;
        delete cleanEnv.http_proxy;
        delete cleanEnv.https_proxy;
        delete cleanEnv.all_proxy;
      }
    }
    let cmd;
    try {
      cmd = ytDlpCommand(finalArgs);
    } catch (cmdErr) {
      cleanupCookieJar();
      return reject(cmdErr);
    }
    const YTDLP_PATH = cmd.bin;
    const proc = spawn(YTDLP_PATH, cmd.args, { windowsHide: true, env: cleanEnv });
    if (opts && typeof opts.onChild === 'function') {
      try { opts.onChild(proc); } catch (_) {}
    }
    let stdout = '';
    let stderr = '';
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    let timer = null;

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
        cleanupCookieJar();
        reject(new Error(`yt-dlp timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }

    proc.stdout.on('data', (d) => { stdout += outDecoder.write(d); });
    proc.stderr.on('data', (d) => { stderr += errDecoder.write(d); });

    proc.on('close', (code) => {
      cleanupCookieJar();
      if (timer) clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        const firstArgs = (args || []).slice(0, 3).join(' ');
        const errSnippet = String(stderr || `code ${code}`).slice(0, 300);
        const isWarn = !stderr || /not available|unavailable|private video|timed out/i.test(errSnippet);
        if (!opts.quiet) {
          try { logger.log(isWarn ? 'warn' : 'error', `yt-dlp failed: ${firstArgs} - ${errSnippet}`); } catch (_) {}
        }
        reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      cleanupCookieJar();
      if (timer) clearTimeout(timer);
      const firstArgs = (args || []).slice(0, 3).join(' ');
      const errSnippet = String(err && err.message ? err.message : err).slice(0, 300);
      try { logger.log('error', `yt-dlp spawn error: ${firstArgs} - ${errSnippet}`); } catch (_) {}
      if (err && err.code === 'ENOENT' && !opts.retried) {
        clearBinaryCache();
        try {
          resolveBinary('yt-dlp');
        } catch (_) {}
        return executeYtDlp(args, timeoutMs, Object.assign({}, opts, { retried: true })).then(resolve, reject);
      }
      reject(err);
    });
  });
}

const thumbHostFails = new Map();

async function lookupCoverArt(artist, title) {
  const key = crypto.createHash('sha1').update(`${artist}\u0000${title}`.toLowerCase()).digest('hex').slice(0, 16);
  const dest = path.join(THUMBNAILS_DIR, `cover-${key}.jpg`);
  if (fs.existsSync(dest)) return dest;
  try {
    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=5`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    const item = (data.results || [])[0];
    if (!item || !item.artworkUrl100) return null;
    const art = await fetch(item.artworkUrl100.replace('100x100', '600x600'), { signal: AbortSignal.timeout(8000) });
    if (!art.ok) return null;
    const buf = Buffer.from(await art.arrayBuffer());
    if (buf.length < 500) return null;
    await fs.promises.writeFile(dest, buf);
    return dest;
  } catch (e) {
    return null;
  }
}

async function fetchTrackCoverUrl(artist, title) {
  if (!artist && !title) return '';
  const term = `${artist || ''} ${title || ''}`.trim();
  try {
    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=1`, { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const data = await res.json();
      const item = data?.results?.[0];
      if (item?.artworkUrl100) {
        return item.artworkUrl100.replace('100x100', '600x600');
      }
    }
  } catch (_) {}
  try {
    const dzRes = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=1`, { signal: AbortSignal.timeout(6000) });
    if (dzRes.ok) {
      const dzData = await dzRes.json();
      const dzItem = dzData?.data?.[0];
      const c = dzItem?.album?.cover_xl || dzItem?.album?.cover_big || dzItem?.album?.cover_medium;
      if (c) return c;
    }
  } catch (_) {}
  return '';
}

const creditsCache = new Map();

async function fetchTrackCredits(artist, title) {
  const normArtist = (artist || '').trim();
  const normTitle = (title || '').trim();
  const cacheKey = `${normArtist.toLowerCase()}___${normTitle.toLowerCase()}`;
  if (creditsCache.has(cacheKey)) {
    return creditsCache.get(cacheKey);
  }

  let writers = [];
  let composers = [];
  let producers = [];
  let performers = normArtist ? [normArtist] : [];
  let releaseDate = '';
  let album = null;

  const primArtist = normArtist.split(/[,;&\/]|feat\.?|ft\.?/i)[0].trim();
  const normTargetTitle = cleanTitleForMatching(normTitle);

  const matchArtist = (cand) => {
    const na = normalizeArtistName(cand);
    const target = normalizeArtistName(primArtist) || normalizeArtistName(normArtist);
    if (!na || !target) return false;
    return na === target || na.includes(target) || target.includes(na);
  };

  const q = `${normArtist} ${normTitle}`.trim();
  if (q) {
    let dzTrack = null;
    let matchedItunes = null;

    try {
      const itunesQuery = encodeURIComponent(`${primArtist || normArtist} ${normTitle}`.trim());
      const dzPromise = httpGetJson(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=10`, 6000).catch(() => null);
      const itunesPromise = httpGetJson(`https://itunes.apple.com/search?term=${itunesQuery}&entity=song&limit=10`, 6000).catch(() => null);

      const [dzSearch, itunesData] = await Promise.all([dzPromise, itunesPromise]);

      const dzItems = Array.isArray(dzSearch?.data) ? dzSearch.data : [];
      const dzMatched = dzItems.find(item => {
        const itemTitle = cleanTitleForMatching(item.title_short || item.title);
        return Boolean(normTargetTitle && itemTitle === normTargetTitle && matchArtist(item.artist?.name));
      });

      const dzId = dzMatched?.id;
      if (dzId) {
        dzTrack = await httpGetJson(`https://api.deezer.com/track/${dzId}`, 6000).catch(() => null);
        if (dzTrack) {
          if (dzTrack.release_date) releaseDate = dzTrack.release_date;
          if (Array.isArray(dzTrack.contributors)) {
            for (const c of dzTrack.contributors) {
              const name = (c.name || '').trim();
              const role = (c.role || '').toLowerCase();
              if (!name) continue;
              if (role.includes('composer')) {
                if (!composers.includes(name)) composers.push(name);
              } else if (role.includes('lyricist') || role.includes('author') || role.includes('writer')) {
                if (!writers.includes(name)) writers.push(name);
              } else if (role.includes('producer')) {
                if (!producers.includes(name)) producers.push(name);
              } else if (role.includes('main') || role.includes('artist')) {
                if (!performers.includes(name)) performers.push(name);
              }
            }
          }
        }
      }

      const itunesItems = Array.isArray(itunesData?.results) ? itunesData.results : [];
      const itunesMatches = itunesItems.filter(item => {
        const itemTitle = cleanTitleForMatching(item.trackName);
        return Boolean(normTargetTitle && itemTitle === normTargetTitle && matchArtist(item.artistName));
      });

      if (itunesMatches.length > 0) {
        matchedItunes = itunesMatches.find(item => {
          const collName = String(item.collectionName || '');
          const notSingle = !/\s*-\s*Single$/i.test(collName);
          const multiTrack = Number(item.trackCount) >= 2;
          return notSingle || multiTrack;
        }) || itunesMatches[0];
      }

      if (!releaseDate && matchedItunes?.releaseDate) {
        releaseDate = matchedItunes.releaseDate;
      }

      if ((matchedItunes && (matchedItunes.collectionId || matchedItunes.collectionName)) || (dzTrack?.album && (dzTrack.album.id || dzTrack.album.title))) {
        const albumTitle = String(matchedItunes?.collectionName || dzTrack?.album?.title || '').replace(/\s*-\s*Single$/i, '').trim();
        if (albumTitle) {
          album = {
            id: String(matchedItunes?.collectionId || dzTrack?.album?.id || ''),
            title: albumTitle,
            artist: primArtist || normArtist,
            cover: upgradeArtworkUrl(matchedItunes?.artworkUrl100 || dzTrack?.album?.cover_medium || ''),
            year: (matchedItunes?.releaseDate || dzTrack?.release_date || '').slice(0, 4)
          };
        }
      }
    } catch (_) {}

    if (!writers.length && !producers.length) {
      try {
        const gData = await httpGetJson(`https://genius.com/api/search/song?q=${encodeURIComponent(q)}`, 6000);
        const hits = gData?.response?.sections?.[0]?.hits || gData?.response?.hits;
        const songId = hits?.[0]?.result?.id;
        if (songId) {
          const songData = await httpGetJson(`https://genius.com/api/songs/${songId}`, 6000);
          const song = songData?.response?.song;
          if (song) {
            if (!releaseDate && song.release_date) {
              releaseDate = song.release_date;
            }
            if (!writers.length && Array.isArray(song.writer_artists)) {
              writers = song.writer_artists.map(x => (x.name || '').trim()).filter(Boolean);
            }
            if (!producers.length && Array.isArray(song.producer_artists)) {
              producers = song.producer_artists.map(x => (x.name || '').trim()).filter(Boolean);
            }
          }
        }
      } catch (_) {}
    }
  }

  const result = {
    writers: [...new Set(writers)],
    composers: [...new Set(composers)],
    producers: [...new Set(producers)],
    performers: performers.length ? [...new Set(performers)] : (normArtist ? [normArtist] : []),
    releaseDate: releaseDate || '',
    album: album || null
  };

  if (creditsCache.size > 500) {
    const first = creditsCache.keys().next().value;
    creditsCache.delete(first);
  }
  creditsCache.set(cacheKey, result);
  return result;
}

async function imageContentType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  return 'image/jpeg';
}

async function cacheThumbnailToDisk(cleanId, thumbnailUrl) {
  if (!cleanId || !thumbnailUrl || !thumbnailUrl.startsWith('http')) return null;
  const destPath = path.join(THUMBNAILS_DIR, `${cleanId}.jpg`);
  if (fs.existsSync(destPath)) return destPath;
  try {
    const res = await fetch(thumbnailUrl);
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > 500) {
      await fs.promises.writeFile(destPath, buffer);
      return destPath;
    }
  } catch (e) {}
  return null;
}

async function cacheResolvedStreamToDisk(rawStreamUrl, primaryCleanId, secondaryCleanId, platform, meta = {}) {
  const normPlat = streamMatcher.normalizePlatform(platform, '', primaryCleanId || secondaryCleanId);
  const normalizeDiskId = (id) => {
    const c = cleanTrackId(id);
    if (!c) return '';
    if (normPlat === 'soundcloud' && !/^(?:sc_|sp_|dz_|dz-|it_|it-|ym_)/i.test(c)) return `sc_${c}`;
    return c;
  };
  const explicitIds = Array.from(new Set([normalizeDiskId(primaryCleanId), normalizeDiskId(secondaryCleanId)].filter(Boolean)));
  // Only fall back to metaCacheId when NO explicit track ID exists (never pollute shared artist::title aliases!)
  const ids = explicitIds.length > 0 ? explicitIds : [getMetaCacheId(meta.artist, meta.title)].filter(Boolean);
  if (!ids.length || !rawStreamUrl) return;
  const mainId = ids[0];
  if (downloadingSet.has(mainId)) return;
  const existingFp = await findCachedFile(mainId);
  const existingIdx = trackMetadataIndex[mainId] || {};
  if (existingFp && streamMatcher.isCachedQualityCompatible(existingIdx.cachedQuality, meta.quality || 'high', existingFp)) return;
  downloadingSet.add(mainId);

  const isHls = rawStreamUrl.includes('.m3u8');
  const ext = isHls ? '.m4a'
            : ((rawStreamUrl.includes('mime=audio%2Fwebm') || rawStreamUrl.includes('mime=audio/webm')) ? '.webm'
            : (rawStreamUrl.includes('.mp3') ? '.mp3' : '.m4a'));
  const tempPath = path.join(CACHE_DIR, `${mainId}.temp${ext}`);
  const finalPath = path.join(CACHE_DIR, `${mainId}${ext}`);

  if (meta.thumbnail) {
    ids.forEach(id => cacheThumbnailToDisk(id, meta.thumbnail).catch(() => {}));
  }

  try {
    if (isHls) {
      const ffmpegBin = resolveBinary('ffmpeg');
      if (!ffmpegBin) return;
      await new Promise((resolve, reject) => {
        const proc = spawn(ffmpegBin, ['-y', '-i', rawStreamUrl, '-vn', '-c:a', 'aac', '-b:a', '192k', tempPath], { windowsHide: true });
        const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} reject(new Error('ffmpeg hls timeout')); }, 120000);
        proc.on('close', code => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error('ffmpeg exit ' + code));
        });
        proc.on('error', err => { clearTimeout(timer); reject(err); });
      });
      const stat = await fs.promises.stat(tempPath);
      if (stat.size > 16000) {
        await fs.promises.rename(tempPath, finalPath);
        for (const id of ids) {
          if (id !== mainId) {
            const aliasPath = path.join(CACHE_DIR, `${id}${ext}`);
            if (!fs.existsSync(aliasPath)) {
              try { await fs.promises.copyFile(finalPath, aliasPath); } catch (_) {}
            }
          }
          saveTrackMetadata(id, {
            id,
            title: meta.title || '',
            artist: meta.artist || '',
            duration: meta.duration || 0,
            thumbnail: meta.thumbnail || '',
            platform: platform || 'soundcloud',
            resolvedId: (meta.sourceMeta && meta.sourceMeta.id) || '',
            userSelected: Boolean(meta.userSelected || (meta.sourceMeta && meta.sourceMeta.userSelected)),
            explicitOffline: Boolean(meta.explicitOffline || (trackMetadataIndex[id] && trackMetadataIndex[id].explicitOffline)),
            sourceMeta: meta.sourceMeta || null,
            cachedQuality: meta.quality || 'high',
            fileSize: stat.size
          });
        }
      } else {
        try { await fs.promises.unlink(tempPath); } catch (_) {}
      }
      return;
    }

    let parsed;
    try { parsed = new URL(rawStreamUrl); } catch (_) { downloadingSet.delete(mainId); return; }
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
    if (parsed.hostname.endsWith('googlevideo.com')) {
      headers['User-Agent'] = googleVideoUserAgent(parsed);
      headers['Range'] = 'bytes=0-';
    }
    const resp = await fetch(rawStreamUrl, { headers, signal: AbortSignal.timeout(45000) });
    if (!resp.ok || !resp.body) throw new Error('HTTP ' + resp.status);
    const arrayBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length > 16000) {
      await fs.promises.writeFile(tempPath, buf);
      await fs.promises.rename(tempPath, finalPath);
      for (const id of ids) {
        if (id !== mainId) {
          const aliasPath = path.join(CACHE_DIR, `${id}${ext}`);
          if (!fs.existsSync(aliasPath)) {
            try { await fs.promises.copyFile(finalPath, aliasPath); } catch (_) {}
          }
        }
        saveTrackMetadata(id, {
          id,
          title: meta.title || '',
          artist: meta.artist || '',
          duration: meta.duration || 0,
          thumbnail: meta.thumbnail || '',
          platform: platform || 'ytmusic',
          resolvedId: (meta.sourceMeta && meta.sourceMeta.id) || '',
          userSelected: Boolean(meta.userSelected || (meta.sourceMeta && meta.sourceMeta.userSelected)),
          explicitOffline: Boolean(meta.explicitOffline || (trackMetadataIndex[id] && trackMetadataIndex[id].explicitOffline)),
          sourceMeta: meta.sourceMeta || null,
          cachedQuality: meta.quality || 'high',
          fileSize: buf.length
        });
      }
    }
  } catch (_) {
    try { if (fs.existsSync(tempPath)) await fs.promises.unlink(tempPath); } catch (_) {}
    downloadingSet.delete(mainId);
    const ytVid = [secondaryCleanId, primaryCleanId].find(x => /^[a-zA-Z0-9_-]{11}$/.test(String(x || '').trim()));
    if (
      ytVid &&
      shouldFallbackToYtDiskDownload({
        rawStreamUrl,
        platform,
        isHls,
        hasFfmpeg: Boolean(resolveBinary('ffmpeg')),
        hasCookies: hasYtLoginCookies(),
        botBlockedUntil: ytBotBlockedUntil,
        now: Date.now()
      })
    ) {
      downloadTrackToDisk('https://www.youtube.com/watch?v=' + ytVid, primaryCleanId || ytVid, platform, meta).catch(() => {});
    }
  } finally {
    downloadingSet.delete(mainId);
  }
}

async function downloadTrackToDisk(trackUrl, trackId, platform, meta = {}) {
  const cleanId = cleanTrackId(trackId);
  if (downloadingSet.has(cleanId) || await findCachedFile(cleanId)) return;
  if (
    shouldSkipYoutubeYtDlp({
      url: trackUrl,
      hasCookies: hasYtLoginCookies(),
      botBlockedUntil: ytBotBlockedUntil,
      now: Date.now()
    })
  ) {
    return;
  }
  downloadingSet.add(cleanId);

  const tempBase = path.join(CACHE_DIR, `${cleanId}.temp`);

  const args = [
    '--no-config',
    '--no-playlist',
    '--no-check-certificates',
    '--no-warnings',
    '-x',
    '--audio-format', 'best',
    '-o', `${tempBase}.%(ext)s`
  ];

  if (platform === 'youtube') {
    args.push('--extractor-args', YT_EXTRACTOR_ARGS);
  }

  args.push(trackUrl);

  if (meta.thumbnail) {
    cacheThumbnailToDisk(cleanId, meta.thumbnail).catch(() => {});
  }

  let cmd;
  try { cmd = ytDlpCommand(args); } catch (e) { downloadingSet.delete(cleanId); try { logger.warn('Download command skipped: ' + (meta.title || trackId)); } catch (_) {} return; }

  bgYtDlp(() => new Promise((done) => {
    const proc = spawn(cmd.bin, cmd.args, { windowsHide: true });
    let downloadTimer = null;
    if (DOWNLOAD_TIMEOUT_MS > 0) {
      downloadTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (e) {}
      }, DOWNLOAD_TIMEOUT_MS);
    }
    let downloadStderr = '';
    if (proc.stdout) proc.stdout.resume();
    if (proc.stderr) proc.stderr.on('data', (d) => { downloadStderr += d.toString(); });
    proc.on('close', async (code) => {
      if (downloadTimer) clearTimeout(downloadTimer);
      downloadingSet.delete(cleanId);
      if (code !== 0 && downloadStderr) {
        if (isYoutubeBotBlockError(downloadStderr)) {
          markYtBotBlocked();
          try { logger.log('warn', `Background cache skipped (YouTube auth required): ${meta.title || trackId}`); } catch (_) {}
        } else {
          try { logger.log('warn', `Background cache skipped: ${downloadStderr.slice(0, 260)}`); } catch (_) {}
        }
      }
      if (code === 0) {
        try {
          const files = await fs.promises.readdir(CACHE_DIR);
          const tempFile = files.map(f => path.join(CACHE_DIR, f)).find(f => f.startsWith(tempBase + '.') && !f.endsWith('.part'));
          if (tempFile) {
            const stat = await fs.promises.stat(tempFile);
            if (stat.size > 60000) {
              const ext = path.extname(tempFile);
              const outputPath = path.join(CACHE_DIR, `${cleanId}${ext}`);
              await fs.promises.rename(tempFile, outputPath);
              const metaCacheId = getMetaCacheId(meta.artist, meta.title);
              const allIds = Array.from(new Set([cleanId, metaCacheId].filter(Boolean)));
              for (const aliasId of allIds) {
                if (aliasId !== cleanId) {
                  const aliasPath = path.join(CACHE_DIR, `${aliasId}${ext}`);
                  if (!fs.existsSync(aliasPath)) {
                    try { await fs.promises.copyFile(outputPath, aliasPath); } catch (_) {}
                  }
                }
                saveTrackMetadata(aliasId, {
                  id: trackId,
                  title: meta.title || '',
                  artist: meta.artist || '',
                  duration: meta.duration || 0,
                  thumbnail: meta.thumbnail || '',
                  platform: platform || 'youtube',
                  fileSize: stat.size
                });
              }
            } else {
              try { await fs.promises.unlink(tempFile); } catch (e) {}
            }
          }
        } catch (e) {}
      } else {
        try { logger.error('Download failure: ' + (meta.title || trackId) + ' (exit code ' + code + ')'); } catch (_) {}
        try {
          const files = await fs.promises.readdir(CACHE_DIR);
          for (const f of files) {
            if (f.startsWith(`${cleanId}.temp`)) {
              try { await fs.promises.unlink(path.join(CACHE_DIR, f)); } catch (e) {}
            }
          }
        } catch (e) {}
      }
      done();
    });
    proc.on('error', (err) => {
      if (downloadTimer) clearTimeout(downloadTimer);
      downloadingSet.delete(cleanId);
      try { logger.error('Download spawn error: ' + (meta.title || trackId), err); } catch (_) {}
      done();
    });
  })).catch(() => { downloadingSet.delete(cleanId); });
}

async function prefetchTrack(trackUrl, trackId, platform) {
  trackUrl = normalizeSoundCloudUrl(trackUrl);
  let cleanId = cleanTrackId(trackId);
  if (!cleanId && trackUrl && trackUrl.includes('v=')) {
    cleanId = cleanTrackId(trackUrl.split('v=')[1].split('&')[0]);
  }
  const quality = 'high';
  const cacheKey = (cleanId || trackUrl).toLowerCase() + '_' + quality;
  if (!cacheKey || prefetchingSet.size > 2) return;
  if (streamUrlCache.has(cacheKey) || prefetchingSet.has(cacheKey) || streamInfoInflight.has(cacheKey)) return;
  prefetchingSet.add(cacheKey);
  let resolveInflight;
  const inflightPromise = new Promise(resolve => { resolveInflight = resolve; });
  streamInfoInflight.set(cacheKey, inflightPromise);
  let streamUrl = null;
  try {
    if (platform === 'soundcloud' || (trackUrl && trackUrl.includes('soundcloud.com'))) {
      streamUrl = await fetchDirectSoundCloudStreamServer(trackUrl || cleanId, '');
    } else if (cleanId && extractYtIdFromAny(cleanId)) {
      streamUrl = await fetchDirectYoutubeStreamServer(cleanId, quality);
    }
    if (streamUrl) {
      const portVal = typeof ACTIVE_PORT !== 'undefined' ? ACTIVE_PORT : PORT;
      const isHls = streamUrl.includes('.m3u8');
      const proxied = 'http://127.0.0.1:' + portVal + '/api/audio-proxy?url=' + encodeURIComponent(streamUrl);
      const data = {
        success: true,
        isLocal: false,
        streamUrl: isHls ? streamUrl : proxied,
        rawStreamUrl: streamUrl,
        proxyUrl: proxied,
        isHls: isHls,
        qualityMeta: describeStreamQualityMeta(streamUrl, quality, 0, false, 0)
      };
      cacheSet(streamUrlCache, cacheKey, { timestamp: Date.now(), data });
      if (cleanId) cacheSet(streamUrlCache, cleanId + '_' + quality, { timestamp: Date.now(), data });
    }
  } catch (_) {
  } finally {
    resolveInflight(streamUrl);
    if (streamInfoInflight.get(cacheKey) === inflightPromise) {
      streamInfoInflight.delete(cacheKey);
    }
    prefetchingSet.delete(cacheKey);
  }
}

const YTM_SONGS_PARAMS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';
let ytmFailUntil = 0;
let ytmFailCount = 0;

async function ytmSearchRequest(query, params = YTM_SONGS_PARAMS, attempt = 0, timeoutMs = 10000, maxRetries = 2) {
  const reqBody = {
    context: { client: { clientName: 'WEB_REMIX', clientVersion: YTM_CLIENT_VERSION, hl: 'en', gl: 'US' } },
    query
  };
  if (params) reqBody.params = params;
  const body = JSON.stringify(reqBody);

  if (typeof global.riffSessionFetch === 'function') {
    return global.riffSessionFetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    }).then(r => {
      if (!r.ok) throw new Error('status ' + r.status);
      return r.json();
    });
  }

  return new Promise((resolve, reject) => {
    const doSessionFallback = () => {
      if (typeof global.riffSessionFetch === 'function') {
        return global.riffSessionFetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://music.youtube.com',
            'Referer': 'https://music.youtube.com/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          },
          body,
          signal: AbortSignal.timeout(7000)
        }).then(r => r.json()).then(resolve).catch(reject);
      }
      return false;
    };

    const req = https.request({
      hostname: 'music.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      agent: attempt === 0 ? keepAliveHttpsAgent : false,
      family: 4,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Origin': 'https://music.youtube.com',
        'Referer': 'https://music.youtube.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
      }
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        try { logger.log('warn', `ytmusic search status ${res.statusCode}`); } catch (_) {}
        res.resume();
        if (typeof global.riffSessionFetch === 'function') {
          return doSessionFallback();
        }
        return reject(new Error(`ytmusic status ${res.statusCode}`));
      }
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          try { logger.log('warn', `ytmusic search parse error: ${err.message}`); } catch (_) {}
          if (typeof global.riffSessionFetch === 'function') {
            return doSessionFallback();
          }
          reject(err);
        }
      });
    });
    let retryStarted = false;
    const retryOrReject = (err) => {
      if (retryStarted) return;
      retryStarted = true;
      if (attempt < maxRetries) {
        return resolve(ytmSearchRequest(query, params, attempt + 1, timeoutMs, maxRetries));
      }
      if (typeof global.riffSessionFetch === 'function') {
        return doSessionFallback();
      }
      try { logger.log('warn', `ytmusic search error: ${err.message}`); } catch (_) {}
      reject(err);
    };
    req.on('timeout', () => {
      req.destroy();
      retryOrReject(new Error('The operation was aborted due to timeout'));
    });
    req.on('error', (err) => {
      if (/ECONNRESET|socket hang up|EPIPE|ETIMEDOUT/i.test(err && err.message || '')) {
        return retryOrReject(err);
      }
      if (typeof global.riffSessionFetch === 'function') {
        return doSessionFallback();
      }
      try { logger.log('warn', `ytmusic search error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

function parseYtmDuration(text) {
  if (!text || !/^\d+(:\d{1,2}){1,2}$/.test(text.trim())) return 0;
  return text.trim().split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
}

function parseYtmSongs(json) {
  const out = [];
  const tabs = (json && json.contents && json.contents.tabbedSearchResultsRenderer && json.contents.tabbedSearchResultsRenderer.tabs) || [];
  const sections = (tabs[0] && tabs[0].tabRenderer && tabs[0].tabRenderer.content && tabs[0].tabRenderer.content.sectionListRenderer && tabs[0].tabRenderer.content.sectionListRenderer.contents) || [];
  for (const section of sections) {
    const items = [];
    if (section && section.musicShelfRenderer && Array.isArray(section.musicShelfRenderer.contents)) {
      items.push(...section.musicShelfRenderer.contents);
    }
    if (section && section.itemSectionRenderer && Array.isArray(section.itemSectionRenderer.contents)) {
      items.push(...section.itemSectionRenderer.contents);
    }
    if (section && section.musicCardShelfRenderer && Array.isArray(section.musicCardShelfRenderer.contents)) {
      items.push(...section.musicCardShelfRenderer.contents);
    }
    for (const wrap of items) {
      const r = wrap && wrap.musicResponsiveListItemRenderer;
      if (!r) continue;
      const cols = r.flexColumns || [];
      const runsOf = (i) => (cols[i] && cols[i].musicResponsiveListItemFlexColumnRenderer && cols[i].musicResponsiveListItemFlexColumnRenderer.text && cols[i].musicResponsiveListItemFlexColumnRenderer.text.runs) || [];
      const overlay = r.overlay && r.overlay.musicItemThumbnailOverlayRenderer && r.overlay.musicItemThumbnailOverlayRenderer.content && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer;
      const videoId = (r.playlistItemData && r.playlistItemData.videoId) || (overlay && overlay.playNavigationEndpoint && overlay.playNavigationEndpoint.watchEndpoint && overlay.playNavigationEndpoint.watchEndpoint.videoId);
      if (!videoId || !/^[\w-]{11}$/.test(videoId)) continue;

      const title = runsOf(0).map((x) => x.text).join('').trim();
      const segments = [];
      let cur = [];
      for (const run of runsOf(1)) {
        if (run.text === ' • ') { segments.push(cur.join('').trim()); cur = []; } else cur.push(run.text);
      }
      segments.push(cur.join('').trim());
      const clean = segments.filter((s) => s && !/^(song|video)$/i.test(s));
      let duration = 0;
      if (clean.length && parseYtmDuration(clean[clean.length - 1])) duration = parseYtmDuration(clean.pop());
      const artist = (clean[0] || '').replace(/\s*-\s*Topic$/i, '').trim();
      const album = clean[1] || '';

      const thumbs = (r.thumbnail && r.thumbnail.musicThumbnailRenderer && r.thumbnail.musicThumbnailRenderer.thumbnail && r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails) || [];
      let thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      thumbnail = thumbnail.replace(/=w\d+-h\d+[^&]*$/, '=w544-h544');

      const isExplicit = Boolean(
        (r.badges && r.badges.some((b) => {
          const badge = b.musicInlineBadgeRenderer;
          return badge && (
            badge.icon?.iconType === 'MUSIC_EXPLICIT_BADGE' ||
            /explicit|нецензурн|18\+/i.test(badge.accessibilityData?.accessibilityData?.label || '')
          );
        })) ||
        isTextExplicit(title) ||
        isTextExplicit(album)
      );

      if (!title || (duration && duration < 30)) continue;
      out.push({ id: videoId, title, artist: artist || 'Unknown Artist', album, duration, thumbnail, isExplicit });
    }
  }
  return out;
}

async function searchYtmTracks(query, limit = 16) {
  const cacheKey = `ytm_vibe:${limit}:${String(query || '').trim().toLowerCase()}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }
  try {
    const json = await ytmSearchRequest(query);
    const songs = parseYtmSongs(json).slice(0, limit);
    const tracks = songs.map(s => {
      ytArtistCache.set(s.id, s.artist);
      return {
        id: s.id,
        title: s.title,
        artist: s.artist,
        duration: s.duration || 180,
        thumbnail: s.thumbnail || `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${s.id}`,
        platform: 'youtube',
        isExplicit: !!s.isExplicit
      };
    });
    if (tracks.length > 0) {
      searchCache.set(cacheKey, tracks);
      setTimeout(() => { searchCache.delete(cacheKey); }, 300000);
    }
    return tracks;
  } catch (e) {
    try {
      const dy = await directYoutubeSearch(query, true);
      return (dy || []).slice(0, limit).map(t => ({
        ...t,
        platform: 'youtube'
      }));
    } catch (_) {
      return [];
    }
  }
}

function cleanTitleForMatching(t) {
  return (t || '')
    .toLowerCase()
    .replace(/\s*[\(\[][^\)\]]*(?:official|audio|video|lyrics|клип|трек|prod|feat|ft|slowed|reverb|remix)[^\)\]]*[\)\]]/gi, '')
    .replace(/[\(\)\[\]\{\}\-–—_\/\\\"\'ᐸ><,.:;!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fetchDeezerExplicitTitles(query) {
  return new Promise((resolve) => {
    const cleanQ = (query || '').replace(/\s*(official|audio|video|lyrics|клип|трек|slowed|reverb)\b/gi, '').trim();
    if (!cleanQ) return resolve([]);
    const url = `https://api.deezer.com/search?q=${encodeURIComponent(cleanQ)}&limit=50`;
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 4000 }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          const list = [];
          if (json && Array.isArray(json.data)) {
            for (const t of json.data) {
              if (t && (t.explicit_lyrics || t.explicit_content_lyrics === 1 || t.explicit_content_lyrics)) {
                list.push({
                  title: t.title || '',
                  clean: cleanTitleForMatching(t.title),
                  artist: (t.artist && t.artist.name) || ''
                });
              }
            }
          }
          resolve(list);
        } catch (_) {
          resolve([]);
        }
      });
    }).on('error', () => resolve([]));
  });
}

async function fetchSoundCloudSearch(query, limit = 20) {
  try {
    let cid = await refreshSoundCloudClientId(false);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=${limit}&client_id=${cid}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
        });
        if (sr.status === 401 || sr.status === 403) {
          cid = await refreshServerScClientId();
          continue;
        }
        if (sr.ok) {
          const sj = await sr.json();
          const col = (sj && Array.isArray(sj.collection)) ? sj.collection : [];
          const tracks = col.filter(t => t && t.id && t.title).map(t => {
            const rawThumb = t.artwork_url || (t.user && t.user.avatar_url) || '';
            const thumbnail = rawThumb ? rawThumb.replace('-large', '-t500x500') : '';
            return {
              id: String(t.id),
              title: t.title || 'untitled',
              artist: (t.user && (t.user.username || t.user.name)) || (t.publisher_metadata && t.publisher_metadata.artist) || 'unknown artist',
              duration: Math.round((t.duration || t.full_duration || 0) / 1000),
              thumbnail: thumbnail || rawThumb,
              url: normalizeSoundCloudUrl(t.permalink_url || ''),
              platform: 'soundcloud',
              isCached: false
            };
          });
          if (tracks.length > 0) return tracks;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return [];
}

async function fetchMetadataSearchFallback(query, limit = 24) {
  const q = String(query || '').trim();
  if (!q) return [];
  const dedupeStudioTracks = (rawList) => {
    const byKey = new Map();
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    for (const item of rawList) {
      if (!item || !item.title) continue;
      const k = `${norm(item.title)}|${norm(item.artist)}`;
      const existing = byKey.get(k);
      if (!existing) {
        byKey.set(k, item);
      } else {
        // Prefer the duplicate that actually carries cover art and a realistic album title
        const curScore = (item.cover ? 2 : 0) + (item.album ? 1 : 0);
        const prevScore = (existing.cover ? 2 : 0) + (existing.album ? 1 : 0);
        if (curScore > prevScore) byKey.set(k, item);
      }
    }
    return Array.from(byKey.values()).slice(0, limit);
  };
  try {
    const fetchLim = Math.min(50, Math.max(limit * 2, 32));
    const dzData = await httpGetJson('https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=' + fetchLim, 5000);
    if (dzData && Array.isArray(dzData.data) && dzData.data.length > 0) {
      const mapped = dzData.data.filter(item => item && item.title).map(item => {
        const art = stripYoutubeTopic(item.artist?.name || 'Unknown Artist');
        const cover = item.album?.cover_big || item.album?.cover_medium || item.album?.cover_xl || item.album?.cover || item.artist?.picture_medium || item.artist?.picture || '';
        return {
          id: 'dz_' + item.id,
          title: item.title,
          artist: art,
          album: item.album?.title || '',
          duration: Number(item.duration) || 180,
          thumbnail: cover,
          cover: cover,
          url: '',
          searchQuery: (art + ' - ' + item.title).trim(),
          platform: 'ytmusic',
          source: 'deezer',
          isExplicit: Boolean(item.explicit_lyrics || item.explicit_content_lyrics === 1)
        };
      });
      return dedupeStudioTracks(mapped);
    }
  } catch (_) {}
  try {
    const itData = await httpGetJson('https://itunes.apple.com/search?term=' + encodeURIComponent(q) + '&entity=song&limit=' + Math.min(50, limit * 2), 5000);
    if (itData && Array.isArray(itData.results) && itData.results.length > 0) {
      const mapped = itData.results.filter(item => item && item.trackName).map(item => {
        const art = item.artistName || 'Unknown Artist';
        const cover = (item.artworkUrl100 || '').replace('100x100', '600x600');
        return {
          id: 'it_' + item.trackId,
          title: item.trackName,
          artist: art,
          album: item.collectionName || '',
          duration: Math.round((item.trackTimeMillis || 180000) / 1000),
          thumbnail: cover,
          cover: cover,
          url: '',
          searchQuery: (art + ' - ' + item.trackName).trim(),
          platform: 'ytmusic',
          source: 'itunes',
          isExplicit: item.trackExplicitness === 'explicit'
        };
      });
      return dedupeStudioTracks(mapped);
    }
  } catch (_) {}
  return [];
}

const SPOTIFY_SEARCH_DESKTOP_HASH = 'fcad5a3e0d5af727fb76966f06971c19cfa2275e6ff7671196753e008611873c';
let cachedSpotifyAnonToken = '';
let cachedSpotifyAnonExpiresAt = 0;
let spotifyAnonTokenInflight = null;

async function getSpotifyAnonymousToken(forceRefresh = false) {
  if (!forceRefresh && cachedSpotifyAnonToken && Date.now() < cachedSpotifyAnonExpiresAt - 60000) {
    return cachedSpotifyAnonToken;
  }
  if (!forceRefresh && spotifyAnonTokenInflight) {
    return spotifyAnonTokenInflight;
  }
  spotifyAnonTokenInflight = (async () => {
    try {
      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
      const emb = await fetchSpotifyEmbedByKind('track', '4cOdK2wGLETKBW3PvgPWqT', ua);
      if (!emb || emb.status !== 200 || !emb.body) return '';
      const m = emb.body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!m) return '';
      const parsed = JSON.parse(m[1]);
      const session = parsed?.props?.pageProps?.state?.settings?.session;
      const tok = session?.accessToken;
      if (tok && typeof tok === 'string') {
        cachedSpotifyAnonToken = tok;
        const expMs = Number(session?.accessTokenExpirationTimestampMs) || (Date.now() + 50 * 60 * 1000);
        cachedSpotifyAnonExpiresAt = expMs;
        return tok;
      }
    } catch (_) {}
    return '';
  })();
  try {
    return await spotifyAnonTokenInflight;
  } finally {
    spotifyAnonTokenInflight = null;
  }
}

function querySpotifyPathfinderSearchRaw(accessToken, searchTerm, limit = 24) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      variables: {
        searchTerm,
        offset: 0,
        limit: Math.max(5, Math.min(50, limit)),
        numberOfTopResults: 5,
        includeAudiobooks: false,
        includeArtistHasConcertsField: false,
        includePreReleases: false,
        includeLocalConcertsField: false
      },
      operationName: 'searchDesktop',
      extensions: {
        persistedQuery: { version: 1, sha256Hash: SPOTIFY_SEARCH_DESKTOP_HASH }
      }
    });
    const req = https.request(SPOTIFY_PATHFINDER_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://open.spotify.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
      },
      timeout: 9000
    }, (r) => {
      let b = '';
      r.on('data', (c) => { b += c; });
      r.on('end', () => {
        if (r.statusCode === 401) return resolve({ unauthorized: true });
        if (r.statusCode !== 200) return resolve(null);
        try { resolve(JSON.parse(b)); } catch (_) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(payload);
    req.end();
  });
}

async function fetchSpotifyPathfinderSearch(qStr, limit = 24) {
  let token = await getSpotifyAnonymousToken(false);
  if (!token) return [];
  let resJson = await querySpotifyPathfinderSearchRaw(token, qStr, limit);
  if (resJson && resJson.unauthorized) {
    token = await getSpotifyAnonymousToken(true);
    if (!token) return [];
    resJson = await querySpotifyPathfinderSearchRaw(token, qStr, limit);
  }
  const items = resJson?.data?.searchV2?.tracksV2?.items;
  if (!Array.isArray(items) || items.length === 0) return [];

  const tracks = [];
  for (const wrapper of items) {
    const d = wrapper?.item?.data;
    if (!d || !d.name) continue;
    const spId = d.id || (typeof d.uri === 'string' && d.uri.startsWith('spotify:track:') ? d.uri.split(':').pop() : '');
    if (!spId) continue;
    const artist = (d.artists?.items || [])
      .map((a) => a?.profile?.name)
      .filter(Boolean)
      .join(', ') || 'Unknown Artist';
    const sources = Array.isArray(d.albumOfTrack?.coverArt?.sources) ? d.albumOfTrack.coverArt.sources : [];
    const bestImg = sources.slice().sort((a, b) => (Number(b?.width) || 0) - (Number(a?.width) || 0))[0]?.url || '';
    const durMs = Number(d.duration?.totalMilliseconds || d.duration_ms) || 180000;
    tracks.push({
      id: 'sp_' + spId,
      title: d.name,
      artist,
      album: d.albumOfTrack?.name || '',
      duration: Math.max(1, Math.round(durMs / 1000)),
      thumbnail: bestImg,
      cover: bestImg,
      url: '',
      spotifyUrl: `https://open.spotify.com/track/${spId}`,
      searchQuery: `${artist} - ${d.name}`.trim(),
      platform: 'spotify',
      source: 'spotify',
      isExplicit: d.contentRating?.label === 'EXPLICIT'
    });
  }
  return tracks;
}

async function fetchSpotifySearchPool(qStr, limit = 24) {
  const q = String(qStr || '').trim();
  if (!q) return [];
  const cap = Math.max(10, Math.min(50, limit));

  // 1) Authenticated Spotify Web API search (when user connected Spotify in Settings -> Integrations)
  try {
    loadSpotifyAuth();
    if (spotifyAuth && (spotifyAuth.token || spotifyAuth.refreshToken)) {
      const spResp = await spotifyGetWithRetry(
        `https://api.spotify.com/v1/search?type=track&limit=${cap}&q=${encodeURIComponent(q)}`
      );
      if (spResp && spResp.status >= 200 && spResp.status < 300) {
        const spData = JSON.parse(spResp.body);
        const items = spData?.tracks?.items || [];
        const tracks = items.filter(item => item && item.name).map(item => {
          const artist = (item.artists || []).map(a => a?.name).filter(Boolean).join(', ') || 'Unknown Artist';
          const cover = item.album?.images?.[0]?.url || item.album?.images?.[1]?.url || '';
          return {
            id: 'sp_' + item.id,
            title: item.name,
            artist,
            album: item.album?.name || '',
            duration: Math.round((item.duration_ms || 180000) / 1000),
            thumbnail: cover,
            cover,
            url: '',
            spotifyUrl: item.external_urls?.spotify || (item.id ? `https://open.spotify.com/track/${item.id}` : ''),
            searchQuery: `${artist} - ${item.name}`.trim(),
            platform: 'spotify',
            source: 'spotify',
            isExplicit: Boolean(item.explicit)
          };
        });
        if (tracks.length > 0) return cleanSearchResults(tracks, q);
      }
    }
  } catch (_) {}

  // 2) Clientless Spotify Pathfinder Web Search (anonymous embed session token — works without OAuth or Client Secret)
  try {
    const pfTracks = await fetchSpotifyPathfinderSearch(q, cap);
    if (pfTracks && pfTracks.length > 0) {
      return cleanSearchResults(pfTracks, q);
    }
  } catch (_) {}

  // 3) Official studio metadata catalog fallback (Deezer / iTunes) only if Spotify endpoints are unreachable
  const catalog = await fetchMetadataSearchFallback(q, cap);
  const mapped = catalog.map(item => ({
    ...item,
    platform: 'spotify',
    source: item.source || (String(item.id || '').startsWith('dz_') ? 'deezer' : 'itunes')
  }));

  const COVER_NOISE_RE = /karaoke|originally performed|tribute|cover version|in the style of|instrumental version|lullaby|orchestra|string quartet|piano version|8-bit|twinkle twinkle/i;
  const queryHasNoiseWord = COVER_NOISE_RE.test(q);
  const queryLower = q.toLowerCase();
  const sortedFallback = mapped
    .map((item, idx) => {
      let score = 0;
      const titleArtistText = `${item.title || ''} ${item.artist || ''}`;
      if (!queryHasNoiseWord && COVER_NOISE_RE.test(titleArtistText)) {
        score -= 10;
      }
      const artistTokens = String(item.artist || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/i)
        .filter((tok) => tok.length >= 2);
      if (artistTokens.some((tok) => queryLower.includes(tok))) {
        score += 5;
      }
      return { item, idx, score };
    })
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map((entry) => entry.item);
  return cleanSearchResults(sortedFallback, q);
}

async function ytmusicSearch(query, options = {}) {
  const limit = typeof options === 'number' ? options : (typeof options === 'object' && options?.limit) || 0;
  const timeoutMs = (typeof options === 'object' && options?.timeoutMs) || 10000;
  const maxRetries = (typeof options === 'object' && Number.isInteger(options?.maxRetries)) ? options.maxRetries : 2;
  const useFallback = typeof options === 'object' && options?.fallback !== false;
  let json;
  try {
    json = await ytmSearchRequest(query, YTM_SONGS_PARAMS, 0, timeoutMs, maxRetries);
  } catch (_) {
    if (!useFallback) return [];
    try {
      const fbTracks = await directYoutubeSearch(query, true).then(tracks => tracks || []);
      return limit > 0 ? fbTracks.slice(0, limit) : fbTracks;
    } catch (_) { return []; }
  }
  try {
    let songs = parseYtmSongs(json);
    if (songs && songs.length > 0) {
      if (limit > 0) songs = songs.slice(0, limit);
      return songs.map(s => {
        const isTopicChannel = /\s-\s*topic\b/i.test(s.artist || '');
        const artist = stripYoutubeTopic(s.artist);
        ytArtistCache.set(s.id, artist);
        return {
          id: s.id,
          title: s.title,
          artist: stripYoutubeTopic(artist),
          album: s.album,
          duration: s.duration || 180,
          thumbnail: s.thumbnail || `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${s.id}`,
          platform: 'ytmusic',
          isTopicChannel,
          isExplicit: !!s.isExplicit
        };
      });
    }
  } catch (_) {}
  if (!useFallback) return [];
  return [];
}

async function fetchRiffLibraryPool(qStr) {
  const isVariantOrEditQuery = /\b(slowed|reverb(?:ed)?|sped\s*up|speed\s*up|nightcore|daycore|8d|remix|mashup|live|acoustic|cover)\b/i.test(qStr || '');
  const [ytmTracks, ytDirectInitial, scTracks] = await Promise.all([
    ytmusicSearch(qStr).catch(() => []),
    isVariantOrEditQuery ? directYoutubeSearch(qStr, false, 28).catch(() => []) : Promise.resolve([]),
    fetchSoundCloudSearch(qStr, 25).catch(() => [])
  ]);

  let ytDirectTracks = Array.isArray(ytDirectInitial) ? ytDirectInitial : [];
  if (!isVariantOrEditQuery) {
    const ytmArr = Array.isArray(ytmTracks) ? ytmTracks : [];
    const hasStrongYtmMatch = ytmArr.slice(0, 4).some((t) => scoreSearchTrackRelevance(t, qStr, 0) >= 85);
    if (ytmArr.length === 0 || !hasStrongYtmMatch) {
      ytDirectTracks = (await directYoutubeSearch(qStr, false, 28).catch(() => [])) || [];
    }
  }

  const ytmList = (Array.isArray(ytmTracks) ? ytmTracks : [])
    .filter((t) => isAuthenticStudioTrackServer(t, qStr))
    .map(t => ({
      ...t,
      platform: t.platform === 'soundcloud' ? 'soundcloud' : 'ytmusic'
    }));
  const ytDirectList = ytDirectTracks
    .filter((t) => isAuthenticStudioTrackServer(t, qStr))
    .map(t => ({
      ...t,
      platform: t.platform || 'youtube'
    }));
  const scList = (Array.isArray(scTracks) ? scTracks : [])
    .filter((t) => isAuthenticStudioTrackServer(t, qStr))
    .map(t => ({
      ...t,
      platform: 'soundcloud'
    }));

  // Combine official YouTube Music catalog + YouTube direct matches (critical for slowed/reverb/edits) + non-duplicate SoundCloud tracks
  const ytmKeys = new Set(ytmList.map(t => getTrackNormalizedKey(t.artist || '', t.title || '')).filter(Boolean));
  const combined = [...ytmList, ...ytDirectList];
  for (const sc of scList) {
    const k = getTrackNormalizedKey(sc.artist || '', sc.title || '');
    if (k && ytmKeys.has(k) && !isVariantOrEditQuery) continue;
    combined.push(sc);
  }

  return cleanSearchResults(combined, qStr);
}

async function handleSearch(req, res, query, platform = 'ytmusic', limit = 12, offset = 0) {
  limit = Math.max(1, parseInt(limit, 10) || 12);
  offset = Math.max(0, parseInt(offset, 10) || 0);
  const qStr = String(query || '').trim();
  if (!qStr) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, tracks: [], hasMore: false }));
  }

  const poolCacheKey = `pool:${platform}:${qStr.toLowerCase()}`;
  let pool = searchCache.get(poolCacheKey);

  if (offset === 0 && (!pool || !Array.isArray(pool))) {
    if (platform === 'rifflibrary') {
      pool = await fetchRiffLibraryPool(qStr);
      const riffCacheKey = `pool:rifflibrary:${qStr.toLowerCase()}`;
      searchCache.set(riffCacheKey, pool);
      setTimeout(() => { searchCache.delete(riffCacheKey); }, 300000);
      const sliced = pool.slice(0, limit);
      await Promise.all(sliced.map(async t => {
        if (t.isCached === undefined && t.id) {
          t.isCached = !!(await findCachedFile(t.id));
        }
      }));
      if (sliced[0] && sliced[0].url) {
        prefetchTrack(sliced[0].url, sliced[0].id, sliced[0].platform || 'youtube').catch(() => {});
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        tracks: sliced,
        hasMore: limit < pool.length
      }));
    }

    if (platform === 'soundcloud') {
      pool = (await fetchSoundCloudSearch(qStr, 40).catch(() => [])) || [];
      pool = cleanSearchResults(pool, qStr);
      searchCache.set(poolCacheKey, pool);
      setTimeout(() => { searchCache.delete(poolCacheKey); }, 300000);
      const sliced = pool.slice(0, limit);
      await Promise.all(sliced.map(async t => {
        if (t.isCached === undefined && t.id) {
          t.isCached = !!(await findCachedFile(t.id));
        }
      }));
      if (sliced[0] && sliced[0].url) {
        prefetchTrack(sliced[0].url, sliced[0].id, sliced[0].platform || 'soundcloud').catch(() => {});
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        tracks: sliced,
        hasMore: limit < pool.length
      }));
    }

    if (platform === 'youtube') {
      pool = (await directYoutubeSearch(qStr, false, 40).catch(() => [])) || [];
      pool = cleanSearchResults(pool, qStr);
      if (pool.length === 0) {
        pool = await fetchMetadataSearchFallback(qStr, 30);
      }
      searchCache.set(poolCacheKey, pool);
      setTimeout(() => { searchCache.delete(poolCacheKey); }, 300000);
      const sliced = pool.slice(0, limit);
      await Promise.all(sliced.map(async t => {
        if (t.isCached === undefined && t.id) {
          t.isCached = !!(await findCachedFile(t.id));
        }
      }));
      if (sliced[0] && sliced[0].url) {
        prefetchTrack(sliced[0].url, sliced[0].id, sliced[0].platform || 'youtube').catch(() => {});
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        tracks: sliced,
        hasMore: limit < pool.length
      }));
    }

    if (platform === 'spotify') {
      pool = await fetchSpotifySearchPool(qStr, 30);
      searchCache.set(poolCacheKey, pool);
      setTimeout(() => { searchCache.delete(poolCacheKey); }, 300000);
      const sliced = pool.slice(0, limit);
      await Promise.all(sliced.map(async t => {
        if (t.isCached === undefined && t.id) {
          t.isCached = !!(await findCachedFile(t.id));
        }
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        tracks: sliced,
        hasMore: limit < pool.length
      }));
    }

    if (platform === 'ytmusic') {
      const ytmTracks = (await ytmusicSearch(qStr).catch(() => [])) || [];
      if (ytmTracks.length > 0) {
        pool = ytmTracks.map(t => ({ ...t, platform: 'ytmusic' }));
      } else {
        pool = (await directYoutubeSearch(qStr, false, 40).catch(() => [])) || [];
      }
      pool = cleanSearchResults(pool, qStr);
      if (pool.length === 0) {
        pool = await fetchMetadataSearchFallback(qStr, 30);
      }
      searchCache.set(poolCacheKey, pool);
      setTimeout(() => { searchCache.delete(poolCacheKey); }, 300000);
      const sliced = pool.slice(0, limit);
      await Promise.all(sliced.map(async t => {
        if (t.isCached === undefined && t.id) {
          t.isCached = !!(await findCachedFile(t.id));
        }
      }));
      if (sliced[0] && sliced[0].url) {
        prefetchTrack(sliced[0].url, sliced[0].id, sliced[0].platform || 'youtube').catch(() => {});
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        tracks: sliced,
        hasMore: limit < pool.length
      }));
    }
  }

  if (!pool || !Array.isArray(pool)) {
    if (platform === 'rifflibrary') {
      pool = await fetchRiffLibraryPool(qStr);
    } else if (platform === 'spotify') {
      pool = await fetchSpotifySearchPool(qStr, 30);
    } else if (platform === 'soundcloud') {
      pool = (await fetchSoundCloudSearch(qStr, 40).catch(() => [])) || [];
    } else if (platform === 'youtube') {
      pool = (await directYoutubeSearch(qStr, false, 40).catch(() => [])) || [];
    } else {
      const ytmTracks = (await ytmusicSearch(qStr).catch(() => [])) || [];
      if (ytmTracks.length > 0) {
        pool = ytmTracks.map(t => ({ ...t, platform: 'ytmusic' }));
      } else {
        pool = (await directYoutubeSearch(qStr, false, 40).catch(() => [])) || [];
      }
    }
    if (platform !== 'rifflibrary' && platform !== 'spotify') {
      pool = cleanSearchResults(pool, qStr);
      if ((platform === 'ytmusic' || platform === 'youtube') && pool.length === 0) {
        pool = await fetchMetadataSearchFallback(qStr, 30);
      }
    }
    searchCache.set(poolCacheKey, pool);
    setTimeout(() => { searchCache.delete(poolCacheKey); }, 300000);
  }

  const sliced = pool.slice(offset, offset + limit);
  await Promise.all(sliced.map(async t => {
    if (t.isCached === undefined && t.id) {
      t.isCached = !!(await findCachedFile(t.id));
    }
  }));

  if (offset === 0 && sliced[0] && sliced[0].url) {
    prefetchTrack(sliced[0].url, sliced[0].id, sliced[0].platform || 'youtube').catch(() => {});
  }

  const result = {
    success: true,
    tracks: sliced,
    hasMore: (offset + limit) < pool.length
  };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify(result));
}

const HARD_AI_SLOP_RE = /\b(ai\s*cover|ai\s*generated|ai\s*music|ai\s*song|ai\s*version|suno|udio|type\s*beat|free\s*beat|royalty\s*free|no\s*copyright|copyright\s*free|\bncs\b|ringtone|sound\s*effect|1\s*hour|10\s*hours|full\s*album|compilation|mashup\s*mix)\b/i;
const OPTIONAL_NON_STUDIO_RE = /\b(8d\s*audio|karaoke|backing\s*track|instrumental\s*version)\b/i;

function isAuthenticStudioTrackServer(track, userQuery = '') {
  if (!track || typeof track !== 'object') return false;
  const title = String(track.title || '').trim();
  const artist = String(track.artist || '').trim();
  if (!title || title.length < 2 || /^untitled$/i.test(title)) return false;
  if (!artist || /^unknown(\s+artist)?$/i.test(artist)) return false;
  const combined = `${title} ${artist}`;
  if (HARD_AI_SLOP_RE.test(combined)) return false;
  if (OPTIONAL_NON_STUDIO_RE.test(combined) && !OPTIONAL_NON_STUDIO_RE.test(String(userQuery || ''))) {
    return false;
  }
  const dur = Number(track.duration) || 0;
  if (dur > 0 && (dur < 55 || dur > 680)) return false;
  return true;
}

async function fetchTasteTopUpTracks(seedArtists = [], avoidKeys = new Set(), needed = 16) {
  const cleanArtists = [];
  const seenArt = new Set();
  for (const raw of (seedArtists || [])) {
    const primary = String(raw || '').split(/,|&|feat\.|ft\./i)[0].trim();
    if (!primary || primary.length < 2) continue;
    const low = primary.toLowerCase();
    if (seenArt.has(low)) continue;
    seenArt.add(low);
    cleanArtists.push(primary);
    if (cleanArtists.length >= 5) break;
  }
  if (!cleanArtists.length) return [];

  const batches = await Promise.all(cleanArtists.map(async (art) => {
    const [dzRelated, ytmHits] = await Promise.all([
      dzRelatedTracks(art).catch(() => []),
      ytmusicSearch(`${art} official audio`, 6).catch(() => [])
    ]);
    const mappedYtm = (Array.isArray(ytmHits) ? ytmHits : []).map((item) => ({
      id: item.id || '',
      title: item.title || '',
      artist: stripYoutubeTopic(item.artist || art),
      thumbnail: item.thumbnail || (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : ''),
      cover: item.thumbnail || (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : ''),
      duration: Number(item.duration) || 0,
      platform: 'ytmusic',
      source: 'ytmusic',
      url: item.url || (item.id ? `https://www.youtube.com/watch?v=${item.id}` : '')
    }));
    const mappedDz = (Array.isArray(dzRelated) ? dzRelated : []).slice(0, 8).map((item) => ({
      id: item.id ? (String(item.id).startsWith('dz') ? item.id : `dz-${item.id}`) : '',
      title: item.title || '',
      artist: item.artist || '',
      thumbnail: item.thumbnail || item.cover || '',
      cover: item.cover || item.thumbnail || '',
      duration: Number(item.duration) || 0,
      platform: 'ytmusic',
      source: 'deezer',
      url: ''
    }));
    return [...mappedYtm, ...mappedDz];
  }));

  const out = [];
  const perArtist = {};
  const seenCovers = new Set();
  const maxRound = Math.max(...batches.map((b) => b.length), 0);
  for (let i = 0; i < maxRound && out.length < needed; i++) {
    for (const batch of batches) {
      const t = batch[i];
      if (!t || !isAuthenticStudioTrackServer(t)) continue;
      const k = getTrackNormalizedKey(t.artist, t.title);
      if (!k || avoidKeys.has(k)) continue;
      const cUrl = String(t.cover || t.thumbnail || '').trim().toLowerCase();
      if (cUrl && seenCovers.has(cUrl)) continue;
      const aNorm = normalizeArtistName(t.artist);
      if ((perArtist[aNorm] || 0) >= 2) continue;
      avoidKeys.add(k);
      if (cUrl) seenCovers.add(cUrl);
      perArtist[aNorm] = (perArtist[aNorm] || 0) + 1;
      out.push(t);
      if (out.length >= needed) break;
    }
  }
  return out;
}

async function handleVibeRecommendations(req, res, payload) {
  const historyTracks = Array.isArray(payload?.history) ? payload.history : [];
  const favoriteTracks = Array.isArray(payload?.favorites) ? payload.favorites : [];
  const platform = 'youtube';
  const limit = Math.max(4, Math.min(parseInt(payload?.limit || '20', 10) || 20, 32));
  const needOnlinePlaylist = Boolean(payload?.needOnlinePlaylist);
  const tasteProfile = (payload?.tasteProfile && typeof payload.tasteProfile === 'object') ? payload.tasteProfile : null;
  const clientProfile = payload?.clientProfile || (tasteProfile ? {
    topArtists: (Array.isArray(tasteProfile.topArtists) ? tasteProfile.topArtists : []).map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
  } : null);

  // Merge TasteEngine weighted seeds + negative-feedback skip-penalized artists/keys
  const mergedSeeds = [];
  const seenSeedK = new Set();
  const pushSeed = (s) => {
    if (!s || (!s.title && !s.artist)) return;
    const k = getTrackNormalizedKey(s.artist || '', s.title || '') || String(s.id || '');
    if (!k || seenSeedK.has(k)) return;
    seenSeedK.add(k);
    mergedSeeds.push(s);
  };
  if (tasteProfile && Array.isArray(tasteProfile.seedTracks)) tasteProfile.seedTracks.forEach(pushSeed);
  if (Array.isArray(payload?.seeds)) payload.seeds.forEach(pushSeed);

  const mergedAvoidArtists = new Set(
    [
      ...(Array.isArray(payload?.avoid?.artists) ? payload.avoid.artists : []),
      ...(Array.isArray(tasteProfile?.avoidArtists) ? tasteProfile.avoidArtists : [])
    ].map(normalizeArtistName).filter(Boolean)
  );
  const mergedAvoidKeys = new Set(
    [
      ...(Array.isArray(payload?.avoid?.keys) ? payload.avoid.keys : []),
      ...(Array.isArray(tasteProfile?.avoidKeys) ? tasteProfile.avoidKeys : [])
    ].filter(Boolean)
  );

  const extra = {
    seeds: mergedSeeds,
    avoid: {
      keys: Array.from(mergedAvoidKeys),
      artists: Array.from(mergedAvoidArtists),
      ids: Array.isArray(payload?.avoid?.ids) ? payload.avoid.ids : []
    },
    refresh: payload?.refresh
  };

  try {
    const vibePromise = recommendVibeTracks(historyTracks, favoriteTracks, platform, limit, clientProfile, extra);
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Vibe recommendation timeout')), 9500));
    const result = await Promise.race([vibePromise, timeoutPromise]).catch(() => ({ tracks: [], profile: {} }));

    const seenKeys = new Set(Array.from(mergedAvoidKeys));
    historyTracks.slice(0, 25).forEach((h) => {
      const k = getTrackNormalizedKey(h?.artist || '', h?.title || '');
      if (k) seenKeys.add(k);
    });

    const cleanTracks = [];
    for (const c of (Array.isArray(result?.tracks) ? result.tracks : [])) {
      if (!c) continue;
      if (c.platform === 'youtube' || !c.platform) {
        c.artist = stripYoutubeTopic(c.artist);
      }
      if (!isAuthenticStudioTrackServer(c)) continue;
      if (mergedAvoidArtists.has(normalizeArtistName(c.artist))) continue;
      const k = getTrackNormalizedKey(c.artist, c.title);
      if (!k || seenKeys.has(k) || mergedAvoidKeys.has(`${String(c.artist || '').toLowerCase().trim()}|||${String(c.title || '').toLowerCase().trim()}`)) continue;
      seenKeys.add(k);
      if (!c.cover && c.thumbnail) c.cover = c.thumbnail;
      cleanTracks.push(c);
    }

    const seedArtistPool = [];
    if (tasteProfile && Array.isArray(tasteProfile.topArtists)) {
      tasteProfile.topArtists.forEach((a) => {
        const nm = typeof a === 'string' ? a : a?.name;
        if (nm && !mergedAvoidArtists.has(normalizeArtistName(nm))) seedArtistPool.push(nm);
      });
    }
    mergedSeeds.forEach((s) => {
      if (s?.artist && !mergedAvoidArtists.has(normalizeArtistName(s.artist))) seedArtistPool.push(s.artist);
    });
    historyTracks.slice(0, 8).forEach((h) => {
      if (h?.artist && !mergedAvoidArtists.has(normalizeArtistName(h.artist))) seedArtistPool.push(h.artist);
    });
    favoriteTracks.slice(0, 6).forEach((f) => {
      if (f?.artist && !mergedAvoidArtists.has(normalizeArtistName(f.artist))) seedArtistPool.push(f.artist);
    });

    if (cleanTracks.length < limit && seedArtistPool.length > 0) {
      const topUp = await fetchTasteTopUpTracks(seedArtistPool, seenKeys, (limit - cleanTracks.length) + 12);
      for (const tu of topUp) {
        if (mergedAvoidArtists.has(normalizeArtistName(tu.artist))) continue;
        cleanTracks.push(tu);
      }
    }

    // Controlled exploration injection (Spotify / YTMusic exploration-exploitation balance)
    const exploreRatio = Number.isFinite(Number(tasteProfile?.exploreRatio)) ? Number(tasteProfile.exploreRatio) : 0.25;
    const exploreSlots = Math.min(8, Math.max(0, Math.round(limit * exploreRatio * 0.4)));
    if (exploreSlots >= 2 || cleanTracks.length < Math.min(10, limit)) {
      try {
        const genrePool = await fetchColdStartDiscoveryByGenre(String(payload?.region || 'us'));
        const preferred = Array.isArray(tasteProfile?.preferredGenres) ? tasteProfile.preferredGenres : [];
        const allGenres = Object.keys(genrePool || {});
        const orderedGenres = [...preferred.filter((g) => genrePool[g]), ...allGenres.filter((g) => !preferred.includes(g))];
        const explorePool = [];
        for (const g of orderedGenres) {
          for (const tr of (genrePool[g] || [])) {
            if (!tr || !tr.title) continue;
            if (mergedAvoidArtists.has(normalizeArtistName(tr.artist))) continue;
            const k = getTrackNormalizedKey(tr.artist, tr.title);
            if (!k || seenKeys.has(k)) continue;
            seenKeys.add(k);
            explorePool.push(tr);
            if (explorePool.length >= Math.max(exploreSlots, limit - cleanTracks.length)) break;
          }
          if (explorePool.length >= Math.max(exploreSlots, limit - cleanTracks.length)) break;
        }
        // Interleave exploration tracks softly into personalized stream
        if (explorePool.length > 0) {
          const targetTake = Math.max(exploreSlots, Math.max(0, limit - cleanTracks.length));
          const injected = explorePool.slice(0, targetTake);
          if (cleanTracks.length >= 6) {
            // Insert every 4th slot after top 3 taste hits so top matches stay strong while discovery breathes
            let insertAt = 3;
            for (const ex of injected) {
              if (insertAt < cleanTracks.length) {
                cleanTracks.splice(insertAt, 0, ex);
                insertAt += 4;
              } else {
                cleanTracks.push(ex);
              }
            }
          } else {
            cleanTracks.push(...injected);
          }
        }
      } catch (_) {}
    }

    let onlinePlaylist = null;
    if (needOnlinePlaylist && seedArtistPool.length > 0) {
      const leadArtist = String(seedArtistPool[0] || '').split(/,|&|feat\.|ft\./i)[0].trim();
      const plKeys = new Set();
      const mixTracks = await fetchTasteTopUpTracks(seedArtistPool, plKeys, 24);
      if (mixTracks.length > 0) {
        onlinePlaylist = {
          id: `online_mix_${leadArtist.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          name: `Mix Online: ${leadArtist}`,
          kind: 'online-mix',
          tracks: mixTracks
        };
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      profile: result?.profile || {},
      stage: tasteProfile?.stage || 'personalized',
      exploreRatio,
      tracks: cleanTracks.slice(0, limit),
      onlinePlaylist
    }));
  } catch (error) {
    if (!res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, tracks: [], onlinePlaylist: null, error: error.message }));
    }
  }
}

let serverTrendingCache = {};

function fetchItunesTopSongs(limit = 24, country = 'us') {
  return new Promise((resolve) => {
    const safeCountry = String(country || 'us').toLowerCase().replace(/[^a-z]/g, '') || 'us';
    const req = https.get(`https://itunes.apple.com/${safeCountry}/rss/topsongs/limit=${limit}/json`, {
      family: 4,
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
      timeout: 6000
    }, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          const entries = Array.isArray(json?.feed?.entry) ? json.feed.entry : [];
          const tracks = entries.map((e, idx) => {
            const imgs = Array.isArray(e['im:image']) ? e['im:image'] : [];
            const rawImg = imgs.length ? (imgs[imgs.length - 1].label || '') : '';
            const hiImg = rawImg.replace(new RegExp('\\/\\d+x\\d+bb\\.', 'i'), '/600x600bb.');
            const idAttr = e?.id?.attributes?.['im:id'] || String(idx);
            return {
              id: 'it-' + idAttr,
              title: e?.['im:name']?.label || 'Untitled',
              artist: e?.['im:artist']?.label || 'Unknown artist',
              thumbnail: hiImg,
              cover: hiImg,
              duration: 0,
              platform: 'ytmusic',
              url: ''
            };
          }).filter(t => t.title && t.title !== 'Untitled');
          resolve(tracks);
        } catch (_) { resolve([]); }
      });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
  });
}

function formatListeners(num) {
  const n = Math.max(0, Math.round(Number(num) || 0));
  if (n >= 1000000) {
    const m = (n / 1000000).toFixed(1).replace(/\.0$/, '');
    return `${m}M`;
  }
  if (n >= 1000) {
    const k = Math.round(n / 1000);
    return `${k}K`;
  }
  return String(n);
}

function getDeterministicListeners(track, chartIndex, totalTracks = 30) {
  if (track && track.rank && Number(track.rank) > 50000) {
    return Math.round(Number(track.rank));
  }
  const key = `${track?.id || ''}:${track?.title || ''}:${track?.artist || ''}:${chartIndex}`;
  let hash = 0;
  for (let j = 0; j < key.length; j++) {
    hash = ((hash << 5) - hash + key.charCodeAt(j)) | 0;
  }
  const variance = (Math.abs(hash) % 160000) - 80000;
  const progress = chartIndex / Math.max(1, totalTracks - 1);
  const base = 3200000 - progress * (3200000 - 180000);
  return Math.max(180000, Math.min(3200000, Math.round(base + variance)));
}

function dedupeTrendingTracks(tracks) {
  const seen = new Set();
  const out = [];
  for (const t of tracks) {
    if (!t || !t.title || t.title === 'Untitled' || t.title === 'untitled') continue;
    const key = (String(t.title).trim() + ' ' + String(t.artist).trim()).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

async function fetchDeezerChart(limit = 24) {
  try {
    const dzChart = await httpGetJson(`https://api.deezer.com/chart/0/tracks?limit=${limit}`, 5000);
    const entries = Array.isArray(dzChart?.data) ? dzChart.data : [];
    return entries.map(item => {
      const cover = item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '';
      return {
        id: item.id ? `dz-${item.id}` : '',
        title: item.title || 'Untitled',
        artist: item.artist?.name || 'Unknown artist',
        thumbnail: cover,
        cover: cover,
        duration: Number(item.duration) || 0,
        platform: 'ytmusic',
        url: '',
        rank: item.rank
      };
    }).filter(t => t.title && (t.id || t.artist));
  } catch (_) {
    return [];
  }
}

async function checkNetConnectivity() {
  const tryReq = (urlStr, method = 'GET') => new Promise((resolve) => {
    try {
      const parsed = new URL(urlStr);
      const mod = parsed.protocol === 'http:' ? http : https;
      const req = mod.request(parsed, {
        method,
        timeout: 3500,
        family: 4,
        headers: { 'User-Agent': 'Mozilla/5.0 (Riff)' }
      }, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      });
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => {
        resolve(false);
      });
      req.end();
    } catch (_) {
      resolve(false);
    }
  });

  const checks = await Promise.all([
    tryReq('https://www.google.com/generate_204', 'HEAD'),
    tryReq('https://itunes.apple.com/search?term=a&limit=1', 'GET'),
    tryReq('https://api.deezer.com/chart/0/tracks?limit=1', 'GET')
  ]);
  return checks.some(Boolean);
}

const YT_PROFILE_CACHE_FILE = path.join(DATA_DIR, 'yt_profile.json');

async function fetchYoutubeAccountProfileFromCookies() {
  try {
    if (!hasYtLoginCookies()) return null;
    const origins = ['https://www.youtube.com', 'https://music.youtube.com'];
    for (const origin of origins) {
      const authHeaders = getYtAuthHeaders(origin);
      if (!authHeaders) continue;
      const clientName = origin.includes('music.') ? 'WEB_REMIX' : 'WEB';
      const clientVersion = origin.includes('music.') ? '1.20250101.01.00' : '2.20250101.00.00';
      const resp = await fetch(`${origin}/youtubei/v1/account/account_menu?prettyPrint=false`, {
        method: 'POST',
        headers: Object.assign({
          'Content-Type': 'application/json',
          'Referer': `${origin}/`,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }, authHeaders),
        body: JSON.stringify({
          context: {
            client: { clientName, clientVersion, hl: 'en', gl: 'US' }
          }
        }),
        signal: AbortSignal.timeout(6000)
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      let header = null;
      const walk = (node) => {
        if (!node || typeof node !== 'object' || header) return;
        if (node.activeAccountHeaderRenderer) {
          header = node.activeAccountHeaderRenderer;
          return;
        }
        for (const k of Object.keys(node)) walk(node[k]);
      };
      walk(data);
      if (header) {
        const name = header.accountName?.simpleText || (header.accountName?.runs && header.accountName.runs[0]?.text) || '';
        const handle = (header.channelHandle?.runs && header.channelHandle.runs[0]?.text) || header.email?.simpleText || '';
        const thumbs = header.accountPhoto?.thumbnails;
        const avatar = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1].url : '';
        if (name || handle || avatar) {
          const profile = { name, handle, avatar, avatarUrl: avatar };
          try {
            fs.writeFileSync(YT_PROFILE_CACHE_FILE, JSON.stringify(profile), 'utf8');
          } catch (_) {}
          return profile;
        }
      }
    }
  } catch (_) {}
  try {
    if (fs.existsSync(YT_PROFILE_CACHE_FILE)) {
      const cached = JSON.parse(fs.readFileSync(YT_PROFILE_CACHE_FILE, 'utf8'));
      if (cached && (cached.name || cached.handle || cached.avatar)) return cached;
    }
  } catch (_) {}
  return null;
}

const serverCountryChartCache = new Map();

function ytmBrowseRequest(reqBody, timeoutMs = 4500) {
  const body = JSON.stringify(reqBody);
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Origin': 'https://music.youtube.com',
    'Referer': 'https://music.youtube.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  };
  if (serverActiveProxy && typeof global.riffSessionFetch === 'function') {
    return global.riffSessionFetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs)
    }).then(r => (r && r.ok ? r.json() : null)).catch(() => null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = https.request({
        hostname: 'music.youtube.com',
        path: '/youtubei/v1/browse?prettyPrint=false',
        method: 'POST',
        family: 4,
        agent: keepAliveHttpsAgent,
        timeout: timeoutMs,
        headers
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return done(null); }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', c => { raw += c; });
        res.on('end', () => { try { done(JSON.parse(raw)); } catch (_) { done(null); } });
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

function parseYtmChartItems(json) {
  const tracks = [];
  const chartPlaylists = [];
  const seenVid = new Set();
  const seenPl = new Set();

  const textOf = (node) => {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (node.simpleText) return node.simpleText;
    if (Array.isArray(node.runs)) return node.runs.map(r => (r && r.text) || '').join('');
    return '';
  };

  const walk = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 25) return;
    if (node.musicResponsiveListItemRenderer) {
      const r = node.musicResponsiveListItemRenderer;
      const cols = r.flexColumns || [];
      const runsOf = (i) => (cols[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs) || [];
      const overlay = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer;
      const vid = r.playlistItemData?.videoId || overlay?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (vid && /^[\w-]{11}$/.test(vid) && !seenVid.has(vid)) {
        seenVid.add(vid);
        const title = runsOf(0).map(x => x.text).join('').trim();
        const segs = [];
        let cur = [];
        for (const run of runsOf(1)) {
          if (run.text === ' • ') { segs.push(cur.join('').trim()); cur = []; }
          else cur.push(run.text);
        }
        segs.push(cur.join('').trim());
        const clean = segs.filter(s => s && !/^(song|video)$/i.test(s));
        let duration = 0;
        let viewsText = '';
        for (const s of [...clean]) {
          const d = parseYtmDuration(s);
          if (d > 0) duration = d;
          else if (/views|plays|просмотр|перегляд/i.test(s)) {
            viewsText = s.replace(/\s*(views|plays|просмотров|переглядів).*/i, '').trim();
          }
        }
        const artist = (clean[0] || '').replace(/\s*-\s*Topic$/i, '').trim();
        const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        let thumb = thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        thumb = thumb.replace(/=w\d+-h\d+[^&]*$/, '=w544-h544');
        const isExplicit = Boolean(
          r.badges && r.badges.some(b => b.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE')
        );
        if (title) {
          tracks.push({
            id: vid,
            title,
            artist: artist || 'Unknown Artist',
            duration: duration || 180,
            thumbnail: thumb,
            cover: thumb,
            url: `https://www.youtube.com/watch?v=${vid}`,
            platform: 'ytmusic',
            listenersText: viewsText || '',
            isExplicit
          });
        }
      }
    }
    if (node.musicTwoRowItemRenderer) {
      const t = node.musicTwoRowItemRenderer;
      const bId = t.navigationEndpoint?.browseEndpoint?.browseId;
      const pTitle = textOf(t.title).trim();
      if (bId && /^(VL|PL|RDCLAK)/.test(bId) && !seenPl.has(bId)) {
        seenPl.add(bId);
        chartPlaylists.push({ browseId: bId.startsWith('VL') ? bId : `VL${bId}`, title: pTitle });
      }
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
    } else {
      for (const k of Object.keys(node)) walk(node[k], depth + 1);
    }
  };
  walk(json, 0);
  return { tracks, chartPlaylists };
}

async function fetchYtmCountryChart(country) {
  const cc = String(country || 'us').toLowerCase();
  const gl = cc === 'global' ? 'ZZ' : cc.toUpperCase();
  const body = {
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: YTM_CLIENT_VERSION,
        hl: 'en',
        gl: gl === 'ZZ' ? 'US' : gl
      }
    },
    browseId: 'FEmusic_charts',
    formData: { selectedValues: [gl] }
  };

  const json = await ytmBrowseRequest(body, 8000);
  if (!json) return [];

  const parsed = parseYtmChartItems(json);
  let tracks = parsed.tracks || [];

  if (parsed.chartPlaylists.length > 0) {
    const preferred = parsed.chartPlaylists.find(p => /top\s*(?:100\s*)?songs|top\s*songs/i.test(p.title))
      || parsed.chartPlaylists.find(p => /trending/i.test(p.title))
      || parsed.chartPlaylists[0];
    if (preferred && preferred.browseId) {
      const plJson = await ytmBrowseRequest({
        context: body.context,
        browseId: preferred.browseId
      }, 8000);
      if (plJson) {
        const plParsed = parseYtmChartItems(plJson);
        if (plParsed.tracks && plParsed.tracks.length > 0) {
          tracks = [...plParsed.tracks, ...tracks];
        }
      }
    }
  }

  return dedupeTrendingTracks(tracks);
}

const LASTFM_COUNTRY_NAMES = {
  ua: 'Ukraine',
  ru: 'Russian Federation',
  us: 'United States',
  gb: 'United Kingdom',
  de: 'Germany',
  fr: 'France',
  pl: 'Poland',
  kz: 'Kazakhstan',
  jp: 'Japan',
  kr: 'Korea, Republic of',
  br: 'Brazil',
  es: 'Spain',
  it: 'Italy',
  tr: 'Turkey'
};

async function resolveChartTrackPairs(pairs) {
  const cleanPairs = (Array.isArray(pairs) ? pairs : []).slice(0, 28);
  const resolved = await Promise.all(cleanPairs.map(async (p, i) => {
    const q = `${p.artist} - ${p.title}`.trim();
    const hits = await ytmusicSearch(q, { limit: 1, timeoutMs: 3200, maxRetries: 0, fallback: false }).catch(() => []);
    const hit = hits && hits[0];
    if (!hit || !hit.thumbnail) return null;
    const est = Math.max(200000, 3400000 - i * 45000);
    return {
      id: hit.id,
      title: p.title || hit.title,
      artist: p.artist || hit.artist,
      duration: hit.duration || 180,
      thumbnail: hit.thumbnail,
      cover: hit.thumbnail,
      searchQuery: q,
      url: hit.url || `https://www.youtube.com/watch?v=${hit.id}`,
      platform: 'ytmusic',
      listeners: est,
      listenersText: formatListeners(est),
      isExplicit: !!hit.isExplicit
    };
  }));
  return dedupeTrendingTracks(resolved.filter(Boolean));
}

async function fetchKworbChart(chartPath) {
  try {
    const fetched = await fetchHtmlWithRedirects(`https://kworb.net${chartPath}`, 3, 4500).catch(() => null);
    const html = fetched?.body || '';
    if (!html) return [];
    const matches = [
      ...html.matchAll(/<td class="text mp"><div>([\s\S]*?)<\/div><\/td>/gi),
      ...html.matchAll(/<td class="mp text"><div>([\s\S]*?)<\/div><\/td>/gi)
    ];
    const pairs = [];
    for (const m of matches) {
      const raw = decodeHtmlEntities(String(m[1] || '').replace(/<[^>]+>/g, '')).trim();
      const idx = raw.indexOf(' - ');
      if (idx <= 0) continue;
      const artist = raw.slice(0, idx).trim();
      const title = raw.slice(idx + 3).trim();
      if (artist && title) pairs.push({ artist, title });
      if (pairs.length >= 28) break;
    }
    if (!pairs.length) return [];
    return await resolveChartTrackPairs(pairs);
  } catch (_) {
    return [];
  }
}

async function fetchLastFmCountryChart(country) {
  const lfmCountry = LASTFM_COUNTRY_NAMES[country];
  if (!lfmCountry) return [];
  try {
    const urlStr = `https://ws.audioscrobbler.com/2.0/?method=geo.gettoptracks&country=${encodeURIComponent(lfmCountry)}&api_key=${DEFAULT_LFM_KEY}&format=json&limit=28`;
    const data = await httpGetJson(urlStr, 4000).catch(() => null);
    const list = Array.isArray(data?.tracks?.track) ? data.tracks.track : [];
    const pairs = list
      .filter(t => t && t.name && t.artist?.name)
      .map(t => ({ artist: String(t.artist.name).trim(), title: String(t.name).trim() }));
    if (!pairs.length) return [];
    return await resolveChartTrackPairs(pairs);
  } catch (_) {
    return [];
  }
}

async function fetchYandexRussiaChart() {
  const tracks = [];
  const pushYandexList = (items) => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const rawT = it?.track || it?.data?.track || (it?.title ? it : null);
      if (!rawT) continue;
      const norm = normalizeYandexTrack(rawT);
      if (!norm || !norm.title) continue;
      const est = Math.max(200000, 3400000 - tracks.length * 45000);
      tracks.push({
        id: 'ym_' + (rawT.id || tracks.length),
        title: norm.title,
        artist: norm.artist || 'Unknown artist',
        album: norm.album || '',
        duration: norm.duration || 180,
        thumbnail: norm.cover || norm.thumbnail || '',
        cover: norm.cover || norm.thumbnail || '',
        searchQuery: `${norm.artist || ''} - ${norm.title}`.trim(),
        platform: 'ytmusic',
        listeners: est,
        listenersText: formatListeners(est)
      });
    }
  };

  try {
    const [plData, chartData] = await Promise.all([
      httpGetJson(`${YANDEX_API}/users/yamusic-top/playlists/1076`, 4000, YANDEX_HEADERS).catch(() => null),
      httpGetJson(`${YANDEX_API}/landing3/chart`, 4000, YANDEX_HEADERS).catch(() => null)
    ]);
    if (Array.isArray(plData?.result?.tracks) && plData.result.tracks.length > 0) {
      pushYandexList(plData.result.tracks);
    } else if (Array.isArray(chartData?.result?.chart?.tracks) && chartData.result.chart.tracks.length > 0) {
      pushYandexList(chartData.result.chart.tracks);
    }
    if (tracks.length >= 10) return dedupeTrendingTracks(tracks);
  } catch (_) {}

  const kwTracks = await fetchKworbChart('/charts/apple_s/ru.html').catch(() => []);
  if (kwTracks && kwTracks.length >= 8) {
    return kwTracks;
  }

  const lfmRu = await fetchLastFmCountryChart('ru').catch(() => []);
  if (lfmRu && lfmRu.length > 0) {
    return lfmRu;
  }

  return dedupeTrendingTracks(tracks);
}

async function handleTopChart(req, res) {
  const parsedUrl = url.parse(req.url, true);
  const country = String(parsedUrl.query.country || 'ua').toLowerCase().replace(/[^a-z]/g, '') || 'ua';
  const cached = serverCountryChartCache.get(country);
  if (cached && Array.isArray(cached.tracks) && cached.tracks.length > 0 && Date.now() - cached.ts < 30 * 60 * 1000) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, country, tracks: cached.tracks }));
  }

  const loadJob = async () => {
    let tracks = [];
    if (country === 'ru') {
      tracks = await fetchYandexRussiaChart().catch(() => []);
    } else if (country === 'global') {
      tracks = await fetchYtmCountryChart('global').catch(() => []);
      if (!tracks || tracks.length < 8) {
        const dzTracks = await fetchDeezerChart(40).catch(() => []);
        if (dzTracks && dzTracks.length > 0) tracks = dedupeTrendingTracks([...(tracks || []), ...dzTracks]);
      }
    } else {
      const [ytmTracks, itTracks] = await Promise.all([
        fetchYtmCountryChart(country).catch(() => []),
        fetchItunesTopSongs(40, country).catch(() => [])
      ]);
      tracks = (ytmTracks && ytmTracks.length >= 8)
        ? ytmTracks
        : dedupeTrendingTracks([...(ytmTracks || []), ...(itTracks || [])]);
      if (!tracks || tracks.length < 6) {
        const lfmTracks = await fetchLastFmCountryChart(country).catch(() => []);
        if (lfmTracks && lfmTracks.length > 0) {
          tracks = dedupeTrendingTracks([...(tracks || []), ...lfmTracks]);
        }
      }
    }
    return tracks || [];
  };

  let tracks = await Promise.race([
    loadJob(),
    new Promise((resolve) => setTimeout(() => resolve([]), 9500))
  ]);

  if ((!tracks || tracks.length === 0) && country === 'global') {
    tracks = await fetchDeezerChart(40).catch(() => []);
  }

  tracks = (tracks || []).slice(0, 50);
  tracks.forEach((track, idx) => {
    if (!track.listenersText) {
      const listeners = getDeterministicListeners(track, idx, tracks.length);
      track.listeners = listeners;
      track.listenersText = formatListeners(listeners);
    }
    if (!track.cover && track.thumbnail) track.cover = track.thumbnail;
    if (!track.thumbnail && track.cover) track.thumbnail = track.cover;
    if (!track.platform) track.platform = 'ytmusic';
  });

  if (tracks.length > 0) {
    serverCountryChartCache.set(country, { ts: Date.now(), tracks });
    boundMap(serverCountryChartCache, 25);
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true, country, tracks }));
}

async function handleTrending(req, res) {
  const parsedUrl = url.parse(req.url, true);
  const region = String(parsedUrl.query.region || 'us').toLowerCase().replace(/[^a-z]/g, '') || 'us';
  const artistsParam = String(parsedUrl.query.artists || '').trim();
  const cacheKey = region + (artistsParam ? ':' + artistsParam.slice(0, 40) : '');

  const cached = serverTrendingCache[cacheKey];
  if (cached && Array.isArray(cached.tracks) && cached.tracks.length > 0 && Date.now() - cached.ts < 30 * 60 * 1000) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, tracks: cached.tracks }));
    return;
  }

  const REGIONAL_STUDIO_ARTISTS = {
    id: ['Tulus', 'Bernadya', 'Hindia', 'Mahalini', 'Juicy Luicy', 'Sheila On 7', 'Nadin Amizah', 'Sal Priadi', 'Tiara Andini', 'Pamungkas'],
    jp: ['YOASOBI', 'Fujii Kaze', 'Mrs. GREEN APPLE', 'Vaundy', 'Kenshi Yonezu', 'Official HIGE DANdism', 'Ado', ' Creepy Nuts'],
    kr: ['IU', 'DAY6', 'NewJeans', 'aespa', 'LE SSERAFIM', 'Jungkook', 'ROSE', 'SEVENTEEN'],
    us: ['The Weeknd', 'Billie Eilish', 'Bruno Mars', 'Dua Lipa', 'SZA', 'Sabrina Carpenter', 'Arctic Monkeys', 'Kendrick Lamar', 'Taylor Swift', 'Post Malone']
  };
  const CIS_SCENE_ARTISTS = ['Платина', 'Toxi$', 'Kai Angel', '9mice', 'FRIENDLY THUG 52 NGG', 'ALBLAK 52', 'kizaru', 'OG Buda', 'MAYOT', 'Скриптонит', 'Три дня дождя', 'Markul'];

  const isCis = (region === 'ru' || region === 'ua' || region === 'kz');
  const sceneList = isCis ? CIS_SCENE_ARTISTS : (REGIONAL_STUDIO_ARTISTS[region] || REGIONAL_STUDIO_ARTISTS.us);

  const userArtists = artistsParam
    ? artistsParam.split(/[,;|]/).map(a => a.trim()).filter(Boolean)
    : [];

  const seedArtists = [];
  const seenArtistNames = new Set();

  for (const art of userArtists) {
    if (seedArtists.length >= 3) break;
    const norm = art.toLowerCase();
    if (!seenArtistNames.has(norm)) {
      seenArtistNames.add(norm);
      seedArtists.push(art);
    }
  }

  const shuffledScene = [...sceneList].sort(() => Math.random() - 0.5);
  for (const rawArt of shuffledScene) {
    if (seedArtists.length >= 8) break;
    const art = rawArt.trim();
    const norm = art.toLowerCase();
    if (!seenArtistNames.has(norm)) {
      seenArtistNames.add(norm);
      seedArtists.push(art);
    }
  }

  const fetchPromises = seedArtists.map(async (art) => {
    const dzUrl = `https://api.deezer.com/search?q=artist:"${encodeURIComponent(art)}"&limit=4`;
    const dzPromise = httpGetJson(dzUrl, 4000)
      .then(async (res) => {
        if (!res?.data?.length) {
          return httpGetJson(`https://api.deezer.com/search?q=${encodeURIComponent(art)}&limit=4`, 4000).catch(() => null);
        }
        return res;
      })
      .catch(() => null);

    const ytmPromise = ytmusicSearch(art, 4).catch(() => []);

    const [dzRes, ytmRes] = await Promise.all([dzPromise, ytmPromise]);

    const dzTracks = (dzRes && Array.isArray(dzRes.data) ? dzRes.data : []).map(item => {
      const cover = item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '';
      return {
        id: item.id ? `dz-${item.id}` : '',
        title: item.title || 'Untitled',
        artist: item.artist?.name || art,
        thumbnail: cover,
        cover: cover,
        duration: Number(item.duration) || 0,
        platform: 'ytmusic',
        url: '',
        rank: item.rank
      };
    }).filter(t => t.title && (t.id || t.artist));

    const ytmTracks = (Array.isArray(ytmRes) ? ytmRes : []).map(item => ({
      id: item.id || '',
      title: item.title || 'Untitled',
      artist: item.artist || art,
      thumbnail: item.thumbnail || '',
      cover: item.thumbnail || '',
      duration: Number(item.duration) || 0,
      platform: 'ytmusic',
      url: item.url || (item.id ? `https://www.youtube.com/watch?v=${item.id}` : '')
    })).filter(t => t.title && (t.id || t.artist));

    return { dzTracks, ytmTracks };
  });

  const artistResults = await Promise.all(fetchPromises);

  const rawPool = [];
  for (let i = 0; i < 4; i++) {
    for (const res of artistResults) {
      if (res.dzTracks[i]) rawPool.push(res.dzTracks[i]);
      if (res.ytmTracks[i]) rawPool.push(res.ytmTracks[i]);
    }
  }

  const BAD_PATTERN = /шаман|shaman|газманов|любе|гимн|святая|патриот|матушка/i;
  const seenKeys = new Set();
  const artistCounts = new Map();
  const filtered = [];

  for (const track of rawPool) {
    if (!track || !track.title || track.title === 'Untitled' || track.title === 'untitled') continue;
    if (BAD_PATTERN.test(track.title) || BAD_PATTERN.test(track.artist)) continue;

    const normArtist = String(track.artist || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const normTitle = String(track.title || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const key = `${normArtist}::${normTitle}`;

    if (seenKeys.has(key)) continue;

    const count = artistCounts.get(normArtist) || 0;
    if (count >= 2) continue;

    seenKeys.add(key);
    artistCounts.set(normArtist, count + 1);
    filtered.push(track);
  }

                                             
  for (let i = filtered.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [filtered[i], filtered[j]] = [filtered[j], filtered[i]];
  }

  let tracks = filtered.slice(0, 35);

  if (!tracks || tracks.length === 0) {
    try {
      const fallbackArtist = isCis ? 'Платина' : 'Playboi Carti';
      const ytmSongs = await ytmusicSearch(fallbackArtist, 16);
      const entries = Array.isArray(ytmSongs) ? ytmSongs : [];
      tracks = entries.map(item => ({
        id: item.id || '',
        title: item.title || 'Untitled',
        artist: item.artist || 'Unknown artist',
        thumbnail: item.thumbnail || '',
        cover: item.thumbnail || '',
        duration: Number(item.duration) || 0,
        platform: 'ytmusic',
        url: item.url || (item.id ? `https://www.youtube.com/watch?v=${item.id}` : '')
      })).filter(t => t.title && (t.id || t.artist));
    } catch (_) { tracks = []; }
  }

  tracks.forEach((track, idx) => {
    const listeners = getDeterministicListeners(track, idx, tracks.length);
    track.listeners = listeners;
    track.listenersText = formatListeners(listeners);
    if (!track.cover && track.thumbnail) track.cover = track.thumbnail;
    if (!track.thumbnail && track.cover) track.thumbnail = track.cover;
    if (!track.platform) track.platform = 'ytmusic';
  });

  if (tracks && tracks.length > 0) {
    serverTrendingCache[cacheKey] = { ts: Date.now(), tracks };
    boundMap(serverTrendingCache, 35);
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true, tracks: tracks || [] }));
}

function scoreImportedCandidate(targetTitle, targetArtist, targetDur, cand) {
  if (!cand || !cand.title) return -999;
  const norm = (s) => foldHomoglyphs(String(s || '')).toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tTitle = norm(targetTitle);
  const cTitle = norm(cand.title);
  const tArtistFull = norm(targetArtist);
  const tArtist = norm(String(targetArtist || '').split(/[,;&\/]|feat\.?|ft\.?/i)[0] || targetArtist);
  const cArtist = norm(cand.artist);
  const cFull = `${cArtist} ${cTitle}`;
  const tFull = `${tArtistFull} ${tTitle}`;

  if (!tTitle || !cTitle) return -999;

  const karaokeRe = /\b(?:as performed by|performed by|made famous by|originally performed|in the style of|tribute to|karaoke|backing track)\b/i;
  const isUnwantedKaraoke = karaokeRe.test(cFull) && !karaokeRe.test(tFull);

  let score = 0;
  if (isUnwantedKaraoke) score -= 220;

  const coreRatio = streamMatcher.titleCoreOverlapRatio(targetTitle, cand.title, cand.artist);
  if (coreRatio < 0.55) return -500;

  if (cTitle === tTitle) score += 55;
  else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) score += 35;
  else {
    const tWords = tTitle.split(' ').filter(w => w.length > 1);
    if (tWords.length > 0) {
      const hits = tWords.filter(w => cTitle.includes(w)).length;
      const ratio = hits / tWords.length;
      if (ratio < 0.45) return -500;
      score += ratio * 28;
    }
  }

  const artOverlap = streamMatcher.artistHasOverlap(targetArtist, cand.artist, cand.title);
  if (artOverlap.checked) {
    if (artOverlap.channelMatched && (cArtist === tArtist || cArtist.includes(tArtist) || tArtist.includes(cArtist))) {
      score += 68;
    } else if (artOverlap.channelMatched) {
      score += Math.round(52 * artOverlap.ratio);
    } else if (artOverlap.matched && !isUnwantedKaraoke) {
      score += Math.round(28 * artOverlap.ratio);
    } else {
      score -= 135;
    }
  }

  const variantGroups = [
    { re: /\bslowed\b/i, missingPen: 110, extraPen: 95, matchBonus: 28 },
    { re: /\breverb(?:ed)?\b/i, missingPen: 45, extraPen: 85, matchBonus: 18 },
    { re: /\b(?:sped|speed)\s*up\b/i, missingPen: 110, extraPen: 95, matchBonus: 28 },
    { re: /\bnightcore\b/i, missingPen: 110, extraPen: 95, matchBonus: 28 }
  ];
  for (const vg of variantGroups) {
    const inTarget = vg.re.test(tFull);
    const inCand = vg.re.test(cFull);
    if (inTarget && !inCand) score -= vg.missingPen;
    else if (inCand && !inTarget) score -= vg.extraPen;
    else if (inCand && inTarget) score += vg.matchBonus;
  }

  const modifiers = ['hardstyle', 'remix', 'bootleg', 'mashup', '8d', 'karaoke', 'instrumental', 'cover', 'live', 'tribute', 'bass boosted', 'phonk remix', 'edit', 'looped', 'part looped', 'loop', 'tik tok', 'tiktok', 'tradução', 'traducao', '1 hour', '10 hours', 'snippet', 'teaser', 'demo'];
  for (const mod of modifiers) {
    const inTarget = tTitle.includes(mod) || tArtistFull.includes(mod);
    const inCand = cFull.includes(mod);
    if (inCand && !inTarget) score -= (mod.includes('loop') || mod.includes('tik') || mod.includes('tradu') || mod.includes('hour')) ? 160 : 95;
    else if (inTarget && !inCand && (mod === 'live' || mod === 'instrumental')) score -= 70;
    else if (inCand && inTarget) score += 22;
  }

  // Penalize mashup uploads like "Track A X Track B" unless user searched a mashup/collab with x/×
  if (/\s(?:x|×)\s/i.test(cand.title || '') && !/\s(?:x|×)\s/i.test(targetTitle || '')) {
    score -= 95;
  }

  // Prefer official YouTube Music Art Tracks / Official Audio / Topic channels over Music Videos & fan lyric/translation uploads
  const wantsVideo = /\b(?:music\s*video|official\s*video|video\s*clip|\bmv\b)\b/i.test(tFull);
  const wantsLyricVideo = /\b(?:lyric\s*video|lyrics\s*video|terjemahan|lirik|sub\s*indo)\b/i.test(tFull);
  if (cand._fromIsrc) {
    score += 65;
  }
  if (cand.platform === 'ytmusic') {
    score += 40;
  }
  if (!wantsVideo) {
    if (/\b(?:official\s*music\s*video|official\s*video|music\s*video|\bm\/?v\b)\b/i.test(cand.title || '')) {
      score -= 58;
    } else if (!wantsLyricVideo && /\b(?:lyrics?\s*video|terjemahan|sub\s*indo|lirik\s*dan|dan\s*terjemahan|lirik\s*lagu|color\s*coded)\b/i.test(`${cand.title || ''} ${cand.artist || ''}`)) {
      score -= 48;
    } else if (cand.isTopicChannel || /\b(?:official\s*audio|\baudio\b)\b/i.test(cand.title || '') || /\s-\s*topic\b/i.test(cand.artist || '')) {
      score += 26;
    }
  }

  const tDur = Number(targetDur) || 0;
  const cDur = Number(cand.duration) || 0;
  if (tDur > 30 && cDur > 30) {
    const diff = Math.abs(tDur - cDur);
    if (diff <= 3) {
      score += 42;
      if (cand.platform === 'ytmusic' || /\s-\s*topic\b/i.test(cand.artist || '')) score += 24;
    }
    else if (diff <= 7) score += 22;
    else if (diff <= 12) score += 6;
    else if (diff <= 25) score -= 28;
    else if (diff <= 45) score -= 55;
    else score -= 80;
  }
  if (tDur > 45 && cDur > 0 && cDur < 35) return -500;

  return score;
}

function makeCleanSearchQuery(artist, title) {
  const cleanA = streamMatcher.foldStylizedWords(String(artist || ''))
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\bVEVO$/i, '')
    .split(/[,;&\/]|feat\.?|ft\.?/i)[0]
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanT = streamMatcher.foldStylizedWords(stripBracketTranslation(String(title || '')))
    .replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|prod\.?|featuring)[^)]*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyrics?\s*video|lyrics?|visualizer|hd|hq|4k|mv|clip)\s*[\)\]]/gi, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return `${cleanA} ${cleanT}`.trim();
}

const canonicalDurationCache = new Map();
const catalogIsrcMetaCache = new Map();

function normalizeSpotifyEntityId(rawId) {
  const s = String(rawId || '').trim().replace(/^sp_/i, '');
  return /^[A-Za-z0-9]{22}$/.test(s) ? s : '';
}

async function fetchSpotifyTrackEmbedMeta(rawSpotifyId) {
  const spId = normalizeSpotifyEntityId(rawSpotifyId);
  if (!spId) return null;
  try {
    const emb = await fetchSpotifyEmbedByKind('track', spId, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36');
    if (!emb || emb.status !== 200 || !emb.body) return null;
    const m = emb.body.match(/<script\s+id="__NEXT_DATA__"\s+type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) return null;
    const json = JSON.parse(m[1]);
    const entity = json?.props?.pageProps?.state?.data?.entity;
    if (!entity) return null;
    const artists = Array.isArray(entity.artists)
      ? entity.artists.map(a => a?.name || a?.profile?.name).filter(Boolean)
      : [];
    const artist = artists.join(', ') || String(entity.subtitle || '').trim();
    const duration = typeof entity.duration === 'number' ? Math.round(entity.duration / 1000) : 0;
    const imgSrcs = entity.visualIdentity && Array.isArray(entity.visualIdentity.image) ? entity.visualIdentity.image : [];
    const coverUrl = imgSrcs.length ? String(imgSrcs[imgSrcs.length - 1].url || imgSrcs[0].url || '') : '';
    return {
      title: String(entity.name || entity.title || '').trim(),
      artist,
      duration,
      audioPreviewUrl: String((entity.audioPreview && entity.audioPreview.url) || '').trim(),
      cover: coverUrl
    };
  } catch (_) {
    return null;
  }
}

async function fetchCatalogIsrcAndMeta(title, artist = '', duration = 0) {
  if (!title) return null;
  const cacheKey = `${streamMatcher.normalizeTokenText(artist)}::${streamMatcher.normalizeTokenText(title)}`;
  if (catalogIsrcMetaCache.has(cacheKey)) return catalogIsrcMetaCache.get(cacheKey);
  try {
    const foldedTitle = streamMatcher.foldStylizedWords(String(title))
      .replace(/\s*[\(\[][^)\]]*[\)\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || String(title).trim();
    const primaryArtist = streamMatcher.isGenericArtist(artist)
      ? ''
      : streamMatcher.foldStylizedWords(String(artist)).split(/[,;&\/]|feat\.?|ft\.?/i)[0].trim();
    const q = `${primaryArtist} ${foldedTitle}`.trim();
    const res = await httpGetJson(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=8`, 2200);
    const list = Array.isArray(res?.data) ? res.data : [];
    const targetDur = (Number(duration) > 25 && Math.round(Number(duration)) !== 228) ? Number(duration) : 0;
    let best = null;
    let bestScore = -999;
    for (const item of list) {
      const cArt = item?.artist?.name ? String(item.artist.name).trim() : '';
      const cTit = item?.title ? String(item.title).trim() : '';
      if (!cArt || !cTit || streamMatcher.isGenericArtist(cArt)) continue;
      if (isBadFallbackCandidateTitle(`${cTit} ${cArt}`, title, primaryArtist)) continue;
      const check = primaryArtist
        ? streamMatcher.verifyCandidateMatchesTarget({ candTitle: cTit, candArtist: cArt, candDuration: item.duration, reqTitle: title, reqArtist: primaryArtist, reqDuration: targetDur, isBadTitleFn: isBadFallbackCandidateTitle })
        : { ok: streamMatcher.titleCoreOverlapRatio(title, cTit, '') >= 0.75 };
      if (!check.ok) continue;
      let sc = streamMatcher.titleCoreOverlapRatio(title, cTit, '') * 60;
      if (item.isrc) sc += 15;
      if (targetDur > 0 && Number(item.duration) > 20) {
        const diff = Math.abs(targetDur - Number(item.duration));
        if (diff <= 5) sc += 35;
        else if (diff <= 15) sc += 14;
        else if (diff > 55) sc -= 50;
      }
      if (sc > bestScore) {
        bestScore = sc;
        best = item;
      }
    }
    let out = null;
    if (best && bestScore >= 40) {
      let isrc = best.isrc ? String(best.isrc).trim() : '';
      if (!isrc && best.id) {
        const detail = await httpGetJson(`https://api.deezer.com/track/${encodeURIComponent(best.id)}`, 1800).catch(() => null);
        if (detail && detail.isrc) isrc = String(detail.isrc).trim();
      }
      out = {
        id: best.id,
        title: String(best.title || '').trim(),
        artist: String(best.artist?.name || '').trim(),
        duration: Number(best.duration) > 20 ? Math.round(Number(best.duration)) : 0,
        isrc
      };
    }
    if (catalogIsrcMetaCache.size > 400) catalogIsrcMetaCache.clear();
    catalogIsrcMetaCache.set(cacheKey, out);
    return out;
  } catch (_) {
    return null;
  }
}

async function resolveCanonicalArtistForGenericTrack(title, duration = 0, extra = null) {
  if (!title) return '';
  try {
    if (extra && extra.trackId) {
      const spMeta = await fetchSpotifyTrackEmbedMeta(extra.trackId);
      if (spMeta && spMeta.artist && !streamMatcher.isGenericArtist(spMeta.artist)) {
        return spMeta.artist;
      }
    }
    const cleanT = streamMatcher.foldStylizedWords(String(title))
      .replace(/\s*[\(\[][^)\]]*[\)\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || String(title).trim();
    const res = await httpGetJson(`https://api.deezer.com/search/track?q=${encodeURIComponent(cleanT)}&limit=10`, 2000);
    const list = Array.isArray(res?.data) ? res.data : [];
    const targetDur = (Number(duration) > 25 && Math.round(Number(duration)) !== 228) ? Number(duration) : 0;
    const coverHexMatch = String(extra?.cover || '').match(/\/image\/([a-f0-9]{20,})/i);
    let bestArtist = '';
    let bestScore = -999;
    for (const item of list) {
      const cArt = item?.artist?.name ? String(item.artist.name).trim() : '';
      const cTit = item?.title ? String(item.title).trim() : '';
      if (!cArt || !cTit || streamMatcher.isGenericArtist(cArt)) continue;
      if (isBadFallbackCandidateTitle(`${cTit} ${cArt}`, title, '')) continue;
      const coreRatio = streamMatcher.titleCoreOverlapRatio(title, cTit, '');
      if (coreRatio < 0.72) continue;
      const check = streamMatcher.verifyCandidateMatchesTarget({ candTitle: cTit, candArtist: cArt, reqTitle: title, reqArtist: '', isBadTitleFn: isBadFallbackCandidateTitle });
      if (!check.ok) continue;
      let sc = coreRatio * 60;
      if (targetDur > 0 && Number(item.duration) > 20) {
        const diff = Math.abs(targetDur - Number(item.duration));
        if (diff <= 5) sc += 32;
        else if (diff <= 15) sc += 14;
        else if (diff > 55) sc -= 50;
      }
      if (coverHexMatch && item.album?.md5_image && coverHexMatch[1].includes(item.album.md5_image.slice(0, 8))) {
        sc += 20;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestArtist = cArt;
      }
    }
    return bestScore >= 40 ? bestArtist : '';
  } catch (_) {
    return '';
  }
}

async function fetchCanonicalCatalogDuration(title, artist) {
  if (!title || streamMatcher.isGenericArtist(artist)) return 0;
  const key = `${streamMatcher.normalizeTokenText(artist)}::${streamMatcher.normalizeTokenText(title)}`;
  if (!key || key.endsWith('::')) return 0;
  if (canonicalDurationCache.has(key)) return canonicalDurationCache.get(key);
  try {
    const q = `${artist} ${title}`.trim();
    const res = await httpGetJson(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=5`, 1800);
    const list = Array.isArray(res?.data) ? res.data : [];
    for (const item of list) {
      if (!item || !item.title || !item.duration) continue;
      const check = streamMatcher.verifyCandidateMatchesTarget({
        candTitle: item.title,
        candArtist: item.artist?.name || '',
        candDuration: 0,
        reqTitle: title,
        reqArtist: artist,
        reqDuration: 0
      });
      if (check.ok && Number(item.duration) > 25) {
        const dur = Math.round(Number(item.duration));
        if (canonicalDurationCache.size > 400) canonicalDurationCache.clear();
        canonicalDurationCache.set(key, dur);
        return dur;
      }
    }
  } catch (_) {}
  canonicalDurationCache.set(key, 0);
  return 0;
}

async function handleStreamInfo(req, res, trackUrl, trackId, platform = 'youtube', title = '', artist = '', duration = 0, thumbnail = '', timeoutSec = 20) {
  const deadlineAt = Date.now() + timeoutSec * 1000;
  let timedOut = false;
  const activeYtDlps = new Set();
  const stopActiveYtDlps = () => {
    for (const proc of activeYtDlps) {
      if (!proc.killed) proc.kill('SIGKILL');
    }
  };
  const deadlineTimer = setTimeout(() => {
    timedOut = true;
    stopActiveYtDlps();
    if (!res.writableEnded) {
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Stream resolution timed out' }));
    }
  }, timeoutSec * 1000);
  deadlineTimer.unref();
  res.once('close', () => {
    clearTimeout(deadlineTimer);
    if (!res.writableEnded) stopActiveYtDlps();
  });
  const runYtDlp = (args, limit, extraOpts = {}) => {
    const remaining = deadlineAt - Date.now();
    if (timedOut || remaining <= 0) return Promise.reject(new Error('Stream resolution timed out'));
    return executeYtDlp(args, Math.max(1, Math.min(limit, remaining)), {
      ...extraOpts,
      onChild: (proc) => {
        activeYtDlps.add(proc);
        proc.once('close', () => activeYtDlps.delete(proc));
        if (timedOut) proc.kill('SIGKILL');
      }
    });
  };
  artist = stripYoutubeTopic(artist);
  trackUrl = normalizeSoundCloudUrl(trackUrl);
  const parsedUrl = (req && req.url) ? require('url').parse(req.url, true) : { query: {} };
  const bust = Boolean(parsedUrl.query && parsedUrl.query.bust);
  const blockedIds = String(parsedUrl.query?.blocked || '').split(',').map(s => s.trim()).filter(Boolean);
  const forShare = Boolean(parsedUrl.query && parsedUrl.query.forShare === '1');
  const forceYtDlp = Boolean(parsedUrl.query && parsedUrl.query.forceYtDlp === '1');
  const quality = (parsedUrl.query && parsedUrl.query.quality) || 'high';
  const queryQ = (parsedUrl.query && parsedUrl.query.q) ? String(parsedUrl.query.q).trim() : '';
  const riffStream = parsedUrl.query && parsedUrl.query.riffStream === '1';
  let cleanId = cleanTrackId(trackId);
  if (!cleanId && trackUrl && trackUrl.includes('v=')) {
    cleanId = cleanTrackId(trackUrl.split('v=')[1].split('&')[0]);
  }
  const isRealYtId = Boolean(extractYtIdFromAny(cleanId));
  if (!isRealYtId && trackUrl && /cand_|dz_|it_|sp_|ym_/i.test(trackUrl)) {
    trackUrl = '';
  }

  const normPlatform = streamMatcher.normalizePlatform(platform, trackUrl, cleanId);
  const isSc = normPlatform === 'soundcloud';
  const hasExplicitSource = streamMatcher.hasExplicitPlayableSource({ platform: normPlatform, cleanId, trackUrl });
  const scNumericId = isSc ? String(cleanId || '').replace(/^sc_/i, '') : '';
  const diskCacheId = (isSc && scNumericId) ? `sc_${scNumericId}` : cleanId;
  if (isSc && (!title && !artist) && trackUrl) {
    const slugMatch = trackUrl.match(/soundcloud\.com\/[^/]+\/([^/?#]+)/);
    if (slugMatch && slugMatch[1] && slugMatch[1] !== 'sets') {
      const trackSlug = slugMatch[1];
      title = trackSlug.replace(/[-_]+/g, ' ').trim();
    }
  }

  if (!hasExplicitSource && /^sp_[A-Za-z0-9]{22}$/.test(cleanId) && (streamMatcher.isGenericArtist(artist) || !duration || Math.round(Number(duration)) === 228)) {
    const spCanon = await fetchSpotifyTrackEmbedMeta(cleanId).catch(() => null);
    if (spCanon) {
      if (spCanon.title && !title) title = spCanon.title;
      if (spCanon.artist && streamMatcher.isGenericArtist(artist)) artist = spCanon.artist;
      if (spCanon.duration > 20 && (!duration || Math.round(Number(duration)) === 228)) duration = spCanon.duration;
    }
  }
  if (!hasExplicitSource && streamMatcher.isGenericArtist(artist) && title) {
    const resolvedArt = await resolveCanonicalArtistForGenericTrack(title, duration, { trackId: cleanId, cover: thumbnail });
    if (resolvedArt) artist = resolvedArt;
  }

  let catalogIsrc = '';
  // Neutralize legacy Spotify-import dummy placeholder duration (228s on 85%+ of old imported tracks)
  // and resolve true official catalog duration + ISRC from Deezer when available.
  duration = Number(duration) || 0;
  if (!hasExplicitSource && title) {
    const isrcMeta = await fetchCatalogIsrcAndMeta(title, artist, duration).catch(() => null);
    if (isrcMeta) {
      if (isrcMeta.isrc) catalogIsrc = isrcMeta.isrc;
      if (streamMatcher.isGenericArtist(artist) && isrcMeta.artist) artist = isrcMeta.artist;
      if (streamMatcher.isLikelyPlaceholderDuration(duration, { hasExplicitSource, cleanId }) && isrcMeta.duration > 20) {
        duration = isrcMeta.duration;
      }
    }
  }
  if (!hasExplicitSource && streamMatcher.isLikelyPlaceholderDuration(duration, { hasExplicitSource, cleanId })) {
    const canonDur = await fetchCanonicalCatalogDuration(title, artist);
    duration = canonDur || 0;
  }

  const meta = { title, artist, duration, thumbnail };

  if (!fs.existsSync(METADATA_PATH)) {
    trackMetadataIndex = {};
  }

  const forceReset = Boolean(parsedUrl.query && parsedUrl.query.resetSource === '1');
  let cachedFile = (!forceReset && diskCacheId) ? await findCachedFile(diskCacheId) : null;
  // NEVER hijack an explicit track ID (YouTube/YT Music/SoundCloud) or catalog ID (sp_/dz_/it_) via loose title/artist cache lookup!
  if (!forceReset && !cachedFile && !hasExplicitSource && !cleanId && (title || artist)) {
    cachedFile = findCachedFileByMeta(title, artist);
  }
  if (forceYtDlp && cachedFile) {
    try { await fs.promises.unlink(cachedFile); } catch (_) {}
    cachedFile = null;
  }
  const downloadedName = (!forceReset && !hasExplicitSource && (title || artist)) ? await findDownloadedFile(title, artist) : null;

  // If user requested Lossless / Max and has an authentic local FLAC/WAV/ALAC download, serve true lossless first
  if (!bust && !forShare && downloadedName && (quality === 'lossless' || quality === 'max') && /\.(flac|wav|alac)$/i.test(downloadedName)) {
    let dlStatSize = 0;
    try { dlStatSize = fs.statSync(path.join(resolveDownloadDir(), downloadedName)).size; } catch (_) {}
    const data = {
      success: true,
      isLocal: true,
      isDownload: true,
      qualityMeta: describeStreamQualityMeta(downloadedName, quality, duration, true, dlStatSize),
      streamUrl: `http://127.0.0.1:${ACTIVE_PORT}/api/downloaded-track?name=${encodeURIComponent(downloadedName)}`
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(data));
  }

  // Respect requested quality tier: never serve a cached file from an incompatible quality tier (e.g. 49kbps low when user chose high/lossless, or high when user explicitly chose low/medium)
  if (!forceReset && !forShare && cachedFile) {
    const cidCheck = path.basename(cachedFile, path.extname(cachedFile));
    const idxCheck = trackMetadataIndex[cidCheck] || {};
    if (bust || !streamMatcher.isCachedQualityCompatible(idxCheck.cachedQuality, quality, cachedFile)) {
      cachedFile = null;
    }
  }

  const poisonedYtIdsForReq = new Set();

  if (!forceReset && !forShare && cachedFile) {
    const cachedId = path.basename(cachedFile, path.extname(cachedFile));
    const savedSrc = !hasExplicitSource ? getSavedTrackSource(artist, title, { platform: normPlatform, cleanId, duration }) : null;
    const isManualOverride = Boolean(savedSrc && (savedSrc.userSelected === true || (savedSrc.sourceMeta && savedSrc.sourceMeta.userSelected === true)));
    const indexedMeta = trackMetadataIndex[cachedId] || {};
    const indexedPlat = String(indexedMeta.platform || (indexedMeta.sourceMeta && indexedMeta.sourceMeta.platform) || '').toLowerCase();
    const isManualIndexed = Boolean(indexedMeta.userSelected === true || (indexedMeta.sourceMeta && indexedMeta.sourceMeta.userSelected === true));
    const indexedSourceObj = { platform: indexedPlat, userSelected: isManualIndexed, sourceMeta: indexedMeta.sourceMeta || indexedMeta };
    const cachedRealId = String((indexedMeta.sourceMeta && indexedMeta.sourceMeta.id) || indexedMeta.resolvedId || '');
    const savedRealId = String((savedSrc && savedSrc.resolvedId) || '');
    const isManualCacheMatch = Boolean(isManualOverride && isManualIndexed && (!savedRealId || savedRealId === cachedRealId));
    const candYtId = (isSc || (savedSrc && savedSrc.platform === 'soundcloud')) ? '' : extractYtIdFromAny(savedRealId || cachedRealId || indexedMeta.id || cachedId || cleanId);
    const platformMismatch = !isManualCacheMatch && Boolean(
      (isSc && indexedPlat && indexedPlat !== 'soundcloud') ||
      (!isSc && !isManualOverride && indexedPlat === 'soundcloud')
    );
    let ytRealMismatch = false;
    let verifiedYtMeta = null;
    if (candYtId && title && !isSc && !isManualOverride && !isManualIndexed) {
      const vCheck = await verifyYoutubeIdMatchesTarget(candYtId, title, artist, duration);
      verifiedYtMeta = vCheck.meta;
      if (!vCheck.ok) {
        ytRealMismatch = true;
        poisonedYtIdsForReq.add(candYtId);
      }
    }
    const isStaleMismatch = Boolean(
      !hasExplicitSource &&
      savedSrc &&
      savedRealId &&
      (!cachedRealId || savedRealId !== cachedRealId || (savedSrc.platform && indexedPlat && savedSrc.platform !== indexedPlat)) &&
      !isPoisonedSavedSource(savedSrc, normPlatform, title, artist)
    );
    const isUnverifiedTrk = streamMatcher.isUnverifiedLegacyTrackCache(cachedId, indexedMeta);
    const isDiskPoisoned =
      isUnverifiedTrk ||
      platformMismatch ||
      ytRealMismatch ||
      isPoisonedSavedSource(indexedSourceObj, normPlatform, title, artist) ||
      isPoisonedSavedSource(savedSrc, normPlatform, title, artist) ||
      isStaleMismatch;

    if (isDiskPoisoned) {
      // Evict stale or poisoned disk cache (never delete userSelected savedSrc just because disk cache was stale!)
      try { await fs.promises.unlink(cachedFile); } catch (_) {}
      if (candYtId && !isSc && fs.existsSync(CACHE_DIR)) {
        for (const ext of ['.opus', '.webm', '.m4a', '.mp3']) {
          try { await fs.promises.unlink(path.join(CACHE_DIR, `${candYtId}${ext}`)); } catch (_) {}
        }
      }
      let metaDirty = false;
      if (trackMetadataIndex[cachedId]) {
        delete trackMetadataIndex[cachedId];
        metaDirty = true;
      }
      if (candYtId && trackMetadataIndex[candYtId]) {
        delete trackMetadataIndex[candYtId];
        metaDirty = true;
      }
      if (title && trackMetadataIndex.__sources && !isManualOverride && !isStaleMismatch) {
        deleteSavedTrackSource(artist, title, { platform: normPlatform, cleanId, duration });
      }
      if (metaDirty) {
        try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
      }
      cachedFile = null;
    } else {
      const baseSm = savedSrc?.sourceMeta || indexedMeta.sourceMeta || null;
      const sourceMeta = {
        id: savedSrc?.resolvedId || indexedMeta.id || cachedId || cleanId,
        title: (verifiedYtMeta && verifiedYtMeta.title) || baseSm?.title || indexedMeta.title || title || '',
        artist: (verifiedYtMeta && verifiedYtMeta.author) || baseSm?.artist || indexedMeta.artist || artist || '',
        thumbnail: baseSm?.thumbnail || indexedMeta.thumbnail || thumbnail || '',
        platform: baseSm?.platform || savedSrc?.platform || indexedMeta.platform || normPlatform || 'ytmusic',
        url: baseSm?.url || savedSrc?.url || trackUrl || ''
      };
      let cachedFileSize = Number(indexedMeta.fileSize) || 0;
      if (!cachedFileSize) {
        try { cachedFileSize = fs.statSync(cachedFile).size; } catch (_) {}
      }
      const data = {
        success: true,
        isLocal: true,
        cachedId: cachedId || diskCacheId,
        resolvedId: savedSrc?.resolvedId || indexedMeta.id || cachedId || cleanId,
        sourceMeta,
        qualityMeta: describeStreamQualityMeta(cachedFile, quality, duration || indexedMeta.duration, true, cachedFileSize),
        streamUrl: `http://127.0.0.1:${ACTIVE_PORT}/api/local-track?id=${encodeURIComponent(cachedId || diskCacheId)}&platform=${encodeURIComponent(normPlatform)}&quality=${encodeURIComponent(quality)}&title=${encodeURIComponent(title || '')}&artist=${encodeURIComponent(artist || '')}`
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));
    }
  }

  if (!bust && !forShare && downloadedName) {
    let dlSize = 0;
    try { dlSize = fs.statSync(path.join(resolveDownloadDir(), downloadedName)).size; } catch (_) {}
    const data = {
      success: true,
      isLocal: true,
      isDownload: true,
      qualityMeta: describeStreamQualityMeta(downloadedName, quality, duration, true, dlSize),
      streamUrl: `http://127.0.0.1:${ACTIVE_PORT}/api/downloaded-track?name=${encodeURIComponent(downloadedName)}`
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(data));
  }

  // Strictly isolated RAM cache key per (platform, trackId/url, quality) — NEVER shares across platforms or versions!
  const cacheKey = streamMatcher.buildIsolatedStreamCacheKey({
    platform: normPlatform,
    cleanId: diskCacheId || cleanId,
    trackUrl,
    title: title || queryQ,
    artist,
    duration,
    quality
  });
  if (forceYtDlp || bust || forceReset) {
    if (cacheKey) streamUrlCache.delete(cacheKey);
  }
  if (!bust && !forShare && !forceYtDlp && !forceReset && cacheKey && streamUrlCache.has(cacheKey)) {
    const cached = streamUrlCache.get(cacheKey);
    if (cached && !isStreamCacheExpired(cached)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(cached.data));
    } else if (cached) {
      streamUrlCache.delete(cacheKey);
    }
  }

  if (!bust && !forceYtDlp && streamInfoInflight.has(cacheKey)) {
    const inflightUrl = await streamInfoInflight.get(cacheKey).catch(() => null);
    if (inflightUrl) {
      const isHls = inflightUrl.includes('.m3u8');
      const proxied = 'http://127.0.0.1:' + ACTIVE_PORT + '/api/audio-proxy?url=' + encodeURIComponent(inflightUrl);
      const data = {
        success: true,
        isLocal: false,
        streamUrl: isHls ? inflightUrl : proxied,
        rawStreamUrl: inflightUrl,
        proxyUrl: proxied,
        isHls,
        qualityMeta: describeStreamQualityMeta(inflightUrl, quality, duration, false, 0)
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));
    }
  }

  if (platform === 'youtube' && (!trackUrl || !trackUrl.startsWith('http')) && cleanId && isRealYtId) {
    trackUrl = `https://www.youtube.com/watch?v=${cleanId}`;
  }

  let streamUrl = null;
  let needYtAuth = false;
  let shareWebUrl = '';
  let resolveInflight, rejectInflight;
  const inflightPromise = new Promise((res, rej) => { resolveInflight = res; rejectInflight = rej; });
  streamInfoInflight.set(cacheKey, inflightPromise);

  try {
    needYtAuth = false;
    const isYt = platform === 'youtube' || platform === 'ytmusic' || platform === 'spotify' || platform === 'deezer' || platform === 'itunes' || (trackUrl && (trackUrl.includes('youtube.com') || trackUrl.includes('youtu.be')));
    let ytDlpQualityFormat = 'ba[ext=m4a]/ba[ext=webm]/ba/18/b/best';
    if (quality === 'low') {
      ytDlpQualityFormat = 'wa[ext=m4a]/wa/ba/18/b/best';
    } else if (quality === 'lossless' || quality === 'max') {
      ytDlpQualityFormat = 'bestaudio[acodec=flac]/bestaudio[acodec=alac]/bestaudio[acodec=opus][asr>=48000]/bestaudio[abr>=256]/bestaudio[acodec=opus]/bestaudio/ba/18/b/best';
    } else if (quality === 'high') {
      ytDlpQualityFormat = 'bestaudio[acodec=opus][asr>=48000]/bestaudio[abr>=160]/bestaudio[acodec=opus]/bestaudio/ba/18/b/best';
    }

    const scHighQuality = !forShare && (quality === 'lossless' || quality === 'max' || quality === 'high');
    const audioFormat = (forShare || platform === 'soundcloud' || isSc)
      ? (scHighQuality
          ? 'bestaudio[acodec=opus]/bestaudio[acodec=aac]/http_mp3_128/bestaudio[ext=mp3][protocol^=http][protocol!=http_dash_segments]/bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol=https]/bestaudio/18/best'
          : 'http_mp3_128/bestaudio[ext=mp3][protocol^=http][protocol!=http_dash_segments]/bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol=https]/bestaudio/18/best')
      : ytDlpQualityFormat;

    const q = ((artist ? artist + ' - ' : '') + (title || '')).trim() || queryQ;
    const searchQ = makeCleanSearchQuery(artist, title) || q;

    const sendStreamResponse = (resolvedStreamUrl, resolvedId = null, sourceMetaObj = null) => {
      if (res.writableEnded) return;
      if (!resolvedStreamUrl) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'could not extract audio stream' }));
      }
      resolveInflight(resolvedStreamUrl);
      streamInfoInflight.delete(cacheKey);
      const finalId = resolvedId || cleanId;
      if (forShare) {
        const shareWebUrl = finalId ? `https://www.youtube.com/watch?v=${finalId}` : (trackUrl || '');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, streamUrl: resolvedStreamUrl, shareWebUrl }));
      }
      const scMeta = scStreamMetaByUrl.get(resolvedStreamUrl) || null;
      const effectiveSourceMeta = sourceMetaObj || scMeta || {
        id: finalId || cleanId || '',
        title: title || '',
        artist: artist || '',
        thumbnail: thumbnail || (finalId && /^[a-zA-Z0-9_-]{11}$/.test(finalId) ? `https://i.ytimg.com/vi/${finalId}/hqdefault.jpg` : ''),
        url: (finalId && /^[a-zA-Z0-9_-]{11}$/.test(finalId)) ? `https://www.youtube.com/watch?v=${finalId}` : (trackUrl || ''),
        platform: (scMeta ? 'soundcloud' : (platform || 'ytmusic'))
      };
      const effectiveResolvedId = resolvedId || (scMeta && scMeta.id) || finalId;
      const portVal = typeof ACTIVE_PORT !== 'undefined' ? ACTIVE_PORT : PORT;
      const isHls = typeof resolvedStreamUrl === 'string' && resolvedStreamUrl.includes('.m3u8');
      const proxied = 'http://127.0.0.1:' + portVal + '/api/audio-proxy?url=' + encodeURIComponent(resolvedStreamUrl);
      const data = {
        success: true,
        isLocal: false,
        streamUrl: isHls ? resolvedStreamUrl : proxied,
        rawStreamUrl: resolvedStreamUrl,
        proxyUrl: proxied,
        isHls: isHls,
        sourceMeta: effectiveSourceMeta,
        qualityMeta: describeStreamQualityMeta(resolvedStreamUrl, quality, duration, false, 0)
      };
      if (effectiveResolvedId) data.resolvedId = effectiveResolvedId;
      // Only persist resolved source mapping for catalog-only tracks (Spotify/Deezer/iTunes), strictly keyed by track ID
      if (!hasExplicitSource && !isSc && title && effectiveResolvedId) {
        saveTrackSource(artist || 'unknown artist', title, {
          resolvedId: effectiveResolvedId,
          url: effectiveSourceMeta?.url || (/^[a-zA-Z0-9_-]{11}$/.test(effectiveResolvedId) ? `https://www.youtube.com/watch?v=${effectiveResolvedId}` : (trackUrl || '')),
          platform: effectiveSourceMeta?.platform || normPlatform || 'ytmusic',
          sourceMeta: effectiveSourceMeta
        }, { platform: normPlatform, cleanId, duration });
      }
      if (cacheKey) streamUrlCache.set(cacheKey, { timestamp: Date.now(), data });
      if (!forShare && resolvedStreamUrl) {
        const enrichedMeta = {
          ...meta,
          quality,
          userSelected: Boolean(effectiveSourceMeta && effectiveSourceMeta.userSelected),
          sourceMeta: effectiveSourceMeta
        };
        const cachePrimary = diskCacheId || cleanId || '';
        const cacheSecondary = isSc ? '' : (effectiveResolvedId || '');
        setTimeout(() => {
          cacheResolvedStreamToDisk(resolvedStreamUrl, cachePrimary, cacheSecondary, effectiveSourceMeta?.platform || normPlatform, enrichedMeta).catch(() => {});
        }, 600);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));
    };

    const resolveYtCandidateStream = async (candId) => {
      const vid = extractYtIdFromAny(candId);
      if (!vid) return null;
      let s = null;
      if (!forceYtDlp) {
        try {
          s = await fetchDirectYoutubeStreamServer(vid, quality);
          if (s) return s;
        } catch (_) {}
      }
      try {
        s = await resolveYtCandidateStreamDlp(candId);
        if (s) return s;
      } catch (_) {}
      return null;
    };

    const resolveYtCandidateStreamDlp = async (candId) => {
      const vid = extractYtIdFromAny(candId);
      if (!vid) return null;
      let s = null;
      const vUrl = `https://www.youtube.com/watch?v=${vid}`;
      if (
        shouldSkipYoutubeYtDlp({
          url: vUrl,
          hasCookies: hasYtLoginCookies(),
          botBlockedUntil: ytBotBlockedUntil,
          now: Date.now()
        })
      ) {
        needYtAuth = true;
        return null;
      }
      const args = [
        '--no-config', '-g', '--no-warnings', '--no-playlist', '--no-check-certificates',
        '--socket-timeout', '10', '--retries', '2',
        '-f', ytDlpQualityFormat,
        '--', vUrl
      ];
      try {
        const raw = await runYtDlp(args, 15000, { quiet: true, noCookies: true });
        const lines = raw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
        if (lines.length > 0) s = lines[0];
      } catch (err) {
        const msg = String((err && err.message) || err || '');
        if (/confirm your age|age-restricted|LOGIN_REQUIRED/i.test(msg) && hasYtLoginCookies()) {
          try {
            const retryRaw = await runYtDlp(args, 12000, { quiet: true, noCookies: false });
            const retryLines = retryRaw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
            if (retryLines.length > 0) s = retryLines[0];
          } catch (_) {}
        }
        if (!s && isYoutubeBotBlockError(msg)) {
          needYtAuth = true;
          markYtBotBlocked();
        }
      }
      return s;
    };

    const resolveScCandidateStream = async (candUrl, candId) => {
      let s = null;
      try {
        s = await fetchDirectSoundCloudStreamServer(candUrl || candId, '');
      } catch (_) {}
      if (!s && candUrl && isSafeMediaUrl(candUrl)) {
        try {
          const args = [
            '--no-config', '-g', '--no-warnings', '--no-playlist', '--no-check-certificates',
            '--socket-timeout', '8', '--retries', '1',
            '-f', audioFormat,
            '--', candUrl
          ];
          const raw = await runYtDlp(args, 10000);
          const lines = raw.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
          const nonDrm = lines.find(l => !/preview|drm|cf-preview-media/i.test(l));
          if (nonDrm && !nonDrm.includes('/preview/') && !nonDrm.includes('cf-preview-media')) s = nonDrm;
        } catch (_) {}
      }
      return s;
    };

    const failedYtIds = new Set([...blockedIds, ...poisonedYtIdsForReq]);

    // 1. Explicit SoundCloud track -> ALWAYS resolve directly from THAT SoundCloud track first (zero YouTube/cache hijacking!)
    if (normPlatform === 'soundcloud' || isSc) {
      streamUrl = await resolveScCandidateStream(trackUrl, scNumericId || cleanId);
      if (streamUrl) return sendStreamResponse(streamUrl, scNumericId || cleanId);
      if (riffStream && searchQ) {
        try {
          const ytHits = await ytmusicSearch(searchQ, { limit: 3, timeoutMs: 3000 }).catch(() => []);
          const verifiedHit = (ytHits || []).find((cand) => {
            if (!cand || !cand.id || failedYtIds.has(cand.id)) return false;
            return streamMatcher.verifyCandidateMatchesTarget({
              candTitle: cand.title,
              candArtist: cand.artist,
              candDuration: cand.duration,
              reqTitle: title,
              reqArtist: artist,
              reqDuration: duration,
              isBadTitleFn: isBadFallbackCandidateTitle
            }).ok;
          });
          if (verifiedHit) {
            const fallbackStream = await fetchDirectYoutubeStreamServer(verifiedHit.id, quality).catch(() => null);
            if (fallbackStream) {
              const smObj = { id: verifiedHit.id, title: verifiedHit.title || title, artist: verifiedHit.artist || artist, thumbnail: verifiedHit.thumbnail || thumbnail, url: verifiedHit.url || '', platform: 'ytmusic' };
              return sendStreamResponse(fallbackStream, verifiedHit.id, smObj);
            }
          }
        } catch (_) {}
      }
    } else if (isRealYtId && cleanId && !failedYtIds.has(cleanId)) {
      // 2. Explicit YouTube / YT Music 11-char videoId -> ALWAYS resolve THAT exact videoId (never overridden by savedSrc!)
      if (!isYtBotBlocked()) {
        const isExplicitYtClick = normPlatform === 'youtube' || normPlatform === 'ytmusic';
        const vDirect = (title && !isExplicitYtClick)
          ? await verifyYoutubeIdMatchesTarget(cleanId, title, artist, duration)
          : { ok: true, meta: ytVideoDetailsCache.get(cleanId) || null };
        if (vDirect.ok) {
          streamUrl = await resolveYtCandidateStream(cleanId);
          if (streamUrl) {
            const directMeta = ytVideoDetailsCache.get(cleanId) || vDirect.meta;
            const smObj = {
              id: cleanId,
              title: (directMeta && directMeta.title) || title || '',
              artist: (directMeta && directMeta.author) || artist || '',
              thumbnail: thumbnail || `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`,
              url: `https://www.youtube.com/watch?v=${cleanId}`,
              platform: normPlatform || 'ytmusic'
            };
            return sendStreamResponse(streamUrl, cleanId, smObj);
          }
        }
      }
      failedYtIds.add(cleanId);
    } else if (!forceReset && !forceYtDlp && !hasExplicitSource && (title || cleanId)) {
      // 3. Catalog-only track (Spotify / Deezer / iTunes) -> check strictly ID-scoped saved source first
      const savedSrc = getSavedTrackSource(artist, title, { platform: normPlatform, cleanId, duration });
      if (savedSrc && !isPoisonedSavedSource(savedSrc, normPlatform, title, artist)) {
        const savedId = String(savedSrc.resolvedId || '').trim();
        const savedUrl = String(savedSrc.url || '').trim();
        const isManualPin = Boolean(savedSrc.userSelected === true || (savedSrc.sourceMeta && savedSrc.sourceMeta.userSelected === true));
        if (savedSrc.platform === 'soundcloud' && (savedUrl || savedId) && !failedYtIds.has(savedId) && !failedYtIds.has(savedUrl)) {
          const scStream = await resolveScCandidateStream(savedUrl, savedId);
          if (scStream) {
            const pinSm = savedSrc.sourceMeta ? { ...savedSrc.sourceMeta, platform: 'soundcloud', ...(isManualPin ? { userSelected: true } : {}) } : null;
            return sendStreamResponse(scStream, savedId || cleanId, pinSm);
          }
        } else if (extractYtIdFromAny(savedId) && !failedYtIds.has(savedId)) {
          const vSaved = isManualPin
            ? { ok: true, meta: ytVideoDetailsCache.get(savedId) || null }
            : await verifyYoutubeIdMatchesTarget(savedId, title, artist, duration);
          if (!vSaved.ok) {
            failedYtIds.add(savedId);
            deleteSavedTrackSource(artist, title, { platform: normPlatform, cleanId, duration });
          } else {
            const ytStream = await resolveYtCandidateStream(savedId);
            if (ytStream) {
              const realSm = Object.assign(
                {},
                savedSrc.sourceMeta || {},
                vSaved.meta
                  ? { id: savedId, title: vSaved.meta.title, artist: vSaved.meta.author || (savedSrc.sourceMeta && savedSrc.sourceMeta.artist) || artist }
                  : {},
                { platform: savedSrc.platform || (savedSrc.sourceMeta && savedSrc.sourceMeta.platform) || 'ytmusic' },
                isManualPin ? { userSelected: true } : {}
              );
              return sendStreamResponse(ytStream, savedId, realSm);
            }
            failedYtIds.add(savedId);
          }
        }
      }
    }

    const scFallbackQueries = buildSoundCloudFallbackQueries(artist, title, q || searchQ);

    if (!streamUrl && !isSc && (searchQ || scFallbackQueries.length > 0)) {
      // Fast-path: when YouTube requires bot-check login (common on cloud servers), resolve via SoundCloud immediately (~350ms!)
      if (isYtBotBlocked()) {
        try {
          const fastSc = await fetchDirectSoundCloudStreamServer('', scFallbackQueries, meta);
          if (fastSc) return sendStreamResponse(fastSc);
        } catch (_) {}
      }

      if (!isYtBotBlocked()) {
        const maxCand = needYtAuth ? 1 : 4;
        const needScRace = riffStream ? true : false;
        const scFallback = needScRace
          ? fetchDirectSoundCloudStreamServer('', scFallbackQueries, meta).then(u => u ? { url: u, id: null } : Promise.reject(new Error('no sc')))
          : null;

        const ytCandidateResolution = (async () => {
          const [ytmQueryHits, ytmIsrcHitsRaw] = await Promise.all([
            ytmusicSearch(searchQ, { timeoutMs: 3200, maxRetries: 0, fallback: false }).catch(() => []),
            catalogIsrc ? ytmusicSearch(catalogIsrc, { timeoutMs: 2600, maxRetries: 0, fallback: false }).catch(() => []) : Promise.resolve([])
          ]);
          const ytmIsrcHits = (ytmIsrcHitsRaw || []).map((c) => (c && typeof c === 'object' ? { ...c, _fromIsrc: true } : c));
          const ytmHits = [...ytmIsrcHits, ...(ytmQueryHits || [])];
          const isVariantReq = /\b(?:slowed|reverbed|reverb|sped\s*up|speed\s*up|nightcore|daycore|8d|mashup)\b/i.test(`${title || ''} ${searchQ || ''}`);
          const strictFilter = (cand) => streamMatcher.verifyCandidateMatchesTarget({
            candTitle: cand.title,
            candArtist: cand.artist,
            candDuration: cand.duration,
            reqTitle: title || searchQ,
            reqArtist: artist,
            reqDuration: duration,
            isBadTitleFn: isBadFallbackCandidateTitle
          }).ok;

          const preRankedYtm = (ytmHits || [])
            .filter((cand) => cand && cand.id && !failedYtIds.has(cand.id) && strictFilter(cand))
            .map(cand => ({ cand, score: scoreImportedCandidate(title || searchQ, artist, duration, cand) }))
            .sort((a, b) => b.score - a.score);
          const topYtm = preRankedYtm[0] || null;
          const topYtmDurDiff = (topYtm && Number(duration) > 30 && Number(topYtm.cand.duration) > 30)
            ? Math.abs(Number(topYtm.cand.duration) - Number(duration))
            : 0;
          const needDirectYt = !topYtm || topYtm.score < 80 || topYtmDurDiff > 6 || isVariantReq;
          const ytHits = needDirectYt
            ? await directYoutubeSearch(searchQ, false, 12).catch(() => [])
            : [];
          const candidates = new Map();
          for (const candidate of [...(ytmHits || []), ...(ytHits || [])]) {
            if (candidate && candidate.id && !failedYtIds.has(candidate.id) && !candidates.has(candidate.id)) {
              candidates.set(candidate.id, candidate);
            }
          }
          const rankedCandidates = Array.from(candidates.values())
            .filter(strictFilter)
            .map(cand => ({ cand, score: scoreImportedCandidate(title || searchQ, artist, duration, cand) }))
            .filter(item => item.score > -40 && !isBadFallbackCandidateTitle(`${item.cand.title || ''} ${item.cand.artist || ''}`, title || searchQ, artist))
            .sort((a, b) => b.score - a.score)
            .slice(0, maxCand);
          // Secondary official-track query for multi-artist / underground Spotify playlist entries (e.g. "rash, canyiz - Someone to you")
          if (!rankedCandidates.length && artist && title) {
            const primaryArtist = String(artist).split(/[,;&\/]|feat\.?|ft\.?/i)[0].trim();
            const altQuery = `${primaryArtist} ${title}`.trim();
            if (altQuery && altQuery.toLowerCase() !== String(searchQ || '').toLowerCase()) {
              const altYtm = await ytmusicSearch(altQuery, { timeoutMs: 3200, maxRetries: 0, fallback: false }).catch(() => []);
              const altYt = await directYoutubeSearch(altQuery, false, 10).catch(() => []);
              const altPool = [...(altYtm || []), ...(altYt || [])].filter((c) => c && c.id && !failedYtIds.has(c.id));
              const altRanked = altPool
                .filter((cand) => streamMatcher.verifyCandidateMatchesTarget({
                  candTitle: cand.title,
                  candArtist: cand.artist,
                  candDuration: cand.duration,
                  reqTitle: title,
                  reqArtist: primaryArtist,
                  reqDuration: duration,
                  isBadTitleFn: isBadFallbackCandidateTitle
                }).ok)
                .map(cand => ({ cand, score: scoreImportedCandidate(title, primaryArtist, duration, cand) }))
                .filter(item => item.score > -40)
                .sort((a, b) => b.score - a.score)
                .slice(0, maxCand);
              rankedCandidates.push(...altRanked);
            }
          }
          rankedCandidates.forEach(item => failedYtIds.add(item.cand.id));
          if (!rankedCandidates.length) throw new Error('no verified yt candidates');
          for (const { cand } of rankedCandidates) {
            try {
              const fastUrl = await fetchDirectYoutubeStreamServer(cand.id, quality);
              if (fastUrl) {
                const sourceMetaObj = { id: cand.id, title: cand.title, artist: cand.artist, thumbnail: cand.thumbnail, url: cand.url, platform: cand.platform || 'ytmusic' };
                return { url: fastUrl, id: cand.id, sourceMeta: sourceMetaObj };
              }
            } catch (_) {}
          }
          // Resolve official YouTube Music studio tracks via yt-dlp across top 2 ranked candidates
          for (const { cand } of rankedCandidates.slice(0, 2)) {
            try {
              const dlpUrl = await resolveYtCandidateStreamDlp(cand.id);
              if (dlpUrl) {
                const sourceMetaObj = { id: cand.id, title: cand.title, artist: cand.artist, thumbnail: cand.thumbnail, url: cand.url, platform: cand.platform || 'ytmusic' };
                return { url: dlpUrl, id: cand.id, sourceMeta: sourceMetaObj };
              }
            } catch (_) {}
          }
          throw new Error('no yt match');
        })();

        if (scFallback) scFallback.catch(() => {});
        let bestMatch = null;
        try {
          bestMatch = await ytCandidateResolution;
        } catch (_) {
          if (scFallback) {
            try {
              bestMatch = await scFallback;
            } catch (_) {}
          }
        }
        if (bestMatch) return sendStreamResponse(bestMatch.url, bestMatch.id, bestMatch.sourceMeta || null);
      }

      if (!streamUrl) {
        try {
          streamUrl = await fetchDirectSoundCloudStreamServer('', scFallbackQueries, meta);
          if (streamUrl) return sendStreamResponse(streamUrl);
        } catch (_) {}
      }

      if (!streamUrl && !needYtAuth && !isYtBotBlocked()) {
        try {
          const fbRaw = await runYtDlp([
            '--no-config', '--no-warnings', '--no-playlist', '--no-check-certificates',
            '--socket-timeout', '8', '--retries', '1',
            '--extractor-args', 'youtube:player_client=default,android_vr',
            '--print', '%(id)s\t%(title)s\t%(uploader)s\t%(duration)s\t%(url)s',
            '-f', ytDlpQualityFormat,
            `ytsearch1:${q || searchQ} audio`
          ], 10000, { quiet: true, noCookies: true });
          const parts = fbRaw.trim().split('\n')[0]?.split('\t') || [];
          const fbId = (parts[0] || '').trim();
          const fbTitle = (parts[1] || '').trim();
          const fbUploader = (parts[2] || '').trim();
          const fbDur = Number(parts[3]) || 0;
          const fbUrl = (parts[4] || '').trim();
          const vFb = streamMatcher.verifyCandidateMatchesTarget({
            candTitle: fbTitle,
            candArtist: fbUploader,
            candDuration: fbDur,
            reqTitle: title || searchQ,
            reqArtist: artist,
            reqDuration: duration,
            isBadTitleFn: isBadFallbackCandidateTitle
          });
          if (vFb.ok && fbUrl.startsWith('http') && await verifyStreamPlayable(fbUrl)) {
            streamUrl = fbUrl;
            return sendStreamResponse(streamUrl, fbId || null, {
              id: fbId || cleanId || '',
              title: fbTitle || title || '',
              artist: fbUploader || artist || '',
              thumbnail: fbId ? `https://i.ytimg.com/vi/${fbId}/hqdefault.jpg` : (thumbnail || ''),
              url: fbId ? `https://www.youtube.com/watch?v=${fbId}` : (trackUrl || ''),
              platform: 'youtube'
            });
          }
        } catch (err) {
          if (isYoutubeBotBlockError(err && err.message)) markYtBotBlocked();
        }
      }
    }

    if (!streamUrl && !isSc) {
      try {
        streamUrl = await fetchDirectSoundCloudStreamServer('', scFallbackQueries.length ? scFallbackQueries : (q || searchQ), meta);
        if (streamUrl) return sendStreamResponse(streamUrl);
      } catch (_) {}
    }

    const allowPreview = parsedUrl.query && parsedUrl.query.allowPreview === '1';
    if (!streamUrl && allowPreview && (title || searchQ)) {
      try {
        streamUrl = await fetchFallbackPreviewStreamServer(artist, title, q || searchQ);
        if (streamUrl) return sendStreamResponse(streamUrl, null, {
          id: cleanId || '',
          title: title || '',
          artist: artist || '',
          thumbnail: thumbnail || '',
          url: streamUrl,
          platform: 'itunes-preview'
        });
      } catch (_) {}
    }


    shareWebUrl = '';
    if (forShare && (!streamUrl || streamUrl.includes('.m3u8')) && (title || artist)) {
      try {
        const rawYt = await runYtDlp([
          '--no-config', '--no-warnings', '--no-playlist',
          '--extractor-args', YT_EXTRACTOR_ARGS,
          '--print', '%(webpage_url)s\n%(url)s',
          '-f', 'bestaudio[ext=m4a]/bestaudio',
          'ytsearch1:' + ((artist ? artist + ' - ' : '') + title).trim() + ' audio'
        ], 10000);
        const lines = rawYt.trim().split(String.fromCharCode(10)).map(l => l.trim()).filter(Boolean);
        if (lines.length >= 2) {
          shareWebUrl = lines[0];
          streamUrl = lines[1];
        } else if (lines.length === 1) {
          if (lines[0].startsWith('http') && (lines[0].includes('youtube.com') || lines[0].includes('youtu.be'))) {
            shareWebUrl = lines[0];
          } else if (lines[0].startsWith('http')) {
            streamUrl = lines[0];
          }
        }
      } catch (e) {}
    }
    if (forShare && !shareWebUrl) {
      if (trackUrl && (trackUrl.includes('youtube.com') || trackUrl.includes('youtu.be'))) {
        shareWebUrl = trackUrl;
      } else if (cleanId && isYt) {
        shareWebUrl = `https://www.youtube.com/watch?v=${cleanId}`;
      }
    }

    resolveInflight(streamUrl);
  } catch (e) {
    rejectInflight(e);
  } finally {
    streamInfoInflight.delete(cacheKey);
  }

  if (forShare) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      streamUrl: streamUrl || '',
      shareWebUrl: shareWebUrl || ''
    }));
  }

  if (!streamUrl) {
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, needAuth: needYtAuth, error: 'could not extract audio stream' }));
    }
    return;
  }

  const portVal = typeof ACTIVE_PORT !== 'undefined' ? ACTIVE_PORT : PORT;
  const isHls = streamUrl.includes('.m3u8');
  const proxied = 'http://127.0.0.1:' + portVal + '/api/audio-proxy?url=' + encodeURIComponent(streamUrl);
  const data = {
    success: true,
    isLocal: false,
    streamUrl: isHls ? streamUrl : proxied,
    rawStreamUrl: streamUrl,
    proxyUrl: proxied,
    isHls: isHls,
    qualityMeta: describeStreamQualityMeta(streamUrl, quality, duration, false, 0)
  };

  const finalId = cleanId;
  if (cacheKey) streamUrlCache.set(cacheKey, { timestamp: Date.now(), data });
  if (cleanId && cleanId !== cacheKey) streamUrlCache.set(cleanId, { timestamp: Date.now(), data });

  if (!forShare && streamUrl) {
    setTimeout(() => {
      if (!streamUrl.includes('.m3u8')) {
        cacheResolvedStreamToDisk(streamUrl, cleanId, cleanId, platform, meta).catch(() => {});
      } else if (
        resolveBinary('ffmpeg') &&
        !shouldSkipYoutubeYtDlp({
          url: trackUrl,
          hasCookies: hasYtLoginCookies(),
          botBlockedUntil: ytBotBlockedUntil,
          now: Date.now()
        })
      ) {
        downloadTrackToDisk(trackUrl, cleanId, platform, meta).catch(() => {});
      }
    }, 2000);
  }

  if (res.writableEnded) return;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function upgradeArtworkUrl(u) {
  if (!u || typeof u !== 'string') return '';
  return u
    .replace(new RegExp('\\/(\\d{2,3})x(\\d{2,3})(bb|cc|sr)?\\.(jpg|png|webp)', 'i'), '/1200x1200bb.$4')
    .replace(new RegExp('\\/picture\\/([^/]+)\\/\\d+x\\d+-', 'i'), '/picture/$1/1000x1000-')
    .replace(new RegExp('=w\\d+-h\\d+[^&?]*', 'i'), '=w1400-h1400-l90-rj')
    .replace(new RegExp('-(?:large|t500x500|crop)\\.(jpg|png)', 'i'), '-t1080x1080.$1');
}

async function fetchItunesArtistAlbums(artistName) {
  if (!artistName || !artistName.trim()) return [];
  try {
    const target = artistName.toLowerCase().trim();
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=album&limit=35`;
    const data = await fetchItunesJson(url);
    const results = (data && Array.isArray(data.results)) ? data.results : [];
    return results
      .filter(r => r && String(r.artistName || '').toLowerCase().trim() === target && (r.trackCount || 0) >= 2)
      .map(r => ({
        id: String(r.collectionId),
        title: r.collectionName,
        artist: r.artistName,
        cover: upgradeArtworkUrl(r.artworkUrl100 || ''),
        year: r.releaseDate ? r.releaseDate.slice(0, 4) : '',
        trackCount: r.trackCount || 0,
        source: 'itunes'
      }));
  } catch (e) {
    return [];
  }
}

const geniusArtCache = new Map();

async function fetchGeniusArtistArt(artistName, hintTrack = '') {
  const clean = (artistName || '').replace(/ - Topic|VEVO|Official|Records/gi, '').trim();
  if (!clean) return null;
  const cleanHint = (hintTrack || '').trim();

  const cacheKey = (clean + '::' + cleanHint).toLowerCase();
  if (geniusArtCache.has(cacheKey)) return geniusArtCache.get(cacheKey);

  try {
    const nc = normalizeArtistName(clean);
    let artistObj = null;

    if (cleanHint) {
      const hintData = await httpGetJson(`https://genius.com/api/search/multi?q=${encodeURIComponent(clean + ' ' + cleanHint)}`, 5000, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      });
      const hintSections = hintData?.response?.sections || [];
      const normHint = cleanTitleForMatching(cleanHint);
      for (const sType of ['top_hit', 'song']) {
        const sec = hintSections.find(s => s && s.type === sType);
        if (sec && Array.isArray(sec.hits)) {
          for (const h of sec.hits) {
            const res = h?.result;
            const pa = res?.primary_artist;
            const cTit = cleanTitleForMatching(res?.title || res?.name || '');
            if (pa && pa.name && normalizeArtistName(pa.name) === nc && cTit && normHint && (cTit === normHint || cTit.includes(normHint) || normHint.includes(cTit))) {
              artistObj = pa;
              break;
            }
          }
        }
        if (artistObj) break;
      }
    }

    const data = !artistObj ? await httpGetJson(`https://genius.com/api/search/multi?q=${encodeURIComponent(clean)}`, 5000, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }) : null;
    const sections = data?.response?.sections || [];

    const artistSection = sections.find(s => s && s.type === 'artist');
    if (!artistObj && artistSection && Array.isArray(artistSection.hits) && artistSection.hits.length > 0) {
      const match = artistSection.hits.find(h => {
        const na = normalizeArtistName(h.result?.name);
        return na && nc && na === nc;
      });
      if (match) {
        artistObj = match.result;
      }
    }

    if (!artistObj) {
      for (const sType of ['top_hit', 'song']) {
        const sec = sections.find(s => s && s.type === sType);
        if (sec && Array.isArray(sec.hits) && sec.hits.length > 0) {
          for (const h of sec.hits) {
            const cand = (h.result?._type === 'artist' || h.type === 'artist') ? h.result : h.result?.primary_artist;
            if (cand && cand.name) {
              const na = normalizeArtistName(cand.name);
              if (na && nc && na === nc) {
                artistObj = cand;
                break;
              }
            }
          }
          if (artistObj) break;
        }
      }
    }

    if (!artistObj) return null;
    const na = normalizeArtistName(artistObj.name);
    if (!na || !nc || na !== nc) return null;

    const isDefault = u => !u || /default_avatar|default_cover|assets\.genius\.com/i.test(u);
    let banner = !isDefault(artistObj.header_image_url) ? artistObj.header_image_url : '';
    let avatar = !isDefault(artistObj.image_url) ? artistObj.image_url : '';

    if (artistObj.id && !banner) {
      try {
        const artistData = await httpGetJson(`https://genius.com/api/artists/${artistObj.id}?text_format=plain`, 5000, {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        });
        const a = artistData?.response?.artist;
        if (a) {
          if (!banner && !isDefault(a.header_image_url)) banner = a.header_image_url;
          if (!avatar && !isDefault(a.image_url)) avatar = a.image_url;
        }
      } catch (_) {}
    }

    const res = {
      banner,
      avatar,
      name: artistObj.name || clean,
      id: artistObj.id
    };
    geniusArtCache.set(cacheKey, res);
    if (typeof boundMap === 'function') boundMap(geniusArtCache, 50);
    return res;
  } catch (_) {
    return null;
  }
}

async function fetchMusicBio(artistName, geniusArtistId = null) {
  const clean = (artistName || '').trim();
  if (!clean) return '';

  try {
    const lfmUrl = `https://ws.audioscrobbler.com/2.0/?method=artist.getinfo&artist=${encodeURIComponent(clean)}&api_key=4cb074e4b8ec4ee9ad3eb37d6f7eb240&format=json`;
    const lfmData = await httpGetJson(lfmUrl, 3500);
    const bioSummary = lfmData?.artist?.bio?.summary || lfmData?.artist?.bio?.content || '';
    if (bioSummary) {
      const cleanBio = bioSummary.replace(/<[^>]*>/g, '').replace(/\s*Read more on Last\.fm.*/i, '').trim();
      if (cleanBio.length > 20) return cleanBio;
    }
  } catch (_) {}

  let artistId = geniusArtistId;
  if (!artistId) {
    try {
      const gArt = await fetchGeniusArtistArt(clean);
      if (gArt && gArt.id) artistId = gArt.id;
    } catch (_) {}
  }

  if (artistId) {
    try {
      const gData = await httpGetJson(`https://genius.com/api/artists/${artistId}?text_format=plain`, 5000, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      });
      let plain = gData?.response?.artist?.description?.plain;
      if (!plain && gData?.response?.artist?.description?.dom) {
        const extractDom = (node) => {
          if (!node) return '';
          if (typeof node === 'string') return node;
          if (Array.isArray(node)) return node.map(extractDom).join('');
          if (node.children) return extractDom(node.children);
          return '';
        };
        plain = extractDom(gData.response.artist.description.dom);
      }
      if (plain && typeof plain === 'string') {
        let cleanBio = plain
          .replace(/\n\s*(?:Дискография|Discography|Альбомы|Albums|Треки|Tracks|Официальный сайт|Сообщество ВКонтакте|Страница ВКонтакте|Телеграм-канал|YouTube|TikTok|SoundCloud|Twitch|Instagram|Twitter|VK|Ссылки|Contacts)[\s\S]*$/i, '')
          .replace(/<[^>]*>/g, '')
          .trim();
        if (cleanBio.length > 30) return cleanBio;
      }
    } catch (_) {}
  }

  return '';
}

async function fetchGeniusArtistAlbums(artistName, geniusArtistId = null) {
  if (!artistName) return [];
  const clean = (artistName || '').replace(/ - Topic|VEVO|Official|Records/gi, '').trim();
  if (!clean) return [];
  const targetNorm = normalizeArtistName(clean);
  const out = [];
  const seenTitles = new Set();

  let gId = geniusArtistId;
  if (!gId) {
    try {
      const gArt = await fetchGeniusArtistArt(clean);
      if (gArt && gArt.id) gId = gArt.id;
    } catch (_) {}
  }

  const addGeniusAlbum = (alb) => {
    if (!alb || !alb.name || !alb.id) return;
    const albArtist = alb.artist?.name || clean;
    if (alb.artist?.name && normalizeArtistName(alb.artist.name) !== targetNorm && !normalizeArtistName(alb.artist.name).includes(targetNorm)) {
      return;
    }
    const normTitle = cleanTitleForMatching(alb.name);
    if (!normTitle || seenTitles.has(normTitle)) return;
    seenTitles.add(normTitle);
    const isDef = u => !u || /default_avatar|default_cover|assets\.genius\.com/i.test(u);
    const cover = !isDef(alb.cover_art_url) ? alb.cover_art_url : (!isDef(alb.cover_art_thumbnail_url) ? alb.cover_art_thumbnail_url : '');
    const year = alb.release_date_components?.year ? String(alb.release_date_components.year) : (alb.release_date_for_display ? String(alb.release_date_for_display).slice(-4) : '');
    const cleanAlbTitle = stripBracketTranslation(alb.name);
    out.push({
      id: `gn_alb_${alb.id}`,
      title: cleanAlbTitle || alb.name,
      artist: albArtist,
      cover,
      year: /^\d{4}$/.test(year) ? year : '',
      trackCount: 0,
      recordType: 'album',
      source: 'genius'
    });
  };

  if (gId) {
    try {
      const gAlbData = await httpGetJson(`https://genius.com/api/artists/${gId}/albums?per_page=50`, 5000, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      });
      const list = gAlbData?.response?.albums || [];
      for (const a of list) addGeniusAlbum(a);
    } catch (_) {}
  }

  try {
    const searchData = await httpGetJson(`https://genius.com/api/search/album?q=${encodeURIComponent(clean)}`, 5000, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    });
    const hits = searchData?.response?.sections?.[0]?.hits || searchData?.response?.hits || [];
    for (const h of hits) {
      if (h?.result) addGeniusAlbum(h.result);
    }
  } catch (_) {}

  return out;
}

async function fetchArchivedAlbums(artistName) {
  if (!artistName) return [];
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9а-яё]/gi, '').trim();
  const targetNorm = norm(artistName);
  const archived = [];
  const seenTitles = new Set();

  
  try {
    const mbUrl = `https://musicbrainz.org/ws/2/release-group?query=artist:%22${encodeURIComponent(artistName)}%22+AND+(type:album+OR+type:ep)&fmt=json&limit=50`;
    const mbData = await httpGetJson(mbUrl, 5000, {
      'User-Agent': 'RiffMusic/1.0.0 (contact@riffmusic.app)',
      'Accept': 'application/json'
    });

    if (mbData && Array.isArray(mbData['release-groups'])) {
      for (const rg of mbData['release-groups']) {
        if (!rg || !rg.title || !rg.id) continue;
        const cTitle = norm(rg.title);
        if (!cTitle || seenTitles.has(cTitle)) continue;

        const credits = Array.isArray(rg['artist-credit']) ? rg['artist-credit'] : [];
        const matchesArtist = credits.some(c => c && (norm(c.name) === targetNorm || norm(c.artist?.name) === targetNorm)) || credits.length === 0;
        if (!matchesArtist) continue;

        seenTitles.add(cTitle);
        const year = rg['first-release-date'] ? rg['first-release-date'].slice(0, 4) : '';
        const cover = `https://coverartarchive.org/release-group/${rg.id}/front-250`;
        archived.push({
          id: `mb_${rg.id}`,
          title: rg.title,
          artist: artistName,
          cover: cover,
          year: year,
          trackCount: rg.count || 0,
          recordType: (rg['primary-type'] || 'album').toLowerCase(),
          source: 'musicbrainz-archive',
          isArchived: true
        });
      }
    }
  } catch (_) {}

  
  try {
    const iaUrl = `https://archive.org/advancedsearch.php?q=creator:(%22${encodeURIComponent(artistName)}%22)%20AND%20mediatype:(audio)&fl[]=identifier,title,year,publicdate,creator&rows=25&output=json`;
    const iaData = await httpGetJson(iaUrl, 4500, {
      'User-Agent': 'RiffMusic/1.0.0 (contact@riffmusic.app)',
      'Accept': 'application/json'
    });

    if (iaData && iaData.response && Array.isArray(iaData.response.docs)) {
      for (const doc of iaData.response.docs) {
        if (!doc || !doc.title || !doc.identifier) continue;
        let cleanTitle = doc.title.replace(new RegExp(`^${artistName}\\s*[-–—:]\\s*`, 'i'), '').trim();
        const cTitle = norm(cleanTitle);
        if (!cTitle || seenTitles.has(cTitle)) continue;

        seenTitles.add(cTitle);
        const year = doc.year ? String(doc.year) : (doc.publicdate ? String(doc.publicdate).slice(0, 4) : '');
        const cover = `https://archive.org/services/img/${doc.identifier}`;
        archived.push({
          id: `ia_${doc.identifier}`,
          title: cleanTitle,
          artist: artistName,
          cover: cover,
          year: year,
          trackCount: 0,
          recordType: 'album',
          source: 'internet-archive',
          isArchived: true
        });
      }
    }
  } catch (_) {}

  
  try {
    const itUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=album&limit=25`;
    const itData = await fetchItunesJson(itUrl).catch(() => null);
    if (itData && Array.isArray(itData.results)) {
      for (const alb of itData.results) {
        if (!alb || !alb.collectionName || !alb.collectionId) continue;
        const cTitle = norm(alb.collectionName);
        if (!cTitle || seenTitles.has(cTitle)) continue;
        if (norm(alb.artistName) !== targetNorm && !norm(alb.artistName).includes(targetNorm)) continue;

        seenTitles.add(cTitle);
        const year = alb.releaseDate ? alb.releaseDate.slice(0, 4) : '';
        const cover = alb.artworkUrl100 ? alb.artworkUrl100.replace('100x100', '600x600') : '';
        archived.push({
          id: String(alb.collectionId),
          title: alb.collectionName,
          artist: artistName,
          cover: cover,
          year: year,
          trackCount: alb.trackCount || 0,
          recordType: 'album',
          source: 'itunes',
          isArchived: false
        });
      }
    }
  } catch (_) {}

  return archived;
}

async function fetchLastFmArtistPhotos(artistName) {
  const clean = (artistName || '').trim();
  if (!clean) return [];
  try {
    const artistSlug = encodeURIComponent(clean).replace(/%20/g, '+');
    const fetched = await fetchHtmlWithRedirects(`https://www.last.fm/music/${artistSlug}/+images`, 4, 6000);
    const html = (fetched && fetched.body) ? fetched.body : '';
    if (!html) return [];
    const urls = [];
    const seenHashes = new Set();
    const re = /(?:lastfm\.freetls\.fastly\.net\/i\/u\/(?:avatar170s|300x300|ar0|770x0|300x300)\/|\/\+images\/)([a-f0-9]{32})/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const hash = m[1].toLowerCase();
      if (!hash || hash === '2a96cbd8b46e442fc41c2b86b821562f' || seenHashes.has(hash)) continue;
      seenHashes.add(hash);
      urls.push(`https://lastfm.freetls.fastly.net/i/u/770x0/${hash}.jpg`);
      if (urls.length >= 8) break;
    }
    return urls;
  } catch (_) {
    return [];
  }
}

async function fetchArtistInfo(artistName, hintTrack = '') {
  const cleanName = (artistName || '').replace(/ - Topic|VEVO/gi, '').trim();
  if (!cleanName) {
    return { name: '', bio: '', avatar: '', banner: '', albums: [], isVerified: false, isKnownArtist: false, fans: 0, monthlyListeners: '', tracks: [] };
  }
  const norm = (s) => (s || '').toLowerCase().trim();
  const normClean = norm(cleanName);
  const normTranslit = (s) => {
    const cyrMap = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g' };
    return String(s || '').toLowerCase()
      .split('').map(c => cyrMap[c] !== undefined ? cyrMap[c] : c).join('')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  };
  const matchesTargetArtist = (trackArtist, trackTitle) => {
    const rawArtist = String(trackArtist || '').trim();
    if (!rawArtist) return false;
    const tokens = rawArtist.split(/[,;&\/]|\b(?:feat\.?|ft\.?)\b/i).map(s => s.trim()).filter(Boolean);
    const hasArtistToken = tokens.some(tok => norm(tok) === normClean || normTranslit(tok) === normTranslit(cleanName));
    if (!hasArtistToken) return false;

    const isRemixOrVariant = /\b(remix|bootleg|mashup|nightcore|karaoke|tribute|cover|8d|reworked)\b/i.test(String(trackTitle || ''));
    if (isRemixOrVariant && norm(rawArtist) !== normClean) {
      return false;
    }
    return true;
  };
  const cacheKey = 'v4::' + (cleanName + '::' + (hintTrack || '')).toLowerCase();
  if (artistCache.has(cacheKey)) return artistCache.get(cacheKey);

  let bio = '';
  let avatar = '';
  let banner = '';
  let isVerified = false;
  let isKnownArtist = false;
  let fansCount = 0;
  let monthlyListeners = '';
  let tracks = [];
  let albums = [];
  let resolvedName = cleanName;

  const geniusArt = await fetchGeniusArtistArt(cleanName, hintTrack).catch(() => null);
  if (geniusArt && geniusArt.banner) {
    banner = geniusArt.banner;
  }
  if (!avatar && geniusArt && geniusArt.avatar) {
    avatar = geniusArt.avatar;
  }

  let artistMatch = null;
  try {
    if (hintTrack) {
      const cleanHint = cleanTitleForMatching(hintTrack);
      if (cleanHint) {
        const dzTrackRes = await httpGetJson(`https://api.deezer.com/search?q=${encodeURIComponent(cleanName + ' ' + hintTrack)}&limit=15`, 4500).catch(() => null);
        const dzTracks = (dzTrackRes && Array.isArray(dzTrackRes.data)) ? dzTrackRes.data : [];
        for (const item of dzTracks) {
          const cTit = cleanTitleForMatching(item?.title_short || item?.title || '');
          const artName = item?.artist?.name || '';
          if (item?.artist?.id && cTit && (cTit === cleanHint || cTit.includes(cleanHint) || cleanHint.includes(cTit)) && (norm(artName) === normClean || normTranslit(artName) === normTranslit(cleanName))) {
            const fullArtist = await httpGetJson(`https://api.deezer.com/artist/${item.artist.id}`, 4000).catch(() => null);
            artistMatch = (fullArtist && fullArtist.id) ? fullArtist : item.artist;
            break;
          }
        }
      }
    }

    if (!artistMatch) {
      const dzSearchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanName)}&limit=25`;
      const dzRes = await new Promise((resolve) => {
        https.get(dzSearchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 4500 }, (dRes) => {
          let d = '';
          dRes.on('data', c => d += c);
          dRes.on('end', () => {
            try { resolve(JSON.parse(d)); } catch (_) { resolve(null); }
          });
        }).on('error', () => resolve(null));
      });

      const candidates = (dzRes && Array.isArray(dzRes.data)) ? dzRes.data : [];
      let matchingCandidates = candidates.filter(c => c && norm(c.name) === normClean);
      if (!matchingCandidates.length) {
        matchingCandidates = candidates.filter(c => c && normTranslit(c.name) === normTranslit(cleanName));
      }

      if (matchingCandidates.length > 0) {
        if (hintTrack) {
          const cleanHint = cleanTitleForMatching(hintTrack);
          for (const cand of matchingCandidates) {
            try {
              const candTop = await httpGetJson(`https://api.deezer.com/artist/${cand.id}/top?limit=25`, 4000).catch(() => null);
              const topList = (candTop && Array.isArray(candTop.data)) ? candTop.data : [];
              const hasMatch = topList.some(t => {
                const cTit = cleanTitleForMatching(t.title);
                return cTit && cleanHint && (cTit.includes(cleanHint) || cleanHint.includes(cTit));
              });
              if (hasMatch) {
                artistMatch = cand;
                break;
              }
            } catch (_) {}
          }
        } else {
          artistMatch = matchingCandidates[0];
        }
      }
    }
  } catch (_) {}

  if (artistMatch && artistMatch.id) {
    resolvedName = artistMatch.name || cleanName;
    avatar = upgradeArtworkUrl(artistMatch.picture_xl || artistMatch.picture_big || artistMatch.picture_medium || '');
    banner = (geniusArt && geniusArt.banner) ? geniusArt.banner : avatar;
    fansCount = artistMatch.nb_fan || 0;
    isKnownArtist = true;
    isVerified = fansCount > 30000;

    try {
      const [topData, albData] = await Promise.all([
        new Promise((resolve) => {
          https.get(`https://api.deezer.com/artist/${artistMatch.id}/top?limit=100`, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 4500 }, (res) => {
            let d = '';
            res.on('data', c => d += c);
            res.on('end', () => {
              try { resolve(JSON.parse(d)); } catch (_) { resolve(null); }
            });
          }).on('error', () => resolve(null));
        }),
        new Promise((resolve) => {
          https.get(`https://api.deezer.com/artist/${artistMatch.id}/albums?limit=40`, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 4500 }, (res) => {
            let d = '';
            res.on('data', c => d += c);
            res.on('end', () => {
              try { resolve(JSON.parse(d)); } catch (_) { resolve(null); }
            });
          }).on('error', () => resolve(null));
        })
      ]);

      if (topData && Array.isArray(topData.data)) {
        const filtered = topData.data.filter(t => t && (t.artist?.id === artistMatch.id || (t.contributors || []).some(c => c && c.id === artistMatch.id)));
        tracks = filtered.map(item => {
          const dur = item.duration || 180;
          const cover = item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || avatar;
          return {
            id: `dz_${item.id}`,
            title: item.title || 'untitled',
            artist: item.artist?.name || resolvedName,
            duration: dur,
            durationMs: dur * 1000,
            thumbnail: cover,
            url: `https://www.youtube.com/results?search_query=${encodeURIComponent((item.artist?.name || resolvedName) + ' - ' + (item.title || '') + ' official audio')}`,
            searchQuery: `${item.artist?.name || resolvedName} - ${item.title || ''} official audio`,
            platform: 'youtube',
            isCached: false,
            isExplicit: Boolean(item.explicit_lyrics || item.explicit_content_lyrics === 1 || item.explicit_content_lyrics || isTextExplicit(item.title || ''))
          };
        });
      }

      if (albData && Array.isArray(albData.data)) {
        const rawAlbums = albData.data.filter(a => a && a.title && (a.artist?.id === artistMatch.id || norm(a.artist?.name || artistMatch.name) === normClean));
        albums = [];
        const existingTrackTitles = new Set(tracks.map(t => cleanTitleForMatching(t.title)));
        for (const a of rawAlbums) {
          const isSingle = a.nb_tracks === 1 || (a.record_type === 'single' && (!a.nb_tracks || a.nb_tracks <= 1));
          if (isSingle) {
            const cTitle = cleanTitleForMatching(a.title);
            if (cTitle && !existingTrackTitles.has(cTitle)) {
              existingTrackTitles.add(cTitle);
              tracks.push({
                id: `dz_s_${a.id}`,
                title: a.title,
                artist: artistMatch.name || resolvedName,
                duration: 180,
                durationMs: 180000,
                thumbnail: upgradeArtworkUrl(a.cover_xl || a.cover_big || a.cover_medium || avatar),
                url: '',
                searchQuery: `${artistMatch.name || resolvedName} - ${a.title}`,
                platform: 'ytmusic',
                isCached: false,
                isExplicit: Boolean(a.explicit_lyrics || isTextExplicit(a.title))
              });
            }
          } else {
            albums.push({
              id: String(a.id),
              title: a.title,
              artist: artistMatch.name,
              cover: upgradeArtworkUrl(a.cover_xl || a.cover_big || a.cover_medium || ''),
              year: a.release_date ? a.release_date.slice(0, 4) : '',
              trackCount: a.nb_tracks || 0,
              recordType: a.record_type || 'album',
              source: 'deezer'
            });
          }
        }
      }
    } catch (_) {}
  } else {
    const ytmTracks = await searchYtmTracks(cleanName, 25).catch(() => []);
    const filteredYtm = (ytmTracks || []).filter(t => t && matchesTargetArtist(t.artist, t.title));
    if (filteredYtm.length >= 4) {
      tracks = filteredYtm;
    }

    if (tracks.length < 4) {
      try {
        const itunesSearchSongsUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanName)}&entity=song&limit=30`;
        const itunesSongsData = await fetchItunesJson(itunesSearchSongsUrl).catch(() => null);
        if (itunesSongsData && Array.isArray(itunesSongsData.results)) {
          const itTracks = itunesSongsData.results
            .filter(item => item && item.wrapperType === 'track' && matchesTargetArtist(item.artistName, item.trackName))
            .map(item => {
              const dur = Math.round((item.trackTimeMillis || 0) / 1000);
              const cover = item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '600x600') : '';
              return {
                id: `it_${item.trackId}`,
                title: item.trackName || 'untitled',
                artist: item.artistName || resolvedName,
                duration: dur,
                durationMs: item.trackTimeMillis || dur * 1000,
                thumbnail: cover,
                url: `https://www.youtube.com/results?search_query=${encodeURIComponent((item.artistName || resolvedName) + ' - ' + (item.trackName || '') + ' official audio')}`,
                searchQuery: `${item.artistName || resolvedName} - ${item.trackName || ''} official audio`,
                platform: 'youtube',
                isCached: false,
                isExplicit: Boolean(item.trackExplicitness === 'explicit' || isTextExplicit(item.trackName || ''))
              };
            });
          if (itTracks.length > 0) {
            tracks = itTracks;
          }
        }
      } catch (_) {}
    }

    if (tracks.length === 0 && filteredYtm.length > 0) {
      tracks = filteredYtm;
    }
  }

  if (tracks.length < 5) {
    const existingNormTitles = new Set(tracks.map(t => cleanTitleForMatching(t.title)));
    const scTracks = await fetchSoundCloudSearch(cleanName, 35).catch(() => []);
    let scRawCollection = [];
    try {
      const cid = await refreshSoundCloudClientId(false);
      const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(cleanName)}&limit=35&client_id=${cid}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500)
      });
      if (sr.ok) {
        const sj = await sr.json();
        if (Array.isArray(sj?.collection)) scRawCollection = sj.collection;
      }
    } catch (_) {}

    const findScMatch = (tTitle) => {
      const normT = cleanTitleForMatching(tTitle);
      if (!normT) return null;
      const rawHit = scRawCollection.find(x => x && cleanTitleForMatching(x.title).includes(normT));
      const cleanHit = (scTracks || []).find(x => x && cleanTitleForMatching(x.title).includes(normT));
      return { rawHit, cleanHit };
    };

     
    try {
      const gSongsUrl = geniusArt?.id
        ? `https://genius.com/api/artists/${geniusArt.id}/songs?sort=popularity&per_page=30`
        : `https://genius.com/api/search/song?q=${encodeURIComponent(cleanName)}`;
      const gData = await httpGetJson(gSongsUrl, 4500, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      });
      const rawGSongs = geniusArt?.id
        ? (gData?.response?.songs || [])
        : ((gData?.response?.sections?.[0]?.hits || gData?.response?.hits || []).map(h => h?.result).filter(Boolean));
      for (const s of rawGSongs) {
        if (!s || !s.title) continue;
        const primaryArtist = s.primary_artist?.name || s.artist_names || '';
        if (!matchesTargetArtist(primaryArtist, s.title)) continue;
        const cTitle = cleanTitleForMatching(s.title);
        if (!cTitle || existingNormTitles.has(cTitle)) continue;
        existingNormTitles.add(cTitle);
        const isDefImg = u => !u || /default_avatar|default_cover|assets\.genius\.com/i.test(u);
        const scMatch = findScMatch(s.title);
        const scRaw = scMatch?.rawHit;
        const scClean = scMatch?.cleanHit;
        const scCover = scRaw?.artwork_url ? scRaw.artwork_url.replace('-large', '-t500x500') : (scClean?.thumbnail || '');
        const cover = (!isDefImg(s.song_art_image_thumbnail_url) ? s.song_art_image_thumbnail_url : (!isDefImg(s.song_art_image_url) ? s.song_art_image_url : (scCover || avatar))) || '';
        const scPlays = Number(scRaw?.playback_count) || 0;
        const gnViews = Number(s.stats?.pageviews) || 0;
        const bestPlays = Math.max(scPlays, gnViews);
        const dur = scClean?.duration || (scRaw?.duration ? Math.round(scRaw.duration / 1000) : 160);
        const cleanSongTitle = stripBracketTranslation(s.title);
        tracks.push({
          id: scClean?.id ? String(scClean.id) : `gn_${s.id}`,
          title: cleanSongTitle,
          artist: s.primary_artist?.name || resolvedName,
          duration: dur,
          durationMs: dur * 1000,
          thumbnail: cover,
          cover: cover,
          playCount: bestPlays > 0 ? bestPlays : undefined,
          playsText: bestPlays > 0 ? bestPlays.toLocaleString('en-US') : undefined,
          url: scClean?.url || scRaw?.permalink_url || '',
          searchQuery: `${s.primary_artist?.name || resolvedName} - ${cleanSongTitle}`,
          platform: 'soundcloud',
          fromGenius: true,
          isCached: false,
          isExplicit: isTextExplicit(cleanSongTitle)
        });
      }
    } catch (_) {}

     
    for (const rawSc of scRawCollection) {
      if (!rawSc || !rawSc.title) continue;
      const scArtist = (rawSc.user && (rawSc.user.username || rawSc.user.name)) || '';
      const parsed = parseSmartArtistAndTitle(rawSc.title, scArtist);
      if (!matchesTargetArtist(parsed.artist, parsed.title) && !matchesTargetArtist(scArtist, rawSc.title)) continue;
      const cTitle = cleanTitleForMatching(parsed.title);
      if (!cTitle || existingNormTitles.has(cTitle)) continue;
      existingNormTitles.add(cTitle);
      const cover = rawSc.artwork_url ? rawSc.artwork_url.replace('-large', '-t500x500') : (avatar || '');
      const plays = Number(rawSc.playback_count) || 0;
      const dur = Math.round((rawSc.duration || 160000) / 1000);
      tracks.push({
        id: String(rawSc.id),
        title: parsed.title,
        artist: resolvedName,
        duration: dur,
        durationMs: dur * 1000,
        thumbnail: cover,
        cover: cover,
        playCount: plays > 0 ? plays : undefined,
        playsText: plays > 0 ? plays.toLocaleString('en-US') : undefined,
        url: normalizeSoundCloudUrl(rawSc.permalink_url || ''),
        searchQuery: `${resolvedName} - ${parsed.title}`,
        platform: 'soundcloud',
        isCached: false,
        isExplicit: isTextExplicit(parsed.title)
      });
    }

     
    if (tracks.length < 10) {
      try {
        const lfmTopUrl = `https://ws.audioscrobbler.com/2.0/?method=artist.gettoptracks&artist=${encodeURIComponent(cleanName)}&api_key=4cb074e4b8ec4ee9ad3eb37d6f7eb240&format=json&limit=25`;
        const lfmTopData = await httpGetJson(lfmTopUrl, 4000);
        const lfmList = lfmTopData?.toptracks?.track;
        const arr = Array.isArray(lfmList) ? lfmList : (lfmList ? [lfmList] : []);
        for (const item of arr) {
          if (!item || !item.name) continue;
          const artName = item.artist?.name || resolvedName;
          if (!matchesTargetArtist(artName, item.name)) continue;
          const cTitle = cleanTitleForMatching(item.name);
          if (!cTitle || existingNormTitles.has(cTitle)) continue;
          existingNormTitles.add(cTitle);
          const scMatch = findScMatch(item.name);
          const scRaw = scMatch?.rawHit;
          const scClean = scMatch?.cleanHit;
          const imgs = Array.isArray(item.image) ? item.image : [];
          const rawImg = (imgs.find(x => x.size === 'extralarge') || imgs[imgs.length - 1])?.['#text'] || '';
          const scCover = scRaw?.artwork_url ? scRaw.artwork_url.replace('-large', '-t500x500') : '';
          const validImg = (rawImg && !rawImg.includes('2a96cbd8b46e442fc41c2b86b821562f')) ? rawImg : (scCover || avatar || '');
          const playcount = Math.max(Number(scRaw?.playback_count) || 0, parseInt(item.playcount || '0', 10));
          const dur = scClean?.duration || (Number(item.duration) > 0 ? Number(item.duration) : 180);
          const cleanLfmTitle = stripBracketTranslation(item.name);
          tracks.push({
            id: scClean?.id ? String(scClean.id) : `lfm_${crypto.createHash('md5').update(artName + '::' + cleanLfmTitle).digest('hex').slice(0, 10)}`,
            title: cleanLfmTitle,
            artist: artName,
            duration: dur,
            durationMs: dur * 1000,
            thumbnail: validImg,
            cover: validImg,
            playCount: playcount > 0 ? playcount : undefined,
            playsText: playcount > 0 ? playcount.toLocaleString('en-US') : undefined,
            url: scClean?.url || scRaw?.permalink_url || '',
            searchQuery: `${artName} - ${cleanLfmTitle}`,
            platform: 'soundcloud',
            isCached: false,
            isExplicit: isTextExplicit(cleanLfmTitle)
          });
        }
      } catch (_) {}
    }
  }

  if (geniusArt && geniusArt.banner) {
    banner = geniusArt.banner;
  }
  if (!avatar && geniusArt && geniusArt.avatar) {
    avatar = geniusArt.avatar;
  }

  bio = await fetchMusicBio(cleanName, geniusArt?.id);

  try {
    const lfmUrl = `https://ws.audioscrobbler.com/2.0/?method=artist.getinfo&artist=${encodeURIComponent(cleanName)}&api_key=4cb074e4b8ec4ee9ad3eb37d6f7eb240&format=json`;
    const lfmData = await httpGetJson(lfmUrl, 4000);
    if (lfmData && lfmData.artist) {
      const lfmListeners = parseInt(lfmData.artist.stats?.listeners || '0', 10);
      if (lfmListeners > 0) {
        fansCount = Math.max(fansCount, lfmListeners);
        monthlyListeners = `${lfmListeners.toLocaleString()} monthly listeners`;
      }
    }
  } catch (_) {}

  if (fansCount > 12000 || (tracks && tracks.length >= 5)) {
    isVerified = true;
    isKnownArtist = true;
  }

  try {
    const fetchDisambiguatedItunesAlbums = async () => {
      if (!hintTrack) return [];
      const cleanHint = cleanTitleForMatching(hintTrack);
      const itSongData = await fetchItunesJson(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanName + ' ' + hintTrack)}&entity=song&limit=15`).catch(() => null);
      const songResults = Array.isArray(itSongData?.results) ? itSongData.results : [];
      const matchedSong = songResults.find(r => {
        const cTit = cleanTitleForMatching(r?.trackName || '');
        const cArt = r?.artistName || '';
        return r?.artistId && cTit && cleanHint && (cTit === cleanHint || cTit.includes(cleanHint) || cleanHint.includes(cTit)) && (norm(cArt) === normClean || normTranslit(cArt) === normTranslit(cleanName));
      });
      if (!matchedSong || !matchedSong.artistId) return [];
      const lookupData = await fetchItunesJson(`https://itunes.apple.com/lookup?id=${encodeURIComponent(matchedSong.artistId)}&entity=album&limit=40`).catch(() => null);
      const colls = Array.isArray(lookupData?.results) ? lookupData.results : [];
      return colls
        .filter(c => c && c.wrapperType === 'collection' && c.collectionName && (c.trackCount || 0) >= 2 && !/\s-\s*Single$/i.test(c.collectionName))
        .map(c => ({
          id: String(c.collectionId),
          title: c.collectionName,
          artist: c.artistName || resolvedName,
          cover: upgradeArtworkUrl(c.artworkUrl100 || ''),
          year: c.releaseDate ? c.releaseDate.slice(0, 4) : '',
          trackCount: c.trackCount || 0,
          recordType: 'album',
          source: 'itunes'
        }));
    };

    const [geniusAlbums, extraAlbums, lfmTopData] = await Promise.all([
      (!hintTrack || geniusArt?.id) ? fetchGeniusArtistAlbums(resolvedName || cleanName, geniusArt?.id).catch(() => []) : Promise.resolve([]),
      hintTrack ? fetchDisambiguatedItunesAlbums().catch(() => []) : (albums.length === 0 ? fetchArchivedAlbums(resolvedName || cleanName).catch(() => []) : Promise.resolve([])),
      httpGetJson(`https://ws.audioscrobbler.com/2.0/?method=artist.gettoptracks&artist=${encodeURIComponent(cleanName)}&api_key=4cb074e4b8ec4ee9ad3eb37d6f7eb240&format=json&limit=50`, 4000).catch(() => null)
    ]);

    const existingTitles = new Set(albums.map(a => (a.title || '').toLowerCase().replace(/[^a-z0-9а-яё]/gi, '').trim()));
    for (const galb of [...(extraAlbums || []), ...(geniusAlbums || [])]) {
      const normT = (galb.title || '').toLowerCase().replace(/[^a-z0-9а-яё]/gi, '').trim();
      if (normT && !existingTitles.has(normT)) {
        existingTitles.add(normT);
        albums.push(galb);
      }
    }

    const lfmPlaysMap = new Map();
    const lfmTrackList = lfmTopData?.toptracks?.track;
    const lfmArr = Array.isArray(lfmTrackList) ? lfmTrackList : (lfmTrackList ? [lfmTrackList] : []);
    for (const lt of lfmArr) {
      if (lt && lt.name && lt.playcount) {
        const ct = cleanTitleForMatching(lt.name);
        const cnt = parseInt(lt.playcount, 10) || 0;
        if (ct && cnt > 0) lfmPlaysMap.set(ct, Math.max(lfmPlaysMap.get(ct) || 0, cnt));
      }
    }

    tracks.forEach((t, idx) => {
      const ct = cleanTitleForMatching(t.title);
      const lfmCnt = ct ? (lfmPlaysMap.get(ct) || 0) : 0;
      const curCnt = Number(t.playCount || t.plays || t.listeners || 0);
      const best = Math.max(curCnt, lfmCnt);
      if (best > 0) {
        t.playCount = best;
        t.playsText = best.toLocaleString('en-US');
      } else if (!t.playCount) {
        t._origOrder = idx;
      }
    });

    tracks.sort((a, b) => {
      const pa = Number(a.playCount || a.plays || a.listeners || 0);
      const pb = Number(b.playCount || b.plays || b.listeners || 0);
      if (pb !== pa) return pb - pa;
      return (a._origOrder ?? 0) - (b._origOrder ?? 0);
    });
  } catch (_) {}

  const lfmPhotos = await fetchLastFmArtistPhotos(resolvedName || cleanName).catch(() => []);
  let uniqueBanners = [];
  if (lfmPhotos.length > 0) {
    uniqueBanners = lfmPhotos;
  } else {
    const singleFallback = geniusArt?.banner || banner || avatar || '';
    if (singleFallback) uniqueBanners = [singleFallback];
  }

  if (!avatar && lfmPhotos.length > 0) {
    avatar = lfmPhotos[0];
  }
  if (!avatar) {
    try {
      const dzFallback = await httpGetJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanName)}&limit=5`, 3500);
      const dzCand = Array.isArray(dzFallback?.data)
        ? dzFallback.data.find(a => a && (a.picture_xl || a.picture_big) && !/\/images\/artist\/\/|default/i.test(a.picture_xl || a.picture_big || ''))
        : null;
      if (dzCand) avatar = upgradeArtworkUrl(dzCand.picture_xl || dzCand.picture_big || dzCand.picture_medium || '');
    } catch (_) {}
  }

  const result = {
    name: resolvedName,
    bio: (bio || '').trim(),
    avatar: avatar || (lfmPhotos[0] || ''),
    banner: uniqueBanners[0] || '',
    banners: uniqueBanners,
    albums: albums,
    isVerified: isVerified,
    isKnownArtist: isKnownArtist,
    fans: fansCount,
    monthlyListeners: monthlyListeners,
    tracks: tracks.slice(0, 100)
  };

  artistCache.set(cacheKey, result);
  boundMap(artistCache, 35);
  return result;
}

async function handleLocalTrack(req, res, trackId) {
  const parsedUrl = (req && req.url) ? url.parse(req.url, true) : { query: {} };
  const qTitle = parsedUrl.query?.title || '';
  const qArtist = parsedUrl.query?.artist || '';
  const qPlatform = String(parsedUrl.query?.platform || '').toLowerCase();
  const qQuality = String(parsedUrl.query?.quality || '').toLowerCase();
  const cleanId = cleanTrackId(trackId);
  const lookupId = (qPlatform === 'soundcloud' && cleanId && !/^sc_/i.test(cleanId)) ? `sc_${cleanId}` : cleanId;
  let filePath = lookupId ? await findCachedFile(lookupId) : null;
  // NEVER fall back to loose title/artist cache lookup when caller specified an explicit track ID!
  if (!filePath && !cleanId && (qTitle || qArtist)) {
    filePath = findCachedFileByMeta(qTitle, qArtist);
  }

  if (!filePath) {
    res.writeHead(404);
    return res.end('File not found in local cache');
  }

  const fileBase = path.basename(filePath, path.extname(filePath));
  const idxEntry = trackMetadataIndex[fileBase] || trackMetadataIndex[lookupId] || trackMetadataIndex[cleanId] || {};
  if (streamMatcher.isUnverifiedLegacyTrackCache(fileBase, idxEntry)) {
    try { await fs.promises.unlink(filePath); } catch (_) {}
    delete trackMetadataIndex[fileBase];
    try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
    res.writeHead(404);
    return res.end('Unverified legacy cached track evicted');
  }
  if (qQuality && !streamMatcher.isCachedQualityCompatible(idxEntry.cachedQuality, qQuality, filePath)) {
    res.writeHead(404);
    return res.end('Cached track quality does not match requested tier');
  }

  // Defense-in-depth: if renderer hits /api/local-track directly with a poisoned YouTube cover/remix/karaoke cached under an echoed title, evict it
  const rangeHdr = String(req.headers?.range || '');
  const isManualLocal = Boolean(idxEntry.userSelected === true || (idxEntry.sourceMeta && idxEntry.sourceMeta.userSelected === true));
  if (qTitle && qPlatform !== 'soundcloud' && !isManualLocal && (!rangeHdr || rangeHdr.startsWith('bytes=0-'))) {
    const candYtId = extractYtIdFromAny(
      (idxEntry.sourceMeta && idxEntry.sourceMeta.id) || idxEntry.id || fileBase || cleanId
    );
    if (candYtId) {
      const vLocal = await verifyYoutubeIdMatchesTarget(candYtId, qTitle, qArtist);
      if (!vLocal.ok) {
        try { await fs.promises.unlink(filePath); } catch (_) {}
        for (const ext of ['.opus', '.webm', '.m4a', '.mp3']) {
          try { await fs.promises.unlink(path.join(CACHE_DIR, `${candYtId}${ext}`)); } catch (_) {}
        }
        delete trackMetadataIndex[fileBase];
        delete trackMetadataIndex[cleanId];
        delete trackMetadataIndex[candYtId];
        deleteSavedTrackSource(qArtist, qTitle, { platform: qPlatform, cleanId });
        try { fs.writeFileSync(METADATA_PATH, JSON.stringify(trackMetadataIndex, null, 2), 'utf-8'); } catch (_) {}
        res.writeHead(404);
        return res.end('Poisoned cached track evicted');
      }
    }
  }

  try {
    const stat = await fs.promises.stat(filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.opus': 'audio/ogg; codecs=opus',
      '.webm': 'audio/webm',
      '.m4a': 'audio/mp4',
      '.mp3': 'audio/mpeg'
    };
    const contentType = mimeTypes[ext] || 'audio/mpeg';

    if (range) {
      const parsed = parseByteRange(range, fileSize);
      if (!parsed) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
      const { start, end } = parsed;
      const chunksize = (end - start) + 1;
      const file = fs.createReadStream(filePath, { start, end });
      const head = {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      };
      res.writeHead(206, head);
      streamFileToResponse(file, res);
    } else {
      const head = {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes'
      };
      res.writeHead(200, head);
      streamFileToResponse(fs.createReadStream(filePath), res);
    }
  } catch (e) {
    res.writeHead(500);
    res.end('Error reading local file');
  }
}

const LIBRARY_MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg; codecs=opus',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.weba': 'audio/webm'
};

async function handleLibraryFile(req, res, trackId) {
  const item = libraryIndex[trackId];
  if (!item || !item.file) {
    res.writeHead(404);
    return res.end('File not found in library');
  }

  const filePath = path.join(LIBRARY_DIR, item.file);
  try {
    const stat = await fs.promises.stat(filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    const ext = path.extname(filePath).toLowerCase();
    const contentType = LIBRARY_MIME_TYPES[ext] || 'audio/mpeg';

    if (range) {
      const parsed = parseByteRange(range, fileSize);
      if (!parsed) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
      const { start, end } = parsed;
      const chunksize = (end - start) + 1;
      const file = fs.createReadStream(filePath, { start, end });
      const head = {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      };
      res.writeHead(206, head);
      streamFileToResponse(file, res);
    } else {
      const head = {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes'
      };
      res.writeHead(200, head);
      streamFileToResponse(fs.createReadStream(filePath), res);
    }
  } catch (e) {
    res.writeHead(404);
    res.end('File not found in library');
  }
}

async function handleDownloadedTrack(req, res, name) {
  const safeName = path.basename(String(name || ''));
  const ext = path.extname(safeName).toLowerCase();
  const dir = getDownloadsDir();
  const filePath = path.join(dir, safeName);

  if (!safeName || !AUDIO_EXTENSIONS.has(ext) || path.dirname(filePath) !== dir) {
    res.writeHead(404);
    return res.end('File not found in downloads');
  }

  try {
    const stat = await fs.promises.stat(filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    const contentType = LIBRARY_MIME_TYPES[ext] || 'audio/mpeg';

    if (range) {
      const parsed = parseByteRange(range, fileSize);
      if (!parsed) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
      const { start, end } = parsed;
      const chunksize = (end - start) + 1;
      const file = fs.createReadStream(filePath, { start, end });
      const head = {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      };
      res.writeHead(206, head);
      streamFileToResponse(file, res);
    } else {
      const head = {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes'
      };
      res.writeHead(200, head);
      streamFileToResponse(fs.createReadStream(filePath), res);
    }
  } catch (e) {
    res.writeHead(404);
    res.end('File not found in downloads');
  }
}

const GV_UA = {
  IOS: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
  ANDROID_VR: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
  ANDROID_MUSIC: 'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; en_US; Quest 3) gzip',
  TV: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
  ANDROID_TESTSUITE: 'com.google.android.youtube/1.9 (Linux; U; Android 11; en_US) gzip',
  ANDROID: 'com.google.android.youtube/19.44.38 (Linux; U; Android 14; en_US; sdk_gphone64_x86_64 Build/UE1A.230829.036) gzip',
  WEB: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
};
function googleVideoUserAgent(parsed) {
  const c = (parsed?.searchParams?.get('c') || '').toUpperCase();
  if (c === 'ANDROID_MUSIC') return GV_UA.ANDROID_MUSIC;
  if (c === 'ANDROID_VR') return GV_UA.ANDROID_VR;
  if (c.startsWith('TVHTML5')) return GV_UA.TV;
  if (c === 'ANDROID_TESTSUITE') return GV_UA.ANDROID_TESTSUITE;
  if (c.startsWith('ANDROID')) return GV_UA.ANDROID;
  if (c === 'WEB' || c === 'WEB_REMIX' || c === 'MWEB') return GV_UA.WEB;
  return GV_UA.IOS;
}







async function handleGoogleVideoChunkedProxy(req, res, targetUrl, initialUrl) {
  let parsed;
  try { parsed = new URL(targetUrl); } catch (_) { res.writeHead(400); return res.end('Invalid url'); }
  const ua = googleVideoUserAgent(parsed);
  const CHUNK = 1536 * 1024;
  const mime = (parsed.searchParams.get('mime') || 'audio/mp4').replace(/%2F/i, '/');
  let total = parseInt(parsed.searchParams.get('clen') || '0', 10) || ytContentLengthByUrl.get(targetUrl) || 0;

  const rm = /bytes=(\d*)-(\d*)/i.exec(req.headers.range || '');
  let start = rm && rm[1] !== '' ? parseInt(rm[1], 10) : 0;
  let reqEnd = rm && rm[2] !== '' ? parseInt(rm[2], 10) : null;
  const hadRange = Boolean(rm);

  let aborted = false;
  let curReq = null;
  res.on('close', () => { aborted = true; try { curReq && curReq.destroy(); } catch (_) {} });

  const fetchChunk = (pos, end, useQuery, urlStr) => new Promise((resolve, reject) => {
    let u = urlStr;
    const headers = { 'User-Agent': ua, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9' };
    if (useQuery) {
      const uu = new URL(urlStr);
      uu.searchParams.set('range', `${pos}-${end}`);
      u = uu.toString();
    } else {
      headers['Range'] = `bytes=${pos}-${end}`;
    }
    const r = https.request(u, { method: 'GET', family: 4, agent: keepAliveHttpsAgent, headers, timeout: 20000 }, (pr) => {
      if ([301, 302, 303, 307, 308].includes(pr.statusCode) && pr.headers.location) {
        pr.resume();
        return resolve({ redirect: new URL(pr.headers.location, u).toString() });
      }
      resolve({ pr });
    });
    curReq = r;
    r.on('timeout', () => r.destroy(new Error('chunk timeout')));
    r.on('error', reject);
    r.end();
  });

  const getChunk = async (pos, end, state) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const useQuery of [false, true]) {
        if (aborted) throw new Error('aborted');
        let out;
        try { out = await fetchChunk(pos, end, useQuery, state.url); } catch (e) { continue; }
        if (out.redirect) { state.url = out.redirect; try { out = await fetchChunk(pos, end, useQuery, state.url); } catch (e) { continue; } }
        if (out.pr && (out.pr.statusCode === 206 || out.pr.statusCode === 200)) return out.pr;
        if (out.pr) out.pr.resume();
      }
    }
    throw new Error('chunk refused');
  };

  const state = { url: targetUrl };
  try {
    if (!total) {
      

      const pr0 = await getChunk(start, start + 1, state);
      const cr = /\/(\d+)\s*$/.exec(pr0.headers['content-range'] || '');
      pr0.destroy();
      if (cr) total = parseInt(cr[1], 10);
    }
    if (total && start >= total) { res.writeHead(416, { 'Content-Range': `bytes */${total}`, 'Access-Control-Allow-Origin': '*' }); return res.end(); }
    const finalEnd = total ? Math.min(reqEnd === null ? total - 1 : reqEnd, total - 1) : (reqEnd === null ? start + CHUNK * 64 : reqEnd);

    const headers = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges'
    };
    if (total) headers['Content-Length'] = String(finalEnd - start + 1);
    if (hadRange && total) { headers['Content-Range'] = `bytes ${start}-${finalEnd}/${total}`; res.writeHead(206, headers); }
    else res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();

    let pos = start;
    let first = true;
    while (pos <= finalEnd && !aborted) {
      const end = Math.min(pos + CHUNK - 1, finalEnd);
      let pr;
      try { pr = await getChunk(pos, end, state); }
      catch (e) {
        if (first) { evictStreamCache(initialUrl); evictStreamCache(targetUrl); }
        try { res.destroy(); } catch (_) {}
        return;
      }
      first = false;
      let got = 0;
      await new Promise((resolve) => {
        pr.on('data', (d) => { got += d.length; if (!res.write(d)) { pr.pause(); res.once('drain', () => pr.resume()); } });
        pr.on('end', resolve);
        pr.on('error', resolve);
        pr.on('aborted', resolve);
        res.once('close', resolve);
      });
      if (got === 0) { evictStreamCache(initialUrl); evictStreamCache(targetUrl); break; }
      pos += got;
      if (!total && got < (end - (pos - got) + 1)) break;
    }
    if (!res.writableEnded) res.end();
  } catch (e) {
    evictStreamCache(initialUrl);
    if (!res.headersSent) { res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end('Proxy error'); }
    else { try { res.destroy(); } catch (_) {} }
  }
}

const gvRedirectCache = new Map();

async function handleAudioProxy(req, res, targetUrl, redirectsLeft = 5, origUrl = null) {
  const initialUrl = origUrl || targetUrl;
  if (!targetUrl) {
    res.writeHead(400);
    return res.end('Missing url');
  }
  try {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      res.writeHead(400);
      return res.end('Invalid url');
    }
    if (redirectsLeft === 5 && gvRedirectCache.has(targetUrl)) {
      targetUrl = gvRedirectCache.get(targetUrl);
      try {
        parsed = new URL(targetUrl);
      } catch (e) {
        res.writeHead(400);
        return res.end('Invalid url');
      }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.writeHead(400);
      return res.end('Unsupported protocol');
    }
    const hostLower = (parsed.hostname || '').toLowerCase();
    if (hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '::1') {
      res.writeHead(403);
      return res.end('Blocked target');
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const forward = { host: parsed.host };
    for (const key of ['range', 'accept', 'accept-language']) {
      if (req.headers[key] !== undefined) forward[key] = req.headers[key];
    }

    if (hostLower.endsWith('googlevideo.com')) {
      if (!forward['range']) {
        forward['range'] = 'bytes=0-';
      }
      const cParam = (parsed.searchParams.get('c') || '').toUpperCase();
      forward['user-agent'] = googleVideoUserAgent(parsed);
      if ((cParam === 'WEB' || cParam === 'WEB_REMIX' || cParam === 'TVHTML5') && fs.existsSync(YT_COOKIES_FILE)) {
        const authHdrs = getYtAuthHeaders();
        if (authHdrs && authHdrs.Cookie) forward['cookie'] = authHdrs.Cookie;
      }
    } else {
      forward['user-agent'] = req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    }

    const isGv = hostLower.endsWith('googlevideo.com');
    const proxyReq = client.request(targetUrl, {
      method: req.method,
      family: 4,
      agent: parsed.protocol === 'https:' ? keepAliveHttpsAgent : undefined,
      headers: forward
    }, (proxyRes) => {
      if (res.writableEnded) {
        proxyRes.destroy();
        return;
      }
      if ([301, 302, 303, 307, 308].includes(proxyRes.statusCode) && proxyRes.headers.location && redirectsLeft > 0) {
        proxyRes.resume();
        const nextUrl = new URL(proxyRes.headers.location, targetUrl).toString();
        gvRedirectCache.set(initialUrl, nextUrl);
        boundMap(gvRedirectCache, 100);
        return handleAudioProxy(req, res, nextUrl, redirectsLeft - 1, initialUrl);
      }
      if (proxyRes.statusCode >= 400) {
        try { logger.log('warn', 'audio-proxy upstream ' + proxyRes.statusCode + ' host=' + parsed.hostname + ' c=' + (parsed.searchParams.get('c') || 'none')); } catch (_) {}
        if (proxyRes.statusCode === 403 || proxyRes.statusCode === 410) {
          evictStreamCache(initialUrl);
          evictStreamCache(targetUrl);
        }
        proxyRes.resume();
        res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        return res.end('Upstream error');
      }
      const outHeaders = Object.assign({}, proxyRes.headers);
      delete outHeaders['access-control-allow-origin'];
      delete outHeaders['Access-Control-Allow-Origin'];
      delete outHeaders['access-control-allow-credentials'];
      delete outHeaders['x-frame-options'];
      outHeaders['Access-Control-Allow-Origin'] = '*';
      outHeaders['Access-Control-Allow-Headers'] = '*';
      outHeaders['Access-Control-Expose-Headers'] = 'Content-Length, Content-Range, Accept-Ranges';

      res.writeHead(proxyRes.statusCode || 200, outHeaders);
      proxyRes.on('error', () => {
        try { res.destroy(); } catch (e) {}
      });
      proxyRes.pipe(res);
    });

    proxyReq.setTimeout(120000, () => {
      proxyReq.destroy(new Error('Proxy timeout'));
    });

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        res.end('Proxy error');
      } else {
        try { res.destroy(); } catch (err) {}
      }
    });

    req.on('error', () => { try { proxyReq.destroy(); } catch (e) {} });
    req.on('close', () => {
      if (!res.writableEnded) {
        try { proxyReq.destroy(); } catch (e) {}
      }
    });
    if (req.method === 'GET' || req.method === 'HEAD' || req.readableEnded) {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
      res.end('Proxy failed');
    }
  }
}

function defaultDownloadsDir() {
  return defaultDownloadDir();
}

function getDownloadsDir() {
  const dir = resolveDownloadDir() || defaultDownloadsDir();
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  }
  return dir;
}

function sanitizeFilename(str) {
  return (str || 'track')
  .replace(/[<>:"/\\|?*]/g, '')
  .replace(/\s+/g, ' ')
  .trim();
}

const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.flac', '.opus', '.wav', '.ogg', '.oga', '.aac', '.webm', '.weba']);

let downloadsIndex = null;
let downloadsIndexBuiltAt = 0;
const DOWNLOADS_INDEX_TTL = 15000;

async function buildDownloadsIndex() {
  const dir = getDownloadsDir();
  const map = new Map();
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) continue;
      const base = entry.name.slice(0, entry.name.length - ext.length).toLowerCase();
      if (base) map.set(base, entry.name);
    }
  } catch (e) {}
  downloadsIndex = map;
  downloadsIndexBuiltAt = Date.now();
  return map;
}

async function findDownloadedFile(title, artist) {
  if (!downloadsIndex || Date.now() - downloadsIndexBuiltAt > DOWNLOADS_INDEX_TTL) {
    await buildDownloadsIndex();
  }
  return findDownloadedFileName(downloadsIndex, title, artist);
}

function findDownloadedFileName(index, title, artist) {
  if (!title && !artist) return null;
  const key = `${sanitizeFilename(artist || 'unknown artist')} - ${sanitizeFilename(title || 'untitled')}`.toLowerCase();
  return index.get(key) || null;
}

async function cleanupDownloadArtifacts(dir, beforeSet, baseName, videoId, chosenExt, keepSuccessFile) {
  try {
    const afterFiles = await fs.promises.readdir(dir);
    const trashExts = new Set(['.webp', '.webm', '.part', '.ytdl', '.temp', '.jpg', '.jpeg', '.png', '.json', '.vtt', '.m4a', '.opus', '.mp4']);
    const chosenExtWithDot = '.' + chosenExt.toLowerCase();

    for (const f of afterFiles) {
      if (beforeSet.has(f)) continue;

      const fileExt = path.extname(f).toLowerCase();
      const belongs = f.startsWith(baseName) || (videoId && f.includes(videoId));
      if (!belongs) continue;

      if (keepSuccessFile && f === `${baseName}${chosenExtWithDot}`) {
        continue;
      }

      if (trashExts.has(fileExt) || !keepSuccessFile) {
        if (fileExt === chosenExtWithDot && keepSuccessFile) {
          continue;
        }
        try {
          await fs.promises.unlink(path.join(dir, f));
        } catch (_) {}
      }
    }
  } catch (_) {}
}

async function downloadCoverTemp(thumbUrl, tmpDir) {
  if (!thumbUrl || typeof thumbUrl !== 'string') return null;
  const targetUrl = upgradeArtworkUrl(thumbUrl) || thumbUrl;
  if (!targetUrl) return null;
  const coverTmp = path.join(tmpDir, 'cover_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg');
  try {
    if (/^https?:\/\//i.test(targetUrl)) {
      const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) return null;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (!buf || buf.length < 32) return null;
      await fs.promises.writeFile(coverTmp, buf);
      return coverTmp;
    } else if (fs.existsSync(targetUrl)) {
      await fs.promises.copyFile(targetUrl, coverTmp);
      return coverTmp;
    }
  } catch (err) {
    try { if (fs.existsSync(coverTmp)) await fs.promises.unlink(coverTmp); } catch (_) {}
  }
  return null;
}

async function handleDownload(req, res, trackUrl, title, artist, format = 'mp3', quality = '0', startParam = null, endParam = null, raw = false, trackId = null, streamUrlParam = null) {
  trackUrl = normalizeSoundCloudUrl(trackUrl);
  if (!trackUrl && (!title || !artist)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'missing track information' }));
  }

  let start = null;
  if (startParam !== null && startParam !== undefined && startParam !== '') {
    const n = typeof startParam === 'number' ? startParam : parseFloat(startParam);
    if (!isNaN(n)) start = Math.max(0, n);
  }
  let end = null;
  if (endParam !== null && endParam !== undefined && endParam !== '') {
    const n = typeof endParam === 'number' ? endParam : parseFloat(endParam);
    if (!isNaN(n)) end = Math.max(0, n);
  }

  const trimArgs = [];
  if (start !== null || end !== null) {
    const s = start !== null ? start : 0;
    trimArgs.push('--postprocessor-args', 'ffmpeg:-ss ' + s + (end ? ' -to ' + end : ''));
  }

  const isRaw = Boolean(raw);
  const parsedUrl = (req && req.url) ? url.parse(req.url, true) : { query: {} };
  let downloadsDir = getDownloadsDir();
  const customDir = parsedUrl.query && parsedUrl.query.customDir;
  if (customDir) {
    try {
      if (!fs.existsSync(customDir)) {
        fs.mkdirSync(customDir, { recursive: true });
      }
      if (fs.existsSync(customDir)) {
        downloadsDir = customDir;
      }
    } catch (_) {}
  }
  const tmpDir = path.join(downloadsDir, '.tmp');
  if (!fs.existsSync(tmpDir)) {
    try { await fs.promises.mkdir(tmpDir, { recursive: true }); } catch (_) {}
  }

  const thumbUrl = parsedUrl.query && parsedUrl.query.thumbnail;
  let coverTmp = null;
  if (thumbUrl && !isRaw) {
    try {
      coverTmp = await downloadCoverTemp(thumbUrl, tmpDir);
    } catch (_) {}
  }

  const cleanTitle = sanitizeFilename(title || 'untitled');
  const cleanArtist = sanitizeFilename(artist || 'unknown artist');
  const validFormats = ['mp3', 'm4a', 'flac', 'opus', 'wav', 'ogg'];
  const safeFormat = String(format || '').toLowerCase();
  const ext = isRaw ? 'wav' : (validFormats.includes(safeFormat) ? safeFormat : 'mp3');
  const safeQuality = /^\d+$/.test(String(quality)) ? String(quality) : '0';
  const tempName = isRaw ? ('raw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.wav') : null;
  const outFilename = isRaw ? tempName : `${cleanArtist} - ${cleanTitle}.${ext}`;
  const outPath = isRaw ? path.join(tmpDir, tempName) : path.join(downloadsDir, outFilename);
  const tempTemplate = isRaw ? path.join(tmpDir, tempName.replace(/\.wav$/, '.%(ext)s')) : path.join(downloadsDir, `${cleanArtist} - ${cleanTitle}.%(ext)s`);

  let targetUrl = trackUrl;
  if (!isSafeMediaUrl(targetUrl) || targetUrl.includes('deezer.com')) {
    targetUrl = `ytsearch1:${cleanArtist} ${cleanTitle} official audio`;
  }

  let cleanId = cleanTrackId(trackId);
  if (!cleanId && targetUrl) {
    const vidMatch = String(targetUrl).match(/(?:v=|\/embed\/|\/watch\/|youtu\.be\/|\/v\/)([a-zA-Z0-9_-]{11})/);
    if (vidMatch) cleanId = cleanTrackId(vidMatch[1]);
  }

  const downloadKey = !isRaw ? JSON.stringify([cleanId || targetUrl, cleanArtist, cleanTitle, ext, safeQuality, start, end]) : null;
  if (downloadKey && downloadInFlight.has(downloadKey)) {
    const outcome = await downloadInFlight.get(downloadKey);
    res.writeHead(outcome.status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome.body));
  }

  let resolveDownload;
  const downloadPromise = downloadKey ? new Promise(resolve => { resolveDownload = resolve; }) : null;
  if (downloadKey) downloadInFlight.set(downloadKey, downloadPromise);
  let downloadOutcome = null;
  const sendDownloadResponse = (status, body) => {
    downloadOutcome = { status, body };
    if (resolveDownload) resolveDownload(downloadOutcome);
    if (!res.writableEnded) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    }
  };

  try {
  const cachedFile = cleanId ? await findCachedFile(cleanId) : null;
  if (cachedFile) {
    const ffmpegBin = resolveBinary('ffmpeg');
    if (ffmpegBin) {
      const bitrateMap = { '0': '320k', '2': '256k', '4': '192k', '5': '128k' };
      const bitrate = bitrateMap[safeQuality] || '320k';
      let ffmpegArgs;
      if (coverTmp && ext === 'mp3') {
        ffmpegArgs = ['-y'];
        if (start !== null) ffmpegArgs.push('-ss', String(start));
        if (end !== null) ffmpegArgs.push('-to', String(end));
        ffmpegArgs.push('-i', cachedFile, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), outPath);
      } else {
        ffmpegArgs = ['-y'];
        if (start !== null) ffmpegArgs.push('-ss', String(start));
        if (end !== null) ffmpegArgs.push('-to', String(end));
        ffmpegArgs.push('-i', cachedFile);
        if (coverTmp && ['m4a', 'flac'].includes(ext)) {
          ffmpegArgs.push('-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
        }
        if (['mp3', 'm4a', 'opus', 'ogg'].includes(ext)) {
          ffmpegArgs.push('-b:a', bitrate);
        }
        ffmpegArgs.push('-metadata', `title=${title || cleanTitle}`);
        ffmpegArgs.push('-metadata', `artist=${artist || cleanArtist}`);
        ffmpegArgs.push(outPath);
      }

      let ffmpegProc = null;
      res.on('close', () => {
        if (coverTmp) {
          try { fs.unlinkSync(coverTmp); } catch (_) {}
        }
        if (!res.writableEnded && ffmpegProc) {
          try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
          try { fs.unlinkSync(outPath); } catch (_) {}
        }
      });

      try {
        await new Promise((resolve, reject) => {
          ffmpegProc = spawn(ffmpegBin, ffmpegArgs, { windowsHide: true });
          ffmpegProc.on('close', code => {
            if (code === 0) resolve();
            else reject(new Error(`ffmpeg exited with code ${code}`));
          });
          ffmpegProc.on('error', reject);
        });
        downloadsIndex = null;
        return sendDownloadResponse(200, isRaw ? {
          success: true,
          tempName: tempName
        } : {
          success: true,
          filename: outFilename,
          directory: downloadsDir
        });
      } catch (cachedErr) {
        try { await fs.promises.unlink(outPath); } catch (_) {}
      }
    }
  }

  const targetDir = isRaw ? tmpDir : downloadsDir;
  const beforeFiles = new Set(await fs.promises.readdir(targetDir).catch(() => []));
  let child = null;

  async function cleanupPartial() {
    try {
      const files = await fs.promises.readdir(targetDir);
      const prefix = isRaw ? tempName.replace(/\.wav$/, '') : `${cleanArtist} - ${cleanTitle}.`;
      for (const f of files) {
        if (beforeFiles.has(f)) continue;
        if (!f.startsWith(prefix)) continue;
        const lower = f.toLowerCase();
        if (
          lower.endsWith('.part') ||
          lower.endsWith('.ytdl') ||
          lower.endsWith('.temp') ||
          f === outFilename ||
          !res.writableEnded
        ) {
          try { await fs.promises.unlink(path.join(targetDir, f)); } catch (_) {}
        }
      }
    } catch (_) {}
  }

  res.on('close', () => {
    if (coverTmp) {
      try { fs.unlinkSync(coverTmp); } catch (_) {}
    }
    if (!res.writableEnded && child) {
      try { child.kill('SIGKILL'); } catch (e) {}
      cleanupPartial();
    }
  });

  const baseName = isRaw ? tempName.replace(/\.wav$/, '') : `${cleanArtist} - ${cleanTitle}`;
  const videoId = cleanId;

  const coverFormats = ['mp3', 'm4a', 'flac', 'opus', 'ogg'];
  const canCarryCover = !isRaw && coverFormats.includes(ext);

  const args = [
    '--no-playlist',
    '--no-check-certificates',
    '--no-warnings',
    '-x',
    '--audio-format', ext,
    '--audio-quality', safeQuality,
    '--embed-metadata',
    '-o', tempTemplate,
    '--extractor-args', YT_EXTRACTOR_ARGS,
  ];
  if (canCarryCover) {
    args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
  }
  if (trimArgs.length) {
    args.push(...trimArgs);
  }
  args.push('--', targetUrl);

  async function finalizeDownloadSuccess() {
    if (!isRaw) {
      await cleanupDownloadArtifacts(downloadsDir, beforeFiles, baseName, videoId, ext, true);
      downloadsIndex = null;
      if (coverTmp && ['mp3', 'm4a', 'flac'].includes(ext) && fs.existsSync(outPath)) {
        try {
          const embedTmp = outPath + '.cover.' + ext;
          const bitrateMap = { '0': '320k', '2': '256k', '4': '192k', '5': '128k' };
          const bitrate = bitrateMap[safeQuality] || '320k';
          const ffmpegBin = resolveBinary('ffmpeg');
          if (ffmpegBin) {
            let embedArgs;
            if (ext === 'mp3') {
              embedArgs = ['-y', '-i', outPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), embedTmp];
            } else {
              embedArgs = ['-y', '-i', outPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic'];
              if (['m4a', 'opus', 'ogg'].includes(ext)) embedArgs.push('-b:a', bitrate);
              embedArgs.push('-metadata', 'title=' + (title || cleanTitle), '-metadata', 'artist=' + (artist || cleanArtist), embedTmp);
            }
            await new Promise((resolve, reject) => {
              const proc = spawn(ffmpegBin, embedArgs, { windowsHide: true });
              proc.on('close', code => (code === 0 ? resolve() : reject(new Error('ffmpeg failed ' + code))));
              proc.on('error', reject);
            });
            await fs.promises.rename(embedTmp, outPath);
          }
        } catch (_) {
          try { if (fs.existsSync(outPath + '.cover.' + ext)) await fs.promises.unlink(outPath + '.cover.' + ext); } catch (_) {}
        }
      }
    }
    return sendDownloadResponse(200, isRaw ? {
      success: true,
      tempName: tempName
    } : {
      success: true,
      filename: outFilename,
      directory: downloadsDir
    });
  }

  try {
    await executeYtDlp(args, 60000, { onChild: c => { child = c; } });
    return finalizeDownloadSuccess();
  } catch (err) {
    try { logger.error('Download primary failed: ' + (title || trackUrl), err); } catch (_) {}
    if (res.writableEnded) {
      sendDownloadResponse(500, { success: false, error: err.message });
      return;
    }

    const errMsg = (err && (err.message || String(err))) || '';
    const isRetryable = /403|not a bot|sign in to confirm|drm protected/i.test(errMsg);

    if (isRetryable && (title || artist)) {
      const q = (artist && title) ? `${artist} - ${title}` : (title || artist);
      const isSc = /soundcloud\.com|scsearch/i.test(targetUrl);
      const fallbackTarget = isSc ? `ytsearch1:${q} audio` : `scsearch1:${q}`;
      try {
        const retryArgs = [
          '--no-playlist',
          '--no-check-certificates',
          '--no-warnings',
          '-x',
          '--audio-format', ext,
          '--audio-quality', safeQuality,
          '--embed-metadata',
          '-o', tempTemplate,
          '--extractor-args', YT_EXTRACTOR_ARGS,
        ];
        if (canCarryCover) {
          retryArgs.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
        }
        if (trimArgs.length) {
          retryArgs.push(...trimArgs);
        }
        retryArgs.push('--', fallbackTarget);

        await executeYtDlp(retryArgs, 60000, { onChild: c => { child = c; } });
        return finalizeDownloadSuccess();
      } catch (retryErr) {
        try { logger.error('Download fallback retry failed: ' + fallbackTarget, retryErr); } catch (_) {}
      }
    }

    if (res.writableEnded) {
      sendDownloadResponse(500, { success: false, error: err.message });
      return;
    }

    try {
      const fallbackArgs = [
        '--no-playlist',
        '--no-check-certificates',
        '--no-warnings',
        '-x',
        '--audio-format', ext,
        '--audio-quality', safeQuality,
        '--embed-metadata',
        '-o', tempTemplate,
        '--extractor-args', YT_EXTRACTOR_ARGS,
      ];
      if (canCarryCover) {
        fallbackArgs.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
      }
      if (trimArgs.length) {
        fallbackArgs.push(...trimArgs);
      }
      fallbackArgs.push('--', targetUrl);

      await executeYtDlp(fallbackArgs, 60000, { onChild: c => { child = c; } });
      return finalizeDownloadSuccess();
    } catch (e2) {
      if (!isRaw) {
        await cleanupDownloadArtifacts(downloadsDir, beforeFiles, baseName, videoId, ext, false);
      } else {
        await cleanupPartial();
      }
      try { logger.error('Download failure: ' + (title || trackUrl) + ' (' + (e2.message || err.message) + ')', e2); } catch (_) {}
      sendDownloadResponse(500, { success: false, error: e2.message || err.message });
    }
  }
  } finally {
    if (coverTmp) {
      try { await fs.promises.unlink(coverTmp); } catch (_) {}
    }
    if (downloadKey && downloadInFlight.get(downloadKey) === downloadPromise) {
      downloadInFlight.delete(downloadKey);
    }
    if (resolveDownload && !downloadOutcome) {
      resolveDownload({ status: 500, body: { success: false, error: 'Download ended without a result' } });
    }
  }
}

function handleTmpFile(req, res, parsedUrl) {
  const fileName = parsedUrl.query.name || '';
  if (!/^[\w .-]+\.wav$/.test(fileName) || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Invalid file name' }));
  }
  const downloadsDir = getDownloadsDir();
  const filePath = path.join(downloadsDir, '.tmp', fileName);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'File not found' }));
  }
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': 'audio/wav',
    'Content-Length': stat.size
  });
  const stream = fs.createReadStream(filePath);
  stream.pipe(res);
  req.on('close', () => {
    if (!res.writableEnded) stream.destroy();
  });
}

async function handleEncode(req, res, parsedUrl) {
  const sourceName = parsedUrl.query.name || '';
  const title = parsedUrl.query.title || 'untitled';
  const artist = parsedUrl.query.artist || 'unknown artist';
  const format = parsedUrl.query.format || 'mp3';
  const quality = parsedUrl.query.quality || '0';

  const validFormats = ['mp3', 'm4a', 'flac', 'opus', 'wav', 'ogg'];
  const safeFormat = String(format || '').toLowerCase();
  const ext = validFormats.includes(safeFormat) ? safeFormat : 'mp3';
  const bitrateMap = {
    '0': '320k',
    '2': '256k',
    '4': '192k',
    '5': '128k',
  };
  const bitrate = bitrateMap[String(quality)] || '320k';

  let downloadsDir = getDownloadsDir();
  const customDir = parsedUrl.query && parsedUrl.query.customDir;
  if (customDir) {
    try {
      if (!fs.existsSync(customDir)) {
        fs.mkdirSync(customDir, { recursive: true });
      }
      if (fs.existsSync(customDir)) {
        downloadsDir = customDir;
      }
    } catch (_) {}
  }
  const tmpDir = path.join(downloadsDir, '.tmp');
  if (!fs.existsSync(tmpDir)) {
    try { await fs.promises.mkdir(tmpDir, { recursive: true }); } catch (_) {}
  }
  const thumbUrl = parsedUrl.query && parsedUrl.query.thumbnail;
  let coverTmp = null;
  if (thumbUrl) {
    try {
      coverTmp = await downloadCoverTemp(thumbUrl, tmpDir);
    } catch (_) {}
  }
  const cleanTitle = sanitizeFilename(title);
  const cleanArtist = sanitizeFilename(artist);
  const outFilename = `${cleanArtist} - ${cleanTitle}.${ext}`;
  const outPath = path.join(downloadsDir, outFilename);

  const renderTempName = 'render_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.wav';
  const renderTempPath = path.join(tmpDir, renderTempName);

  const MAX_BODY_SIZE = 500 * 1024 * 1024;
  let receivedBytes = 0;
  let aborted = false;

  const fileWriteStream = fs.createWriteStream(renderTempPath);

  try {
    await new Promise((resolve, reject) => {
      req.on('data', chunk => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_BODY_SIZE) {
          aborted = true;
          try { req.destroy(new Error('Payload too large')); } catch (_) {}
          try { fileWriteStream.destroy(); } catch (_) {}
          try { fs.unlinkSync(renderTempPath); } catch (_) {}
          if (!res.writableEnded) {
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'WAV exceeds 300MB limit' }));
          }
          reject(new Error('Payload too large'));
          return;
        }
        fileWriteStream.write(chunk);
      });
      req.on('end', () => {
        fileWriteStream.end(() => resolve());
      });
      req.on('error', err => {
        try { fs.unlinkSync(renderTempPath); } catch (_) {}
        reject(err);
      });
      fileWriteStream.on('error', err => {
        try { fs.unlinkSync(renderTempPath); } catch (_) {}
        reject(err);
      });
    });
  } catch (readErr) {
    if (aborted) return;
    try { fs.unlinkSync(renderTempPath); } catch (_) {}
    if (!res.writableEnded) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: readErr.message || 'Failed to read audio body' }));
    }
    return;
  }

  const ffmpegBin = resolveBinary('ffmpeg');
  if (!ffmpegBin) {
    try { await fs.promises.unlink(renderTempPath); } catch (_) {}
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'ffmpeg not found' }));
    }
    return;
  }

  let ffmpegProc = null;
  res.on('close', () => {
    if (coverTmp) {
      try { fs.unlinkSync(coverTmp); } catch (_) {}
    }
    if (!res.writableEnded && ffmpegProc) {
      try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
      try { fs.unlinkSync(renderTempPath); } catch (_) {}
      try { fs.unlinkSync(outPath); } catch (_) {}
    }
  });

  let ffmpegArgs;
  if (coverTmp && ext === 'mp3') {
    ffmpegArgs = ['-y', '-i', renderTempPath, '-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-b:a', bitrate, '-metadata', 'title=' + title, '-metadata', 'artist=' + artist, outPath];
  } else {
    ffmpegArgs = ['-y', '-i', renderTempPath];
    if (coverTmp && ['m4a', 'flac'].includes(ext)) {
      ffmpegArgs.push('-i', coverTmp, '-map', '0:a:0', '-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
    }
    if (['mp3', 'm4a', 'opus', 'ogg'].includes(ext)) {
      ffmpegArgs.push('-b:a', bitrate);
    }
    ffmpegArgs.push('-metadata', `title=${title}`);
    ffmpegArgs.push('-metadata', `artist=${artist}`);
    ffmpegArgs.push(outPath);
  }

  try {
    await new Promise((resolve, reject) => {
      ffmpegProc = spawn(ffmpegBin, ffmpegArgs, { windowsHide: true });
      ffmpegProc.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}`));
      });
      ffmpegProc.on('error', reject);
    });

    downloadsIndex = null;
    if (!res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        filename: outFilename,
        directory: downloadsDir
      }));
    }
  } catch (err) {
    try { logger.error('Encode failure: ' + (title || sourceName) + ' (' + err.message + ')', err); } catch (_) {}
    try { await fs.promises.unlink(outPath); } catch (_) {}
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: err.message || 'Encoding failed' }));
    }
  } finally {
    if (coverTmp) {
      try { await fs.promises.unlink(coverTmp); } catch (_) {}
    }
    try { await fs.promises.unlink(renderTempPath); } catch (_) {}
    if (sourceName && /^[\w .-]+\.wav$/.test(sourceName)) {
      try { await fs.promises.unlink(path.join(tmpDir, sourceName)); } catch (_) {}
    }
  }
}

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

const SERVER_TOKEN = crypto.randomBytes(24).toString('hex');

const TOKEN_PROTECTED_ROUTES = new Set([
  '/api/yt-cookies-from-browser',
  '/api/save-track-source',
  '/api/reset-track-source',
  '/api/save-default-settings',
  '/api/state',
  '/api/translate',
  '/api/i18n-batch',
  '/api/vibe',
  '/api/search',
  '/api/artist',
  '/api/lyrics',
  '/api/lyrics-options',
  '/api/lyrics-align',
  '/api/audio-options',
  '/api/download',
  '/api/spotify-import',
  '/api/spotify-embed-entity',
  '/api/spotify-auth-start',
  '/api/spotify-status',
  '/api/spotify-library',
  '/api/spotify-logout',
  '/api/prefetch',
  '/api/check-cache',
  '/api/stream-info',
  '/api/track-analysis',
  '/api/tools-status',
  '/api/tools-install',
  '/api/tools/status',
  '/api/tools/install',
  '/api/library',
  '/api/library-add',
  '/api/library-update',
  '/api/library-remove',
  '/api/offline-library',
  '/api/offline-status',
  '/api/offline-download-track',
  '/api/offline-delete',
  '/api/clear-offline-library',
  '/api/save-custom-lyrics',
  '/api/encode',
  '/api/yandex-import',
  '/api/tiktok-import',
  '/api/vk-import',
  '/api/check-playlist-unavailable'
]);

function getServerToken() {
  return SERVER_TOKEN;
}

function tokenMatches(provided) {
  if (typeof provided !== 'string') return false;
  const expected = Buffer.from(SERVER_TOKEN);
  const given = Buffer.from(provided);
  if (given.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(given, expected);
  } catch (e) {
    return false;
  }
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
          const parsedSrc = new URL(rawSrc, `http://127.0.0.1:${ACTIVE_PORT}`);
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

const SPOTIFY_PATHFINDER_URL = 'https://api-partner.spotify.com/pathfinder/v1/query';
const SPOTIFY_FETCH_PLAYLIST_HASH = '8964e8eafb21aa992a7d951d256d83285c04be2105d209262901de70cb97584a';

function pathfinderRequest(accessToken, variables) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      variables,
      operationName: 'fetchPlaylist',
      extensions: { persistedQuery: { version: 1, sha256Hash: SPOTIFY_FETCH_PLAYLIST_HASH } }
    });
    const req = https.request(SPOTIFY_PATHFINDER_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'text/html,application/json',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://open.spotify.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 15000
    }, (r) => {
      if (r.statusCode !== 200) {
        try { logger.log('error', `api-partner.spotify.com status ${r.statusCode}`); } catch (_) {}
      }
      let b = '';
      r.on('data', c => b += c);
      r.on('end', () => {
        if (r.statusCode !== 200) return reject(new Error(`Pathfinder status ${r.statusCode}`));
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('Invalid pathfinder response')); }
      });
    });
    req.on('error', (err) => {
      try { logger.log('error', `api-partner.spotify.com error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      try { logger.log('error', 'api-partner.spotify.com timeout'); } catch (_) {}
      reject(new Error('Pathfinder request timed out'));
    });
    req.write(payload);
    req.end();
  });
}

async function fetchFullSpotifyPlaylist(playlistId, accessToken) {
  const uri = `spotify:playlist:${playlistId}`;
  const first = await pathfinderRequest(accessToken, { uri, offset: 0, limit: 100, enableWatchFeedEntrypoint: true });
  const content = first?.data?.playlistV2?.content;
  if (!content || !Array.isArray(content.items)) return null;
  const total = content.totalCount || content.items.length;
  const items = content.items.slice();
  let offset = items.length;
  let guard = 0;
  while (offset < total && guard++ < 100) {
    const page = await pathfinderRequest(accessToken, { uri, offset, limit: 100, enableWatchFeedEntrypoint: true });
    const pageItems = page?.data?.playlistV2?.content?.items;
    if (!Array.isArray(pageItems) || pageItems.length === 0) throw new Error('Incomplete Pathfinder playlist');
    items.push(...pageItems);
    offset += pageItems.length;
  }
  if (offset < total) throw new Error('Incomplete Pathfinder playlist');
  const tracks = items.map(it => {
    const t = it?.itemV2?.data || it?.item?.data || {};
    const rawArtistItems = [
      ...(Array.isArray(t.artists?.items) ? t.artists.items : []),
      ...(Array.isArray(t.firstArtist?.items) ? t.firstArtist.items : []),
      ...(Array.isArray(t.otherArtists?.items) ? t.otherArtists.items : [])
    ];
    const trackArtists = Array.from(new Set(
      rawArtistItems
        .map(a => String(a?.profile?.name || a?.name || '').trim())
        .filter(name => name && !streamMatcher.isGenericArtist(name))
    ));
    const albumArtists = (t.albumOfTrack?.artists?.items || []).map(a => a?.profile?.name || a?.name).filter(Boolean);
    const artists = trackArtists.length ? trackArtists : albumArtists;
    const durationMs = t.trackDuration?.totalMilliseconds || t.duration?.totalMilliseconds || t.duration_ms;
    const duration = typeof durationMs === 'number' ? Math.round(durationMs / 1000) : 0;
    const sources = t.albumOfTrack?.coverArt?.sources || [];
    const cover = sources.length ? sources[sources.length - 1].url : '';
    const uriMatch = String(t.uri || '').match(/spotify:track:([A-Za-z0-9]{22})/);
    const spotifyId = uriMatch ? uriMatch[1] : '';
    return {
      id: spotifyId ? `sp_${spotifyId}` : undefined,
      spotifyId: spotifyId || undefined,
      spotifyUrl: spotifyId ? `https://open.spotify.com/track/${spotifyId}` : undefined,
      platform: 'spotify',
      album: String(t.albumOfTrack?.name || '').trim() || undefined,
      title: (t.name || '').trim(),
      artist: artists.join(', '),
      duration,
      cover,
      thumbnail: cover,
      isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
    };
  }).filter(t => t.title);
  return { tracks, total };
}

async function trySpotifyWebApi(playlistId) {
  loadSpotifyAuth();
  if (!spotifyAuth.token && !spotifyAuth.refreshToken) return null;
  try {
    const resp = await spotifyGetWithRetry(`https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}`);
    if (resp.status >= 200 && resp.status < 300) {
      const d = JSON.parse(resp.body);
      const name = d.name || 'Spotify Playlist';
      const cover = (d.images && Array.isArray(d.images) && d.images[0] && d.images[0].url) ? d.images[0].url : '';
      const playlistItems = d.items || d.tracks;
      if (!Array.isArray(playlistItems?.items)) return null;
      let items = playlistItems.items.slice();
      let nextUrl = playlistItems?.next;
      let guard = 0;
      while (nextUrl && guard++ < 100) {
        const nextResp = await spotifyGetWithRetry(nextUrl);
        if (nextResp.status < 200 || nextResp.status >= 300) return null;
        const nextData = JSON.parse(nextResp.body);
        if (!Array.isArray(nextData.items) || !nextData.items.length) return null;
        items.push(...nextData.items);
        nextUrl = nextData.next;
      }
      if (nextUrl || (Number.isInteger(playlistItems.total) && items.length < playlistItems.total)) return null;
      const tracks = items.map(it => {
        const t = it?.item || it?.track || it || {};
        const imgs = t.album?.images || [];
        const cover = imgs.length ? imgs[0].url : '';
        const spId = t.id && /^[A-Za-z0-9]{22}$/.test(String(t.id)) ? String(t.id) : '';
        return {
          id: spId ? `sp_${spId}` : undefined,
          spotifyId: spId || undefined,
          spotifyUrl: t.external_urls?.spotify || (spId ? `https://open.spotify.com/track/${spId}` : undefined),
          platform: 'spotify',
          album: t.album?.name || undefined,
          title: t.name || '',
          artist: Array.isArray(t.artists) ? t.artists.map(a => a.name).join(', ') : '',
          duration: t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined,
          cover,
          thumbnail: cover,
          isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
        };
      }).filter(t => t.title);
      return { success: true, name, cover, tracks, total: tracks.length };
    }
  } catch (e) {}
  return null;
}

function fetchSpotifyEmbed(playlistId, ua) {
  return new Promise((resolve, reject) => {
    const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
    const req = https.get(embedUrl, {
      headers: {
        'User-Agent': ua,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/json',
        'Referer': 'https://open.spotify.com/'
      },
      timeout: 10000
    }, (res) => {
      if (res.statusCode !== 200) {
        try { logger.log('error', `open.spotify.com status ${res.statusCode}`); } catch (_) {}
      }
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', (err) => {
      try { logger.log('error', `open.spotify.com error: ${err.message}`); } catch (_) {}
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      try { logger.log('error', 'open.spotify.com timeout'); } catch (_) {}
      reject(new Error('timeout'));
    });
  });
}

const BRAND_ICON_COLORS = {
  spotify: '1ED760',
  youtubemusic: 'FF0000',
  youtube: 'FF0000',
  soundcloud: 'FF5500',
  applemusic: 'FA243C',
  deezer: 'A238FF',
  yandexmusic: 'FFCC00',
  tiktok: 'FFFFFF',
  vk: '0077FF',
  json: '7E7A8A'
};

async function handleBrandIcon(req, res, brandName) {
  const brand = String(brandName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!brand) {
    res.writeHead(400); return res.end();
  }
  const color = BRAND_ICON_COLORS[brand] || '';
  const cachedFile = path.join(THUMBNAILS_DIR, `brand_${brand}.svg`);
  if (fs.existsSync(cachedFile)) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=604800' });
    return fs.createReadStream(cachedFile).pipe(res);
  }
  try {
    const cdnUrl = color ? `https://cdn.simpleicons.org/${brand}/${color}` : `https://cdn.simpleicons.org/${brand}`;
    const resp = await fetch(cdnUrl, { signal: AbortSignal.timeout(6000) });
    if (resp.ok) {
      const svgText = await resp.text();
      if (svgText && svgText.includes('<svg')) {
        await fs.promises.writeFile(cachedFile, svgText, 'utf8');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=604800' });
        return res.end(svgText);
      }
    }
  } catch (_) {}
  res.writeHead(302, { Location: `https://cdn.simpleicons.org/${brand}${color ? '/' + color : ''}` });
  res.end();
}

async function handleSpotifyImport(req, res, inputUrl) {
  const m = (inputUrl || '').match(/^(?:(?:https:\/\/)?open\.spotify\.com\/(?:embed\/)?playlist\/|spotify:playlist:)([a-zA-Z0-9]{22})(?:[/?#]|$)/);
  if (!m) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Invalid Spotify playlist URL' }));
  }
  const playlistId = m[1];
  const apiResult = await trySpotifyWebApi(playlistId);
  if (apiResult && apiResult.tracks.length) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(apiResult));
  }
  const primaryUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const retryUa = 'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0';

  let embedRes;
  try {
    embedRes = await fetchSpotifyEmbed(playlistId, primaryUa);
    if (embedRes.status === 403 || embedRes.status === 429) {
      await new Promise(r => setTimeout(r, 800));
      embedRes = await fetchSpotifyEmbed(playlistId, retryUa);
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Network error connecting to Spotify' }));
  }

  if (embedRes.status === 404) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_not_found', error: 'Playlist not found' }));
  }
  if (embedRes.status === 403) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_forbidden', error: 'Spotify refused request (403)' }));
  }
  if (embedRes.status === 429) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_rate_limited', error: 'Spotify rate limited (429)' }));
  }
  if (embedRes.status !== 200) {
    res.writeHead(embedRes.status || 500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, code: 'spotify_error', error: `Spotify returned status ${embedRes.status}` }));
  }

  try {
    const body = embedRes.body;
    const nextDataMatch = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!nextDataMatch) {
      const isPriv = /private/i.test(body);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: isPriv ? 'spotify_forbidden' : 'spotify_error', error: isPriv ? 'Private playlist' : 'Could not parse playlist' }));
    }

    const data = JSON.parse(nextDataMatch[1]);
    const pageProps = data?.props?.pageProps;
    if (pageProps?.status === 404) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: 'spotify_not_found', error: 'Playlist not found' }));
    }

    const entity = pageProps?.state?.data?.entity;
    const name = entity?.name || pageProps?.title || 'Spotify Playlist';
    const ogMatch = body.match(/<meta\s+(?:property|name)=["'](?:og:image|twitter:image)["']\s+content=["']([^"']+)["']/i);
    let cover = (entity?.images && Array.isArray(entity.images) && entity.images[0]?.url) ||
                (entity?.coverArt?.sources && Array.isArray(entity.coverArt.sources) && entity.coverArt.sources[0]?.url) ||
                entity?.image ||
                pageProps?.metadata?.image ||
                (ogMatch ? ogMatch[1] : '') ||
                '';

    let tracks = [];
    let limited = false;
    const accessToken = pageProps?.state?.settings?.session?.accessToken;
    let total = 0;
    if (accessToken) {
      try {
        const full = await fetchFullSpotifyPlaylist(playlistId, accessToken);
        if (full && full.tracks && full.tracks.length) {
          tracks = full.tracks;
          total = full.total || full.tracks.length;
        } else {
          limited = true;
          try { logger.log('warn', 'Spotify pathfinder non-200 or empty, falling back to embed trackList'); } catch (_) {}
        }
      } catch (e) {
        limited = true;
        try { logger.log('warn', `Spotify pathfinder error: ${e.message}, falling back to embed trackList`); } catch (_) {}
      }
    } else {
      limited = true;
    }

    if (!tracks.length) {
      if (Array.isArray(entity?.trackList) && entity.trackList.length > 0) {
        tracks = entity.trackList.slice(0, 100).map(t => {
          const duration = typeof t.duration === 'number' ? Math.round(t.duration / 1000) : (typeof t.duration_ms === 'number' ? Math.round(t.duration_ms / 1000) : 0);
          const trackCover = t.image || t.coverArt?.sources?.[0]?.url || '';
          const uriMatch = String(t.uri || t.uid || '').match(/spotify:track:([A-Za-z0-9]{22})/);
          const spId = uriMatch ? uriMatch[1] : '';
          return {
            id: spId ? `sp_${spId}` : undefined,
            spotifyId: spId || undefined,
            spotifyUrl: spId ? `https://open.spotify.com/track/${spId}` : undefined,
            platform: 'spotify',
            title: (t.title || t.name || '').trim(),
            artist: (t.subtitle || t.artist || '').trim(),
            duration,
            thumbnail: trackCover,
            cover: trackCover,
            isUnavailable: Boolean(t.playability?.playable === false || t.isPlayable === false || t.is_playable === false)
          };
        }).filter(t => t.title);
      }
      if (!tracks.length) {
        const seen = new Set();
        function walk(node) {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) { for (const item of node) walk(item); return; }
          const uri = typeof node.uri === 'string' ? node.uri : '';
          const title = node.title || node.name;
          const trackArt = Array.isArray(node.artists)
            ? node.artists.map(a => typeof a === 'string' ? a : (a.name || a.profile?.name)).filter(Boolean).join(', ')
            : (node.artists?.items || []).map(a => a?.profile?.name || a?.name).filter(Boolean).join(', ');
          const subtitle = node.subtitle || node.artist || trackArt || (node.albumOfTrack?.artists?.items || []).map(a => a.profile?.name).filter(Boolean).join(', ');
          const duration = node.duration?.totalMilliseconds || node.trackDuration?.totalMilliseconds || node.duration_ms || (typeof node.duration === 'number' ? node.duration : 0);
          if (title && typeof title === 'string' && (subtitle || uri.startsWith('spotify:track:')) && (uri.startsWith('spotify:track:') || node.entityType === 'track' || duration)) {
            const key = `${title}__${subtitle || ''}`;
            if (!seen.has(key)) {
              seen.add(key);
              const durSec = typeof duration === 'number' ? (duration > 1000 ? Math.round(duration / 1000) : Math.round(duration)) : 0;
              const trackCover = node.image || node.coverArt?.sources?.[0]?.url || '';
              const uriMatch = uri.match(/spotify:track:([A-Za-z0-9]{22})/);
              const spId = uriMatch ? uriMatch[1] : '';
              tracks.push({
                id: spId ? `sp_${spId}` : undefined,
                spotifyId: spId || undefined,
                spotifyUrl: spId ? `https://open.spotify.com/track/${spId}` : undefined,
                platform: 'spotify',
                title: title.trim(),
                artist: typeof subtitle === 'string' ? subtitle.trim() : '',
                duration: durSec,
                thumbnail: trackCover,
                cover: trackCover
              });
            }
            return;
          }
          for (const k of Object.keys(node)) walk(node[k]);
        }
        walk(data);
        tracks = tracks.slice(0, 100);
      }
    }

    if (!total) {
      total = entity?.totalCount || (Array.isArray(entity?.trackList) ? entity.trackList.length : 0) || tracks.length;
    }

    if (!tracks.length) {
      const isPriv = /private/i.test(body) || /private/i.test(JSON.stringify(pageProps || {}));
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: isPriv ? 'spotify_forbidden' : 'spotify_error', error: isPriv ? 'Private playlist' : 'Could not read tracks' }));
    }

    if (limited && (!Array.isArray(entity?.trackList) || !Number.isInteger(entity.totalCount) || entity.totalCount > entity.trackList.length || entity.trackList.length > 100)) {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, code: 'spotify_incomplete', error: 'Spotify exposed only part of this playlist. Connect your account or use Export files.' }));
    }
    const hasMore = false;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, name, cover, tracks, hasMore, total, limited }));
  } catch (err) {
    try { logger.log('error', `Spotify import failed: ${err.message}`); } catch (_) {}
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, code: 'spotify_error', error: 'Internal server error' }));
  }
}

function fetchHtmlWithRedirects(targetUrl, maxRedirects = 5, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let redirects = 0;
    function fetchUrl(currentUrl) {
      let parsed;
      try { parsed = new URL(currentUrl); } catch (e) { return reject(e); }
      const client = parsed.protocol === 'http:' ? http : https;
      const req = client.get(currentUrl, {
        family: 4,
        agent: parsed.protocol === 'https:' ? keepAliveHttpsAgent : undefined,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        timeout: timeoutMs
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          if (++redirects > maxRedirects) {
            return reject(new Error('Too many redirects'));
          }
          const nextUrl = new URL(res.headers.location, currentUrl).toString();
          return fetchUrl(nextUrl);
        }
        let body = '';
        res.on('data', c => body += c);
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body }));
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
    }
    fetchUrl(targetUrl);
  });
}

async function handleAppleImport(req, res, inputUrl) {
  const albumMatch = (inputUrl || '').match(/music\.apple\.com\/(?:[a-z]{2}\/)?album\/(?:[^/]+\/)?(\d+)/i);
  if (albumMatch) {
    try {
      const data = await fetchItunesJson(`https://itunes.apple.com/lookup?id=${albumMatch[1]}&entity=song`);
      const results = (data && Array.isArray(data.results)) ? data.results : [];
      const albumItem = results.find(r => r && r.wrapperType === 'collection');
      if (albumItem) {
        const tracks = results
          .filter(r => r && r.wrapperType === 'track')
          .map(item => {
            const artUrl = (item.artworkUrl100 || albumItem.artworkUrl100 || '').replace('100x100', '600x600');
            return {
              title: item.trackName || '',
              artist: item.artistName || albumItem.artistName || '',
              duration: item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 0,
              thumbnail: artUrl,
              cover: artUrl
            };
          });
        if (tracks.length > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: albumItem.collectionName || 'Album',
            cover: (albumItem.artworkUrl100 || '').replace('100x100', '600x600'),
            tracks
          }));
        }
      }
    } catch (_) {}
  }

  const m = (inputUrl || '').match(/music\.apple\.com\/.*?(pl\.(?:u-)?[a-zA-Z0-9_-]+)/i);
  if (!m) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Invalid Apple Music playlist URL' }));
  }

  try {
    const fetched = await fetchHtmlWithRedirects(inputUrl, 5, 15000);
    const { statusCode, body } = fetched;

    if (statusCode === 404) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'not_found', status: 404 }));
    }
    if (statusCode === 429) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'rate_limit', status: 429 }));
    }
    if (statusCode === 401 || statusCode === 403) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'private', status: 403 }));
    }

    let parsedData = null;
    const serverDataMatch = body.match(/<script\s+type=["']application\/json["']\s+id=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (serverDataMatch) {
      try { parsedData = JSON.parse(serverDataMatch[1]); } catch (e) {}
    }
    if (!parsedData) {
      const ldMatch = body.match(/<script\s+id=["']schema:music-playlist["']\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
      if (ldMatch) {
        try { parsedData = JSON.parse(ldMatch[1]); } catch (e) {}
      }
    }

    if (!parsedData) {
      const isPriv = /private|sign\s*in|login/i.test(body);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: isPriv ? 'private' : 'restricted', status: 403 }));
    }

    const tracks = [];
    const seen = new Set();
    let plTitle = '';
    let plCover = '';
    let totalCount = 0;

    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }

      if (!plTitle) {
        if (node.contentDescriptor?.kind === 'playlist' || node.type === 'playlists' || node.type === 'playlist') {
          plTitle = node.title || node.name || node.attributes?.name || '';
          if (node.artwork?.dictionary?.url) plCover = node.artwork.dictionary.url;
          else if (node.artwork?.url) plCover = node.artwork.url;
        } else if (node['@type'] === 'MusicPlaylist') {
          plTitle = node.name || '';
        }
      }

      if (!totalCount && typeof node.trackCount === 'number') {
        totalCount = node.trackCount;
      }

      const title = (typeof node.title === 'string' ? node.title : (typeof node.name === 'string' && (node['@type'] === 'MusicRecording' || node.type === 'songs') ? node.name : '')).trim();
      const artist = (typeof node.artistName === 'string' ? node.artistName : (typeof node.artist === 'string' ? node.artist : (typeof node.byArtist?.name === 'string' ? node.byArtist.name : ''))).trim();
      const durRaw = node.durationInMillis || node.duration || node.duration_ms;
      let duration;
      if (typeof durRaw === 'number') {
        duration = durRaw > 1000 ? Math.round(durRaw / 1000) : Math.round(durRaw);
      } else if (typeof durRaw === 'string' && durRaw.startsWith('PT')) {
        const mDur = durRaw.match(/PT(?:(\d+)M)?(?:(\d+)S)?/);
        if (mDur) duration = (parseInt(mDur[1] || '0', 10) * 60) + parseInt(mDur[2] || '0', 10);
      }

      if (title && artist && (node.contentDescriptor?.kind === 'song' || node.contentDescriptor?.kind === 'music-video' || node.type === 'songs' || node.type === 'song' || node.type === 'library-songs' || node['@type'] === 'MusicRecording' || duration || node.audioTraits)) {
        const key = `${title.toLowerCase()}___${artist.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          let artUrl = node.artwork?.dictionary?.url || node.artwork?.url || '';
          if (artUrl) artUrl = artUrl.replace('{w}x{h}bb.{f}', '600x600bb.jpg').replace('{w}x{h}', '600x600');
          tracks.push({ title, artist, duration, thumbnail: artUrl, cover: artUrl });
        }
        return;
      }

      for (const k of Object.keys(node)) {
        walk(node[k]);
      }
    }

    walk(parsedData);

    if (!plTitle) {
      const ogMatch = body.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']*)["']/i);
      if (ogMatch) {
        plTitle = ogMatch[1].replace(/\s*on Apple Music\s*$/i, '').trim();
      } else {
        const titleMatch = body.match(/<title>([^<]*)<\/title>/i);
        if (titleMatch) {
          plTitle = titleMatch[1].replace(/\s*-\s*Playlist\s*-\s*Apple Music\s*$/i, '').replace(/^[^\w\s]+/, '').trim();
        }
      }
    }

    if (plCover && typeof plCover === 'string' && plCover.includes('{w}x{h}bb.{f}')) {
      plCover = plCover.replace('{w}x{h}bb.{f}', '600x600bb.jpg');
    }

    if (!tracks.length) {
      const isPriv = /private|sign\s*in|login/i.test(body) || !tracks.length;
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: isPriv ? 'private' : 'restricted', status: 403 }));
    }

    const total = totalCount || tracks.length;
    const hasMore = total > tracks.length;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, name: plTitle || 'Apple Music Playlist', cover: plCover, tracks, hasMore, total }));
  } catch (err) {
    try { logger.error('Apple import failed: ' + inputUrl, err); } catch (_) {}
    const isNet = err.message === 'timeout' || /fetch|network|dns|econnrefused|etimedout/i.test(err.message || '');
    res.writeHead(isNet ? 504 : 500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: isNet ? 'network' : 'unknown', status: isNet ? 504 : 500 }));
  }
}

const YANDEX_API = 'https://api.music.yandex.net';
const YANDEX_HEADERS = {
  'User-Agent': 'Yandex-Music-API',
  'X-Yandex-Music-Client': 'YandexMusicAndroid/24023231',
  'Accept': 'application/json'
};

function parseYandexLink(input) {
  const text = String(input || '').trim();
  let m = text.match(/users\/([^/?#]+)\/playlists\/(\d+)/i);
  if (m) return { type: 'playlist', path: `/users/${m[1]}/playlists/${m[2]}` };
  m = text.match(/playlists\/((?:lk\.)?[a-f0-9-]{8,})/i);
  if (m) return { type: 'playlist', path: `/playlist/${m[1]}` };
  m = text.match(/album\/(\d+)\/track\/(\d+)/i);
  if (m) return { type: 'track', ids: [`${m[2]}:${m[1]}`] };
  m = text.match(/track\/(\d+)/i);
  if (m) return { type: 'track', ids: [m[1]] };
  m = text.match(/album\/(\d+)/i);
  if (m) return { type: 'album', id: m[1] };
  return null;
}

async function yandexRequest(apiPath, options = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(YANDEX_API + apiPath, {
        method: options.method || 'GET',
        headers: Object.assign({}, YANDEX_HEADERS, options.headers || {}),
        body: options.body,
        signal: AbortSignal.timeout(15000)
      });
      if (response.status >= 500 && attempt === 0) {
        await new Promise(r => setTimeout(r, 400));
        continue;
      }
      return response;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('network');
}

async function fetchYandexTracksByIds(ids) {
  const found = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const body = new URLSearchParams({ 'track-ids': ids.slice(i, i + 100).join(',') });
    const response = await yandexRequest('/tracks', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    if (!response.ok) continue;
    const data = await response.json().catch(() => null);
    const list = data && Array.isArray(data.result) ? data.result : [];
    for (const t of list) {
      if (t && t.id != null) found.set(String(t.id), t);
    }
  }
  return found;
}

function yandexCoverUrl(uri, size = '400x400') {
  if (!uri || typeof uri !== 'string') return '';
  const value = uri.replace('%%', size);
  return /^https?:\/\//i.test(value) ? value : 'https://' + value;
}

function normalizeYandexTrack(t, fallbackAlbum = '') {
  if (!t || !t.title) return null;
  let title = String(t.title).trim();
  const version = typeof t.version === 'string' ? t.version.trim() : '';
  if (version && !title.toLowerCase().includes(version.toLowerCase())) title += ` (${version})`;
  const names = Array.isArray(t.artists) ? t.artists.map(a => a && a.name).filter(Boolean) : [];
  const artist = names.join(', ') || (typeof t.artist === 'string' ? t.artist : '');
  const album = Array.isArray(t.albums) && t.albums[0] ? t.albums[0] : null;
  const cover = yandexCoverUrl(t.ogImage || t.coverUri || (album && album.coverUri) || (typeof t.cover === 'string' ? t.cover : '')) || t.thumbnail || t.image || '';
  const duration = t.durationMs ? Math.round(t.durationMs / 1000) : (t.duration ? Math.round(t.duration) : 0);
  return { title, artist, album: (album && album.title) || fallbackAlbum, duration, cover, thumbnail: cover, image: cover };
}

async function handleYandexImport(req, res, inputUrl) {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status) => {
    if (status === 401 || status === 403) return send(403, { success: false, error: 'private', status: 403 });
    if (status === 404) return send(404, { success: false, error: 'not found', status: 404 });
    if (status === 429) return send(429, { success: false, error: 'too many requests', status: 429 });
    return send(status || 502, { success: false, error: 'Failed to fetch from Yandex Music', status: status || 502 });
  };

  const link = parseYandexLink(inputUrl);
  if (!link) return send(400, { success: false, error: 'unsupported link', status: 400 });

  try {
    let name = 'Yandex Music Playlist';
    let cover = '';
    let rawTracks = [];

    if (link.type === 'playlist') {
      const response = await yandexRequest(link.path);
      if (!response.ok) return fail(response.status);
      const data = await response.json();
      const r = data && data.result ? data.result : (data || {});
      name = r.title || r.name || name;
      cover = yandexCoverUrl(r.ogImage || r.coverUrl || (r.cover && r.cover.uri) || (typeof r.cover === 'string' ? r.cover : ''));
      const items = Array.isArray(r.tracks) ? r.tracks : [];
      const resolved = new Array(items.length).fill(null);
      const missing = [];
      items.forEach((item, idx) => {
        const t = item && item.track ? item.track : (item && item.title ? item : null);
        if (t && t.title) resolved[idx] = t;
        else if (item && item.id != null) missing.push({ idx, id: String(item.id), key: item.albumId != null ? `${item.id}:${item.albumId}` : String(item.id) });
      });
      if (missing.length) {
        const found = await fetchYandexTracksByIds(missing.map(m => m.key));
        for (const m of missing) resolved[m.idx] = found.get(m.id) || null;
      }
      rawTracks = resolved;
    } else if (link.type === 'album') {
      const response = await yandexRequest(`/albums/${link.id}/with-tracks`);
      if (!response.ok) return fail(response.status);
      const data = await response.json();
      const r = data && data.result ? data.result : {};
      name = r.title || 'Yandex Music Album';
      cover = yandexCoverUrl(r.ogImage || r.coverUri);
      rawTracks = (Array.isArray(r.volumes) ? r.volumes : []).flat();
      rawTracks = rawTracks.map(t => (t && !t.albums ? Object.assign({}, t, { albums: [{ title: r.title, coverUri: r.coverUri }] }) : t));
    } else {
      const found = await fetchYandexTracksByIds(link.ids);
      rawTracks = Array.from(found.values());
      if (!rawTracks.length) return fail(404);
      const first = normalizeYandexTrack(rawTracks[0]);
      name = first ? first.title : 'Yandex Music Track';
      cover = first ? first.cover : '';
    }

    const tracks = rawTracks.map(t => normalizeYandexTrack(t)).filter(Boolean);
    if (!tracks.length) return fail(404);
    return send(200, { success: true, name, cover, tracks, total: rawTracks.length, skipped: rawTracks.length - tracks.length });
  } catch (err) {
    try { logger.error('Yandex import failed: ' + inputUrl, err); } catch (_) {}
    const isNet = err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /fetch|network|dns|econnrefused|etimedout|timeout/i.test(err.message || ''));
    return send(isNet ? 504 : 500, { success: false, error: isNet ? 'network' : (err.message || 'unknown'), status: isNet ? 504 : 500 });
  }
}

function parseSmartArtistAndTitle(rawTitle, rawArtist) {
  let title = String(rawTitle || '').trim();
  let artist = String(rawArtist || '').replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO$/i, '').trim();

  title = title
    .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyrics?\s*video|lyrics?|visualizer|hd|hq|4k|remastered\s*\d*|mv|clip\s*officiel|официальный\s*клип|премьера\s*клипа|премьера\s*трека)\s*[\)\]]/gi, '')
    .trim();

  const sepMatch = title.match(/^(.+?)\s+(?:[-–—]|\/\/)\s+(.+)$/);
  if (sepMatch) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    const normLeft = left.toLowerCase();
    const normUploader = artist.toLowerCase();
    const isGenericChannel = !normUploader || /unknown|various|music|records|channel|archive|vibes|lyrics|topic|sound|audio|prod|beats|ost|ch\./i.test(normUploader);
    if (left.length >= 2 && left.length <= 60 && right.length >= 2) {
      if (isGenericChannel || normUploader === normLeft || normUploader.includes(normLeft) || !right.toLowerCase().includes(normUploader)) {
        artist = left;
        title = right;
      }
    }
  }

  return {
    title: title || 'untitled',
    artist: artist || 'unknown artist'
  };
}

async function fetchYoutubePlaylistDirect(listId, platform) {
  const result = { name: 'YouTube Playlist', cover: '', tracks: [] };
  try {
    const browseId = listId.startsWith('VL') ? listId : ('VL' + listId);
    const body = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20250101.00.00',
          hl: 'en',
          gl: 'US'
        }
      },
      browseId
    };

    const res = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      body: JSON.stringify(body)
    });

    if (!res.ok) return result;
    const json = await res.json();

    function getText(obj) {
      if (!obj) return '';
      if (typeof obj === 'string') return obj;
      if (obj.simpleText) return obj.simpleText;
      if (Array.isArray(obj.runs)) return obj.runs.map(r => r && r.text ? r.text : '').join('');
      return '';
    }

    if (json.header) {
      const phr = json.header.playlistHeaderRenderer;
      if (phr) {
        if (phr.title) result.name = getText(phr.title) || result.name;
        if (phr.playlistHeaderBannerRenderer?.heroImage?.thumbnails) {
          const thumbs = phr.playlistHeaderBannerRenderer.heroImage.thumbnails;
          if (thumbs.length > 0) result.cover = thumbs[thumbs.length - 1].url || '';
        }
      }
      const mdhr = json.header.musicDetailHeaderRenderer;
      if (mdhr) {
        if (mdhr.title) result.name = getText(mdhr.title) || result.name;
        if (mdhr.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails) {
          const thumbs = mdhr.thumbnail.croppedSquareThumbnailRenderer.thumbnail.thumbnails;
          if (thumbs.length > 0) result.cover = thumbs[thumbs.length - 1].url || '';
        }
      }
    }
    if (!result.cover && json.microformat?.microformatDataRenderer?.thumbnail?.thumbnails) {
      const thumbs = json.microformat.microformatDataRenderer.thumbnail.thumbnails;
      if (thumbs.length > 0) result.cover = thumbs[thumbs.length - 1].url || '';
    }
    if (json.microformat?.microformatDataRenderer?.title) {
      result.name = getText(json.microformat.microformatDataRenderer.title) || result.name;
    }

    function parseDurationStr(str) {
      if (!str) return 0;
      const parts = str.trim().split(':').map(Number);
      if (parts.some(isNaN)) return 0;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return parts[0] || 0;
    }

    const seenIds = new Set();

    function walk(node) {
      if (!node || typeof node !== 'object') return;

      if (node.playlistVideoRenderer) {
        const item = node.playlistVideoRenderer;
        const id = item.videoId;
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          const rawT = getText(item.title) || 'untitled';
          const rawA = getText(item.shortBylineText) || 'unknown artist';
          const smartMeta = parseSmartArtistAndTitle(rawT, rawA);
          let title = smartMeta.title;
          let artist = smartMeta.artist;

          let duration = 0;
          if (item.lengthSeconds) {
            duration = parseInt(item.lengthSeconds, 10) || 0;
          } else if (item.lengthText) {
            duration = parseDurationStr(getText(item.lengthText));
          }

          let thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
          if (item.thumbnail?.thumbnails?.length) {
            thumbnail = item.thumbnail.thumbnails[item.thumbnail.thumbnails.length - 1].url || thumbnail;
          }

          result.tracks.push({
            id: String(id),
            title,
            artist: artist || 'unknown artist',
            duration,
            thumbnail,
            url: `https://www.youtube.com/watch?v=${id}`,
            platform: platform === 'ytmusic' ? 'ytmusic' : 'youtube',
            isCached: false
          });
        }
      }

      if (node.musicResponsiveListItemRenderer) {
        const item = node.musicResponsiveListItemRenderer;
        const id = item.playlistItemData?.videoId || item.doubleTapCommand?.watchEndpoint?.videoId;
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          const flex = item.flexColumns || [];
          let rawT = '';
          let rawA = '';
          if (flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text) {
            rawT = getText(flex[0].musicResponsiveListItemFlexColumnRenderer.text);
          }
          if (flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text) {
            const runs = flex[1].musicResponsiveListItemFlexColumnRenderer.text.runs || [];
            if (runs.length > 0) rawA = runs[0].text || '';
          }
          const smartMeta = parseSmartArtistAndTitle(rawT, rawA);
          let title = smartMeta.title;
          let artist = smartMeta.artist;

          let duration = 0;
          const fixed = item.fixedColumns || [];
          if (fixed[0]?.musicResponsiveListItemFixedColumnRenderer?.text) {
            duration = parseDurationStr(getText(fixed[0].musicResponsiveListItemFixedColumnRenderer.text));
          }

          let thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
          if (item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.length) {
            const ths = item.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
            thumbnail = ths[ths.length - 1].url || thumbnail;
          }

          result.tracks.push({
            id: String(id),
            title,
            artist: artist || 'unknown artist',
            duration,
            thumbnail,
            url: `https://www.youtube.com/watch?v=${id}`,
            platform: platform === 'ytmusic' ? 'ytmusic' : 'youtube',
            isCached: false
          });
        }
      }

      for (const key of Object.keys(node)) {
        walk(node[key]);
      }
    }

    walk(json);
    if (!result.cover && result.tracks.length > 0 && result.tracks[0].thumbnail) {
      result.cover = result.tracks[0].thumbnail;
    }
  } catch (err) {
    try { logger.error('fetchYoutubePlaylistDirect failed: ' + err.message); } catch (_) {}
  }
  return result;
}

async function handlePlaylistImport(req, res, inputUrl) {
  if (typeof inputUrl === 'string' && (inputUrl.includes('on.soundcloud.com') || inputUrl.includes('soundcloud.app.goo.gl') || inputUrl.includes('link.deezer.com'))) {
    try {
      const resp = await fetch(inputUrl, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (resp && resp.url) inputUrl = resp.url;
    } catch (_) {}
  }

  let parsed;
  try {
    parsed = new URL(inputUrl);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Unsupported link' }));
  }

  const host = (parsed.hostname || '').toLowerCase();
  const isSoundCloud = host === 'soundcloud.com' || host === 'www.soundcloud.com' || host.endsWith('.soundcloud.com');
  const isYouTube = host === 'youtube.com' || host === 'music.youtube.com' || host === 'www.youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com');
  const isDeezer = host === 'deezer.com' || host === 'www.deezer.com';
  const isSpotify = host === 'spotify.com' || host === 'open.spotify.com' || host.endsWith('.spotify.com') || (typeof inputUrl === 'string' && inputUrl.startsWith('spotify:'));

  if (isSpotify) {
    return handleSpotifyImport(req, res, inputUrl);
  }

  if (isDeezer) {
    const playlistMatch = parsed.pathname.match(/^\/playlist\/(\d+)(?:\/|$)/i);
    if (!playlistMatch) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Deezer link' }));
    }

    try {
      const playlist = await fetchItunesJson(`https://api.deezer.com/playlist/${playlistMatch[1]}`);
      if (!playlist || playlist.error || !playlist.id) throw new Error('Deezer playlist was not found');
      const items = [];
      let next = playlist.tracks && playlist.tracks.next;
      if (playlist.tracks && Array.isArray(playlist.tracks.data)) items.push(...playlist.tracks.data);
      let pages = 0;
      while (next && pages < 100) {
        const page = await fetchItunesJson(next);
        if (page && Array.isArray(page.data)) items.push(...page.data);
        next = page && page.next;
        pages++;
      }

      const tracks = items.filter(track => track && track.id && track.title && track.artist && track.artist.name)
        .map(track => ({
          id: String(track.id),
          title: String(track.title),
          artist: String(track.artist.name),
          duration: Number(track.duration) || 0,
          thumbnail: track.album && (track.album.cover_xl || track.album.cover_big || track.album.cover) || '',
          url: track.link || '',
          platform: 'deezer',
          isExplicit: Boolean(track.explicit_lyrics)
        }));

      if (!tracks.length) throw new Error('No tracks found in this Deezer playlist');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        name: playlist.title || 'Deezer Playlist',
        cover: playlist.picture_xl || playlist.picture_big || playlist.picture || '',
        tracks
      }));
    } catch (error) {
      try { logger.error('Deezer playlist import failed: ' + error.message); } catch (_) {}
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: error.message || 'Deezer playlist import failed' }));
    }
  }

  if (!isSoundCloud && !isYouTube) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Unsupported link' }));
  }

  if (isSoundCloud && !inputUrl.includes('/s-')) {
    try {
      const cleanUrlObj = new URL(inputUrl);
      const toDelete = [];
      for (const key of cleanUrlObj.searchParams.keys()) {
        if (key === 'si' || key.toLowerCase().startsWith('utm_')) {
          toDelete.push(key);
        }
      }
      for (const k of toDelete) cleanUrlObj.searchParams.delete(k);
      inputUrl = cleanUrlObj.toString();
      parsed = new URL(inputUrl);
    } catch (_) {}
  }

  const platform = isSoundCloud ? 'soundcloud' : (host === 'music.youtube.com' ? 'ytmusic' : 'youtube');
  const listId = parsed.searchParams.get('list') || '';

  if (isSoundCloud && /\/likes\/?(?:[?#]|$)/i.test(inputUrl)) {
    try {
      let cid = await refreshSoundCloudClientId(false);
      let user = null;

      try {
        const pageRes = await fetch(inputUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' } });
        if (pageRes.ok) {
          const pageHtml = await pageRes.text();
          const hyd = pageHtml.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
          if (hyd) {
            const list = JSON.parse(hyd[1]);
            user = list.find(x => x.hydratable === 'user')?.data;
          }
        }
      } catch (_) {}

      if (!user) {
        const cleanUserUrl = inputUrl.replace(/\/likes\/?(?:[?#].*)?$/i, '');
        let resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(cleanUserUrl)}&client_id=${cid}`;
        let resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resolveRes.status === 401 || resolveRes.status === 403) {
          cid = await refreshSoundCloudClientId(true);
          resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(cleanUserUrl)}&client_id=${cid}`;
          resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        }
        if (resolveRes.ok) {
          user = await resolveRes.json();
        }
      }

      const userId = user && (user.id || user.urn?.split(':').pop());
      if (userId) {
        const userName = user.username || user.name || 'User';
        const cover = user.avatar_url || (user.visuals && user.visuals.visuals?.[0]?.visual_url) || '';
        let nextUrl = `https://api-v2.soundcloud.com/users/${userId}/likes?limit=200&client_id=${cid}`;
        let pageCount = 0;
        const allItems = [];

        while (nextUrl && pageCount < 25) {
          pageCount++;
          const fetchUrl = nextUrl.includes('client_id=') ? nextUrl : `${nextUrl}&client_id=${cid}`;
          let lRes = await fetch(fetchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          if (lRes.status === 401 || lRes.status === 403) {
            cid = await refreshSoundCloudClientId(true);
            const retryUrl = fetchUrl.replace(/client_id=[^&]+/, `client_id=${cid}`);
            lRes = await fetch(retryUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
          }
          if (!lRes.ok) break;
          const lData = await lRes.json();
          if (Array.isArray(lData.collection)) {
            allItems.push(...lData.collection);
          }
          nextUrl = lData.next_href || null;
        }

        const tracks = [];
        for (const item of allItems) {
          const t = item?.track || (item?.title ? item : null);
          if (!t || !t.id || !t.title) continue;
          const smartMeta = parseSmartArtistAndTitle(t.title || 'untitled', (t.user && (t.user.username || t.user.name)) || 'unknown artist');
          tracks.push({
            id: String(t.id),
            title: smartMeta.title,
            artist: smartMeta.artist,
            duration: Math.round((t.duration || t.full_duration || 0) / 1000),
            thumbnail: t.artwork_url || (t.user && t.user.avatar_url) || '',
            url: t.permalink_url || '',
            platform: 'soundcloud',
            isCached: false
          });
        }


        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          name: userName + ' - Likes',
          cover,
          tracks
        }));
      }
    } catch (scLikesErr) {
      try { logger.error('SoundCloud likes import failed: ' + scLikesErr.message); } catch (_) {}
    }
  }

  if (isSoundCloud && inputUrl.includes('/sets/')) {
    try {
      const secretMatch = inputUrl.match(/\/(s-[a-zA-Z0-9_-]+)/);
      const secretToken = secretMatch ? secretMatch[1] : '';
      let cid = await refreshSoundCloudClientId(false);
      let pl = null;

      try {
        const page = await fetch(inputUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' } }).then(r => r.text());
        const hyd = page.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
        if (hyd) {
          const list = JSON.parse(hyd[1]);
          pl = list.find(x => x.hydratable === 'playlist')?.data;
          if (!pl) {
            for (const item of list) {
              if (item.data && (item.data.kind === 'playlist' || Array.isArray(item.data.tracks))) {
                pl = item.data;
                break;
              }
            }
          }
        }
      } catch (_) {}

      if (!pl) {
        let resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(inputUrl)}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
        let resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (resolveRes.status === 401 || resolveRes.status === 403) {
          cid = await refreshSoundCloudClientId(true);
          resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(inputUrl)}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
          resolveRes = await fetch(resolveUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        }
        if (resolveRes.ok) {
          pl = await resolveRes.json();
        }
      }

      if (pl && Array.isArray(pl.tracks)) {
        const tracksById = new Map();
        for (const t of pl.tracks) {
          if (t && t.title) tracksById.set(t.id, t);
        }
        const missing = pl.tracks.filter(t => t && !t.title).map(t => t.id);
        for (let i = 0; i < missing.length; i += 50) {
          const chunk = missing.slice(i, i + 50);
          try {
            let u = `https://api-v2.soundcloud.com/tracks?ids=${chunk.join(',')}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
            let tRes = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            if (tRes.status === 401 || tRes.status === 403) {
              cid = await refreshSoundCloudClientId(true);
              u = `https://api-v2.soundcloud.com/tracks?ids=${chunk.join(',')}&client_id=${cid}${secretToken ? '&secret_token=' + secretToken : ''}`;
              tRes = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            }
            if (tRes.ok) {
              const items = await tRes.json();
              if (Array.isArray(items)) {
                for (const it of items) {
                  if (it && it.id) tracksById.set(it.id, it);
                }
              }
            }
          } catch (_) {}
        }
        const full = pl.tracks.map(t => (t && t.id ? (tracksById.get(t.id) || t) : t)).filter(t => t && t.title);
        const tracks = full.map(t => {
          const smartMeta = parseSmartArtistAndTitle(t.title || 'untitled', (t.user && (t.user.username || t.user.name)) || 'unknown artist');
          return {
            id: String(t.id),
            title: smartMeta.title,
            artist: smartMeta.artist,
            duration: Math.round((t.duration || t.full_duration || 0) / 1000),
            thumbnail: t.artwork_url || (t.user && t.user.avatar_url) || '',
            url: t.permalink_url || '',
            platform: 'soundcloud',
            isCached: false
          };
        });

        const plCover = pl.artwork_url || '';
        if (tracks.length > 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: pl.title || 'SoundCloud Playlist',
            cover: plCover,
            tracks
          }));
        }
      }
    } catch (_) {}
  }
  const targetUrl = (isYouTube && listId) ? ('https://www.youtube.com/playlist?list=' + encodeURIComponent(listId)) : inputUrl;
  const args = [
    '--dump-single-json',
    '--ignore-errors',
    '--no-warnings',
    '--no-check-certificates',
    '--playlist-end',
    '5000'
  ];
  if (isYouTube) {
    args.unshift('--flat-playlist');
    args.push('--extractor-args', YT_EXTRACTOR_ARGS);
  }
  args.push(targetUrl);

  try {
    let raw = await executeYtDlp(args, 60000);
    let data = JSON.parse(raw);
    let entries = Array.isArray(data.entries) ? data.entries : [data];

    if (entries.length > 0 && !entries[0].title && args.includes('--flat-playlist')) {
      const deepArgs = args.filter(a => a !== '--flat-playlist');
      const deepRaw = await executeYtDlp(deepArgs, 60000);
      data = JSON.parse(deepRaw);
      entries = Array.isArray(data.entries) ? data.entries : [data];
    }

    const tracks = [];

    for (const item of entries) {
      if (!item || !item.id) continue;
      if (item.title === '[Private video]' || item.title === '[Deleted video]') continue;

      const trackUrl = isYouTube
        ? `https://www.youtube.com/watch?v=${item.id}`
        : (item.webpage_url || item.url);
      if (!trackUrl) continue;

      let rawTitleVal = (item.title || item.track || item.fulltitle || item.name || '').trim();
      let rawArtistVal = (item.artist || (Array.isArray(item.artists) ? item.artists.join(', ') : '') || item.creator || item.channel || item.uploader || item.album_artist || '').trim();
      const smartMeta = parseSmartArtistAndTitle(rawTitleVal, rawArtistVal);
      let titleVal = smartMeta.title;
      let artistVal = smartMeta.artist;

      let thumbnail = '';
      if (isYouTube) {
        thumbnail = `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
      } else {
        if (Array.isArray(item.thumbnails) && item.thumbnails.length > 0) {
          const t = item.thumbnails.find(x => x.id === 't500x500' || x.id === 'large' || x.id === 'crop' || x.id === 'original') || item.thumbnails[item.thumbnails.length - 1];
          thumbnail = (t && t.url) ? t.url : '';
        }
        if (!thumbnail) thumbnail = item.thumbnail || item.artwork_url || item.avatar_url || '';
      }

      tracks.push({
        id: String(item.id),
        title: titleVal,
        artist: artistVal,
        duration: Math.round(item.duration || 0),
        thumbnail,
        url: trackUrl,
        platform,
        isCached: false
      });
    }

    if (!tracks.length) {
      if (isYouTube && listId) {
        const fallbackPl = await fetchYoutubePlaylistDirect(listId, platform);
        if (fallbackPl && fallbackPl.tracks && fallbackPl.tracks.length > 0) {
          const fbCover = fallbackPl.cover || '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: fallbackPl.name || data.title || 'YouTube Playlist',
            cover: fbCover,
            tracks: fallbackPl.tracks
          }));
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'No tracks found' }));
    }

    let cover = data.coverUrl || data.ogImage || '';
    if (!cover && Array.isArray(data.thumbnails) && data.thumbnails.length > 0) {
      const last = data.thumbnails[data.thumbnails.length - 1];
      cover = (last && last.url) ? last.url : (typeof last === 'string' ? last : '');
    }
    if (!cover && data.thumbnail) {
      cover = typeof data.thumbnail === 'string' ? data.thumbnail : (data.thumbnail.url || '');
    }
    if (!cover && tracks.length === 1 && tracks[0] && tracks[0].thumbnail) {
      cover = tracks[0].thumbnail;
    }
    if (!cover) cover = '';

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, name: data.title || 'Imported playlist', cover, tracks }));
  } catch (err) {
    if (isYouTube && listId) {
      try {
        const fallbackPl = await fetchYoutubePlaylistDirect(listId, platform);
        if (fallbackPl && fallbackPl.tracks && fallbackPl.tracks.length > 0) {
          const fbCover = fallbackPl.cover || '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            name: fallbackPl.name || 'YouTube Playlist',
            cover: fbCover,
            tracks: fallbackPl.tracks
          }));
        }
      } catch (_) {}
    }
    try { logger.error('Playlist import failed: ' + inputUrl, err); } catch (_) {}
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: err.message }));
  }
}

async function handleTikTokImport(req, res, inputUrl) {
  const send = (status, body) => {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status, msg) => {
    return send(status || 500, { success: false, error: msg || 'Failed to import TikTok track' });
  };

  const rawUrl = String(inputUrl || '').trim();
  if (!rawUrl) return fail(400, 'Missing TikTok URL');

  try {
    const data = await httpGetJson(`https://www.tikwm.com/api/?url=${encodeURIComponent(rawUrl)}`, 6000).catch(() => null);
    if (data && data.code === 0 && data.data) {
      const d = data.data;
      const m = d.music_info || {};
      const isOrig = Boolean(m.original || !m.title || /original sound|оригинальный звук|звук\s*-/i.test(m.title || ''));
      const rawTitle = (!isOrig && m.title) ? m.title : (d.title || m.title || 'TikTok Sound');
      const cleanTitle = rawTitle.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim() || (m.title || 'TikTok Audio');
      const cleanArtist = (!isOrig && m.author) ? m.author : (d.author?.nickname || d.author?.unique_id || m.author || 'TikTok');
      const cover = m.cover || d.origin_cover || d.cover || '';
      const audioUrl = m.play || d.play || d.wmplay || '';
      const dur = Number(m.duration || d.duration) || 0;

      if (audioUrl) {
        try {
          const tid = 'tt_' + String(d.id || m.id || crypto.createHash('md5').update(inputUrl).digest('hex').slice(0, 12)).replace(/[^a-zA-Z0-9_-]/g, '');
          const fp = path.join(CACHE_DIR, tid + '.mp3');
          const fpLib = path.join(LIBRARY_DIR, tid + '.mp3');
          const resp = await fetch(audioUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(10000)
          });
          if (resp.ok) {
            const buf = Buffer.from(await resp.arrayBuffer());
            if (buf && buf.length > 1000) {
              await fs.promises.writeFile(fp, buf);
              try { await fs.promises.writeFile(fpLib, buf); } catch (_) {}
              saveTrackMetadata(tid, {
                id: tid,
                title: cleanTitle,
                artist: cleanArtist,
                duration: dur,
                thumbnail: cover,
                platform: 'tiktok'
              });
              return send(200, {
                success: true,
                name: cleanTitle,
                cover,
                tracks: [{
                  id: tid,
                  title: cleanTitle,
                  artist: cleanArtist,
                  duration: dur,
                  thumbnail: cover,
                  cover,
                  isCached: true,
                  isTikTok: true,
                  staticAudio: true,
                  url: 'http://127.0.0.1:' + ACTIVE_PORT + '/api/local-track?id=' + encodeURIComponent(tid),
                  platform: 'tiktok'
                }]
              });
            }
          }
        } catch (_) {}
      }
    }

    const rawJson = await executeYtDlp(['--no-playlist', '--dump-single-json', '--no-warnings', rawUrl], 12000);
    const info = JSON.parse(rawJson);
    const rawInfoTitle = info.track || info.title || 'TikTok Sound';
    const cleanTitle = rawInfoTitle.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim() || 'TikTok Audio';
    const cleanArtist = String(info.artist || info.uploader || info.creator || 'TikTok').trim();
    const cover = info.thumbnail || '';
    const dur = Math.round(Number(info.duration) || 0);
    const tid = 'tt_' + String(info.id || crypto.createHash('md5').update(inputUrl).digest('hex').slice(0, 12)).replace(/[^a-zA-Z0-9_-]/g, '');

    await downloadTrackToDisk(rawUrl, tid, 'tiktok', {
      title: cleanTitle,
      artist: cleanArtist,
      duration: dur,
      thumbnail: cover
    }).catch(() => {});

    const cachedFp = await findCachedFile(tid);
    if (cachedFp) {
      try {
        const ext = path.extname(cachedFp);
        await fs.promises.copyFile(cachedFp, path.join(LIBRARY_DIR, `${tid}${ext}`));
      } catch (_) {}
    }

    saveTrackMetadata(tid, {
      id: tid,
      title: cleanTitle,
      artist: cleanArtist,
      duration: dur,
      thumbnail: cover,
      platform: 'tiktok'
    });

    return send(200, {
      success: true,
      name: cleanTitle,
      cover,
      tracks: [{
        id: tid,
        title: cleanTitle,
        artist: cleanArtist,
        duration: dur,
        thumbnail: cover,
        cover,
        isCached: true,
        isTikTok: true,
        staticAudio: true,
        url: 'http://127.0.0.1:' + ACTIVE_PORT + '/api/local-track?id=' + encodeURIComponent(tid),
        platform: 'tiktok'
      }]
    });
  } catch (err) {
    try { logger.error('TikTok import failed: ' + inputUrl, err); } catch (_) {}
    return fail(500, err.message || 'TikTok import failed');
  }
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function parseVkImportText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => {
      if (!l) return false;
      if (/^(?:мне нравится|слушать всё|слушать все|перемешать|плейлист)$/i.test(l)) return false;
      if (/^[eе]$/i.test(l)) return false;
      if (/^\d+$/.test(l)) return false;
      return true;
    });

  if (!lines.length) return [];

                                                                            
  const singleLineTracks = [];
  for (const line of lines) {
    if (/^\d{1,2}:\d{2}$/.test(line)) continue;
    const match = line.match(/^(\d+[\.\)]\s*)?([^-–—\t]+?)\s*(?:[-–—]|\t)\s*(.+?)(?:\s*[\(\[]?(\d{1,2}:\d{2})[\)\]]?)?$/);
    if (match) {
      const artist = match[2].trim();
      const title = match[3].trim();
      const duration = match[4] ? parseDurationSeconds(match[4]) : 0;
      if (artist && title && artist.length < 100 && title.length < 150) {
        singleLineTracks.push({ title, artist, duration });
      }
    }
  }

                                                                                                                    
  const multiLineTracks = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\d{1,2}:\d{2}$/.test(lines[i])) {
      if (i >= 2) {
        const title = lines[i - 2];
        const artist = lines[i - 1];
        const duration = parseDurationSeconds(lines[i]);
        if (title && artist && !/^\d{1,2}:\d{2}$/.test(title) && !/^\d{1,2}:\d{2}$/.test(artist)) {
          multiLineTracks.push({ title, artist, duration });
        }
      }
    }
  }

  if (multiLineTracks.length > singleLineTracks.length) {
    return multiLineTracks;
  }
  if (singleLineTracks.length > 0) {
    return singleLineTracks;
  }
  return multiLineTracks;
}

async function enrichVkTracks(rawItems) {
  const tracksToResolve = rawItems.slice(0, 100);
  const enriched = [];
  const BATCH_SIZE = 6;

  for (let i = 0; i < tracksToResolve.length; i += BATCH_SIZE) {
    const batch = tracksToResolve.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(async (item, batchIdx) => {
      const idx = i + batchIdx;
      const query = `${item.artist} - ${item.title}`.trim();
      try {
        const ytHits = await ytmusicSearch(query, 1).catch(() => []);
        if (ytHits && ytHits[0]) {
          const hit = ytHits[0];
          let thumb = hit.thumbnail || hit.cover || '';
          if (thumb.includes('=w')) thumb = thumb.replace(/=w\d+-h\d+[^"]*/, '=w600-h600-l90-rj');
          return {
            id: hit.id,
            title: hit.title || item.title,
            artist: hit.artist || item.artist,
            album: hit.album || '',
            duration: hit.duration || item.duration || 180,
            thumbnail: thumb,
            cover: thumb,
            url: hit.url || `https://www.youtube.com/watch?v=${hit.id}`,
            platform: 'ytmusic'
          };
        }
      } catch (_) {}

      return {
        id: 'vk_' + idx,
        title: item.title,
        artist: item.artist,
        duration: item.duration || 180,
        thumbnail: item.thumbnail || '',
        cover: item.thumbnail || '',
        searchQuery: `${item.artist} ${item.title}`.trim(),
        platform: 'ytmusic'
      };
    }));
    enriched.push(...batchResults);
  }
  return enriched;
}

async function handleVkImport(req, res, payload = {}) {
  const send = (status, body) => {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };
  const fail = (status, msg) => {
    return send(status || 500, { success: false, error: msg || 'VK import failed' });
  };

  const parsedQuery = (req && req.url) ? url.parse(req.url, true).query : {};
  const text = String(payload?.text || parsedQuery?.text || '').trim();
  const targetUrl = String(payload?.url || parsedQuery?.url || '').trim();
  let name = payload?.name || parsedQuery?.name || 'VK Music';
  let cover = '';

  if (text) {
    const rawTracks = parseVkImportText(text);
    if (!rawTracks.length) {
      return fail(400, 'Could not parse any tracks from pasted text');
    }
    const enriched = await enrichVkTracks(rawTracks);
    return send(200, {
      success: true,
      name,
      cover: cover || enriched[0]?.cover || enriched[0]?.thumbnail || '',
      tracks: enriched
    });
  }

  if (targetUrl) {
    try {
      const tracks = [];
      const seen = new Set();
      const stripTags = (s) => decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

      try {
        const fetched = await fetchHtmlWithRedirects(targetUrl, 5, 10000);
        const html = fetched && fetched.body ? fetched.body : '';

        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) {
          name = titleMatch[1].replace(/\s*\|\s*(?:VK|ВКонтакте).*$/i, '').trim() || name;
        }

        const coverMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) || html.match(/class="[^"]*audio_pl_snippet__cover[^"]*"[^>]*style="[^"]*background-image:\s*url\('?([^'\)]+)'?\)/i);
        if (coverMatch) cover = coverMatch[1];

                                                                                        
        const dataAudioRegex = /data-audio\s*=\s*(["'])([\s\S]*?)\1/gi;
        let daMatch;
        while ((daMatch = dataAudioRegex.exec(html)) !== null) {
          try {
            const jsonStr = decodeHtmlEntities(daMatch[2]);
            const arr = JSON.parse(jsonStr);
            if (Array.isArray(arr) && arr.length >= 5) {
              const rawTitle = arr[3];
              const rawArtist = arr[4];
              if (rawTitle && rawArtist) {
                const title = stripTags(rawTitle);
                const artist = stripTags(rawArtist);
                const duration = Number(arr[5]) || 0;
                if (title && artist) {
                  const key = `${artist.toLowerCase()} - ${title.toLowerCase()}`;
                  if (!seen.has(key)) {
                    seen.add(key);
                    tracks.push({ title, artist, duration });
                  }
                }
              }
            }
          } catch (_) {}
        }

                                                                                                       
        const rowRegex = /class="[^"]*(?:audio_row__performer_title|audio_row)[^"]*"[\s\S]*?(?=class="[^"]*(?:audio_row__performer_title|audio_row)[^"]*"|$)/gi;
        let rMatch;
        while ((rMatch = rowRegex.exec(html)) !== null) {
          const rowHtml = rMatch[0];
          const perfMatch = rowHtml.match(/class="[^"]*audio_row__performers?[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/i);
          const titleMatch2 = rowHtml.match(/class="[^"]*(?:audio_row__title_inner|audio_row__title|ai_title)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/i);
          const durMatch = rowHtml.match(/class="[^"]*(?:audio_row__duration|ai_dur)[^"]*"[^>]*>([^<]+)<\/(?:div|span|a)>/i);

          if (perfMatch && titleMatch2) {
            const artist = stripTags(perfMatch[1]);
            const title = stripTags(titleMatch2[1]);
            let duration = 0;
            if (durMatch) {
              duration = parseDurationSeconds(durMatch[1].trim());
            }
            if (title && artist) {
              const key = `${artist.toLowerCase()} - ${title.toLowerCase()}`;
              if (!seen.has(key)) {
                seen.add(key);
                tracks.push({ title, artist, duration });
              }
            }
          }
        }
      } catch (_) {}

                                                             
      if (tracks.length === 0) {
        try {
          const raw = await executeYtDlp(['--flat-playlist', '--dump-single-json', targetUrl], 30000);
          const data = JSON.parse(raw);
          if (data.title && name === 'VK Music') name = data.title;
          if (data.thumbnail && !cover) cover = data.thumbnail;
          const entries = Array.isArray(data.entries) ? data.entries : [data];
          for (const item of entries) {
            if (!item) continue;
            const rawTitle = (item.title || item.track || '').trim();
            const rawArtist = (item.artist || item.uploader || item.creator || '').trim();
            const smart = parseSmartArtistAndTitle(rawTitle, rawArtist);
            if (smart.title && smart.title !== 'untitled') {
              tracks.push({
                title: smart.title,
                artist: smart.artist || 'Unknown Artist',
                duration: Math.round(item.duration || 0),
                thumbnail: item.thumbnail || ''
              });
            }
          }
        } catch (_) {}
      }

      if (tracks.length === 0) {
        return fail(404, 'No tracks found in VK link');
      }

      const enriched = await enrichVkTracks(tracks);
      return send(200, {
        success: true,
        name,
        cover: cover || enriched[0]?.cover || enriched[0]?.thumbnail || '',
        tracks: enriched
      });
    } catch (err) {
      try { logger.error('VK import failed: ' + targetUrl, err); } catch (_) {}
      return fail(500, err.message || 'VK import failed');
    }
  }

  return fail(400, 'Neither url nor text was provided');
}

const SPOTIFY_SCOPES = 'user-library-read playlist-read-private playlist-read-collaborative';
let spotifyAuth = { verifier: '', state: '', clientId: '', token: '', refreshToken: '', expiresAt: 0 };
let spotifyAuthError = '';
let spotifyAuthLoaded = false;

let spotifyRefreshPromise = null;
const spotifyAuthPath = path.join(DATA_DIR, 'spotify-auth.enc');
const spotifySafeStorage = process.versions.electron ? require('electron').safeStorage : null;

function canStoreSpotifyAuth() {
  return spotifySafeStorage?.isEncryptionAvailable() &&
    (process.platform !== 'linux' || spotifySafeStorage.getSelectedStorageBackend() !== 'basic_text');
}

function loadSpotifyAuth() {
  if (spotifyAuthLoaded) return;
  if (!canStoreSpotifyAuth()) return;
  spotifyAuthLoaded = true;
  try {
    const saved = JSON.parse(spotifySafeStorage.decryptString(fs.readFileSync(spotifyAuthPath)));
    if (/^[a-f0-9]{32}$/i.test(saved.clientId) && typeof saved.refreshToken === 'string' && saved.refreshToken) {
      spotifyAuth = { ...spotifyAuth, clientId: saved.clientId, refreshToken: saved.refreshToken };
    }
  } catch (e) {
    if (e.code !== 'ENOENT') spotifyAuthError = 'Stored Spotify login could not be read. Please connect again.';
  }
}

function saveSpotifyAuth() {
  if (!canStoreSpotifyAuth()) return false;
  const tmp = `${spotifyAuthPath}.tmp`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tmp, spotifySafeStorage.encryptString(JSON.stringify({ clientId: spotifyAuth.clientId, refreshToken: spotifyAuth.refreshToken })), { mode: 0o600 });
    fs.renameSync(tmp, spotifyAuthPath);
    return true;
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    return false;
  }
}

function clearStoredSpotifyAuth() {
  fs.rmSync(spotifyAuthPath, { force: true });
}

const SPOTIFY_CALLBACK_PORT = 43819;
let spotifyCallbackServer = null;
let spotifyCallbackServerPromise = null;

function getSpotifyRedirectUri() {
  return `http://127.0.0.1:${SPOTIFY_CALLBACK_PORT}/callback`;
}

function ensureSpotifyCallbackServer() {
  if (spotifyCallbackServer && spotifyCallbackServer.listening) {
    return Promise.resolve(spotifyCallbackServer);
  }
  if (spotifyCallbackServerPromise) return spotifyCallbackServerPromise;
  spotifyCallbackServerPromise = new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const parsed = url.parse(req.url || '/', true);
        if (parsed.pathname === '/callback' || parsed.pathname === '/api/spotify-callback') {
          return handleSpotifyCallbackRequest(req, res, parsed.query || {});
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      } catch (e) {
        if (!res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal error');
        }
      }
    });
    const onErr = (err) => {
      spotifyCallbackServerPromise = null;
      if (spotifyCallbackServer === srv) spotifyCallbackServer = null;
      reject(err);
    };
    srv.once('error', onErr);
    srv.listen(SPOTIFY_CALLBACK_PORT, '127.0.0.1', () => {
      srv.removeListener('error', onErr);
      spotifyCallbackServer = srv;
      resolve(srv);
    });
  });
  return spotifyCallbackServerPromise;
}

async function handleSpotifyCallbackRequest(req, res, query) {
  const code = query.code;
  const state = query.state;
  const errParam = query.error;
  if (!spotifyAuth.state || !state || state !== spotifyAuth.state) {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!DOCTYPE html><html><body><p>Invalid Spotify login session.</p></body></html>');
  }
  if (errParam || !code) {
    spotifyAuthError = errParam === 'access_denied' ? 'Spotify authorization was denied.' : 'Spotify login failed. Check the Client ID, allowed account and redirect URI.';
    spotifyAuth.state = '';
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!DOCTYPE html><html><body><p>Spotify login failed. Return to NESS for details.</p></body></html>');
  }
  const redirectUri = getSpotifyRedirectUri();
  try {
    const session = spotifyAuth;
    const tokenResult = await requestSpotifyToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: spotifyAuth.clientId, code_verifier: spotifyAuth.verifier });
    if (spotifyAuth !== session) {
      res.writeHead(409, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!DOCTYPE html><html><body><p>Spotify login session changed. Return to NESS and try again.</p></body></html>');
    }
    spotifyAuth.state = '';
    if (tokenResult.status >= 200 && tokenResult.status < 300 && typeof tokenResult.data?.access_token === 'string' && tokenResult.data.access_token) {
      spotifyAuth.token = tokenResult.data.access_token;
      spotifyAuth.refreshToken = typeof tokenResult.data.refresh_token === 'string' ? tokenResult.data.refresh_token : '';
      spotifyAuth.expiresAt = Date.now() + (Number.isFinite(tokenResult.data.expires_in) && tokenResult.data.expires_in > 0 ? tokenResult.data.expires_in : 3600) * 1000;
      if (!spotifyAuth.refreshToken) spotifyAuthError = 'Spotify did not provide a refresh token; reconnect when this session expires.';
      else if (!saveSpotifyAuth()) spotifyAuthError = 'Spotify login could not be saved securely; reconnect after restarting NESS.';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!DOCTYPE html><html><body><p>NESS is connected to Spotify. You can close this tab.</p></body></html>');
    } else {
      const reason = tokenResult.data?.error_description || tokenResult.data?.error || `HTTP ${tokenResult.status}`;
      spotifyAuthError = `Spotify token exchange failed: ${reason}`;
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!DOCTYPE html><html><body><p>Spotify login failed. Return to NESS for details.</p></body></html>');
    }
  } catch (err) {
    spotifyAuth.state = '';
    spotifyAuthError = `Could not reach Spotify: ${err.message}`;
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!DOCTYPE html><html><body><p>Spotify login failed. Return to NESS for details.</p></body></html>');
  }
}

function requestSpotifyToken(params) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams(params).toString();

    const req = https.request('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 15000
    }, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => {
        try {
          const data = JSON.parse(body);
          resolve({ status: resp.statusCode, data });
        } catch (e) {
          resolve({ status: resp.statusCode, error: e });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Token exchange timed out')); });
    req.write(postData);
    req.end();
  });
}

async function getSpotifyAccessToken(forceRefresh = false) {
  loadSpotifyAuth();
  if (!forceRefresh && spotifyAuth.token && (!spotifyAuth.expiresAt || Date.now() < spotifyAuth.expiresAt - 60000)) return spotifyAuth.token;
  if (!spotifyAuth.refreshToken) throw new Error('Spotify session expired. Connect your account again.');
  if (!spotifyRefreshPromise) {
    spotifyRefreshPromise = (async () => {
      const session = spotifyAuth;
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await requestSpotifyToken({ grant_type: 'refresh_token', refresh_token: session.refreshToken, client_id: session.clientId });
        } catch (err) {
          result = undefined;
          if (attempt === 2) throw err;
        }
        if (result && result.status !== 429 && result.status < 500) break;
        if (attempt < 2) await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
      }
      if (spotifyAuth !== session) throw new Error('Spotify session changed. Try again.');
      if (result.data?.error === 'invalid_grant') {
        spotifyAuth.token = '';
        spotifyAuth.refreshToken = '';
        spotifyAuth.expiresAt = 0;
        clearStoredSpotifyAuth();
        throw new Error('Spotify login expired. Connect your account again.');
      }
      if (result.status !== 200 || typeof result.data?.access_token !== 'string' || !result.data.access_token || !Number.isFinite(result.data.expires_in) || result.data.expires_in <= 0) {
        throw new Error(`Spotify token refresh failed (HTTP ${result.status}). Try again later.`);
      }
      spotifyAuth.token = result.data.access_token;
      spotifyAuth.expiresAt = Date.now() + result.data.expires_in * 1000;
      spotifyAuthError = '';
      if (typeof result.data.refresh_token === 'string' && result.data.refresh_token) {
        spotifyAuth.refreshToken = result.data.refresh_token;
        if (!saveSpotifyAuth()) spotifyAuthError = 'Spotify login could not be saved securely; reconnect after restarting Riff.';
      }
      return spotifyAuth.token;
    })().finally(() => { spotifyRefreshPromise = null; });
  }
  return spotifyRefreshPromise;
}

function spotifyApiGet(requestUrl, token) {
  return new Promise((resolve, reject) => {
    const u = new URL(requestUrl);
    if (u.protocol !== 'https:' || u.hostname !== 'api.spotify.com') return reject(new Error('Invalid Spotify API URL'));
    const req = https.get(u, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 15000
    }, (resp) => {
      let body = '';
      resp.on('data', c => body += c);
      resp.on('end', () => {
        resolve({ status: resp.statusCode, headers: resp.headers, body });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Spotify API timed out')); });
  });
}

async function spotifyGetWithRetry(requestUrl) {
  let token = await getSpotifyAccessToken();
  let resp = await spotifyApiGet(requestUrl, token);
  if (resp.status === 401 && spotifyAuth.refreshToken) {
    token = await getSpotifyAccessToken(true);
    resp = await spotifyApiGet(requestUrl, token);
  }
  for (let attempt = 0; resp.status === 429 && attempt < 3; attempt++) {
    const retryAfter = spotifyRetryAfterSeconds(resp);
    if (retryAfter > 30) return resp;
    await new Promise(r => setTimeout(r, retryAfter * 1000));
    resp = await spotifyApiGet(requestUrl, token);
  }
  return resp;
}

function spotifyRetryAfterSeconds(resp) {
  const raw = resp.headers?.['retry-after'];
  const seconds = Number(raw);
  if (raw !== undefined && Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 1;
}

function spotifyApiFailure(resp, endpoint) {
  let detail = '';
  try {
    const error = JSON.parse(resp.body).error;
    detail = typeof error === 'string' ? error : (error?.message || '');
  } catch (e) {}
  const failure = new Error(resp.status === 429
    ? 'Spotify rate limited the request. Try again later.'
    : `Spotify ${endpoint} returned HTTP ${resp.status}${detail ? `: ${detail}` : ''}`);
  failure.status = resp.status;
  return failure;
}

async function handleSpotifyLibrary(req, res, query) {
  loadSpotifyAuth();
  if (!spotifyAuth.token && !spotifyAuth.refreshToken) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
  }

  const wantLikes = query.likes === '1' || query.likes === 'true';
  const wantPlaylists = query.playlists === '1' || query.playlists === 'true';

  let likes = [];
  let playlists = [];
  const skippedPlaylists = [];

  try {
    if (wantLikes) {
      let nextUrl = 'https://api.spotify.com/v1/me/tracks?limit=50';
      while (nextUrl && likes.length < 5000) {
        const resp = await spotifyGetWithRetry(nextUrl);
        if (resp.status < 200 || resp.status >= 300) throw spotifyApiFailure(resp, 'saved tracks');
        const data = JSON.parse(resp.body);
        if (!Array.isArray(data.items)) throw new Error('Invalid Spotify saved tracks response');
        const items = data.items;
        for (const it of items) {
          const t = it?.item || it?.track;
          if (!t || t.is_local || t.type === 'episode') continue;
          const artist = (Array.isArray(t.artists) && t.artists[0]?.name) || '';
          const title = t.name || '';
          const duration = t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined;
          if (title) likes.push({ title, artist, duration });
          if (likes.length >= 5000) break;
        }
        nextUrl = data.next || null;
      }
    }

    if (wantPlaylists) {
      let userPlaylists = [];
      let plNext = 'https://api.spotify.com/v1/me/playlists?limit=50';
      while (plNext) {
        const resp = await spotifyGetWithRetry(plNext);
        if (resp.status < 200 || resp.status >= 300) throw spotifyApiFailure(resp, 'playlists');
        const data = JSON.parse(resp.body);
        if (!Array.isArray(data.items)) throw new Error('Invalid Spotify playlists response');
        const items = data.items;
        for (const pl of items) {
          if (pl && pl.id && pl.name) {
            userPlaylists.push({ id: pl.id, name: pl.name });
          }
        }
        plNext = data.next || null;
      }

      playlistLoop: for (const pl of userPlaylists) {
        const plTracks = [];
        let itemUrl = `https://api.spotify.com/v1/playlists/${encodeURIComponent(pl.id)}/items?limit=50`;
        let resp = await spotifyGetWithRetry(itemUrl);
        if (resp.status === 404 || resp.status === 400) {
          itemUrl = `https://api.spotify.com/v1/playlists/${encodeURIComponent(pl.id)}/tracks?limit=50`;
          resp = await spotifyGetWithRetry(itemUrl);
        }

        if (resp.status === 403) {
          skippedPlaylists.push({ name: pl.name, error: spotifyApiFailure(resp, `playlist items (${pl.name})`).message });
          continue;
        }
        if (resp.status < 200 || resp.status >= 300) throw spotifyApiFailure(resp, `playlist items (${pl.name})`);

        const pageData = JSON.parse(resp.body);
        if (!Array.isArray(pageData.items)) throw new Error(`Invalid Spotify playlist items (${pl.name}) response`);
        const pageItems = pageData.items;
        for (const it of pageItems) {
          const t = it?.item || it?.track;
          if (!t || t.is_local || t.type === 'episode') continue;
          const artist = (Array.isArray(t.artists) && t.artists[0]?.name) || '';
          const title = t.name || '';
          const duration = t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined;
          if (title) plTracks.push({ title, artist, duration });
        }
        let trackNext = pageData.next || null;
        while (trackNext) {
          const nextResp = await spotifyGetWithRetry(trackNext);
          if (nextResp.status === 403) {
            skippedPlaylists.push({ name: pl.name, error: spotifyApiFailure(nextResp, `playlist items (${pl.name})`).message });
            continue playlistLoop;
          }
          if (nextResp.status < 200 || nextResp.status >= 300) throw spotifyApiFailure(nextResp, `playlist items (${pl.name})`);
          const nextData = JSON.parse(nextResp.body);
          if (!Array.isArray(nextData.items)) throw new Error(`Invalid Spotify playlist items (${pl.name}) response`);
          const nextItems = nextData.items;
          for (const it of nextItems) {
            const t = it?.item || it?.track;
            if (!t || t.is_local || t.type === 'episode') continue;
            const artist = (Array.isArray(t.artists) && t.artists[0]?.name) || '';
            const title = t.name || '';
            const duration = t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined;
            if (title) plTracks.push({ title, artist, duration });
          }
          trackNext = nextData.next || null;
        }
        playlists.push({ name: pl.name, tracks: plTracks });
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, partial: skippedPlaylists.length > 0, likes, playlists, skippedPlaylists }));
  } catch (err) {
    res.writeHead(err.status === 403 ? 403 : err.status === 429 ? 429 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: err.message }));
  }
}

const DEEPL_LANG_MAP = {
  'en': 'EN', 'ru': 'RU', 'uk': 'UK', 'de': 'DE', 'fr': 'FR',
  'es': 'ES', 'it': 'IT', 'pt': 'PT', 'pl': 'PL', 'nl': 'NL',
  'ja': 'JA', 'zh-CN': 'ZH', 'zh-TW': 'ZH', 'ko': 'KO', 'tr': 'TR',
  'sv': 'SV', 'da': 'DA', 'fi': 'FI', 'cs': 'CS', 'ro': 'RO',
  'hu': 'HU', 'el': 'EL', 'bg': 'BG', 'id': 'ID'
};

async function queryOfficialDeepLApi(text, targetLang, key) {
  const isFree = key.endsWith(':fx');
  const host = isFree ? 'api-free.deepl.com' : 'api.deepl.com';
  const postData = JSON.stringify({
    text: text.split('\n'),
    target_lang: targetLang,
    preserve_formatting: true
  });
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: host,
      path: '/v2/translate',
      method: 'POST',
      headers: {
        'Authorization': `DeepL-Auth-Key ${key}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 9000
    }, (res) => {
      let b = '';
      res.on('data', chunk => b += chunk);
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`DeepL API HTTP ${res.statusCode}`));
        try {
          const json = JSON.parse(b);
          if (Array.isArray(json?.translations)) {
            resolve(json.translations.map(t => t.text));
          } else reject(new Error('Invalid DeepL response'));
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('DeepL timeout')); });
    req.write(postData);
    req.end();
  });
}

async function queryDeepLXInstance(text, targetLang) {
  const instances = [
    'https://deeplx.mingming.dev/translate',
    'https://api.deeplx.org/translate',
    'https://deepl.tr1ck.top/translate'
  ];
  for (const endpoint of instances) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, source_lang: 'auto', target_lang: targetLang }),
        signal: AbortSignal.timeout(5000)
      });
      if (resp.ok) {
        const json = await resp.json();
        const resText = json?.data || json?.text || (json?.translations && json.translations[0]?.text);
        if (typeof resText === 'string' && resText.trim()) {
          return resText.split('\n');
        }
      }
    } catch (_) {}
  }
  return null;
}

function queryGoogleTranslateFallback(text, to) {
  return new Promise((resolve) => {
    if (!text || !to) return resolve(null);
    const rawTo = String(to).trim();
    const cleanTo = /^(zh-(?:CN|TW)|mni-Mtei)$/i.test(rawTo) ? rawTo : rawTo.split(/[-_]/)[0];
    const postData = 'q=' + encodeURIComponent(text);
    const req = https.request({
      hostname: 'translate.googleapis.com',
      path: `/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(cleanTo)}&dt=t`,
      method: 'POST',
      family: 4,
      agent: keepAliveHttpsAgent,
      timeout: 6000,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36'
      }
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { b += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve(null);
        try {
          const data = JSON.parse(b);
          if (data && Array.isArray(data[0])) {
            const out = data[0].map(s => s[0] || '').join('');
            return resolve(out.split('\n').map(s => s.trim()));
          }
        } catch (_) {}
        resolve(null);
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.write(postData);
    req.end();
  });
}

async function callDeepLTranslate(text, toLang, apiKey = '') {
  if (!text || typeof text !== 'string') return null;
  const safeText = text.replace(/\bRiff\b/g, '__RIFF_BRAND__');
  if (!DEEPL_LANG_MAP[toLang]) {
    const googleResult = await queryGoogleTranslateFallback(safeText, toLang);
    const gArr = Array.isArray(googleResult) ? googleResult : (typeof googleResult === 'string' ? googleResult.split('\n') : null);
    if (gArr) {
      return gArr.map(str => { const s = String(str || '').replace(/__RIFF_BRAND__/g, 'Riff').replace(/__RIFF_APP__/g, 'Riff').trim(); return (!s || s.includes('linux.do') || /https?:\/\//i.test(s)) ? '' : s; });
    }
    return null;
  }
  const targetCode = DEEPL_LANG_MAP[toLang];

  let results = null;
  if (apiKey && apiKey.trim()) {
    try {
      results = await queryOfficialDeepLApi(safeText, targetCode, apiKey.trim());
    } catch (err) {
      console.warn('[DeepL] Official API failed, falling back to Google Translate:', err.message);
      results = await queryGoogleTranslateFallback(safeText, toLang);
    }
  } else {
    results = await queryGoogleTranslateFallback(safeText, toLang);
  }

  const resArr = Array.isArray(results) ? results : (typeof results === 'string' ? results.split('\n') : null);
  if (resArr) {
    return resArr.map(str => { const s = String(str || '').replace(/__RIFF_BRAND__/g, 'Riff').replace(/__RIFF_APP__/g, 'Riff').trim(); return (!s || s.includes('linux.do') || /https?:\/\//i.test(s)) ? '' : s; });
  }
  return null;
}

async function handleTranslate(req, res, lines, to = 'en', apiKey = '') {
  if (!Array.isArray(lines) || lines.length === 0) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, translations: [] }));
  }

  const chunks = [];
  let curChunk = [];
  let curLen = 0;
  for (const line of lines) {
    if (curChunk.length > 0 && curLen + line.length + 1 > 1800) {
      chunks.push(curChunk);
      curChunk = [];
      curLen = 0;
    }
    curChunk.push(line);
    curLen += line.length + 1;
  }
  if (curChunk.length > 0) chunks.push(curChunk);

  const allTranslations = [];
  for (const chunk of chunks) {
    const joined = chunk.join('\n');
    let chunkTrans = await callDeepLTranslate(joined, to, apiKey);
    if (!chunkTrans || chunkTrans.length !== chunk.length) {
      chunkTrans = [];
      for (const line of chunk) {
        if (!line.trim()) {
          chunkTrans.push('');
          continue;
        }
        const single = await callDeepLTranslate(line, to, apiKey);
        chunkTrans.push((single && single[0]) ? single[0] : line);
      }
    }
    allTranslations.push(...chunkTrans);
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true, translations: allTranslations }));
}

const albumCache = new Map();

function getAlbumCache(key) {
  const entry = albumCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    albumCache.delete(key);
    return null;
  }
  return entry.data;
}

function setAlbumCache(key, data) {
  if (albumCache.has(key)) {
    albumCache.delete(key);
  } else if (albumCache.size >= 100) {
    const oldestKey = albumCache.keys().next().value;
    albumCache.delete(oldestKey);
  }
  albumCache.set(key, { data, expires: Date.now() + 15 * 60 * 1000 });
}

function fetchItunesJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 10000
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
    req.on('error', err => reject(err));
  });
}

function fetchSpotifyEmbedByKind(kind, entityId, ua) {
  return new Promise((resolve, reject) => {
    const safeKind = kind === 'album' ? 'album' : (kind === 'track' ? 'track' : 'playlist');
    const embedUrl = `https://open.spotify.com/embed/${safeKind}/${entityId}`;
    const req = https.get(embedUrl, {
      headers: {
        'User-Agent': ua,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://open.spotify.com/'
      },
      timeout: 12000
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Spotify embed timed out')); });
  });
}

async function fetchSpotifyPublicEmbedEntity(kind, entityId) {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const emb = await fetchSpotifyEmbedByKind(kind, entityId, ua);
  if (!emb || emb.status !== 200) return null;
  const m = emb.body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  const parsed = JSON.parse(m[1]);
  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity) return null;

  const cover =
    (entity?.visualIdentity?.image && entity.visualIdentity.image[0]?.url) ||
    (entity?.coverArt?.sources && entity.coverArt.sources[0]?.url) ||
    (entity?.images && entity.images[0]?.url) ||
    entity?.image ||
    '';
  const name = entity.name || entity.title || 'Spotify';
  const artist =
    (Array.isArray(entity.artists) ? entity.artists.map(a => a?.name).filter(Boolean).join(', ') : '') ||
    entity.subtitle ||
    '';

  if (kind === 'track') {
    const durMs = entity.duration || entity.duration_ms || 180000;
    const durSec = durMs > 1000 ? Math.round(durMs / 1000) : Math.round(durMs);
    const track = {
      id: 'sp_' + entityId,
      title: name,
      artist: artist || 'Unknown Artist',
      duration: durSec,
      thumbnail: cover,
      cover,
      url: '',
      spotifyUrl: `https://open.spotify.com/track/${entityId}`,
      searchQuery: `${artist ? artist + ' - ' : ''}${name}`.trim(),
      platform: 'spotify',
      source: 'spotify'
    };
    return { kind: 'track', id: entityId, name, artist, cover, tracks: [track] };
  }

  const rawList = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks = rawList.map((t, i) => {
    const tId = (t.uri && t.uri.split(':').pop()) || `${entityId}_${i}`;
    const durRaw = t.duration || t.duration_ms || 0;
    const durSec = typeof durRaw === 'number' ? (durRaw > 1000 ? Math.round(durRaw / 1000) : Math.round(durRaw)) : 0;
    const tArtist = (t.subtitle || t.artist || artist || '').trim();
    const tTitle = (t.title || t.name || '').trim();
    return {
      id: 'sp_' + tId,
      title: tTitle,
      artist: tArtist,
      album: kind === 'album' ? name : '',
      duration: durSec,
      thumbnail: t.image || cover,
      cover: t.image || cover,
      url: '',
      searchQuery: `${tArtist ? tArtist + ' - ' : ''}${tTitle}`.trim(),
      platform: 'spotify',
      source: 'spotify',
      isExplicit: Boolean(t.isExplicit)
    };
  }).filter(t => t.title);

  return { kind, id: entityId, name, artist, cover, tracks };
}

async function handleAlbumSearch(req, res, parsedUrl) {
  const q = (parsedUrl.query.q || '').trim();

  if (!q) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, albums: [] }));
  }

  const cacheKey = `search:${q.toLowerCase()}`;
  const cached = getAlbumCache(cacheKey);
  if (cached) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(cached));
  }

  const inFlight = albumCache.get(cacheKey);
  if (inFlight?.promise) {
    const outcome = await inFlight.promise;
    res.writeHead(outcome.status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome.body));
  }

  let resolveSearch;
  const searchPromise = new Promise(resolve => { resolveSearch = resolve; });
  const inFlightEntry = { promise: searchPromise };
  albumCache.set(cacheKey, inFlightEntry);
  let outcome = null;
  const sendResponse = (status, body) => {
    outcome = { status, body };
    resolveSearch(outcome);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };

  try {
    const spAlbumMatch = q.match(/(?:https?:\/\/)?open\.spotify\.com\/(?:embed\/)?album\/([a-zA-Z0-9]{22})/i);
    if (spAlbumMatch) {
      const spAlb = await fetchSpotifyPublicEmbedEntity('album', spAlbumMatch[1]).catch(() => null);
      if (spAlb) {
        const responseData = {
          success: true,
          albums: [{
            id: 'spalb_' + spAlb.id,
            title: spAlb.name || '',
            artist: spAlb.artist || 'Spotify',
            year: '',
            trackCount: spAlb.tracks.length,
            cover: spAlb.cover || '',
            source: 'spotify',
            url: `https://open.spotify.com/album/${spAlb.id}`,
            tracks: spAlb.tracks
          }]
        };
        setAlbumCache(cacheKey, responseData);
        return sendResponse(200, responseData);
      }
    }

    const albumUrlMatch = q.match(/music\.apple\.com\/(?:[a-z]{2}\/)?album\/(?:[^/]+\/)?(\d+)/i);
    if (albumUrlMatch) {
      const data = await fetchItunesJson(`https://itunes.apple.com/lookup?id=${albumUrlMatch[1]}&entity=album`);
      const results = (data && Array.isArray(data.results)) ? data.results : [];
      const item = results.find(r => r && r.wrapperType === 'collection');
      if (item) {
        const responseData = {
          success: true,
          albums: [{
            id: String(item.collectionId),
            title: item.collectionName || '',
            artist: item.artistName || '',
            year: item.releaseDate ? item.releaseDate.slice(0, 4) : '',
            trackCount: item.trackCount || 0,
            cover: (item.artworkUrl100 || '').replace('100x100', '600x600')
          }]
        };
        setAlbumCache(cacheKey, responseData);
        return sendResponse(200, responseData);
      }
    }

    const cleanQ = q.replace(/\s+-\s+/g, ' ').replace(/\bby\b/gi, ' ').replace(/\s+/g, ' ').trim();
    const urls = [
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=album&media=music&limit=25`,
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&limit=25`
    ];
    if (cleanQ && cleanQ.toLowerCase() !== q.toLowerCase()) {
      urls.push(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanQ)}&entity=album&media=music&limit=25`);
      urls.push(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanQ)}&media=music&limit=25`);
    }

    const responses = await Promise.all(urls.map(u => fetchItunesJson(u).catch(() => null)));
    const results = [];
    for (const data of responses) {
      if (data && Array.isArray(data.results)) {
        results.push(...data.results);
      }
    }

    const albums = [];
    const seen = new Set();
    const normalize = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

    for (const item of results) {
      if (!item || item.collectionId == null) continue;
      const name = item.collectionName || '';
      if (/\s-\s*Single$/i.test(name)) continue;
      const trackCount = item.trackCount || 0;
      if (trackCount < 4 && !/\s-\s*EP$/i.test(name)) continue;

      const normKey = `${normalize(name)}:${normalize(item.artistName)}`;
      if (seen.has(normKey)) continue;
      seen.add(normKey);

      albums.push({
        id: String(item.collectionId),
        title: name,
        artist: item.artistName || '',
        year: item.releaseDate ? item.releaseDate.slice(0, 4) : '',
        trackCount: trackCount,
        cover: (item.artworkUrl100 || '').replace('100x100', '600x600')
      });
    }

    const words = cleanQ.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 1);
    const scoreAlbum = (album) => {
      const title = (album.title || '').toLowerCase();
      const artist = (album.artist || '').toLowerCase();
      const full = title + ' ' + artist;
      let score = 0;
      for (const w of words) {
        if (title.includes(w)) score += 15;
        else if (artist.includes(w)) score += 10;
      }
      if (title === cleanQ.toLowerCase() || full === cleanQ.toLowerCase()) score += 50;
      else if (full.includes(cleanQ.toLowerCase()) || cleanQ.toLowerCase().includes(title)) score += 25;
      return score;
    };

    // Also merge Spotify Web API albums when user connected Spotify OAuth
    try {
      loadSpotifyAuth();
      if (spotifyAuth && (spotifyAuth.token || spotifyAuth.refreshToken)) {
        const spAlbResp = await spotifyGetWithRetry(`https://api.spotify.com/v1/search?type=album&limit=10&q=${encodeURIComponent(q)}`);
        if (spAlbResp && spAlbResp.status >= 200 && spAlbResp.status < 300) {
          const spAlbData = JSON.parse(spAlbResp.body);
          const spItems = spAlbData?.albums?.items || [];
          for (const item of spItems) {
            if (!item || !item.name) continue;
            const art = (item.artists || []).map(a => a?.name).filter(Boolean).join(', ');
            const dup = albums.some(a => a.title.toLowerCase() === item.name.toLowerCase() && a.artist.toLowerCase() === art.toLowerCase());
            if (!dup) {
              albums.unshift({
                id: 'spalb_' + item.id,
                title: item.name,
                artist: art || 'Spotify',
                year: item.release_date ? String(item.release_date).slice(0, 4) : '',
                trackCount: item.total_tracks || 0,
                cover: item.images?.[0]?.url || '',
                source: 'spotify',
                url: item.external_urls?.spotify || `https://open.spotify.com/album/${item.id}`
              });
            }
          }
        }
      }
    } catch (_) {}

    albums.sort((a, b) => scoreAlbum(b) - scoreAlbum(a));
    const responseData = { success: true, albums: albums.slice(0, 12) };
    setAlbumCache(cacheKey, responseData);
    return sendResponse(200, responseData);
  } catch (err) {
    return sendResponse(502, { success: false, error: 'Album service unavailable' });
  } finally {
    if (!outcome) {
      outcome = { status: 502, body: { success: false, error: 'Album service unavailable' } };
      resolveSearch(outcome);
    }
    if (albumCache.get(cacheKey) === inFlightEntry) {
      albumCache.delete(cacheKey);
    }
  }
}

async function handlePlaylistSearch(req, res, parsedUrl) {
  const q = (parsedUrl.query.q || '').trim();
  if (!q) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, playlists: [] }));
  }

  const playlists = [];
  loadSpotifyAuth();
  const spotifyConnected = Boolean(spotifyAuth && (spotifyAuth.token || spotifyAuth.refreshToken));
  if (spotifyConnected) {
    try {
      const spResp = await spotifyGetWithRetry(`https://api.spotify.com/v1/search?type=playlist&limit=10&q=${encodeURIComponent(q)}`);
      if (spResp && spResp.status >= 200 && spResp.status < 300) {
        const spData = JSON.parse(spResp.body);
        const spItems = spData?.playlists?.items || [];
        for (const item of spItems) {
          if (!item) continue;
          playlists.push({
            id: 'sppl_' + item.id,
            title: item.name || '',
            author: item.owner?.display_name || 'Spotify',
            trackCount: item.tracks?.total || 0,
            cover: item.images?.[0]?.url || '',
            url: item.external_urls?.spotify || ('https://open.spotify.com/playlist/' + item.id),
            source: 'spotify'
          });
        }
      }
    } catch (_) {}
  }

  // Also search YouTube Music community playlists for wider public playlist discovery
  try {
    const ytmJson = await ytmSearchRequest(q, 'EgeKAQQoAEAB', 0, 5000, 1).catch(() => null);
    if (ytmJson) {
      const seenYtmPl = new Set();
      const walkYtm = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { for (const x of node) walkYtm(x); return; }
        const r = node.musicResponsiveListItemRenderer;
        if (r) {
          const browseId = r.navigationEndpoint?.browseEndpoint?.browseId || '';
          const plId = browseId.startsWith('VL') ? browseId.slice(2) : (browseId.startsWith('PL') || browseId.startsWith('RDCLAK') ? browseId : '');
          if (plId && !seenYtmPl.has(plId)) {
            seenYtmPl.add(plId);
            const titleRuns = r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
            const subRuns = r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
            const title = titleRuns.map(x => x.text).join('').trim();
            const author = subRuns.map(x => x.text).join('').replace(/^Playlist\s*[•·-]\s*/i, '').trim();
            const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
            const cover = thumbs.length ? thumbs[thumbs.length - 1].url : '';
            if (title) {
              playlists.push({
                id: 'ytpl_' + plId,
                title,
                author: author || 'YouTube Music',
                trackCount: 0,
                cover,
                url: `https://music.youtube.com/playlist?list=${plId}`,
                source: 'ytmusic'
              });
            }
          }
          return;
        }
        for (const k of Object.keys(node)) walkYtm(node[k]);
      };
      walkYtm(ytmJson);
    }
  } catch (_) {}

  try {
    const dzUrl = `https://api.deezer.com/search/playlist?q=${encodeURIComponent(q)}&limit=12`;
    const dzData = await httpGetJson(dzUrl, 5000);
    const dzItems = (dzData && Array.isArray(dzData.data)) ? dzData.data : [];
    for (const item of dzItems) {
      if (!item) continue;
      playlists.push({
        id: 'dzpl_' + item.id,
        title: item.title || '',
        author: item.user?.name || 'Playlist',
        trackCount: item.nb_tracks || 0,
        cover: item.picture_xl || item.picture_big || item.picture_medium || '',
        url: item.link || ('https://www.deezer.com/playlist/' + item.id),
        source: 'deezer'
      });
    }
  } catch (_) {}

  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify({ success: true, spotifyConnected, playlists }));
}

async function handleAlbumTracks(req, res, parsedUrl) {
  const id = (parsedUrl.query.id || '').trim();
  const title = (parsedUrl.query.title || '').trim();
  const artist = (parsedUrl.query.artist || '').trim();

  if (!id && !title) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Invalid album id' }));
  }

  const cacheKey = `tracks:${id || (artist + ':' + title)}`;
  const cached = getAlbumCache(cacheKey);
  if (cached) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(cached));
  }

  const inFlight = albumCache.get(cacheKey);
  if (inFlight?.promise) {
    const outcome = await inFlight.promise;
    res.writeHead(outcome.status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome.body));
  }

  let resolveLookup;
  const lookupPromise = new Promise(resolve => { resolveLookup = resolve; });
  const inFlightEntry = { promise: lookupPromise };
  albumCache.set(cacheKey, inFlightEntry);
  let outcome = null;
  const sendResponse = (status, body) => {
    outcome = { status, body };
    resolveLookup(outcome);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };

  try {
    let album = null;
    let tracks = [];

    if (id && id.startsWith('gn_alb_')) {
      try {
        const gnAlbumId = id.slice(7);
        const [albMetaRes, albTracksRes] = await Promise.all([
          httpGetJson(`https://genius.com/api/albums/${encodeURIComponent(gnAlbumId)}`, 5000, {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }).catch(() => null),
          httpGetJson(`https://genius.com/api/albums/${encodeURIComponent(gnAlbumId)}/tracks?per_page=50`, 5000, {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }).catch(() => null)
        ]);
        const gAlb = albMetaRes?.response?.album;
        const gTracks = albTracksRes?.response?.tracks || [];
        if (gTracks.length > 0) {
          const albCover = gAlb?.cover_art_url || gAlb?.cover_art_thumbnail_url || '';
          const albArtist = gAlb?.artist?.name || artist || '';
          tracks = gTracks.map((item, idx) => {
            const s = item?.song || {};
            const sTitle = stripBracketTranslation(s.title || `Track ${idx + 1}`);
            const sArtist = s.primary_artist?.name || albArtist;
            const sCover = s.song_art_image_thumbnail_url || albCover || '';
            return {
              id: `gn_${s.id || idx}`,
              no: item.number || (idx + 1),
              disc: 1,
              title: sTitle,
              artist: sArtist,
              duration: 180,
              durationMs: 180000,
              thumbnail: sCover,
              cover: sCover,
              platform: 'soundcloud',
              fromGenius: true,
              isExplicit: isTextExplicit(sTitle)
            };
          });
          album = {
            id,
            title: gAlb?.name || title || '',
            artist: albArtist,
            year: gAlb?.release_date_components?.year ? String(gAlb.release_date_components.year) : '',
            trackCount: tracks.length,
            cover: albCover
          };
        }
      } catch (_) {}
    }

    if (id && id.startsWith('mb_') && tracks.length === 0) {
      try {
        const rgId = id.slice(3);
        const rgUrl = `https://musicbrainz.org/ws/2/release-group/${encodeURIComponent(rgId)}?inc=releases&fmt=json`;
        const rgData = await httpGetJson(rgUrl, 5000, {
          'User-Agent': 'RiffMusic/1.0.0 (contact@riffmusic.app)',
          'Accept': 'application/json'
        });
        const releases = (rgData && Array.isArray(rgData.releases)) ? rgData.releases : [];
        if (releases.length > 0) {
          const relId = releases[0].id;
          const relUrl = `https://musicbrainz.org/ws/2/release/${encodeURIComponent(relId)}?inc=recordings&fmt=json`;
          const relData = await httpGetJson(relUrl, 5000, {
            'User-Agent': 'RiffMusic/1.0.0 (contact@riffmusic.app)',
            'Accept': 'application/json'
          });
          const media = (relData && Array.isArray(relData.media)) ? relData.media : [];
          const mbTracks = [];
          media.forEach(m => {
            const trks = Array.isArray(m.tracks) ? m.tracks : [];
            trks.forEach(t => {
              if (!t || !t.title) return;
              const dur = Math.round((t.length || 180000) / 1000);
              mbTracks.push({
                id: `mb_${t.id || t.position}`,
                no: t.position || mbTracks.length + 1,
                disc: m.position || 1,
                title: t.title,
                artist: artist || (t['artist-credit'] && t['artist-credit'][0]?.name) || '',
                duration: dur,
                durationMs: t.length || (dur * 1000),
                thumbnail: `https://coverartarchive.org/release-group/${rgId}/front-250`,
                isExplicit: isTextExplicit(t.title)
              });
            });
          });
          if (mbTracks.length > 0) {
            tracks = mbTracks;
            album = {
              id: id,
              title: title || rgData.title || '',
              artist: artist || '',
              year: rgData['first-release-date'] ? rgData['first-release-date'].slice(0, 4) : '',
              trackCount: tracks.length,
              cover: `https://coverartarchive.org/release-group/${rgId}/front-250`
            };
          }
        }
      } catch (_) {}
    }

    if (id && id.startsWith('ia_') && tracks.length === 0) {
      try {
        const iaId = id.slice(3);
        const iaMetaUrl = `https://archive.org/metadata/${encodeURIComponent(iaId)}/files`;
        const iaData = await httpGetJson(iaMetaUrl, 5000, {
          'User-Agent': 'RiffMusic/1.0.0 (contact@riffmusic.app)',
          'Accept': 'application/json'
        });
        const files = (iaData && Array.isArray(iaData.result)) ? iaData.result : [];
        const audioFiles = files.filter(f => f && (/\.(mp3|m4a|flac|wav|ogg)$/i.test(f.name || '') || /audio/i.test(f.format || '')));
        if (audioFiles.length > 0) {
          tracks = audioFiles.map((f, idx) => {
            const trackTitle = (f.title || f.name || '').replace(/\.[^/.]+$/, '').replace(/^\d+[\s.-]+/, '').trim();
            const dur = Math.round(parseFloat(f.length || '180') || 180);
            return {
              id: `ia_${iaId}_${idx}`,
              no: parseInt(f.track || `${idx + 1}`, 10) || (idx + 1),
              disc: 1,
              title: trackTitle || f.name || `Track ${idx + 1}`,
              artist: f.creator || artist || '',
              duration: dur,
              durationMs: dur * 1000,
              thumbnail: `https://archive.org/services/img/${iaId}`,
              isExplicit: isTextExplicit(trackTitle)
            };
          });
          album = {
            id: id,
            title: title || '',
            artist: artist || '',
            year: '',
            trackCount: tracks.length,
            cover: `https://archive.org/services/img/${iaId}`
          };
        }
      } catch (_) {}
    }

    if (tracks.length === 0 && id && !id.startsWith('mb_') && !id.startsWith('ia_')) {
      try {
        const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&entity=song`;
        const data = await fetchItunesJson(url);
        const results = (data && Array.isArray(data.results)) ? data.results : [];
        const albumItem = results.find(r => r && (r.wrapperType === 'collection' || r.collectionType === 'Album'));
        const songTracks = results
          .filter(r => r && (r.wrapperType === 'track' || r.kind === 'song'))
          .map(item => ({
            id: String(item.trackId || ''),
            no: item.trackNumber || 1,
            disc: item.discNumber || 1,
            title: item.trackName || '',
            artist: item.artistName || artist || '',
            duration: Math.round((item.trackTimeMillis || 0) / 1000),
            durationMs: item.trackTimeMillis || 0,
            thumbnail: item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '600x600') : '',
            isExplicit: Boolean(item.trackExplicitness === 'explicit' || isTextExplicit(item.trackName || ''))
          }))
          .sort((a, b) => (a.disc - b.disc) || (a.no - b.no));

        if (songTracks.length > 0) {
          tracks = songTracks;
          album = {
            id: String(albumItem ? albumItem.collectionId : id),
            title: (albumItem && albumItem.collectionName) || title || '',
            artist: (albumItem && albumItem.artistName) || artist || '',
            year: (albumItem && albumItem.releaseDate) ? albumItem.releaseDate.slice(0, 4) : '',
            trackCount: (albumItem && albumItem.trackCount) || tracks.length,
            cover: albumItem ? upgradeArtworkUrl(albumItem.artworkUrl100 || '') : ''
          };
        }
      } catch (_) {}
    }

    if (tracks.length === 0 && id && !id.startsWith('mb_') && !id.startsWith('ia_')) {
      try {
        const dzUrl = `https://api.deezer.com/album/${encodeURIComponent(id)}/tracks?limit=50`;
        const dzData = await new Promise((resolve) => {
          https.get(dzUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 4500 }, (dRes) => {
            let d = '';
            dRes.on('data', c => d += c);
            dRes.on('end', () => {
              try { resolve(JSON.parse(d)); } catch (_) { resolve(null); }
            });
          }).on('error', () => resolve(null));
        });

        if (dzData && Array.isArray(dzData.data) && dzData.data.length > 0) {
          tracks = dzData.data.map((item, idx) => ({
            id: String(item.id || ''),
            no: item.track_position || idx + 1,
            disc: item.disk_number || 1,
            title: item.title || '',
            artist: item.artist?.name || artist || '',
            duration: item.duration || 0,
            durationMs: (item.duration || 0) * 1000,
            thumbnail: item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '',
            isExplicit: Boolean(item.explicit_lyrics || isTextExplicit(item.title || ''))
          })).sort((a, b) => (a.disc - b.disc) || (a.no - b.no));

          album = {
            id: String(id),
            title: title || (tracks[0] && tracks[0].title) || '',
            artist: artist || (tracks[0] && tracks[0].artist) || '',
            year: '',
            trackCount: tracks.length,
            cover: ''
          };
        }
      } catch (_) {}
    }

    if (tracks.length === 0 && (title || artist)) {
      try {
        const term = `${artist || ''} ${title || ''}`.trim();
        const searchUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=25`;
        const searchData = await fetchItunesJson(searchUrl);
        const results = (searchData && Array.isArray(searchData.results)) ? searchData.results : [];
        const songTracks = results
          .filter(r => r && (r.wrapperType === 'track' || r.kind === 'song'))
          .map(item => ({
            id: String(item.trackId || ''),
            no: item.trackNumber || 1,
            disc: item.discNumber || 1,
            title: item.trackName || '',
            artist: item.artistName || artist || '',
            duration: Math.round((item.trackTimeMillis || 0) / 1000),
            durationMs: item.trackTimeMillis || 0,
            thumbnail: item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '600x600') : '',
            isExplicit: Boolean(item.trackExplicitness === 'explicit' || isTextExplicit(item.trackName || ''))
          }))
          .sort((a, b) => (a.disc - b.disc) || (a.no - b.no));

        if (songTracks.length > 0) {
          tracks = songTracks;
          const first = results[0];
          album = {
            id: String(id || (first && first.collectionId) || ''),
            title: title || (first && first.collectionName) || '',
            artist: artist || (first && first.artistName) || '',
            year: (first && first.releaseDate) ? first.releaseDate.slice(0, 4) : '',
            trackCount: tracks.length,
            cover: first ? upgradeArtworkUrl(first.artworkUrl100 || '') : ''
          };
        }
      } catch (_) {}
    }

    if (tracks.length === 0 && (title || artist)) {
      try {
        const query = `${artist || ''} ${title || ''} album`.trim();
        const ytmTracks = await searchYtmTracks(query, 25).catch(() => []);
        if (ytmTracks && ytmTracks.length > 0) {
          tracks = ytmTracks.map((item, idx) => ({
            id: item.id || `yt_${idx}`,
            no: idx + 1,
            disc: 1,
            title: item.title,
            artist: item.artist || artist || '',
            duration: item.duration || 180,
            durationMs: (item.duration || 180) * 1000,
            thumbnail: item.thumbnail || '',
            isExplicit: item.isExplicit || false
          }));
          album = album || {
            id,
            title: title || '',
            artist: artist || '',
            year: '',
            trackCount: tracks.length,
            cover: tracks[0]?.thumbnail || ''
          };
        }
      } catch (_) {}
    }

    if (tracks.length > 0) {
      const responseData = { success: true, album: album || { id, title, artist, year: '', trackCount: tracks.length, cover: '' }, tracks };
      setAlbumCache(cacheKey, responseData);
      return sendResponse(200, responseData);
    }

    return sendResponse(404, { success: false, error: 'Failed to load album' });
  } catch (err) {
    return sendResponse(502, { success: false, error: 'Album service unavailable' });
  } finally {
    if (!outcome) {
      outcome = { status: 502, body: { success: false, error: 'Album service unavailable' } };
      resolveLookup(outcome);
    }
    if (albumCache.get(cacheKey) === inFlightEntry) {
      albumCache.delete(cacheKey);
    }
  }
}

let hotPicksCache = { data: null, expires: 0 };

async function handleHotPicks(req, res, parsedUrl) {
  const limit = Math.max(1, Math.min(25, parseInt(parsedUrl.query.limit || '12', 10) || 12));

  if (hotPicksCache.promise) {
    const outcome = await hotPicksCache.promise;
    res.writeHead(outcome.status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(outcome.body.success ? {
      success: true,
      title: outcome.body.title,
      tracks: outcome.body.tracks.slice(0, limit)
    } : outcome.body));
  }

  if (hotPicksCache.data && Date.now() < hotPicksCache.expires) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      title: hotPicksCache.data.title,
      tracks: hotPicksCache.data.tracks.slice(0, limit)
    }));
  }

  let resolveLookup;
  const lookupPromise = new Promise(resolve => { resolveLookup = resolve; });
  hotPicksCache = { data: null, expires: 0, promise: lookupPromise };
  let outcome = null;
  const sendResponse = (status, body) => {
    outcome = { status, body };
    resolveLookup(outcome);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  };

  try {
    const data = await fetchItunesJson('https://api.deezer.com/chart/0/tracks?limit=40');
    const rawItems = (data && Array.isArray(data.data)) ? data.data : [];
    const candidates = rawItems
      .filter(item => item && item.title && item.artist && item.artist.name)
      .map(item => ({
        artist: item.artist.name,
        title: item.title,
        duration: Number(item.duration) || 0,
        isExplicit: Boolean(item.explicit_lyrics || item.explicit_content_lyrics === 1 || isTextExplicit(item.title))
      }));

    if (candidates.length === 0) {
      return sendResponse(200, { success: false });
    }

    const resolvedTracks = [];
    const seenIds = new Set();
    let cIdx = 0;

    const worker = async () => {
      while (cIdx < candidates.length && resolvedTracks.length < 12) {
        const c = candidates[cIdx++];
        if (!c) break;
        try {
          const track = await resolveCandidate(c);
          if (track && !seenIds.has(track.id)) {
            if (c.isExplicit) track.isExplicit = true;
            seenIds.add(track.id);
            if (resolvedTracks.length < 12) {
              resolvedTracks.push(track);
            }
          }
        } catch (_) {}
      }
    };

    await Promise.all([worker(), worker(), worker(), worker()]);

    if (resolvedTracks.length === 0) {
      return sendResponse(200, { success: false });
    }

    const title = 'Hot picks ' + new Date().getFullYear();
    hotPicksCache = {
      data: { title, tracks: resolvedTracks },
      expires: Date.now() + 60 * 60 * 1000
    };

    return sendResponse(200, {
      success: true,
      title,
      tracks: resolvedTracks
    });
  } catch (err) {
    return sendResponse(200, { success: false });
  } finally {
    if (!outcome) {
      outcome = { status: 200, body: { success: false } };
      resolveLookup(outcome);
    }
    if (hotPicksCache.promise === lookupPromise) {
      hotPicksCache = { data: null, expires: 0 };
    }
  }
}

const DEFAULT_LFM_KEY = '4b4f73bda181868353f9b438604adf52';
const DEFAULT_LFM_SECRET = '716cc0a784bb62835de5bd674e65eb57';

function signLastFmParams(params, secret) {
  const keys = Object.keys(params).filter(k => k !== 'format' && k !== 'callback').sort();
  let sigStr = '';
  for (const k of keys) sigStr += k + String(params[k]);
  sigStr += (secret || DEFAULT_LFM_SECRET);
  return crypto.createHash('md5').update(sigStr, 'utf8').digest('hex');
}

function callLastFmApi(params, secret, method = 'POST') {
  return new Promise((resolve) => {
    const apiKey = params.api_key || DEFAULT_LFM_KEY;
    const apiSecret = secret || DEFAULT_LFM_SECRET;
    const fullParams = { ...params, api_key: apiKey };
    fullParams.api_sig = signLastFmParams(fullParams, apiSecret);
    fullParams.format = 'json';
    const bodyData = new URLSearchParams(fullParams).toString();
    const isGet = method === 'GET';
    const reqPath = isGet ? ('/2.0/?' + bodyData) : '/2.0/';
    const req = https.request({
      hostname: 'ws.audioscrobbler.com',
      path: reqPath,
      method,
      headers: isGet ? { 'User-Agent': 'Riff-Desktop-Player/43.0' } : {
        'User-Agent': 'Riff-Desktop-Player/43.0',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(bodyData)
      },
      timeout: 10000
    }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (_) { resolve({ error: 1, message: 'Invalid Last.fm response' }); }
      });
    });
    req.on('error', (e) => resolve({ error: 1, message: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 1, message: 'Last.fm request timeout' }); });
    if (!isGet) req.write(bodyData);
    req.end();
  });
}

async function handleLastFmRoute(req, res, pathname) {
  let body = {};
  if (req.method === 'POST') {
    body = await new Promise((r) => {
      let d = '';
      req.on('data', c => { if (d.length < 100000) d += c; });
      req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch (_) { r({}); } });
    });
  }
  const hasCustomPair = Boolean(body.apiKey && String(body.apiKey).trim() && body.apiSecret && String(body.apiSecret).trim());
  const apiKey = hasCustomPair ? String(body.apiKey).trim() : DEFAULT_LFM_KEY;
  const apiSecret = hasCustomPair ? String(body.apiSecret).trim() : DEFAULT_LFM_SECRET;

  if (pathname === '/api/lastfm/token') {
    const r = await callLastFmApi({ method: 'auth.getToken', api_key: apiKey }, apiSecret, 'GET');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: !!r.token,
      token: r.token || '',
      authUrl: r.token ? ('https://www.last.fm/api/auth/?api_key=' + encodeURIComponent(apiKey) + '&token=' + encodeURIComponent(r.token)) : '',
      error: r.message || ''
    }));
    return;
  }

  if (pathname === '/api/lastfm/session') {
    const r = await callLastFmApi({ method: 'auth.getSession', api_key: apiKey, token: String(body.token || '') }, apiSecret, 'GET');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: !!(r.session && r.session.key),
      sessionKey: r.session?.key || '',
      username: r.session?.name || '',
      error: r.message || ''
    }));
    return;
  }

  if (pathname === '/api/lastfm/mobile-session') {
    const r = await callLastFmApi({
      method: 'auth.getMobileSession',
      api_key: apiKey,
      username: String(body.username || '').trim(),
      password: String(body.password || '')
    }, apiSecret, 'POST');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: !!(r.session && r.session.key),
      sessionKey: r.session?.key || '',
      username: r.session?.name || '',
      error: r.message || ''
    }));
    return;
  }

  if (pathname === '/api/lastfm/now-playing') {
    if (!body.sk || !body.artist || !body.track) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Missing sk/artist/track' }));
      return;
    }
    const p = { method: 'track.updateNowPlaying', api_key: apiKey, sk: body.sk, artist: body.artist, track: body.track };
    if (body.album) p.album = body.album;
    if (body.duration && Number(body.duration) > 0) p.duration = String(Math.round(Number(body.duration)));
    const r = await callLastFmApi(p, apiSecret, 'POST');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: !r.error, data: r, error: r.message || '' }));
    return;
  }

  if (pathname === '/api/lastfm/scrobble') {
    if (!body.sk || !body.artist || !body.track) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Missing sk/artist/track' }));
      return;
    }
    const p = {
      method: 'track.scrobble',
      api_key: apiKey,
      sk: body.sk,
      'artist[0]': body.artist,
      'track[0]': body.track,
      'timestamp[0]': String(body.timestamp || Math.floor(Date.now() / 1000))
    };
    if (body.album) p['album[0]'] = body.album;
    if (body.duration && Number(body.duration) > 0) p['duration[0]'] = String(Math.round(Number(body.duration)));
    const r = await callLastFmApi(p, apiSecret, 'POST');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: !r.error, data: r, error: r.message || '' }));
    return;
  }
}

let i18nJobRunning = false;
const activeRequests = new Map();
let activeReqSeq = 0;
const LONG_LIVED_ROUTES = new Set([
  '/api/audio-proxy', '/api/lyrics-stream', '/api/local-track', '/api/downloaded-track',
  '/api/library-file', '/api/download', '/api/encode',
  '/api/playlist-import', '/api/spotify-import', '/api/apple-import', '/api/yandex-import',
  '/api/tiktok-import', '/api/vk-import'
]);
setInterval(() => {
  try {
    const now = Date.now();
    const stuck = [];
    for (const r of activeRequests.values()) if (now - r.t > 8000) stuck.push(`${r.path} ${Math.round((now - r.t) / 1000)}s${r.sent ? ' (headers sent)' : ' (NO RESPONSE)'}`);
    if (stuck.length) logger.log('warn', `Open requests (${activeRequests.size} total): ` + stuck.slice(0, 12).join(' | '));
  } catch (_) {}
}, 10000).unref();

const server = http.createServer((req, res) => {
  const _reqId = ++activeReqSeq;
  const _reqPath = String(req.url || '').split('?')[0];
  const _rec = { t: Date.now(), path: _reqPath, sent: false };
  activeRequests.set(_reqId, _rec);
  const _done = () => activeRequests.delete(_reqId);
  res.once('close', _done);
  res.once('finish', _done);
  if (!LONG_LIVED_ROUTES.has(_reqPath)) {
    const wd = setTimeout(() => {
      try {
        if (!res.headersSent && !res.writableEnded) {
          logger.log('error', `Watchdog 504: ${_reqPath} did not respond in 25s`);
          res.writeHead(504, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'server timeout' }));
        }
      } catch (_) {}
    }, 25000);
    res.once('close', () => clearTimeout(wd));
    res.once('finish', () => clearTimeout(wd));
  }
  const _wh = res.writeHead.bind(res);
  res.writeHead = (...a) => { if (res.headersSent || res.writableEnded) return res; _rec.sent = true; return _wh(...a); };
  const _end = res.end.bind(res);
  res.end = (...a) => res.writableEnded ? res : _end(...a);
  Promise.resolve(requestHandler(req, res)).catch((err) => {
    try { logger.log('error', 'Request failed: ' + (req.url || '').split('?')[0] + ' - ' + (err && err.message)); } catch (_) {}
    try {
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'internal error' })); }
      else res.destroy();
    } catch (_) {}
  });
});
const HOME_FEED_REGION_QUERIES = {
  us: { albumQ: '2025 new pop indie album', playlistQ: 'today top hits spotify' },
  id: { albumQ: 'indonesia pop indie terbaru album', playlistQ: 'indonesia top hits santai' },
  jp: { albumQ: 'jpop city pop new album', playlistQ: 'tokyo viral jpop hits' },
  kr: { albumQ: 'kpop 2025 new album', playlistQ: 'kpop daebak top hits' }
};
const homeFeedCache = new Map();
const homeFeedInFlight = new Map();

function fetchSelfJson(targetPath, timeoutMs = 12000) {
  return new Promise((resolve) => {
    const port = ACTIVE_PORT || PORT;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: targetPath,
        method: 'GET',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          'x-riff-token': SERVER_TOKEN
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            resolve(JSON.parse(raw));
          } catch (_) {
            resolve(null);
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch (_) {}
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

const DISCOVERY_VARIANT_EXCLUDE_RE = /\b(slowed|sped\s*up|speed\s*up|nightcore|daycore|super\s*slowed|hardtekk|8d\s*audio|reverb\s*edit)\b/i;
const coldStartGenreCache = new Map();

async function fetchDeezerGenreChart(genreId, genreKey, limit = 12) {
  try {
    const dz = await httpGetJson(`https://api.deezer.com/chart/${genreId}/tracks?limit=${limit}`, 4500);
    const entries = Array.isArray(dz?.data) ? dz.data : [];
    return entries.map((item) => {
      const cover = item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '';
      return {
        id: item.id ? `dz-${item.id}` : '',
        title: item.title || '',
        artist: item.artist?.name || '',
        thumbnail: cover,
        cover,
        duration: Number(item.duration) || 0,
        platform: 'ytmusic',
        source: 'genre_discover',
        genre: genreKey,
        url: '',
        rank: item.rank
      };
    }).filter((t) => t.title && t.artist && t.cover && isAuthenticStudioTrackServer(t) && !DISCOVERY_VARIANT_EXCLUDE_RE.test(t.title));
  } catch (_) {
    return [];
  }
}

async function fetchColdStartDiscoveryByGenre(region = 'us', forceRefresh = false) {
  const reg = HOME_FEED_REGION_QUERIES[region] ? region : 'us';
  const cacheKey = `cold-genres:${reg}`;
  if (!forceRefresh) {
    const hit = coldStartGenreCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) return hit.data;
  }

  const regionalCountry = reg === 'us' ? 'id' : reg;
  const [pop, indie, rock, hiphop, rnb, electronic, regionalRaw] = await Promise.all([
    fetchDeezerGenreChart(132, 'pop', 14),
    fetchDeezerGenreChart(85, 'indie', 14),
    fetchDeezerGenreChart(152, 'rock', 14),
    fetchDeezerGenreChart(116, 'hiphop', 14),
    fetchDeezerGenreChart(165, 'rnb', 14),
    fetchDeezerGenreChart(106, 'electronic', 14),
    fetchItunesTopSongs(14, regionalCountry).catch(() => [])
  ]);

  const regional = (Array.isArray(regionalRaw) ? regionalRaw : [])
    .filter((t) => t && t.title && t.cover && isAuthenticStudioTrackServer(t) && !DISCOVERY_VARIANT_EXCLUDE_RE.test(t.title))
    .map((t) => ({ ...t, genre: 'regional', source: 'genre_discover' }));

  const data = { pop, indie, rock, hiphop, rnb, electronic, regional };
  const totalCount = Object.values(data).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
  if (totalCount > 0) {
    coldStartGenreCache.set(cacheKey, { data, expiresAt: Date.now() + 5 * 60 * 1000 });
  }
  return data;
}

async function buildHomeFeed(region = 'us', forceRefresh = false) {
  const reg = HOME_FEED_REGION_QUERIES[region] ? region : 'us';
  const cacheKey = `home-feed:${reg}`;
  if (!forceRefresh) {
    const cached = homeFeedCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) {
      return cached.payload;
    }
    if (cached) homeFeedCache.delete(cacheKey);
  }
  if (homeFeedInFlight.has(cacheKey)) {
    return homeFeedInFlight.get(cacheKey);
  }

  const q = HOME_FEED_REGION_QUERIES[reg];
  const p = (async () => {
    const [trendingRes, hotRes, chartRes, albumsRes, playlistsRes, discoveryByGenre] = await Promise.all([
      fetchSelfJson(`/api/trending?region=${encodeURIComponent(reg)}`, 9000),
      fetchSelfJson('/api/hot?limit=24', 9000),
      fetchSelfJson(`/api/top-chart?country=${encodeURIComponent(reg)}`, 9000),
      fetchSelfJson(`/api/albums/search?q=${encodeURIComponent(q.albumQ)}`, 9000),
      fetchSelfJson(`/api/playlists/search?q=${encodeURIComponent(q.playlistQ)}`, 9000),
      fetchColdStartDiscoveryByGenre(reg, forceRefresh).catch(() => ({}))
    ]);

    const cleanTrending = (trendingRes && Array.isArray(trendingRes.tracks) ? trendingRes.tracks : []).filter(isAuthenticStudioTrackServer);
    const cleanHot = (hotRes && Array.isArray(hotRes.tracks) ? hotRes.tracks : []).filter(isAuthenticStudioTrackServer);
    const cleanChart = (chartRes && Array.isArray(chartRes.tracks) ? chartRes.tracks : []).filter(isAuthenticStudioTrackServer);
    const dynamicFeatured = cleanHot[0] || cleanTrending[0] || cleanChart[0] || null;

    const payload = {
      region: reg,
      updatedAt: Date.now(),
      featured: dynamicFeatured,
      trending: cleanTrending,
      hot: cleanHot,
      chart: cleanChart,
      discoveryByGenre: discoveryByGenre || {},
      albums: albumsRes && Array.isArray(albumsRes.albums) ? albumsRes.albums : [],
      playlists: playlistsRes && Array.isArray(playlistsRes.playlists) ? playlistsRes.playlists : []
    };

    const hasData = Boolean(
      payload.featured ||
      payload.trending.length > 0 ||
      payload.hot.length > 0 ||
      payload.chart.length > 0 ||
      payload.albums.length > 0 ||
      payload.playlists.length > 0
    );
    if (hasData) {
      homeFeedCache.set(cacheKey, { payload, expiresAt: Date.now() + 180000 });
    }
    return payload;
  })().finally(() => {
    homeFeedInFlight.delete(cacheKey);
  });

  homeFeedInFlight.set(cacheKey, p);
  return p;
}

async function requestHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  const requestOrigin = req.headers.origin;
  if (requestOrigin && requestOrigin !== 'null') {
    let originAllowed = false;
    try {
      const originUrl = new URL(requestOrigin);
      originAllowed = originUrl.protocol === 'file:' || originUrl.hostname === '127.0.0.1' || originUrl.hostname === 'localhost' || originUrl.hostname === '::1';
    } catch (e) {
      originAllowed = false;
    }
    if (!originAllowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'forbidden' }));
    }
  }

  const hostName = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (hostName && hostName !== '127.0.0.1' && hostName !== 'localhost' && hostName !== '::1') {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'forbidden' }));
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  if (pathname.startsWith('/api/lastfm/')) { handleLastFmRoute(req, res, pathname); return; }

  if (TOKEN_PROTECTED_ROUTES.has(parsedUrl.pathname) && !tokenMatches(req.headers['x-riff-token'])) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'forbidden' }));
  }

  if (parsedUrl.pathname === '/api/default-settings' && req.method === 'GET') {
    let defaults = {};
    try {
      if (fs.existsSync(DEFAULTS_FILE)) {
        defaults = JSON.parse(fs.readFileSync(DEFAULTS_FILE, 'utf8'));
      }
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, defaults, isOwnerEnv: false }));
  }

  if (parsedUrl.pathname === '/api/save-default-settings' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      if (res.writableEnded) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        body = '';
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'payload too large' }));
        req.resume();
      }
    });
    req.on('end', () => {
      try {
        const payload = safeJsonParse(body, {});
        const defaults = payload && typeof payload.defaults === 'object' && payload.defaults !== null ? payload.defaults : {};
        fs.writeFileSync(DEFAULTS_FILE, JSON.stringify(defaults, null, 2), 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/audio-output-info' && req.method === 'GET') {
    const info = await getSystemAudioOutputInfo();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(info));
  }

  if (parsedUrl.pathname === '/api/check-playlist-unavailable' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      if (res.writableEnded) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        body = '';
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'payload too large' }));
        req.resume();
      }
    });
    req.on('end', async () => {
      try {
        const payload = safeJsonParse(body, {});
        const tracks = Array.isArray(payload.tracks) ? payload.tracks.slice(0, 50) : [];
        const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
        const badWords = ['slowed', 'reverb', 'sped up', 'remix', 'cover'];

        const unavailableIds = [];
        let cursor = 0;

        const worker = async () => {
          while (cursor < tracks.length) {
            const t = tracks[cursor++];
            if (!t) break;
            const primArtist = norm(String(t.artist || '').split(/[,;&\/]|feat\.?|ft\.?/i)[0]);
            const tTitle = norm(t.title);
            let hasMatch = false;

            try {
              const artist = t.artist || '';
              const title = t.title || '';
              const searchUrl = 'https://api.deezer.com/search?q=' + encodeURIComponent(artist + ' ' + title) + '&limit=8';
              const resData = await httpGetJson(searchUrl, 4000);
              const items = Array.isArray(resData?.data) ? resData.data : [];

              for (const item of items) {
                if (!item) continue;
                const itemTitleNorm = norm(item.title_short || item.title);
                if (itemTitleNorm !== tTitle) continue;

                const fullItemTitleNorm = norm(item.title);
                const hasForbidden = badWords.some(w => fullItemTitleNorm.includes(w) && !tTitle.includes(w));
                if (hasForbidden) continue;

                const itemArtistNorm = norm(item.artist?.name);
                const artistMatches = itemArtistNorm && primArtist && (itemArtistNorm.includes(primArtist) || primArtist.includes(itemArtistNorm));
                if (!artistMatches) continue;

                const durationMatches = !t.duration || !item.duration || Math.abs(Number(t.duration) - Number(item.duration)) <= 6;
                if (!durationMatches) continue;

                hasMatch = true;
                break;
              }
            } catch (_) {}

            if (!hasMatch && t.id) {
              unavailableIds.push(t.id);
            }
          }
        };

        await Promise.all([worker(), worker(), worker(), worker()]);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, unavailableIds }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/devsize-memes' && req.method === 'GET') {
    let files = [];
    try {
      const dir = path.join(__dirname, '../../assets/devsize');
      if (fs.existsSync(dir)) {
        files = fs.readdirSync(dir)
          .filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f))
          .map(f => '../../assets/devsize/' + encodeURIComponent(f));
      }
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, files }));
  }

  if (parsedUrl.pathname === '/api/translate' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      const payload = safeJsonParse(body, {});
      const texts = payload.texts || payload.lines || [];
      const targetLang = payload.targetLang || payload.to || 'en';
      const apiKey = String(payload.apiKey || payload.deeplKey || '').trim();
      handleTranslate(req, res, texts, targetLang, apiKey);
    });
    return;
  }

  if (parsedUrl.pathname === '/api/i18n-batch' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      if (res.writableEnded) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        body = '';
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'payload too large' }));
        req.resume();
      }
    });
    req.on('end', async () => {
      const payload = safeJsonParse(body, {});
      const apiKey = String(payload.apiKey || payload.deeplKey || '').trim();
      const target = payload.target || payload.targetLang || payload.to || 'en';
      const texts = Array.isArray(payload.texts) ? payload.texts : [];
      const safeLang = String(target || 'en').replace(/[^a-zA-Z0-9_-]/g, '');
      const langFile = path.join(I18N_DIR, safeLang + '.json');
      let dict = {};
      try { dict = JSON.parse(fs.readFileSync(langFile, 'utf8')); } catch (_) {}
      let dictDirty = false;
      if (safeLang !== 'en') {
        for (const k of Object.keys(dict)) {
          if (dict[k] === k || i18nValueBroken(k, dict[k])) {
            delete dict[k];
            dictDirty = true;
          }
        }
      }
      Object.assign(dict, I18N_FIX[safeLang] || {});

      const missing = [];
      for (const str of texts) {
        if (typeof str === 'string' && str.trim() && !dict[str] && !missing.includes(str)) {
          missing.push(str);
        }
      }

      if (missing.length > 0) {
        let changed = false;
        if (safeLang === 'en') {
          for (const str of missing) { dict[str] = str; changed = true; }
        } else {
          const batches = [];
          for (let i = 0; i < missing.length; i += 25) {
            batches.push(missing.slice(i, i + 25));
          }
          for (let i = 0; i < batches.length; i += 3) {
            const batchChunk = batches.slice(i, i + 3);
            await Promise.all(batchChunk.map(async (batch) => {
              const joined = batch.map(s => s.replace(/\r?\n+/g, ' ')).join('\n');
              const resLines = await callDeepLTranslate(joined, safeLang, apiKey);
              if (resLines && resLines.length === batch.length) {
                for (let j = 0; j < batch.length; j++) {
                  const tr = (resLines[j] || '').trim();
                  if (tr && tr !== batch[j] && !i18nValueBroken(batch[j], tr)) {
                    dict[batch[j]] = tr;
                    changed = true;
                  }
                }
              } else if (resLines && resLines.length !== batch.length) {
                for (const s of batch) {
                  const single = await callDeepLTranslate(s.replace(/\r?\n+/g, ' '), safeLang, apiKey);
                  const tr = (single && (Array.isArray(single) ? single[0] : single) || '').trim();
                  if (tr && tr !== s && !i18nValueBroken(s, tr)) {
                    dict[s] = tr;
                    changed = true;
                  }
                }
              }
            }));
          }
          Object.assign(dict, I18N_FIX[safeLang] || {});
        }
        if (changed || dictDirty) {
          try { fs.writeFileSync(langFile, JSON.stringify(dict, null, 2), 'utf8'); } catch (_) {}
        }
      } else if (dictDirty) {
        try { fs.writeFileSync(langFile, JSON.stringify(dict, null, 2), 'utf8'); } catch (_) {}
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (safeLang !== 'en' && missing.length > 0 && !texts.some(s => dict[s] && !i18nValueBroken(s, dict[s]))) {
        return res.end(JSON.stringify({ success: false, error: 'Translation failed', translations: [] }));
      }
      res.end(JSON.stringify({ success: true, translations: texts.map(s => (dict[s] && !i18nValueBroken(s, dict[s]) ? dict[s] : '')) }));
    });
    return;
  }

  if (parsedUrl.pathname === '/api/state' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      try {
        const state = JSON.parse(body);
        currentAppState = state;
        broadcastSSE(state);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (e) {
        res.writeHead(400); res.end();
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/proxy-config' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', async () => {
      const payload = safeJsonParse(body, {});
      const enabled = Boolean(payload.enabled);
      const proxyUrl = payload.proxyUrl;
      const candidateProxy = enabled ? String(proxyUrl || '').trim() : '';
      if (candidateProxy) {
        const alive = await checkProxyAlive(candidateProxy, 1500);
        serverActiveProxy = alive ? candidateProxy : '';
      } else {
        serverActiveProxy = '';
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });
    return;
  }

  if (parsedUrl.pathname === '/api/proxy-test' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', async () => {
      const payload = safeJsonParse(body, {});
      const proxyUrl = String(payload.proxyUrl || '').trim();
      const t0 = Date.now();
      try {
        await executeYtDlp(['--no-config', '--proxy', proxyUrl, '--simulate', '--no-warnings', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'], 8000);
        const pingMs = Date.now() - t0;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, pingMs }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/lyrics-stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    sseClients.add(res);
    res.write(`data: ${JSON.stringify(currentAppState)}\n\n`);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (parsedUrl.pathname === '/api/download') {
    const trackUrl = parsedUrl.query.url || '';
    const trackId = parsedUrl.query.id || '';
    const streamUrl = parsedUrl.query.streamUrl || '';
    const title = parsedUrl.query.title || '';
    const artist = parsedUrl.query.artist || '';
    const format = parsedUrl.query.format || 'mp3';
    const quality = parsedUrl.query.quality || '0';
    const raw = parsedUrl.query.raw === '1' || parsedUrl.query.raw === 'true';
    let start = null;
    if (parsedUrl.query.start !== undefined && parsedUrl.query.start !== '') {
      const n = parseFloat(parsedUrl.query.start);
      if (!isNaN(n)) start = Math.max(0, n);
    }
    let end = null;
    if (parsedUrl.query.end !== undefined && parsedUrl.query.end !== '') {
      const n = parseFloat(parsedUrl.query.end);
      if (!isNaN(n)) end = Math.max(0, n);
    }
    return handleDownload(req, res, trackUrl, title, artist, format, quality, start, end, raw, trackId, streamUrl);
  }

  if (parsedUrl.pathname === '/api/tmp-file') {
    return handleTmpFile(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/encode' && req.method === 'POST') {
    return handleEncode(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/brand-icon') {
    return handleBrandIcon(req, res, parsedUrl.query.name || '');
  }

  if (parsedUrl.pathname === '/api/spotify-import') {
    const spotifyUrl = parsedUrl.query.url || '';
    return handleSpotifyImport(req, res, spotifyUrl);
  }

  if (parsedUrl.pathname === '/api/spotify-embed-entity') {
    const rawUrl = String(parsedUrl.query.url || '').trim();
    const m = rawUrl.match(/(?:https?:\/\/)?open\.spotify\.com\/(?:embed\/)?(album|track)\/([a-zA-Z0-9]{22})/i);
    if (!m) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid Spotify album or track URL' }));
    }
    try {
      const entity = await fetchSpotifyPublicEmbedEntity(m[1].toLowerCase(), m[2]);
      if (!entity) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Spotify item not found' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, ...entity }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: err.message || 'Spotify embed failed' }));
    }
  }

  if (parsedUrl.pathname === '/api/apple-import') {
    const appleUrl = parsedUrl.query.url || '';
    return handleAppleImport(req, res, appleUrl);
  }

  if (parsedUrl.pathname === '/api/yandex-import') {
    const yandexUrl = parsedUrl.query.url || '';
    return handleYandexImport(req, res, yandexUrl);
  }

  if (parsedUrl.pathname === '/api/playlist-import') {
    const playlistUrl = parsedUrl.query.url || '';
    return handlePlaylistImport(req, res, playlistUrl);
  }

  if (parsedUrl.pathname === '/api/tiktok-import') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
      req.on('end', () => {
        const payload = safeJsonParse(body, {});
        const inputUrl = payload.url || parsedUrl.query.url || '';
        return handleTikTokImport(req, res, inputUrl);
      });
      return;
    }
    const inputUrl = parsedUrl.query.url || '';
    return handleTikTokImport(req, res, inputUrl);
  }

  if (parsedUrl.pathname === '/api/vk-import') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
      req.on('end', () => {
        const payload = safeJsonParse(body, {});
        return handleVkImport(req, res, payload);
      });
      return;
    }
    const payload = { url: parsedUrl.query.url || '', text: parsedUrl.query.text || '' };
    return handleVkImport(req, res, payload);
  }

  if (parsedUrl.pathname === '/api/track-cover') {
    const artist = (parsedUrl.query && parsedUrl.query.artist) || '';
    const title = (parsedUrl.query && parsedUrl.query.title) || '';
    const cover = await fetchTrackCoverUrl(artist, title);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: !!cover, cover: cover || '' }));
  }

  if (parsedUrl.pathname === '/api/track-credits') {
    const artist = (parsedUrl.query && parsedUrl.query.artist) || '';
    const title = (parsedUrl.query && parsedUrl.query.title) || '';
    const credits = await fetchTrackCredits(artist, title);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, credits }));
  }

  if (parsedUrl.pathname === '/api/albums/search') {
    return handleAlbumSearch(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/playlists/search') {
    return handlePlaylistSearch(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/albums/tracks' || parsedUrl.pathname === '/api/album' || parsedUrl.pathname === '/api/album-tracks') {
    return handleAlbumTracks(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/hot') {
    return handleHotPicks(req, res, parsedUrl);
  }

  if (parsedUrl.pathname === '/api/spotify-auth-start') {
    loadSpotifyAuth();
    spotifyAuthLoaded = true;
    const clientId = parsedUrl.query.clientId || '';
    if (!/^[a-f0-9]{32}$/i.test(clientId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid Client ID' }));
    }
    try {
      await ensureSpotifyCallbackServer();
    } catch (err) {
      const msg = (err && err.code === 'EADDRINUSE')
        ? 'Port 43819 dipakai aplikasi lain'
        : `Port ${SPOTIFY_CALLBACK_PORT} gagal dibuka (${err && err.message ? err.message : 'error'})`;
      res.writeHead(err && err.code === 'EADDRINUSE' ? 409 : 500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: msg }));
    }
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    spotifyAuth = { verifier, state, clientId, token: '', refreshToken: '', expiresAt: 0 };
    spotifyAuthError = '';
    const redirectUri = getSpotifyRedirectUri();
    const authUrl = `https://accounts.spotify.com/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&scope=${encodeURIComponent(SPOTIFY_SCOPES)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&code_challenge_method=S256&code_challenge=${encodeURIComponent(challenge)}`;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, url: authUrl, redirectUri }));
  }

  if (parsedUrl.pathname === '/api/spotify-callback') {
    return handleSpotifyCallbackRequest(req, res, parsedUrl.query || {});
  }

  if (parsedUrl.pathname === '/api/spotify-status') {
    loadSpotifyAuth();
    if (spotifyAuth.refreshToken) {
      try { await getSpotifyAccessToken(); }
      catch (e) { spotifyAuthError = e.message; }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ connected: Boolean(spotifyAuth.token && (!spotifyAuth.expiresAt || Date.now() < spotifyAuth.expiresAt)), error: spotifyAuthError }));
  }

  if (parsedUrl.pathname === '/api/spotify-logout') {
    try { clearStoredSpotifyAuth(); }
    catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Could not remove saved Spotify login' }));
    }
    spotifyAuth = { verifier: '', state: '', clientId: '', token: '', refreshToken: '', expiresAt: 0 };
    spotifyAuthError = '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  if (parsedUrl.pathname === '/api/spotify-library') {
    return handleSpotifyLibrary(req, res, parsedUrl.query);
  }

  if (parsedUrl.pathname === '/api/search-suggest') {
    const q = parsedUrl.query.q || '';
    const platform = parsedUrl.query.platform || 'rifflibrary';
    const region = parsedUrl.query.region || 'id';
    const data = await searchSuggest.fetchSearchSuggestions(q, {
      platform,
      region,
      soundCloudSearchFn: (queryStr, lim) => fetchSoundCloudSearch(queryStr, lim)
    });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(data));
  }

  if (parsedUrl.pathname === '/api/search') {
    const q = parsedUrl.query.q || '';
    const platform = parsedUrl.query.platform || 'ytmusic';
    const limit = parseInt(parsedUrl.query.limit || '12', 10);
    const offset = parseInt(parsedUrl.query.offset || '0', 10);
    return handleSearch(req, res, q, platform, limit, offset);
  }

  if (parsedUrl.pathname === '/api/vibe' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      const payload = safeJsonParse(body, {});
      handleVibeRecommendations(req, res, payload);
    });
    return;
  }

  if (parsedUrl.pathname === '/api/net-check') {
    const online = await checkNetConnectivity();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ online: Boolean(online) }));
  }

  if (parsedUrl.pathname === '/api/home-feed' && req.method === 'GET') {
    const region = String((parsedUrl.query && parsedUrl.query.region) || 'us').toLowerCase();
    const forceRefresh = Boolean(parsedUrl.query && (parsedUrl.query.refresh === '1' || parsedUrl.query.refresh === 'true'));
    try {
      const data = await buildHomeFeed(region, forceRefresh);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: err.message }));
    }
  }

  if (parsedUrl.pathname === '/api/trending') {
    return handleTrending(req, res);
  }

  if (parsedUrl.pathname === '/api/top-chart') {
    return handleTopChart(req, res);
  }

  if (parsedUrl.pathname === '/api/youtube-account-info') {
    if (!hasYtLoginCookies() && process.versions && process.versions.electron) {
      try {
        const { session } = require('electron');
        if (session && session.defaultSession) {
          await exportSessionCookiesToYtFile(session.defaultSession);
        }
      } catch (_) {}
    }
    const loggedIn = hasYtLoginCookies();
    const user = loggedIn ? await fetchYoutubeAccountProfileFromCookies() : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, loggedIn, user }));
  }

  if (parsedUrl.pathname === '/api/yt-cookies-from-browser' && req.method === 'POST') {
    const browsers = ['firefox', 'edge', 'chrome', 'brave', 'opera', 'vivaldi', 'chromium'];
    let importedBrowser = '';
    for (const br of browsers) {
      const tmpCookiePath = path.join(DATA_DIR, `.yt-browser-${br}-${Date.now()}.txt`);
      try {
        await executeYtDlp([
          '--cookies-from-browser', br,
          '--cookies', tmpCookiePath,
          '--skip-download',
          '--no-warnings',
          '--playlist-items', '0',
          'https://www.youtube.com'
        ], 12000, { noCookies: true, quiet: true });
      } catch (_) {}
      try {
        if (fs.existsSync(tmpCookiePath)) {
          const txt = fs.readFileSync(tmpCookiePath, 'utf8');
          if (cookieJarHasYtLogin(txt)) {
            fs.copyFileSync(tmpCookiePath, YT_COOKIES_FILE);
            try { fs.unlinkSync(tmpCookiePath); } catch (_) {}
            ytCookieCache = { mtime: -1, valid: false };
            importedBrowser = br;
            if (process.versions && process.versions.electron) {
              try {
                const { session } = require('electron');
                if (session && session.defaultSession) {
                  for (const line of txt.split('\n')) {
                    const trimmed = line.trim();
                    if (!trimmed || trimmed.startsWith('#')) continue;
                    const parts = trimmed.split('\t');
                    if (parts.length >= 7 && (parts[0].includes('youtube.com') || parts[0].includes('google.com'))) {
                      const cleanDom = parts[0].replace(/^\./, '');
                      const isSec = parts[3] === 'TRUE';
                      await session.defaultSession.cookies.set({
                        url: `${isSec ? 'https' : 'http'}://${cleanDom}${parts[2] || '/'}`,
                        domain: parts[0],
                        path: parts[2] || '/',
                        secure: isSec,
                        expirationDate: parseInt(parts[4], 10) || (Math.floor(Date.now() / 1000) + 31536000),
                        name: parts[5],
                        value: parts[6]
                      }).catch(() => {});
                    }
                  }
                }
              } catch (_) {}
            }
            break;
          }
          try { fs.unlinkSync(tmpCookiePath); } catch (_) {}
        }
      } catch (_) {}
    }
    const loggedIn = hasYtLoginCookies();
    const user = loggedIn ? await fetchYoutubeAccountProfileFromCookies() : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: Boolean(importedBrowser && loggedIn),
      loggedIn,
      browser: importedBrowser,
      user,
      error: importedBrowser ? '' : 'No active YouTube session found in system browsers (try Firefox, Edge, Brave, or Chrome)'
    }));
  }

  if (parsedUrl.pathname === '/api/artist') {
    const name = parsedUrl.query.name || '';
    const hintTrack = parsedUrl.query.hintTrack || '';
    if (!name) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing artist name' }));
    }
    const info = await fetchArtistInfo(name, hintTrack);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, artist: info }));
  }

  if (parsedUrl.pathname === '/api/prefetch') {
    const trackUrl = parsedUrl.query.url || '';
    const trackId = parsedUrl.query.id || '';
    const platform = parsedUrl.query.platform || 'ytmusic';
    prefetchTrack(trackUrl, trackId, platform);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  if (parsedUrl.pathname === '/api/check-cache') {
    const trackId = parsedUrl.query.id || '';
    const qTitle = parsedUrl.query.title || '';
    const qArtist = parsedUrl.query.artist || '';
    const cleanId = cleanTrackId(trackId);
    let cachedFile = cleanId ? await findCachedFile(cleanId) : null;
    if (!cachedFile && (qTitle || qArtist)) {
      cachedFile = findCachedFileByMeta(qTitle, qArtist);
    }
    const cachedId = cachedFile ? path.basename(cachedFile, path.extname(cachedFile)) : cleanId;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ 
      cached: !!cachedFile,
      cachedId,
      streamUrl: cachedFile ? `http://127.0.0.1:${ACTIVE_PORT}/api/local-track?id=${encodeURIComponent(cachedId)}` : null 
    }));
  }

  if (parsedUrl.pathname === '/api/offline-status' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      if (res.writableEnded) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        body = '';
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'payload too large' }));
        req.resume();
      }
    });
    req.on('end', async () => {
      if (res.writableEnded) return;
      try {
        const payload = JSON.parse(body || '{}');
        const list = Array.isArray(payload.tracks) ? payload.tracks.slice(0, 500) : [];
        const status = {};
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const key = String(item.key || item.id || '').trim();
          if (!key) continue;
          const cleanId = cleanTrackId(item.id || '');
          let fp = cleanId ? await findCachedFile(cleanId) : null;
          let resolvedId = '';
          if (!fp && item.title) {
            const saved = getSavedTrackSource(item.artist || '', item.title || '', {
              platform: item.platform || 'ytmusic',
              cleanId,
              duration: Number(item.duration) || 0
            });
            if (saved && saved.resolvedId && !isPoisonedSavedSource(saved, item.platform, item.title, item.artist)) {
              fp = await findCachedFile(saved.resolvedId);
              if (fp) resolvedId = saved.resolvedId;
            }
          }
          if (!fp && item.title) {
            const dlName = await findDownloadedFile(item.title, item.artist || '').catch(() => null);
            if (dlName) fp = dlName;
          }
          status[key] = {
            offline: Boolean(fp),
            cachedId: resolvedId || (fp && typeof fp === 'string' ? path.basename(fp, path.extname(fp)) : '')
          };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, status }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err?.message || 'invalid payload' }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/offline-download-track' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      if (res.writableEnded) return;
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        body = '';
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'payload too large' }));
        req.resume();
      }
    });
    req.on('end', async () => {
      if (res.writableEnded) return;
      try {
        const payload = JSON.parse(body || '{}');
        const tr = payload.track || {};
        const cleanId = cleanTrackId(tr.id || '');
        const existingFp = cleanId ? await findCachedFile(cleanId) : null;
        if (existingFp) {
          saveTrackMetadata(cleanId, { explicitOffline: true });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, alreadyOffline: true, cachedId: cleanId }));
        }

        const streamResult = await new Promise((resolve) => {
          let rawBody = '';
          let statusCode = 500;
          const fakeReq = {
            url: '/api/stream-info?quality=high',
            headers: {},
            once: () => {}
          };
          const fakeRes = {
            writableEnded: false,
            once: () => {},
            writeHead(code) { statusCode = code; },
            end(chunk) {
              if (chunk) rawBody += String(chunk);
              this.writableEnded = true;
              try {
                resolve({ statusCode, data: JSON.parse(rawBody || '{}') });
              } catch (_) {
                resolve({ statusCode, data: {} });
              }
            }
          };
          handleStreamInfo(
            fakeReq,
            fakeRes,
            tr.url || '',
            tr.id || '',
            tr.platform || 'ytmusic',
            tr.title || '',
            tr.artist || '',
            Number(tr.duration) || 0,
            tr.thumbnail || tr.cover || '',
            26
          ).catch(() => {
            if (!fakeRes.writableEnded) resolve({ statusCode: 500, data: {} });
          });
        });

        const info = streamResult.data || {};
        if (!info.success || !info.streamUrl) {
          res.writeHead(422, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: info.error || 'Gagal resolusi audio' }));
        }

        const resolvedId = cleanTrackId(info.resolvedId || info.sourceMeta?.id || cleanId);
        if (!info.isLocal) {
          await cacheResolvedStreamToDisk(
            info.streamUrl,
            cleanId || resolvedId,
            resolvedId || cleanId,
            info.sourceMeta?.platform || tr.platform || 'ytmusic',
            {
              title: tr.title || '',
              artist: tr.artist || '',
              duration: Number(tr.duration) || 0,
              thumbnail: tr.thumbnail || tr.cover || '',
              quality: 'high',
              explicitOffline: true,
              sourceMeta: info.sourceMeta || null
            }
          );
        }

        const waitStart = Date.now();
        while ((downloadingSet.has(cleanId) || downloadingSet.has(resolvedId)) && Date.now() - waitStart < 15000) {
          await new Promise(r => setTimeout(r, 250));
        }

        const finalFp = (cleanId && await findCachedFile(cleanId)) || (resolvedId && await findCachedFile(resolvedId));
        const finalCachedId = finalFp ? path.basename(finalFp, path.extname(finalFp)) : (resolvedId || cleanId);
        if (finalFp) {
          if (finalCachedId) saveTrackMetadata(finalCachedId, { explicitOffline: true });
          if (cleanId && cleanId !== finalCachedId) saveTrackMetadata(cleanId, { explicitOffline: true });
        }
        res.writeHead(finalFp ? 200 : 500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: Boolean(finalFp),
          cachedId: finalCachedId,
          error: finalFp ? undefined : 'Gagal menyimpan file cache ke disk'
        }));
      } catch (err) {
        if (!res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err?.message || 'offline download failed' }));
        }
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/tools-status' || parsedUrl.pathname === '/api/tools/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(require('./tools').toolsStatus()));
  }

  if (parsedUrl.pathname === '/api/tools-install' || parsedUrl.pathname === '/api/tools/install') {
    require('./tools').ensureTools().catch(() => {});
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ started: true }));
  }

  if (parsedUrl.pathname === '/api/stream-info') {
    const trackUrl = parsedUrl.query.url || '';
    const trackId = parsedUrl.query.id || '';
    const platform = parsedUrl.query.platform || 'ytmusic';
    const title = parsedUrl.query.title || '';
    const artist = parsedUrl.query.artist || '';
    const duration = parsedUrl.query.duration || 0;
    const thumbnail = parsedUrl.query.thumbnail || '';
    const rawTimeout = parseInt(parsedUrl.query.timeout, 10);
    const timeoutSec = isNaN(rawTimeout) ? 20 : Math.max(5, Math.min(30, rawTimeout));
    return handleStreamInfo(req, res, trackUrl, trackId, platform, title, artist, duration, thumbnail, timeoutSec);
  }

  if (parsedUrl.pathname === '/api/local-track') {
    const trackId = parsedUrl.query.id || '';
    return handleLocalTrack(req, res, trackId);
  }

  if (parsedUrl.pathname === '/api/downloaded-track') {
    const name = parsedUrl.query.name || '';
    return handleDownloadedTrack(req, res, name);
  }

  if (parsedUrl.pathname === '/api/library-add' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const items = Array.isArray(payload.items) ? payload.items : [];
        const fileRegex = /^local_[a-f0-9]{12}\.[a-z0-9]+$/;
        let addedCount = 0;
        for (const item of items) {
          if (!item || !item.id || !item.file) continue;
          if (!fileRegex.test(item.file)) continue;
          const fullPath = path.join(LIBRARY_DIR, item.file);
          if (!fs.existsSync(fullPath)) continue;

          let rawName = (item.name || '').trim();
          let cleanName = rawName.replace(/^\d+(?:[.\s-]+)\s*/, '').trim() || rawName || 'Untitled';

          const dashIdx = cleanName.indexOf(' - ');
          let artist = 'Unknown artist';
          let title = cleanName;
          if (dashIdx !== -1) {
            artist = cleanName.slice(0, dashIdx).trim() || 'Unknown artist';
            title = cleanName.slice(dashIdx + 3).trim() || cleanName;
          }

          libraryIndex[item.id] = {
            id: item.id,
            file: item.file,
            ext: item.ext || path.extname(item.file).slice(1).toLowerCase(),
            title: title,
            artist: artist,
            duration: 0,
            addedAt: Date.now()
          };
          addedCount++;
        }
        saveLibraryIndex();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, count: addedCount }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/library-update' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const { id, duration } = payload;
        if (id && libraryIndex[id] && typeof duration === 'number' && !isNaN(duration)) {
          libraryIndex[id].duration = duration;
          saveLibraryIndex();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/library') {
    const list = Object.values(libraryIndex)
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
      .map(item => ({
        id: item.id,
        platform: 'local',
        title: item.title,
        artist: item.artist,
        duration: Number(item.duration) || 0,
        thumbnail: ''
      }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(list));
  }

  if (parsedUrl.pathname === '/api/library-file') {
    const trackId = parsedUrl.query.id || '';
    return handleLibraryFile(req, res, trackId);
  }

  if (parsedUrl.pathname === '/api/library-remove' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        if (payload.clearAll) {
          try {
            if (fs.existsSync(LIBRARY_DIR)) {
              const files = fs.readdirSync(LIBRARY_DIR);
              for (const f of files) {
                try { fs.unlinkSync(path.join(LIBRARY_DIR, f)); } catch (e) {}
              }
            }
          } catch (e) {}
          libraryIndex = {};
          saveLibraryIndex();
        } else if (Array.isArray(payload.ids)) {
          for (const id of payload.ids) {
            if (id && libraryIndex[id]) {
              const item = libraryIndex[id];
              if (item.file) {
                const fullPath = path.join(LIBRARY_DIR, item.file);
                try {
                  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
                } catch (e) {}
              }
              delete libraryIndex[id];
            }
          }
          saveLibraryIndex();
        } else {
          const id = payload.id || parsedUrl.query.id || '';
          if (id && libraryIndex[id]) {
            const item = libraryIndex[id];
            if (item.file) {
              const fullPath = path.join(LIBRARY_DIR, item.file);
              try {
                if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
              } catch (e) {}
            }
            delete libraryIndex[id];
            saveLibraryIndex();
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/api/image-proxy') {
    const target = parsedUrl.query.url || '';
    if (!/^https?:\/\//i.test(target)) {
      res.writeHead(400);
      return res.end();
    }
    const key = crypto.createHash('sha1').update(target).digest('hex');
    const cachePath = path.join(THUMBNAILS_DIR, `proxy-${key}.img`);
    let buffer = null;
    try {
      if (fs.existsSync(cachePath)) buffer = await fs.promises.readFile(cachePath);
    } catch (e) {}
    let host = '';
    try { host = new URL(target).hostname; } catch (e) {}
    const hostDead = !!host && (thumbHostFails.get(host) || 0) > Date.now();
    if (!buffer && !hostDead) {
      try {
        const r = await fetch(target, {
          signal: AbortSignal.timeout(6000),
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' }
        });
        if (!r.ok) throw new Error(String(r.status));
        const data = Buffer.from(await r.arrayBuffer());
        if (data.length < 500) throw new Error('empty image');
        buffer = data;
        fs.promises.writeFile(cachePath, data).catch(() => {});
      } catch (e) {
        if (host) thumbHostFails.set(host, Date.now() + 600000);
      }
    }
    if (!buffer && parsedUrl.query.artist && parsedUrl.query.title) {
      const alt = await lookupCoverArt(parsedUrl.query.artist, parsedUrl.query.title);
      if (alt) {
        try { buffer = await fs.promises.readFile(alt); } catch (e) {}
      }
    }
    if (!buffer) {
      res.writeHead(302, { Location: target });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': imageContentType(buffer), 'Cache-Control': 'public, max-age=31536000' });
    return res.end(buffer);
  }

  if (parsedUrl.pathname === '/api/local-thumbnail') {
    const trackId = parsedUrl.query.id || '';
    const cleanId = cleanTrackId(trackId);
    const thumbPath = path.join(THUMBNAILS_DIR, `${cleanId}.jpg`);
    if (fs.existsSync(thumbPath)) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000' });
      return streamFileToResponse(fs.createReadStream(thumbPath), res);
    }
    res.writeHead(404);
    return res.end('Thumbnail not cached');
  }

  if (parsedUrl.pathname === '/api/offline-library') {
    const tracks = [];
    let totalBytes = 0;
    try {
      const files = await fs.promises.readdir(CACHE_DIR);
      const audioExtRegex = /\.(opus|webm|m4a|mp3)$/i;
      for (const file of files) {
        if (audioExtRegex.test(file) && !file.includes('.temp.')) {
          const cleanId = file.replace(audioExtRegex, '');
          const stat = await fs.promises.stat(path.join(CACHE_DIR, file));
          totalBytes += stat.size;
          const meta = trackMetadataIndex[cleanId] || {};
          tracks.push({
            id: meta.id || cleanId,
            cleanId: cleanId,
            title: meta.title || cleanId,
            artist: meta.artist || 'Unknown artist',
            duration: meta.duration || 0,
            thumbnail: meta.thumbnail || '',
            localThumbnail: fs.existsSync(path.join(THUMBNAILS_DIR, `${cleanId}.jpg`)) ? `http://127.0.0.1:${ACTIVE_PORT}/api/local-thumbnail?id=${cleanId}` : (meta.thumbnail || ''),
            platform: meta.platform || 'youtube',
            fileSize: stat.size,
            lastPlayed: meta.lastPlayed || stat.mtimeMs,
            analysis: meta.analysis || null
          });
        }
      }
    } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, count: tracks.length, totalBytes, tracks }));
  }

  if (parsedUrl.pathname === '/api/track-analysis') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { if (res.writableEnded) return; body += chunk; if (body.length > MAX_BODY_BYTES) { body = ''; req.removeAllListeners('data'); req.removeAllListeners('end'); res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: 'payload too large' })); req.resume(); } });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body || '{}');
          const cleanId = cleanTrackId(payload.id || '');
          if (cleanId && payload.analysis) {
            saveTrackMetadata(cleanId, { analysis: payload.analysis });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }
    const cleanId = cleanTrackId(parsedUrl.query.id || '');
    const meta = trackMetadataIndex[cleanId] || {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, analysis: meta.analysis || null }));
  }

  if (parsedUrl.pathname === '/api/save-track-source' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (body.length < MAX_BODY_BYTES) body += chunk; });
    req.on('end', async () => {
      const payload = safeJsonParse(body, {});
      if (payload.artist || payload.title || payload.cleanId) {
        const isManual = payload.userSelected !== false;
        await evictAllCachesForTrack({
          cleanId: payload.cleanId || '',
          prevId: payload.prevId || '',
          artist: payload.artist || '',
          title: payload.title || '',
          origPlatform: payload.origPlatform || '',
          deleteSavedSource: false
        });
        const srcMeta = payload.sourceMeta ? { ...payload.sourceMeta, userSelected: isManual } : null;
        const srcData = {
          resolvedId: payload.resolvedId || '',
          url: payload.url || '',
          platform: payload.platform || 'ytmusic',
          userSelected: isManual,
          sourceMeta: srcMeta
        };
        saveTrackSource(payload.artist || '', payload.title || '', srcData, {
          platform: payload.origPlatform || payload.platform || 'spotify',
          cleanId: payload.cleanId || '',
          duration: Number(payload.duration) || 0,
          forceOverwriteUserPin: true
        });
      }
      try { streamUrlCache.clear(); } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });
    return;
  }

  if (parsedUrl.pathname === '/api/reset-track-source' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { if (body.length < MAX_BODY_BYTES) body += chunk; });
    req.on('end', async () => {
      const payload = safeJsonParse(body, {});
      await evictAllCachesForTrack({
        cleanId: payload.cleanId || payload.id || '',
        prevId: payload.prevId || '',
        artist: payload.artist || '',
        title: payload.title || '',
        origPlatform: payload.origPlatform || payload.platform || '',
        deleteSavedSource: true
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });
    return;
  }

  if (parsedUrl.pathname === '/api/offline-delete' && req.method === 'POST') {
    const trackId = parsedUrl.query.id || '';
    const qTitle = parsedUrl.query.title || '';
    const qArtist = parsedUrl.query.artist || '';
    const cleanId = cleanTrackId(trackId);
    await evictAllCachesForTrack({
      cleanId,
      prevId: trackId,
      artist: qArtist,
      title: qTitle,
      origPlatform: parsedUrl.query.platform || '',
      deleteSavedSource: true
    });
    const thumbPath = cleanId ? path.join(THUMBNAILS_DIR, `${cleanId}.jpg`) : null;
    try { if (thumbPath && fs.existsSync(thumbPath)) await fs.promises.unlink(thumbPath); } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  if (parsedUrl.pathname === '/api/clear-offline-library' && req.method === 'POST') {
    try {
      const files = await fs.promises.readdir(CACHE_DIR);
      const audioExtRegex = /\.(opus|webm|m4a|mp3)$/i;
      for (const file of files) {
        if (audioExtRegex.test(file)) {
          try { await fs.promises.unlink(path.join(CACHE_DIR, file)); } catch (e) {}
        }
      }
      const thumbFiles = await fs.promises.readdir(THUMBNAILS_DIR);
      for (const file of thumbFiles) {
        try { await fs.promises.unlink(path.join(THUMBNAILS_DIR, file)); } catch (e) {}
      }
      trackMetadataIndex = {};
      try { fs.writeFileSync(METADATA_PATH, '{}', 'utf-8'); } catch (e) {}
    } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  if (parsedUrl.pathname === '/api/audio-proxy') {
    const targetUrl = parsedUrl.query.url || '';
    return handleAudioProxy(req, res, targetUrl);
  }

  if (parsedUrl.pathname === '/api/save-custom-lyrics' && req.method === 'POST') {
    const title = parsedUrl.query.title || '';
    const artist = parsedUrl.query.artist || '';
    return handleSaveCustomLyrics(req, res, title, artist);
  }

  if (parsedUrl.pathname === '/api/lyrics-words') {
    const title = parsedUrl.query.title || '';
    const artist = parsedUrl.query.artist || '';
    const duration = parseFloat(parsedUrl.query.duration) || 0;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    try {
      const lines = await fetchNetEaseWords(title, artist, duration);
      if (lines && lines.length > 0) {
        res.writeHead(200);
        return res.end(JSON.stringify({ success: true, lines: lines }));
      }
    } catch (_) {}
    res.writeHead(200);
    return res.end(JSON.stringify({ success: false, lines: [] }));
  }

  // In-app Smart TV / Chromecast / DLNA Cast & Windows Bluetooth Pairing endpoints
  const readJsonBody = () => new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });

  if (parsedUrl.pathname === '/api/cast/discover' && req.method === 'GET') {
    const out = await castManager.discoverDevices(2500).catch((e) => ({ ok: false, error: e.message, devices: [] }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/cast/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(castManager.getStatus()));
  }

  if (parsedUrl.pathname === '/api/cast/connect' && req.method === 'POST') {
    const body = await readJsonBody();
    const out = await castManager.connectAndCast(Object.assign({}, body, { serverToken: getServerToken() }))
      .catch((e) => ({ ok: false, error: e.message }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/cast/control' && req.method === 'POST') {
    const body = await readJsonBody();
    const out = await castManager.controlCast(Object.assign({}, body, { serverToken: getServerToken() }))
      .catch((e) => ({ ok: false, error: e.message }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/bt/devices' && req.method === 'GET') {
    const out = await btManager.listPairedDevices().catch((e) => ({ ok: false, error: e.message, devices: [] }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/bt/scan' && req.method === 'GET') {
    const sec = parseInt(parsedUrl.query.sec || '5', 10) || 5;
    const out = await btManager.scanNearbyDevices(sec).catch((e) => ({ ok: false, error: e.message, devices: [] }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/bt/pair' && req.method === 'POST') {
    const body = await readJsonBody();
    const out = await btManager.pairDevice(body.id).catch((e) => ({ ok: false, error: e.message }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/bt/connect' && req.method === 'POST') {
    const body = await readJsonBody();
    const out = await btManager.connectAudioDevice(body.id).catch((e) => ({ ok: false, error: e.message }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(out));
  }

  if (parsedUrl.pathname === '/api/lyrics-options') {
    const title = String(parsedUrl.query.title || '');
    const artist = String(parsedUrl.query.artist || '');
    const fallbackArtist = String(parsedUrl.query.fallbackArtist || '');
    const videoId = String(parsedUrl.query.videoId || '');
    const duration = parseFloat(parsedUrl.query.duration) || 0;
    return handleLyricsOptions(res, title, artist, duration, fallbackArtist, videoId);
  }

  if (parsedUrl.pathname === '/api/lyrics-align' && req.method === 'POST') {
    return handleLyricsAlign(req, res);
  }

  if (parsedUrl.pathname === '/api/audio-options') {
    const title = String(parsedUrl.query.title || '');
    const artist = String(parsedUrl.query.artist || '');
    const duration = parseFloat(parsedUrl.query.duration) || 0;
    const trackId = String(parsedUrl.query.trackId || parsedUrl.query.id || '');
    return handleAudioOptions(res, title, artist, duration, trackId);
  }

  if (parsedUrl.pathname === '/api/lyrics') {
    const title = parsedUrl.query.title || '';
    const artist = parsedUrl.query.artist || '';
    const fallbackArtist = parsedUrl.query.fallbackArtist || '';
    const videoId = String(parsedUrl.query.videoId || '');
    const allowOnline = parsedUrl.query.online !== '0';
    const source = parsedUrl.query.source || 'auto';
    const duration = parseFloat(parsedUrl.query.duration) || 0;
    return handleLyrics(req, res, title, artist, allowOnline, source, duration, fallbackArtist, videoId);
  }

  res.writeHead(404);
  res.end('Not found');
}

function startServer(port = PORT) {
  getYtVisitorData().catch(() => {});
  refreshSoundCloudClientId(true).catch(() => {});
  if (server.listening) {
    const address = server.address();
    return Promise.resolve(address && typeof address === 'object' ? address.port : port);
  }
  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      ACTIVE_PORT = p;
      try { logger.log('info', `server.js build fix9 listening on ${p} (ACTIVE_PORT)`); } catch (_) {}
      console.log(`devsize internal server running on http://127.0.0.1:${p}`);
      require('./tools').updateYtDlpIfManaged().catch(() => {});
      resolve(p);
    }).on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', () => {
          const p = server.address().port;
          ACTIVE_PORT = p;
          try { logger.log('warn', `server.js build fix9: port ${PORT} busy, fallback to ${p}`); } catch (_) {}
          console.log(`devsize internal server running on fallback port http://127.0.0.1:${p}`);
          require('./tools').updateYtDlpIfManaged().catch(() => {});
          resolve(p);
        });
      } else {
        reject(err);
      }
    });
  });
}

function stopServer() {
  castManager.shutdown().catch(() => {});
  if (spotifyCallbackServer && spotifyCallbackServer.listening) {
    try { spotifyCallbackServer.close(); } catch (_) {}
  }
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

module.exports = { startServer, stopServer, PORT, getServerToken, fetchLyricsDirect, fetchLrcLib, fetchGeniusLyrics, fetchNetEaseWords, fetchKugouLyrics, fetchMusixmatchLyrics, fetchNeteaseLyrics, fetchSoundCloudSearch, ytmusicSearch, parseYrc, cleanSearchResults, scoreSearchTrackRelevance, describeStreamQualityMeta, foldHomoglyphs, hasWrongScriptLyrics, isBadFallbackCandidateTitle, scoreImportedCandidate, normalizeLyricMeta, normalizeBaseLyricTitle, isStrictLyricMatch, isDurationMismatchedSyncedLyrics, pickBestLrcLibCandidate, extractSpeedVariantKind };

if (require.main === module) {
  startServer();
}