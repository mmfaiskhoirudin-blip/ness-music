'use strict';
const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');

function createImportersRoutes(ctx = {}, spotifyOAuth = {}, discovery = {}) {
  const deps = Object.assign({}, ctx, spotifyOAuth, discovery);
  const {
    keepAliveHttpsAgent,
    getActivePort,
    CACHE_DIR,
    THUMBNAILS_DIR,
    LIBRARY_DIR,
    streamMatcher,
    logger,
    fetch,
    saveTrackMetadata,
    YT_EXTRACTOR_ARGS,
    findCachedFile,
    parseDurationSeconds,
    refreshSoundCloudClientId,
    httpGetJson,
    executeYtDlp,
    downloadTrackToDisk,
    ytmusicSearch,
    getSpotifyAuth,
    loadSpotifyAuth,
    spotifyGetWithRetry,
    fetchItunesJson
  } = deps;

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
    if (!getSpotifyAuth().token && !getSpotifyAuth().refreshToken) return null;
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
                    url: 'http://127.0.0.1:' + getActivePort() + '/api/local-track?id=' + encodeURIComponent(tid),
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
          url: 'http://127.0.0.1:' + getActivePort() + '/api/local-track?id=' + encodeURIComponent(tid),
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


  return {
    SPOTIFY_PATHFINDER_URL,
    handleBrandIcon,
    handleSpotifyImport,
    fetchHtmlWithRedirects,
    handleAppleImport,
    YANDEX_API,
    YANDEX_HEADERS,
    normalizeYandexTrack,
    handleYandexImport,
    parseSmartArtistAndTitle,
    handlePlaylistImport,
    handleTikTokImport,
    decodeHtmlEntities,
    handleVkImport
  };
}

module.exports = { createImportersRoutes };
