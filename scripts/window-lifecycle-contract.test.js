'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_PATH = path.join(__dirname, '..', 'src', 'main', 'main.js');
const UPDATER_PATH = path.join(__dirname, '..', 'src', 'main', 'updater.js');

const mainSrc = fs.readFileSync(MAIN_PATH, 'utf8');
const updaterSrc = fs.readFileSync(UPDATER_PATH, 'utf8');

test('runGUI acquires single-instance lock before requiring server module', () => {
  const runGuiIdx = mainSrc.indexOf('function runGUI()');
  assert.ok(runGuiIdx >= 0, 'runGUI should exist in main.js');
  const slice = mainSrc.slice(runGuiIdx);
  const lockIdx = slice.indexOf('app.requestSingleInstanceLock()');
  const serverReqIdx = slice.indexOf("require('../server/server')");
  assert.ok(lockIdx >= 0, 'requestSingleInstanceLock must be called inside runGUI');
  assert.ok(serverReqIdx > lockIdx, 'server/server must be required AFTER requestSingleInstanceLock');
});

test('bringMainWindowToFront enforces Windows foreground unlock, off-screen clamp, and tray debounce', () => {
  assert.match(mainSrc, /function hasVisibleDisplayOverlap\(bounds\)/);
  assert.match(mainSrc, /function bringMainWindowToFront\(\)/);
  assert.match(mainSrc, /setAlwaysOnTop\(true\)[\s\S]{0,420}setAlwaysOnTop\(keepOnTop\)/);
  assert.match(mainSrc, /!hasVisibleDisplayOverlap\(cur\)[\s\S]{0,120}clampBoundsToDisplay\(cur\)/);
  assert.match(mainSrc, /app\.on\('second-instance'[\s\S]{0,120}bringMainWindowToFront\(\)/);
  assert.match(mainSrc, /app\.on\('activate'[\s\S]{0,120}bringMainWindowToFront\(\)/);
  assert.match(mainSrc, /tray\.on\('click'[\s\S]{0,300}lastMainRevealAt/);
  assert.match(mainSrc, /tray\.on\('double-click'[\s\S]{0,120}bringMainWindowToFront\(\)/);
});

test('initUpdater invokes onPrepareQuit before quitAndInstall(false, true) and app.exit(0)', () => {
  assert.match(updaterSrc, /function initUpdater\(getWindow, onPrepareQuit\)/);
  assert.match(updaterSrc, /prepareQuit\(\);\s*app\.exit\(0\)/);
  assert.match(updaterSrc, /autoUpdater\.on\('before-quit-for-update'/);
  assert.match(updaterSrc, /prepareQuit\(\);\s*(?:return )?autoUpdater\.quitAndInstall\(false, true\)/);
  assert.doesNotMatch(updaterSrc, /autoUpdater\.quitAndInstall\(\s*\)/);
  assert.match(mainSrc, /initUpdater\(\(\) => mainWindow,\s*\(\) => \{ isQuitting = true; \}\)/);
});
