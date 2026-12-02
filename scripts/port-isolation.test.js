'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

test('NESS server uses dedicated default port 38479 (isolated from Riff.exe on 38472)', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'src/server/server.js'), 'utf8');
  const m = serverSrc.match(/^const PORT = (\d+);/m);
  assert.ok(m, 'const PORT declaration not found in src/server/server.js');
  assert.equal(Number(m[1]), 38479, `Expected dedicated NESS default port 38479, got ${m[1]}`);
});

test('main.js passes --ness-port and preload.js exposes synchronous electronAPI.serverPort', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/main/preload.js'), 'utf8');
  assert.match(mainSrc, /--ness-port=\$\{serverPort\}/, 'main.js must pass --ness-port=${serverPort} in additionalArguments');
  assert.match(preloadSrc, /serverPort:\s*\(\(\)\s*=>/, 'preload.js must expose synchronous serverPort from process.argv');
  assert.match(preloadSrc, /--ness-port=/, 'preload.js must parse --ness-port=');
});

test('renderer modules do not hardcode legacy Riff port 38472 fallbacks', () => {
  const modulesDir = path.join(ROOT, 'src/renderer/modules');
  const offenders = [];
  for (const name of fs.readdirSync(modulesDir)) {
    if (!name.endsWith('.js')) continue;
    const text = fs.readFileSync(path.join(modulesDir, name), 'utf8');
    if (/\b38472\b/.test(text)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], `Found legacy port 38472 references in renderer modules: ${offenders.join(', ')}`);
});

test('parseNessPortFromArgv helper parses --ness-port cleanly and falls back to 38479', () => {
  const { NESS_DEFAULT_PORT, parseNessPortFromArgv } = require('../src/shared/stream-guard');
  assert.equal(NESS_DEFAULT_PORT, 38479);
  assert.equal(parseNessPortFromArgv(['--riff-token=abc', '--ness-port=49123']), 49123);
  assert.equal(parseNessPortFromArgv(['--riff-token=abc']), 38479);
  assert.equal(parseNessPortFromArgv(['--ness-port=0']), 38479);
});
