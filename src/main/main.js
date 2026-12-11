const { app, BrowserWindow, dialog, ipcMain, screen, shell, Tray, Menu, nativeImage, globalShortcut, powerMonitor, session, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const url = require('url');
const { pathToFileURL } = url;
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const zlib = require('zlib');
const {
  createCodeVerifier,
  createCodeChallenge,
  createOAuthState,
  createAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshAccessToken
} = require('./google-oauth');
const { fetchYouTubeLibrary } = require('./youtube-data');
const RFACC_KEY = crypto.createHash('sha256').update('riff-account-key-v1').digest();
const APP_ID = 'io.github.ness.music';
const IS_MAC = process.platform === 'darwin';

app.setName('NESS');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', path.join(app.getPath('appData'), 'NESS'));
}

function resolveAppIconPath() {
  const fileName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const basePath = path.join(__dirname, '../../assets', fileName);
  const unpackedPath = basePath.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
  if (unpackedPath !== basePath && fs.existsSync(unpackedPath)) return unpackedPath;
  if (fs.existsSync(basePath)) return basePath;
  const fallbackPng = path.join(__dirname, '../../assets', 'icon.png');
  const unpackedPng = fallbackPng.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1');
  if (unpackedPng !== fallbackPng && fs.existsSync(unpackedPng)) return unpackedPng;
  return fallbackPng;
}

function encryptAccount(dataObj) {
  const jsonStr = typeof dataObj === 'string' ? dataObj : JSON.stringify(dataObj);
  const compressed = zlib.deflateRawSync(Buffer.from(jsonStr, 'utf8'));
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      const sealed = safeStorage.encryptString(compressed.toString('base64'));
      return Buffer.concat([Buffer.from('RFAS'), sealed]);
    }
  } catch (_) {}
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', RFACC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.from('RFAC');
  return Buffer.concat([header, iv, tag, encrypted]);
}

function decryptAccount(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) throw new Error('Invalid account file');
  const magic = buffer.subarray(0, 4).toString('utf8');
  if (magic === 'RFAS') {
    if (!safeStorage || typeof safeStorage.decryptString !== 'function') {
      throw new Error('OS safeStorage unavailable');
    }
    const b64 = safeStorage.decryptString(buffer.subarray(4));
    const decompressed = zlib.inflateRawSync(Buffer.from(b64, 'base64'));
    return JSON.parse(decompressed.toString('utf8'));
  }
  if (buffer.length < 32 || magic !== 'RFAC') throw new Error('Invalid file header');
  const iv = buffer.subarray(4, 16);
  const tag = buffer.subarray(16, 32);
  const encrypted = buffer.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', RFACC_KEY, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  const decompressed = zlib.inflateRawSync(decrypted);
  return JSON.parse(decompressed.toString('utf8'));
}
const { LIBRARY_DIR, DATA_DIR, resolveBinary, tutorialDone, markTutorialDone, readStartupConfig, writeStartupConfig, cookieJarHasYtLogin } = require('../shared/platform');
const { getLauncherInfo, installLauncher } = require('./launcher');
const { getSystemAudioOutputInfo } = require('../shared/audio-output');
const { log, tail, LOG_DIR } = require('../shared/logger');
const logger = { log, tail, LOG_DIR, error: (msg, err) => log('ERROR', `${msg}: ${err && err.message ? err.message : err}`) };

try {
  if (process.stdout && typeof process.stdout.on === 'function') process.stdout.on('error', () => {});
  if (process.stderr && typeof process.stderr.on === 'function') process.stderr.on('error', () => {});
} catch (_) {}

process.on('uncaughtException', (err) => {
  if (err && (err.code === 'EPIPE' || /EPIPE|broken pipe/i.test(err.message || ''))) return;
  try { logger.error('Uncaught exception in main', err); } catch (_) {}
});
process.on('unhandledRejection', (reason) => {
  try {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    if (/object has been destroyed/i.test(err.message || '')) return;
    logger.error('Unhandled rejection in main', err);
  } catch (_) {}
});

function safeSend(win, channel, ...args) {
  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  } catch (_) {}
}

const enabledFeatures = ['MemoryPurgeInBackground'];
if (process.platform === 'linux') {
  enabledFeatures.push('WaylandWindowDecorations', 'UseOzonePlatform', 'WaylandFractionalScaleV1', 'MediaSessionService', 'HardwareMediaKeyHandling');
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('disable-features', 'Vulkan,AudioServiceOutOfProcess,MediaRouter,OptimizationGuideModelDownloading,Translate');

  if (process.env.RIFF_SKIP_GPU_BUFFER_FLAGS !== '1') {
    app.commandLine.appendSwitch('disable-gpu-memory-buffer-video-frames');
  }
}

if (process.platform === 'win32') {
  enabledFeatures.push('HardwareMediaKeyHandling', 'MediaSessionService');
  app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationGuideModelDownloading,Translate');
}

if (enabledFeatures.length > 0) {
  app.commandLine.appendSwitch('enable-features', enabledFeatures.join(','));
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('renderer-process-limit', '1');
app.commandLine.appendSwitch('disk-cache-size', String(32 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(32 * 1024 * 1024));
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-speech-api');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=384 --expose-gc');
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

let activeMainWindowRef = null;

function performAppMemoryTrim() {
  try {
    if (global.gc) global.gc();
  } catch (_) {}
  try {
    const win = activeMainWindowRef;
    if (win && !win.isDestroyed() && (!win.isVisible() || win.isMinimized())) {
      win.webContents.executeJavaScript(
        'if (window.electronAPI && window.electronAPI.clearWebFrameCache) window.electronAPI.clearWebFrameCache(); if (typeof window.gc === "function") window.gc();',
        true
      ).catch(() => {});
    }
  } catch (_) {}
}

setInterval(performAppMemoryTrim, 180000).unref();
app.on('ready', () => {
  const cleanUA = (app.userAgentFallback || '').replace(/\s*Electron\/[^\s]+/gi, '').replace(/\s*riff\/[^\s]+/gi, '');
  if (cleanUA) app.userAgentFallback = cleanUA;
});

const extraFlags = (process.env.RIFF_FLAGS || '').split(';').map((s) => s.trim()).filter(Boolean);
for (const flag of extraFlags) {
  const eq = flag.indexOf('=');
  if (eq > 0) app.commandLine.appendSwitch(flag.slice(0, eq), flag.slice(eq + 1));
  else app.commandLine.appendSwitch(flag);
}

if (process.env.RIFF_DEBUG === '1') {
  app.whenReady().then(async () => {
    console.log('[gpu] features', JSON.stringify(app.getGPUFeatureStatus()));
    try {
      console.log('[gpu] info', JSON.stringify(await app.getGPUInfo('basic')));
    } catch (e) {}
    setInterval(() => {
      const rows = app.getAppMetrics().map((m) => `${m.type}:${Math.round(m.cpu.percentCPUUsage)}%`);
      console.log('[cpu]', rows.join('  '));
    }, 5000).unref();
  });
}

if (process.argv.includes('lyrics') || process.argv.includes('--lyrics')) {
  const cliPath = path.join(__dirname, 'cli.js');
  const child = spawn(process.execPath, [cliPath, 'lyrics'], { stdio: 'inherit', env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) });
  child.on('exit', (code) => process.exit(code || 0));
} else {
  runGUI();
}

