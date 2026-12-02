'use strict';

/**
 * Browser compatibility shim for NESS Music when running in standalone web mode.
 * 1) Rewrites loopback http://127.0.0.1:<port>/api/... URLs to same-origin /api/...
 *    across fetch, XHR, EventSource, <audio>/<video>/<img>/<source> src attributes.
 * 2) Exposes window.electronAPI backed by /web-api/* and browser native APIs.
 */
(function initRiffWebShim() {
  if (typeof window === 'undefined') return;
  if (window.electronAPI && !window.electronAPI.__isWebShim) return;

  const LOOPBACK_API_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(\/(?:api|web-api)(?:\/.*|\?.*|$))/i;

  function rewriteUrl(input) {
    if (typeof input !== 'string' || !input) return input;
    const m = input.match(LOOPBACK_API_RE);
    if (!m) return input;
    return window.location.origin + m[1];
  }

  // Patch window.fetch safely even when window.fetch is defined as getter-only
  const origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  function wrapFetch(baseFetch) {
    if (typeof baseFetch !== 'function') return baseFetch;
    if (baseFetch.__isRiffWebFetch) return baseFetch;
    const wrapped = function riffWebFetch(resource, init) {
      if (typeof resource === 'string') {
        return baseFetch(rewriteUrl(resource), init);
      }
      if (typeof Request !== 'undefined' && resource instanceof Request) {
        const nextUrl = rewriteUrl(resource.url);
        if (nextUrl !== resource.url) {
          return baseFetch(new Request(nextUrl, resource), init);
        }
      }
      return baseFetch(resource, init);
    };
    wrapped.__isRiffWebFetch = true;
    return wrapped;
  }

  if (origFetch) {
    let currentFetch = wrapFetch(origFetch);
    try {
      const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
      if (!desc || desc.configurable) {
        Object.defineProperty(window, 'fetch', {
          configurable: true,
          enumerable: desc ? desc.enumerable : true,
          get() {
            return currentFetch;
          },
          set(nextFn) {
            if (typeof nextFn === 'function') {
              currentFetch = wrapFetch(nextFn);
            }
          }
        });
      } else if (desc.writable || typeof desc.set === 'function') {
        window.fetch = currentFetch;
      }
    } catch (_) {
      // Ignore if host environment locked window.fetch as non-configurable getter-only
    }
  }

  // Patch XMLHttpRequest.open
  try {
    const origXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function riffWebXhrOpen(method, url, ...rest) {
      return origXhrOpen.call(this, method, typeof url === 'string' ? rewriteUrl(url) : url, ...rest);
    };
  } catch (_) {}

  // Patch EventSource
  try {
    if (typeof window.EventSource === 'function') {
      const OrigEventSource = window.EventSource;
      const WrappedEventSource = function RiffWebEventSource(url, config) {
        return new OrigEventSource(rewriteUrl(String(url)), config);
      };
      WrappedEventSource.prototype = OrigEventSource.prototype;
      const esDesc = Object.getOwnPropertyDescriptor(window, 'EventSource');
      if (!esDesc || esDesc.configurable) {
        Object.defineProperty(window, 'EventSource', {
          configurable: true,
          enumerable: esDesc ? esDesc.enumerable : true,
          writable: true,
          value: WrappedEventSource
        });
      } else if (esDesc.writable || typeof esDesc.set === 'function') {
        window.EventSource = WrappedEventSource;
      }
    }
  } catch (_) {}

  // Patch .src setters on media/image/source elements and setAttribute('src', ...)
  function patchSrcProperty(Proto) {
    try {
      if (!Proto) return;
      const desc = Object.getOwnPropertyDescriptor(Proto, 'src');
      if (!desc || !desc.set || !desc.configurable) return;
      Object.defineProperty(Proto, 'src', {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set(val) {
          return desc.set.call(this, typeof val === 'string' ? rewriteUrl(val) : val);
        }
      });
    } catch (_) {}
  }

  patchSrcProperty(typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype);
  patchSrcProperty(typeof HTMLImageElement !== 'undefined' && HTMLImageElement.prototype);
  patchSrcProperty(typeof HTMLSourceElement !== 'undefined' && HTMLSourceElement.prototype);

  try {
    const origSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function riffWebSetAttribute(name, value) {
      if (typeof name === 'string' && name.toLowerCase() === 'src' && typeof value === 'string') {
        return origSetAttribute.call(this, name, rewriteUrl(value));
      }
      return origSetAttribute.call(this, name, value);
    };
  } catch (_) {}

  // Cached web server metadata
  let cachedInfoPromise = null;
  function getInfo() {
    if (!cachedInfoPromise) {
      cachedInfoPromise = origFetch('/web-api/info')
        .then((r) => r.json())
        .catch(() => ({
          version: '0.7.6',
          port: Number(window.location.port) || 3000,
          dataDir: '/data',
          downloadDir: '/downloads',
          platform: 'linux',
          isWindows: false
        }));
    }
    return cachedInfoPromise;
  }

  // Browser file picker helper for local audio files
  function pickAudioFilesInBrowser() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'audio/*,.mp3,.flac,.wav,.ogg,.m4a,.opus,.aac';
      input.multiple = true;
      input.style.display = 'none';
      input.onchange = () => {
        const files = Array.from(input.files || []);
        const tracks = files.map((file) => {
          const base = file.name.replace(/\.[^.]+$/, '');
          const parts = base.split(' - ');
          const artist = parts.length > 1 ? parts[0].trim() : 'Local File';
          const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : base;
          return {
            id: 'local_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
            title,
            artist,
            duration: 0,
            url: URL.createObjectURL(file),
            path: file.name,
            isLocal: true,
            platform: 'local'
          };
        });
        input.remove();
        resolve(tracks);
      };
      input.oncancel = () => {
        input.remove();
        resolve([]);
      };
      document.body.appendChild(input);
      input.click();
    });
  }

  const CACHE_STORAGE_KEY = 'riff_web_home_cache_v1';

  window.electronAPI = {
    __isWebShim: true,
    serverToken: '',
    isWindows: /Win/i.test(navigator.platform || ''),
    platform: /Mac/i.test(navigator.platform || '') ? 'darwin' : (/Win/i.test(navigator.platform || '') ? 'win32' : 'linux'),

    // Server & app info
    getServerPort: async () => {
      const info = await getInfo();
      return info.port || 38479;
    },
    getAppVersion: async () => {
      const info = await getInfo();
      return info.version || '0.7.6';
    },
    getDataDir: async () => (await getInfo()).dataDir || '/data',
    getDownloadDir: async () => (await getInfo()).downloadDir || '/downloads',
    getDiagnostics: async () => {
      try {
        const r = await origFetch('/web-api/diagnostics');
        return await r.text();
      } catch (_) {
        return 'Riff Web Mode';
      }
    },
    getAudioOutputInfo: async () => {
      try {
        const r = await origFetch('/web-api/audio-output');
        return await r.json();
      } catch (_) {
        return { name: 'Browser Audio Output', sampleRate: 48000 };
      }
    },
    getAppCss: async () => {
      try {
        const r = await origFetch('/web-api/app-css');
        return await r.text();
      } catch (_) {
        return '';
      }
    },

    // Cache & local storage persistence
    getCacheSize: async () => {
      try {
        const r = await origFetch('/web-api/cache-size');
        const data = await r.json();
        return data.bytes || 0;
      } catch (_) {
        return 0;
      }
    },
    clearCache: async () => {
      try {
        await origFetch('/web-api/clear-cache', { method: 'POST' });
        return { ok: true };
      } catch (_) {
        return { ok: false };
      }
    },
    readCacheFile: async () => {
      try {
        const raw = localStorage.getItem(CACHE_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    },
    writeCacheFile: async (data) => {
      try {
        localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(data || {}));
        return true;
      } catch (_) {
        return false;
      }
    },

    // Themes & plugins
    listThemes: async () => {
      try {
        const r = await origFetch('/web-api/themes');
        return await r.json();
      } catch (_) {
        return [];
      }
    },
    importThemes: async () => [],
    setThemeEnabled: () => {},
    disableAllThemes: () => {},
    removeTheme: () => {},
    listPlugins: async () => {
      try {
        const r = await origFetch('/web-api/plugins');
        return await r.json();
      } catch (_) {
        return [];
      }
    },
    setPluginEnabled: () => {},
    disableAllPlugins: () => {},
    openPluginsFolder: () => {},
    removePlugin: () => {},
    importPlugins: async () => [],

    // Local media pickers
    pickLocalFiles: () => pickAudioFilesInBrowser(),
    importAudioFiles: () => pickAudioFilesInBrowser(),
    pickLocalFolder: async () => [],
    pickMedia: async () => null,
    rescanLocalMetadata: async () => [],

    // Account import/export via JSON download/upload
    accountExport: async (payload) => {
      try {
        const blob = new Blob([JSON.stringify(payload || {}, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'riff-account-backup.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        return { ok: true };
      } catch (_) {
        return { ok: false };
      }
    },
    accountImport: () => new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        try {
          const f = input.files && input.files[0];
          if (!f) return resolve(null);
          const text = await f.text();
          resolve(JSON.parse(text));
        } catch (_) {
          resolve(null);
        } finally {
          input.remove();
        }
      };
      input.oncancel = () => { input.remove(); resolve(null); };
      document.body.appendChild(input);
      input.click();
    }),
    savePlaylistsJson: async () => ({ ok: true }),

    // External & Desktop no-ops
    openExternal: (url) => {
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        try {
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.click();
        } catch (_) {}
      }
    },
    minimizeWindow: () => {},
    maximizeWindow: () => {},
    closeWindow: () => {},
    setWindowButtonsVisible: () => {},
    toggleMiniWindow: async () => false,
    setMiniLyrics: async () => false,
    setZoomFactor: (factor) => {
      try { document.documentElement.style.zoom = String(factor || 1); } catch (_) {}
    },
    getZoomFactor: () => 1.0,
    clearWebFrameCache: () => {},
    setAppProxy: async () => ({ ok: true }),
    getGpuCompositing: async () => true,
    onWindowVisibility: (cb) => {
      document.addEventListener('visibilitychange', () => cb(!document.hidden));
    },
    discordRpcUpdate: () => {},
    discordRpcClear: () => {},
    discordRpcSetEnabled: () => {},
    discordRpcGetEnabled: async () => false,
    discordRpcGetConnected: async () => false,
    discordRpcReconnect: async () => false,
    pickDataDir: async () => null,
    setDataDir: async () => ({ ok: false }),
    pickDownloadDir: async () => null,
    setDownloadDir: async () => ({ ok: false }),
    resetDownloadDir: async () => ({ ok: false }),
    restartApp: () => window.location.reload(),
    checkForUpdates: async () => ({ available: false }),
    updateAction: () => {},
    installUpdateNow: () => {},
    onUpdateAvailable: () => {},
    onUpdateDownloaded: () => {},
    onUpdateProgress: () => {},
    onUpdateReady: () => {},
    onUpdateError: () => {},
    onUpdateNotAvailable: () => {},
    setTrayOnClose: () => {},
    getMultiInstance: async () => false,
    setMultiInstance: () => {},
    getGlobalShortcuts: async () => false,
    setGlobalShortcuts: () => {},
    onMediaCommand: () => {},
    onMediaControl: () => {},
    setMediaKeys: () => {},
    mediaKeysActive: () => {},
    welcomeFinish: () => {},
    onWelcomeResult: () => {},
    getLauncherInfo: async () => ({ installed: false }),
    installLauncher: async () => ({ ok: false }),
    logError: () => {},
    openLogsFolder: () => {},
    googleLogin: async () => ({ ok: false, error: 'Desktop OAuth not configured in web mode' }),
    googleLogout: async () => ({ ok: true }),
    googleAuthStatus: async () => ({ loggedIn: false }),
    googleAccountInfo: async () => null,
    googleImportLibrary: async () => ({ ok: false }),
    youtubePlaybackLogin: async () => ({ ok: false }),
    youtubePlaybackLogout: async () => ({ ok: true }),
    youtubePlaybackStatus: async () => ({ loggedIn: false }),
    onYoutubePlaybackAuth: () => {}
  };
})();
