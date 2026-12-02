'use strict';

const http = require('http');
const https = require('https');
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');

let CastClient = null;
let DefaultMediaReceiver = null;
let createMdns = null;
let MediaRendererClient = null;
let castDepsLoaded = false;

function ensureCastDeps() {
  if (castDepsLoaded) return;
  castDepsLoaded = true;
  try {
    const castv2 = require('castv2-client');
    CastClient = castv2.Client;
    DefaultMediaReceiver = castv2.DefaultMediaReceiver;
  } catch (_) {}
  try {
    createMdns = require('multicast-dns');
  } catch (_) {}
  try {
    MediaRendererClient = require('upnp-mediarenderer-client');
  } catch (_) {}
}

function hasPackageResolvable(pkgName) {
  try {
    require.resolve(pkgName);
    return true;
  } catch (_) {
    return false;
  }
}

const discoveredDevices = new Map();
let relayServer = null;
let relayPort = 0;
let relaySession = null;
let activeCast = null; // { device, protocol, client, player, lanUrl, track, state }

function getLanIpAddress() {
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

function httpGetText(urlStr, timeoutMs = 2600) {
  return new Promise((resolve, reject) => {
    try {
      const mod = urlStr.startsWith('https') ? https : http;
      const req = mod.get(urlStr, { timeout: timeoutMs, headers: { 'User-Agent': 'NESS-Cast/1.0' } }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
          if (body.length > 160000) req.destroy();
        });
        res.on('end', () => resolve(body));
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

function parseXmlTag(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([^<]+)<\\/${tag}>`, 'i');
  const m = String(xml || '').match(re);
  return m && m[1] ? m[1].trim() : '';
}

function discoverChromecast(timeoutMs = 2500) {
  return new Promise((resolve) => {
    ensureCastDeps();
    if (!createMdns) return resolve([]);
    const found = new Map();
    const srvRecords = new Map();
    const txtRecords = new Map();
    const aRecords = new Map();
    let mdns = null;

    const finalize = () => {
      if (mdns) {
        try { mdns.destroy(); } catch (_) {}
        mdns = null;
      }
      for (const [serviceName, srv] of srvRecords.entries()) {
        const ip = aRecords.get(srv.target) || aRecords.get(srv.target.toLowerCase()) || '';
        const txt = txtRecords.get(serviceName) || {};
        if (!ip) continue;
        const id = `cc_${txt.id || ip.replace(/\./g, '_')}_${srv.port || 8009}`;
        const dev = {
          id,
          name: txt.fn || serviceName.split('.')[0] || `Chromecast (${ip})`,
          model: txt.md || 'Google Cast / Android TV',
          protocol: 'chromecast',
          host: ip,
          port: srv.port || 8009,
          location: ''
        };
        found.set(id, dev);
        discoveredDevices.set(id, dev);
      }
      resolve(Array.from(found.values()));
    };

    try {
      mdns = createMdns();
      const handleRecords = (records) => {
        if (!Array.isArray(records)) return;
        for (const rec of records) {
          if (!rec || !rec.name) continue;
          if (rec.type === 'SRV' && /_googlecast\._tcp/i.test(rec.name) && rec.data && rec.data.target) {
            srvRecords.set(rec.name, { target: rec.data.target, port: rec.data.port || 8009 });
            try { mdns.query({ questions: [{ name: rec.data.target, type: 'A' }] }); } catch (_) {}
          } else if (rec.type === 'TXT' && /_googlecast\._tcp/i.test(rec.name) && Array.isArray(rec.data)) {
            const map = {};
            for (const buf of rec.data) {
              const s = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
              const eq = s.indexOf('=');
              if (eq > 0) map[s.slice(0, eq)] = s.slice(eq + 1);
            }
            txtRecords.set(rec.name, map);
          } else if (rec.type === 'A' && typeof rec.data === 'string') {
            aRecords.set(rec.name, rec.data);
            aRecords.set(rec.name.toLowerCase(), rec.data);
          } else if (rec.type === 'PTR' && /_googlecast\._tcp/i.test(rec.name) && typeof rec.data === 'string') {
            try {
              mdns.query({
                questions: [
                  { name: rec.data, type: 'SRV' },
                  { name: rec.data, type: 'TXT' }
                ]
              });
            } catch (_) {}
          }
        }
      };

      mdns.on('response', (pkt) => {
        handleRecords(pkt.answers);
        handleRecords(pkt.additionals);
      });
      mdns.on('error', () => {});
      mdns.query({ questions: [{ name: '_googlecast._tcp.local', type: 'PTR' }] });
      setTimeout(() => {
        if (mdns) {
          try { mdns.query({ questions: [{ name: '_googlecast._tcp.local', type: 'PTR' }] }); } catch (_) {}
        }
      }, 650);
    } catch (_) {
      return resolve([]);
    }

    setTimeout(finalize, timeoutMs);
  });
}

function discoverDlna(timeoutMs = 2500) {
  return new Promise((resolve) => {
    const locations = new Set();
    let sock = null;

    const finish = async () => {
      if (sock) {
        try { sock.close(); } catch (_) {}
        sock = null;
      }
      const list = [];
      await Promise.all(Array.from(locations).slice(0, 16).map(async (loc) => {
        try {
          const xml = await httpGetText(loc, 2200);
          if (!/AVTransport|MediaRenderer/i.test(xml)) return;
          const u = new URL(loc);
          const friendly = parseXmlTag(xml, 'friendlyName') || `Smart TV (${u.hostname})`;
          const model = [parseXmlTag(xml, 'manufacturer'), parseXmlTag(xml, 'modelName')].filter(Boolean).join(' ') || 'DLNA / Smart TV';
          const id = `dlna_${crypto.createHash('sha1').update(loc).digest('hex').slice(0, 10)}`;
          const dev = {
            id,
            name: friendly,
            model,
            protocol: 'dlna',
            host: u.hostname,
            port: Number(u.port) || 80,
            location: loc
          };
          list.push(dev);
          discoveredDevices.set(id, dev);
        } catch (_) {}
      }));
      resolve(list);
    };

    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {});
      sock.on('message', (msg) => {
        const txt = msg.toString('utf8');
        const locMatch = txt.match(/^LOCATION:\s*(https?:\/\/[^\r\n]+)/im);
        if (locMatch && locMatch[1]) {
          locations.add(locMatch[1].trim());
        }
      });
      sock.bind(0, () => {
        const targets = [
          'urn:schemas-upnp-org:device:MediaRenderer:1',
          'urn:schemas-upnp-org:service:AVTransport:1'
        ];
        const sendProbe = () => {
          for (const st of targets) {
            const req = Buffer.from([
              'M-SEARCH * HTTP/1.1',
              'HOST: 239.255.255.250:1900',
              'MAN: "ssdp:discover"',
              'MX: 2',
              `ST: ${st}`,
              '',
              ''
            ].join('\r\n'));
            try { sock.send(req, 0, req.length, 1900, '239.255.255.250'); } catch (_) {}
          }
        };
        sendProbe();
        setTimeout(sendProbe, 700);
      });
    } catch (_) {
      return resolve([]);
    }

    setTimeout(finish, timeoutMs);
  });
}

function ensureLanRelayServer() {
  if (relayServer && relayServer.listening && relayPort > 0) {
    return Promise.resolve(relayPort);
  }
  return new Promise((resolve, reject) => {
    relayServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      const parsed = new URL(req.url, 'http://127.0.0.1');
      if (parsed.pathname === '/cast/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, active: Boolean(relaySession) }));
      }
      const tok = parsed.searchParams.get('t') || '';
      if (!relaySession || !tok || tok !== relaySession.token) {
        res.writeHead(404);
        return res.end('Cast stream not active');
      }
      const upstreamUrl = parsed.pathname === '/cast/art' ? relaySession.coverUrl : relaySession.upstreamUrl;
      if (!upstreamUrl || !/^https?:\/\//i.test(upstreamUrl)) {
        res.writeHead(404);
        return res.end('Missing upstream URL');
      }
      try {
        const upParsed = new URL(upstreamUrl);
        const mod = upParsed.protocol === 'https:' ? https : http;
        const headers = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        };
        if (req.headers.range) headers.Range = req.headers.range;
        if (relaySession.serverToken && upParsed.hostname === '127.0.0.1') {
          headers['x-riff-token'] = relaySession.serverToken;
        }
        const upReq = mod.request(upstreamUrl, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers }, (upRes) => {
          const outHeaders = {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': upRes.headers['accept-ranges'] || 'bytes',
            'Content-Type': upRes.headers['content-type'] || relaySession.contentType || 'audio/mpeg'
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
        upReq.on('error', () => {
          if (!res.headersSent) res.writeHead(502);
          if (!res.writableEnded) res.end();
        });
        req.on('close', () => { try { upReq.destroy(); } catch (_) {} });
        upReq.end();
      } catch (_) {
        if (!res.headersSent) res.writeHead(500);
        if (!res.writableEnded) res.end();
      }
    });
    relayServer.listen(0, '0.0.0.0', () => {
      relayPort = relayServer.address().port;
      resolve(relayPort);
    });
    relayServer.on('error', reject);
  });
}

function guessContentType(streamUrl, contentTypeHint = '') {
  if (contentTypeHint) return contentTypeHint;
  const s = String(streamUrl || '').toLowerCase();
  if (s.includes('webm') || s.includes('opus') || s.includes('itag=251') || s.includes('itag=250')) return 'audio/webm';
  if (s.includes('.flac')) return 'audio/flac';
  if (s.includes('.wav')) return 'audio/wav';
  if (s.includes('.m4a') || s.includes('audio%2fmp4') || s.includes('audio/mp4') || s.includes('itag=140')) return 'audio/mp4';
  return 'audio/mpeg';
}

async function prepareRelayUrl({ streamUrl, coverUrl = '', contentType = '', serverToken = '' }) {
  const port = await ensureLanRelayServer();
  const lanIp = getLanIpAddress();
  const token = crypto.randomBytes(12).toString('hex');
  const ct = guessContentType(streamUrl, contentType);
  relaySession = {
    token,
    upstreamUrl: streamUrl,
    coverUrl,
    contentType: ct,
    serverToken
  };
  const lanAudioUrl = `http://${lanIp}:${port}/cast/audio?t=${token}`;
  const lanArtUrl = coverUrl ? `http://${lanIp}:${port}/cast/art?t=${token}` : '';
  return { lanIp, relayPort: port, lanAudioUrl, lanArtUrl, contentType: ct };
}

async function disconnectActiveCast() {
  if (!activeCast) return { ok: true };
  const prev = activeCast;
  activeCast = null;
  relaySession = null;
  try {
    if (prev.protocol === 'chromecast') {
      if (prev.player && typeof prev.player.stop === 'function') {
        await new Promise((r) => prev.player.stop(() => r()));
      }
      if (prev.client && typeof prev.client.close === 'function') prev.client.close();
    } else if (prev.protocol === 'dlna' && prev.client && typeof prev.client.stop === 'function') {
      await new Promise((r) => prev.client.stop(() => r()));
    }
  } catch (_) {}
  return { ok: true };
}

async function discoverDevices(timeoutMs = 2600) {
  const [ccList, dlnaList] = await Promise.all([
    discoverChromecast(timeoutMs).catch(() => []),
    discoverDlna(timeoutMs).catch(() => [])
  ]);
  const merged = new Map();
  for (const d of [...ccList, ...dlnaList]) {
    merged.set(d.id, d);
  }
  return {
    ok: true,
    lanIp: getLanIpAddress(),
    devices: Array.from(merged.values()),
    activeCast: getPublicActiveCast()
  };
}

function getPublicActiveCast() {
  if (!activeCast) return null;
  return {
    device: activeCast.device,
    protocol: activeCast.protocol,
    track: activeCast.track || null,
    state: activeCast.state || 'playing',
    lanUrl: activeCast.lanUrl || ''
  };
}

async function connectAndCast({ deviceId, device, streamUrl, title = 'NESS Audio', artist = 'NESS', cover = '', contentType = '', currentTime = 0, serverToken = '' }) {
  const target = device || (deviceId ? discoveredDevices.get(deviceId) : null);
  if (!target) {
    return { ok: false, error: 'Perangkat Smart TV / Cast tidak ditemukan. Coba Pindai Ulang.' };
  }
  if (!streamUrl) {
    return { ok: false, error: 'Putar lagu terlebih dahulu sebelum melakukan Cast.' };
  }

  await disconnectActiveCast();
  const relay = await prepareRelayUrl({ streamUrl, coverUrl: cover, contentType, serverToken });

  if (target.protocol === 'chromecast') {
    ensureCastDeps();
    if (!CastClient || !DefaultMediaReceiver) {
      return { ok: false, error: 'Engine Chromecast belum terpasang.' };
    }
    return new Promise((resolve) => {
      const client = new CastClient();
      let settled = false;
      const done = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };
      const timer = setTimeout(() => {
        try { client.close(); } catch (_) {}
        done({ ok: false, error: `Timeout menyambungkan ke ${target.name}` });
      }, 9000);

      client.on('error', (err) => {
        clearTimeout(timer);
        try { client.close(); } catch (_) {}
        done({ ok: false, error: err && err.message ? err.message : 'Gagal menyambung ke Chromecast' });
      });

      client.connect({ host: target.host, port: target.port || 8009 }, () => {
        client.launch(DefaultMediaReceiver, (launchErr, player) => {
          if (launchErr || !player) {
            clearTimeout(timer);
            try { client.close(); } catch (_) {}
            return done({ ok: false, error: (launchErr && launchErr.message) || 'Gagal membuka receiver di TV' });
          }
          const media = {
            contentId: relay.lanAudioUrl,
            contentType: relay.contentType,
            streamType: 'BUFFERED',
            metadata: {
              type: 3, // MusicTrackMediaMetadata
              metadataType: 3,
              title: String(title || 'NESS Audio'),
              artist: String(artist || 'NESS'),
              images: relay.lanArtUrl ? [{ url: relay.lanArtUrl }] : []
            }
          };
          player.load(media, { autoplay: true, currentTime: Number(currentTime) || 0 }, (loadErr) => {
            clearTimeout(timer);
            if (loadErr) {
              try { client.close(); } catch (_) {}
              return done({ ok: false, error: loadErr.message || 'TV menolak stream audio' });
            }
            activeCast = {
              device: target,
              protocol: 'chromecast',
              client,
              player,
              lanUrl: relay.lanAudioUrl,
              track: { title, artist, cover },
              state: 'playing'
            };
            done({ ok: true, activeCast: getPublicActiveCast() });
          });
        });
      });
    });
  }

  if (target.protocol === 'dlna') {
    ensureCastDeps();
    if (!MediaRendererClient || !target.location) {
      return { ok: false, error: 'Engine DLNA atau lokasi TV tidak valid.' };
    }
    return new Promise((resolve) => {
      const client = new MediaRendererClient(target.location);
      let settled = false;
      const done = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };
      const timer = setTimeout(() => done({ ok: false, error: `Timeout menyambungkan ke ${target.name}` }), 9000);
      const opts = {
        autoplay: true,
        contentType: relay.contentType,
        metadata: {
          title: String(title || 'NESS Audio'),
          creator: String(artist || 'NESS'),
          type: 'audio'
        }
      };
      client.load(relay.lanAudioUrl, opts, (err) => {
        clearTimeout(timer);
        if (err) {
          return done({ ok: false, error: err.message || 'Smart TV DLNA gagal memuat audio' });
        }
        activeCast = {
          device: target,
          protocol: 'dlna',
          client,
          player: client,
          lanUrl: relay.lanAudioUrl,
          track: { title, artist, cover },
          state: 'playing'
        };
        done({ ok: true, activeCast: getPublicActiveCast() });
      });
    });
  }

  return { ok: false, error: 'Protokol Cast tidak dikenali.' };
}

async function controlCast({ action, value, streamUrl, title, artist, cover, contentType, currentTime, serverToken }) {
  if (action === 'stop' || action === 'disconnect') {
    await disconnectActiveCast();
    return { ok: true, activeCast: null };
  }
  if (!activeCast) return { ok: false, error: 'Tidak ada sesi Cast yang aktif.' };

  if (action === 'load' && streamUrl) {
    return connectAndCast({
      device: activeCast.device,
      streamUrl,
      title,
      artist,
      cover,
      contentType,
      currentTime: Number(currentTime) || 0,
      serverToken
    });
  }

  return new Promise((resolve) => {
    try {
      if (activeCast.protocol === 'chromecast') {
        const p = activeCast.player;
        if (action === 'pause') {
          p.pause((err) => {
            if (!err) activeCast.state = 'paused';
            resolve({ ok: !err, activeCast: getPublicActiveCast(), error: err?.message });
          });
        } else if (action === 'play') {
          p.play((err) => {
            if (!err) activeCast.state = 'playing';
            resolve({ ok: !err, activeCast: getPublicActiveCast(), error: err?.message });
          });
        } else if (action === 'seek') {
          p.seek(Math.max(0, Number(value) || 0), (err) => resolve({ ok: !err, error: err?.message }));
        } else if (action === 'volume') {
          const level = Math.max(0, Math.min(1, Number(value)));
          activeCast.client.setVolume({ level }, (err) => resolve({ ok: !err, error: err?.message }));
        } else {
          resolve({ ok: false, error: 'Aksi tidak dikenal' });
        }
        return;
      }

      if (activeCast.protocol === 'dlna') {
        const c = activeCast.client;
        if (action === 'pause') {
          c.pause((err) => {
            if (!err) activeCast.state = 'paused';
            resolve({ ok: !err, activeCast: getPublicActiveCast(), error: err?.message });
          });
        } else if (action === 'play') {
          c.play((err) => {
            if (!err) activeCast.state = 'playing';
            resolve({ ok: !err, activeCast: getPublicActiveCast(), error: err?.message });
          });
        } else if (action === 'seek') {
          c.seek(Math.max(0, Math.round(Number(value) || 0)), (err) => resolve({ ok: !err, error: err?.message }));
        } else if (action === 'volume') {
          const pct = Math.max(0, Math.min(100, Math.round(Number(value) * 100)));
          c.setVolume(pct, (err) => resolve({ ok: !err, error: err?.message }));
        } else {
          resolve({ ok: false, error: 'Aksi tidak dikenal' });
        }
        return;
      }
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

function getStatus() {
  return {
    ok: true,
    lanIp: getLanIpAddress(),
    relayPort,
    supportedProtocols: {
      chromecast: castDepsLoaded ? Boolean(CastClient && createMdns) : (hasPackageResolvable('castv2-client') && hasPackageResolvable('multicast-dns')),
      dlna: castDepsLoaded ? Boolean(MediaRendererClient) : hasPackageResolvable('upnp-mediarenderer-client')
    },
    activeCast: getPublicActiveCast(),
    cachedDevices: Array.from(discoveredDevices.values())
  };
}

async function shutdown() {
  await disconnectActiveCast();
  if (relayServer) {
    try { relayServer.close(); } catch (_) {}
    relayServer = null;
    relayPort = 0;
  }
}

module.exports = {
  getLanIpAddress,
  discoverDevices,
  connectAndCast,
  controlCast,
  disconnectActiveCast,
  getStatus,
  shutdown,
  guessContentType
};