function runGUI() {
  let mainWindow = null;
  const allowMulti = !!readStartupConfig().multiInstance;
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock && !allowMulti) { app.quit(); return; }
  if (!gotLock && allowMulti) app.setPath('userData', `${app.getPath('userData')}-instance-${process.pid}`);

  const { startServer, PORT, getServerToken } = require('../server/server');
  const discordRPC = require('./discord');

  let youtubePlaybackWindow = null;
  let serverPort = PORT;
  let tray = null;
  let isQuitting = false;
  let trayOnClose = process.platform !== 'linux';
  let isMiniWindow = false;
  let preMiniBounds = null;
  let isCreatingWindow = false;
  let pendingActivateOnReady = false;
  let lastMainRevealAt = 0;

  function hasVisibleDisplayOverlap(bounds) {
    if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return false;
    if (bounds.width < 400 || bounds.height < 300) return false;
    const right = bounds.x + bounds.width;
    const bottom = bounds.y + bounds.height;
    return screen.getAllDisplays().some((d) => {
      const wa = d && d.workArea;
      if (!wa) return false;
      const overlapW = Math.min(right, wa.x + wa.width) - Math.max(bounds.x, wa.x);
      const overlapH = Math.min(bottom, wa.y + wa.height) - Math.max(bounds.y, wa.y);
      return overlapW >= 120 && overlapH >= 80;
    });
  }

  function bringMainWindowToFront() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      pendingActivateOnReady = true;
      if (app.isReady() && !isCreatingWindow && !isQuitting) {
        createWindow();
      }
      return;
    }
    islandSuppressedUntilFocus = false;
    try { mainWindow.setSkipTaskbar(false); } catch (_) {}
    if (!isMiniWindow && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) {
      try {
        const cur = mainWindow.getBounds();
        if (!hasVisibleDisplayOverlap(cur)) {
          mainWindow.setBounds(clampBoundsToDisplay(cur));
        }
      } catch (_) {}
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    lastMainRevealAt = Date.now();
    if (process.platform === 'win32') {
      const keepOnTop = Boolean(isMiniWindow);
      try {
        mainWindow.setAlwaysOnTop(true);
        if (typeof mainWindow.moveTop === 'function') mainWindow.moveTop();
        mainWindow.show();
        mainWindow.focus();
      } catch (_) {}
      setTimeout(() => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.setAlwaysOnTop(keepOnTop);
            mainWindow.focus();
          }
        } catch (_) {}
      }, 180);
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
    if (typeof syncOsIslandVisibility === 'function') {
      syncOsIslandVisibility();
    }
  }

  app.on('second-instance', () => {
    if (allowMulti) return;
    bringMainWindowToFront();
  });

  const windowStatePath = path.join(app.getPath('userData'), 'window-state.json');
  const CACHE_FILE = path.join(app.getPath('userData'), 'cache.json');

  const PRIMARY_STORAGE_FILE = path.join(__dirname, '../storage.json');
  const FALLBACK_STORAGE_FILE = path.join(app.getPath('userData'), 'storage.json');

  function getActiveStorageFile() {
    if (app.commandLine.hasSwitch('user-data-dir')) {
      return FALLBACK_STORAGE_FILE;
    }
    if (process.platform === 'darwin' || app.isPackaged) {
      return FALLBACK_STORAGE_FILE;
    }
    try {
      fs.accessSync(path.dirname(PRIMARY_STORAGE_FILE), fs.constants.W_OK);
      return PRIMARY_STORAGE_FILE;
    } catch (_) {
      return FALLBACK_STORAGE_FILE;
    }
  }

  function readStorageDiskSync() {
    const file = getActiveStorageFile();
    try {
      if (fs.existsSync(file)) {
        const raw = fs.readFileSync(file, 'utf8').trim();
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return parsed;
        }
      }
    } catch (e) {
      console.warn('[riff] storage.json read warning:', e.message);
    }
    return null;
  }

  const STORAGE_BACKUP_DIR = path.join(app.getPath('userData'), 'backups');
  const MAX_STORAGE_BACKUPS = 5;
  const AUTO_BACKUP_INTERVAL_MS = 30 * 60 * 1000;
  let lastAutoBackupAt = 0;
  let storageWriteChain = Promise.resolve();

  function formatBackupStamp(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  async function writeStorageBackupAsync(jsonStr, force = false) {
    if (!jsonStr || jsonStr.length < 4) return null;
    const now = Date.now();
    if (!force && (now - lastAutoBackupAt) < AUTO_BACKUP_INTERVAL_MS) return null;
    lastAutoBackupAt = now;
    try {
      await fs.promises.mkdir(STORAGE_BACKUP_DIR, { recursive: true });
      const fileName = `storage-${formatBackupStamp(new Date(now))}.json`;
      const dest = path.join(STORAGE_BACKUP_DIR, fileName);
      const tmp = dest + '.tmp';
      await fs.promises.writeFile(tmp, jsonStr, 'utf8');
      await fs.promises.rename(tmp, dest);
      const entries = (await fs.promises.readdir(STORAGE_BACKUP_DIR))
        .filter((f) => /^storage-\d{8}-\d{6}\.json$/.test(f))
        .sort();
      while (entries.length > MAX_STORAGE_BACKUPS) {
        const oldest = entries.shift();
        if (oldest) await fs.promises.unlink(path.join(STORAGE_BACKUP_DIR, oldest)).catch(() => {});
      }
      return dest;
    } catch (_) {
      return null;
    }
  }

  function writeStorageDiskSync(data) {
    if (!data || typeof data !== 'object') return;
    const file = getActiveStorageFile();
    const tmpFile = `${file}.${process.pid}.tmp`;
    const serialized = JSON.stringify(data);
    try {
      fs.writeFileSync(tmpFile, serialized, 'utf8');
      fs.renameSync(tmpFile, file);
    } catch (_) {
      try { fs.unlinkSync(tmpFile); } catch (_) {}
      try {
        fs.writeFileSync(FALLBACK_STORAGE_FILE, serialized, 'utf8');
      } catch (_) {}
    }
  }

  function writeStorageDiskAsync(data) {
    if (!data || typeof data !== 'object') return Promise.resolve();
    const file = getActiveStorageFile();
    const serialized = JSON.stringify(data);
    storageWriteChain = storageWriteChain.then(async () => {
      const tmpFile = `${file}.${process.pid}.tmp`;
      try {
        await fs.promises.writeFile(tmpFile, serialized, 'utf8');
        await fs.promises.rename(tmpFile, file);
      } catch (_) {
        await fs.promises.unlink(tmpFile).catch(() => {});
        try {
          await fs.promises.writeFile(FALLBACK_STORAGE_FILE, serialized, 'utf8');
        } catch (_) {}
      }
      await writeStorageBackupAsync(serialized, false);
    }).catch(() => {});
    return storageWriteChain;
  }

  let storageFlushTimer = null;
  let latestStorageSnapshot = null;
  let storageDirty = false;

  ipcMain.on('storage-get-all-sync', (event) => {
    event.returnValue = latestStorageSnapshot || readStorageDiskSync();
  });

  ipcMain.on('storage-save-batch', (event, data) => {
    if (!data || typeof data !== 'object') return;
    latestStorageSnapshot = data;
    storageDirty = true;
    if (storageFlushTimer) clearTimeout(storageFlushTimer);
    storageFlushTimer = setTimeout(() => {
      storageFlushTimer = null;
      storageDirty = false;
      writeStorageDiskAsync(latestStorageSnapshot);
    }, 320);
  });

  ipcMain.on('storage-save-sync', (event, data) => {
    if (data && typeof data === 'object') {
      if (storageFlushTimer) { clearTimeout(storageFlushTimer); storageFlushTimer = null; }
      latestStorageSnapshot = data;
      storageDirty = false;
      writeStorageDiskSync(latestStorageSnapshot);
    }
    event.returnValue = true;
  });

  ipcMain.handle('storage-backup-now', async () => {
    const snap = latestStorageSnapshot || readStorageDiskSync();
    if (!snap) return { ok: false, error: 'Belum ada data storage untuk dicadangkan.' };
    const saved = await writeStorageBackupAsync(JSON.stringify(snap), true);
    if (!saved) return { ok: false, error: 'Gagal menulis file cadangan.' };
    return { ok: true, path: saved, dir: STORAGE_BACKUP_DIR };
  });

  ipcMain.handle('storage-list-backups', async () => {
    try {
      if (!fs.existsSync(STORAGE_BACKUP_DIR)) return { ok: true, dir: STORAGE_BACKUP_DIR, backups: [] };
      const names = (await fs.promises.readdir(STORAGE_BACKUP_DIR))
        .filter((f) => /^storage-\d{8}-\d{6}\.json$/.test(f))
        .sort()
        .reverse();
      const backups = [];
      for (const name of names) {
        try {
          const st = await fs.promises.stat(path.join(STORAGE_BACKUP_DIR, name));
          backups.push({ name, size: st.size, mtimeMs: st.mtimeMs });
        } catch (_) {}
      }
      return { ok: true, dir: STORAGE_BACKUP_DIR, backups };
    } catch (err) {
      return { ok: false, dir: STORAGE_BACKUP_DIR, backups: [], error: err.message };
    }
  });

  app.on('before-quit', () => {
    if (storageFlushTimer) {
      clearTimeout(storageFlushTimer);
      storageFlushTimer = null;
    }
    if (storageDirty && latestStorageSnapshot) {
      storageDirty = false;
      writeStorageDiskSync(latestStorageSnapshot);
    }
  });

  ipcMain.handle('cache-read', async () => {
    try {
      if (fs.existsSync(CACHE_FILE)) {
        return JSON.parse(await fs.promises.readFile(CACHE_FILE, 'utf8'));
      }
    } catch (_) {}
    return null;
  });

  let cacheWriteChain = Promise.resolve();
  ipcMain.on('cache-write', (event, data) => {
    if (!data || typeof data !== 'object') return;
    const serialized = JSON.stringify(data);
    cacheWriteChain = cacheWriteChain.then(async () => {
      const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
      try {
        await fs.promises.writeFile(tmp, serialized, 'utf8');
        await fs.promises.rename(tmp, CACHE_FILE);
      } catch (_) {
        await fs.promises.unlink(tmp).catch(() => {});
      }
    }).catch(() => {});
  });

  function readWindowState() {
    try {
      const raw = fs.readFileSync(windowStatePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function clampBoundsToDisplay(bounds) {
    const primaryDisplay = screen.getPrimaryDisplay();
    const primaryWorkArea = primaryDisplay.workArea;
    const scaleFactor = primaryDisplay.scaleFactor;

    const sourceBounds = bounds && Number.isFinite(bounds.width) && Number.isFinite(bounds.height)
    ? { ...bounds }
    : {};

    const minW = 800;
    const minH = 540;

    const width = Math.max(minW, Math.min(sourceBounds.width || 0, primaryWorkArea.width));
    const height = Math.max(minH, Math.min(sourceBounds.height || 0, primaryWorkArea.height));

    const display = screen.getDisplayMatching({
      x: sourceBounds.x ?? primaryWorkArea.x,
      y: sourceBounds.y ?? primaryWorkArea.y,
      width,
      height
    }) || primaryDisplay;

    const workArea = display.workArea;
    const x = Math.min(
      Math.max(sourceBounds.x ?? workArea.x + Math.round((workArea.width - width) / 2), workArea.x),
                       workArea.x + Math.max(0, workArea.width - width)
    );
    const y = Math.min(
      Math.max(sourceBounds.y ?? workArea.y + Math.round((workArea.height - height) / 2), workArea.y),
                       workArea.y + Math.max(0, workArea.height - height)
    );

    return { x, y, width, height };
  }

  function getResponsiveWindowBounds() {
    const { workArea } = screen.getPrimaryDisplay();
    const persisted = readWindowState();
    const responsiveBounds = {
      width: Math.round(workArea.width * 0.82),
      height: Math.round(workArea.height * 0.86),
      x: workArea.x + Math.round(workArea.width * 0.09),
      y: workArea.y + Math.round(workArea.height * 0.07)
    };
    const merged = {
      ...responsiveBounds,
      ...(persisted && persisted.bounds ? persisted.bounds : {})
    };
    return clampBoundsToDisplay(merged);
  }

  function persistWindowState() {
    if (isMiniWindow) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMaximized = mainWindow.isMaximized();
    const isFullScreen = mainWindow.isFullScreen();
    const bounds = isMaximized || isFullScreen ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    try {
      fs.mkdirSync(path.dirname(windowStatePath), { recursive: true });
      fs.writeFileSync(windowStatePath, JSON.stringify({
        bounds,
        isMaximized,
        isFullScreen
      }, null, 2));
    } catch (error) {
      console.warn('Failed to persist window state:', error);
    }
  }

  async function createWindow() {
    if (isCreatingWindow || (mainWindow && !mainWindow.isDestroyed())) return;
    isCreatingWindow = true;
    try {
      serverPort = await startServer(PORT);
      // Virgin-PC online readiness: auto-download yt-dlp & ffmpeg in background if missing on a fresh machine
      if (!resolveBinary('yt-dlp') || !resolveBinary('ffmpeg')) {
        setTimeout(() => {
          try {
            require('../server/tools').ensureTools().catch(() => {});
          } catch (_) {}
        }, 1500).unref();
      }
      const firstRun = !tutorialDone();
      const initialBounds = getResponsiveWindowBounds();
      const savedState = readWindowState();

      mainWindow = new BrowserWindow({
        x: initialBounds.x,
        y: initialBounds.y,
        width: initialBounds.width,
        height: initialBounds.height,
        minWidth: 800,
        minHeight: 540,
        backgroundColor: '#07060b',
        title: 'NESS',
        icon: resolveAppIconPath(),
        frame: IS_MAC,
        titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
        ...(IS_MAC ? { trafficLightPosition: { x: 14, y: 13 } } : {}),
        show: false,
        useContentSize: true,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          additionalArguments: [`--riff-token=${getServerToken()}`, `--ness-port=${serverPort}`],
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: true,
          backgroundThrottling: false,
          spellcheck: false
        }
      });

      if (savedState?.isMaximized) {
        mainWindow.maximize();
      }
      activeMainWindowRef = mainWindow;
      mainWindow.on('closed', () => {
        if (activeMainWindowRef === mainWindow) activeMainWindowRef = null;
      });

      // Zero-glitch boot gate: wait for BOTH ready-to-show AND NESS Bento UI ready IPC (with 1.2s failsafe)
      let readyToShowFired = false;
      let uiReadyFired = false;
      let mainShownOnce = false;
      let showFailsafeTimer = null;
      const revealMainWindow = () => {
        if (mainShownOnce || !mainWindow || mainWindow.isDestroyed()) return;
        mainShownOnce = true;
        if (showFailsafeTimer) {
          clearTimeout(showFailsafeTimer);
          showFailsafeTimer = null;
        }
        pendingActivateOnReady = false;
        bringMainWindowToFront();
      };
      showFailsafeTimer = setTimeout(revealMainWindow, 1200);

      mainWindow.once('ready-to-show', () => {
        readyToShowFired = true;
        if (uiReadyFired || pendingActivateOnReady) revealMainWindow();
      });

      ipcMain.removeAllListeners('ness-ui-ready');
      ipcMain.on('ness-ui-ready', () => {
        uiReadyFired = true;
        if (readyToShowFired || (mainWindow && !mainWindow.isDestroyed())) {
          revealMainWindow();
        }
      });

      let _trimDebounceTimer = null;
      const scheduleWindowTrim = (delayMs = 1500) => {
        if (_trimDebounceTimer) clearTimeout(_trimDebounceTimer);
        _trimDebounceTimer = setTimeout(() => {
          _trimDebounceTimer = null;
          performAppMemoryTrim();
        }, delayMs);
      };

      mainWindow.on('blur', () => scheduleWindowTrim(1500));
      mainWindow.on('minimize', () => scheduleWindowTrim(400));
      mainWindow.on('hide', () => scheduleWindowTrim(400));

      // Always boot straight into NESS Bento UI (no legacy Riff onboarding wizard flash)
      if (firstRun) {
        try { markTutorialDone(); } catch (_) {}
      }
      mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

      mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        shell.openExternal(url);
        return { action: 'deny' };
      });

      mainWindow.webContents.on('did-finish-load', () => {
        try {
          const curUrl = mainWindow.webContents.getURL() || '';
          if (curUrl.includes('index.html')) {
            if (mainWindow.webContents.navigationHistory?.clear) {
              mainWindow.webContents.navigationHistory.clear();
            } else if (mainWindow.webContents.clearHistory) {
              mainWindow.webContents.clearHistory();
            }
          }
        } catch (_) {}
      });

      mainWindow.on('minimize', () => {
        safeSend(mainWindow, 'window-visibility', false);
        syncOsIslandVisibility();
        if (global.gc) global.gc();
      });

      mainWindow.on('blur', () => {
        syncOsIslandVisibility();
        if (global.gc) global.gc();
      });

      mainWindow.on('focus', () => {
        islandSuppressedUntilFocus = false;
        syncOsIslandVisibility();
      });

      mainWindow.on('restore', () => {
        safeSend(mainWindow, 'window-visibility', true);
        syncOsIslandVisibility();
        scheduleWindowsThumbarSync(lastThumbarPlaying);
      });

      mainWindow.on('hide', () => {
        safeSend(mainWindow, 'window-visibility', false);
        syncOsIslandVisibility();
        updateTrayMenu();
      });

      mainWindow.on('show', () => {
        safeSend(mainWindow, 'window-visibility', true);
        syncOsIslandVisibility();
        scheduleWindowsThumbarSync(lastThumbarPlaying);
        updateTrayMenu();
      });
      mainWindow.once('focus', () => {
        scheduleWindowsThumbarSync(lastThumbarPlaying);
      });
      mainWindow.on('resize', persistWindowState);
      mainWindow.on('move', persistWindowState);
      mainWindow.on('maximize', persistWindowState);
      mainWindow.on('unmaximize', persistWindowState);
      mainWindow.on('enter-full-screen', persistWindowState);
      mainWindow.on('leave-full-screen', persistWindowState);
      mainWindow.on('close', (e) => {
        persistWindowState();
        if (trayOnClose && tray && !isQuitting) {
          e.preventDefault();
          mainWindow.hide();
          syncOsIslandVisibility();
        } else if (islandWindow && !islandWindow.isDestroyed()) {
          try { islandWindow.destroy(); } catch (_) {}
          islandWindow = null;
        }
      });

      discordRPC.initRPC();
    } finally {
      isCreatingWindow = false;
    }
  }

  // ==========================================================================
  // OS-Level Always-On-Top Liquid Glass Dynamic Island Window (Above All Apps)
  // Uses Tight-Bounds Native Hit Window (zero WS_EX_TRANSPARENT click-through bugs!)
  // ==========================================================================
  let islandWindow = null;
  let islandEnabled = true;
  let islandPinnedAlways = false;
  let islandPassthroughMode = false;
  let islandIsPlaying = false;
  let islandSessionActive = false;
  let islandTransitionUntil = 0;
  let islandSuppressedUntilFocus = false;
  let islandLastState = null;
  let islandHitRect = null;
  let islandCompactWidthPx = 300;
  let islandInteractiveState = false;
  let islandHoverState = false;
  let islandCursorEnteredPhysically = false;
  let islandLastCursorPt = null;
  let islandOutsideSince = 0;
  let islandShrinkTimer = null;
  let islandHitPollTimer = null;

  function setIslandPassthroughMode(enabled) {
    const next = Boolean(enabled);
    islandPassthroughMode = next;
    if (islandWindow && !islandWindow.isDestroyed()) {
      if (next) {
        if (islandShrinkTimer) {
          clearTimeout(islandShrinkTimer);
          islandShrinkTimer = null;
        }
        islandHoverState = false;
        islandInteractiveState = false;
        islandCursorEnteredPhysically = false;
        islandOutsideSince = 0;
        safeSend(islandWindow, 'island-hover', false);
        applyIslandWindowBounds(false);
        setIslandIgnoreMouseSafe(true);
      } else {
        setIslandIgnoreMouseSafe(false);
      }
      safeSend(islandWindow, 'island-passthrough', next);
    }
    safeSend(mainWindow, 'island-passthrough', next);
    try { updateTrayMenu(); } catch (_) {}
    return { passthrough: islandPassthroughMode };
  }

  function setIslandIgnoreMouseSafe(ignore) {
    if (!islandWindow || islandWindow.isDestroyed()) return;
    const next = Boolean(ignore);
    if (islandWindow._lastIgnoreMouse === next) return;
    islandWindow._lastIgnoreMouse = next;
    try { islandWindow.setIgnoreMouseEvents(next); } catch (_) {}
  }

  function computeIslandWindowBounds(expanded) {
    const primary = screen.getPrimaryDisplay();
    const wa = primary.workArea || primary.bounds;
    // Match .stage { padding: 14px 28px 28px } so outer shadow fades to 0% alpha well before window edges (zero transparent box on bright pages)
    const compactW = Math.min(540, Math.max(266, Math.round(islandCompactWidthPx || 300) + 64));
    const w = expanded ? Math.min(wa.width - 16, Math.max(544, compactW)) : compactW;
    const h = expanded ? 304 : 88;
    const x = Math.round(wa.x + (wa.width - w) / 2);
    const y = Math.round(wa.y);
    return { x, y, width: w, height: h };
  }

  function applyIslandWindowBounds(expanded) {
    if (!islandWindow || islandWindow.isDestroyed()) return;
    try {
      const target = computeIslandWindowBounds(expanded);
      const cur = islandWindow.getBounds();
      if (
        Math.abs(cur.x - target.x) > 1 ||
        Math.abs(cur.y - target.y) > 1 ||
        Math.abs(cur.width - target.width) > 2 ||
        Math.abs(cur.height - target.height) > 2
      ) {
        islandWindow.setBounds(target, false);
      }
    } catch (_) {}
  }

  function setIslandExpandedState(expanded) {
    if (islandShrinkTimer) {
      clearTimeout(islandShrinkTimer);
      islandShrinkTimer = null;
    }
    const next = islandPassthroughMode ? false : Boolean(expanded);
    islandInteractiveState = next;
    if (!islandWindow || islandWindow.isDestroyed()) {
      islandHoverState = next;
      return;
    }
    if (next) {
      setIslandIgnoreMouseSafe(false);
      applyIslandWindowBounds(true);
      if (!islandHoverState) {
        islandHoverState = true;
        safeSend(islandWindow, 'island-hover', true);
      }
    } else {
      if (islandHoverState) {
        islandHoverState = false;
        safeSend(islandWindow, 'island-hover', false);
      }
      islandShrinkTimer = setTimeout(() => {
        islandShrinkTimer = null;
        if (!islandHoverState) applyIslandWindowBounds(false);
      }, 220);
    }
  }

  function stopIslandHitPolling() {
    if (islandHitPollTimer) {
      clearInterval(islandHitPollTimer);
      islandHitPollTimer = null;
    }
    if (islandShrinkTimer) {
      clearTimeout(islandShrinkTimer);
      islandShrinkTimer = null;
    }
    islandOutsideSince = 0;
    islandCursorEnteredPhysically = false;
    islandLastCursorPt = null;
    if (islandHoverState && islandWindow && !islandWindow.isDestroyed()) {
      safeSend(islandWindow, 'island-hover', false);
    }
    islandInteractiveState = false;
    islandHoverState = false;
  }

  function startIslandHitPolling() {
    if (islandHitPollTimer) return;
    islandHitPollTimer = setInterval(() => {
      if (!islandWindow || islandWindow.isDestroyed() || !islandWindow.isVisible()) {
        stopIslandHitPolling();
        return;
      }
      if (islandPassthroughMode) {
        if (islandHoverState) setIslandExpandedState(false);
        // Keep 90% of Island click-through, EXCEPT the tiny ghost-unlock icon so 1 click restores Island directly!
        try {
          const pt = screen.getCursorScreenPoint();
          const b = islandWindow.getBounds();
          const ur = islandHitRect && islandHitRect.unlockRect;
          let overUnlock = false;
          if (ur && Number.isFinite(ur.left) && Number.isFinite(ur.right)) {
            const pad = 6;
            overUnlock = (
              pt.x >= b.x + ur.left - pad &&
              pt.x <= b.x + ur.right + pad &&
              pt.y >= b.y + ur.top - pad &&
              pt.y <= b.y + ur.bottom + pad
            );
          } else {
            // Fallback right-side unlock badge zone (respecting 28px shadow margin)
            overUnlock = (
              pt.x >= b.x + b.width - 76 &&
              pt.x <= b.x + b.width - 26 &&
              pt.y >= b.y + 12 &&
              pt.y <= b.y + 62
            );
          }
          if (overUnlock !== Boolean(islandWindow._ghostUnlockActive)) {
            islandWindow._ghostUnlockActive = overUnlock;
            setIslandIgnoreMouseSafe(!overUnlock);
          }
        } catch (_) {}
        return;
      }
      if (islandWindow._ghostUnlockActive) {
        islandWindow._ghostUnlockActive = false;
      }
      try {
        const pt = screen.getCursorScreenPoint();
        const cursorMoved = Boolean(
          islandLastCursorPt && (pt.x !== islandLastCursorPt.x || pt.y !== islandLastCursorPt.y)
        );
        islandLastCursorPt = { x: pt.x, y: pt.y };

        const b = islandWindow.getBounds();
        const pad = islandHoverState ? 10 : 4;
        const hr = islandHitRect && Number.isFinite(islandHitRect.left) && Number.isFinite(islandHitRect.right)
          ? islandHitRect
          : { left: 28, top: 14, right: Math.max(60, b.width - 28), bottom: Math.max(54, b.height - 28) };
        const inside = (
          pt.x >= b.x + hr.left - pad &&
          pt.x <= b.x + hr.right + pad &&
          pt.y >= b.y + hr.top - pad &&
          pt.y <= b.y + hr.bottom + pad
        );
        // Keep empty 28px transparent shadow margins click-through so browser tabs near top edge stay clickable!
        setIslandIgnoreMouseSafe(!inside && !islandHoverState);
        if (inside) {
          islandCursorEnteredPhysically = true;
          islandOutsideSince = 0;
          if (!islandHoverState) {
            setIslandExpandedState(true);
          }
        } else if (islandHoverState && (islandCursorEnteredPhysically || cursorMoved)) {
          if (!islandOutsideSince) islandOutsideSince = Date.now();
          if (Date.now() - islandOutsideSince > 280) {
            islandOutsideSince = 0;
            islandCursorEnteredPhysically = false;
            setIslandExpandedState(false);
          }
        }
      } catch (_) {}
    }, 45);
    if (typeof islandHitPollTimer.unref === 'function') islandHitPollTimer.unref();
  }

  function ensureOsIslandWindow() {
    if (islandWindow && !islandWindow.isDestroyed()) return islandWindow;
    const initBounds = computeIslandWindowBounds(false);

    islandWindow = new BrowserWindow({
      x: initBounds.x,
      y: initBounds.y,
      width: initBounds.width,
      height: initBounds.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      thickFrame: false,
      roundedCorners: false,
      alwaysOnTop: true,
      focusable: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        backgroundThrottling: true
      }
    });

    try {
      islandWindow.setAlwaysOnTop(true, 'screen-saver');
      islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      setIslandIgnoreMouseSafe(islandPassthroughMode);
    } catch (_) {}

    islandWindow.loadFile(path.join(__dirname, '../renderer/island.html'));
    islandWindow.webContents.once('did-finish-load', () => {
      try { islandWindow.webContents.setZoomFactor(1.0); } catch (_) {}
      if (islandLastState) safeSend(islandWindow, 'island-state', islandLastState);
      safeSend(islandWindow, 'island-passthrough', islandPassthroughMode);
      syncOsIslandVisibility();
    });
    islandWindow.on('closed', () => {
      stopIslandHitPolling();
      islandHitRect = null;
      islandWindow = null;
    });
    return islandWindow;
  }

  function syncOsIslandVisibility() {
    if (!islandEnabled) {
      stopIslandHitPolling();
      if (islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()) {
        islandWindow.hide();
      }
      safeSend(mainWindow, 'island-os-visibility', false);
      return;
    }
    const mainFocused = Boolean(
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized() &&
      mainWindow.isFocused()
    );
    const shouldShowOs = islandPinnedAlways || (
      !islandSuppressedUntilFocus &&
      !mainFocused &&
      (islandIsPlaying || islandSessionActive || islandHoverState || Date.now() < islandTransitionUntil)
    );
    if (shouldShowOs) {
      const win = ensureOsIslandWindow();
      if (win && !win.isDestroyed()) {
        try {
          applyIslandWindowBounds(islandPassthroughMode ? false : islandHoverState);
          setIslandIgnoreMouseSafe(islandPassthroughMode ? true : !islandHoverState);
          win.setAlwaysOnTop(true, 'screen-saver');
        } catch (_) {}
        if (!win.isVisible()) {
          win.showInactive();
        }
        startIslandHitPolling();
        if (islandLastState) safeSend(win, 'island-state', islandLastState);
        safeSend(win, 'island-passthrough', islandPassthroughMode);
        safeSend(mainWindow, 'island-os-visibility', true);
      }
    } else {
      stopIslandHitPolling();
      if (islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()) {
        islandWindow.hide();
      }
      safeSend(mainWindow, 'island-os-visibility', false);
    }
  }

  ipcMain.removeAllListeners('island-update');
  ipcMain.on('island-update', (_e, payload) => {
    islandLastState = payload || null;
    const nextPlaying = Boolean(payload && payload.isPlaying);
    const nextSession = Boolean(payload && (payload.isSessionActive || nextPlaying));
    const playingChanged = nextPlaying !== islandIsPlaying;
    const sessionChanged = nextSession !== islandSessionActive;
    islandIsPlaying = nextPlaying;
    islandSessionActive = nextSession;
    if (payload && Number.isFinite(Number(payload.widthPx)) && Number(payload.widthPx) >= 200) {
      const nextW = Math.round(Math.min(460, Math.max(210, Number(payload.widthPx))));
      if (Math.abs(nextW - islandCompactWidthPx) > 2) {
        islandCompactWidthPx = nextW;
        if (!islandHoverState && islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()) {
          applyIslandWindowBounds(false);
        }
      }
    }
    if (islandWindow && !islandWindow.isDestroyed() && islandLastState) {
      safeSend(islandWindow, 'island-state', islandLastState);
    }
    if (playingChanged || sessionChanged) {
      syncOsIslandVisibility();
      if (playingChanged) updateWindowsThumbar(nextPlaying);
    }
  });

  ipcMain.removeAllListeners('island-hit-rect');
  ipcMain.on('island-hit-rect', (_e, rect) => {
    if (!rect || typeof rect !== 'object') return;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    const width = Number(rect.width);
    const height = Number(rect.height);
    if ([left, top, right, bottom, width, height].every(Number.isFinite)) {
      const ur = rect.unlockRect && typeof rect.unlockRect === 'object' ? rect.unlockRect : null;
      const unlockRect = (ur && [ur.left, ur.top, ur.right, ur.bottom].every((v) => Number.isFinite(Number(v))))
        ? { left: Number(ur.left), top: Number(ur.top), right: Number(ur.right), bottom: Number(ur.bottom) }
        : null;
      islandHitRect = { left, top, right, bottom, width, height, unlockRect };
    }
  });

  ipcMain.removeAllListeners('island-set-interactive');
  ipcMain.on('island-set-interactive', (_e, interactive) => {
    if (!islandWindow || islandWindow.isDestroyed()) return;
    if (islandPassthroughMode) return;
    if (interactive) {
      islandOutsideSince = 0;
      setIslandExpandedState(true);
    } else if (!islandCursorEnteredPhysically) {
      setIslandExpandedState(false);
    }
  });

  ipcMain.removeHandler('island-set-passthrough');
  ipcMain.handle('island-set-passthrough', (_e, enabled) => setIslandPassthroughMode(Boolean(enabled)));

  ipcMain.removeAllListeners('island-action');
  ipcMain.on('island-action', (_e, cmd) => {
    if (!cmd || !cmd.action) return;
    if (cmd.action === 'toggle-passthrough') {
      setIslandPassthroughMode(!islandPassthroughMode);
      return;
    }
    if (cmd.action === 'unpin') {
      islandPinnedAlways = false;
      islandSuppressedUntilFocus = true;
      stopIslandHitPolling();
      if (islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()) {
        islandWindow.hide();
      }
      safeSend(mainWindow, 'island-os-visibility', false);
      if (mainWindow && !mainWindow.isDestroyed()) {
        safeSend(mainWindow, 'island-command', { action: 'unpinned' });
      }
      return;
    }
    if (cmd.action === 'focus-main') {
      bringMainWindowToFront();
      return;
    }
    if (cmd.action === 'next' || cmd.action === 'prev' || cmd.action === 'seek' || cmd.action === 'toggle-play') {
      islandTransitionUntil = Date.now() + 6000;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      safeSend(mainWindow, 'island-command', cmd);
    }
  });

  ipcMain.removeHandler('island-set-mode');
  ipcMain.handle('island-set-mode', (_e, opts) => {
    if (opts && typeof opts.enabled === 'boolean') islandEnabled = opts.enabled;
    if (opts && typeof opts.pinnedAlways === 'boolean') {
      islandPinnedAlways = opts.pinnedAlways;
      if (opts.pinnedAlways) islandSuppressedUntilFocus = false;
    }
    syncOsIslandVisibility();
    return {
      enabled: islandEnabled,
      pinnedAlways: islandPinnedAlways,
      suppressedUntilFocus: islandSuppressedUntilFocus,
      visible: Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible())
    };
  });

  ipcMain.removeHandler('island-get-status');
  ipcMain.handle('island-get-status', () => ({
    enabled: islandEnabled,
    pinnedAlways: islandPinnedAlways,
    passthrough: islandPassthroughMode,
    suppressedUntilFocus: islandSuppressedUntilFocus,
    interactive: islandInteractiveState,
    hover: islandHoverState,
    cursor: (() => { try { return screen.getCursorScreenPoint(); } catch (_) { return null; } })(),
    hitRect: islandHitRect,
    exists: Boolean(islandWindow && !islandWindow.isDestroyed()),
    visible: Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()),
    alwaysOnTop: Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isAlwaysOnTop()),
    bounds: (islandWindow && !islandWindow.isDestroyed()) ? islandWindow.getBounds() : null
  }));

  ipcMain.removeHandler('open-system-pairing');
  ipcMain.handle('open-system-pairing', async (_e, mode) => {
    const target = String(mode || '').toLowerCase();
    try {
      if (process.platform === 'win32') {
        if (target === 'bluetooth') {
          await shell.openExternal('ms-settings:bluetooth');
          return { ok: true, mode: target };
        }
        if (target === 'cast') {
          await shell.openExternal('ms-settings-connectabledevices:devicediscovery');
          return { ok: true, mode: target };
        }
        if (target === 'sound') {
          await shell.openExternal('ms-settings:sound');
          return { ok: true, mode: target };
        }
      } else if (process.platform === 'darwin') {
        if (target === 'bluetooth') {
          await shell.openExternal('x-apple.systempreferences:com.apple.BluetoothSettings');
          return { ok: true, mode: target };
        }
        if (target === 'cast') {
          await shell.openExternal('x-apple.systempreferences:com.apple.Displays-Settings.extension');
          return { ok: true, mode: target };
        }
        if (target === 'sound') {
          await shell.openExternal('x-apple.systempreferences:com.apple.Sound-Settings.extension');
          return { ok: true, mode: target };
        }
      }
      return { ok: false, error: 'Unsupported pairing mode on this OS' };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Failed to open system pairing panel' };
    }
  });

  ipcMain.removeHandler('get-server-port');
  ipcMain.removeHandler('discord-rpc-get-enabled');
  ipcMain.removeHandler('discord-rpc-get-connected');
  ipcMain.removeHandler('discord-rpc-reconnect');
  ipcMain.removeHandler('account-export');
  ipcMain.removeHandler('account-import');
  ipcMain.removeHandler('pick-media');
  ipcMain.removeHandler('import-audio-files');
  ipcMain.removeHandler('pick-local-files');
  ipcMain.removeHandler('pick-local-folder');
  ipcMain.removeHandler('rescan-local-metadata');

  ipcMain.on('window-minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  });

    ipcMain.on('window-maximize', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
      }
    });

    ipcMain.on('window-close', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    });

    ipcMain.on('open-external', (e, u) => {
      if (/^https:\/\/(?:accounts\.spotify\.com|accounts\.google\.com|music\.youtube\.com|(?:www\.)?youtube\.com|ko-fi\.com|(?:www\.)?last\.fm|github\.com)\//i.test(String(u))) {
        shell.openExternal(String(u));
      }
    });

    const thumbarIconCache = new Map();
    function createThumbarIcon(type) {
      if (thumbarIconCache.has(type)) return thumbarIconCache.get(type);
      const W = 32, H = 32;
      const raw = Buffer.alloc((W * 4 + 1) * H, 0);
      const blendPx = (x, y, r, g, b, a = 255) => {
        const ix = Math.round(x), iy = Math.round(y);
        if (ix < 0 || ix >= W || iy < 0 || iy >= H) return;
        const off = iy * (W * 4 + 1) + 1 + ix * 4;
        const srcA = Math.max(0, Math.min(255, Math.round(a))) / 255;
        const dstA = raw[off + 3] / 255;
        const outA = srcA + dstA * (1 - srcA);
        if (outA <= 0) return;
        raw[off] = Math.round((r * srcA + raw[off] * dstA * (1 - srcA)) / outA);
        raw[off + 1] = Math.round((g * srcA + raw[off + 1] * dstA * (1 - srcA)) / outA);
        raw[off + 2] = Math.round((b * srcA + raw[off + 2] * dstA * (1 - srcA)) / outA);
        raw[off + 3] = Math.round(outA * 255);
      };
      // Subtle dark circular backdrop so crisp white media icons stay visible on BOTH Dark and Light Windows 11 taskbars
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const dx = x + 0.5 - 16;
          const dy = y + 0.5 - 16;
          const dist = Math.hypot(dx, dy);
          if (dist <= 15.2) {
            const edgeAlpha = dist <= 13.8 ? 196 : Math.max(0, Math.round((15.2 - dist) / 1.4 * 196));
            blendPx(x, y, 14, 14, 18, edgeAlpha);
          }
        }
      }
      const setPx = (x, y, a = 255) => blendPx(x, y, 255, 255, 255, a);
      const fillRect = (x0, y0, w, h) => {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) setPx(x, y, 255);
      };
      const fillTri = (x1, y1, x2, y2, x3, y3) => {
        const minX = Math.floor(Math.min(x1, x2, x3)), maxX = Math.ceil(Math.max(x1, x2, x3));
        const minY = Math.floor(Math.min(y1, y2, y3)), maxY = Math.ceil(Math.max(y1, y2, y3));
        const edge = (ax, ay, bx, by, px, py) => (px - ax) * (by - ay) - (py - ay) * (bx - ax);
        const area = edge(x1, y1, x2, y2, x3, y3);
        const sign = area < 0 ? -1 : 1;
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const w0 = edge(x2, y2, x3, y3, x + 0.5, y + 0.5) * sign;
            const w1 = edge(x3, y3, x1, y1, x + 0.5, y + 0.5) * sign;
            const w2 = edge(x1, y1, x2, y2, x + 0.5, y + 0.5) * sign;
            if (w0 >= 0 && w1 >= 0 && w2 >= 0) setPx(x, y, 255);
          }
        }
      };

      if (type === 'play') {
        fillTri(11, 8, 24, 16, 11, 24);
      } else if (type === 'pause') {
        fillRect(10, 8, 4, 16);
        fillRect(18, 8, 4, 16);
      } else if (type === 'prev') {
        fillRect(8, 9, 3, 14);
        fillTri(23, 9, 12, 16, 23, 23);
      } else if (type === 'next') {
        fillTri(9, 9, 20, 16, 9, 23);
        fillRect(21, 9, 3, 14);
      } else if (type === 'seek-back') {
        fillTri(16, 10, 7, 16, 16, 22);
        fillTri(24, 10, 15, 16, 24, 22);
      } else if (type === 'seek-forward') {
        fillTri(8, 10, 17, 16, 8, 22);
        fillTri(16, 10, 25, 16, 16, 22);
      }

      const crcTable = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
          let c = n;
          for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
          t[n] = c >>> 0;
        }
        return t;
      })();
      const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const chunk = (typeStr, dataBuf) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(dataBuf.length, 0);
        const tp = Buffer.from(typeStr, 'ascii');
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([tp, dataBuf])), 0);
        return Buffer.concat([len, tp, dataBuf, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
      ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
      const png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0))
      ]);
      const img = nativeImage.createFromBuffer(png);
      thumbarIconCache.set(type, img);
      return img;
    }

    let lastThumbarPlaying = false;
    let thumbarRetryTimers = [];
    function updateWindowsThumbar(isPlaying = false) {
      if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return;
      lastThumbarPlaying = !!isPlaying;
      // Never register ThumbarButtons before window is visible (causes Win32 TaskbarButtonCreated race)
      if (!mainWindow.isVisible()) return;
      try {
        mainWindow.setThumbarButtons([
          {
            tooltip: 'Sebelumnya',
            icon: createThumbarIcon('prev'),
            click: () => safeSend(mainWindow, 'media-control', 'prev')
          },
          {
            tooltip: 'Mundur 5d',
            icon: createThumbarIcon('seek-back'),
            click: () => safeSend(mainWindow, 'media-control', 'seek-back')
          },
          {
            tooltip: lastThumbarPlaying ? 'Jeda' : 'Putar',
            icon: createThumbarIcon(lastThumbarPlaying ? 'pause' : 'play'),
            click: () => safeSend(mainWindow, 'media-control', 'play-pause')
          },
          {
            tooltip: 'Maju 5d',
            icon: createThumbarIcon('seek-forward'),
            click: () => safeSend(mainWindow, 'media-control', 'seek-forward')
          },
          {
            tooltip: 'Berikutnya',
            icon: createThumbarIcon('next'),
            click: () => safeSend(mainWindow, 'media-control', 'next')
          }
        ]);
      } catch (_) {}
    }

    function scheduleWindowsThumbarSync(isPlaying = lastThumbarPlaying) {
      if (process.platform !== 'win32') return;
      lastThumbarPlaying = !!isPlaying;
      for (const t of thumbarRetryTimers) clearTimeout(t);
      thumbarRetryTimers = [];
      // Apply immediately + after Explorer TaskbarButtonCreated settles
      updateWindowsThumbar(lastThumbarPlaying);
      for (const delay of [250, 950]) {
        const timer = setTimeout(() => {
          updateWindowsThumbar(lastThumbarPlaying);
        }, delay);
        if (typeof timer.unref === 'function') timer.unref();
        thumbarRetryTimers.push(timer);
      }
    }

    let mainLogCount = 0;
    let mainLogReset = Date.now();
    ipcMain.on('log-error', (e, data) => {
      const now = Date.now();
      if (now - mainLogReset > 60000) {
        mainLogReset = now;
        mainLogCount = 0;
      }
      if (mainLogCount < 20) {
        mainLogCount++;
        if (data && typeof data === 'object') {
          logger.log(data.level || 'ERROR', data.message || '', data.stack || null);
        }
      }
    });

    ipcMain.handle('get-diagnostics', async () => {
      const lines = [`NESS ${app.getVersion()}`, `OS ${process.platform} ${process.arch} ${os.release()}`, `Electron ${process.versions.electron} Chromium ${process.versions.chrome} Node ${process.versions.node}`, `Locale ${app.getLocale()}`, `Data ${DATA_DIR}`];
      for (const name of ['yt-dlp', 'ffmpeg']) {
        const bin = resolveBinary(name);
        lines.push(`${name}: ${bin || 'NOT FOUND'}`);
      }
      lines.push('--- last log lines ---', ...tail(60));
      return lines.join('\n');
    });
    ipcMain.on('open-logs-folder', () => { shell.openPath(LOG_DIR); });

      ipcMain.handle('get-server-port', () => serverPort);
      ipcMain.handle('set-app-proxy', async (event, proxyUrl) => {
        try {
          const clean = String(proxyUrl || '').trim();
          const config = clean
            ? { proxyRules: clean, proxyBypassRules: '<local>,127.0.0.1,localhost' }
            : { mode: 'direct' };
          await session.defaultSession.setProxy(config);
          const googleSess = session.fromPartition('persist:riff-google');
          if (googleSess) await googleSess.setProxy(config);
          return { success: true };
        } catch (e) {
          return { success: false, error: e.message };
        }
      });
      ipcMain.handle('get-gpu-compositing', () => { try { return String(app.getGPUFeatureStatus().gpu_compositing || ''); } catch (e) { return ''; } });
      ipcMain.handle('launcher-info', () => getLauncherInfo());
      ipcMain.handle('install-launcher', () => {
        try {
          return installLauncher();
        } catch (err) {
          return { ok: false, error: err.message || String(err) };
        }
      });
      ipcMain.handle('get-audio-output-info', async () => getSystemAudioOutputInfo());
      require('./themes').register(() => mainWindow);
      require('./plugins').register(() => mainWindow);

      ipcMain.on('discord-rpc-update', (event, trackInfo) => {
        discordRPC.updatePresence(trackInfo);
        updateWindowsThumbar(true);
      });

      ipcMain.on('discord-rpc-clear', () => {
        discordRPC.clearPresence();
        updateWindowsThumbar(false);
      });

      ipcMain.on('discord-rpc-set-enabled', (event, enabled) => {
        discordRPC.setEnabled(enabled);
      });

      ipcMain.handle('discord-rpc-get-enabled', () => discordRPC.getEnabled());
      ipcMain.handle('discord-rpc-get-connected', () => discordRPC.getConnected());
      ipcMain.handle('discord-rpc-reconnect', () => {
        if (discordRPC && discordRPC.reconnectRPC) discordRPC.reconnectRPC();
        return true;
      });
      ipcMain.on('discord-rpc-reconnect', () => {
        if (discordRPC && discordRPC.reconnectRPC) discordRPC.reconnectRPC();
      });

      ipcMain.handle('get-cache-size', async () => {
        const fs = require('fs');
        const path = require('path');
        const os = require('os');
        const { session } = require('electron');

        let webSize = 0;
        try { webSize = await session.defaultSession.getCacheSize(); } catch(e) {}

        let audioSize = 0;
        const tracksDir = require('../shared/platform').CACHE_DIR;
        const thumbnailsDir = require('../shared/platform').THUMBNAILS_DIR;
        const audioExtRegex = /\.(opus|webm|m4a|mp3)$/i;
        try {
          if (fs.existsSync(tracksDir)) {
            for (const file of fs.readdirSync(tracksDir)) {
              if (audioExtRegex.test(file)) {
                try { audioSize += fs.statSync(path.join(tracksDir, file)).size; } catch(e) {}
              }
            }
          }
        } catch(e) {}
        try {
          if (fs.existsSync(thumbnailsDir)) {
            for (const file of fs.readdirSync(thumbnailsDir)) {
              try { audioSize += fs.statSync(path.join(thumbnailsDir, file)).size; } catch(e) {}
            }
          }
        } catch(e) {}

        return { audio: audioSize, web: webSize };
      });

      ipcMain.handle('clear-cache', async () => {
        const fs = require('fs');
        const path = require('path');
        const os = require('os');
        const { session } = require('electron');
        
        try { await session.defaultSession.clearCache(); } catch(e) {}
        try { await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }); } catch(e) {}

        const tracksDir = require('../shared/platform').CACHE_DIR;
        const thumbnailsDir = require('../shared/platform').THUMBNAILS_DIR;
        const audioExtRegex = /\.(opus|webm|m4a|mp3)$/i;
        try {
          if (fs.existsSync(tracksDir)) {
            for (const file of fs.readdirSync(tracksDir)) {
              if (audioExtRegex.test(file)) {
                try { fs.unlinkSync(path.join(tracksDir, file)); } catch(e) {}
              }
            }
          }
        } catch(e) {}
        try {
          if (fs.existsSync(thumbnailsDir)) {
            for (const file of fs.readdirSync(thumbnailsDir)) {
              try { fs.unlinkSync(path.join(thumbnailsDir, file)); } catch(e) {}
            }
          }
        } catch(e) {}

        return true;
      });

      ipcMain.handle('pick-media', async () => {
        const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'Media', extensions: ['png','jpg','jpeg','webp','gif','mp4','webm'] }] });
        return r.canceled ? null : pathToFileURL(r.filePaths[0]).href;
      });

      ipcMain.handle('import-audio-files', async () => {
        const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections', 'openDirectory'], filters: [{ name: 'Audio', extensions: ['mp3','wav','flac','opus','ogg','oga','m4a','aac','webm','weba'] }] });
        if (r.canceled) return [];
        const AUDIO_EXT = new Set(['mp3','wav','flac','opus','ogg','oga','m4a','aac','webm','weba']);
        const sources = [];
        for (const p of r.filePaths) {
          const st = fs.statSync(p);
          if (st.isDirectory()) {
            for (const f of fs.readdirSync(p)) {
              const fp = path.join(p, f);
              if (AUDIO_EXT.has(path.extname(f).slice(1).toLowerCase()) && fs.statSync(fp).isFile()) sources.push(fp);
            }
          } else {
            sources.push(p);
          }
        }
        fs.mkdirSync(LIBRARY_DIR, { recursive: true });
        const out = [];
        for (const src of sources) {
          const st = fs.statSync(src), ext = path.extname(src).slice(1).toLowerCase();
          const id = 'local_' + crypto.createHash('sha1').update(path.basename(src) + st.size).digest('hex').slice(0, 12);
          const file = `${id}.${ext}`;
          if (!fs.existsSync(path.join(LIBRARY_DIR, file))) await fs.promises.copyFile(src, path.join(LIBRARY_DIR, file));
          out.push({ id, file, ext, name: path.basename(src, path.extname(src)) });
        }
        return out;
      });

      async function extractLocalTrackMetadata(filePath) {
        if (!filePath || typeof filePath !== 'string') return null;
        const coversDir = path.join(app.getPath('userData'), 'local-covers');
        fs.mkdirSync(coversDir, { recursive: true });

        const fileHash = crypto.createHash('md5').update(filePath).digest('hex');
        const coverOut = path.join(coversDir, fileHash + '.jpg');

        let title = '';
        let artist = '';
        let album = '';
        let trackNum = 0;
        let duration = 0;

        let fd = null;
        try {
          fd = fs.openSync(filePath, 'r');
          const header = Buffer.alloc(10);
          const bytesRead = fs.readSync(fd, header, 0, 10, 0);

          if (bytesRead >= 10 && header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) {
            const id3Version = header[3];
            const id3Flags = header[5];
            const tagSize = (header[6] << 21) | (header[7] << 14) | (header[8] << 7) | header[9];
            const readLimit = Math.min(tagSize, 12 * 1024 * 1024);
            const tagBuf = Buffer.alloc(readLimit);
            fs.readSync(fd, tagBuf, 0, tagBuf.length, 10);

            let offset = 0;
            if (id3Flags & 0x40) {
              if (id3Version === 4 && offset + 4 <= tagBuf.length) {
                const extSize = (tagBuf[offset] << 21) | (tagBuf[offset + 1] << 14) | (tagBuf[offset + 2] << 7) | tagBuf[offset + 3];
                offset += extSize;
              } else if (id3Version === 3 && offset + 4 <= tagBuf.length) {
                const extSize = tagBuf.readUInt32BE(offset);
                offset += 4 + extSize;
              }
            }

            function decodeId3Text(buf) {
              if (!buf || buf.length <= 1) return '';
              const enc = buf[0];
              const data = buf.subarray(1);
              let s = '';
              if (enc === 0) {
                s = data.toString('latin1');
              } else if (enc === 1) {
                if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
                  s = data.subarray(2).swap16().toString('utf16le');
                } else if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
                  s = data.subarray(2).toString('utf16le');
                } else {
                  s = data.toString('utf16le');
                }
              } else if (enc === 2) {
                s = data.swap16().toString('utf16le');
              } else {
                s = data.toString('utf8');
              }
              return s.replace(/^[\uFEFF\0]+|[\uFEFF\0]+$/g, '').trim();
            }

            while (offset + 10 <= tagBuf.length) {
              if (tagBuf[offset] === 0) break;
              const frameId = tagBuf.toString('latin1', offset, offset + 4);
              if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
              let frameSize = 0;
              if (id3Version === 4) {
                frameSize = (tagBuf[offset + 4] << 21) | (tagBuf[offset + 5] << 14) | (tagBuf[offset + 6] << 7) | tagBuf[offset + 7];
              } else {
                frameSize = tagBuf.readUInt32BE(offset + 4);
              }
              offset += 10;
              if (frameSize <= 0 || offset + frameSize > tagBuf.length) break;

              const frameData = tagBuf.subarray(offset, offset + frameSize);
              if (frameId === 'TIT2' && !title) {
                title = decodeId3Text(frameData).trim();
              } else if (frameId === 'TPE1' && !artist) {
                artist = decodeId3Text(frameData).trim();
              } else if (frameId === 'TPE2' && !artist) {
                artist = decodeId3Text(frameData).trim();
              } else if (frameId === 'TALB' && !album) {
                album = decodeId3Text(frameData).trim();
              } else if (frameId === 'TRCK' && !trackNum) {
                const val = decodeId3Text(frameData).trim();
                const n = parseInt(val.split('/')[0], 10);
                if (!isNaN(n)) trackNum = n;
              } else if (frameId === 'TLEN' && !duration) {
                const ms = parseInt(decodeId3Text(frameData).trim(), 10);
                if (!isNaN(ms) && ms > 0) duration = ms / 1000;
              } else if (frameId === 'APIC' && !fs.existsSync(coverOut)) {
                try {
                  const enc = frameData[0];
                  let p = 1;
                  while (p < frameData.length && frameData[p] !== 0) p++;
                  p++;
                  p++;
                  if (enc === 1 || enc === 2) {
                    while (p + 1 < frameData.length && !(frameData[p] === 0 && frameData[p + 1] === 0)) p += 2;
                    p += 2;
                  } else {
                    while (p < frameData.length && frameData[p] !== 0) p++;
                    p++;
                  }
                  if (p < frameData.length) {
                    const imgBuf = frameData.subarray(p);
                    if (imgBuf.length > 32) {
                      fs.writeFileSync(coverOut, imgBuf);
                    }
                  }
                } catch (e) {}
              }
              offset += frameSize;
            }
          } else if (bytesRead >= 4 && header.subarray(0, 4).toString('latin1') === 'fLaC') {
            let pos = 4;
            let isLast = false;
            while (!isLast) {
              const blkHeader = Buffer.alloc(4);
              if (fs.readSync(fd, blkHeader, 0, 4, pos) < 4) break;
              pos += 4;
              isLast = (blkHeader[0] & 0x80) !== 0;
              const blockType = blkHeader[0] & 0x7F;
              const blockLength = (blkHeader[1] << 16) | (blkHeader[2] << 8) | blkHeader[3];

              if (blockType === 0 && blockLength >= 18) {
                const sBuf = Buffer.alloc(Math.min(blockLength, 34));
                fs.readSync(fd, sBuf, 0, sBuf.length, pos);
                const sampleRate = (sBuf[10] << 12) | (sBuf[11] << 4) | (sBuf[12] >> 4);
                const totalSamples = ((sBuf[13] & 0x0f) * 0x100000000) +
                  (sBuf[14] << 24 >>> 0) + (sBuf[15] << 16) + (sBuf[16] << 8) + sBuf[17];
                if (sampleRate > 0 && totalSamples > 0 && !duration) {
                  duration = totalSamples / sampleRate;
                }
              } else if (blockType === 4) {
                const vBuf = Buffer.alloc(Math.min(blockLength, 1024 * 1024));
                fs.readSync(fd, vBuf, 0, vBuf.length, pos);
                let vPos = 0;
                if (vPos + 4 <= vBuf.length) {
                  const vendorLen = vBuf.readUInt32LE(vPos);
                  vPos += 4 + vendorLen;
                  if (vPos + 4 <= vBuf.length) {
                    const count = vBuf.readUInt32LE(vPos);
                    vPos += 4;
                    for (let i = 0; i < count && vPos + 4 <= vBuf.length; i++) {
                      const commentLen = vBuf.readUInt32LE(vPos);
                      vPos += 4;
                      if (vPos + commentLen > vBuf.length) break;
                      const comment = vBuf.toString('utf8', vPos, vPos + commentLen);
                      vPos += commentLen;
                      const eq = comment.indexOf('=');
                      if (eq > 0) {
                        const key = comment.slice(0, eq).toUpperCase();
                        const val = comment.slice(eq + 1).trim();
                        if (key === 'TITLE' && !title) title = val;
                        else if (key === 'ARTIST' && !artist) artist = val;
                        else if (key === 'ALBUM' && !album) album = val;
                        else if (key === 'TRACKNUMBER' && !trackNum) {
                          const n = parseInt(val.split('/')[0], 10);
                          if (!isNaN(n)) trackNum = n;
                        }
                      }
                    }
                  }
                }
              } else if (blockType === 6 && !fs.existsSync(coverOut)) {
                try {
                  const pBuf = Buffer.alloc(Math.min(blockLength, 12 * 1024 * 1024));
                  fs.readSync(fd, pBuf, 0, pBuf.length, pos);
                  let pPos = 4;
                  const mimeLen = pBuf.readUInt32BE(pPos);
                  pPos += 4 + mimeLen;
                  const descLen = pBuf.readUInt32BE(pPos);
                  pPos += 4 + descLen + 16;
                  const picLen = pBuf.readUInt32BE(pPos);
                  pPos += 4;
                  if (picLen > 0 && pPos + picLen <= pBuf.length) {
                    fs.writeFileSync(coverOut, pBuf.subarray(pPos, pPos + picLen));
                  }
                } catch (e) {}
              }
              pos += blockLength;
            }
          }
        } catch (e) {
        } finally {
          if (fd !== null) {
            try { fs.closeSync(fd); } catch (e) {}
          }
        }

        const platform = require('../shared/platform');
        const ffprobeBin = platform.resolveBinary('ffprobe');
        const ffmpegBin = platform.resolveBinary('ffmpeg');

        if ((!title || !artist || !duration) && ffprobeBin) {
          await new Promise(resolve => {
            execFile(ffprobeBin, [
              '-v', 'quiet',
              '-print_format', 'json',
              '-show_format',
              '-show_streams',
              filePath
            ], { timeout: 5000 }, (err, stdout) => {
              if (!err && stdout) {
                try {
                  const info = JSON.parse(stdout);
                  const tags = (info.format && info.format.tags) || {};
                  const getTag = (name) => {
                    const k = Object.keys(tags).find(x => x.toLowerCase() === name.toLowerCase());
                    return k ? String(tags[k]).trim() : '';
                  };
                  if (!title) title = getTag('title');
                  if (!artist) artist = getTag('artist') || getTag('album_artist') || getTag('composer');
                  if (!album) album = getTag('album');
                  if (!trackNum) {
                    const trk = getTag('track');
                    const n = parseInt(trk.split('/')[0], 10);
                    if (!isNaN(n)) trackNum = n;
                  }
                  if (!duration && info.format && info.format.duration) {
                    const d = parseFloat(info.format.duration);
                    if (!isNaN(d) && d > 0) duration = d;
                  }
                } catch (e) {}
              }
              resolve();
            });
          });
        }

        if ((!title || !artist || !album || !duration) && ffmpegBin) {
          await new Promise(resolve => {
            execFile(ffmpegBin, [
              '-i', filePath,
              '-f', 'ffmetadata',
              '-'
            ], { timeout: 5000 }, (err, stdout, stderr) => {
              if (stdout) {
                try {
                  const lines = stdout.split(/\r?\n/);
                  const tags = {};
                  for (const line of lines) {
                    const eq = line.indexOf('=');
                    if (eq > 0) {
                      const k = line.slice(0, eq).trim().toLowerCase();
                      const v = line.slice(eq + 1).trim();
                      if (v) tags[k] = v;
                    }
                  }
                  if (!title && tags.title) title = tags.title;
                  if (!artist && (tags.artist || tags.album_artist || tags.composer)) artist = tags.artist || tags.album_artist || tags.composer;
                  if (!album && tags.album) album = tags.album;
                  if (!trackNum && tags.track) {
                    const n = parseInt(tags.track.split('/')[0], 10);
                    if (!isNaN(n)) trackNum = n;
                  }
                } catch (e) {}
              }
              if (!duration && stderr) {
                const m = stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/i);
                if (m) {
                  const d = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
                  if (!isNaN(d) && d > 0) duration = d;
                }
              }
              resolve();
            });
          });
        }

        if (!fs.existsSync(coverOut) && ffmpegBin) {
          await new Promise(resolve => {
            execFile(ffmpegBin, [
              '-y',
              '-i', filePath,
              '-an',
              '-vcodec', 'mjpeg',
              '-frames:v', '1',
              coverOut
            ], { timeout: 5000 }, () => resolve());
          });
        }

        const ext = path.extname(filePath);
        const base = path.basename(filePath, ext);
        if (!title) {
          if (base.includes(' - ')) {
            const parts = base.split(' - ');
            if (!artist) artist = parts[0].trim();
            title = parts.slice(1).join(' - ').trim();
          } else {
            title = base.trim();
          }
        }
        if (!artist) {
          artist = 'Unknown Artist';
        }

        return {
          id: 'local_' + fileHash,
          title,
          artist: artist || 'Unknown Artist',
          album: album || '',
          trackNumber: trackNum || 0,
          duration: Math.round(duration || 0),
          path: filePath,
          url: url.pathToFileURL(filePath).toString(),
          thumbnail: fs.existsSync(coverOut) ? url.pathToFileURL(coverOut).toString() : '',
          cover: fs.existsSync(coverOut) ? url.pathToFileURL(coverOut).toString() : '',
          platform: 'local'
        };
      }

      ipcMain.handle('pick-local-files', async () => {
        const r = await dialog.showOpenDialog(mainWindow, {
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'wma'] }]
        });
        if (r.canceled || !r.filePaths) return [];
        const tracks = [];
        for (const fp of r.filePaths) {
          try {
            const meta = await extractLocalTrackMetadata(fp);
            if (meta) tracks.push(meta);
          } catch (e) {}
        }
        return tracks;
      });

      ipcMain.handle('pick-local-folder', async () => {
        const r = await dialog.showOpenDialog(mainWindow, {
          properties: ['openDirectory', 'multiSelections']
        });
        if (r.canceled || !r.filePaths) return [];
        const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.wma']);
        const sources = [];

        function scanDir(dir) {
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              const fullPath = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                scanDir(fullPath);
              } else if (entry.isFile()) {
                const ext = path.extname(entry.name).toLowerCase();
                if (AUDIO_EXT.has(ext)) {
                  sources.push(fullPath);
                }
              }
            }
          } catch (e) {}
        }

        for (const dir of r.filePaths) {
          scanDir(dir);
        }

        const tracks = [];
        for (const fp of sources) {
          try {
            const meta = await extractLocalTrackMetadata(fp);
            if (meta) tracks.push(meta);
          } catch (e) {}
        }
        return tracks;
      });

      ipcMain.handle('rescan-local-metadata', async (event, paths) => {
        if (!Array.isArray(paths)) return [];
        const tracks = [];
        for (const fp of paths) {
          if (!fp || typeof fp !== 'string') continue;
          try {
            if (fs.existsSync(fp)) {
              const meta = await extractLocalTrackMetadata(fp);
              if (meta) tracks.push(meta);
            }
          } catch (e) {}
        }
        return tracks;
      });

      ipcMain.handle('get-data-dir', () => {
        const platform = require('../shared/platform');
        return {
          dir: platform.DATA_DIR,
          defaultDir: platform.DEFAULT_DATA_DIR,
          isCustom: platform.DATA_DIR !== platform.DEFAULT_DATA_DIR
        };
      });

      ipcMain.handle('pick-data-dir', async () => {
        const platform = require('../shared/platform');
        const r = await dialog.showOpenDialog(mainWindow, {
          title: 'Choose music folder',
          defaultPath: platform.DATA_DIR,
          properties: ['openDirectory', 'createDirectory']
        });
        return r.canceled ? null : r.filePaths[0];
      });

      ipcMain.handle('set-data-dir', async (event, payload) => {
        const platform = require('../shared/platform');
        const target = payload && payload.dir ? path.resolve(String(payload.dir)) : null;
        const move = !!(payload && payload.move);
        if (!target) return { ok: false, error: 'No folder selected' };

        const current = path.resolve(platform.DATA_DIR);
        if (target === current) return { ok: true, dir: target, moved: false };

        const rel = path.relative(current, target);
        const insideCurrent = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
        const relBack = path.relative(target, current);
        const currentInsideTarget = relBack === '' || (!relBack.startsWith('..') && !path.isAbsolute(relBack));
        if (insideCurrent || currentInsideTarget) {
          return { ok: false, error: 'Choose a folder outside the current music folder' };
        }

        try {
          fs.mkdirSync(target, { recursive: true });
          fs.accessSync(target, fs.constants.W_OK);
        } catch (e) {
          return { ok: false, error: 'That folder is not writable' };
        }

        if (move) {
          try {
            await platform.copyDataEntries(current, target);
          } catch (e) {
            return { ok: false, error: 'Could not move files: ' + e.message };
          }
        }

        platform.setDataDir(target);

        if (move) {
          try { await platform.removeDataEntries(current); } catch (e) {}
        }

        return { ok: true, dir: target, moved: move };
      });

      const defaultDownloadsDir = () => require('../shared/platform').defaultDownloadDir();

      ipcMain.handle('get-download-dir', () => {
        const platform = require('../shared/platform');
        const def = defaultDownloadsDir();
        const custom = platform.resolveDownloadDir();
        return {
          dir: custom || def,
          defaultDir: def,
          isCustom: !!custom
        };
      });

      ipcMain.handle('pick-download-dir', async () => {
        const platform = require('../shared/platform');
        const r = await dialog.showOpenDialog(mainWindow, {
          title: 'Choose download folder',
          defaultPath: platform.resolveDownloadDir() || defaultDownloadsDir() || undefined,
          properties: ['openDirectory', 'createDirectory']
        });
        return r.canceled ? null : r.filePaths[0];
      });

      ipcMain.handle('set-download-dir', async (event, payload) => {
        const platform = require('../shared/platform');
        const reset = !!(payload && payload.reset);
        if (reset) {
          platform.setDownloadDir(null);
          return { ok: true, dir: defaultDownloadsDir(), reset: true };
        }
        const target = payload && payload.dir ? path.resolve(String(payload.dir)) : null;
        if (!target) return { ok: false, error: 'No folder selected' };
        try {
          fs.mkdirSync(target, { recursive: true });
          fs.accessSync(target, fs.constants.W_OK);
        } catch (e) {
          return { ok: false, error: 'That folder is not writable' };
        }
        platform.setDownloadDir(target);
        return { ok: true, dir: target };
      });

      ipcMain.on('restart-app', () => {
        app.relaunch();
        app.exit(0);
      });

      ipcMain.on('set-tray-on-close', (e, v) => {
        trayOnClose = !!v;
      });

      ipcMain.handle('get-multi-instance', () => !!readStartupConfig().multiInstance);
      ipcMain.on('set-multi-instance', (e, value) => { writeStartupConfig({ multiInstance: !!value }); });

      ipcMain.handle('get-global-shortcuts', () => !!readStartupConfig().globalShortcuts);
      ipcMain.on('set-global-shortcuts', (e, val) => {
        globalShortcutsEnabled = !!val;
        writeStartupConfig({ globalShortcuts: globalShortcutsEnabled });
        syncGlobalShortcuts();
      });

      const MEDIA_KEYS = { MediaPlayPause: 'toggle', MediaNextTrack: 'next', MediaPreviousTrack: 'prev', MediaStop: 'stop' };
      let mediaKeysWanted = true;
      let mediaKeysActive = false;
      const sendMedia = (cmd) => {
        if (process.env.RIFF_DEBUG === '1') console.log('[media] globalShortcut', cmd);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('media-command', cmd);
      };
      function unregisterMediaKeys() {
        for (const k of Object.keys(MEDIA_KEYS)) {
          try { globalShortcut.unregister(k); } catch (e) {}
        }
      }
      function registerMediaKeys() {
        if (process.platform !== 'win32') return;
        unregisterMediaKeys();
        if (!mediaKeysWanted || !mediaKeysActive) return;
        for (const [k, cmd] of Object.entries(MEDIA_KEYS)) {
          try {
            if (!globalShortcut.register(k, () => sendMedia(cmd))) {
              console.warn('[media] could not register', k);
            }
          } catch (e) {}
        }
      }
      ipcMain.on('set-media-keys', (e, enabled) => { mediaKeysWanted = !!enabled; registerMediaKeys(); });
      ipcMain.on('media-keys-active', () => { if (!mediaKeysActive) { mediaKeysActive = true; registerMediaKeys(); } });
      powerMonitor.on('resume', registerMediaKeys);
      powerMonitor.on('unlock-screen', registerMediaKeys);
      app.on('will-quit', () => {
        try {
          globalShortcut.unregister('MediaPlayPause');
          globalShortcut.unregister('MediaNextTrack');
          globalShortcut.unregister('MediaPreviousTrack');
        } catch (e) {}
        globalShortcut.unregisterAll();
      });

      let windowButtonsWanted = true;
      function syncWindowButtons() {
        if (!IS_MAC || !mainWindow || mainWindow.isDestroyed()) return;
        try { mainWindow.setWindowButtonVisibility(windowButtonsWanted && !isMiniWindow); } catch (_) {}
      }
      ipcMain.on('set-window-buttons-visible', (e, visible) => {
        windowButtonsWanted = !!visible;
        syncWindowButtons();
      });

      const GLOBAL_SHORTCUTS = {
        'CommandOrControl+Shift+Space': 'play-pause',
        'CommandOrControl+Shift+Right': 'next',
        'CommandOrControl+Shift+Left': 'prev',
        'CommandOrControl+Shift+Up': 'seek-forward',
        'CommandOrControl+Shift+Down': 'seek-back'
      };
      let globalShortcutsEnabled = !!readStartupConfig().globalShortcuts;
      function syncGlobalShortcuts() {
        const legacy = [
          'CommandOrControl+Alt+Shift+Right',
          'CommandOrControl+Alt+Shift+Left',
          'CommandOrControl+Alt+Shift+Up',
          'CommandOrControl+Alt+Shift+Down'
        ];
        for (const k of [...Object.keys(GLOBAL_SHORTCUTS), ...legacy]) {
          try { globalShortcut.unregister(k); } catch (e) {}
        }
        if (!globalShortcutsEnabled) return;
        for (const [accel, action] of Object.entries(GLOBAL_SHORTCUTS)) {
          try {
            globalShortcut.register(accel, () => {
              if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('media-control', action);
            });
          } catch (e) {}
        }
      }

      let preMiniLyricsH = null;
      ipcMain.removeHandler('toggle-mini-window');
      ipcMain.handle('toggle-mini-window', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return false;
        if (!isMiniWindow) {
          isMiniWindow = true;
          preMiniBounds = mainWindow.isMaximized() ? mainWindow.getNormalBounds() : mainWindow.getBounds();
          if (mainWindow.isMaximized()) mainWindow.unmaximize();
          mainWindow.setMinimumSize(280, 115);
          mainWindow.setSize(380, 160);
          mainWindow.setAlwaysOnTop(true);
          syncWindowButtons();
          return true;
        } else {
          isMiniWindow = false;
          preMiniLyricsH = null;
          mainWindow.setAlwaysOnTop(false);
          syncWindowButtons();
          mainWindow.setMinimumSize(800, 540);
          if (preMiniBounds) {
            mainWindow.setBounds(clampBoundsToDisplay(preMiniBounds));
          } else {
            mainWindow.setSize(1000, 700);
          }
          return false;
        }
      });

      ipcMain.removeHandler('set-mini-lyrics');
      ipcMain.handle('set-mini-lyrics', (e, enabled) => {
        if (!mainWindow || mainWindow.isDestroyed() || !isMiniWindow) return false;
        const bounds = mainWindow.getBounds();
        const display = screen.getDisplayMatching(bounds);
        const maxH = Math.floor(display.workArea.height * 0.9);
        if (enabled) {
          if (!preMiniLyricsH) preMiniLyricsH = bounds.height;
          mainWindow.setMinimumSize(320, 240);
          const targetH = Math.min(Math.max(bounds.height, 360), maxH);
          if (bounds.y + targetH > display.workArea.y + display.workArea.height) {
            const newY = Math.max(display.workArea.y, display.workArea.y + display.workArea.height - targetH);
            mainWindow.setBounds({ x: bounds.x, y: newY, width: bounds.width, height: targetH });
          } else {
            mainWindow.setSize(bounds.width, targetH);
          }
        } else {
          mainWindow.setMinimumSize(320, 140);
          const targetH = preMiniLyricsH || 160;
          mainWindow.setSize(bounds.width, targetH);
          preMiniLyricsH = null;
        }
        return true;
      });

      ipcMain.handle('get-app-version', () => app.getVersion());

      ipcMain.handle('save-playlists-json', async (event, payload) => {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
        const defaultName = payload && payload.defaultName ? payload.defaultName : 'playlists.json';
        const content = payload && payload.content ? payload.content : '';
        const r = await dialog.showSaveDialog(win, {
          title: 'Export playlists as JSON',
          defaultPath: defaultName,
          filters: [{ name: 'JSON', extensions: ['json'] }]
        });
        if (r.canceled || !r.filePath) return { canceled: true };
        await fs.promises.writeFile(r.filePath, content, 'utf8');
        return { success: true, filePath: r.filePath };
      });

      ipcMain.handle('account-export', async (event, payload) => {
        try {
          const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
          const r = await dialog.showSaveDialog(win, {
            title: 'Export NESS account',
            defaultPath: 'ness-account.rfacc',
            filters: [{ name: 'NESS Account (.rfacc)', extensions: ['rfacc'] }]
          });
          if (r.canceled || !r.filePath) return { canceled: true };
          const buffer = encryptAccount(payload || {});
          await fs.promises.writeFile(r.filePath, buffer);
          return { success: true, filePath: r.filePath };
        } catch (err) {
          return { success: false, error: err.message };
        }
      });

      ipcMain.handle('account-import', async (event) => {
        try {
          const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
          const r = await dialog.showOpenDialog(win, {
            title: 'Import NESS account',
            properties: ['openFile'],
            filters: [{ name: 'NESS Account (.rfacc)', extensions: ['rfacc'] }]
          });
          if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true };
          const buffer = await fs.promises.readFile(r.filePaths[0]);
          const data = decryptAccount(buffer);
          return { success: true, data, filePath: r.filePaths[0] };
        } catch (err) {
          return { success: false, error: err.message };
        }
      });

      ipcMain.handle('show-playlist-context-menu', async (event, playlistId, options = {}) => {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
        const currentSort = (options && options.currentSort) || (typeof playlistId === 'object' && playlistId ? playlistId.currentSort : '') || 'manual';
        return new Promise((resolve) => {
          const menu = Menu.buildFromTemplate([
            {
              label: 'Sort',
              submenu: [
                {
                  label: 'Manual order',
                  type: 'radio',
                  checked: currentSort === 'manual',
                  click: () => resolve('sort-manual')
                },
                {
                  label: 'Date added (newest)',
                  type: 'radio',
                  checked: currentSort === 'added-desc',
                  click: () => resolve('sort-added-desc')
                },
                {
                  label: 'Date added (oldest)',
                  type: 'radio',
                  checked: currentSort === 'added-asc',
                  click: () => resolve('sort-added-asc')
                }
              ]
            },
            { type: 'separator' },
            {
              label: 'Download all',
              click: () => resolve('download')
            },
            {
              label: 'Export as JSON',
              click: () => resolve('export')
            },
            { type: 'separator' },
            {
              label: 'Delete playlist',
              click: () => resolve('delete')
            }
          ]);
          menu.popup({
            window: win,
            callback: () => resolve(null)
          });
        });
      });

      const YT_COOKIES_FILE = path.join(DATA_DIR, 'yt-cookies.txt');
      const YT_LOGOUT_FLAG = path.join(DATA_DIR, '.yt-logged-out');
      const YT_PROFILE_FILE = path.join(DATA_DIR, 'yt_profile.json');
      let youtubeCookieImportPromise = null;

      function readCachedYoutubeProfile() {
        try {
          if (fs.existsSync(YT_PROFILE_FILE)) {
            const data = JSON.parse(fs.readFileSync(YT_PROFILE_FILE, 'utf8'));
            if (data && (data.name || data.handle || data.avatar)) return data;
          }
        } catch (_) {}
        return null;
      }

      function saveCachedYoutubeProfile(profile) {
        try {
          if (profile) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.writeFileSync(YT_PROFILE_FILE, JSON.stringify(profile), 'utf8');
          }
        } catch (_) {}
      }

      async function fetchYoutubeUserProfile() {
        try {
          const s = session.fromPartition('persist:riff-google');
          const cookies = await s.cookies.get({});
          const sapisidCookie = Array.isArray(cookies) ? (
            cookies.find(c => c && c.name === 'SAPISID' && c.value) ||
            cookies.find(c => c && c.name === '__Secure-3PAPISID' && c.value) ||
            cookies.find(c => c && c.name === '__Secure-1PAPISID' && c.value)
          ) : null;
          if (!sapisidCookie) return null;
          const sapisid = sapisidCookie.value;
          const origin = 'https://www.youtube.com';
          const ts = Math.floor(Date.now() / 1000);
          const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
          const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

          const resp = await fetch('https://www.youtube.com/youtubei/v1/account/account_menu?prettyPrint=false', {
            method: 'POST',
            headers: {
              'Authorization': `SAPISIDHASH ${ts}_${hash}`,
              'Content-Type': 'application/json',
              'Origin': origin,
              'Referer': `${origin}/`,
              'X-Origin': origin,
              'X-Goog-AuthUser': '0',
              'Cookie': cookieHeader
            },
            body: JSON.stringify({
              context: {
                client: {
                  clientName: 'WEB',
                  clientVersion: '2.20240401.01.00',
                  hl: 'en',
                  gl: 'US'
                }
              }
            }),
            signal: AbortSignal.timeout(7000)
          });
          if (!resp.ok) return null;
          const data = await resp.json();
          let header = null;
          const walk = (node) => {
            if (!node || typeof node !== 'object' || header) return;
            if (node.activeAccountHeaderRenderer) {
              header = node.activeAccountHeaderRenderer;
              return;
            }
            for (const k of Object.keys(node)) {
              walk(node[k]);
            }
          };
          walk(data);
          if (!header) return null;
          const name = header.accountName?.simpleText || (header.accountName?.runs && header.accountName.runs[0]?.text) || '';
          const handle = (header.channelHandle?.runs && header.channelHandle.runs[0]?.text) || header.email?.simpleText || '';
          const thumbs = header.accountPhoto?.thumbnails;
          const avatar = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1].url : '';
          const profile = { name, handle, avatar, avatarUrl: avatar };
          if (name || handle || avatar) {
            saveCachedYoutubeProfile(profile);
            return profile;
          }
        } catch (_) {}
        return readCachedYoutubeProfile();
      }

      function hasValidYtCookiesFile(file = YT_COOKIES_FILE) {
        try {
          if (!fs.existsSync(file)) return false;
          return cookieJarHasYtLogin(fs.readFileSync(file, 'utf8'));
        } catch (_) {
          return false;
        }
      }

      async function importYoutubeCookiesToSession() {
        if (youtubeCookieImportPromise) return youtubeCookieImportPromise;
        youtubeCookieImportPromise = (async () => {
          const txt = fs.readFileSync(YT_COOKIES_FILE, 'utf8');
          const googleSession = session.fromPartition('persist:riff-google');
          await googleSession.clearStorageData({ storages: ['cookies'] });
          const rows = txt.split(/\r?\n/);
          for (const row of rows) {
            const line = row.startsWith('#HttpOnly_') ? row.slice(10) : row;
            if (!line || line.startsWith('#')) continue;
            const fields = line.split('\t');
            if (fields.length < 7) continue;
            const [domain, , cookiePath, secure, expires, name, ...valueParts] = fields;
            if (!domain || !name || valueParts.length === 0) continue;
            const host = domain.replace(/^\./, '');
            if (host !== 'google.com' && !host.endsWith('.google.com') &&
                host !== 'youtube.com' && !host.endsWith('.youtube.com')) continue;
            const details = {
              url: `https://${host}${cookiePath.startsWith('/') ? cookiePath : '/'}`,
              name,
              value: valueParts.join('\t'),
              domain,
              path: cookiePath || '/',
              secure: secure.toUpperCase() === 'TRUE',
              httpOnly: row.startsWith('#HttpOnly_')
            };
            const expiration = Number(expires);
            if (Number.isFinite(expiration) && expiration > 0) details.expirationDate = expiration;
            await googleSession.cookies.set(details);
          }
        })();
        try {
          await youtubeCookieImportPromise;
        } finally {
          youtubeCookieImportPromise = null;
        }
      }

      function isYoutubeAuthUrl(value) {
        try {
          const parsed = new URL(value);
          return parsed.protocol === 'https:' &&
            (parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com') ||
              parsed.hostname === 'google.com' || parsed.hostname.endsWith('.google.com'));
        } catch (_) {
          return false;
        }
      }

      async function saveYoutubePlaybackCookies() {
        const googleSession = session.fromPartition('persist:riff-google');
        const cookies = await googleSession.cookies.get({});
        const youtubeCookies = cookies.filter(cookie => {
          const domain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
          return domain === 'youtube.com' || domain.endsWith('.youtube.com') ||
            domain === 'google.com' || domain.endsWith('.google.com');
        });
        const hasAuthCookie = youtubeCookies.some(cookie =>
          ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID', 'LOGIN_INFO', 'SID'].includes(cookie.name)
        );
        if (!hasAuthCookie) {
          return {
            success: false,
            error: 'YouTube sign-in was not detected. Finish signing in, then close the window.'
          };
        }

        const lines = ['# Netscape HTTP Cookie File'];
        for (const cookie of youtubeCookies) {
          if (!cookie.domain || !cookie.name) continue;
          const domain = cookie.domain;
          const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
          const httpOnlyDomain = cookie.httpOnly ? `#HttpOnly_${domain}` : domain;
          const secure = cookie.secure ? 'TRUE' : 'FALSE';
          const expires = Number.isFinite(cookie.expirationDate) ? Math.floor(cookie.expirationDate) : 0;
          lines.push(`${httpOnlyDomain}\t${includeSubdomains}\t${cookie.path || '/'}\t${secure}\t${expires}\t${cookie.name}\t${cookie.value}`);
        }

        fs.mkdirSync(DATA_DIR, { recursive: true });
        const tempFile = `${YT_COOKIES_FILE}.${process.pid}.tmp`;
        await fs.promises.writeFile(tempFile, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
        await fs.promises.rm(YT_COOKIES_FILE, { force: true });
        await fs.promises.rename(tempFile, YT_COOKIES_FILE);
        try { fs.unlinkSync(YT_LOGOUT_FLAG); } catch (_) {}

        if (!hasValidYtCookiesFile()) {
          await fs.promises.rm(YT_COOKIES_FILE, { force: true });
          return { success: false, error: 'The YouTube session could not be saved.' };
        }
        return { success: true, loggedIn: true };
      }

      const CLEAN_LOGIN_UA = process.platform === 'darwin'
        ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0'
        : process.platform === 'win32'
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0'
        : 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0';

      let googleSessionHeadersHooked = false;
      function ensureCleanGoogleSession(googleSession) {
        googleSession.setUserAgent(CLEAN_LOGIN_UA);
        if (googleSessionHeadersHooked) return;
        googleSessionHeadersHooked = true;
        try {
          googleSession.webRequest.onBeforeSendHeaders((details, callback) => {
            const headers = details.requestHeaders || {};
            headers['User-Agent'] = CLEAN_LOGIN_UA;
            for (const k of Object.keys(headers)) {
              if (/^sec-ch-ua/i.test(k)) {
                delete headers[k];
              }
            }
            callback({ requestHeaders: headers });
          });
        } catch (_) {}
      }

      async function openYoutubeSignInWindow(force = false) {
        if (!force && !fs.existsSync(YT_LOGOUT_FLAG)) {
          const imported = await exportYoutubeCookiesToDisk().catch(() => false);
          if (imported && hasValidYtCookiesFile()) {
            const user = await fetchYoutubeUserProfile().catch(() => null);
            safeSend(mainWindow, 'youtube-playback-auth', { success: true, loggedIn: true, user });
            return { success: true, loggedIn: true, user };
          }
        }
        try {
          if (fs.existsSync(YT_LOGOUT_FLAG)) fs.unlinkSync(YT_LOGOUT_FLAG);
        } catch (_) {}

        if (youtubePlaybackWindow && !youtubePlaybackWindow.isDestroyed()) {
          youtubePlaybackWindow.show();
          youtubePlaybackWindow.focus();
          return new Promise((resolve) => {
            youtubePlaybackWindow.once('closed', async () => {
              const loggedIn = hasValidYtCookiesFile();
              const user = loggedIn ? await fetchYoutubeUserProfile().catch(() => null) : null;
              resolve({ success: loggedIn, loggedIn, user });
            });
          });
        }

        const googleSession = session.fromPartition('persist:riff-google');
        ensureCleanGoogleSession(googleSession);

        return new Promise((resolve) => {
          const loginWindow = new BrowserWindow({
            width: 520,
            height: 680,
            title: 'Sign in to YouTube Music',
            autoHideMenuBar: true,
            parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
            webPreferences: {
              session: googleSession,
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
               preload: undefined
            }
          });
          youtubePlaybackWindow = loginWindow;
          loginWindow.webContents.setUserAgent(CLEAN_LOGIN_UA);

          const spoofPageEnv = () => {
            if (!loginWindow || loginWindow.isDestroyed()) return;
            loginWindow.webContents.executeJavaScript(`
              try {
                Object.defineProperty(navigator, 'webdriver', { get: () => false });
                if ('chrome' in window) { try { delete window.chrome; } catch (_) {} }
              } catch (_) {}
            `).catch(() => {});
          };
          loginWindow.webContents.on('dom-ready', spoofPageEnv);
          loginWindow.webContents.on('did-navigate', spoofPageEnv);

          let pollTimer = null;
          let settled = false;
          const finishAuth = async () => {
            if (settled) return;
            settled = true;
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            const result = await saveYoutubePlaybackCookies().catch(error => ({
              success: false,
              loggedIn: false,
              error: error && error.message ? error.message : 'Could not save the YouTube session.'
            }));
            if (result && result.loggedIn) {
              result.user = await fetchYoutubeUserProfile().catch(() => null);
            }
            safeSend(mainWindow, 'youtube-playback-auth', result);
            resolve(result);
          };

          pollTimer = setInterval(async () => {
            if (!loginWindow || loginWindow.isDestroyed()) {
              clearInterval(pollTimer);
              return;
            }
            try {
              const curUrl = loginWindow.webContents.getURL() || '';
              const onYoutube = /^https:\/\/(?:music\.|www\.)?youtube\.com\//i.test(curUrl);
              const cookies = await googleSession.cookies.get({});
              const hasAuth = cookies.some(c =>
                ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID', 'LOGIN_INFO'].includes(c.name) &&
                String(c.domain || '').includes('youtube.com')
              );
              if (hasAuth && onYoutube) {
                clearInterval(pollTimer);
                pollTimer = null;
                await finishAuth();
                if (!loginWindow.isDestroyed()) loginWindow.close();
              }
            } catch (_) {}
          }, 1000);

          loginWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
            if (isYoutubeAuthUrl(targetUrl)) {
              loginWindow.loadURL(targetUrl, { userAgent: CLEAN_LOGIN_UA }).catch(() => {});
              return { action: 'deny' };
            }
            shell.openExternal(targetUrl);
            return { action: 'deny' };
          });

          loginWindow.once('closed', async () => {
            if (youtubePlaybackWindow === loginWindow) youtubePlaybackWindow = null;
            await finishAuth();
          });

          loginWindow.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F', {
            userAgent: CLEAN_LOGIN_UA
          }).then(() => {
            if (!loginWindow.isDestroyed()) loginWindow.show();
          }).catch(() => {
            if (!loginWindow.isDestroyed()) loginWindow.loadURL('https://music.youtube.com/', { userAgent: CLEAN_LOGIN_UA }).catch(() => {});
          });
        });
      }

      ipcMain.handle('youtube-playback-status', () => ({
        loggedIn: hasValidYtCookiesFile()
      }));

      ipcMain.handle('youtube-playback-login', async () => {
        return await openYoutubeSignInWindow(true);
      });

      ipcMain.handle('youtube-playback-logout', async () => {
        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          await fs.promises.writeFile(YT_LOGOUT_FLAG, '1', 'utf8');
          await fs.promises.rm(YT_COOKIES_FILE, { force: true });
          await session.fromPartition('persist:riff-google').clearStorageData({ storages: ['cookies'] });
          return { success: true, loggedIn: false };
        } catch (error) {
          return { success: false, error: error && error.message ? error.message : 'Could not sign out of YouTube.' };
        }
      });

      let exportCookiesPromise = null;
      function exportYoutubeCookiesToDisk() {
        if (exportCookiesPromise) return exportCookiesPromise;
        exportCookiesPromise = (async () => {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          if (hasValidYtCookiesFile()) {
            await importYoutubeCookiesToSession();
            return true;
          }
          return false;
        })().finally(() => { exportCookiesPromise = null; });
        return exportCookiesPromise;
      }

      const GOOGLE_OAUTH_FILE = path.join(DATA_DIR, 'google-oauth.enc');

      function readGoogleOAuthData() {
        if (!fs.existsSync(GOOGLE_OAUTH_FILE)) return null;
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('Secure storage is unavailable on this system');
        }
        return JSON.parse(safeStorage.decryptString(fs.readFileSync(GOOGLE_OAUTH_FILE)));
      }

      function writeGoogleOAuthData(data) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('Secure storage is unavailable on this system');
        }
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(GOOGLE_OAUTH_FILE, safeStorage.encryptString(JSON.stringify(data)));
      }

      async function getGoogleAccessToken() {
        const auth = readGoogleOAuthData();
        if (!auth || !auth.refreshToken) {
          throw new Error('Sign in to Google before importing your YouTube library');
        }
        if (auth.accessToken && auth.expiresAt > Date.now() + 60000) {
          return auth.accessToken;
        }
        const refreshed = await refreshAccessToken(auth.refreshToken);
        auth.accessToken = refreshed.access_token;
        auth.expiresAt = Date.now() + (Number(refreshed.expires_in) || 3600) * 1000;
        if (refreshed.refresh_token) auth.refreshToken = refreshed.refresh_token;
        writeGoogleOAuthData(auth);
        return auth.accessToken;
      }

      async function startGoogleOAuthLogin() {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('Secure storage is unavailable on this system');
        }
        const codeVerifier = createCodeVerifier();
        const state = createOAuthState();
        const server = http.createServer();
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', resolve);
        });
        const address = server.address();
        const redirectUri = `http://127.0.0.1:${address.port}`;
        const authUrl = createAuthorizationUrl({
          redirectUri,
          state,
          codeChallenge: createCodeChallenge(codeVerifier)
        });
        let cancelCallback;
        try {
          const callback = new Promise((resolve, reject) => {
            let settled = false;
            const timeout = setTimeout(() => {
              finish(new Error('Google sign-in timed out. Complete the authorization in your browser and try again.'));
            }, 180000);
            const finish = (error, value) => {
              if (settled) return;
              settled = true;
              clearTimeout(timeout);
              server.removeListener('request', onRequest);
              if (error) reject(error);
              else resolve(value);
            };
            cancelCallback = () => finish(new Error('Google sign-in could not be completed'));
            const onRequest = (req, res) => {
              const isLoopback = req.socket.remoteAddress === '127.0.0.1' ||
                req.socket.remoteAddress === '::ffff:127.0.0.1';
              if (!isLoopback) {
                res.writeHead(403);
                res.end();
                return;
              }
              const requestUrl = new URL(req.url || '/', redirectUri);
              if (req.method !== 'GET' || requestUrl.pathname !== '/') {
                res.writeHead(404);
                res.end();
                return;
              }
              const returnedState = requestUrl.searchParams.get('state') || '';
              const expected = Buffer.from(state);
              const actual = Buffer.from(returnedState);
              if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Authorization could not be verified. Return to NESS and try again.');
                finish(new Error('Google authorization state did not match'));
                return;
              }
              const providerError = requestUrl.searchParams.get('error');
              if (providerError) {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end('<!doctype html><title>NESS</title><p>Google sign-in was cancelled. You can close this tab and return to NESS.</p>');
                finish(new Error(providerError === 'access_denied'
                  ? 'Google sign-in was cancelled'
                  : `Google authorization failed: ${providerError}`));
                return;
              }
              const code = requestUrl.searchParams.get('code');
              if (!code) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Google did not return an authorization code. Return to NESS and try again.');
                finish(new Error('Google did not return an authorization code'));
                return;
              }
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
              res.end('<!doctype html><title>NESS</title><p>Google account connected. You can close this tab and return to NESS.</p>');
              finish(null, { code });
            };
            server.on('request', onRequest);
          });
          await shell.openExternal(authUrl);
          const result = await callback;
          const tokens = await exchangeAuthorizationCode({
            code: result.code,
            redirectUri,
            codeVerifier
          });
          if (!tokens.refresh_token) {
            throw new Error('Google did not provide a refresh token. Revoke NESS access in your Google account and try again.');
          }
          writeGoogleOAuthData({
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
            scope: tokens.scope || ''
          });
        } finally {
          if (cancelCallback) cancelCallback();
          if (server.listening) {
            await new Promise(resolve => server.close(resolve));
          }
        }
      }

      ipcMain.handle('google-auth-status', async () => {
        const hasCookies = hasValidYtCookiesFile();
        if (hasCookies) {
          await importYoutubeCookiesToSession().catch(() => {});
          let profile = readCachedYoutubeProfile();
          if (!profile) {
            profile = await fetchYoutubeUserProfile().catch(() => null);
          }
          return { loggedIn: true, user: profile };
        }
        return { loggedIn: false };
      });

      ipcMain.handle('google-account-info', async () => {
        let profile = readCachedYoutubeProfile();
        if (!profile) {
          profile = await fetchYoutubeUserProfile().catch(() => null);
        }
        return profile;
      });

      ipcMain.handle('google-logout', async () => {
        let revokeToken = '';
        let warning = '';
        try {
          const auth = readGoogleOAuthData();
          revokeToken = auth && auth.refreshToken ? auth.refreshToken : '';
        } catch (e) {
          warning = e && e.message ? e.message : 'Could not read the saved Google account';
        }
        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(YT_LOGOUT_FLAG, '1', 'utf8');
          if (fs.existsSync(GOOGLE_OAUTH_FILE)) fs.unlinkSync(GOOGLE_OAUTH_FILE);
          if (fs.existsSync(YT_COOKIES_FILE)) fs.unlinkSync(YT_COOKIES_FILE);
          if (fs.existsSync(YT_PROFILE_FILE)) fs.unlinkSync(YT_PROFILE_FILE);
          const s = session.fromPartition('persist:riff-google');
          await s.clearStorageData();
        } catch (e) {
          return { success: false, error: e && e.message ? e.message : 'Logout failed' };
        }
        if (revokeToken) {
          try {
            const response = await fetch('https://oauth2.googleapis.com/revoke', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ token: revokeToken }),
              signal: AbortSignal.timeout(10000)
            });
            if (!response.ok) warning = 'Signed out locally, but Google did not confirm token revocation.';
          } catch (_) {
            warning = 'Signed out locally, but Google could not be reached to revoke the token.';
          }
        }
        return { success: true, warning };
      });

      ipcMain.handle('google-login', async () => {
        return await openYoutubeSignInWindow(true);
      });

      ipcMain.handle('google-import-library', async (event, opts) => {
        const platform = (opts && opts.platform === 'ytmusic') ? 'ytmusic' : 'youtube';
        const doLikes = !opts || opts.doLikes !== false;
        const doPlaylists = !opts || opts.doPlaylists !== false;

        if (hasValidYtCookiesFile()) {
          await importYoutubeCookiesToSession().catch(() => {});
        }

        const s = session.fromPartition('persist:riff-google');
        const cookies = await s.cookies.get({});
        const sapisidCookie = Array.isArray(cookies) ? (
          cookies.find(c => c && c.name === 'SAPISID' && c.value) ||
          cookies.find(c => c && c.name === '__Secure-3PAPISID' && c.value) ||
          cookies.find(c => c && c.name === '__Secure-1PAPISID' && c.value)
        ) : null;
        if (!sapisidCookie) {
          return { success: false, error: 'YouTube import requires an active YouTube browser session.' };
        }
        const sapisid = sapisidCookie.value;

        const isYtm = platform === 'ytmusic';
        const browseUrl = isYtm
          ? 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false'
          : 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
        const origin = isYtm ? 'https://music.youtube.com' : 'https://www.youtube.com';
        const clientName = isYtm ? 'WEB_REMIX' : 'WEB';
        const clientVersion = isYtm ? '1.20240401.01.00' : '2.20240401.01.00';
        const likedBrowseId = isYtm ? 'VLLM' : 'VLLL';
        const playlistsBrowseId = isYtm ? 'FEmusic_liked_playlists' : 'FEplaylist_aggregation';

        function extractText(node) {
          if (!node) return '';
          if (typeof node === 'string') return node;
          if (typeof node.simpleText === 'string') return node.simpleText;
          if (Array.isArray(node.runs)) return node.runs.map(r => (r && r.text) || '').join('');
          return '';
        }

        function parseDurationSec(val) {
          if (!val) return 0;
          if (typeof val === 'number') return val;
          const str = String(val).trim();
          const m = str.match(/(?:(\d+):)?(\d+):(\d+)/);
          if (m) {
            const h = m[1] ? parseInt(m[1], 10) : 0;
            const min = parseInt(m[2], 10);
            const sec = parseInt(m[3], 10);
            return h * 3600 + min * 60 + sec;
          }
          const num = parseInt(str, 10);
          return Number.isFinite(num) ? num : 0;
        }

        function findContinuationToken(node, visited = new Set()) {
          if (!node || typeof node !== 'object') return null;
          if (visited.has(node)) return null;
          visited.add(node);
          if (typeof node.continuation === 'string' && node.continuation) return node.continuation;
          if (typeof node.token === 'string' && node.token) return node.token;
          if (node.continuationCommand && typeof node.continuationCommand.token === 'string') {
            return node.continuationCommand.token;
          }
          if (node.nextContinuationData && typeof node.nextContinuationData.continuation === 'string') {
            return node.nextContinuationData.continuation;
          }
          for (const k of Object.keys(node)) {
            const res = findContinuationToken(node[k], visited);
            if (res) return res;
          }
          return null;
        }

        function extractTracksGeneric(root) {
          const tracks = [];
          const seenIds = new Set();
          function walk(node, visited = new Set()) {
            if (!node || typeof node !== 'object') return;
            if (visited.has(node)) return;
            visited.add(node);
            if (node.musicResponsiveListItemRenderer) {
              const r = node.musicResponsiveListItemRenderer;
              let videoId = (r.playlistItemData && r.playlistItemData.videoId) ? r.playlistItemData.videoId : null;
              if (!videoId) {
                const findVid = (obj) => {
                  if (!obj || typeof obj !== 'object') return null;
                  if (obj.watchEndpoint && typeof obj.watchEndpoint.videoId === 'string') return obj.watchEndpoint.videoId;
                  for (const k of Object.keys(obj)) {
                    const v = findVid(obj[k]);
                    if (v) return v;
                  }
                  return null;
                };
                videoId = findVid(r);
              }
              if (videoId && !seenIds.has(videoId)) {
                seenIds.add(videoId);
                const title = extractText(r.flexColumns && r.flexColumns[0] && r.flexColumns[0].musicResponsiveListItemFlexColumnRenderer && r.flexColumns[0].musicResponsiveListItemFlexColumnRenderer.text) || 'untitled';
                let artist = '';
                if (r.flexColumns && r.flexColumns[1]) {
                  const runs = r.flexColumns[1].musicResponsiveListItemFlexColumnRenderer && r.flexColumns[1].musicResponsiveListItemFlexColumnRenderer.text && r.flexColumns[1].musicResponsiveListItemFlexColumnRenderer.text.runs;
                  if (Array.isArray(runs) && runs.length > 0) {
                    artist = runs[0].text || '';
                  } else {
                    artist = extractText(r.flexColumns[1].musicResponsiveListItemFlexColumnRenderer && r.flexColumns[1].musicResponsiveListItemFlexColumnRenderer.text);
                  }
                }
                let duration = 0;
                const findDur = (obj) => {
                  if (!obj || typeof obj !== 'object') return;
                  if (Array.isArray(obj.runs)) {
                    for (const ru of obj.runs) {
                      if (ru && ru.text && /^\d+:\d+(:\d+)?$/.test(ru.text.trim())) {
                        duration = parseDurationSec(ru.text.trim());
                        return;
                      }
                    }
                  }
                  for (const k of Object.keys(obj)) {
                    if (!duration) findDur(obj[k]);
                  }
                };
                findDur(r);
                const thumbs = r.thumbnail && r.thumbnail.musicThumbnailRenderer && r.thumbnail.musicThumbnailRenderer.thumbnail && r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
                const cover = (Array.isArray(thumbs) && thumbs.length > 0) ? thumbs[thumbs.length - 1].url : '';
                tracks.push({ videoId, title, artist, duration, cover });
              }
            } else if (node.playlistVideoRenderer || node.videoRenderer || node.compactVideoRenderer) {
              const r = node.playlistVideoRenderer || node.videoRenderer || node.compactVideoRenderer;
              const videoId = r.videoId;
              if (videoId && !seenIds.has(videoId)) {
                seenIds.add(videoId);
                const title = extractText(r.title) || 'untitled';
                const artist = extractText(r.shortBylineText) || extractText(r.ownerText) || '';
                const duration = r.lengthSeconds ? parseInt(r.lengthSeconds, 10) : parseDurationSec(extractText(r.lengthText));
                const thumbs = (r.thumbnail && r.thumbnail.thumbnails) || (r.thumbnails && r.thumbnails[0] && r.thumbnails[0].thumbnails);
                const cover = (Array.isArray(thumbs) && thumbs.length > 0) ? thumbs[thumbs.length - 1].url : '';
                tracks.push({ videoId, title, artist, duration, cover });
              }
            }
            if (Array.isArray(node)) {
              for (const item of node) walk(item, visited);
            } else {
              for (const k of Object.keys(node)) walk(node[k], visited);
            }
          }
          walk(root);
          return tracks;
        }

        function extractPlaylistsGeneric(root) {
          const playlists = [];
          const seenIds = new Set();
          function walk(node, visited = new Set()) {
            if (!node || typeof node !== 'object') return;
            if (visited.has(node)) return;
            visited.add(node);
            if (node.musicTwoRowItemRenderer) {
              const r = node.musicTwoRowItemRenderer;
              const title = extractText(r.title);
              let browseId = r.navigationEndpoint && r.navigationEndpoint.browseEndpoint && r.navigationEndpoint.browseEndpoint.browseId;
              if (!browseId) {
                const findBrowse = (obj) => {
                  if (!obj || typeof obj !== 'object') return null;
                  if (obj.browseEndpoint && typeof obj.browseEndpoint.browseId === 'string') return obj.browseEndpoint.browseId;
                  for (const k of Object.keys(obj)) {
                    const b = findBrowse(obj[k]);
                    if (b) return b;
                  }
                  return null;
                };
                browseId = findBrowse(r);
              }
              if (browseId && !seenIds.has(browseId) && (browseId.startsWith('VL') || browseId.startsWith('PL') || browseId.startsWith('MPREb_') || browseId.includes('playlist') || browseId.startsWith('RD'))) {
                seenIds.add(browseId);
                const thumbs = r.thumbnailRenderer && r.thumbnailRenderer.musicThumbnailRenderer && r.thumbnailRenderer.musicThumbnailRenderer.thumbnail && r.thumbnailRenderer.musicThumbnailRenderer.thumbnail.thumbnails;
                const cover = (Array.isArray(thumbs) && thumbs.length > 0) ? thumbs[thumbs.length - 1].url : '';
                playlists.push({ id: browseId, name: title || 'Playlist', cover });
              }
            } else if (node.gridPlaylistRenderer || node.playlistRenderer || node.compactPlaylistRenderer) {
              const r = node.gridPlaylistRenderer || node.playlistRenderer || node.compactPlaylistRenderer;
              const id = r.playlistId || (r.navigationEndpoint && r.navigationEndpoint.browseEndpoint && r.navigationEndpoint.browseEndpoint.browseId);
              const title = extractText(r.title);
              if (id && !seenIds.has(id)) {
                seenIds.add(id);
                const thumbs = (r.thumbnail && r.thumbnail.thumbnails) || (r.thumbnails && r.thumbnails[0] && r.thumbnails[0].thumbnails);
                const cover = (Array.isArray(thumbs) && thumbs.length > 0) ? thumbs[thumbs.length - 1].url : '';
                playlists.push({ id, name: title || 'Playlist', cover });
              }
            }
            if (Array.isArray(node)) {
              for (const item of node) walk(item, visited);
            } else {
              for (const k of Object.keys(node)) walk(node[k], visited);
            }
          }
          walk(root);
          return playlists;
        }

        async function fetchInnertube(browseId, continuationToken = null) {
          const ts = Math.floor(Date.now() / 1000);
          const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
          const headers = {
            'Authorization': `SAPISIDHASH ${ts}_${hash}`,
            'Content-Type': 'application/json',
            'Origin': origin,
            'Referer': `${origin}/`,
            'X-Origin': origin,
            'X-Goog-AuthUser': '0'
          };
          const body = {
            context: {
              client: {
                clientName,
                clientVersion,
                hl: 'en'
              }
            }
          };
          let targetUrl = browseUrl;
          if (continuationToken) {
            body.continuation = continuationToken;
            targetUrl = `${browseUrl}&continuation=${encodeURIComponent(continuationToken)}`;
          } else if (browseId) {
            body.browseId = browseId;
          }
          const res = await s.fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(body)
          });
          if (!res.ok) {
            throw new Error(`Innertube request failed: ${res.status}`);
          }
          return await res.json();
        }

        async function fetchAllTracks(browseId) {
          let initial = await fetchInnertube(browseId);
          let tracks = extractTracksGeneric(initial);
          let token = findContinuationToken(initial);
          let safety = 0;
          while (token && safety < 30) {
            safety++;
            const contData = await fetchInnertube(null, token);
            const newTracks = extractTracksGeneric(contData);
            if (!newTracks.length) break;
            tracks = tracks.concat(newTracks);
            const nextToken = findContinuationToken(contData);
            if (!nextToken || nextToken === token) break;
            token = nextToken;
          }
          return tracks;
        }

        async function fetchAllPlaylists(browseId) {
          let initial = await fetchInnertube(browseId);
          let playlists = extractPlaylistsGeneric(initial);
          let token = findContinuationToken(initial);
          let safety = 0;
          while (token && safety < 20) {
            safety++;
            const contData = await fetchInnertube(null, token);
            const newPlaylists = extractPlaylistsGeneric(contData);
            if (!newPlaylists.length) break;
            playlists = playlists.concat(newPlaylists);
            const nextToken = findContinuationToken(contData);
            if (!nextToken || nextToken === token) break;
            token = nextToken;
          }
          return playlists;
        }

        try {
          let likes = [];
          if (doLikes) {
            const rawLikes = await fetchAllTracks(likedBrowseId);
            likes = rawLikes.map(t => ({
              title: t.title,
              artist: t.artist,
              duration: t.duration,
              id: t.videoId,
              url: `https://www.youtube.com/watch?v=${t.videoId}`,
              platform,
              thumbnail: t.cover,
              cover: t.cover
            }));
          }

          let playlists = [];
          if (doPlaylists) {
            const rawPlaylists = await fetchAllPlaylists(playlistsBrowseId);
            for (const pl of rawPlaylists) {
              try {
                const plBrowseId = pl.id.startsWith('VL') ? pl.id : `VL${pl.id}`;
                const plTracks = await fetchAllTracks(plBrowseId);
                playlists.push({
                  id: pl.id,
                  name: pl.name,
                  cover: pl.cover,
                  tracks: plTracks.map(t => ({
                    title: t.title,
                    artist: t.artist,
                    duration: t.duration,
                    id: t.videoId,
                    url: `https://www.youtube.com/watch?v=${t.videoId}`,
                    platform,
                    thumbnail: t.cover,
                    cover: t.cover
                  }))
                });
              } catch (e) {
                playlists.push({
                  id: pl.id,
                  name: pl.name,
                  cover: pl.cover,
                  tracks: []
                });
              }
            }
          }

          return { success: true, likes, playlists };
        } catch (err) {
          return { success: false, error: (err && err.message) ? err.message : 'Failed to fetch library' };
        }
      });

      function updateTrayMenu() {
        if (!tray) return;
        try {
          const isVis = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
          const contextMenu = Menu.buildFromTemplate([
            {
              label: 'Buka NESS',
              click: () => {
                bringMainWindowToFront();
              }
            },
            {
              label: 'Sembunyikan ke Tray',
              enabled: isVis,
              click: () => {
                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
              }
            },
            {
              label: 'Putar / Jeda',
              click: () => {
                safeSend(mainWindow, 'media-command', 'toggle');
              }
            },
            {
              label: 'Dynamic Island: Mode Tembus Klik (Alt+Shift+I)',
              type: 'checkbox',
              checked: Boolean(islandPassthroughMode),
              click: () => {
                setIslandPassthroughMode(!islandPassthroughMode);
              }
            },
            { type: 'separator' },
            {
              label: 'Keluar',
              click: () => {
                isQuitting = true;
                app.quit();
              }
            }
          ]);
          tray.setContextMenu(contextMenu);
        } catch (_) {}
      }

      function setupTray() {
        try {
          const iconPath = resolveAppIconPath();
          const trayIcon = process.platform === 'win32' && iconPath.toLowerCase().endsWith('.ico')
            ? iconPath
            : nativeImage.createFromPath(iconPath).resize({ width: 22, height: 22 });
          tray = new Tray(trayIcon);
          tray.setToolTip('NESS');
          updateTrayMenu();
          tray.on('click', () => {
            if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused()) {
              bringMainWindowToFront();
            } else if ((Date.now() - lastMainRevealAt) >= 450) {
              mainWindow.hide();
            }
          });
          tray.on('double-click', () => {
            bringMainWindowToFront();
          });
        } catch (err) {
          console.warn('Tray creation failed:', err);
          tray = null;
        }
      }

      function registerIslandPassthroughShortcut() {
        try {
          globalShortcut.unregister('Alt+Shift+I');
          globalShortcut.register('Alt+Shift+I', () => {
            setIslandPassthroughMode(!islandPassthroughMode);
          });
        } catch (_) {}
      }

      app.on('before-quit', () => {
        isQuitting = true;
        try { globalShortcut.unregister('Alt+Shift+I'); } catch (_) {}
      });

      app.whenReady().then(() => {
        if (!fs.existsSync(YT_LOGOUT_FLAG)) exportYoutubeCookiesToDisk().catch(() => {});
        global.riffSessionFetch = (urlStr, opts) => session.defaultSession.fetch(urlStr, opts);
        if (process.platform === 'darwin' && app.dock) {
          try {
            const dockIcon = nativeImage.createFromPath(path.join(__dirname, '../../assets', 'icon.png'));
            if (!dockIcon.isEmpty()) app.dock.setIcon(dockIcon);
          } catch (_) {}
        }
        setupTray();
        try { require('./launcher').refreshLauncherOnStartup?.(); } catch (_) {}
        try {
          session.defaultSession.webRequest.onBeforeSendHeaders(
            { urls: ['*://*.googlevideo.com/*'] },
            (details, callback) => {
              const h = details.requestHeaders || {};
              try {
                const u = new URL(details.url);
                const c = (u.searchParams.get('c') || '').toUpperCase();
                if (c === 'ANDROID_VR') {
                  h['User-Agent'] = 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
                } else if (c === 'IOS') {
                  h['User-Agent'] = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';
                } else if (c === 'ANDROID_MUSIC') {
                  h['User-Agent'] = 'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; en_US; sdk_gphone64_x86_64 Build/UE1A.230829.036) gzip';
                } else if (c === 'TVHTML5_SIMPLY_EMBEDDED_PLAYER' || c.startsWith('TVHTML5')) {
                  h['User-Agent'] = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
                } else if (c === 'ANDROID_TESTSUITE') {
                  h['User-Agent'] = 'com.google.android.youtube/1.9 (Linux; U; Android 11; en_US) gzip';
                } else if (c.startsWith('ANDROID')) {
                  h['User-Agent'] = 'com.google.android.youtube/19.44.38 (Linux; U; Android 14; en_US; sdk_gphone64_x86_64 Build/UE1A.230829.036) gzip';
                }
                delete h['Origin'];
                delete h['origin'];
                delete h['Referer'];
                delete h['referer'];
              } catch (_) {}
              callback({ requestHeaders: h });
            }
          );
        } catch (_) {}
        try {
          session.defaultSession.webRequest.onHeadersReceived(
            {
              urls: [
                '*://*.googlevideo.com/*',
                '*://*.ytimg.com/*',
                '*://*.ggpht.com/*',
                '*://*.googleusercontent.com/*',
                '*://*.scdn.co/*',
                '*://*.spotifycdn.com/*',
                '*://*.mzstatic.com/*',
                '*://*.sndcdn.com/*',
                '*://*.dzcdn.net/*',
                '*://*.yandex.net/*'
              ]
            },
            (details, callback) => {
              const rh = Object.assign({}, details.responseHeaders || {});
              delete rh['access-control-allow-origin'];
              delete rh['Access-Control-Allow-Origin'];
              rh['Access-Control-Allow-Origin'] = ['*'];
              rh['Access-Control-Allow-Headers'] = ['*'];
              rh['Access-Control-Expose-Headers'] = ['Content-Length, Content-Range, Accept-Ranges'];
              callback({ responseHeaders: rh });
            }
          );
        } catch (_) {}
        createWindow();
        syncGlobalShortcuts();
        registerIslandPassthroughShortcut();
        if (tutorialDone()) require('./updater').initUpdater(() => mainWindow, () => { isQuitting = true; });
        app.on('activate', () => {
          bringMainWindowToFront();
        });
      });

      app.on('window-all-closed', () => {
        discordRPC.destroyRPC();
        if (process.platform !== 'darwin') app.quit();
      });
}
