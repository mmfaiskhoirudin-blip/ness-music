'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServerContext } = require('../src/server/context');
const { createLastfmTranslateRoutes } = require('../src/server/routes/lastfm-translate');
const { createSpotifyOAuthRoutes } = require('../src/server/routes/spotify-oauth');
const { createDownloadEncodeRoutes } = require('../src/server/routes/download-encode');
const { createDiscoveryRoutes } = require('../src/server/routes/discovery');
const { createImportersRoutes } = require('../src/server/routes/importers');
const { createLyricsServiceRoutes } = require('../src/server/routes/lyrics-service');

test('createServerContext provides live getters and default fallbacks', () => {
  let port = 38479;
  let invalidated = 0;
  const ctx = createServerContext({
    PORT: 38479,
    getActivePort: () => port,
    invalidateDownloadsIndex: () => { invalidated++; }
  });
  assert.equal(ctx.getActivePort(), 38479);
  port = 41234;
  assert.equal(ctx.getActivePort(), 41234);
  ctx.invalidateDownloadsIndex();
  assert.equal(invalidated, 1);

  const defaultsCtx = createServerContext({});
  assert.equal(defaultsCtx.getActivePort(), 38479);
  assert.equal(typeof defaultsCtx.getServerToken, 'function');
  assert.equal(typeof defaultsCtx.invalidateDownloadsIndex, 'function');
});

