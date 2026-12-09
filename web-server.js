'use strict';

require('dotenv').config();

const http = require('http');
const fs = require('fs');
const path = require('path');
const express = require('express');

const riffServer = require('./src/server/server');
const platform = require('./src/shared/platform');
const { getSystemAudioOutputInfo } = require('./src/shared/audio-output');
const { rewriteJsonLocalUrls } = require('./src/shared/web-url-rewrite');

const WEB_PORT = Number(process.env.PORT) || 3000;
const WEB_HOST = '0.0.0.0';
const ROOT_DIR = __dirname;
const RENDERER_DIR = path.join(ROOT_DIR, 'src', 'renderer');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const VENDOR_DIR = path.join(ROOT_DIR, 'vendor');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const SHARED_DIR = path.join(ROOT_DIR, 'src', 'shared');
const PKG_VERSION = (() => {
  try {
    return require('./package.json').version || '0.7.6';
  } catch (_) {
    return '0.7.6';
  }
})();

// High-speed in-memory TTL edge cache (dramatically reduces playback & refresh latency)
const edgeCache = new Map();
const inFlightRequests = new Map();

const CACHE_TTL_BY_PATH = {
  '/api/stream-info': 180000,     // 3 min stream URL cache -> instant replay/pre-warmed clicks
  '/api/trending': 240000,        // 4 min
  '/api/hot': 240000,             // 4 min
  '/api/top-chart': 240000,       // 4 min
  '/api/albums/search': 300000,   // 5 min
  '/api/playlists/search': 300000,// 5 min
  '/api/albums/tracks': 300000,   // 5 min
  '/api/playlist-import': 240000, // 4 min
  '/api/lyrics': 600000,          // 10 min
  '/api/artist': 600000,          // 10 min
  '/api/search': 120000,          // 2 min
  '/api/search-suggest': 90000    // 90 sec
};

const REGION_FEED_QUERIES = {
  us: { albumQ: '2025 new pop indie album', playlistQ: 'today top hits spotify' },
  id: { albumQ: 'indonesia pop indie terbaru album', playlistQ: 'indonesia top hits santai' },
  jp: { albumQ: 'jpop city pop new album', playlistQ: 'tokyo viral jpop hits' },
  kr: { albumQ: 'kpop 2025 new album', playlistQ: 'kpop daebak top hits' }
};

function setEdgeCache(key, entry, maxEntries = 180) {
  if (edgeCache.has(key)) edgeCache.delete(key);
  edgeCache.set(key, entry);
  while (edgeCache.size > maxEntries) {
    const oldest = edgeCache.keys().next().value;
    edgeCache.delete(oldest);
  }
}

function getEdgeCache(key) {
  const hit = edgeCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    edgeCache.delete(key);
    return null;
  }
  return hit;
}

function dirSizeBytes(dirPath) {
  let total = 0;
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += dirSizeBytes(full);
      else if (entry.isFile()) {
        try { total += fs.statSync(full).size; } catch (_) {}
      }
    }
  } catch (_) {}
  return total;
}

