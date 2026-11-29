'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rewriteLocalApiUrl, rewriteJsonLocalUrls } = require('../src/shared/web-url-rewrite');
const { normalizeSearch } = require('../search-text');
const { dedupeTracks } = require('../library-tools');

test('rewriteLocalApiUrl rewrites 127.0.0.1 and localhost /api URLs to same-origin', () => {
  assert.equal(
    rewriteLocalApiUrl('http://127.0.0.1:38472/api/search?q=lofi&platform=ytmusic', 'https://example.run.app'),
    'https://example.run.app/api/search?q=lofi&platform=ytmusic'
  );
  assert.equal(
    rewriteLocalApiUrl('http://localhost:38472/api/local-track?id=abc', ''),
    '/api/local-track?id=abc'
  );
  assert.equal(
    rewriteLocalApiUrl('https://i.ytimg.com/vi/123/hqdefault.jpg', 'https://example.run.app'),
    'https://i.ytimg.com/vi/123/hqdefault.jpg'
  );
  assert.equal(
    rewriteLocalApiUrl('blob:http://localhost:3000/1234', 'http://localhost:3000'),
    'blob:http://localhost:3000/1234'
  );
});

test('rewriteJsonLocalUrls strips loopback origin inside JSON API responses', () => {
  const payload = JSON.stringify({
    streamUrl: 'http://127.0.0.1:38472/api/audio-proxy?url=https%3A%2F%2Fcdn.example%2Fa.m4a',
    thumbnail: 'https://lh3.googleusercontent.com/img.jpg',
    localThumbnail: 'http://127.0.0.1:38472/api/local-thumbnail?id=xyz'
  });
  const parsed = JSON.parse(rewriteJsonLocalUrls(payload, 38472));
  assert.equal(parsed.streamUrl, '/api/audio-proxy?url=https%3A%2F%2Fcdn.example%2Fa.m4a');
  assert.equal(parsed.thumbnail, 'https://lh3.googleusercontent.com/img.jpg');
  assert.equal(parsed.localThumbnail, '/api/local-thumbnail?id=xyz');
});

test('Riff search-text normalizes diacritics and whitespace', () => {
  assert.equal(normalizeSearch('  Café   Del Mar  '), 'cafe del mar');
  assert.equal(normalizeSearch(null), '');
});

test('Riff library-tools dedupes tracks cleanly', () => {
  const result = dedupeTracks(
    [{ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '1', title: 'A dup' }],
    (a, b) => a.id === b.id
  );
  assert.equal(result.length, 2);
  assert.equal(result[0].title, 'A');
  assert.equal(result[1].title, 'B');
});

test('web-shim.js safely patches getter-only window.fetch and allows extension re-assignment', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const shimCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'web-shim.js'), 'utf8');

  const seenUrls = [];
  const baseFetch = (url) => {
    seenUrls.push(url);
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };

  const sandbox = {
    location: { origin: 'https://preview.example.run.app', port: '443' },
    navigator: { platform: 'Linux x86_64' },
    document: { addEventListener() {}, documentElement: { style: {} } },
    XMLHttpRequest: { prototype: { open() {} } },
    Element: { prototype: { setAttribute() {} } },
    console
  };
  sandbox.window = sandbox;

  // Simulate getter-only window.fetch (as seen in hardened browsers/extensions)
  Object.defineProperty(sandbox, 'fetch', {
    configurable: true,
    enumerable: true,
    get() {
      return baseFetch;
    }
  });

  vm.runInNewContext(shimCode, sandbox);
  assert.equal(sandbox.electronAPI.__isWebShim, true);

  // Simulate a Chrome extension overwriting window.fetch after our shim loads
  const extCalls = [];
  const prevFetch = sandbox.fetch;
  assert.doesNotThrow(() => {
    sandbox.fetch = function extensionFetch(url, init) {
      extCalls.push(url);
      return prevFetch(url, init);
    };
  });

  sandbox.fetch('http://127.0.0.1:38472/api/trending?region=us');
  assert.equal(extCalls[0], 'https://preview.example.run.app/api/trending?region=us');
  assert.equal(seenUrls[0], 'https://preview.example.run.app/api/trending?region=us');
});