test('all 6 extracted route modules instantiate cleanly with mock context and expose expected handlers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ness-route-contract-'));
  try {
    const mockCtx = createServerContext({
      PORT: 38479,
      SERVER_TOKEN: 'test-token',
      DATA_DIR: tmpDir,
      CACHE_DIR: tmpDir,
      THUMBNAILS_DIR: tmpDir,
      LIBRARY_DIR: tmpDir,
      CUSTOM_LYRICS_DIR: tmpDir,
      LYRICS_DIR: tmpDir,
      MAX_BODY_BYTES: 1024 * 1024,
      downloadInFlight: new Map(),
      lyricsCache: new Map(),
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' }),
      logger: { log: () => {} }
    });

    const lastfm = createLastfmTranslateRoutes(mockCtx);
    assert.equal(typeof lastfm.DEFAULT_LFM_KEY, 'string');
    assert.equal(typeof lastfm.callDeepLTranslate, 'function');
    assert.equal(typeof lastfm.handleTranslate, 'function');
    assert.equal(typeof lastfm.handleLastFmRoute, 'function');

    const spotify = createSpotifyOAuthRoutes(mockCtx);
    for (const fn of [
      'getSpotifyAuth', 'loadSpotifyAuth', 'clearStoredSpotifyAuth',
      'getSpotifyRedirectUri', 'ensureSpotifyCallbackServer', 'closeSpotifyCallbackServer',
      'handleSpotifyCallbackRequest', 'getSpotifyAccessToken', 'spotifyGetWithRetry',
      'handleSpotifyLibrary', 'handleSpotifyAuthStart', 'handleSpotifyStatus', 'handleSpotifyLogout'
    ]) {
      assert.equal(typeof spotify[fn], 'function', `spotify-oauth missing ${fn}`);
    }
    assert.equal(spotify.SPOTIFY_CALLBACK_PORT, 43819);

    const downloadEncode = createDownloadEncodeRoutes(mockCtx);
    for (const fn of ['handleDownload', 'handleTmpFile', 'handleEncode']) {
      assert.equal(typeof downloadEncode[fn], 'function', `download-encode missing ${fn}`);
    }

    const discovery = createDiscoveryRoutes(mockCtx, spotify);
    for (const fn of [
      'fetchItunesJson', 'fetchSpotifyEmbedByKind', 'fetchSpotifyPublicEmbedEntity',
      'handleAlbumSearch', 'handlePlaylistSearch', 'handleAlbumTracks',
      'handleHotPicks', 'fetchColdStartDiscoveryByGenre', 'buildHomeFeed'
    ]) {
      assert.equal(typeof discovery[fn], 'function', `discovery missing ${fn}`);
    }

    const importers = createImportersRoutes(mockCtx, spotify, discovery);
    for (const fn of [
      'handleBrandIcon', 'handleSpotifyImport', 'fetchHtmlWithRedirects',
      'handleAppleImport', 'normalizeYandexTrack', 'handleYandexImport',
      'parseSmartArtistAndTitle', 'handlePlaylistImport', 'handleTikTokImport',
      'decodeHtmlEntities', 'handleVkImport'
    ]) {
      assert.equal(typeof importers[fn], 'function', `importers missing ${fn}`);
    }

    const lyrics = createLyricsServiceRoutes(mockCtx, importers);
    for (const fn of [
      'extractSpeedVariantKind', 'decodeUtf8Chunks', 'hasWrongScriptLyrics',
      'normalizeLyricMeta', 'normalizeBaseLyricTitle', 'isStrictLyricMatch',
      'isDurationMismatchedSyncedLyrics', 'pickBestLrcLibCandidate',
      'fetchLyricsDirect', 'fetchGeniusLyrics', 'parseYrc', 'fetchLrcLib',
      'fetchMusixmatchLyrics', 'fetchKugouLyrics', 'fetchNeteaseLyrics',
      'fetchNetEaseWords', 'isLyricsExplicit', 'handleLyrics',
      'handleLyricsOptions', 'handleLyricsAlign', 'handleAudioOptions',
      'handleSaveCustomLyrics'
    ]) {
      assert.equal(typeof lyrics[fn], 'function', `lyrics-service missing ${fn}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extracted route files contain zero leaked bare mutable globals from server.js', () => {
  const routesDir = path.join(__dirname, '..', 'src', 'server', 'routes');
  const files = fs.readdirSync(routesDir).filter((f) => f.endsWith('.js'));
  assert.equal(files.length, 6);
  for (const f of files) {
    const src = fs.readFileSync(path.join(routesDir, f), 'utf8');
    assert.equal(/(?<![.\w$])ACTIVE_PORT(?![\w$])/.test(src), false, `${f} still references bare ACTIVE_PORT`);
    assert.equal(/(?<![.\w$])downloadsIndex(?![\w$])/.test(src), false, `${f} still references bare downloadsIndex`);
    if (f !== 'spotify-oauth.js') {
      assert.equal(/(?<![.\w$])spotifyAuth(?![\w$])/.test(src), false, `${f} still references bare spotifyAuth`);
      assert.equal(/(?<![.\w$])spotifyCallbackServer(?![\w$])/.test(src), false, `${f} still references bare spotifyCallbackServer`);
    }
  }
  const mainServerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'server.js'), 'utf8');
  assert.equal(/(?<![.\w$])spotifyAuth(?![\w$])/.test(mainServerSrc), false, 'server.js still references bare spotifyAuth');
  assert.equal(/(?<![.\w$])spotifyCallbackServer(?![\w$])/.test(mainServerSrc), false, 'server.js still references bare spotifyCallbackServer');
});

test('server.js preserves public exports and responds cleanly on extracted routes', async () => {
  const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ness-srv-live-'));
  process.env.RIFF_DATA_DIR = isoDir;
  const srv = require('../src/server/server');
  const expectedExports = [
    'startServer', 'stopServer', 'PORT', 'getServerToken',
    'fetchLyricsDirect', 'fetchLrcLib', 'fetchGeniusLyrics', 'fetchNetEaseWords',
    'fetchKugouLyrics', 'fetchMusixmatchLyrics', 'fetchNeteaseLyrics',
    'fetchSoundCloudSearch', 'ytmusicSearch', 'parseYrc', 'cleanSearchResults',
    'scoreSearchTrackRelevance', 'describeStreamQualityMeta', 'foldHomoglyphs',
    'hasWrongScriptLyrics', 'isBadFallbackCandidateTitle', 'scoreImportedCandidate',
    'normalizeLyricMeta', 'normalizeBaseLyricTitle', 'isStrictLyricMatch',
    'isDurationMismatchedSyncedLyrics', 'pickBestLrcLibCandidate', 'extractSpeedVariantKind'
  ];
  for (const key of expectedExports) {
    assert.ok(key in srv, `server.js missing export ${key}`);
  }

  const port = await srv.startServer(0);
  const token = srv.getServerToken();
  const reqJson = (p, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: p, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(body || '{}') }); }
        catch (_) { resolve({ status: res.statusCode, raw: body }); }
      });
    });
    req.on('error', reject);
    req.end();
  });

  try {
    // 1. spotify-oauth route (token-protected)
    const st = await reqJson('/api/spotify-status', { 'x-riff-token': token });
    assert.equal(st.status, 200);
    assert.equal(typeof st.body.connected, 'boolean');

    // 2. spotify-auth-start invalid clientId validation
    const badAuth = await reqJson('/api/spotify-auth-start?clientId=invalid', { 'x-riff-token': token });
    assert.equal(badAuth.status, 400);
    assert.equal(badAuth.body.success, false);

    // 3. importers route (/api/spotify-import invalid url)
    const badImp = await reqJson('/api/spotify-import?url=not-a-url', { 'x-riff-token': token });
    assert.ok([200, 400].includes(badImp.status));

    // 4. discovery route (/api/spotify-embed-entity invalid url)
    const badEmbed = await reqJson('/api/spotify-embed-entity?url=invalid', { 'x-riff-token': token });
    assert.equal(badEmbed.status, 400);

    // 5. lyrics-service route (empty query -> clean JSON without crashing)
    const emptyLyr = await reqJson('/api/lyrics?title=&artist=&online=0', { 'x-riff-token': token });
    assert.equal(emptyLyr.status, 200);
    assert.equal(emptyLyr.body.success, true);
    assert.equal(emptyLyr.body.lyrics, '');

    // 6. download-encode route (/api/tmp-file missing file -> 400/404 cleanly)
    const badTmp = await reqJson('/api/tmp-file?file=nonexistent.mp3', { 'x-riff-token': token });
    assert.ok([400, 404].includes(badTmp.status));

    // 7. lastfm-translate route (missing params & unknown endpoint -> fast non-hanging JSON)
    const lfmMissing = await reqJson('/api/lastfm/now-playing');
    assert.equal(lfmMissing.status, 200);
    assert.equal(lfmMissing.body.success, false);
    const badLfm = await reqJson('/api/lastfm/unknown-endpoint');
    assert.equal(badLfm.status, 404);
  } finally {
    await srv.stopServer();
    try { fs.rmSync(isoDir, { recursive: true, force: true }); } catch (_) {}
  }
});
