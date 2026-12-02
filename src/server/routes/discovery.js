'use strict';
const http = require('http');
const https = require('https');
const url = require('url');
const path = require('path');

function createDiscoveryRoutes(ctx = {}, spotifyOAuth = {}) {
  const deps = Object.assign({}, ctx, spotifyOAuth);
  const {
    PORT,
    getActivePort,
    SERVER_TOKEN,
    stripBracketTranslation,
    httpGetJson,
    resolveCandidate,
    isTextExplicit,
    ytmSearchRequest,
    searchYtmTracks,
    isAuthenticStudioTrackServer,
    fetchItunesTopSongs,
    upgradeArtworkUrl,
    getSpotifyAuth,
    loadSpotifyAuth,
    spotifyGetWithRetry
  } = deps;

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
        if (getSpotifyAuth() && (getSpotifyAuth().token || getSpotifyAuth().refreshToken)) {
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
    const spotifyConnected = Boolean(getSpotifyAuth() && (getSpotifyAuth().token || getSpotifyAuth().refreshToken));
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
      const port = getActivePort() || PORT;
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


  return {
    fetchItunesJson,
    fetchSpotifyEmbedByKind,
    fetchSpotifyPublicEmbedEntity,
    handleAlbumSearch,
    handlePlaylistSearch,
    handleAlbumTracks,
    handleHotPicks,
    fetchColdStartDiscoveryByGenre,
    buildHomeFeed
  };
}

module.exports = { createDiscoveryRoutes };
