'use strict';
const https = require('https');
const path = require('path');
const crypto = require('crypto');

function createLastfmTranslateRoutes(ctx = {}) {
  const {
    keepAliveHttpsAgent,
    fetch
  } = ctx;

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

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'Unknown Last.fm route' }));
  }


  return {
    DEFAULT_LFM_KEY,
    callDeepLTranslate,
    handleTranslate,
    handleLastFmRoute
  };
}

module.exports = { createLastfmTranslateRoutes };
