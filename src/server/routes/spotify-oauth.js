'use strict';
const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createSpotifyOAuthRoutes(ctx = {}) {
  const {
    DATA_DIR
  } = ctx;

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


  function getSpotifyAuth() {
    return spotifyAuth;
  }

  function closeSpotifyCallbackServer() {
    if (spotifyCallbackServer && spotifyCallbackServer.listening) {
      try { spotifyCallbackServer.close(); } catch (_) {}
    }
  }

  async function handleSpotifyAuthStart(req, res, parsedUrl) {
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

  async function handleSpotifyStatus(req, res) {
    loadSpotifyAuth();
    if (spotifyAuth.refreshToken) {
      try { await getSpotifyAccessToken(); }
      catch (e) { spotifyAuthError = e.message; }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ connected: Boolean(spotifyAuth.token && (!spotifyAuth.expiresAt || Date.now() < spotifyAuth.expiresAt)), error: spotifyAuthError }));
  }

  function handleSpotifyLogout(req, res) {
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

  return {
    SPOTIFY_SCOPES,
    SPOTIFY_CALLBACK_PORT,
    getSpotifyAuth,
    loadSpotifyAuth,
    clearStoredSpotifyAuth,
    getSpotifyRedirectUri,
    ensureSpotifyCallbackServer,
    closeSpotifyCallbackServer,
    handleSpotifyCallbackRequest,
    getSpotifyAccessToken,
    spotifyGetWithRetry,
    handleSpotifyLibrary,
    handleSpotifyAuthStart,
    handleSpotifyStatus,
    handleSpotifyLogout
  };
}

module.exports = { createSpotifyOAuthRoutes };