function listCustomThemes() {
  const themesDir = path.join(platform.DATA_DIR, 'themes');
  const indexPath = path.join(themesDir, 'index.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const list = Array.isArray(parsed.themes) ? parsed.themes : [];
    return list
      .map((t) => {
        try {
          const css = fs.readFileSync(path.join(themesDir, `${t.id}.css`), 'utf8');
          return { ...t, css };
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function listCustomPlugins() {
  const pluginsDir = path.join(platform.DATA_DIR, 'plugins');
  const statePath = path.join(pluginsDir, 'plugins.json');
  try {
    if (!fs.existsSync(pluginsDir)) return [];
    let enabled = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (parsed && typeof parsed.enabled === 'object') enabled = parsed.enabled;
    } catch (_) {}
    return fs
      .readdirSync(pluginsDir)
      .filter((f) => f.toLowerCase().endsWith('.js') && !f.includes('..'))
      .map((file) => {
        try {
          const code = fs.readFileSync(path.join(pluginsDir, file), 'utf8');
          return {
            file,
            name: file.replace(/\.js$/i, ''),
            author: '',
            version: '1.0.0',
            description: '',
            enabled: Boolean(enabled[file]),
            code
          };
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function fetchInternalJson(internalPort, serverToken, targetPath, timeoutMs = 12000) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: internalPort,
        path: targetPath,
        method: 'GET',
        headers: {
          host: `127.0.0.1:${internalPort}`,
          origin: `http://127.0.0.1:${internalPort}`,
          ...(serverToken ? { 'x-riff-token': serverToken } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const rewritten = rewriteJsonLocalUrls(raw, internalPort);
            resolve(JSON.parse(rewritten));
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

async function boot() {
  const internalPort = await riffServer.startServer(riffServer.PORT);
  const serverToken = typeof riffServer.getServerToken === 'function' ? riffServer.getServerToken() : '';

  const app = express();
  app.disable('x-powered-by');

  async function buildHomeFeed(region = 'us', forceRefresh = false) {
    const reg = REGION_FEED_QUERIES[region] ? region : 'us';
    const cacheKey = `home-feed:${reg}`;
    if (!forceRefresh) {
      const cached = getEdgeCache(cacheKey);
      if (cached) return cached.payload;
    }
    if (inFlightRequests.has(cacheKey)) {
      return inFlightRequests.get(cacheKey);
    }

    const qs = `region=${encodeURIComponent(reg)}${forceRefresh ? '&refresh=1' : ''}`;
    const p = (async () => {
      const data = await fetchInternalJson(internalPort, serverToken, `/api/home-feed?${qs}`, 15000);
      const payload = (data && typeof data === 'object') ? data : {
        region: reg,
        updatedAt: Date.now(),
        featured: null,
        trending: [],
        hot: [],
        chart: [],
        albums: [],
        playlists: []
      };

      const hasData = Boolean(
        payload.featured ||
        (Array.isArray(payload.trending) && payload.trending.length > 0) ||
        (Array.isArray(payload.hot) && payload.hot.length > 0) ||
        (Array.isArray(payload.chart) && payload.chart.length > 0) ||
        (Array.isArray(payload.albums) && payload.albums.length > 0) ||
        (Array.isArray(payload.playlists) && payload.playlists.length > 0)
      );
      if (hasData) {
        setEdgeCache(cacheKey, { payload, expiresAt: Date.now() + 180000 });
      }
      return payload;
    })().finally(() => {
      inFlightRequests.delete(cacheKey);
    });

    inFlightRequests.set(cacheKey, p);
    return p;
  }

  // Aggregated ultra-fast Spotify-style home feed endpoint
  app.get('/web-api/home-feed', async (req, res) => {
    const region = String(req.query.region || 'us').toLowerCase();
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const data = await buildHomeFeed(region, forceRefresh);
      res.set('Cache-Control', 'no-store');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Lightweight web-bridge endpoints backing window.electronAPI in browser mode
  app.get('/web-api/info', (_req, res) => {
    res.json({
      version: PKG_VERSION,
      port: internalPort,
      dataDir: platform.DATA_DIR,
      downloadDir: platform.resolveDownloadDir(),
      platform: process.platform,
      isWindows: process.platform === 'win32'
    });
  });

  app.get('/web-api/app-css', (_req, res) => {
    try {
      const css = fs.readFileSync(path.join(RENDERER_DIR, 'styles.css'), 'utf8');
      res.type('text/css').send(css);
    } catch (_) {
      res.type('text/css').send('');
    }
  });

  app.get('/web-api/themes', (_req, res) => {
    res.json(listCustomThemes());
  });

  app.get('/web-api/plugins', (_req, res) => {
    res.json(listCustomPlugins());
  });

  app.get('/web-api/cache-size', (_req, res) => {
    const bytes = dirSizeBytes(platform.CACHE_DIR) + dirSizeBytes(platform.THUMBNAILS_DIR);
    res.json({ bytes });
  });

  app.post('/web-api/clear-cache', (_req, res) => {
    try {
      edgeCache.clear();
      for (const dir of [platform.CACHE_DIR, platform.THUMBNAILS_DIR]) {
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
          try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch (_) {}
        }
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/web-api/audio-output', async (_req, res) => {
    try {
      const info = await getSystemAudioOutputInfo();
      res.json(info || { name: 'Browser Audio Output', sampleRate: 48000 });
    } catch (_) {
      res.json({ name: 'Browser Audio Output', sampleRate: 48000 });
    }
  });

  app.get('/web-api/diagnostics', (_req, res) => {
    const diag = [
      `NESS Audio Engine Web Bridge v${PKG_VERSION}`,
      `Node: ${process.version}`,
      `Platform: ${process.platform} (${process.arch})`,
      `Internal API port: ${internalPort}`,
      `Edge cache entries: ${edgeCache.size}`,
      `yt-dlp: ${platform.resolveBinary('yt-dlp') || 'not installed'}`,
      `ffmpeg: ${platform.resolveBinary('ffmpeg') || 'not installed'}`
    ].join('\n');
    res.type('text/plain').send(diag);
  });

  // Transparent reverse proxy with smart GET JSON TTL cache & request coalescing
  app.use('/api', (req, res) => {
    const targetPath = req.originalUrl;
    const basePathname = (req.baseUrl || '') + (req.path || '');
    // Block desktop-only host-control endpoints from public LAN web-server proxy
    if (/^\/api\/(?:connect|cast|bt|system)(?:\/|$)/i.test(basePathname)) {
      res.status(403).json({ ok: false, error: 'Desktop-only endpoint' });
      return;
    }
    const ttl = req.method === 'GET' ? (CACHE_TTL_BY_PATH[basePathname] || 0) : 0;
    const hasBust = /[?&](bust|_t|forceYtDlp)=/.test(targetPath);

    if (ttl > 0 && !hasBust) {
      const cached = getEdgeCache(targetPath);
      if (cached) {
        res.writeHead(cached.statusCode, { ...cached.headers, 'x-ness-cache': 'HIT' });
        res.end(cached.body);
        return;
      }
    }

    const headers = { ...req.headers };
    headers.host = `127.0.0.1:${internalPort}`;
    headers.origin = `http://127.0.0.1:${internalPort}`;
    delete headers['accept-encoding'];
    if (serverToken) {
      headers['x-riff-token'] = serverToken;
    }

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: internalPort,
        path: targetPath,
        method: req.method,
        headers
      },
      (proxyRes) => {
        const contentType = String(proxyRes.headers['content-type'] || '');
        const isJson = contentType.includes('application/json');

        if (isJson) {
          const chunks = [];
          proxyRes.on('data', (chunk) => chunks.push(chunk));
          proxyRes.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf8');
            const rewritten = rewriteJsonLocalUrls(rawText, internalPort);
            const outHeaders = { ...proxyRes.headers };
            delete outHeaders['content-length'];
            delete outHeaders['transfer-encoding'];
            outHeaders['content-length'] = Buffer.byteLength(rewritten, 'utf8');
            const statusCode = proxyRes.statusCode || 200;

            if (ttl > 0 && !hasBust && statusCode >= 200 && statusCode < 300) {
              // For /api/stream-info, only cache successful stream URLs
              const shouldCache = basePathname !== '/api/stream-info' || rewritten.includes('"streamUrl"');
              if (shouldCache) {
                setEdgeCache(targetPath, {
                  statusCode,
                  headers: outHeaders,
                  body: rewritten,
                  expiresAt: Date.now() + ttl
                });
              }
            }

            res.writeHead(statusCode, outHeaders);
            res.end(rewritten);
          });
          return;
        }

        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.status(502).json({ error: 'NESS internal audio server error', detail: err.message });
      } else {
        res.end();
      }
    });

    req.on('aborted', () => proxyReq.destroy());
    req.pipe(proxyReq);
  });

  // Optional local lottie probe from native ui.js (avoids 404 console error before CDN fallback)
  app.get('/assets/lottie.min.js', (_req, res) => {
    res.type('application/javascript').send('/* NESS optional local lottie stub */');
  });

  // Static mounts preserving relative asset paths (../../assets, ../../vendor)
  app.use('/assets', express.static(ASSETS_DIR));
  app.use('/vendor', express.static(VENDOR_DIR));
  app.use('/shared', express.static(SHARED_DIR));
  app.use('/src', express.static(SRC_DIR));
  app.use('/', express.static(RENDERER_DIR, { index: 'index.html' }));

  const webServer = app.listen(WEB_PORT, WEB_HOST, () => {
    console.log(`NESS web server listening on http://${WEB_HOST}:${WEB_PORT} (internal API on 127.0.0.1:${internalPort})`);
    // Pre-warm the default Global home feed immediately in background so first visit is instant!
    buildHomeFeed('us', false).catch(() => {});
  });

  const shutdown = async () => {
    webServer.close();
    try { await riffServer.stopServer(); } catch (_) {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

boot().catch((err) => {
  console.error('Failed to start NESS web server:', err);
  process.exit(1);
});
