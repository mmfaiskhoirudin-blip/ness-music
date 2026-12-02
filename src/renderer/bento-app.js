'use strict';

/**
 * NESS Bento Glassmorphism Dashboard & iPhone Dynamic Island Controller.
 * Connects the modern Bento Grid UI directly to the live audio engine,
 * playback queue, YouTube Music / SoundCloud search, synced lyrics API,
 * artist photography API, Web Audio API frequency analyser, Spotify-style
 * cached discovery feed, stream pre-warming, and full native #view-settings hub.
 */
(function initNessBentoApp() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const Logic = window.BentoLogic;
  const Taste = window.NessTasteEngine || null;
  if (!Logic) {
    console.error('[NESS] BentoLogic missing.');
    return;
  }

  // Inline crisp SVG icons (Lucide-style 24x24)
  const ICONS = {
    home: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.2 3.6 9.8a1 1 0 0 0-.4.8V20a1 1 0 0 0 1 1h5.3v-6.2h5V21h5.3a1 1 0 0 0 1-1v-9.4a1 1 0 0 0-.4-.8L12 3.2Z"/></svg>',
    search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
    library: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14a1 1 0 0 1 1 1v16l-8-4.5L4 21V5a1 1 0 0 1 1-1Z"/></svg>',
    clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>',
    sparkles: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 14.2 8.2 20.5 10.5 14.2 12.8 12 19 9.8 12.8 3.5 10.5 9.8 8.2 12 2Zm7 14 1 2.7 2.7 1-2.7 1-1 2.7-1-2.7-2.7-1 2.7-1 1-2.7Z"/></svg>',
    settings: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
    play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.2v13.6a1 1 0 0 0 1.5.85l11-6.8a1 1 0 0 0 0-1.7L9 4.35a1 1 0 0 0-1.5.85Z"/></svg>',
    pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.4"/><rect x="13.5" y="5" width="4" height="14" rx="1.4"/></svg>',
    prev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5.5" width="2.4" height="13" rx="1"/><path d="M18.2 6.2v11.6a.9.9 0 0 1-1.38.76l-8.8-5.8a.9.9 0 0 1 0-1.52l8.8-5.8a.9.9 0 0 1 1.38.76Z"/></svg>',
    next: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="16.6" y="5.5" width="2.4" height="13" rx="1"/><path d="M5.8 6.2v11.6a.9.9 0 0 0 1.38.76l8.8-5.8a.9.9 0 0 0 0-1.52l-8.8-5.8a.9.9 0 0 0-1.38.76Z"/></svg>',
    shuffle: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/></svg>',
    repeat: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    heart: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 12.57 12 20l-7.5-7.43A5 5 0 0 1 12 5.65a5 5 0 0 1 7.5 6.92Z"/></svg>',
    heartFilled: '<svg width="18" height="18" viewBox="0 0 24 24" fill="#fb7185" stroke="#fb7185" stroke-width="1.5"><path d="M19.5 12.57 12 20l-7.5-7.43A5 5 0 0 1 12 5.65a5 5 0 0 1 7.5 6.92Z"/></svg>',
    lyrics: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
    devices: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="13.5" height="10" rx="2"/><path d="M6.5 18.5h5.5"/><path d="M9.25 14.5v4"/><rect x="15.5" y="9.5" width="6" height="10" rx="1.6"/><circle cx="18.5" cy="16.5" r="0.9" fill="currentColor" stroke="none"/></svg>',
    bluetooth: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 7 10 10-5 5V2l5 5L7 17"/></svg>',
    tv: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="13" rx="2.2"/><path d="M8.5 21h7"/><path d="M12 17.5V21"/></svg>',
    speaker: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2.5" width="14" height="19" rx="2.5"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="14.5" r="3.2"/></svg>',
    passthrough: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l6.5 16 2.5-6.5L19.5 11 4 4Z"/><line x1="3" y1="21" x2="21" y2="3"/></svg>',
    passthroughRestore: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l6.5 16 2.5-6.5L19.5 11 4 4Z"/></svg>',
    check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    queue: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="14" y2="12"/><line x1="4" y1="18" x2="12" y2="18"/><path d="m18 14 3 2-3 2v-4Z" fill="currentColor"/></svg>',
    eq: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/></svg>',
    volume: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/></svg>',
    volumeMute: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>',
    pip: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><rect x="12" y="10" width="7" height="5" rx="1" fill="currentColor"/></svg>',
    upload: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    download: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
    disc: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>',
    playlist: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="6" x2="16" y2="6"/><line x1="4" y1="12" x2="16" y2="12"/><line x1="4" y1="18" x2="11" y2="18"/><circle cx="18" cy="17" r="2.5"/><path d="M20.5 17V9l-3 1"/></svg>',
    flame: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M12.7 2.4c.4 2.7-1.1 4.6-2.4 6.1-1.4 1.6-2.5 3-2.5 5.2a4.8 4.8 0 0 0 9.6 0c0-2.8-1.4-5.1-3-6.8-.1 1.3-.7 2.2-1.7 2.7.5-2.1.6-4.7 0-7.2Z"/></svg>',
    zap: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4.5 13.5h6L9.5 22 19.5 10.5h-6L13 2Z"/></svg>'
  };

  // Custom Animated Celestial Star & Orbit SVG Logo for NESS
  const CELESTIAL_LOGO_SVG = `
    <svg class="bento-celestial-logo" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g class="logo-orbit" fill="currentColor">
        <path d="M29.5 23.4 C17.2 26.4 8.6 34.2 9.0 40.3 C9.3 44.8 13.8 46.5 18.6 45.8 C15.0 44.9 13.2 42.8 13.7 39.7 C14.6 34.5 21.8 28.2 31.0 24.8 Z" />
        <path d="M35.2 39.2 C46.0 35.5 55.2 28.8 54.8 22.6 C54.5 19.0 50.8 17.6 46.2 18.2 C49.5 19.1 51.2 20.9 50.8 23.6 C50.0 28.5 43.2 34.3 34.0 37.9 Z" />
      </g>
      <path class="logo-star-main" fill="currentColor" d="M33 8.5 C34.3 21.8 37.3 28.1 47.5 30 C37.3 31.9 34.3 38.2 33 51.5 C31.7 38.2 28.7 31.9 18.5 30 C28.7 28.1 31.7 21.8 33 8.5 Z" />
      <path class="logo-star-sub" fill="currentColor" d="M18.6 34 C19.3 39.5 20.7 41.8 25.2 42.5 C20.7 43.2 19.3 45.5 18.6 51 C17.9 45.5 16.5 43.2 12 42.5 C16.5 41.8 17.9 39.5 18.6 34 Z" />
    </svg>
  `;

  const PREFS_KEY = 'ness_bento_prefs_v3';
  const LIKED_KEY = 'riff_bento_liked_v1';
  const FEED_CACHE_PREFIX = 'ness_home_feed_cache_v1_';
  const LYRICS_OFFSETS_KEY = 'ness_lyrics_offsets_v1';
  const PLAY_LOG_KEY = 'ness_play_log_v1';
  const ACTIVE_PLAYLIST_KEY = 'ness_active_playlist_ctx_v1';
  const ADAPTIVE_RECS_KEY = 'ness_adaptive_suggestions_v1';
  const ADAPTIVE_ONLINE_PL_KEY = 'ness_adaptive_online_pl_v1';
  const RECENT_SEARCHES_KEY = 'ness_search_recent_v1';

  const bentoState = {
    view: 'home',
    userName: 'NESS',
    mood: 'sunset',
    meshMotion: true,
    adaptiveCoverBg: false,
    glassDensity: 'balanced', // light | balanced | deep
    logoColorMode: 'white', // white | adaptive | rainbow | gold | rose | custom
    logoCustomColor: '#FBBF24',
    uiScale: 100,
    marqueeMotion: true,
    islandAlwaysVisible: true,
    islandPinnedAlways: false,
    islandPassthrough: false,
    osIslandVisible: false,
    devicesPopoverOpen: false,
    activeOutputDeviceId: localStorage.getItem('riff_audio_output_device') || 'default',
    activeOutputLabel: 'Default Sistem',
    islandWidthPx: 300,
    lastOsIslandPushAt: 0,
    railPillY: 0,
    railMorphTimer: 0,
    feedRegion: 'us', // us | id | jp | kr
    spotifyConnected: null,
    catalogTracks: [],
    dailyMixes: [],
    quickPicks: [],
    newReleases: [],
    onlineAlbums: [],
    onlinePlaylists: [],
    activeCollection: null,
    lastFeedSync: null,
    searchResults: [],
    searchPlatform: 'rifflibrary',
    searchSeq: 0,
    suggestOpen: false,
    suggestSeq: 0,
    suggestTimer: 0,
    suggestAbort: null,
    suggestItems: [],
    suggestActiveIdx: -1,
    suggestQuery: '',
    suggestLastPayload: null,
    recentSearches: [],
    tasteProfile: null,
    discoveryByGenre: {},
    coldStartDiscovery: { tracks: [], mixes: [] },
    activePlaySession: null,
    returnView: 'home',
    activeTrack: null,
    activePalette: null,
    coverColorCache: new Map(),
    prewarmInFlight: new Set(),
    hoverPrewarmTimer: 0,
    bufferingTimer: 0,
    lyricsLines: [],
    lyricsTrackKey: '',
    lyricsReqSeq: 0,
    lyricsFetchedDuration: 0,
    lyricsServerDuration: 0,
    lyricsIsVariantFallback: false,
    lyricsTimeScale: 1,
    lyricsAutoScale: 1,
    lyricsAutoOffsetSec: 0,
    lyricsAutoAlignedKey: '',
    lyricsSourceProvider: '',
    lyricsHasWordSync: false,
    lyricsVocalBins: null,
    lyricsResyncedKey: '',
    audioMetaTrackKey: '',
    audioMetaWaiters: [],
    lyricsOffsetSec: 0,
    lyricsOffsets: {},
    activeLyricIdx: -1,
    lyricsRaf: 0,
    lyricsLastFrameTs: 0,
    lyricsTargetScrollTop: null,
    lyricsCurrentScrollTop: 0,
    lyricsUserScrollUntil: 0,
    artistPhotoCache: new Map(),
    artistFetchKey: '',
    isShuffle: false,
    repeatMode: 'off', // off | all | one
    likedIds: new Set(),
    likedTracks: [],
    historyTracks: [],
    playLog: [],
    sessionHasInteracted: false,
    activePlaylistContext: null,
    adaptiveSuggestions: [],
    adaptiveOnlinePlaylist: null,
    adaptiveTasteSig: '',
    adaptiveReqSeq: 0,
    adaptiveFetchTimer: 0,
    adaptiveInFlight: false,
    lastStreamQualityMeta: null,
    rightCardTab: 'stats', // stats | lyrics
    rightCardUserPinned: false,
    lastLoggedPlayKey: '',
    lastLoggedPlayAt: 0,
    eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    eqPreset: 'flat',
    settingsTab: 'interface',
    nativeSettingsMounted: false,
    pipWindow: null,
    vizRaf: 0,
    vizPhase: 0,
    vizActiveFrames: 0,
    vizLastNonZeroBins: 0,
    vizHeights: new Float32Array(64),
    isDraggingProgress: false,
    islandTransitionUntil: 0
  };

  const dom = {};

  let cachedServerPort = null;
  let cachedServerPortPromise = null;
  let desktopFallbackFetchPatched = false;

  function syncDesktopServerPort(port) {
    if (!Number.isFinite(port) || port <= 0) return;
    if (window.state) window.state.serverPort = port;
    // If another instance holds default NESS port 38479 and NESS fell back to another port,
    // redirect any stale calls targeting 38479 to NESS's own active internal server.
    if (port !== 38479 && !desktopFallbackFetchPatched && typeof window.fetch === 'function') {
      desktopFallbackFetchPatched = true;
      const baseFetch = window.fetch.bind(window);
      const STALE_PORT_RE = /^http:\/\/(?:127\.0\.0\.1|localhost):38479(\/api(?:\/|\?|$))/i;
      window.fetch = function nessDesktopPortFetch(input, init) {
        if (typeof input === 'string' && STALE_PORT_RE.test(input)) {
          return baseFetch(input.replace(STALE_PORT_RE, `http://127.0.0.1:${port}$1`), init);
        }
        if (typeof Request !== 'undefined' && input instanceof Request && STALE_PORT_RE.test(input.url)) {
          return baseFetch(new Request(input.url.replace(STALE_PORT_RE, `http://127.0.0.1:${port}$1`), input), init);
        }
        return baseFetch(input, init);
      };
    }
  }

  async function resolveServerPort() {
    if (cachedServerPort) {
      syncDesktopServerPort(cachedServerPort);
      return cachedServerPort;
    }
    const syncPort = Number(window.electronAPI && window.electronAPI.serverPort);
    if (Number.isFinite(syncPort) && syncPort > 0) {
      cachedServerPort = syncPort;
      syncDesktopServerPort(syncPort);
      return syncPort;
    }
    if (!cachedServerPortPromise) {
      const api = window.electronAPI;
      if (api && typeof api.getServerPort === 'function') {
        cachedServerPortPromise = Promise.resolve(api.getServerPort())
          .then((port) => {
            const parsed = Number(port) || 38479;
            cachedServerPort = parsed;
            syncDesktopServerPort(parsed);
            return parsed;
          })
          .catch(() => {
            cachedServerPortPromise = null;
            return 38479;
          });
      } else {
        return 38479;
      }
    }
    return cachedServerPortPromise;
  }

  if (window.electronAPI && !window.electronAPI.__isWebShim) {
    resolveServerPort().then((port) => {
      if (port === 38479) return;
      const reconcileToolsModal = () => {
        const token = window.electronAPI && window.electronAPI.serverToken;
        fetch(`http://127.0.0.1:${port}/api/tools/status`, {
          headers: token ? { 'X-Riff-Token': token } : undefined
        })
          .then((r) => r.ok ? r.json() : null)
          .then((st) => {
            if (st && st.ready) {
              if (window.state) window.state.toolsReady = true;
              const modal = document.getElementById('tools-install-modal');
              if (modal && !modal.classList.contains('hidden')) {
                if (typeof window.closeModal === 'function') window.closeModal(modal);
                else {
                  modal.classList.add('hidden');
                  modal.classList.remove('visible');
                }
              }
            }
          })
          .catch(() => {});
      };
      reconcileToolsModal();
      setTimeout(reconcileToolsModal, 700);
    });
  }

  async function apiUrl(path) {
    const api = window.electronAPI;
    if (!api || api.__isWebShim) return path;
    const port = await resolveServerPort();
    return `http://127.0.0.1:${port}${path}`;
  }

  function isDownloadableTrack(track) {
    return Boolean(track && !track.isLocal && track.platform !== 'local');
  }

  function openTrackDownload(track) {
    if (!isDownloadableTrack(track)) return;
    if (typeof window.openDownloadModal === 'function') {
      window.openDownloadModal(track);
    }
  }

  function openTrackMenu(e, track, rowEl = null, index = -1) {
    if (!track || typeof window.openTrackContextMenu !== 'function') return;
    window.openTrackContextMenu(e, track, { row: rowEl, index });
  }

  function loadPrefs() {
    try {
      const legacy = JSON.parse(localStorage.getItem('riff_bento_prefs_v2') || '{}');
      const raw = Object.assign({}, legacy, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
      if (raw.userName && typeof raw.userName === 'string' && raw.userName !== 'Pendengar') {
        bentoState.userName = raw.userName;
      }
      if (raw.mood) bentoState.mood = raw.mood;
      if (typeof raw.meshMotion === 'boolean') bentoState.meshMotion = raw.meshMotion;
      if (typeof raw.adaptiveCoverBg === 'boolean') bentoState.adaptiveCoverBg = raw.adaptiveCoverBg;
      const savedAdaptiveMirror = localStorage.getItem('ness_bento_adaptive_bg');
      if (savedAdaptiveMirror === 'true') bentoState.adaptiveCoverBg = true;
      else if (savedAdaptiveMirror === 'false') bentoState.adaptiveCoverBg = false;
      const savedMode = localStorage.getItem('riff_theme_mode');
      if (savedMode === 'auto') bentoState.adaptiveCoverBg = true;
      else if (savedMode === 'dark' || savedMode === 'light') bentoState.adaptiveCoverBg = false;
      if (raw.glassDensity) bentoState.glassDensity = raw.glassDensity;
      if (raw.logoColorMode) bentoState.logoColorMode = raw.logoColorMode;
      if (raw.logoCustomColor) bentoState.logoCustomColor = raw.logoCustomColor;
      if (Number.isFinite(Number(raw.uiScale))) bentoState.uiScale = Number(raw.uiScale);
      if (typeof raw.marqueeMotion === 'boolean') bentoState.marqueeMotion = raw.marqueeMotion;
      if (typeof raw.islandAlwaysVisible === 'boolean') bentoState.islandAlwaysVisible = raw.islandAlwaysVisible;
      if (raw.feedRegion) bentoState.feedRegion = raw.feedRegion;
      if (raw.searchPlatform) {
        bentoState.searchPlatform = raw.searchPlatform === 'spotify-playlists' ? 'spotify' : raw.searchPlatform;
      }
      // One-time upgrade to T9 Radiant Neon + Thick Refractive Liquid Glass default
      if (localStorage.getItem('ness_t9_neon_liquid_v2') !== '1') {
        bentoState.mood = 'sunset';
        bentoState.adaptiveCoverBg = false;
        bentoState.logoColorMode = 'white';
        bentoState.glassDensity = 'balanced';
        const curInt = parseFloat(localStorage.getItem('riff_theme_intensity') || '');
        if (!Number.isFinite(curInt) || curInt < 88) {
          localStorage.setItem('riff_theme_intensity', '95');
        }
        localStorage.setItem('ness_t1d_liquid_glass_v1', '1');
        localStorage.setItem('ness_t9_neon_liquid_v1', '1');
        localStorage.setItem('ness_t9_neon_liquid_v2', '1');
        savePrefs();
      }
    } catch (_) {}

    try {
      const savedLiked = JSON.parse(localStorage.getItem(LIKED_KEY) || '[]');
      if (Array.isArray(savedLiked)) {
        bentoState.likedTracks = savedLiked;
        bentoState.likedIds = new Set(savedLiked.map((t) => trackKey(t)));
      }
    } catch (_) {}

    try {
      const savedOffsets = JSON.parse(localStorage.getItem(LYRICS_OFFSETS_KEY) || '{}');
      if (savedOffsets && typeof savedOffsets === 'object') {
        bentoState.lyricsOffsets = savedOffsets;
      }
    } catch (_) {}

    try {
      const savedLog = JSON.parse(localStorage.getItem(PLAY_LOG_KEY) || '[]');
      if (Array.isArray(savedLog)) {
        bentoState.playLog = savedLog;
        if (bentoState.historyTracks.length === 0 && savedLog.length > 0) {
          const seen = new Set();
          for (const item of savedLog) {
            const k = trackKey(item);
            if (!k || seen.has(k)) continue;
            seen.add(k);
            bentoState.historyTracks.push(item);
            if (bentoState.historyTracks.length >= 60) break;
          }
        }
      }
    } catch (_) {}

    try {
      const savedPlCtx = JSON.parse(localStorage.getItem(ACTIVE_PLAYLIST_KEY) || 'null');
      if (savedPlCtx && typeof savedPlCtx === 'object') {
        bentoState.activePlaylistContext = savedPlCtx;
      }
    } catch (_) {}

    try {
      const savedRecs = JSON.parse(localStorage.getItem(ADAPTIVE_RECS_KEY) || 'null');
      if (savedRecs && Array.isArray(savedRecs.tracks) && savedRecs.tracks.length > 0) {
        bentoState.adaptiveSuggestions = savedRecs.tracks;
        bentoState.adaptiveTasteSig = String(savedRecs.sig || '');
      }
    } catch (_) {}

    try {
      const savedOnlinePl = JSON.parse(localStorage.getItem(ADAPTIVE_ONLINE_PL_KEY) || 'null');
      if (savedOnlinePl && Array.isArray(savedOnlinePl.tracks) && savedOnlinePl.tracks.length > 0) {
        bentoState.adaptiveOnlinePlaylist = savedOnlinePl;
      }
    } catch (_) {}

    try {
      const savedRecent = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || '[]');
      if (Array.isArray(savedRecent)) {
        bentoState.recentSearches = savedRecent.filter((s) => typeof s === 'string' && s.trim()).slice(0, 12);
      }
    } catch (_) {}

    if (Taste) {
      bentoState.tasteProfile = Taste.loadProfile();
      if (bentoState.playLog.length > 0 || bentoState.likedTracks.length > 0) {
        Taste.bootstrapFromExistingActivity(bentoState.tasteProfile, {
          history: bentoState.playLog,
          liked: bentoState.likedTracks
        });
        Taste.saveProfile(bentoState.tasteProfile);
      }
    }
  }

  function getTasteExternalCounts() {
    const pls = getUserPlaylists();
    const plTrackCount = pls.reduce((sum, pl) => sum + (pl && Array.isArray(pl.tracks) ? pl.tracks.length : 0), 0);
    return {
      historyCount: getMergedPlayHistory().length,
      likedCount: (Array.isArray(bentoState.likedTracks) ? bentoState.likedTracks.length : 0) +
        ((window.state && Array.isArray(window.state.favorites)) ? window.state.favorites.length : 0),
      playlistTrackCount: plTrackCount
    };
  }

  function getTasteStageInfo() {
    if (!Taste || !bentoState.tasteProfile) {
      return { stage: hasUserStartedListening() ? 'personalized' : 'cold', exploreRatio: hasUserStartedListening() ? 0.25 : 1.0, exploitRatio: hasUserStartedListening() ? 0.75 : 0.0, effectiveSignals: 0 };
    }
    return Taste.getMaturityStage(bentoState.tasteProfile, getTasteExternalCounts());
  }

  function recordTasteSignal(eventType, track, meta = {}) {
    if (!Taste || !track || !track.title || isDemoMode()) return;
    if (!bentoState.tasteProfile) bentoState.tasteProfile = Taste.loadProfile();
    Taste.recordSignal(bentoState.tasteProfile, eventType, track, meta);
    Taste.saveProfile(bentoState.tasteProfile);
  }

  function evaluateActivePlaySession(isNaturalEnd = false) {
    const sess = bentoState.activePlaySession;
    if (!sess || sess.evaluated || !sess.track) return;
    sess.evaluated = true;
    const listened = Number(sess.listenedSec) || 0;
    const dur = Number(sess.duration) || Number(sess.track.duration) || 0;
    const ratio = dur > 20 ? (listened / dur) : 0;

    if (isNaturalEnd || listened >= 90 || ratio >= 0.70) {
      recordTasteSignal('play_complete', sess.track);
      scheduleAdaptiveWallRefresh(false);
    } else if (listened >= 30) {
      recordTasteSignal('play_engaged', sess.track);
      scheduleAdaptiveWallRefresh(false);
    } else if (!isNaturalEnd && listened >= 1.2 && listened < 20 && (dur <= 0 || ratio < 0.25)) {
      recordTasteSignal('early_skip', sess.track);
      // Immediately refresh suggestions & re-render so skipped track/artist is cooled down
      if (Taste && bentoState.adaptiveSuggestions.length > 0) {
        bentoState.adaptiveSuggestions = Taste.rerankWithDiversity(
          bentoState.adaptiveSuggestions,
          bentoState.tasteProfile,
          { limit: 32, externalCounts: getTasteExternalCounts() }
        );
        renderAlbumMarquee(bentoState.catalogTracks);
        renderSpotifyQuickPicks(bentoState.adaptiveSuggestions, bentoState.dailyMixes);
      }
      scheduleAdaptiveWallRefresh(true);
    }
  }

  function beginPlaySession(track) {
    if (!track || !track.title || isDemoMode()) return;
    const nextKey = trackKey(track);
    if (bentoState.activePlaySession && bentoState.activePlaySession.key !== nextKey) {
      evaluateActivePlaySession(false);
    }
    const audio = getAudioEl();
    bentoState.activePlaySession = {
      key: nextKey,
      track,
      startedAt: Date.now(),
      lastTime: (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0,
      listenedSec: 0,
      duration: Number(track.duration) || 0,
      evaluated: false
    };
    recordTasteSignal('play_start', track);
  }

  function getColdStartPool() {
    if (bentoState.coldStartDiscovery && Array.isArray(bentoState.coldStartDiscovery.tracks) && bentoState.coldStartDiscovery.tracks.length > 0) {
      return bentoState.coldStartDiscovery.tracks;
    }
    return Array.isArray(bentoState.catalogTracks) ? bentoState.catalogTracks : [];
  }

  function hasUserStartedListening() {
    if (isDemoMode() || bentoState.sessionHasInteracted) return true;
    if (getMergedPlayHistory().length > 0) return true;
    const pls = getUserPlaylists();
    if (pls.some((pl) => pl && Array.isArray(pl.tracks) && pl.tracks.length > 0)) return true;
    if (Array.isArray(bentoState.likedTracks) && bentoState.likedTracks.length > 0) return true;
    if (window.state && Array.isArray(window.state.favorites) && window.state.favorites.length > 0) return true;
    if (bentoState.activePlaylistContext) {
      if (bentoState.activePlaylistContext.kind === 'user' && bentoState.activePlaylistContext.id) {
        if (pls.some((p) => p && (p.id === bentoState.activePlaylistContext.id || p.name === bentoState.activePlaylistContext.name) && Array.isArray(p.tracks) && p.tracks.length > 0)) {
          return true;
        }
      } else if (Array.isArray(bentoState.activePlaylistContext.tracks) && bentoState.activePlaylistContext.tracks.length > 0) {
        return true;
      }
    }
    return false;
  }

  function getActivePlaylistForMarquee() {
    if (!hasUserStartedListening()) {
      return { id: '', name: 'Playlist', kind: 'empty', tracks: [] };
    }
    const userPls = getUserPlaylists().filter((pl) => pl && Array.isArray(pl.tracks) && pl.tracks.length > 0);
    const ctx = bentoState.activePlaylistContext;
    if (ctx && typeof ctx === 'object') {
      if (ctx.kind === 'user') {
        const liveMatch = userPls.find((p) => (ctx.id && p.id === ctx.id) || (ctx.name && p.name === ctx.name));
        if (liveMatch) {
          return {
            id: liveMatch.id || '',
            name: liveMatch.name || 'Playlist',
            kind: 'user',
            tracks: liveMatch.tracks
          };
        }
      }
      if (Array.isArray(ctx.tracks) && ctx.tracks.length > 0) {
        return {
          id: ctx.id || '',
          name: ctx.name || 'Playlist',
          kind: ctx.kind || 'online',
          tracks: ctx.tracks
        };
      }
    }
    if (userPls.length > 0) {
      return {
        id: userPls[0].id || '',
        name: userPls[0].name || 'Playlist',
        kind: 'user',
        tracks: userPls[0].tracks
      };
    }
    if (bentoState.adaptiveOnlinePlaylist && Array.isArray(bentoState.adaptiveOnlinePlaylist.tracks) && bentoState.adaptiveOnlinePlaylist.tracks.length > 0) {
      return {
        id: bentoState.adaptiveOnlinePlaylist.id || 'online_mix',
        name: bentoState.adaptiveOnlinePlaylist.name || 'Playlist Online',
        kind: 'online-mix',
        tracks: bentoState.adaptiveOnlinePlaylist.tracks
      };
    }
    return { id: '', name: 'Playlist', kind: 'empty', tracks: [] };
  }

  function setActivePlaylistContext(ctx, shouldRefreshRecs = true) {
    if (!ctx || typeof ctx !== 'object') return;
    const tracks = Array.isArray(ctx.tracks) ? ctx.tracks : [];
    if (ctx.kind !== 'user' && tracks.length === 0) return;
    bentoState.sessionHasInteracted = true;
    bentoState.activePlaylistContext = {
      id: String(ctx.id || ''),
      name: String(ctx.name || 'Playlist'),
      kind: String(ctx.kind || 'user'),
      tracks: ctx.kind === 'user' ? tracks : tracks.slice(0, 400)
    };
    try {
      const persisted = ctx.kind === 'user'
        ? { id: bentoState.activePlaylistContext.id, name: bentoState.activePlaylistContext.name, kind: 'user' }
        : {
            id: bentoState.activePlaylistContext.id,
            name: bentoState.activePlaylistContext.name,
            kind: bentoState.activePlaylistContext.kind,
            tracks: tracks.slice(0, 250)
          };
      localStorage.setItem(ACTIVE_PLAYLIST_KEY, JSON.stringify(persisted));
    } catch (_) {}

    renderAlbumMarquee(bentoState.catalogTracks);
    if (shouldRefreshRecs) {
      scheduleAdaptiveWallRefresh(true);
    }
  }

  function detectPlaylistContextFromQueue(queueList) {
    if (!Array.isArray(queueList) || queueList.length < 2) return;
    if (
      queueList === bentoState.catalogTracks ||
      queueList === bentoState.searchResults ||
      queueList === bentoState.historyTracks ||
      queueList === bentoState.adaptiveSuggestions
    ) {
      return;
    }
    const userPls = getUserPlaylists();
    for (const pl of userPls) {
      if (!pl || !Array.isArray(pl.tracks) || pl.tracks.length === 0) continue;
      if (pl.tracks === queueList) {
        setActivePlaylistContext({ id: pl.id || pl.name, name: pl.name || 'Playlist', kind: 'user', tracks: pl.tracks }, true);
        return;
      }
      if (Math.abs(pl.tracks.length - queueList.length) <= 2 && trackKey(pl.tracks[0]) === trackKey(queueList[0])) {
        setActivePlaylistContext({ id: pl.id || pl.name, name: pl.name || 'Playlist', kind: 'user', tracks: pl.tracks }, true);
        return;
      }
    }
    if (bentoState.activeCollection && Array.isArray(bentoState.activeCollection.tracks) && bentoState.activeCollection.tracks.length > 0) {
      const ac = bentoState.activeCollection;
      if (ac.tracks === queueList || (trackKey(ac.tracks[0]) === trackKey(queueList[0]) && Math.abs(ac.tracks.length - queueList.length) <= 3)) {
        setActivePlaylistContext({
          id: (ac.item && (ac.item.id || ac.item.url || ac.item.title)) || 'online_col',
          name: (ac.item && (ac.item.title || ac.item.name)) || 'Koleksi Online',
          kind: `online-${ac.kind || 'playlist'}`,
          tracks: ac.tracks
        }, true);
      }
    }
  }

  function scheduleAdaptiveWallRefresh(immediate = false) {
    if (isDemoMode() || !hasUserStartedListening()) return;
    clearTimeout(bentoState.adaptiveFetchTimer);
    bentoState.adaptiveFetchTimer = setTimeout(() => {
      refreshAdaptiveWallOnline(immediate);
    }, immediate ? 60 : 320);
  }

  async function refreshAdaptiveWallOnline(forceRefresh = false) {
    if (isDemoMode() || !hasUserStartedListening()) return;
    const historyPool = getMergedPlayHistory();
    const activePl = getActivePlaylistForMarquee();
    const nativeFavs = (window.state && Array.isArray(window.state.favorites)) ? window.state.favorites : [];
    const likedPool = [...bentoState.likedTracks, ...nativeFavs];

    const seeds = [];
    const seenSeedKeys = new Set();
    const pushSeed = (t, weight) => {
      if (!t || !t.title) return;
      const k = trackKey(t);
      if (!k || seenSeedKeys.has(k)) return;
      seenSeedKeys.add(k);
      seeds.push({
        id: String(t.resolvedYtId || t.id || ''),
        title: String(t.title || ''),
        artist: String(t.artist || ''),
        platform: String(t.platform || 'ytmusic'),
        weight
      });
    };

    if (bentoState.activeTrack) pushSeed(bentoState.activeTrack, 5);
    historyPool.slice(0, 6).forEach((t, idx) => pushSeed(t, Math.max(2, 4 - Math.floor(idx / 2))));
    likedPool.slice(0, 4).forEach((t) => pushSeed(t, 3));

    if (Array.isArray(activePl.tracks) && activePl.tracks.length > 0) {
      const plLen = activePl.tracks.length;
      const step = Math.max(1, Math.floor(plLen / 6));
      for (let i = 0; i < plLen && seeds.length < 14; i += step) {
        pushSeed(activePl.tracks[i], 2);
      }
    }

    const tastePayload = (Taste && bentoState.tasteProfile)
      ? Taste.exportForServer(bentoState.tasteProfile, {
          history: historyPool,
          liked: likedPool,
          playlistTrackCount: getTasteExternalCounts().playlistTrackCount
        })
      : null;

    if (tastePayload && Array.isArray(tastePayload.seedTracks)) {
      tastePayload.seedTracks.forEach((st) => pushSeed(st, Math.min(6, Number(st.weight) || 3)));
    }

    if (seeds.length === 0) return;

    const avoidSig = tastePayload && Array.isArray(tastePayload.avoidArtists) ? tastePayload.avoidArtists.join(',') : '';
    const sig = seeds.slice(0, 6).map((s) => `${s.artist.toLowerCase()}::${s.title.toLowerCase()}`).join('|') +
      `|pl:${activePl.id || activePl.name}|av:${avoidSig}|st:${tastePayload ? tastePayload.stage : 'std'}`;
    const userHasOwnPlaylist = getUserPlaylists().some((p) => p && Array.isArray(p.tracks) && p.tracks.length > 0) ||
      Boolean(bentoState.activePlaylistContext && Array.isArray(bentoState.activePlaylistContext.tracks) && bentoState.activePlaylistContext.tracks.length > 0);
    const needOnlinePlaylist = !userHasOwnPlaylist;

    if (!forceRefresh && sig === bentoState.adaptiveTasteSig && bentoState.adaptiveSuggestions.length >= 10 && (!needOnlinePlaylist || bentoState.adaptiveOnlinePlaylist)) {
      return;
    }

    const reqSeq = ++bentoState.adaptiveReqSeq;
    bentoState.adaptiveInFlight = true;
    renderAlbumMarquee(bentoState.catalogTracks);

    const avoidKeys = [];
    const normKeyFn = (t) => `${String(t?.artist || '').toLowerCase().trim()}|||${String(t?.title || '').toLowerCase().trim()}`;
    historyPool.forEach((t) => avoidKeys.push(normKeyFn(t)));
    if (Array.isArray(activePl.tracks)) {
      activePl.tracks.forEach((t) => avoidKeys.push(normKeyFn(t)));
    }
    const avoidArtists = tastePayload && Array.isArray(tastePayload.avoidArtists) ? tastePayload.avoidArtists : [];

    try {
      const res = await fetch(await apiUrl('/api/vibe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          history: historyPool.slice(0, 15),
          favorites: likedPool.slice(0, 10),
          seeds: seeds.slice(0, 12),
          tasteProfile: tastePayload,
          region: bentoState.feedRegion || 'us',
          avoid: { keys: avoidKeys, artists: avoidArtists },
          limit: 28,
          needOnlinePlaylist,
          refresh: Boolean(forceRefresh)
        })
      });
      if (reqSeq !== bentoState.adaptiveReqSeq) return;
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.tracks) && data.tracks.length > 0) {
          const reranked = (Taste && bentoState.tasteProfile)
            ? Taste.rerankWithDiversity(data.tracks, bentoState.tasteProfile, {
                limit: 32,
                maxPerArtist: 2,
                minArtistGap: 2,
                externalCounts: getTasteExternalCounts()
              })
            : data.tracks;
          bentoState.adaptiveSuggestions = reranked.length > 0 ? reranked : data.tracks;
          bentoState.adaptiveTasteSig = sig;
          try {
            localStorage.setItem(ADAPTIVE_RECS_KEY, JSON.stringify({ sig, ts: Date.now(), tracks: bentoState.adaptiveSuggestions.slice(0, 32) }));
          } catch (_) {}
        }
        if (data && data.onlinePlaylist && Array.isArray(data.onlinePlaylist.tracks) && data.onlinePlaylist.tracks.length > 0) {
          bentoState.adaptiveOnlinePlaylist = data.onlinePlaylist;
          try {
            localStorage.setItem(ADAPTIVE_ONLINE_PL_KEY, JSON.stringify(data.onlinePlaylist));
          } catch (_) {}
        }
      }
    } catch (_) {
    } finally {
      if (reqSeq === bentoState.adaptiveReqSeq) {
        bentoState.adaptiveInFlight = false;
        const adaptivePool = bentoState.adaptiveSuggestions.length > 0 ? bentoState.adaptiveSuggestions : bentoState.catalogTracks;
        renderAlbumMarquee(bentoState.catalogTracks);
        renderDailyMixes(adaptivePool);
        renderSpotifyQuickPicks(adaptivePool, bentoState.dailyMixes);
      }
    }
  }

  function recordPlayEvent(track) {
    if (!track || !track.title || isDemoMode()) return;
    bentoState.sessionHasInteracted = true;
    const key = trackKey(track);
    const now = Date.now();
    if (key && bentoState.lastLoggedPlayKey === key && now - bentoState.lastLoggedPlayAt < 4000) {
      return;
    }
    bentoState.lastLoggedPlayKey = key;
    bentoState.lastLoggedPlayAt = now;

    const entry = {
      id: track.id || '',
      title: track.title || '',
      artist: track.artist || 'Artis',
      duration: Number(track.duration) || 180,
      cover: getTrackArt(track),
      thumbnail: getTrackArt(track),
      platform: track.platform || 'ytmusic',
      url: track.url || '',
      playedAt: now
    };
    bentoState.playLog.unshift(entry);
    if (bentoState.playLog.length > 400) bentoState.playLog.length = 400;
    try {
      localStorage.setItem(PLAY_LOG_KEY, JSON.stringify(bentoState.playLog));
    } catch (_) {}

    const adaptivePool = bentoState.adaptiveSuggestions.length > 0 ? bentoState.adaptiveSuggestions : bentoState.catalogTracks;
    renderWeeklyStatsCard();
    renderAlbumMarquee(bentoState.catalogTracks);
    renderDailyMixes(adaptivePool);
    renderSpotifyQuickPicks(adaptivePool, bentoState.dailyMixes);
    scheduleAdaptiveWallRefresh(false);
  }

  function hasManualLyricsOffset(key) {
    return Boolean(key && Object.prototype.hasOwnProperty.call(bentoState.lyricsOffsets, key));
  }

  function getEffectiveLyricsOffsetSec() {
    const key = trackKey(bentoState.activeTrack) || bentoState.lyricsTrackKey;
    if (hasManualLyricsOffset(key)) return Number(bentoState.lyricsOffsetSec) || 0;
    return Number(bentoState.lyricsAutoOffsetSec) || 0;
  }

  function getEffectiveLyricsTimeScale() {
    const autoS = Number(bentoState.lyricsAutoScale) || 1;
    if (Math.abs(autoS - 1) >= 0.015) return autoS;
    return Number(bentoState.lyricsTimeScale) || 1;
  }

  function syncSharedLyricsTimingGlobals() {
    window.__NESS_LYRICS_SYNC_OFFSET__ = getEffectiveLyricsOffsetSec();
    window.__NESS_LYRICS_SYNC_SCALE__ = getEffectiveLyricsTimeScale();
  }

  function saveLyricsOffset(key, offsetSec) {
    if (!key) return;
    const clamped = Math.round(Math.max(-45, Math.min(45, Number(offsetSec) || 0)) * 100) / 100;
    bentoState.lyricsOffsetSec = clamped;
    if (Math.abs(clamped) < 0.01) {
      delete bentoState.lyricsOffsets[key];
    } else {
      bentoState.lyricsOffsets[key] = clamped;
    }
    try {
      localStorage.setItem(LYRICS_OFFSETS_KEY, JSON.stringify(bentoState.lyricsOffsets));
    } catch (_) {}
    syncSharedLyricsTimingGlobals();
    updateLyricsOffsetUI();
  }

  function updateLyricsOffsetUI() {
    const valEl = dom['bento-lyrics-offset-val'];
    if (!valEl) return;
    const key = trackKey(bentoState.activeTrack) || bentoState.lyricsTrackKey;
    const isManual = hasManualLyricsOffset(key);
    const autoV = Number(bentoState.lyricsAutoOffsetSec) || 0;
    const isAutoActive = !isManual && Math.abs(autoV) >= 0.1;
    const v = isManual ? (Number(bentoState.lyricsOffsetSec) || 0) : autoV;
    const sign = v > 0 ? '+' : '';
    const vText = Math.abs(v) >= 10 ? `${sign}${v.toFixed(0)}s` : `${sign}${v.toFixed(1)}s`;
    valEl.textContent = isAutoActive ? `Auto ${vText}` : vText;
    valEl.title = isAutoActive
      ? `Sinkronisasi akustik otomatis (${sign}${v.toFixed(1)}s) · Klik untuk reset ke 0.0s`
      : 'Klik untuk reset offset lirik ke 0.0s (Shift+klik ±1.0s)';
    const wrap = valEl.closest('.bento-lyrics-offset');
    if (wrap) wrap.classList.toggle('is-auto', isAutoActive);
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        userName: bentoState.userName,
        mood: bentoState.mood,
        meshMotion: bentoState.meshMotion,
        adaptiveCoverBg: bentoState.adaptiveCoverBg,
        glassDensity: bentoState.glassDensity,
        logoColorMode: bentoState.logoColorMode,
        logoCustomColor: bentoState.logoCustomColor,
        uiScale: bentoState.uiScale,
        marqueeMotion: bentoState.marqueeMotion,
        islandAlwaysVisible: bentoState.islandAlwaysVisible,
        feedRegion: bentoState.feedRegion,
        searchPlatform: bentoState.searchPlatform
      }));
      if (window.state && ['ytmusic', 'youtube', 'soundcloud'].includes(bentoState.searchPlatform)) {
        window.state.platform = bentoState.searchPlatform;
      }
    } catch (_) {}
  }

  function saveLiked() {
    try {
      localStorage.setItem(LIKED_KEY, JSON.stringify(bentoState.likedTracks.slice(0, 200)));
    } catch (_) {}
  }

  function trackKey(track) {
    if (!track) return '';
    if (track._nessKey) return track._nessKey;
    const rawId = String(track._origId || track.spotifyId || track.id || '').trim().toLowerCase();
    const metaPart = `${String(track.artist || '').trim()}::${String(track.title || '').trim()}`.toLowerCase();
    const key = rawId ? `${rawId}|${metaPart}` : metaPart;
    try {
      Object.defineProperty(track, '_nessKey', { value: key, enumerable: false, configurable: true });
    } catch (_) {}
    return key;
  }

  const NESS_ICON_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64"><defs><radialGradient id="bg" cx="35%" cy="28%" r="75%"><stop offset="0%" stop-color="#222228"/><stop offset="62%" stop-color="#0E0E12"/><stop offset="100%" stop-color="#050507"/></radialGradient></defs><rect width="64" height="64" rx="14" fill="url(#bg)"/><path fill="#F6F21E" d="M29.5 23.4 C17.2 26.4 8.6 34.2 9.0 40.3 C9.3 44.8 13.8 46.5 18.6 45.8 C15.0 44.9 13.2 42.8 13.7 39.7 C14.6 34.5 21.8 28.2 31.0 24.8 Z M35.2 39.2 C46.0 35.5 55.2 28.8 54.8 22.6 C54.5 19.0 50.8 17.6 46.2 18.2 C49.5 19.1 51.2 20.9 50.8 23.6 C50.0 28.5 43.2 34.3 34.0 37.9 Z M33 8.5 C34.3 21.8 37.3 28.1 47.5 30 C37.3 31.9 34.3 38.2 33 51.5 C31.7 38.2 28.7 31.9 18.5 30 C28.7 28.1 31.7 21.8 33 8.5 Z M18.6 34 C19.3 39.5 20.7 41.8 25.2 42.5 C20.7 43.2 19.3 45.5 18.6 51 C17.9 45.5 16.5 43.2 12 42.5 C16.5 41.8 17.9 39.5 18.6 34 Z"/></svg>'
  )}`;
  const DEFAULT_ART = NESS_ICON_DATA_URI;

  function getTrackArt(track, fallbackUrl = DEFAULT_ART) {
    if (!track) return fallbackUrl || DEFAULT_ART;
    return track.cover || track.thumbnail || track.localThumbnail || fallbackUrl || DEFAULT_ART;
  }

  function getTrackThumb(track, px = 160, fallbackUrl = DEFAULT_ART) {
    const full = getTrackArt(track, fallbackUrl);
    return typeof window.nessCompactThumbUrl === 'function'
      ? window.nessCompactThumbUrl(full, px)
      : full;
  }

  function sampleEvenly(arr, maxItems) {
    if (!Array.isArray(arr) || arr.length <= maxItems) return Array.isArray(arr) ? arr : [];
    const out = [];
    const step = arr.length / maxItems;
    for (let i = 0; i < maxItems; i++) {
      out.push(arr[Math.min(arr.length - 1, Math.floor(i * step))]);
    }
    return out;
  }

  const SOURCE_BADGE_META = {
    spotify: {
      id: 'spotify',
      label: 'Spotify',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1ED760"/><path fill="#0D0B12" d="M17.3 16.4c-.2.3-.6.4-.9.2-2.6-1.6-5.8-1.9-9.6-1-.4.1-.7-.2-.8-.5-.1-.4.2-.7.5-.8 4.2-1 7.8-.6 10.7 1.2.3.2.4.6.1.9zm1.3-2.9c-.3.4-.8.5-1.1.3-2.9-1.8-7.4-2.3-10.9-1.2-.4.1-.9-.1-1-.5-.1-.4.1-.9.5-1 4-1.2 8.9-.6 12.2 1.4.4.2.5.7.3 1zm.1-3C15.2 8.4 9.3 8.2 5.9 9.2c-.5.2-1.1-.1-1.2-.6-.2-.5.1-1.1.6-1.2 3.9-1.2 10.4-.9 14.5 1.5.5.3.6.9.3 1.3-.3.5-.9.6-1.4.3z"/></svg>'
    },
    deezer: {
      id: 'deezer',
      label: 'Deezer',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#A238FF"/><path fill="#FFFFFF" d="M6.5 15.2h2.6v1.6H6.5zm3.4 0h2.6v1.6H9.9zm3.4 0h2.6v1.6h-2.6zm3.4 0h1.8v1.6h-1.8zm-6.8-2.4h2.6v1.6H9.9zm3.4 0h2.6v1.6h-2.6zm3.4 0h1.8v1.6h-1.8zm-3.4-2.4h2.6V12h-2.6zm3.4 0h1.8V12h-1.8zm0-2.4h1.8v1.6h-1.8z"/></svg>'
    },
    itunes: {
      id: 'itunes',
      label: 'Apple',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FA243C"/><path fill="#FFFFFF" d="M16.2 7.2v7.6a2.3 2.3 0 1 1-1.5-2.15V9.5l-5 1.1v5.2a2.3 2.3 0 1 1-1.5-2.15V8.6c0-.4.28-.75.67-.84l6.5-1.4c.46-.1.83.25.83.84z"/></svg>'
    },
    ytmusic: {
      id: 'ytmusic',
      label: 'YT Music',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FF0033"/><circle cx="12" cy="12" r="7.2" fill="none" stroke="#FFFFFF" stroke-width="1.6"/><polygon fill="#FFFFFF" points="10.2,15 15.2,12 10.2,9"/></svg>'
    },
    youtube: {
      id: 'youtube',
      label: 'YouTube',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path fill="#FF0033" d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2C0 8.1 0 12 0 12s0 3.9.5 5.8a3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8z"/><polygon fill="#FFFFFF" points="9.5,15.5 15.8,12 9.5,8.5"/></svg>'
    },
    soundcloud: {
      id: 'soundcloud',
      label: 'SoundCloud',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FF5500"/><path fill="#FFFFFF" d="M11.5 15.5c0 .3-.2.5-.5.5s-.5-.2-.5-.5v-5c0-.3.2-.5.5-.5s.5.2.5.5v5zm-2.2 0c0 .3-.2.5-.5.5s-.5-.2-.5-.5v-3.5c0-.3.2-.5.5-.5s.5.2.5.5v3.5zm-2.2 0c0 .3-.2.5-.5.5s-.5-.2-.5-.5v-2c0-.3.2-.5.5-.5s.5.2.5.5v2zm11.9-.5c0 1.7-1.3 3-3 3h-3.5v-6.8c.6-.5 1.4-.9 2.3-.9 1.9 0 3.5 1.4 3.8 3.3.3-.1.6-.2.9-.2 1.2 0 2.2 1 2.2 2.2z" transform="translate(-1,-1)"/></svg>'
    },
    local: {
      id: 'local',
      label: 'Local',
      svg: '<svg width="13" height="13" viewBox="0 0 24 24" fill="#6DD58C" aria-hidden="true"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>'
    }
  };

  function resolveTrackSourceBadge(track) {
    if (!track) return SOURCE_BADGE_META.ytmusic;
    const overridePlat = String(
      (track._manualSource && track._manualSource.userSelected && track._manualSource.platform) ||
      (track._sourceMeta && track._sourceMeta.userSelected && track._sourceMeta.platform) ||
      ''
    ).toLowerCase();
    if (overridePlat && SOURCE_BADGE_META[overridePlat]) {
      return SOURCE_BADGE_META[overridePlat];
    }
    const idStr = String(track._origId || track.id || '');
    const urlStr = String(track.url || '');
    const artStr = String(track.cover || track.thumbnail || '');
    const srcStr = String(track.source || '').toLowerCase();
    const platStr = String((track._sourceMeta && track._sourceMeta.platform) || track._origPlatform || track.platform || '').toLowerCase();

    if (platStr === 'local' || track.isLocal || idStr.startsWith('local_') || urlStr.startsWith('file:')) {
      return SOURCE_BADGE_META.local;
    }
    if (srcStr === 'spotify' || idStr.startsWith('sp_') || Boolean(track.spotifyUrl) || (!platStr && /i\.scdn\.co\//i.test(artStr))) {
      return SOURCE_BADGE_META.spotify;
    }
    if (srcStr === 'deezer' || idStr.startsWith('dz_') || idStr.startsWith('dz-')) {
      return SOURCE_BADGE_META.deezer;
    }
    if (srcStr === 'itunes' || idStr.startsWith('it_') || idStr.startsWith('it-')) {
      return SOURCE_BADGE_META.itunes;
    }
    if (platStr === 'soundcloud' || urlStr.includes('soundcloud.com')) {
      return SOURCE_BADGE_META.soundcloud;
    }
    if (platStr === 'youtube') {
      return SOURCE_BADGE_META.youtube;
    }
    if (platStr === 'spotify') {
      return SOURCE_BADGE_META.spotify;
    }
    return SOURCE_BADGE_META.ytmusic;
  }

  function getSourceBadgeHtml(track) {
    const meta = resolveTrackSourceBadge(track);
    const isPinned = Boolean((track && track._manualSource && track._manualSource.userSelected) || (track && track._sourceMeta && track._sourceMeta.userSelected));
    const tip = `${meta.label}${isPinned ? ' (Dipilih)' : ''} · Klik untuk ganti sumber audio`;
    return `<span class="ness-source-inline is-clickable${isPinned ? ' is-pinned' : ''}" data-source="${meta.id}" role="button" tabindex="0" title="${escapeHtml(tip)}">${meta.svg}<span class="ness-source-label">${escapeHtml(meta.label)}</span></span>`;
  }

  function decorateNativeTrackRowBadges(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('.track-row').forEach((row) => {
      const track = row._trackData;
      const badge = row.querySelector('.track-source-logo-badge');
      if (!track || !badge) return;
      const meta = resolveTrackSourceBadge(track);
      const isPinned = Boolean((track._manualSource && track._manualSource.userSelected) || (track._sourceMeta && track._sourceMeta.userSelected));
      const pinFlag = isPinned ? '1' : '0';
      if (badge.dataset.nessSource === meta.id && badge.dataset.nessPinned === pinFlag && badge.querySelector('.ness-source-label')) return;
      badge.dataset.nessSource = meta.id;
      badge.dataset.nessPinned = pinFlag;
      badge.classList.add('is-clickable');
      badge.classList.toggle('is-pinned', isPinned);
      badge.setAttribute('role', 'button');
      badge.setAttribute('tabindex', '0');
      badge.title = `${meta.label}${isPinned ? ' (Dipilih)' : ''} · Klik untuk ganti sumber audio`;
      badge.innerHTML = `${meta.svg}<span class="ness-source-label">${escapeHtml(meta.label)}</span>`;
    });

    // Also attach source badge on Riff's Top Result card in Search
    const topCard = rootEl.querySelector('#search-top-result-card');
    if (topCard && window.state && Array.isArray(window.state.searchResults) && window.state.searchResults[0]) {
      const metaEl = topCard.querySelector('.search-top-result-meta');
      if (metaEl && !metaEl.querySelector('.ness-source-inline')) {
        const firstTrack = window.state.searchResults[0];
        metaEl.insertAdjacentHTML('beforeend', `<span style="margin-left:8px;">${getSourceBadgeHtml(firstTrack)}</span>`);
      }
    }
  }

  function getAudioEl() {
    return document.getElementById('native-audio');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Replaces any residual "Riff" / "RIFF" branding inside portaled native DOM with "NESS"
   * without touching input values, IDs, or script attributes.
   */
  function sanitizeBrandText(rootEl) {
    if (!rootEl) return;
    try {
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode())) {
        if (node.nodeValue && /\briff\b/i.test(node.nodeValue)) {
          node.nodeValue = node.nodeValue.replace(/\bRIFF\b/g, 'NESS').replace(/\bRiff\b/g, 'NESS').replace(/\briff\b/g, 'NESS');
        }
      }
      rootEl.querySelectorAll('[placeholder], [title], [aria-label]').forEach((el) => {
        ['placeholder', 'title', 'aria-label'].forEach((attr) => {
          const val = el.getAttribute(attr);
          if (val && /\briff\b/i.test(val)) {
            el.setAttribute(attr, val.replace(/\bRIFF\b/g, 'NESS').replace(/\bRiff\b/g, 'NESS'));
          }
        });
      });
    } catch (_) {}
  }

  // ==========================================================================
  // Synchronized 4-Color Flowing Gradient Palette System (Smooth 2.5s Transition)
  // ==========================================================================
  function applyMeshPalette(palette) {
    const p = (palette && palette.c1)
      ? palette
      : ((Logic.MESH_PALETTES && Logic.MESH_PALETTES[bentoState.mood]) || Logic.MESH_PALETTES.sunset);
    bentoState.activePalette = p;

    const targets = [document.documentElement.style, document.body.style];
    targets.forEach((st) => {
      st.setProperty('--c1', p.c1);
      st.setProperty('--c2', p.c2);
      st.setProperty('--c3', p.c3);
      st.setProperty('--c4', p.c4);
      st.setProperty('--g1', p.g1 || p.c1);
      st.setProperty('--g2', p.g2 || p.c2);
      st.setProperty('--g3', p.g3 || p.c3);
      st.setProperty('--g4', p.g4 || p.c4);
    });
    if (window.NessLiquid && typeof window.NessLiquid.setPalette === 'function') {
      window.NessLiquid.setPalette(p.c1, p.c2, p.c3, p.c4, { sculptural: Boolean(p.sculptural) });
    }
    if (typeof bentoState.vizSyncFn === 'function') {
      bentoState.vizSyncFn(true);
    }
    applyLogoColor();
  }

  function applyLogoColor() {
    const mode = bentoState.logoColorMode || 'white';
    document.body.classList.toggle('bento-logo-rainbow', mode === 'rainbow');
    const rootStyle = document.body.style;
    if (mode === 'white') {
      rootStyle.setProperty('--bento-logo-color', '#ffffff');
      rootStyle.setProperty('--bento-logo-glow', 'rgba(236, 72, 153, 0.52)');
    } else if (mode === 'gold') {
      rootStyle.setProperty('--bento-logo-color', '#FBBF24');
      rootStyle.setProperty('--bento-logo-glow', 'rgba(245, 158, 11, 0.62)');
    } else if (mode === 'rose') {
      rootStyle.setProperty('--bento-logo-color', '#FB7185');
      rootStyle.setProperty('--bento-logo-glow', 'rgba(244, 63, 94, 0.62)');
    } else if (mode === 'custom') {
      const hex = bentoState.logoCustomColor || '#FBBF24';
      rootStyle.setProperty('--bento-logo-color', hex);
      rootStyle.setProperty('--bento-logo-glow', hex);
    } else if (mode === 'adaptive') {
      const accent = (bentoState.activePalette && bentoState.activePalette.accent) || '#EC4899';
      rootStyle.setProperty('--bento-logo-color', accent);
      rootStyle.setProperty('--bento-logo-glow', accent);
    }
  }

  function reapplyActiveTheme() {
    let colorSource = 'preset';
    try {
      colorSource = localStorage.getItem('ness_theme_color_source_v1') || 'preset';
    } catch (_) {}

    if (bentoState.adaptiveCoverBg || colorSource === 'cover') {
      if (bentoState.activeTrack) {
        adaptMeshFromCover(getTrackArt(bentoState.activeTrack), bentoState.activeTrack);
      } else {
        applyLogoColor();
      }
      return;
    }

    if (colorSource === 'custom-theme') {
      applyLogoColor();
      return;
    }

    if (colorSource === 'accent') {
      if (window.NessThemeBridge && typeof window.NessThemeBridge.reapplyAccent === 'function') {
        if (window.NessThemeBridge.reapplyAccent()) {
          applyLogoColor();
          return;
        }
      }
    }

    const palette = Logic.MESH_PALETTES[bentoState.mood] || Logic.MESH_PALETTES.sunset;
    applyMeshPalette(palette);
  }

  async function adaptMeshFromCover(coverUrl, track = null) {
    if (!bentoState.adaptiveCoverBg) {
      reapplyActiveTheme();
      return;
    }
    if (!coverUrl || coverUrl.includes('icon-512x512')) {
      applyMeshPalette(Logic.MESH_PALETTES[bentoState.mood] || Logic.MESH_PALETTES.sunset);
      return;
    }
    if (bentoState.coverColorCache.has(coverUrl)) {
      const cached = bentoState.coverColorCache.get(coverUrl);
      if (track) track._nessPalette = cached;
      if (bentoState.adaptiveCoverBg) applyMeshPalette(cached);
      return;
    }

    const proxyUrl = /^https?:\/\//i.test(coverUrl)
      ? await apiUrl(`/api/image-proxy?url=${encodeURIComponent(coverUrl)}`)
      : coverUrl;

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const loaded = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 3200);
        img.onload = () => { clearTimeout(timer); resolve(true); };
        img.onerror = () => { clearTimeout(timer); resolve(false); };
        img.src = proxyUrl;
      });
      if (!loaded || !img.naturalWidth || !bentoState.adaptiveCoverBg) return;

      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;

      const res = (typeof Logic.extractPaletteFromRgbaPixels === 'function')
        ? Logic.extractPaletteFromRgbaPixels(data, 24, 24)
        : null;
      if (res && res.palette) {
        bentoState.coverColorCache.set(coverUrl, res.palette);
        if (track) track._nessPalette = res.palette;
        if (bentoState.adaptiveCoverBg && (!bentoState.activeTrack || getTrackArt(bentoState.activeTrack) === coverUrl)) {
          applyMeshPalette(res.palette);
        }
      }
    } catch (_) {}
  }

  function applyPreferencesToDom() {
    document.body.classList.remove(
      'bento-mood-liquidgold',
      'bento-mood-sunset',
      'bento-mood-rose',
      'bento-mood-amber',
      'bento-mood-aurora',
      'bento-mood-neoncyber',
      'bento-mood-emerald',
      'bento-mood-ocean'
    );
    const activeMood = bentoState.mood || 'sunset';
    document.body.classList.add(`bento-mood-${activeMood}`);

    document.body.classList.remove('bento-glass-light', 'bento-glass-balanced', 'bento-glass-deep');
    document.body.classList.add(`bento-glass-${bentoState.glassDensity || 'balanced'}`);

    document.body.classList.toggle('bento-motion-paused', !bentoState.marqueeMotion);
    document.body.classList.toggle('bento-mesh-paused', !bentoState.meshMotion);
    if (window.NessLiquid && typeof window.NessLiquid.setPaused === 'function') {
      window.NessLiquid.setPaused(!bentoState.meshMotion);
    }
    syncNeonIntensityToLiquidBg();

    const scale = Math.max(85, Math.min(115, Number(bentoState.uiScale) || 100));
    const rootEl = document.getElementById('bento-root');
    if (rootEl) rootEl.style.zoom = '';
    const stageEl = document.getElementById('bento-stage');
    if (stageEl) {
      stageEl.style.zoom = scale === 100 ? '' : String(scale / 100);
    }

    reapplyActiveTheme();

    updateGreetingAndClock();
    updateDynamicIslandVisibility();
  }

  // ==========================================================================
  // Thick Refractive Liquid Glass SVG Convex-Bevel Lens Filters
  // ==========================================================================
  function generateConvexBevelDispMap(size, edgeStart, strength) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const inv = 1 / Math.max(0.05, 1 - edgeStart);
    for (let y = 0; y < size; y++) {
      const ny = (y / (size - 1)) * 2 - 1;
      const ay = Math.abs(ny);
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1)) * 2 - 1;
        const ax = Math.abs(nx);
        const edge = Math.max(ax, ay);
        const bevel = Math.max(0, (edge - edgeStart) * inv);
        const curve = Math.sin(bevel * Math.PI * 0.5) * strength;
        const bx = Math.pow(Math.max(0, (ax - edgeStart) * inv), 1.55);
        const by = Math.pow(Math.max(0, (ay - edgeStart) * inv), 1.55);
        const dx = nx * 0.045 + Math.sign(nx) * bx * curve;
        const dy = ny * 0.045 + Math.sign(ny) * by * curve;
        const idx = (y * size + x) * 4;
        d[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 118)));
        d[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 118)));
        d[idx + 2] = 128;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  function mountLiquidGlassFilters() {
    const existing = document.getElementById('ness-liquid-filters');
    if (existing) existing.remove();
    try {
      // Full-card convex glass bevel displacement maps with 3-channel RGB Snell's Law chromatic dispersion!
      const cardMap = generateConvexBevelDispMap(256, 0.72, 0.96);
      const pillMap = generateConvexBevelDispMap(192, 0.84, 0.72);
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.id = 'ness-liquid-filters';
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:fixed;left:-9999px;top:-9999px;pointer-events:none;';
      svg.innerHTML = `
        <defs>
          <filter id="ness-liquid-card-lens" x="0%" y="0%" width="100%" height="100%" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">
            <feImage href="${cardMap}" x="0" y="0" width="1" height="1" result="cardDisp" preserveAspectRatio="none" />
            <feDisplacementMap in="SourceGraphic" in2="cardDisp" scale="0.072" xChannelSelector="R" yChannelSelector="G" result="cRraw" />
            <feColorMatrix in="cRraw" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cR" />
            <feDisplacementMap in="SourceGraphic" in2="cardDisp" scale="0.058" xChannelSelector="R" yChannelSelector="G" result="cGraw" />
            <feColorMatrix in="cGraw" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cG" />
            <feDisplacementMap in="SourceGraphic" in2="cardDisp" scale="0.044" xChannelSelector="R" yChannelSelector="G" result="cBraw" />
            <feColorMatrix in="cBraw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cB" />
            <feBlend in="cR" in2="cG" mode="screen" result="cRG" />
            <feBlend in="cRG" in2="cB" mode="screen" />
          </filter>
          <filter id="ness-liquid-pill-lens" x="0%" y="0%" width="100%" height="100%" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">
            <feImage href="${pillMap}" x="0" y="0" width="1" height="1" result="pillDisp" preserveAspectRatio="none" />
            <feDisplacementMap in="SourceGraphic" in2="pillDisp" scale="0.068" xChannelSelector="R" yChannelSelector="G" result="pRraw" />
            <feColorMatrix in="pRraw" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="pR" />
            <feDisplacementMap in="SourceGraphic" in2="pillDisp" scale="0.054" xChannelSelector="R" yChannelSelector="G" result="pGraw" />
            <feColorMatrix in="pGraw" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="pG" />
            <feDisplacementMap in="SourceGraphic" in2="pillDisp" scale="0.040" xChannelSelector="R" yChannelSelector="G" result="pBraw" />
            <feColorMatrix in="pBraw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="pB" />
            <feBlend in="pR" in2="pG" mode="screen" result="pRG" />
            <feBlend in="pRG" in2="pB" mode="screen" />
          </filter>
        </defs>
      `;
      document.body.appendChild(svg);
    } catch (_) {}
  }

  function syncNeonIntensityToLiquidBg() {
    const slider = document.getElementById('slider-theme-intensity');
    const sliderVal = slider ? parseFloat(slider.value) : NaN;
    const rawStored = localStorage.getItem('riff_theme_intensity');
    const storedVal = parseFloat(rawStored || '');
    const hasExplicitUserSetting = (rawStored !== null && rawStored !== '' && Number.isFinite(storedVal)) || Number.isFinite(sliderVal);
    const pct = Number.isFinite(sliderVal)
      ? Math.max(0, Math.min(100, sliderVal))
      : (Number.isFinite(storedVal) ? Math.max(0, Math.min(100, storedVal)) : 95);
    // Map 0..100% -> 0.50..1.31 (+15% brighter default when user hasn't explicitly customized intensity)
    const mapped = hasExplicitUserSetting ? (0.50 + (pct / 100) * 0.72) : 1.31;
    document.documentElement.style.setProperty('--ness-neon-intensity', mapped.toFixed(2));
    document.documentElement.style.setProperty('--ness-vignette-opacity', (0.34 - (pct / 100) * 0.22).toFixed(2));
    if (window.NessLiquid && typeof window.NessLiquid.setIntensity === 'function') {
      window.NessLiquid.setIntensity(mapped);
    }
    return { pct, mapped };
  }

  // ==========================================================================
  // Dynamic Island Auto-Width Following Active Lyric Line + OS Overlay Sync
  // ==========================================================================
  let _islandMeasureCtx = null;
  let _diPrismAngle = 132;
  let _diPrismTimer = 0;

  function pulseInAppIslandRefraction(deltaDeg = 38) {
    const el = dom['dynamic-island'];
    if (!el) return;
    _diPrismAngle = (_diPrismAngle + deltaDeg) % 360;
    el.style.setProperty('--di-prism-angle', `${Math.round(_diPrismAngle)}deg`);
    el.classList.remove('is-refracting');
    void el.offsetWidth;
    el.classList.add('is-refracting');
    clearTimeout(_diPrismTimer);
    _diPrismTimer = setTimeout(() => el.classList.remove('is-refracting'), 540);
  }

  function measureIslandLyricWidth(text) {
    const clean = String(text || '').trim();
    if (!clean) return 260;
    try {
      if (!_islandMeasureCtx) {
        const c = document.createElement('canvas');
        _islandMeasureCtx = c.getContext('2d');
      }
      if (_islandMeasureCtx) {
        _islandMeasureCtx.font = "700 13px 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif";
        const textPx = _islandMeasureCtx.measureText(clean).width;
        // Cap compact width <= 456px so expanding to 484px NEVER shrinks away from the user's cursor!
        const maxAllowed = Math.min(456, Math.max(300, (window.innerWidth || 1280) - 48));
        return Math.round(Math.max(210, Math.min(maxAllowed, textPx + 108)));
      }
    } catch (_) {}
    return Math.round(Math.max(210, Math.min(456, clean.length * 7.6 + 112)));
  }

  function updateIslandDynamicWidth(text) {
    const w = measureIslandLyricWidth(text);
    const prev = bentoState.islandWidthPx || 0;
    bentoState.islandWidthPx = w;
    if (dom['dynamic-island']) {
      dom['dynamic-island'].style.setProperty('--di-compact-w', `${w}px`);
      if (Math.abs(w - prev) >= 10) pulseInAppIslandRefraction(34);
    }
    return w;
  }

  function isTrackLiked(track) {
    if (!track) return false;
    const key = trackKey(track);
    if (bentoState.likedIds.has(key)) return true;
    if (window.state && Array.isArray(window.state.favorites)) {
      return window.state.favorites.some((f) => trackKey(f) === key || (track.id && f && f.id === track.id));
    }
    return false;
  }

  function pushOsIslandState(force = false, overrideIsPlaying = null) {
    const api = window.electronAPI;
    if (!api || typeof api.islandUpdate !== 'function') return;
    const now = Date.now();
    if (!force && now - bentoState.lastOsIslandPushAt < 380) return;

    const audio = getAudioEl();
    const track = bentoState.activeTrack || (window.state && window.state.currentTrack) || null;
    const isPlaying = typeof overrideIsPlaying === 'boolean'
      ? overrideIsPlaying
      : Boolean(audio && !audio.paused && !audio.ended);
    const dur = (audio && Number.isFinite(audio.duration) && audio.duration > 0)
      ? audio.duration
      : (track && track.duration ? Number(track.duration) : 0);
    const curr = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;
    const progressPct = dur > 0 ? Math.max(0, Math.min(100, (curr / dur) * 100)) : 0;
    const compactLyric = (dom['di-compact-lyric'] && dom['di-compact-lyric'].textContent)
      || (track ? `${track.title || ''} · ${track.artist || ''}` : 'NESS Audio Studio');
    const lyricCurr = (dom['di-lyric-curr'] && dom['di-lyric-curr'].textContent) || compactLyric;
    const isLiked = isTrackLiked(track);
    const isPassthrough = Boolean(bentoState.islandPassthrough);
    const timeCurr = Logic.formatDuration(curr);
    const timeDur = Logic.formatDuration(dur);
    const sig = `${trackKey(track)}|${isPlaying ? 1 : 0}|${isLiked ? 1 : 0}|${isPassthrough ? 1 : 0}|${bentoState.isShuffle ? 1 : 0}|${bentoState.repeatMode}|${compactLyric}|${lyricCurr}|${timeCurr}|${progressPct.toFixed(1)}|${bentoState.islandWidthPx || 300}`;
    if (!force && sig === bentoState.lastOsPayloadSig) return;
    bentoState.lastOsIslandPushAt = now;
    bentoState.lastOsPayloadSig = sig;

    api.islandUpdate({
      art: track ? getTrackArt(track) : DEFAULT_ART,
      title: (track && track.title) || 'Siap Memutar',
      artist: (track && track.artist) || 'NESS Audio Engine',
      compactLyric,
      lyricPrev: (dom['di-lyric-prev'] && dom['di-lyric-prev'].textContent) || '',
      lyricCurr,
      lyricNext: (dom['di-lyric-next'] && dom['di-lyric-next'].textContent) || '',
      timeCurr,
      timeDur,
      progressPct,
      isPlaying,
      isSessionActive: isIslandSessionActive(),
      isLiked,
      isPassthrough,
      isShuffle: Boolean(bentoState.isShuffle),
      repeatMode: bentoState.repeatMode || 'off',
      widthPx: bentoState.islandWidthPx || 300
    });
  }

  // ==========================================================================
  // Build DOM Structure (Wrapper Audit: Mesh z-index 0, Stage z-index 10)
  // ==========================================================================
  function mountBentoShell() {
    document.body.classList.add('bento-mode');
    /* Skipped unused SVG displacement filter generation (zero CSS references) */

    const existingRoot = document.getElementById('bento-root');
    if (existingRoot) existingRoot.remove();
    const existingIsland = document.getElementById('dynamic-island');
    if (existingIsland) existingIsland.remove();
    const existingRestoreChip = document.getElementById('ness-island-restore-chip');
    if (existingRestoreChip) existingRestoreChip.remove();
    const existingDevPop = document.getElementById('bento-devices-popover');
    if (existingDevPop) existingDevPop.remove();

    // 1. Floating iPhone Dynamic Island (Top-Center Thick Crystal Refractive Lens)
    const island = document.createElement('aside');
    island.id = 'dynamic-island';
    island.setAttribute('aria-label', 'Dynamic Island Pemutar Musik NESS');
    island.innerHTML = `
      <span class="di-prism-rim" aria-hidden="true"></span>
      <span class="ness-fx-glow" aria-hidden="true"></span>
      <div class="di-compact">
        <img class="di-compact-art" id="di-compact-art" src="${DEFAULT_ART}" alt="Cover album" referrerpolicy="no-referrer" />
        <div class="di-compact-lyric" id="di-compact-lyric">Pilih lagu untuk mulai memutar</div>
        <button type="button" class="di-ghost-badge" id="di-btn-ghost-unlock" aria-label="Pulihkan animasi Island" title="Mode Anti-Sentuh Aktif · Klik di sini untuk Pulihkan Animasi Island (Alt+Shift+I)">${ICONS.passthrough}</button>
        <div class="di-mini-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      </div>
      <div class="di-expanded">
        <div class="di-exp-top">
          <img class="di-exp-art" id="di-exp-art" src="${DEFAULT_ART}" alt="Cover album" referrerpolicy="no-referrer" />
          <div class="di-exp-meta">
            <div class="di-exp-title" id="di-exp-title">Siap Memutar</div>
            <div class="di-exp-artist" id="di-exp-artist">NESS Audio Engine</div>
            <div class="di-exp-sub" id="di-exp-sub">Dynamic Island · Lirik Sinkron</div>
          </div>
          <div class="di-exp-actions">
            <button type="button" class="di-btn" id="di-btn-passthrough" aria-label="Mode Tembus Klik (Nonaktifkan Hover)" title="Mode Tembus Klik · Kursor tidak memicu animasi &amp; klik tembus ke belakang (Alt+Shift+I)">${ICONS.passthrough}</button>
            <button type="button" class="di-btn" id="di-btn-pip" aria-label="Pin pulau mengambang di atas aplikasi lain" title="Pin pulau mengambang (Always on Top)">${ICONS.pip}</button>
            <button type="button" class="di-btn" id="di-btn-unpin" aria-label="Lepas Dynamic Island" title="Lepas / sembunyikan Dynamic Island">${ICONS.close}</button>
          </div>
        </div>
        <div class="di-lyrics-box">
          <div class="di-lyric-prev" id="di-lyric-prev">&nbsp;</div>
          <div class="di-lyric-curr" id="di-lyric-curr">Putar lagu untuk menampilkan lirik live</div>
          <div class="di-lyric-next" id="di-lyric-next">&nbsp;</div>
        </div>
        <div class="di-scrubber-row">
          <span id="di-time-curr">0:00</span>
          <div class="di-scrubber-track" id="di-scrubber" role="slider" aria-label="Progres lagu" tabindex="0">
            <div class="di-scrubber-fill" id="di-scrubber-fill"></div>
          </div>
          <span id="di-time-dur">0:00</span>
        </div>
        <div class="di-controls">
          <button type="button" class="di-btn" id="di-btn-shuffle" aria-label="Acak">${ICONS.shuffle}</button>
          <button type="button" class="di-btn" id="di-btn-prev" aria-label="Sebelumnya">${ICONS.prev}</button>
          <button type="button" class="di-btn di-btn-play" id="di-btn-play" aria-label="Putar atau jeda">${ICONS.play}</button>
          <button type="button" class="di-btn" id="di-btn-next" aria-label="Berikutnya">${ICONS.next}</button>
          <button type="button" class="di-btn" id="di-btn-repeat" aria-label="Ulangi">${ICONS.repeat}</button>
        </div>
      </div>
    `;
    document.body.appendChild(island);

    // 1b. Non-intrusive Restore Chip (top-right corner, only visible when Island Ghost/Passthrough mode is ON)
    const restoreChip = document.createElement('button');
    restoreChip.type = 'button';
    restoreChip.id = 'ness-island-restore-chip';
    restoreChip.className = 'ness-island-restore-chip';
    restoreChip.setAttribute('aria-label', 'Pulihkan interaksi hover Dynamic Island');
    restoreChip.title = 'Klik atau tekan Alt+Shift+I untuk mengaktifkan kembali animasi hover Dynamic Island';
    restoreChip.innerHTML = `
      <span class="restore-dot" aria-hidden="true"></span>
      ${ICONS.passthroughRestore}
      <span class="restore-label">Pulihkan Island</span>
      <kbd>Alt+Shift+I</kbd>
    `;
    document.body.appendChild(restoreChip);

    // 1c. Modular In-App Connect / Pair Bluetooth & Smart TV Cast Popover (managed by modules/bento-devices.js)
    if (window.NessDevices && typeof window.NessDevices.mount === 'function') {
      window.NessDevices.mount({
        apiUrl,
        showToast: showBentoToast,
        getAudioEl,
        getActiveTrack: () => bentoState.activeTrack || (window.state && window.state.currentTrack) || null
      });
    }

    // 2. Main Bento Application Frame
    const root = document.createElement('div');
    root.id = 'bento-root';
    root.innerHTML = `
      <!-- FRAMELESS WINDOW DRAG STRIP & LIQUID GLASS WINDOW CONTROLS -->
      <div class="bento-window-dragbar" aria-hidden="true"></div>
      <div class="bento-win-controls" id="bento-win-controls" role="group" aria-label="Kontrol Jendela">
        <button type="button" class="bento-win-btn" id="bento-win-min" title="Perkecil jendela" aria-label="Minimize">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <button type="button" class="bento-win-btn" id="bento-win-max" title="Perbesar / Pulihkan jendela" aria-label="Maximize">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2.5"/></svg>
        </button>
        <button type="button" class="bento-win-btn is-close" id="bento-win-close" title="Tutup jendela" aria-label="Close">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
        </button>
      </div>

      <aside class="bento-rail" aria-label="Navigasi utama">
        <button type="button" class="bento-rail-logo" id="bento-logo-btn" aria-label="Beranda NESS" title="NESS — Klik untuk beranda">
          ${CELESTIAL_LOGO_SVG}
        </button>
        <nav class="bento-rail-nav" id="bento-rail-nav">
          <div class="bento-rail-liquid-pill" id="bento-rail-liquid-pill" aria-hidden="true"></div>
          <button type="button" class="bento-rail-btn active" data-view="home" aria-label="Beranda" title="Beranda">${ICONS.home}</button>
          <button type="button" class="bento-rail-btn" data-view="search" aria-label="Cari Lagu" title="Cari Lagu">${ICONS.search}</button>
          <button type="button" class="bento-rail-btn" data-view="library" aria-label="Koleksi" title="Koleksi &amp; Favorit">${ICONS.library}</button>
          <button type="button" class="bento-rail-btn" data-view="queue" aria-label="Riwayat &amp; Antrean" title="Riwayat &amp; Antrean">${ICONS.clock}</button>
          <button type="button" class="bento-rail-btn" data-view="eq" aria-label="Equalizer &amp; Efek Audio" title="Equalizer &amp; Preset">${ICONS.sparkles}</button>
        </nav>
        <button type="button" class="bento-rail-btn" id="bento-rail-settings" aria-label="Pengaturan NESS" title="Semua Pengaturan NESS">${ICONS.settings}</button>
      </aside>

      <!-- SYNCHRONIZED FLOWING GRADIENT BACKGROUND LAYER (z-index: 0, 3 vibrant blur(80px) blobs + Bottom Dark Vignette) -->
      <div class="bento-mesh-bg" id="bento-mesh-bg" aria-hidden="true">
        <div class="bento-mesh-blobs">
          <div class="mesh-blob mesh-blob-1"></div>
          <div class="mesh-blob mesh-blob-2"></div>
          <div class="mesh-blob mesh-blob-3"></div>
        </div>
        <div class="bento-mesh-vignette"></div>
      </div>

      <main class="bento-stage" id="bento-stage">
        <!-- VIEW 1: HOME BENTO DASHBOARD -->
        <section class="bento-view active" id="view-home" aria-label="Dashboard Musik NESS">
          <header class="bento-header">
            <div class="bento-greeting-wrap">
              <h1 class="bento-greeting-title">
                <span id="bento-greeting-prefix">Selamat Malam</span>,
                <span class="bento-greeting-name" id="bento-greeting-name">NESS</span>
              </h1>
              <p class="bento-greeting-sub">Ini musik pilihanmu</p>
            </div>
          </header>

          <!-- BARIS ATAS: 3 KOLOM BENTO -->
          <div class="bento-top-grid">
            <!-- KIRI: Hero Player -->
            <article class="bento-card bento-hero-card" aria-label="Pemutar Utama">
              <span class="ness-fx-glow" aria-hidden="true"></span>
              <span class="ness-fx-rim" aria-hidden="true"></span>
              <span class="ness-fx-sweep" aria-hidden="true"></span>
              <div class="bento-hero-art-wrap">
                <img id="hero-art" class="bento-hero-art" src="${DEFAULT_ART}" alt="Cover album aktif" referrerpolicy="no-referrer" />
              </div>
              <div class="bento-hero-meta">
                <div class="bento-hero-headings">
                  <h2 id="hero-title" class="bento-hero-title">Pilih lagu atau playlist</h2>
                  <div class="bento-hero-artist-row">
                    <div id="hero-artist" class="bento-hero-artist" title="Cari artis ini">NESS Studio Audio</div>
                    <button type="button" id="hero-stream-source" class="bento-hero-stream-badge is-clickable" style="display:none;" title="Suara berbeda dari Spotify? Klik untuk ganti sumber audio"></button>
                  </div>
                </div>
                <div class="bento-progress-wrap">
                  <div id="hero-progress-track" class="bento-progress-track" role="slider" aria-label="Progres pemutaran" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
                    <div id="hero-progress-fill" class="bento-progress-fill"></div>
                    <div id="hero-progress-thumb" class="bento-progress-thumb"></div>
                  </div>
                  <div class="bento-time-row">
                    <span id="hero-time-curr">0:00</span>
                    <span id="hero-time-dur">0:00</span>
                  </div>
                </div>
                <div class="bento-controls-row">
                  <button type="button" class="bento-icon-btn" id="hero-btn-shuffle" aria-label="Acak antrean" title="Acak">${ICONS.shuffle}</button>
                  <button type="button" class="bento-icon-btn" id="hero-btn-prev" aria-label="Lagu sebelumnya" title="Sebelumnya">${ICONS.prev}</button>
                  <button type="button" class="bento-play-btn" id="hero-btn-play" aria-label="Putar atau jeda" title="Putar / Jeda">${ICONS.play}</button>
                  <button type="button" class="bento-icon-btn" id="hero-btn-next" aria-label="Lagu berikutnya" title="Berikutnya">${ICONS.next}</button>
                  <button type="button" class="bento-icon-btn" id="hero-btn-repeat" aria-label="Mode ulangi" title="Ulangi">${ICONS.repeat}</button>
                </div>
              </div>
            </article>

            <!-- TENGAH: Jam Digital & Synchronized Equalizer Visualizer -->
            <div class="bento-center-stack">
              <article class="bento-card bento-clock-card" aria-label="Jam Digital">
                <span class="ness-fx-rim" aria-hidden="true"></span>
                <span class="ness-fx-sweep" aria-hidden="true"></span>
                <div id="bento-clock-digits" class="bento-clock-digits">00:00</div>
                <div id="bento-clock-date" class="bento-clock-date">Memuat tanggal...</div>
              </article>
              <article class="bento-card bento-viz-card" aria-label="Audio Visualizer">
                <span class="ness-fx-sweep" aria-hidden="true"></span>
                <canvas id="bento-viz-canvas" data-testid="visualizer-canvas"></canvas>
              </article>
            </div>

            <!-- KANAN: Dual-Pane Statistik Minggu Ini & Live Synced Lyrics -->
            <article class="bento-card bento-lyrics-card" id="bento-lyrics-card" aria-label="Statistik dan Lirik">
              <span class="ness-fx-sweep" aria-hidden="true"></span>
              <div class="bento-lyrics-head">
                <div class="bento-right-tabs" role="tablist" aria-label="Panel kanan">
                  <button type="button" class="bento-right-tab active" id="bento-tab-stats" data-right-tab="stats" role="tab" aria-selected="true">Statistik</button>
                  <button type="button" class="bento-right-tab" id="bento-tab-lyrics" data-right-tab="lyrics" role="tab" aria-selected="false">Lirik</button>
                </div>
                <div class="bento-lyrics-head-right" id="bento-lyrics-controls" style="display:none;">
                  <div class="bento-lyrics-offset" aria-label="Sinkronisasi offset lirik">
                    <button type="button" class="bento-lyrics-offset-btn" id="bento-lyrics-offset-minus" title="Mundurkan lirik -0.5s" aria-label="Mundurkan lirik">−</button>
                    <span class="bento-lyrics-offset-val" id="bento-lyrics-offset-val" title="Klik untuk reset ke 0.0s">0.0s</span>
                    <button type="button" class="bento-lyrics-offset-btn" id="bento-lyrics-offset-plus" title="Majukan lirik +0.5s" aria-label="Majukan lirik">+</button>
                  </div>
                  <button type="button" class="bento-lyrics-pick-btn" id="bento-btn-change-lyrics" title="Ganti sumber lirik (LRCLIB, Musixmatch, Kugou, NetEase, Genius)">Ganti</button>
                  <button type="button" class="bento-lyrics-expand-btn" id="bento-btn-expand-lyrics" title="Buka Lirik Layar Penuh (Sing Mode)" aria-label="Buka Lirik Layar Penuh">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>
                  </button>
                  <span class="bento-lyrics-status" id="bento-lyrics-status" title="Status sinkronisasi lirik">Sync</span>
                </div>
              </div>
              <div class="bento-right-pane active" id="bento-stats-pane" data-testid="weekly-stats-card"></div>
              <div class="bento-right-pane" id="bento-lyrics-pane">
                <div class="bento-lyrics-scroll" id="bento-lyrics-scroll">
                  <div class="bento-lyrics-empty">Pilih atau putar lagu untuk menampilkan lirik berjalan secara sinkron.</div>
                </div>
              </div>
            </article>
          </div>

          <!-- BARIS TENGAH: 2 KOLOM (Dinding Album 3 Baris Bergerak: Playlist / Riwayat / Saran Musik | Hero Artis) -->
          <div class="bento-mid-grid">
            <section class="bento-card bento-wall-card" id="bento-album-wall" aria-label="Dinding Album Bergerak — Playlist, Riwayat, Saran Musik" data-testid="album-marquee-wall">
              <span class="ness-fx-sweep" aria-hidden="true"></span>
              <div class="bento-marquee-rows" id="bento-mosaic-grid"></div>
            </section>

            <article class="bento-card bento-artist-card" id="bento-artist-card" role="button" tabindex="0" aria-label="Hero Artis Aktif">
              <img id="bento-artist-img" class="bento-artist-img" src="${DEFAULT_ART}" alt="Visual artis" referrerpolicy="no-referrer" />
              <div class="bento-artist-halftone" aria-hidden="true"></div>
              <div class="bento-artist-scrim"></div>
              <div class="bento-artist-info">
                <div class="bento-artist-kicker">Artist Hero</div>
                <div id="bento-artist-name" class="bento-artist-name">NESS</div>
              </div>
            </article>
          </div>

          <!-- PLAYLIST KAMU (Impor Spotify / Apple / YouTube / JSON / Lokal) -->
          <section aria-label="Playlist Kamu" id="bento-user-playlists-section" style="margin-top:22px;">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.playlist} <span>Playlist Kamu</span></h2>
              <button type="button" class="bento-refresh-btn" id="bento-home-import-spotify" title="Impor playlist dari Spotify atau link lain">
                ${ICONS.upload}
                <span>Impor Spotify</span>
              </button>
            </div>
            <div class="bento-media-grid" id="bento-user-playlists-grid" data-testid="user-playlists-grid"></div>
          </section>

          <!-- BARIS BAWAH 1: MIX HARIAN (4 Mix dari Top 4 Artis Riwayat) -->
          <section aria-label="Mix Harian">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.sparkles} <span>Mix Harian</span></h2>
            </div>
            <div class="bento-mix-grid" id="bento-mix-grid" data-testid="daily-mix-grid"></div>
          </section>

          <!-- SPOTIFY-STYLE QUICK PICKS (PILIHAN CEPAT) -->
          <section aria-label="Pilihan Cepat" style="margin-top:22px;">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.zap} <span>Pilihan Cepat Untukmu</span></h2>
            </div>
            <div class="ness-quick-picks" id="ness-quick-picks" data-testid="spotify-quick-picks"></div>
          </section>

          <!-- LIVE ONLINE DISCOVERY: RILIS BARU, ALBUM PILIHAN, PLAYLIST ONLINE -->
          <section aria-label="Update Musik Online">
            <div class="bento-discovery-bar">
              <div class="bento-discovery-heading">
                <h2 class="bento-section-title" style="margin:0;">${ICONS.flame} <span>Rilis Baru &amp; Trending Online</span></h2>
                <span class="bento-live-pill" id="bento-feed-badge"><span class="bento-live-dot"></span><span id="bento-feed-updated">Live Feed</span></span>
              </div>
              <div class="bento-discovery-controls">
                <div class="bento-region-tabs" id="bento-region-tabs" role="tablist" aria-label="Wilayah chart">
                  <button type="button" class="bento-region-btn active" data-region="us">Global</button>
                  <button type="button" class="bento-region-btn" data-region="id">Indonesia</button>
                  <button type="button" class="bento-region-btn" data-region="jp">Jepang</button>
                  <button type="button" class="bento-region-btn" data-region="kr">Korea</button>
                </div>
                <button type="button" class="bento-refresh-btn" id="bento-refresh-feed" title="Perbarui lagu baru, album, dan playlist online">
                  ${ICONS.refresh}
                  <span>Perbarui</span>
                </button>
              </div>
            </div>
            <div class="bento-releases-grid" id="bento-releases-grid" data-testid="new-releases-grid"></div>
          </section>

          <section aria-label="Album Pilihan Editor" style="margin-top:22px;">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.disc} <span>Album Pilihan Editor</span></h2>
            </div>
            <div class="bento-media-grid" id="bento-albums-grid" data-testid="online-albums-grid"></div>
          </section>

          <section aria-label="Playlist Kurasi & Mood" style="margin-top:22px;">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.playlist} <span>Playlist Kurasi &amp; Mood</span></h2>
            </div>
            <div class="bento-media-grid" id="bento-playlists-grid" data-testid="online-playlists-grid"></div>
          </section>

          <!-- INLINE COLLECTION PREVIEW PANEL (When clicking an Album or Playlist) -->
          <section class="bento-card bento-collection-panel" id="bento-collection-panel" aria-label="Daftar Lagu Album atau Playlist">
            <div class="bento-collection-head">
              <img id="bento-col-cover" class="bento-collection-cover" src="${DEFAULT_ART}" alt="Cover koleksi" referrerpolicy="no-referrer" />
              <div style="min-width:0;flex:1;">
                <div id="bento-col-kicker" class="bento-artist-kicker">ALBUM ONLINE</div>
                <h3 id="bento-col-title" style="margin:2px 0 2px;font-family:var(--bento-font-display);font-size:18px;font-weight:700;">Memuat...</h3>
                <div id="bento-col-sub" style="font-size:12.5px;color:var(--bento-text-soft);"></div>
              </div>
              <button type="button" class="bento-action-btn" id="bento-col-play-all">Putar Semua</button>
              <button type="button" class="bento-action-btn" id="bento-col-save" style="display:none;">Simpan Playlist</button>
              <button type="button" class="bento-icon-btn" id="bento-col-close" aria-label="Tutup daftar lagu">${ICONS.close}</button>
            </div>
            <div class="bento-col-toolbar">
              <input type="text" id="bento-col-filter" class="bento-col-filter-input" placeholder="Filter judul atau artis di daftar ini..." autocomplete="off" />
            </div>
            <div class="bento-track-list" id="bento-col-tracks"></div>
          </section>
        </section>

        <!-- VIEW 2: SEARCH (Portaled Native Riff Search + Live Online Autocomplete + Source Switcher) -->
        <section class="bento-view" id="view-search" aria-label="Pencarian Musik">
          <div class="bento-search-anchor" id="bento-search-anchor">
            <form class="bento-search-bar-wrap" id="bento-search-form" autocomplete="off">
              ${ICONS.search}
              <input type="text" id="bento-search-input" class="bento-search-input" placeholder="Ketik judul lagu, artis, atau tempel link Spotify..." autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="bento-search-suggest" />
              <button type="button" id="bento-search-clear" class="bento-search-clear-btn" aria-label="Bersihkan pencarian" title="Bersihkan" hidden>${ICONS.close}</button>
              <div class="bento-seg-group" role="tablist" aria-label="Sumber pencarian">
                <button type="button" class="bento-seg-btn active" data-platform="rifflibrary">Semua</button>
                <button type="button" class="bento-seg-btn" data-platform="spotify">Spotify</button>
                <button type="button" class="bento-seg-btn" data-platform="ytmusic">YT Music</button>
                <button type="button" class="bento-seg-btn" data-platform="youtube">YouTube</button>
                <button type="button" class="bento-seg-btn" data-platform="soundcloud">SoundCloud</button>
              </div>
            </form>
            <div class="bento-search-suggest" id="bento-search-suggest" role="listbox" aria-label="Saran pencarian langsung" hidden></div>
          </div>
          <div id="bento-search-status" class="bento-greeting-sub" style="display:none;margin-bottom:10px;"></div>
          <div id="bento-search-local-slot"></div>
          <div id="ness-native-search-host" class="ness-native-search-host"></div>
          <div class="bento-track-list" id="bento-search-results" style="display:none;"></div>
        </section>

        <!-- VIEW 3: LIBRARY -->
        <section class="bento-view" id="view-library" aria-label="Koleksi Lagu">
          <header class="bento-header">
            <div class="bento-greeting-wrap">
              <h1 class="bento-greeting-title">Koleksi <span class="bento-greeting-name">Kamu</span></h1>
            </div>
            <div class="bento-header-actions">
              <button type="button" class="bento-personalize-btn" id="bento-lib-import-spotify">
                ${ICONS.playlist}
                <span>Impor Spotify</span>
              </button>
              <button type="button" class="bento-personalize-btn" id="bento-import-local">
                ${ICONS.upload}
                <span>Audio Lokal</span>
              </button>
            </div>
          </header>
          <section aria-label="Playlist Kamu di Library" style="margin-bottom:22px;">
            <div class="bento-section-head">
              <h2 class="bento-section-title">${ICONS.playlist} <span>Playlist Kamu</span></h2>
            </div>
            <div class="bento-media-grid" id="bento-lib-playlists-grid"></div>
          </section>
          <div class="bento-section-head">
            <h2 class="bento-section-title">${ICONS.heart} <span>Lagu Favorit &amp; Audio Lokal</span></h2>
          </div>
          <div class="bento-track-list" id="bento-liked-list"></div>
        </section>

        <!-- VIEW 4: QUEUE & HISTORY -->
        <section class="bento-view" id="view-queue" aria-label="Antrean dan Riwayat">
          <header class="bento-header" style="align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
            <div class="bento-greeting-wrap">
              <h1 class="bento-greeting-title">Antrean &amp; <span class="bento-greeting-name">Riwayat</span></h1>
              <p class="bento-greeting-sub" id="bento-queue-subtitle">Urutan pemutaran langsung sinkron dengan tombol Berikutnya &amp; Acak</p>
            </div>
            <div class="bento-queue-header-right" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <button type="button" class="bento-action-btn danger" id="bento-btn-clear-queue" style="display:none;" title="Hapus semua lagu berikutnya dalam antrean">Bersihkan Antrean</button>
              <div class="bento-queue-tabs" id="bento-queue-tabs" role="tablist" aria-label="Tab Antrean dan Riwayat">
                <button type="button" class="bento-queue-tab active" data-queue-tab="queue" role="tab" aria-selected="true">Antrean</button>
                <button type="button" class="bento-queue-tab" data-queue-tab="history" role="tab" aria-selected="false">Riwayat</button>
              </div>
            </div>
          </header>
          <div class="bento-queue-panel" id="bento-queue-list"></div>
        </section>

        <!-- NATIVE RIFF DETAIL PORTAL (#view-playlist-detail, #view-album, #view-artist) -->
        <section class="bento-view ness-native-detail-view" id="view-native-detail" aria-label="Detail"></section>

        <!-- VIEW 5: AUDIO EQUALIZER & PRESETS -->
        <section class="bento-view" id="view-eq" aria-label="Equalizer Audio">
          <header class="bento-header">
            <div class="bento-greeting-wrap">
              <h1 class="bento-greeting-title">Audio <span class="bento-greeting-name">Equalizer</span></h1>
              <p class="bento-greeting-sub">10-band equalizer, kecepatan, dan preset suara langsung ke NESS Audio Engine</p>
            </div>
          </header>
          <div class="bento-eq-grid">
            <article class="bento-card bento-eq-panel">
              <div class="bento-lyrics-label">10-Band Equalizer</div>
              <div class="bento-eq-sliders" id="bento-eq-sliders"></div>
            </article>
            <article class="bento-card bento-eq-panel">
              <div class="bento-lyrics-label">Preset Suara</div>
              <div class="bento-preset-row" id="bento-preset-row">
                <button type="button" class="bento-preset-btn active" data-preset="flat">Default</button>
                <button type="button" class="bento-preset-btn" data-preset="bass">Bass Boost</button>
                <button type="button" class="bento-preset-btn" data-preset="vocal">Vocal Clear</button>
                <button type="button" class="bento-preset-btn" data-preset="slowed">Slowed + Reverb</button>
                <button type="button" class="bento-preset-btn" data-preset="nightcore">Nightcore</button>
              </div>
              <div style="margin-top:20px;display:flex;flex-direction:column;gap:14px;">
                <label class="bento-toggle-row">
                  <span>Kecepatan Putar (<strong id="bento-speed-val">1.00x</strong>)</span>
                  <input type="range" id="bento-speed-slider" min="0.7" max="1.4" step="0.05" value="1" style="width:150px;accent-color:#8B5CF6;" />
                </label>
                <label class="bento-toggle-row">
                  <span>Reverb (<strong id="bento-reverb-val">0%</strong>)</span>
                  <input type="range" id="bento-reverb-slider" min="0" max="100" step="5" value="0" style="width:150px;accent-color:#EC4899;" />
                </label>
              </div>
            </article>
          </div>
        </section>
      </main>

      <!-- FLOATING STUDIO BOTTOM PLAYER DOCK -->
      <footer class="bento-bottom-bar" aria-label="Kontrol Pemutar Cepat">
        <div class="bento-bottom-left">
          <div class="bento-bottom-thumb-wrap">
            <img id="bottom-thumb" class="bento-bottom-thumb" src="${DEFAULT_ART}" alt="Cover aktif" referrerpolicy="no-referrer" />
          </div>
          <div class="bento-bottom-track">
            <div id="bottom-title" class="bento-bottom-title">Siap Memutar</div>
            <div class="bento-bottom-artist-row">
              <div id="bottom-artist" class="bento-bottom-artist">NESS</div>
              <button type="button" id="bottom-stream-source" class="bento-hero-stream-badge bento-bottom-stream-badge is-clickable" style="display:none;" title="Klik untuk ganti sumber audio lagu ini"></button>
            </div>
          </div>
          <button type="button" class="bento-icon-btn bento-bottom-like-btn" id="bottom-btn-like" aria-label="Sukai lagu" title="Sukai lagu">${ICONS.heart}</button>
        </div>

        <div class="bento-bottom-center">
          <div class="bento-bottom-controls">
            <button type="button" class="bento-icon-btn bento-transport-sub" id="bottom-btn-shuffle" aria-label="Acak" title="Acak">${ICONS.shuffle}</button>
            <button type="button" class="bento-icon-btn bento-transport-btn" id="bottom-btn-prev" aria-label="Sebelumnya" title="Sebelumnya">${ICONS.prev}</button>
            <button type="button" class="bento-play-btn bento-bottom-play" id="bottom-btn-play" aria-label="Putar atau jeda" title="Putar / Jeda">${ICONS.play}</button>
            <button type="button" class="bento-icon-btn bento-transport-btn" id="bottom-btn-next" aria-label="Berikutnya" title="Berikutnya">${ICONS.next}</button>
            <button type="button" class="bento-icon-btn bento-transport-sub" id="bottom-btn-repeat" aria-label="Ulangi" title="Ulangi">${ICONS.repeat}</button>
          </div>
          <div class="bento-bottom-scrubber-row">
            <span id="bottom-time-curr" class="bento-bottom-time">0:00</span>
            <div class="bento-bottom-progress" id="bottom-progress-track" role="slider" aria-label="Progres lagu" tabindex="0">
              <div class="bento-bottom-progress-rail">
                <div class="bento-bottom-progress-fill" id="bottom-progress-fill"></div>
              </div>
              <div class="bento-bottom-progress-thumb" id="bottom-progress-thumb"></div>
            </div>
            <span id="bottom-time-dur" class="bento-bottom-time">0:00</span>
          </div>
        </div>

        <div class="bento-bottom-right">
          <button type="button" class="bento-icon-btn bento-devices-trigger" id="bottom-btn-devices" aria-label="Hubungkan ke TV atau Perangkat Audio" aria-haspopup="dialog" aria-expanded="false" title="Hubungkan ke TV / Bluetooth / Speaker">
            ${ICONS.devices}
            <span class="bento-device-dot" aria-hidden="true"></span>
          </button>
          <button type="button" class="bento-icon-btn" id="bottom-btn-sing" aria-label="Mode Lirik Layar Penuh" title="Lirik Layar Penuh (Sing Mode)">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>
          </button>
          <button type="button" class="bento-icon-btn" id="bottom-btn-download" aria-label="Unduh lagu" title="Unduh lagu">${ICONS.download}</button>
          <button type="button" class="bento-icon-btn" id="bottom-btn-queue" aria-label="Antrean" title="Antrean">${ICONS.queue}</button>
          <button type="button" class="bento-icon-btn" id="bottom-btn-eq" aria-label="Equalizer" title="Equalizer">${ICONS.eq}</button>
          <div class="bento-volume-group">
            <button type="button" class="bento-icon-btn" id="bottom-btn-mute" aria-label="Bisu" title="Volume">${ICONS.volume}</button>
            <input type="range" id="bottom-volume-slider" class="bento-volume-slider" min="0" max="1" step="0.01" value="1" aria-label="Volume" />
          </div>
        </div>
      </footer>

      <!-- FULL NATIVE NESS SETTINGS HUB (Portals ALL 11 Native Categories) -->
      <div class="bento-drawer-backdrop" id="bento-drawer-backdrop" aria-hidden="true">
        <div class="bento-settings-modal" role="dialog" aria-label="Pengaturan NESS Lengkap">
          <div class="bento-settings-topbar">
            <div class="bento-settings-brand">
              <div style="width:32px;height:32px;display:grid;place-items:center;color:var(--bento-logo-color);">${CELESTIAL_LOGO_SVG}</div>
              <div>
                <h2>Pengaturan NESS</h2>
                <span>Semua kategori lengkap · Antarmuka · Tema · Kualitas Musik · Integrasi · Penyimpanan · Plugin · Akun</span>
              </div>
            </div>
            <button type="button" class="bento-icon-btn" id="bento-close-drawer" aria-label="Tutup pengaturan">${ICONS.close}</button>
          </div>
          <div class="ness-native-settings-host" id="ness-native-settings-host"></div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    // Portal native Riff views (#view-settings, #view-playlist-detail, #view-album, #view-artist, #search-results-container)
    mountNativeSettingsPortal();
    mountNativeViewsPortal();

    // Cache DOM refs
    const ids = [
      'bento-greeting-prefix', 'bento-greeting-name', 'bento-clock-digits', 'bento-clock-date',
      'bento-viz-canvas', 'hero-art', 'hero-title', 'hero-artist', 'hero-stream-source',
      'hero-progress-track', 'hero-progress-fill', 'hero-progress-thumb', 'hero-time-curr', 'hero-time-dur',
      'hero-btn-shuffle', 'hero-btn-prev', 'hero-btn-play', 'hero-btn-next', 'hero-btn-repeat',
      'bento-lyrics-card', 'bento-lyrics-scroll', 'bento-lyrics-status', 'bento-btn-expand-lyrics',
      'bento-tab-stats', 'bento-tab-lyrics', 'bento-stats-pane', 'bento-lyrics-pane', 'bento-lyrics-controls',
      'bento-lyrics-offset-minus', 'bento-lyrics-offset-val', 'bento-lyrics-offset-plus',
      'bento-mosaic-grid',
      'bento-artist-card', 'bento-artist-img', 'bento-artist-name',
      'bento-mix-grid', 'ness-quick-picks', 'bento-releases-grid', 'bento-albums-grid', 'bento-playlists-grid',
      'bento-user-playlists-section', 'bento-user-playlists-grid', 'bento-home-import-spotify',
      'bento-lib-playlists-grid', 'bento-lib-import-spotify',
      'bento-region-tabs', 'bento-refresh-feed', 'bento-feed-updated',
      'bento-collection-panel', 'bento-col-cover', 'bento-col-kicker', 'bento-col-title', 'bento-col-sub',
      'bento-col-play-all', 'bento-col-save', 'bento-col-close', 'bento-col-filter', 'bento-col-tracks',
      'bottom-progress-track', 'bottom-progress-fill', 'bottom-progress-thumb', 'bottom-time-curr', 'bottom-time-dur',
      'bottom-thumb', 'bottom-title', 'bottom-artist', 'bottom-stream-source',
      'bottom-btn-like', 'bottom-btn-prev', 'bottom-btn-play', 'bottom-btn-next',
      'bottom-btn-shuffle', 'bottom-btn-repeat', 'bottom-btn-sing', 'bottom-btn-download', 'bottom-btn-devices', 'bottom-btn-queue', 'bottom-btn-eq',
      'bottom-btn-mute', 'bottom-volume-slider',
      'bento-devices-popover', 'bento-devices-list', 'bento-devices-active-sub', 'bento-devices-refresh',
      'bento-pair-bluetooth', 'bento-pair-cast', 'bento-pair-sound',
      'dynamic-island', 'ness-island-restore-chip', 'di-compact-art', 'di-compact-lyric',
      'di-exp-art', 'di-exp-title', 'di-exp-artist', 'di-exp-sub',
      'di-btn-passthrough', 'di-btn-pip', 'di-btn-unpin', 'di-lyric-prev', 'di-lyric-curr', 'di-lyric-next',
      'di-time-curr', 'di-time-dur', 'di-scrubber', 'di-scrubber-fill',
      'di-btn-shuffle', 'di-btn-prev', 'di-btn-play', 'di-btn-next', 'di-btn-repeat',
      'bento-search-anchor', 'bento-search-form', 'bento-search-input', 'bento-search-clear', 'bento-search-suggest', 'bento-search-status', 'bento-search-local-slot',
      'ness-native-search-host', 'bento-search-results', 'view-native-detail',
      'bento-liked-list', 'bento-queue-list', 'bento-import-local',
      'bento-eq-sliders', 'bento-preset-row', 'bento-speed-slider', 'bento-speed-val',
      'bento-reverb-slider', 'bento-reverb-val',
      'bento-drawer-backdrop', 'bento-open-personalize', 'bento-rail-settings', 'bento-close-drawer',
      'bento-rail-nav', 'bento-rail-liquid-pill',
      'ness-native-settings-host', 'bento-logo-btn',
      'pref-name-input', 'pref-logo-color-group', 'pref-logo-custom-color',
      'pref-scale-slider', 'pref-scale-val', 'pref-region-select',
      'pref-mood-grid', 'pref-marquee-toggle', 'pref-island-toggle',
      'pref-adaptive-bg-toggle', 'pref-mesh-motion-toggle', 'pref-glass-select',
      'pref-reset-all-btn'
    ];
    for (const id of ids) {
      dom[id] = document.getElementById(id);
    }
  }

  // ==========================================================================
  // Mount Full Native #view-settings (All 11 Categories + NESS Dashboard Controls)
  // ==========================================================================
  function mountNativeSettingsPortal() {
    const host = document.getElementById('ness-native-settings-host');
    const nativeSettings = document.getElementById('view-settings');
    if (!host || !nativeSettings) return;

    // Move native #view-settings cleanly into our glassmorphic modal host
    host.appendChild(nativeSettings);
    bentoState.nativeSettingsMounted = true;

    // Inject NESS Bento Dashboard & Logo card into native Interface section
    const interfaceSection = nativeSettings.querySelector('.settings-section[data-cat="interface"]');
    if (interfaceSection && !document.getElementById('ness-dashboard-interface-group')) {
      const card = document.createElement('div');
      card.id = 'ness-dashboard-interface-group';
      card.className = 'm3-group ness-bento-settings-card';
      card.innerHTML = `
        <div class="bento-setting-group-title">NESS Bento Dashboard &amp; Logo</div>
        <div>
          <label class="bento-field-label" for="pref-name-input">Nama Sapaan di Dashboard</label>
          <input type="text" id="pref-name-input" class="bento-text-input" maxlength="24" placeholder="Masukkan namamu (default: NESS)..." />
        </div>
        <div class="bento-setting-row">
          <div class="bento-setting-info">
            <div class="bento-setting-label">Warna Logo Bintang NESS</div>
            <div class="bento-setting-desc">Animasi bintang orbit di pojok kiri atas</div>
          </div>
          <input type="color" id="pref-logo-custom-color" value="#FBBF24" title="Warna kustom logo" style="width:38px;height:30px;border:none;border-radius:8px;background:transparent;cursor:pointer;" />
        </div>
        <div class="bento-color-swatches" id="pref-logo-color-group">
          <button type="button" class="bento-logo-color-btn active" data-logo-mode="white"><span class="bento-mood-swatch" style="background:#ffffff;"></span>Putih</button>
          <button type="button" class="bento-logo-color-btn" data-logo-mode="adaptive"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#8B5CF6,#EC4899,#FBBF24);"></span>Adaptif Lagu</button>
          <button type="button" class="bento-logo-color-btn" data-logo-mode="gold"><span class="bento-mood-swatch" style="background:#FBBF24;"></span>Golden Amber</button>
          <button type="button" class="bento-logo-color-btn" data-logo-mode="rose"><span class="bento-mood-swatch" style="background:#FB7185;"></span>Warm Coral</button>
          <button type="button" class="bento-logo-color-btn" data-logo-mode="rainbow"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#6D28D9,#EC4899,#F59E0B);"></span>Siklus Warna</button>
        </div>
        <div class="bento-setting-row">
          <div class="bento-setting-info">
            <div class="bento-setting-label">Skala Antarmuka Dashboard</div>
            <div class="bento-setting-desc">Atur ukuran proporsi Bento Grid</div>
          </div>
          <div class="bento-range-inline">
            <input type="range" id="pref-scale-slider" min="85" max="115" step="5" value="100" />
            <span class="bento-range-val" id="pref-scale-val">100%</span>
          </div>
        </div>
        <div class="bento-setting-row">
          <div class="bento-setting-info">
            <div class="bento-setting-label">Wilayah Chart &amp; Feed Online</div>
            <div class="bento-setting-desc">Pilihan cepat, rilis baru, album &amp; playlist kurasi</div>
          </div>
          <select id="pref-region-select" class="bento-select">
            <option value="us">Global (US)</option>
            <option value="id">Indonesia</option>
            <option value="jp">Jepang</option>
            <option value="kr">Korea</option>
          </select>
        </div>
        <label class="bento-toggle-row">
          <span>Animasi Dinding Album</span>
          <input type="checkbox" id="pref-marquee-toggle" checked style="accent-color:#FFD60A;width:18px;height:18px;" />
        </label>
        <label class="bento-toggle-row">
          <span>Tampilkan Dynamic Island Selalu</span>
          <input type="checkbox" id="pref-island-toggle" checked style="accent-color:#FFD60A;width:18px;height:18px;" />
        </label>
      `;
      interfaceSection.insertBefore(card, interfaceSection.firstChild);
    }

    // Harmonize all Settings sidebar labels into consistent Indonesian
    const settingsNavLabels = {
      interface: 'Antarmuka',
      theme: 'Tema & Warna',
      banners: 'Latar & Banner',
      tracks: 'Kualitas Musik',
      integrations: 'Integrasi',
      storage: 'Penyimpanan',
      advanced: 'Lanjutan',
      about: 'Tentang',
      'custom-themes': 'Tema Kustom',
      plugins: 'Plugin'
    };
    Object.entries(settingsNavLabels).forEach(([cat, labelText]) => {
      const navBtn = nativeSettings.querySelector(`.settings-nav-btn[data-cat="${cat}"]`);
      if (navBtn) {
        const navSpan = navBtn.querySelector('span');
        if (navSpan) {
          navSpan.removeAttribute('data-i18n');
          navSpan.textContent = labelText;
        }
      }
    });
    const accountSub = nativeSettings.querySelector('#settings-nav-account [data-i18n]');
    if (accountSub && /account/i.test(accountSub.textContent || '')) {
      accountSub.removeAttribute('data-i18n');
      accountSub.textContent = 'Akun';
    }
    const tracksSection = nativeSettings.querySelector('.settings-section[data-cat="tracks"]');
    if (tracksSection && !document.getElementById('ness-audio-quality-group')) {
      const qCard = document.createElement('div');
      qCard.id = 'ness-audio-quality-group';
      qCard.className = 'm3-group ness-bento-settings-card';
      qCard.innerHTML = `
        <div class="bento-setting-group-title">Kualitas Musik &amp; Studio Audio Engine</div>
        <div class="bento-setting-desc" style="margin-bottom:8px;">
          Pilih kualitas streaming &amp; pemrosesan sinyal. <strong>Lossless Lokal / Studio Direct</strong> memutar <strong>FLAC/WAV murni (1000+ kbps)</strong> untuk file lokal, dan stream online maksimum yang tersedia (<strong>48 kHz Opus ~135–256 kbps</strong>) tanpa kompresor limiter — tiap level benar-benar mengunduh codec &amp; bitrate berbeda.
        </div>
        <div class="ness-audio-quality-grid" id="ness-audio-quality-pills">
          <button type="button" class="ness-quality-pill" data-quality="lossless">
            <div class="ness-quality-pill-head">
              <span class="ness-quality-pill-title">Lossless Lokal / Studio Direct</span>
              <span class="ness-quality-pill-badge">FLAC · 48 kHz Direct</span>
            </div>
            <span class="ness-quality-pill-desc">FLAC/WAV lokal bit-perfect; online maks. 48 kHz Opus Direct (bypass limiter)</span>
          </button>
          <button type="button" class="ness-quality-pill" data-quality="high">
            <div class="ness-quality-pill-head">
              <span class="ness-quality-pill-title">Tinggi (Hi-Fi)</span>
              <span class="ness-quality-pill-badge">48 kHz Opus</span>
            </div>
            <span class="ness-quality-pill-desc">Stream jernih ~135–165 kbps Opus 48 kHz dengan EQ/normalisasi aktif</span>
          </button>
          <button type="button" class="ness-quality-pill" data-quality="medium">
            <div class="ness-quality-pill-head">
              <span class="ness-quality-pill-title">Standar</span>
              <span class="ness-quality-pill-badge">128 kbps AAC</span>
            </div>
            <span class="ness-quality-pill-desc">Stream 44.1 kHz AAC-LC (~128 kbps) seimbang untuk penggunaan harian</span>
          </button>
          <button type="button" class="ness-quality-pill" data-quality="low">
            <div class="ness-quality-pill-head">
              <span class="ness-quality-pill-title">Hemat Data</span>
              <span class="ness-quality-pill-badge">~48 kbps AAC</span>
            </div>
            <span class="ness-quality-pill-desc">Stream hemat kuota (~48–52 kbps) untuk koneksi seluler lambat</span>
          </button>
        </div>
        <label class="bento-toggle-row" style="margin-top:10px;">
          <div>
            <div class="bento-setting-label">Jalur Audio Bit-Transparent (Bypass Limiter)</div>
            <div class="bento-setting-desc">Matikan kompresor brickwall -2 dB agar dinamika asli rekaman studio utuh 100%</div>
          </div>
          <input type="checkbox" id="pref-bit-transparent-toggle" checked style="accent-color:#FFD60A;width:18px;height:18px;" />
        </label>
        <div class="ness-stream-live-readout" id="ness-live-audio-spec" aria-live="polite">
          <span><span class="ness-stream-live-dot"></span><strong id="ness-live-audio-spec-label">Engine 48.0 kHz Bit-Transparent Siap</strong></span>
          <span id="ness-live-audio-spec-dsp" style="opacity:0.75;font-size:11px;">Direct Studio Path</span>
        </div>
      `;
      tracksSection.insertBefore(qCard, tracksSection.firstChild);

      qCard.querySelectorAll('.ness-quality-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          const val = pill.getAttribute('data-quality') || 'high';
          applyAudioQualityTier(val, true);
        });
      });

      const bitToggle = qCard.querySelector('#pref-bit-transparent-toggle');
      if (bitToggle) {
        bitToggle.checked = localStorage.getItem('riff_audio_normalize') !== '1';
        bitToggle.addEventListener('change', (e) => {
          const directOn = Boolean(e.target.checked);
          localStorage.setItem('riff_audio_normalize', directOn ? '0' : '1');
          const normSwitch = document.getElementById('btn-audio-normalize');
          if (normSwitch) normSwitch.classList.toggle('active', !directOn);
          if (window.audioEngine && typeof window.audioEngine._updateOutputStage === 'function') {
            window.audioEngine._updateOutputStage();
            window.audioEngine._applyMasterVolume();
          }
          updateLiveAudioSpecReadout();
        });
      }
    }

    // Inject NESS Flowing Gradient & Clean Glassmorphism card into native Theme section
    const themeSection = nativeSettings.querySelector('.settings-section[data-cat="theme"]');
    if (themeSection && !document.getElementById('ness-dashboard-theme-group')) {
      const card = document.createElement('div');
      card.id = 'ness-dashboard-theme-group';
      card.className = 'm3-group ness-bento-settings-card';
      card.innerHTML = `
        <div class="bento-setting-group-title">NESS Liquid Glass &amp; Palet</div>
        <div class="bento-mood-grid" id="pref-mood-grid">
          <button type="button" class="bento-mood-btn active" data-mood="sunset"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#6D28D9,#D946EF,#F43F5E,#F59E0B);"></span>Neon Sunset</button>
          <button type="button" class="bento-mood-btn" data-mood="neoncyber"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#0D2448,#1E56C5,#00D1FF,#00F0B5);"></span>Neon Cyber</button>
          <button type="button" class="bento-mood-btn" data-mood="emerald"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#072E20,#10B981,#22C55E,#0D9488);"></span>Neon Emerald</button>
          <button type="button" class="bento-mood-btn" data-mood="ocean"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#0C1E3E,#2563EB,#06B6D4,#38BDF8);"></span>Deep Ocean</button>
          <button type="button" class="bento-mood-btn" data-mood="liquidgold"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#070709,#9A9AA8,#F6F21E);"></span>Obsidian Solar</button>
          <button type="button" class="bento-mood-btn" data-mood="rose"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#7E22CE,#EC4899,#FB7185,#F97316);"></span>Magenta Pulse</button>
          <button type="button" class="bento-mood-btn" data-mood="amber"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#9333EA,#F43F5E,#F97316,#F59E0B);"></span>Golden Coral</button>
          <button type="button" class="bento-mood-btn" data-mood="aurora"><span class="bento-mood-swatch" style="background:linear-gradient(135deg,#4F46E5,#8B5CF6,#D946EF,#EC4899);"></span>Electric Violet</button>
        </div>
        <label class="bento-toggle-row">
          <div>
            <div class="bento-setting-label">Adaptif Warna Cover Lagu</div>
            <div class="bento-setting-desc">Sesuaikan gradien latar dari cover lagu yang diputar</div>
          </div>
          <input type="checkbox" id="pref-adaptive-bg-toggle" style="accent-color:#FFD60A;width:18px;height:18px;" />
        </label>
        <label class="bento-toggle-row">
          <div>
            <div class="bento-setting-label">Animasi Latar Mesh</div>
            <div class="bento-setting-desc">Gerakan cahaya lembut di latar belakang</div>
          </div>
          <input type="checkbox" id="pref-mesh-motion-toggle" checked style="accent-color:#FFD60A;width:18px;height:18px;" />
        </label>
        <div class="bento-setting-row">
          <div class="bento-setting-info">
            <div class="bento-setting-label">Kepadatan Liquid Glass</div>
            <div class="bento-setting-desc">Tingkat transparansi kartu kaca</div>
          </div>
          <select id="pref-glass-select" class="bento-select">
            <option value="light">Jernih</option>
            <option value="balanced" selected>Seimbang</option>
            <option value="deep">Gelap Kontras</option>
          </select>
        </div>
        <div class="bento-action-row">
          <button type="button" class="bento-action-btn danger" id="pref-reset-all-btn">Reset Tampilan NESS ke Default</button>
        </div>
      `;
      themeSection.insertBefore(card, themeSection.firstChild);
    }

    // Ensure nav buttons inside #settings-nav switch categories reliably even before/after native ui.js init
    nativeSettings.querySelectorAll('.settings-nav-btn[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = btn.getAttribute('data-cat') || 'interface';
        activateNativeSettingsCategory(cat);
      });
    });

    // Replace any leftover "Riff" strings, duplicate/dead legacy-only controls, and localize visible settings
    const DEAD_LEGACY_SETTING_SELECTORS = [
      // Duplicates removed cleanly so only 1 authoritative control remains
      '#setting-song-quality',
      '#settings-slider-scale',
      '#export-account-item',
      '#import-account-item',
      '#card-json-import',
      // Dead / Riff-only or broken controls (with exact DOM IDs)
      '#setting-account-promocode',
      '#setting-np-align-row',
      '#setting-np-toolbar-pos-row',
      '#setting-np-viz',
      '#setting-search-pos-row',
      '#setting-show-yt-platform',
      '#setting-bar-viz-opacity',
      '#setting-bar-viz-sens',
      '#setting-bar-viz-smooth',
      '#setting-viz-style-row',
      '#setting-track-style-row',
      '#setting-icon-figma-controls',
      '#icon-pack-dropdown',
      '#setting-home-layout',
      '#setting-sidebar-home-customizer',
      '#btn-hide-titlebar',
      '#btn-autohide-timestamps',
      '#setting-art-font-row',
      '#setting-riff-library',
      '#setting-riff-library-streaming',
      '#setting-engine-api-row',
      '#btn-compact-engine-btns',
      '#btn-hide-engine-btns',
      '#btn-play-btn-bg',
      '#btn-home-next-to-search',
      '#btn-bar-wave',
      '#bar-viz-pos-group',
      '#toggle-m3-cover',
      '#toggle-m3-hero-covers',
      '#btn-tvk-visualizer-setting',
      '#btn-tvk-visualizer-lyrics-setting',
      '#slider-tvk-vis-opacity-setting',
      '#slider-tvk-bg-blur-setting',
      '#slider-viz-smooth',
      '#slider-viz-sens',
      '#btn-show-local',
      '#btn-show-albums',
      '#btn-wavy-progress',
      '#btn-progress-knob',
      '#btn-progress-bg',
      '#btn-lyrics-fullscreen-only',
      '#setting-lyrics-ease-row',
      '#setting-word-source-row',
      '#setting-lyrics-wordstyle-row',
      '#setting-lyrics-tightness-row',
      '#btn-intensity-bg',
      '#slider-mesh-brightness',
      '#btn-highlight-buttons',
      '#setting-item-mono-brightness',
      '[data-adv="cover_bg"]',
      '[data-adv="track_banners"]',
      '#btn-choose-banner-media',
      '#setting-banner-fit-row',
      '#slider-cover-bg-brightness',
      '#btn-classic-sidebar',
      '[data-adv="mesh_gradient"]',
      '[data-adv="mesh_follow_intensity"]',
      '[data-adv="mesh_cover_color"]',
      '[data-adv="ui_alpha_auto"]',
      '[data-adv="clip_fx"]',
      '[data-adv="my_wave_ambient"]',
      '[data-adv="my_wave"]',
      '[data-adv="jump_back"]',
      '[data-adv="fav_artists"]',
      '[data-adv="connected_audio"]',
      '[data-adv="track_credits"]',
      '[data-adv="credits_fallback"]'
    ];
    const localizeNativeSettingLabels = () => {
      const setItemText = (sel, nameText, hintText) => {
        const node = nativeSettings.querySelector(sel);
        if (!node) return;
        const item = node.classList.contains('setting-item') ? node : node.closest('.setting-item');
        if (!item) return;
        if (nameText) {
          const nEl = item.querySelector('.setting-name');
          if (nEl) { nEl.removeAttribute('data-i18n'); nEl.textContent = nameText; }
        }
        if (hintText) {
          const hEl = item.querySelector('.setting-hint, .setting-item-top span[style*="outline"]');
          if (hEl) { hEl.removeAttribute('data-i18n'); hEl.textContent = hintText; }
        }
      };
      setItemText('#setting-ui-lang-row', 'Bahasa Antarmuka');
      setItemText('#setting-interface-font', 'Font Antarmuka');
      setItemText('#btn-no-hand-cursor', 'Kursor Panah Standar (Tanpa Tangan)', 'Ganti ikon kursor tangan menjadi panah biasa pada tombol & daftar lagu');
      setItemText('#slider-font-scale', 'Ukuran Font');
      setItemText('#slider-corner-radius', 'Kelengkungan Sudut Kartu');
      setItemText('#slider-ui-alpha', 'Transparansi Panel Antarmuka');
      setItemText('#slider-panel-blur', 'Blur Panel Mengambang', 'Intensitas efek blur kaca pada panel mengambang dan modal');
      setItemText('#toggle-explicit-tag', 'Tampilkan Label Eksplisit [E]', 'Menampilkan lencana [E] pada lagu dengan konten eksplisit');
      setItemText('#btn-perf-mode', 'Mode Performa Ringan', 'Nonaktifkan animasi visualizer & mesh berat agar lebih hemat CPU/GPU');
      setItemText('#setting-disable-animations', 'Nonaktifkan Animasi Antarmuka', 'Mengurangi pemakaian CPU/GPU agar navigasi terasa lebih instan tanpa animasi');
      setItemText('#btn-win-media-keys', 'Tangkap Tombol Media Windows (Legacy)', 'Nonaktifkan agar kontrol overlay media & lock screen Windows tetap aktif');
      setItemText('.theme-mode-btn[data-theme-mode]', 'Mode Tema');
      setItemText('#setting-palette-style', 'Gaya Palet Warna');
      setItemText('.theme-palette-setting', 'Warna Aksen');
      setItemText('#slider-theme-hue', 'Warna Dasar (Hue)');
      setItemText('#slider-theme-intensity', 'Intensitas Warna');
      setItemText('#slider-theme-brightness', 'Kecerahan Tema');
      setItemText('[data-adv="banners"]', 'Banner Header Playlist & Detail', 'Tampilkan latar artwork di header playlist, album, dan artis');
      setItemText('#btn-choose-custom-bg', 'Latar Belakang Aplikasi Kustom');
      setItemText('#slider-bg-blur', 'Blur Latar Kustom');
      setItemText('#slider-bg-opacity', 'Opasitas Latar Kustom');
      setItemText('#slider-banner-blur', 'Blur Banner');
      setItemText('#slider-banner-opacity', 'Opasitas Banner');
      setItemText('#slider-banner-fade', 'Gradasi Pudar Banner');
      setItemText('#btn-sp-table-cols', 'Tampilkan Kolom Tabel (Album, Plays, Tanggal)', 'Tampilkan kolom tambahan pada tampilan tabel playlist');
      setItemText('#btn-lyrics-warnings', 'Tampilkan Info Status Lirik', 'Tampilkan lencana status sinkronisasi di panel Lirik saat lirik belum tersedia');
      setItemText('#btn-search-artists', 'Tampilkan Artis di Pencarian');
      setItemText('#btn-show-source-logo', 'Tampilkan Logo Sumber Lagu', 'Tampilkan logo platform & klik untuk ganti sumber audio lagu');
      setItemText('#btn-like-album-tracks', 'Otomatis Sukai Semua Lagu saat Simpan Album', 'Tambahkan seluruh lagu album ke Favorit saat album disimpan');
      setItemText('#btn-show-playlist-recs', 'Tampilkan Rekomendasi di Playlist');
      setItemText('#btn-fav-header-setting', 'Header Playlist di Lagu Disukai');
      setItemText('#btn-show-fav-recs', 'Tampilkan Rekomendasi di Lagu Disukai');
      setItemText('#btn-show-track-numbers', 'Tampilkan Nomor Urut Lagu');
      setItemText('#setting-blocked-manager', 'Artis & Lagu yang Diblokir', 'Item yang diblokir dilewati otomatis dan disembunyikan dari rekomendasi');
      setItemText('#btn-smooth-presets', 'Transisi Preset Audio Halus');
      setItemText('#btn-persist-sound-settings', 'Simpan Pengaturan Suara Otomatis', 'Simpan otomatis pengaturan kualitas, efek, dan preset aktif');
      setItemText('#setting-audio-output-row', 'Perangkat Output Audio', 'Arahkan suara pemutaran ke speaker atau headset tertentu');
      setItemText('#slider-crossfade', 'Crossfade Antar Lagu');
      setItemText('#slider-stream-timeout', 'Batas Waktu Muat Stream', 'Durasi tunggu maksimal sebelum mencoba sumber stream cadangan');
      setItemText('#btn-tr-enabled', 'Terjemahan Lirik');
      setItemText('#setting-tr-lang-row', 'Bahasa Terjemahan Lirik');
      setItemText('#setting-tr-auto-row', 'Terjemahkan Lirik Otomatis');
      setItemText('#setting-lyrics-speed-row', 'Kecepatan Scroll Lirik');
      setItemText('#setting-lyrics-source-row', 'Sumber Lirik Utama', 'Penyedia lirik prioritas dengan fallback otomatis');
      setItemText('#btn-open-clear-cache', 'Bersihkan Cache Sementara', 'Data web sementara & sisa file stream sebagian');
      setItemText('#tools-row', 'Komponen Audio & Stream', 'yt-dlp dan ffmpeg');
      setItemText('#offline-storage-item', 'Penyimpanan Lagu Offline');
      setItemText('#music-folder-item', 'Folder Musik Lokal');
      setItemText('#download-folder-item', 'Folder Unduhan');
      setItemText('#export-all-playlists-item', 'Ekspor Semua Playlist (JSON)', 'Cadangkan seluruh playlist ke satu file JSON');
      setItemText('#import-json-playlists-item', 'Impor Playlist (JSON)', 'Pulihkan playlist dari file JSON cadangan');
      setItemText('#btn-create-shortcut', 'Buat Pintasan Desktop & Menu Aplikasi', 'Tambahkan ikon NESS ke desktop dan menu sistem');
      setItemText('#setting-yt-account', 'Akun YouTube', 'Masuk untuk mengimpor pustaka YouTube pribadimu');
      setItemText('#setting-proxy-manager', 'Proxy Internal Aplikasi (YouTube / SoundCloud)', 'Lewatkan ekstraksi stream NESS via proxy tanpa memengaruhi aplikasi lain');
      setItemText('#btn-tray-on-close', 'Perkecil ke System Tray saat Ditutup', 'Tetap berjalan di latar belakang saat jendela ditutup');
      setItemText('#btn-multi-instance', 'Izinkan Banyak Jendela (Testing)', 'Memungkinkan membuka jendela NESS kedua (berlaku setelah restart)');
      setItemText('#btn-global-shortcuts', 'Pintasan Keyboard Global', 'Ctrl+Shift+Space (Play/Pause), Ctrl+Shift+Kiri/Kanan (Prev/Next), Ctrl+Shift+Atas/Bawah (+/-5 dtk)');
      setItemText('[data-adv="online_lyrics"]', 'Pencarian Lirik Online', 'Ambil lirik sinkron dan teks secara otomatis dari penyedia lirik');
      setItemText('[data-adv="karaoke_words"]', 'Sorot Kata per Kata (Karaoke)', 'Sorot kata aktif secara bertahap bila data timing kata tersedia');
      setItemText('[data-adv="lyrics_autoscroll"]', 'Auto-Scroll Lirik Sinkron', 'Gulir mengikuti baris lirik aktif secara otomatis saat lagu diputar');
      setItemText('[data-adv="albums"]', 'Tampilkan Album di Hasil Pencarian', 'Sertakan daftar album dalam hasil pencarian');
      setItemText('[data-adv="page_glow_gradients"]', 'Gradien & Cahaya di Header Koleksi', 'Tampilkan efek cahaya warna cover pada halaman detail playlist, album, dan artis');
      const secTitles = { integrations: 'Integrasi & Impor', storage: 'Penyimpanan & Cadangan' };
      Object.entries(secTitles).forEach(([c, t]) => {
        const st = nativeSettings.querySelector(`.settings-section[data-cat="${c}"] > .settings-section-title`);
        if (st) st.textContent = t;
      });
      const advTitle = nativeSettings.querySelector('#btn-toggle-adv-section .settings-section-title');
      if (advTitle) advTitle.textContent = 'Pengaturan Lanjutan';
    };
    const wireNativeGapControls = () => {
      const stSlider = document.getElementById('slider-stream-timeout');
      const stVal = document.getElementById('val-stream-timeout');
      if (stSlider && stSlider.dataset.nessWired !== '1') {
        stSlider.dataset.nessWired = '1';
        const savedSec = Math.max(5, Math.min(30, parseInt(localStorage.getItem('riff_stream_timeout') || '12', 10) || 12));
        stSlider.value = String(savedSec);
        if (stVal) stVal.textContent = `${savedSec} dtk`;
        const onTimeoutChange = () => {
          const v = Math.max(5, Math.min(30, parseInt(stSlider.value, 10) || 12));
          if (stVal) stVal.textContent = `${v} dtk`;
          try { localStorage.setItem('riff_stream_timeout', String(v)); } catch (_) {}
        };
        stSlider.addEventListener('input', onTimeoutChange);
        stSlider.addEventListener('change', onTimeoutChange);
      }
    };
    const markPrunedEl = (el) => {
      if (!el) return;
      el.classList.add('ness-pruned-setting');
      el.style.setProperty('display', 'none', 'important');
    };
    const pruneDeadLegacySettings = () => {
      DEAD_LEGACY_SETTING_SELECTORS.forEach((sel) => {
        nativeSettings.querySelectorAll(sel).forEach((node) => {
          if (node.id === 'card-json-import') {
            markPrunedEl(node);
            return;
          }
          const row = node.classList.contains('setting-item') ? node : node.closest('.setting-item');
          if (row) markPrunedEl(row);
        });
      });
      // Hide legacy "Home button icon" section in Theme (targets hidden legacy Riff sidebar)
      const iconPicker = nativeSettings.querySelector('#app-icon-picker-grid');
      if (iconPicker) {
        const grp = iconPicker.closest('.m3-group');
        if (grp) {
          const prevTitle = grp.previousElementSibling;
          if (prevTitle && prevTitle.classList.contains('settings-section-title')) markPrunedEl(prevTitle);
          markPrunedEl(grp);
        }
      }
      // Hide any .m3-group shell whose setting-item rows are 100% hidden (zero empty cards)
      nativeSettings.querySelectorAll('.settings-section .m3-group').forEach((grp) => {
        if (grp.classList.contains('ness-bento-settings-card') || grp.id === 'plugins-list' || grp.id === 'custom-themes-list') return;
        const sec = grp.closest('.settings-section');
        const secCat = sec ? sec.getAttribute('data-cat') : '';
        if (['integrations', 'about', 'account'].includes(secCat)) return;
        const items = Array.from(grp.querySelectorAll(':scope > .setting-item'));
        if (items.length === 0) return;
        const allHidden = items.every((it) => it.classList.contains('ness-pruned-setting') || it.style.display === 'none' || it.classList.contains('hidden'));
        if (allHidden) {
          markPrunedEl(grp);
          const prevTitle = grp.previousElementSibling;
          if (prevTitle && prevTitle.classList.contains('settings-section-title')) markPrunedEl(prevTitle);
        }
      });
      localizeNativeSettingLabels();
    };
    bentoState.pruneDeadLegacySettings = pruneDeadLegacySettings;
    wireNativeGapControls();
    localizeNativeSettingLabels();
    const purgeRiffArtifacts = () => {
      const supportCard = document.getElementById('support-me-group');
      if (supportCard) supportCard.remove();
      const homeIcon = document.getElementById('setting-home-app-icon');
      if (homeIcon) homeIcon.src = DEFAULT_ART;
      pruneDeadLegacySettings();
      sanitizeBrandText(nativeSettings);
      document.querySelectorAll('.modal-backdrop').forEach((m) => sanitizeBrandText(m));
    };
    purgeRiffArtifacts();
    if (window.electronAPI && typeof window.electronAPI.getAppVersion === 'function') {
      window.electronAPI.getAppVersion().then((ver) => {
        if (!ver) return;
        const ab = document.getElementById('about-version');
        if (ab) ab.textContent = `Version ${ver}`;
        document.querySelectorAll('.settings-version-tag').forEach((t) => { t.textContent = `v${ver}`; });
      }).catch(() => {});
    }
    // Wire Account orbital satellite buttons cleanly to Integrations tab
    nativeSettings.querySelectorAll('#acc-orbital-widget .acc-satellite-btn').forEach((btn) => {
      btn.addEventListener('click', () => activateNativeSettingsCategory('integrations'));
    });
    if (typeof MutationObserver === 'function') {
      const pluginsList = document.getElementById('plugins-list');
      if (pluginsList) {
        new MutationObserver(() => sanitizeBrandText(pluginsList)).observe(pluginsList, { childList: true, subtree: true });
      }
      const aboutSec = document.getElementById('settings-section-about');
      if (aboutSec) {
        new MutationObserver(() => {
          const supportCard = document.getElementById('support-me-group');
          if (supportCard) supportCard.remove();
        }).observe(aboutSec, { childList: true });
      }
    }

    // Keep native account nickname display synchronized
    const navAccName = document.getElementById('settings-nav-account-name');
    if (navAccName && (!navAccName.textContent || navAccName.textContent.trim() === 'User')) {
      navAccName.textContent = bentoState.userName;
    }
  }

  function activateNativeSettingsCategory(cat) {
    bentoState.settingsTab = cat || 'interface';
    const nativeSettings = document.getElementById('view-settings');
    if (!nativeSettings) return;
    nativeSettings.classList.add('active', 'modal-open');

    if (typeof window.showSettingsCategory === 'function') {
      try {
        window.showSettingsCategory(bentoState.settingsTab);
      } catch (_) {}
    }

    // Always guarantee active classes match cleanly
    nativeSettings.querySelectorAll('.settings-nav-btn[data-cat]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-cat') === bentoState.settingsTab);
    });
    nativeSettings.querySelectorAll('.settings-section[data-cat]').forEach((sec) => {
      sec.classList.toggle('active', sec.getAttribute('data-cat') === bentoState.settingsTab);
    });
    if (typeof bentoState.pruneDeadLegacySettings === 'function') {
      try { bentoState.pruneDeadLegacySettings(); } catch (_) {}
    }
    if (bentoState.settingsTab === 'integrations' && typeof window.syncDiscordRpcUI === 'function') {
      try { window.syncDiscordRpcUI(); } catch (_) {}
    }
    if (!nativeSettings._nessBrandSanitized) {
      sanitizeBrandText(nativeSettings);
      nativeSettings._nessBrandSanitized = true;
    }
  }

  // ==========================================================================
  // Mount Native Riff Views (#view-playlist-detail, #view-album, #view-artist, #search-results-container)
  // ==========================================================================
  function mountNativeViewsPortal() {
    const detailHost = document.getElementById('view-native-detail');
    const searchHost = document.getElementById('ness-native-search-host');

    const nativeDetailEls = [
      document.getElementById('view-playlist-detail'),
      document.getElementById('view-album'),
      document.getElementById('view-artist')
    ].filter(Boolean);

    if (detailHost) {
      nativeDetailEls.forEach((sec) => {
        detailHost.appendChild(sec);
      });
    }

    const nativeSearchEl = document.getElementById('search-results-container');
    if (searchHost && nativeSearchEl) {
      searchHost.appendChild(nativeSearchEl);
    }

    // Observe native Riff view switches (.active class toggled by modules/ui.js switchView)
    if (typeof MutationObserver === 'function' && detailHost && nativeDetailEls.length > 0) {
      const syncNativeDetailVisibility = () => {
        document.querySelectorAll('.riff-ctx-menu.open').forEach((m) => m.classList.remove('open'));
        const hasActiveDetail = nativeDetailEls.some((el) => el.classList.contains('active'));
        if (hasActiveDetail) {
          if (bentoState.view !== 'native-detail') {
            bentoState.returnView = bentoState.view || 'home';
          }
          bentoState.view = 'native-detail';
          document.querySelectorAll('.bento-view').forEach((v) => {
            v.classList.toggle('active', v.id === 'view-native-detail');
          });
          const stageEl = document.getElementById('bento-stage');
          if (stageEl) stageEl.scrollTop = 0;
          decorateNativeTrackRowBadges(detailHost);
          triggerVirtualScrollUpdate();
        } else if (bentoState.view === 'native-detail') {
          switchView(bentoState.returnView || 'home');
        }
      };

      const viewObserver = new MutationObserver(syncNativeDetailVisibility);
      nativeDetailEls.forEach((sec) => {
        viewObserver.observe(sec, { attributes: true, attributeFilter: ['class'] });
      });

      // Debounced badge decoration (never re-triggers virtual scroll during patching — zero scroll glitch!)
      let isMaterializingList = false;
      let decorateRaf = 0;
      const onNativeContentMutated = () => {
        if (isMaterializingList || window._nessVirtualPatching) return;
        if (decorateRaf) return;
        decorateRaf = requestAnimationFrame(() => {
          decorateRaf = 0;
          if (isMaterializingList || window._nessVirtualPatching) return;
          isMaterializingList = true;
          try {
            decorateNativeTrackRowBadges(detailHost);
            if (searchHost) decorateNativeTrackRowBadges(searchHost);
          } finally {
            isMaterializingList = false;
          }
        });
      };

      const contentObserver = new MutationObserver(onNativeContentMutated);
      contentObserver.observe(detailHost, { childList: true, subtree: true });
      if (searchHost) {
        contentObserver.observe(searchHost, { childList: true, subtree: true });
      }
    }
  }

  // Keep virtualized lists active for playlists > 48 tracks (zero 10,000-node DOM spikes!)
  // and forward scroll events from #bento-stage directly to virtualized containers.
  const VIRTUAL_LIST_IDS = [
    'playlist-tracks-list',
    'favorites-tracks-list',
    'local-tracks-list',
    'artist-all-tracks-list',
    'artist-popular-tracks-list',
    'artist-tracks-list',
    'artist-cat-tracks-list',
    'album-tracks-list'
  ];

  window.decorateBentoVirtualRows = (rowsOrRoot) => {
    if (!rowsOrRoot) return;
    if (Array.isArray(rowsOrRoot)) {
      for (const row of rowsOrRoot) {
        if (!row) continue;
        const track = row._trackData;
        const badge = row.querySelector && row.querySelector('.track-source-logo-badge');
        if (!track || !badge) continue;
        const meta = resolveTrackSourceBadge(track);
        if (badge.dataset.nessSource === meta.id && badge.querySelector('.ness-source-label')) continue;
        badge.dataset.nessSource = meta.id;
        badge.title = meta.label;
        badge.innerHTML = `${meta.svg}<span class="ness-source-label">${escapeHtml(meta.label)}</span>`;
      }
      return;
    }
    decorateNativeTrackRowBadges(rowsOrRoot);
  };

  function upgradeVisibleVirtualLists() {
    for (const id of VIRTUAL_LIST_IDS) {
      const listEl = document.getElementById(id);
      if (listEl && listEl.offsetParent !== null && typeof listEl._vScrollHandler === 'function') {
        listEl._vScrollHandler();
      }
    }
  }

  function triggerVirtualScrollUpdate() {
    if (bentoState.view !== 'native-detail') return;
    for (const id of VIRTUAL_LIST_IDS) {
      const listEl = document.getElementById(id);
      if (!listEl || listEl.offsetParent === null) continue;
      if (typeof listEl._vScrollHandler === 'function') {
        listEl._vScrollHandler();
      }
    }
  }

  function bindStageVirtualScrollBridge() {
    const stageEl = document.getElementById('bento-stage');
    if (!stageEl) return;
    let searchPageCooldown = 0;
    let scrollIdleTimer = 0;
    stageEl.addEventListener('scroll', () => {
      if (!document.body.classList.contains('ness-scrolling')) {
        document.body.classList.add('ness-scrolling');
        if (window.NessLiquid && typeof window.NessLiquid.setPaused === 'function' && !document.body.classList.contains('ness-settings-open')) {
          window.NessLiquid.setPaused(true);
        }
      }
      clearTimeout(scrollIdleTimer);
      scrollIdleTimer = setTimeout(() => {
        document.body.classList.remove('ness-scrolling');
        if (window.NessLiquid && typeof window.NessLiquid.setPaused === 'function' && !document.body.classList.contains('ness-settings-open')) {
          window.NessLiquid.setPaused(!bentoState.meshMotion);
        }
      }, 140);

      triggerVirtualScrollUpdate();
      // Trigger Riff native Search infinite pagination when scrolling near bottom of Search view
      if (bentoState.view === 'search') {
        const remaining = stageEl.scrollHeight - (stageEl.scrollTop + stageEl.clientHeight);
        if (remaining < 360 && performance.now() - searchPageCooldown > 600) {
          searchPageCooldown = performance.now();
          const mainContent = document.getElementById('main-content');
          if (mainContent) mainContent.dispatchEvent(new Event('scroll'));
        }
      }
    }, { passive: true });
    window.addEventListener('resize', triggerVirtualScrollUpdate, { passive: true });
  }

  // ==========================================================================
  // Clock & Dynamic Greeting
  // ==========================================================================
  function updateGreetingAndClock() {
    const now = new Date();
    if (dom['bento-greeting-prefix']) {
      dom['bento-greeting-prefix'].textContent = Logic.getIndonesianGreeting(now.getHours());
    }
    if (dom['bento-greeting-name']) {
      dom['bento-greeting-name'].textContent = bentoState.userName;
    }
    if (dom['bento-clock-digits']) {
      dom['bento-clock-digits'].textContent = Logic.formatClockTime(now);
    }
    if (dom['bento-clock-date']) {
      dom['bento-clock-date'].textContent = Logic.formatIndonesianDate(now);
    }
  }

  // ==========================================================================
  // View Switching & Thick Liquid Glass Left-Rail Morphing Droplet Pill
  // ==========================================================================
  function moveRailLiquidPill(viewName, animate = true) {
    const pill = dom['bento-rail-liquid-pill'];
    if (!pill) return;
    const effectiveView = viewName === 'native-detail' ? (bentoState.returnView || 'home') : (viewName || 'home');
    const activeBtn = document.querySelector(`.bento-rail-btn[data-view="${effectiveView}"]`)
      || document.querySelector('.bento-rail-btn[data-view="home"]');
    if (!activeBtn) return;

    const pillH = pill.offsetHeight || 44;
    const targetY = Math.round(activeBtn.offsetTop + (activeBtn.offsetHeight - pillH) / 2);
    const prevY = Number(bentoState.railPillY) || 0;
    const dist = Math.abs(targetY - prevY);
    bentoState.railPillY = targetY;

    if (!animate) {
      pill.classList.add('no-anim');
      pill.style.setProperty('--pill-y', `${targetY}px`);
      pill.style.opacity = '1';
      void pill.offsetHeight;
      pill.classList.remove('no-anim');
      return;
    }

    pill.style.opacity = '1';
    if (dist > 4) {
      const stretch = Math.min(1.48, 1.18 + dist / 240);
      const squish = Math.max(0.76, 1 / Math.sqrt(stretch));
      pill.style.setProperty('--pill-stretch-y', stretch.toFixed(3));
      pill.style.setProperty('--pill-stretch-x', squish.toFixed(3));
      pill.classList.remove('is-morphing');
      void pill.offsetHeight;
      pill.classList.add('is-morphing');
      clearTimeout(bentoState.railMorphTimer);
      bentoState.railMorphTimer = setTimeout(() => {
        pill.classList.remove('is-morphing');
      }, 360);
    }
    pill.style.setProperty('--pill-y', `${targetY}px`);
  }

  function switchView(viewName) {
    document.querySelectorAll('.riff-ctx-menu.open').forEach((m) => m.classList.remove('open'));
    // When leaving native Riff detail views via Bento rail, clear native .active state
    // and reset window.state.currentView so re-opening the same playlist later works cleanly.
    if (viewName !== 'native-detail') {
      ['view-playlist-detail', 'view-album', 'view-artist'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('active');
      });
      // Release heavy detached track-row DOM & decoded bitmaps when leaving detail views
      ['playlist-tracks-list', 'playlist-recs-list', 'album-tracks-list', 'artist-popular-tracks-list'].forEach((listId) => {
        const listEl = document.getElementById(listId);
        if (listEl && listEl.childElementCount > 0) listEl.textContent = '';
      });
      if (window.state && ['playlist-detail', 'album', 'artist'].includes(window.state.currentView)) {
        window.state.currentView = 'discover';
      }
    }

    bentoState.view = viewName;
    document.querySelectorAll('.bento-view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${viewName}`);
    });
    document.querySelectorAll('.bento-rail-btn[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    moveRailLiquidPill(viewName, true);
    const stageEl = document.getElementById('bento-stage');
    if (stageEl) stageEl.scrollTop = 0;

    if (viewName === 'home') {
      renderUserPlaylists();
      if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(true);
      if (bentoState.lyricsLines.length > 0) {
        requestAnimationFrame(() => {
          const a = getAudioEl();
          bentoState.lyricsUserScrollUntil = 0;
          syncActiveLyricLine(a ? a.currentTime : 0, true);
        });
      }
    } else if (viewName === 'search' && dom['bento-search-input']) {
      if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(false);
      setTimeout(() => dom['bento-search-input'].focus(), 60);
    } else {
      if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(false);
      if (viewName === 'library') {
        renderUserPlaylists();
        renderLikedView();
      } else if (viewName === 'queue') {
        renderQueueView();
      }
    }
  }

  // ==========================================================================
  // Blazing-Fast Stream Pre-Warming & Buffering State
  // ==========================================================================
  function setBufferingUI(isBuffering) {
    clearTimeout(bentoState.bufferingTimer);
    [dom['hero-btn-play'], dom['bottom-btn-play'], dom['di-btn-play']].forEach((btn) => {
      if (btn) btn.classList.toggle('is-buffering', Boolean(isBuffering));
    });
    if (isBuffering) {
      bentoState.bufferingTimer = setTimeout(() => setBufferingUI(false), 9000);
    }
  }

  function updateLiveAudioSpecReadout() {
    const labelEl = document.getElementById('ness-live-audio-spec-label');
    const dspEl = document.getElementById('ness-live-audio-spec-dsp');
    const pills = document.querySelectorAll('#ness-audio-quality-pills .ness-quality-pill');
    const savedQ = localStorage.getItem('riff_audio_quality') || 'high';
    const effectivePill = savedQ === 'max' ? 'lossless' : savedQ;
    pills.forEach((p) => p.classList.toggle('active', p.getAttribute('data-quality') === effectivePill));

    const bitToggle = document.getElementById('pref-bit-transparent-toggle');
    if (bitToggle) bitToggle.checked = localStorage.getItem('riff_audio_normalize') !== '1';

    const meta = bentoState.lastStreamQualityMeta || window.__NESS_LAST_STREAM_META__ || (bentoState.activeTrack && bentoState.activeTrack._streamQualityMeta) || null;
    const sig = (window.audioEngine && typeof window.audioEngine.getSignalPathInfo === 'function')
      ? window.audioEngine.getSignalPathInfo()
      : { sampleRate: 48000, limiterBypassed: localStorage.getItem('riff_audio_normalize') !== '1', bitTransparent: true };

    if (labelEl) {
      if (meta && meta.label) {
        labelEl.textContent = meta.label;
      } else {
        const tierMap = {
          lossless: 'Mode Lossless / Studio Master (48 kHz Direct)',
          max: 'Mode Studio Master Max (48 kHz Direct)',
          high: 'Mode Tinggi Hi-Fi (48 kHz Opus/AAC)',
          medium: 'Mode Standar (128 kbps AAC)',
          low: 'Mode Hemat Data (~64 kbps)'
        };
        labelEl.textContent = tierMap[savedQ] || tierMap.high;
      }
    }
    if (dspEl) {
      const srKhz = ((Number(sig.sampleRate) || 48000) / 1000).toFixed(1).replace(/\.0$/, '');
      dspEl.textContent = sig.limiterBypassed
        ? `Output ${srKhz} kHz · Bit-Transparent Direct`
        : `Output ${srKhz} kHz · Normalisasi Aktif`;
    }
  }

  async function applyAudioQualityTier(newQuality, reloadActiveStream = true) {
    const valid = ['low', 'medium', 'high', 'lossless', 'max'];
    const q = valid.includes(newQuality) ? newQuality : 'high';
    localStorage.setItem('riff_audio_quality', q);
    bentoState.qualitySwitchSeq = (bentoState.qualitySwitchSeq || 0) + 1;
    const reqSeq = bentoState.qualitySwitchSeq;

    // In Lossless / Studio Master mode, ensure brickwall limiter normalization is bypassed for pure studio dynamics
    if (q === 'lossless' || q === 'max') {
      localStorage.setItem('riff_audio_normalize', '0');
      if (window.audioEngine && typeof window.audioEngine._updateOutputStage === 'function') {
        window.audioEngine._updateOutputStage();
        window.audioEngine._applyMasterVolume();
      }
    }

    // Clear stale preloaded URLs from lower quality tiers
    const clearPreloaded = (arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach((t) => {
        if (t && typeof t === 'object') {
          delete t._preloadedStreamUrl;
          delete t._preloadedStreamQuality;
          delete t._preloadedQualityMeta;
        }
      });
    };
    clearPreloaded(bentoState.catalogTracks);
    clearPreloaded(bentoState.historyTracks);
    clearPreloaded(bentoState.adaptiveSuggestions);
    if (window.state && Array.isArray(window.state.queue)) clearPreloaded(window.state.queue);

    try {
      window.dispatchEvent(new CustomEvent('ness-audio-quality-changed', { detail: { quality: q, source: 'bento-card' } }));
    } catch (_) {}
    updateLiveAudioSpecReadout();

    // Seamlessly upgrade active stream in-place preserving playback position & lyric sync
    const audio = getAudioEl();
    const curTrack = bentoState.activeTrack || (window.state && window.state.currentTrack);
    if (reloadActiveStream && audio && curTrack && (audio.getAttribute('src') || audio.currentSrc) && !curTrack.isLocal && curTrack.platform !== 'local') {
      const labelEl = document.getElementById('ness-live-audio-spec-label');
      const tierNames = { low: 'Hemat Data (~48 kbps)', medium: 'Standar (128 kbps AAC)', high: 'Tinggi (48 kHz Opus)', lossless: 'Studio Direct (48 kHz Opus)', max: 'Studio Direct (48 kHz Opus)' };
      if (labelEl) labelEl.textContent = `Mengalihkan stream ke ${tierNames[q] || q}...`;

      const wasPlaying = !audio.paused;
      const resumeSec = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      try {
        const origId = String(curTrack._origId || curTrack.id || '');
        const isCatTrack = /^(?:sp_|dz_|dz-|it_|it-)/i.test(origId) || ['spotify', 'deezer', 'itunes'].includes(String(curTrack._origPlatform || curTrack.platform || '').toLowerCase());
        const hasResolvedYt = !isCatTrack && Boolean(curTrack.resolvedYtId && /^[a-zA-Z0-9_-]{11}$/.test(String(curTrack.resolvedYtId)));
        const params = new URLSearchParams({
          id: String(isCatTrack ? origId : (hasResolvedYt ? curTrack.resolvedYtId : (curTrack.id || ''))),
          url: String(isCatTrack ? '' : (hasResolvedYt ? `https://www.youtube.com/watch?v=${curTrack.resolvedYtId}` : (curTrack.url || ''))),
          platform: String(isCatTrack ? (curTrack._origPlatform || curTrack.platform || 'spotify') : (hasResolvedYt ? 'ytmusic' : (curTrack.platform || 'ytmusic'))),
          quality: q,
          title: String(curTrack.title || ''),
          artist: String(curTrack.artist || ''),
          duration: String(curTrack._catalogDuration || curTrack.duration || 0),
          bust: '1'
        });
        const res = await fetch(await apiUrl(`/api/stream-info?${params.toString()}`));
        if (reqSeq !== bentoState.qualitySwitchSeq) return;
        if (res.ok) {
          const data = await res.json();
          if (reqSeq !== bentoState.qualitySwitchSeq) return;
          if (data && data.success && data.streamUrl && (bentoState.activeTrack === curTrack || (window.state && window.state.currentTrack === curTrack))) {
            if (data.qualityMeta) {
              curTrack._streamQualityMeta = data.qualityMeta;
              bentoState.lastStreamQualityMeta = data.qualityMeta;
              window.__NESS_LAST_STREAM_META__ = data.qualityMeta;
            }
            audio.src = data.streamUrl;
            const restoreTime = () => {
              audio.removeEventListener('loadedmetadata', restoreTime);
              if (resumeSec > 0.3 && Number.isFinite(audio.duration) && resumeSec < audio.duration - 0.5) {
                try { audio.currentTime = resumeSec; } catch (_) {}
              }
              if (wasPlaying) audio.play().catch(() => {});
              updateLiveAudioSpecReadout();
            };
            audio.addEventListener('loadedmetadata', restoreTime, { once: true });
            updateLiveAudioSpecReadout();
          }
        }
      } catch (_) {
        if (reqSeq === bentoState.qualitySwitchSeq) updateLiveAudioSpecReadout();
      }
    }
  }

  async function prewarmTrackStream(track) {
    if (!track || !track.id || track.isLocal || track.platform === 'local') return;
    const quality = localStorage.getItem('riff_audio_quality') || 'high';
    if (
      track._preloadedStreamUrl &&
      track._preloadedStreamQuality === quality &&
      track._preloadedAt &&
      Date.now() - track._preloadedAt < 150000
    ) {
      return;
    }
    const key = `${track.id}|${quality}`;
    if (bentoState.prewarmInFlight.has(key)) return;
    bentoState.prewarmInFlight.add(key);

    try {
      const q = new URLSearchParams({
        id: String(track.id),
        platform: String(track.platform || 'ytmusic'),
        quality,
        title: String(track.title || ''),
        artist: String(track.artist || '')
      });
      const res = await fetch(await apiUrl(`/api/stream-info?${q.toString()}`));
      if (!res.ok) return;
      const data = await res.json();
      const url = data && (data.streamUrl || data.url);
      if (url) {
        track._preloadedStreamUrl = url;
        track._preloadedStreamQuality = quality;
        track._preloadedAt = Date.now();
        if (data.qualityMeta) track._preloadedQualityMeta = data.qualityMeta;
      }
    } catch (_) {
    } finally {
      bentoState.prewarmInFlight.delete(key);
    }
  }

  function scheduleHoverPrewarm(track) {
    if (!track || !track.id) return;
    clearTimeout(bentoState.hoverPrewarmTimer);
    bentoState.hoverPrewarmTimer = setTimeout(() => {
      prewarmTrackStream(track);
    }, 85);
  }

  // ==========================================================================
  // Playback Bridge (Wires Directly to NESS Live Audio Engine)
  // ==========================================================================
  function playBentoTrack(track, queueList = null, startIndex = -1, context = null, sourceLabel = '') {
    if (!track) return;
    bentoState.islandTransitionUntil = Date.now() + 6000;
    if (window.state) window.state.trackSwitchUntil = bentoState.islandTransitionUntil;
    beginPlaySession(track);
    bentoState.sessionHasInteracted = true;
    bentoState.activeTrack = track;
    const isNonPlaylistFeed = queueList === bentoState.catalogTracks
      || queueList === bentoState.searchResults
      || queueList === bentoState.historyTracks
      || queueList === bentoState.adaptiveSuggestions;
    if (!isNonPlaylistFeed && Array.isArray(queueList) && queueList.length > 1) {
      detectPlaylistContextFromQueue(queueList);
    } else if (isNonPlaylistFeed) {
      bentoState.activePlaylistCtx = null;
    }

    const key = trackKey(track);
    if (bentoState.audioMetaTrackKey !== key) {
      bentoState.audioMetaTrackKey = '';
    }
    bentoState.historyTracks = [track, ...bentoState.historyTracks.filter((t) => trackKey(t) !== key)].slice(0, 60);
    recordPlayEvent(track);
    if (!bentoState.rightCardUserPinned) {
      setRightCardTab('lyrics', false);
    }

    // Update UI & trigger smooth 2.5s track palette transition immediately
    syncTrackVisuals(track, true);
    setBufferingUI(true);

    const resolvedContext = context || (
      track.platform === 'local' ? 'local' :
      (bentoState.likedTracks && queueList === bentoState.likedTracks ? 'favorites' :
      (!isNonPlaylistFeed && Array.isArray(queueList) && queueList.length > 1 && bentoState.activePlaylistCtx ? 'playlist' : 'discover'))
    );
    const list = Array.isArray(queueList) && queueList.length > 0
      ? queueList
      : [track];
    const idx = startIndex >= 0 ? startIndex : Math.max(0, list.findIndex((t) => trackKey(t) === key));

    if (window.state) {
      if (sourceLabel) window.state.queueSourceLabel = sourceLabel;
      else if (resolvedContext === 'playlist' && bentoState.activePlaylistCtx && bentoState.activePlaylistCtx.name) {
        window.state.activePlaylistName = bentoState.activePlaylistCtx.name;
      }
    }

    if (typeof window.playTrack === 'function') {
      try {
        window.playTrack(track, list, idx, resolvedContext);
      } catch (err) {
        console.warn('[NESS] playTrack fallback:', err);
        setBufferingUI(false);
      }
    } else {
      const audio = getAudioEl();
      if (audio && track.url) {
        audio.src = track.url;
        audio.play().catch(() => setBufferingUI(false));
      } else {
        setBufferingUI(false);
      }
    }

    if (bentoState.view === 'queue') renderQueueView();

    // Pre-warm the ACTUAL next track in window.state.queue (respecting deterministic shuffle!)
    setTimeout(() => {
      const liveQueue = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : list;
      const liveIdx = (window.state && Number.isInteger(window.state.queueIndex)) ? window.state.queueIndex : idx;
      const nextTrack = liveQueue[liveIdx + 1];
      if (nextTrack) prewarmTrackStream(nextTrack);
    }, 850);
  }

  function handleTogglePlay() {
    const audio = getAudioEl();
    if (!bentoState.activeTrack && bentoState.catalogTracks.length > 0) {
      playBentoTrack(bentoState.catalogTracks[0], bentoState.catalogTracks, 0);
      return;
    }
    if (bentoState.activeTrack && (!audio || !audio.getAttribute('src'))) {
      playBentoTrack(bentoState.activeTrack, bentoState.catalogTracks);
      return;
    }
    if (typeof window.togglePlayPause === 'function') {
      window.togglePlayPause();
    } else if (audio) {
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    }
  }

  function getFallbackNavPool() {
    const active = bentoState.activeTrack || (window.state && window.state.currentTrack);
    const activeK = trackKey(active);
    if (Array.isArray(bentoState.searchResults) && bentoState.searchResults.length > 1) {
      if (bentoState.searchResults.some((t) => trackKey(t) === activeK)) {
        return bentoState.searchResults;
      }
    }
    const pls = getUserPlaylists();
    for (const pl of pls) {
      if (pl && Array.isArray(pl.tracks) && pl.tracks.length > 1) {
        if (pl.tracks.some((t) => trackKey(t) === activeK)) return pl.tracks;
      }
    }
    if (bentoState.catalogTracks.length > 1) return bentoState.catalogTracks;
    if (pls[0] && Array.isArray(pls[0].tracks) && pls[0].tracks.length > 1) return pls[0].tracks;
    if (bentoState.historyTracks.length > 1) return bentoState.historyTracks;
    return bentoState.catalogTracks;
  }

  function syncGlobalActiveTrackNow() {
    if (window.state && window.state.currentTrack) {
      bentoState.sessionHasInteracted = true;
      if (Array.isArray(window.state.queue) && window.state.queue.length > 1) {
        detectPlaylistContextFromQueue(window.state.queue);
      }
      if (trackKey(window.state.currentTrack) !== trackKey(bentoState.activeTrack)) {
        beginPlaySession(window.state.currentTrack);
        bentoState.activeTrack = window.state.currentTrack;
        if (!bentoState.rightCardUserPinned) {
          setRightCardTab('lyrics', false);
        }
        syncTrackVisuals(window.state.currentTrack, true);
        if (typeof window.updateActiveCoverBg === 'function') {
          try { window.updateActiveCoverBg(); } catch (_) {}
        }
        recordPlayEvent(window.state.currentTrack);
      } else {
        pushOsIslandState(true);
      }
      updateLiveAudioSpecReadout();
    }
  }

  function handleNextTrack() {
    bentoState.islandTransitionUntil = Date.now() + 6000;
    if (window.state) window.state.trackSwitchUntil = bentoState.islandTransitionUntil;
    updateDynamicIslandVisibility();
    evaluateActivePlaySession(false);
    if (typeof window.playNext === 'function' && window.state && window.state.queue && window.state.queue.length >= 1) {
      setBufferingUI(true);
      Promise.resolve(window.playNext()).finally(() => {
        syncGlobalActiveTrackNow();
        setTimeout(syncGlobalActiveTrackNow, 80);
      });
      syncGlobalActiveTrackNow();
      pushOsIslandState(true);
      return;
    }
    const pool = getFallbackNavPool();
    if (!pool || pool.length === 0) return;
    const curIdx = pool.findIndex((t) => trackKey(t) === trackKey(bentoState.activeTrack));
    const nextIdx = bentoState.isShuffle
      ? Math.floor(Math.random() * pool.length)
      : (curIdx + 1) % pool.length;
    playBentoTrack(pool[nextIdx], pool, nextIdx);
  }

  function handlePrevTrack() {
    bentoState.islandTransitionUntil = Date.now() + 6000;
    if (window.state) window.state.trackSwitchUntil = bentoState.islandTransitionUntil;
    updateDynamicIslandVisibility();
    const now = Date.now();
    const recentPrevTap = now - (bentoState.lastPrevClickAt || 0) < 5500;
    bentoState.lastPrevClickAt = now;

    const audio = getAudioEl();
    if (audio && audio.currentTime > 4 && !recentPrevTap) {
      audio.currentTime = 0;
      updateProgressUI(0, audio.duration || 0);
      syncActiveLyricLine(0, true);
      pushOsIslandState(true);
      return;
    }
    if (audio && audio.currentTime > 0) {
      try { audio.currentTime = 0; } catch (_) {}
    }
    if (typeof window.playPrev === 'function' && window.state && window.state.queue && window.state.queue.length > 1) {
      setBufferingUI(true);
      window.playPrev();
      syncGlobalActiveTrackNow();
      setTimeout(syncGlobalActiveTrackNow, 80);
      pushOsIslandState(true);
      return;
    }
    const pool = getFallbackNavPool();
    if (!pool || pool.length === 0) return;
    const curIdx = pool.findIndex((t) => trackKey(t) === trackKey(bentoState.activeTrack));
    const prevIdx = curIdx > 0 ? curIdx - 1 : pool.length - 1;
    playBentoTrack(pool[prevIdx], pool, prevIdx);
  }

  function seekToRatio(ratio) {
    const audio = getAudioEl();
    if (!audio) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const dur = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : (bentoState.activeTrack && bentoState.activeTrack.duration ? bentoState.activeTrack.duration : 0);
    if (dur > 0) {
      audio.currentTime = clamped * dur;
      updateProgressUI(audio.currentTime, dur);
      pushOsIslandState(true);
    }
  }

  const HERO_PAUSE_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.4" height="15" rx="1.4"/><rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4"/></svg>';
  const HERO_PLAY_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5.25C7 4.22 8.13 3.59 9.01 4.14L18.8 10.89C19.6 11.39 19.6 12.61 18.8 13.11L9.01 19.86C8.13 20.41 7 19.78 7 18.75V5.25Z"/></svg>';

  function syncCollectionPlaybackUI() {
    const audio = getAudioEl();
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended) || Boolean(window.state && window.state.isPlaying);
    const ctx = (window.state && window.state.activePlaybackContext) || null;
    const shufOn = Boolean((window.state && window.state.isShuffle) || bentoState.isShuffle);

    const setHeroBtn = (btn, isThisCtx) => {
      if (!btn) return;
      const showPause = Boolean(isThisCtx && isPlaying);
      const nextState = showPause ? 'pause' : 'play';
      if (btn.dataset.nessHeroPlayState !== nextState) {
        btn.dataset.nessHeroPlayState = nextState;
        btn.innerHTML = showPause ? HERO_PAUSE_SVG : HERO_PLAY_SVG;
      }
      btn.classList.toggle('is-playing-context', Boolean(isThisCtx));
      btn.classList.toggle('is-paused-context', Boolean(isThisCtx && !isPlaying));
      btn.title = showPause ? 'Jeda pemutaran' : (isThisCtx ? 'Lanjutkan pemutaran' : 'Putar');
      btn.setAttribute('aria-label', btn.title);
    };

    const curPlId = String((window.state && window.state.currentPlaylistId) || '');
    const isThisPl = Boolean(ctx && ctx.type === 'playlist' && curPlId && String(ctx.id) === curPlId);
    setHeroBtn(document.getElementById('btn-play-playlist'), isThisPl);

    const curAlbId = String(
      (window.state && (window.state.currentAlbumId || (window.state.currentAlbum && (window.state.currentAlbum.id || `${window.state.currentAlbum.artist || ''}::${window.state.currentAlbum.title || ''}`)))) || ''
    );
    const isThisAlb = Boolean(ctx && ctx.type === 'album' && curAlbId && String(ctx.id) === curAlbId);
    setHeroBtn(document.getElementById('btn-play-album'), isThisAlb);

    const isThisFav = Boolean(ctx && ctx.type === 'favorites');
    setHeroBtn(document.getElementById('btn-play-favorites'), isThisFav);

    const shufTitle = shufOn ? 'Mode Acak aktif (klik untuk Urut)' : 'Mode Urut (klik untuk Acak)';
    [
      document.getElementById('btn-play-playlist-shuffle'),
      document.getElementById('btn-shuffle-album'),
      document.getElementById('btn-shuffle-favorites')
    ].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle('is-active', shufOn);
      btn.classList.toggle('active', shufOn);
      btn.title = shufTitle;
      btn.setAttribute('aria-pressed', String(shufOn));
    });

    const activePlId = (ctx && ctx.type === 'playlist') ? String(ctx.id || '') : '';
    document.querySelectorAll('.bento-media-card[data-playlist-id], .playlist-item[data-playlist-id]').forEach((card) => {
      const pid = String(card.dataset.playlistId || '');
      const matches = Boolean(activePlId && pid === activePlId);
      card.classList.toggle('is-playing-playlist', Boolean(matches && isPlaying));
      card.classList.toggle('is-paused-playlist', Boolean(matches && !isPlaying));
      let badge = card.querySelector('.ness-pl-active-pill');
      if (matches) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'ness-pl-active-pill';
          const wrap = card.querySelector('.bento-media-cover-wrap') || card;
          wrap.appendChild(badge);
        }
        const nextPillState = isPlaying ? 'playing' : 'paused';
        if (badge.dataset.playState !== nextPillState) {
          badge.dataset.playState = nextPillState;
          badge.innerHTML = isPlaying
            ? '<span class="ness-pl-eq" aria-hidden="true"><i></i><i></i><i></i></span><span>Sedang Diputar</span>'
            : '<span>Dijeda</span>';
        }
      } else if (badge) {
        badge.remove();
      }
      const fab = card.querySelector('.bento-media-play-fab');
      if (fab) {
        const nextFabState = (matches && isPlaying) ? 'pause' : 'play';
        if (fab.dataset.playState !== nextFabState) {
          fab.dataset.playState = nextFabState;
          fab.innerHTML = nextFabState === 'pause' ? HERO_PAUSE_SVG : ICONS.play;
        }
      }
    });
  }
  window.syncCollectionPlaybackUI = syncCollectionPlaybackUI;

  function syncTransportModeButtons() {
    if (window.state) {
      bentoState.isShuffle = Boolean(window.state.isShuffle);
      const stRep = window.state.repeatMode || (window.state.isRepeat ? 'one' : 'off');
      bentoState.repeatMode = (stRep === 'one' || stRep === 'all') ? stRep : 'off';
    }
    const rep = bentoState.repeatMode || 'off';
    const repTitle = rep === 'one' ? 'Ulangi 1 lagu (aktif)' : (rep === 'all' ? 'Ulangi semua antrean (aktif)' : 'Ulangi mati');
    const shufOn = Boolean(bentoState.isShuffle);
    const shufTitle = shufOn ? 'Mode Acak aktif (klik untuk Urut)' : 'Mode Urut (klik untuk Acak)';
    [
      dom['hero-btn-shuffle'],
      dom['bottom-btn-shuffle'],
      dom['di-btn-shuffle'],
      document.getElementById('btn-shuffle-album'),
      document.getElementById('btn-play-playlist-shuffle'),
      document.getElementById('btn-shuffle-favorites')
    ].forEach((btn) => {
      if (btn) {
        btn.classList.toggle('is-active', shufOn);
        btn.classList.toggle('active', shufOn);
        btn.title = shufTitle;
        btn.setAttribute('aria-pressed', String(shufOn));
      }
    });
    [dom['hero-btn-repeat'], dom['bottom-btn-repeat'], dom['di-btn-repeat']].forEach((btn) => {
      if (btn) {
        btn.classList.toggle('is-active', rep !== 'off');
        btn.dataset.repeatMode = rep;
        btn.title = repTitle;
        btn.setAttribute('aria-pressed', String(rep !== 'off'));
      }
    });
    syncCollectionPlaybackUI();
    pushOsIslandState(true);
  }
  window.syncNessTransportModes = syncTransportModeButtons;

  function toggleShuffle() {
    const nextShuffle = !bentoState.isShuffle;
    bentoState.isShuffle = nextShuffle;
    if (typeof window.setQueueShuffleMode === 'function') {
      window.setQueueShuffleMode(nextShuffle);
    } else if (window.state) {
      window.state.isShuffle = nextShuffle;
    }
    syncTransportModeButtons();
    if (bentoState.view === 'queue') renderQueueView();
  }

  function cycleRepeat() {
    const order = ['off', 'all', 'one'];
    const next = order[(order.indexOf(bentoState.repeatMode) + 1) % order.length];
    bentoState.repeatMode = next;
    if (typeof window.setQueueRepeatMode === 'function') {
      window.setQueueRepeatMode(next);
    } else {
      if (window.state) {
        window.state.repeatMode = next;
        window.state.isRepeat = next === 'one';
      }
      const audio = getAudioEl();
      if (audio) audio.loop = next === 'one';
    }
    syncTransportModeButtons();
    if (bentoState.view === 'queue') renderQueueView();
  }

  function toggleLikeActiveTrack() {
    const track = bentoState.activeTrack || (window.state && window.state.currentTrack);
    if (!track) return;
    bentoState.activeTrack = track;
    const key = trackKey(track);
    const currentlyLiked = isTrackLiked(track);
    if (currentlyLiked) {
      bentoState.likedIds.delete(key);
      bentoState.likedTracks = bentoState.likedTracks.filter((t) => trackKey(t) !== key);
      if (window.state && Array.isArray(window.state.favorites)) {
        window.state.favorites = window.state.favorites.filter((f) => trackKey(f) !== key && (!track.id || !f || f.id !== track.id));
        try { localStorage.setItem('devsize_favorites', JSON.stringify(window.state.favorites)); } catch (_) {}
      }
      recordTasteSignal('unlike', track);
    } else {
      bentoState.likedIds.add(key);
      bentoState.likedTracks = [track, ...bentoState.likedTracks.filter((t) => trackKey(t) !== key)];
      if (window.state && Array.isArray(window.state.favorites)) {
        if (!window.state.favorites.some((f) => trackKey(f) === key || (track.id && f && f.id === track.id))) {
          window.state.favorites.unshift(track);
          try { localStorage.setItem('devsize_favorites', JSON.stringify(window.state.favorites)); } catch (_) {}
        }
      }
      bentoState.sessionHasInteracted = true;
      recordTasteSignal('like', track);
    }
    saveLiked();
    updateLikeButtons();
    if (bentoState.view === 'library') renderLikedView();
    scheduleAdaptiveWallRefresh(false);
  }

  function updateLikeButtons() {
    const track = bentoState.activeTrack || (window.state && window.state.currentTrack);
    const liked = isTrackLiked(track);
    const stateTag = liked ? 'liked' : 'unliked';
    const svg = liked ? ICONS.heartFilled : ICONS.heart;
    [dom['bottom-btn-like']].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle('is-liked', liked);
      if (btn.dataset.iconState !== stateTag) {
        btn.dataset.iconState = stateTag;
        btn.innerHTML = svg;
      }
    });
    pushOsIslandState(true);
  }

  function showBentoToast(message) {
    if (!message) return;
    let el = document.getElementById('ness-inline-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ness-inline-toast';
      el.className = 'ness-inline-toast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.remove('is-visible'), 3600);
  }

  function setIslandPassthrough(enabled, syncMain = true, announce = false) {
    const next = Boolean(enabled);
    const changed = next !== Boolean(bentoState.islandPassthrough);
    bentoState.islandPassthrough = next;
    if (dom['dynamic-island']) {
      dom['dynamic-island'].classList.toggle('is-passthrough', next);
      if (next) {
        dom['dynamic-island'].classList.remove('is-expanded');
        dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.20');
      } else {
        dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.30');
      }
    }
    if (dom['di-btn-passthrough']) {
      dom['di-btn-passthrough'].classList.toggle('is-active', next);
      dom['di-btn-passthrough'].setAttribute('aria-pressed', String(next));
    }
    if (dom['ness-island-restore-chip']) {
      dom['ness-island-restore-chip'].classList.toggle('is-visible', next);
    }
    if (syncMain && window.electronAPI && typeof window.electronAPI.islandSetPassthrough === 'function') {
      window.electronAPI.islandSetPassthrough(next).catch(() => {});
    }
    pushOsIslandState(true);
    if (announce && changed) {
      showBentoToast(
        next
          ? 'Island Mode Tembus Klik aktif · Klik "Pulihkan Island" atau tekan Alt+Shift+I'
          : 'Dynamic Island kembali interaktif (hover aktif)'
      );
    }
  }

  function refreshDevicesPopoverList() {
    if (window.NessDevices && typeof window.NessDevices.refreshLocalOutputs === 'function') {
      return window.NessDevices.refreshLocalOutputs();
    }
    return Promise.resolve();
  }

  function setDevicesPopoverOpen(open) {
    const next = Boolean(open);
    bentoState.devicesPopoverOpen = next;
    if (window.NessDevices && typeof window.NessDevices.setOpen === 'function') {
      window.NessDevices.setOpen(next);
    }
  }

  function updateHeroStreamSourceBadge(track) {
    const targets = [dom['hero-stream-source'], dom['bottom-stream-source']].filter(Boolean);
    if (targets.length === 0) return;
    if (!track) {
      targets.forEach((el) => { el.style.display = 'none'; });
      return;
    }
    const streamPlat = String(
      (track._manualSource && track._manualSource.userSelected && track._manualSource.platform) ||
      (track._sourceMeta && track._sourceMeta.platform) ||
      ''
    ).toLowerCase();
    const isPinned = Boolean((track._manualSource && track._manualSource.userSelected) || (track._sourceMeta && track._sourceMeta.userSelected));
    if (streamPlat === 'itunes-preview') {
      targets.forEach((el) => {
        el.innerHTML = `${SOURCE_BADGE_META.itunes.svg}<span>Preview 30d</span>`;
        el.classList.remove('is-pinned');
        el.style.display = 'inline-flex';
      });
      return;
    }
    const meta = streamPlat && SOURCE_BADGE_META[streamPlat]
      ? SOURCE_BADGE_META[streamPlat]
      : resolveTrackSourceBadge(track);
    const html = `${meta.svg}<span>${escapeHtml(meta.label)}</span>${isPinned ? '<span class="ness-pin-dot" title="Sumber dipilih manual">• Pin</span>' : ''}`;
    const tip = `Sumber audio: ${meta.label}${isPinned ? ' (Dipilih manual)' : ''} · Klik untuk ganti versi/sumber lagu`;
    targets.forEach((el) => {
      el.innerHTML = html;
      el.title = tip;
      el.classList.toggle('is-pinned', isPinned);
      el.style.display = 'inline-flex';
    });
  }

  // ==========================================================================
  // Sync Visuals Across Hero Player, Bottom Bar, Dynamic Island, Artist Canvas
  // ==========================================================================
  function syncTrackVisuals(track, animateSwap = false) {
    if (!track) return;
    const art = getTrackArt(track);
    const heroThumb = getTrackThumb(track, 360);
    const smallThumb = getTrackThumb(track, 128);
    const title = track.title || 'Tanpa Judul';
    const artist = track.artist || 'Artis Tidak Diketahui';
    const dur = track.duration || 0;

    if (animateSwap && dom['hero-art']) {
      dom['hero-art'].classList.add('is-swapping');
      setTimeout(() => {
        if (dom['hero-art']) {
          dom['hero-art'].dataset.origSrc = art;
          dom['hero-art'].src = heroThumb;
          dom['hero-art'].classList.remove('is-swapping');
        }
      }, 140);
    } else if (dom['hero-art']) {
      dom['hero-art'].dataset.origSrc = art;
      dom['hero-art'].src = heroThumb;
    }

    if (dom['hero-title']) dom['hero-title'].textContent = title;
    if (dom['hero-artist']) dom['hero-artist'].textContent = artist;
    updateHeroStreamSourceBadge(track);
    if (window.NessSingMode && typeof window.NessSingMode.syncTrack === 'function') {
      const qualText = dom['hero-stream-source'] ? dom['hero-stream-source'].textContent.trim() : '';
      window.NessSingMode.syncTrack({ title, artist, art, duration: dur, qualityLabel: qualText });
    }
    if (dom['hero-time-dur'] && dur > 0) dom['hero-time-dur'].textContent = Logic.formatDuration(dur);
    if (dom['bottom-time-dur'] && dur > 0) dom['bottom-time-dur'].textContent = Logic.formatDuration(dur);

    if (dom['bottom-thumb']) { dom['bottom-thumb'].dataset.origSrc = art; dom['bottom-thumb'].src = smallThumb; }
    if (dom['bottom-title']) dom['bottom-title'].textContent = title;
    if (dom['bottom-artist']) dom['bottom-artist'].textContent = artist;
    if (dom['bottom-btn-download']) {
      const canDownload = isDownloadableTrack(track);
      dom['bottom-btn-download'].disabled = !canDownload;
      dom['bottom-btn-download'].style.opacity = canDownload ? '' : '0.35';
    }

    // Dynamic Island visuals (compact 128px thumb for 28px/46px icons)
    if (dom['di-compact-art']) { dom['di-compact-art'].dataset.origSrc = art; dom['di-compact-art'].src = smallThumb; }
    if (dom['di-exp-art']) { dom['di-exp-art'].dataset.origSrc = art; dom['di-exp-art'].src = smallThumb; }
    if (dom['di-exp-title']) dom['di-exp-title'].textContent = title;
    if (dom['di-exp-artist']) dom['di-exp-artist'].textContent = artist;
    if (dom['di-exp-sub']) {
      const srcLabel = track.platform === 'soundcloud' ? 'SoundCloud' : (track.platform === 'local' ? 'Audio Lokal' : 'YouTube Music');
      dom['di-exp-sub'].textContent = `${srcLabel} · Lirik Live`;
    }
    if (dom['di-time-dur'] && dur > 0) dom['di-time-dur'].textContent = Logic.formatDuration(dur);

    // Highlight active tile in marquee
    const activeKey = trackKey(track);
    document.querySelectorAll('.bento-album-tile').forEach((tile) => {
      tile.classList.toggle('is-playing', tile.dataset.trackKey === activeKey);
    });

    updateLikeButtons();
    loadArtistCanvas(artist, art);
    loadLiveLyrics(track);

    if (animateSwap && bentoState.adaptiveCoverBg) {
      adaptMeshFromCover(art, track);
    } else if (animateSwap) {
      reapplyActiveTheme();
    }
    updateIslandDynamicWidth((dom['di-compact-lyric'] && dom['di-compact-lyric'].textContent) || `${title} · ${artist}`);
    updateDynamicIslandVisibility();
    syncPiPContent();
    pushOsIslandState(true);
  }

  function updatePlayingStateUI(isPlaying) {
    const active = Boolean(isPlaying);
    if (active) setBufferingUI(false);
    document.body.classList.toggle('ness-playing', active);
    if (!active) {
      const homeEl = dom['view-home'];
      if (homeEl) homeEl.style.setProperty('--ness-beat', '0');
    }
    const icon = active ? ICONS.pause : ICONS.play;
    const playStateTag = active ? 'pause' : 'play';
    [dom['hero-btn-play'], dom['bottom-btn-play'], dom['di-btn-play']].forEach((btn) => {
      if (!btn) return;
      if (btn.dataset.iconState !== playStateTag) {
        btn.dataset.iconState = playStateTag;
        btn.innerHTML = icon;
      }
    });
    if (dom['dynamic-island']) {
      dom['dynamic-island'].classList.toggle('is-playing', active);
    }
    updateDynamicIslandVisibility();
    syncCollectionPlaybackUI();
    syncPiPContent();
    pushOsIslandState(true, active);
  }

  function isIslandSessionActive() {
    const audio = getAudioEl();
    if (audio && !audio.paused && !audio.ended) return true;
    if (bentoState.isBuffering) return true;
    if (Date.now() < (bentoState.islandTransitionUntil || 0)) return true;
    if (window.state && (window.state.isLoadingTrack || Date.now() < (window.state.trackSwitchUntil || 0))) return true;
    const di = dom['dynamic-island'];
    if (bentoState.activeTrack && di && (di.classList.contains('is-expanded') || di.matches(':hover'))) return true;
    return false;
  }

  function updateDynamicIslandVisibility() {
    if (!dom['dynamic-island']) return;
    // Automatically hide in-app island whenever the OS-level Always-On-Top island is visible or user detached it,
    // while keeping it rock-steady during track transitions (Next/Prev clicks) and buffering!
    const shouldShow = !bentoState.osIslandVisible && !bentoState.islandDismissed && (bentoState.islandAlwaysVisible || isIslandSessionActive());
    dom['dynamic-island'].classList.toggle('is-hidden', !shouldShow);
  }

  function updateProgressUI(currentTime, duration) {
    const dur = Number.isFinite(duration) && duration > 0
      ? duration
      : (bentoState.activeTrack && bentoState.activeTrack.duration ? bentoState.activeTrack.duration : 0);
    const ratio = dur > 0 ? Math.max(0, Math.min(1, currentTime / dur)) : 0;
    const pct = ratio * 100;

    if (!bentoState.isDraggingProgress) {
      if (dom['hero-progress-fill']) dom['hero-progress-fill'].style.transform = `scaleX(${ratio})`;
      if (dom['hero-progress-thumb']) dom['hero-progress-thumb'].style.left = `${pct}%`;
    }
    if (dom['bottom-progress-fill']) dom['bottom-progress-fill'].style.transform = `scaleX(${ratio})`;
    if (dom['bottom-progress-thumb']) dom['bottom-progress-thumb'].style.left = `${pct}%`;
    if (dom['di-scrubber-fill']) dom['di-scrubber-fill'].style.width = `${pct}%`;

    const currStr = Logic.formatDuration(currentTime);
    const durStr = Logic.formatDuration(dur);
    if (currStr !== bentoState.lastCurrTimeStr) {
      bentoState.lastCurrTimeStr = currStr;
      if (dom['hero-time-curr']) dom['hero-time-curr'].textContent = currStr;
      if (dom['bottom-time-curr']) dom['bottom-time-curr'].textContent = currStr;
      if (dom['di-time-curr']) dom['di-time-curr'].textContent = currStr;
    }
    if (dur > 0 && durStr !== bentoState.lastDurTimeStr) {
      bentoState.lastDurTimeStr = durStr;
      if (dom['hero-time-dur']) dom['hero-time-dur'].textContent = durStr;
      if (dom['bottom-time-dur']) dom['bottom-time-dur'].textContent = durStr;
      if (dom['di-time-dur']) dom['di-time-dur'].textContent = durStr;
    }

    syncActiveLyricLine(currentTime);
    pushOsIslandState(false);
  }

  // ==========================================================================
  // Live Lyrics Engine (60fps rAF Sync + Tempo Scaling + Spring Scroll)
  // ==========================================================================
  const reducedMotionMedia = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  function animateLyricSwap(el, nextText, slidePx = 5) {
    if (!el) return;
    const safeNext = nextText || '';
    const changed = el.textContent !== safeNext;
    el.textContent = safeNext;
    if (!changed || !safeNext.trim() || (reducedMotionMedia && reducedMotionMedia.matches) || document.hidden) return;
    if (typeof el.animate === 'function') {
      try {
        el.getAnimations().forEach((a) => a.cancel());
        el.animate(
          [
            { opacity: 0.18, transform: `translate3d(0, ${slidePx}px, 0)` },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' }
          ],
          { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      } catch (_) {}
    }
  }

  function recomputeLyricsTimeScale(track) {
    const t = track || bentoState.activeTrack;
    if (!t || typeof Logic.computeLyricsTimeScale !== 'function') {
      bentoState.lyricsTimeScale = 1;
      return 1;
    }
    const audio = getAudioEl();
    const key = trackKey(t);
    const realAudioDur = (bentoState.audioMetaTrackKey === key && audio && Number.isFinite(audio.duration) && audio.duration > 20)
      ? audio.duration
      : (Number(t.duration) || 0);
    const lines = bentoState.lyricsLines || [];
    const lastTs = lines.length > 0 ? (Number(lines[lines.length - 1].time) || 0) : 0;
    const scale = Logic.computeLyricsTimeScale({
      title: t.title || '',
      streamTitle: (t._sourceMeta && t._sourceMeta.title) || '',
      lyricsDuration: bentoState.lyricsServerDuration || 0,
      audioDuration: realAudioDur,
      isVariantFallback: bentoState.lyricsIsVariantFallback,
      lastLyricTimestamp: lastTs
    });
    bentoState.lyricsTimeScale = scale;
    return scale;
  }

  function startLyricSyncLoop() {
    if (bentoState.lyricsRaf || document.hidden) return;
    bentoState.lyricsLastFrameTs = 0;
    const step = (now) => {
      bentoState.lyricsRaf = 0;
      if (document.hidden) return;
      const dt = bentoState.lyricsLastFrameTs > 0
        ? Math.min(0.05, Math.max(0.001, (now - bentoState.lyricsLastFrameTs) / 1000))
        : (1 / 60);
      bentoState.lyricsLastFrameTs = now;

      const audio = getAudioEl();
      const isPlaying = Boolean(audio && !audio.paused && !audio.ended && bentoState.lyricsLines.length > 0);
      if (isPlaying) {
        syncActiveLyricLine(audio.currentTime || 0, false);
      }

      const container = dom['bento-lyrics-scroll'];
      let scrollingSpring = false;
      if (container && bentoState.lyricsTargetScrollTop !== null) {
        if (now < bentoState.lyricsUserScrollUntil) {
          bentoState.lyricsTargetScrollTop = null;
        } else {
          const diff = bentoState.lyricsTargetScrollTop - bentoState.lyricsCurrentScrollTop;
          if (Math.abs(diff) <= 0.45) {
            container.scrollTop = bentoState.lyricsTargetScrollTop;
            bentoState.lyricsCurrentScrollTop = bentoState.lyricsTargetScrollTop;
            bentoState.lyricsTargetScrollTop = null;
          } else {
            const speedSetting = Math.max(0.5, Math.min(2.5, parseFloat(localStorage.getItem('riff_lyrics_speed') || '1') || 1));
            const alpha = (reducedMotionMedia && reducedMotionMedia.matches)
              ? 1
              : (1 - Math.exp(-10.5 * speedSetting * dt));
            bentoState.lyricsCurrentScrollTop += diff * alpha;
            container.scrollTop = bentoState.lyricsCurrentScrollTop;
            scrollingSpring = true;
          }
        }
      }

      if (isPlaying || scrollingSpring) {
        bentoState.lyricsRaf = requestAnimationFrame(step);
      }
    };
    bentoState.lyricsRaf = requestAnimationFrame(step);
  }

  function stopLyricSyncLoop() {
    if (bentoState.lyricsRaf) {
      cancelAnimationFrame(bentoState.lyricsRaf);
      bentoState.lyricsRaf = 0;
    }
    bentoState.lyricsLastFrameTs = 0;
  }

  function waitForAudioMetadataForKey(key, timeoutMs = 4000) {
    if (!key) return Promise.resolve(false);
    if (bentoState.audioMetaTrackKey === key) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        bentoState.audioMetaWaiters = bentoState.audioMetaWaiters.filter((w) => w !== waiter);
        resolve(bentoState.audioMetaTrackKey === key);
      }, timeoutMs);
      const waiter = (readyKey) => {
        if (settled) return;
        if (readyKey !== key && bentoState.lyricsTrackKey === key) return;
        settled = true;
        clearTimeout(timer);
        bentoState.audioMetaWaiters = bentoState.audioMetaWaiters.filter((w) => w !== waiter);
        resolve(readyKey === key);
      };
      bentoState.audioMetaWaiters.push(waiter);
    });
  }

  function extractTrackVideoId(track) {
    if (!track) return '';
    if (track.platform === 'soundcloud' || track.platform === 'local') return '';
    const candidates = [
      track.resolvedYtId,
      track._sourceMeta && track._sourceMeta.platform !== 'soundcloud' ? track._sourceMeta.id : '',
      track.id
    ];
    for (const c of candidates) {
      const s = String(c || '').trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    }
    return '';
  }

  function getAudioPlaybackLatencySec() {
    try {
      if (window.audioEngine && typeof window.audioEngine.getOutputLatencySec === 'function') {
        const lat = Number(window.audioEngine.getOutputLatencySec());
        if (Number.isFinite(lat) && lat > 0) return Math.min(0.6, lat);
      }
    } catch (_) {}
    return 0;
  }

  function formatProviderBadgeLabel(provider, hasSync) {
    const map = {
      ytmusic: 'YTM',
      apple_ttml: 'Apple',
      lrclib: 'LRC',
      kugou: 'Kugou',
      netease: 'NetEase',
      musixmatch: 'MXM',
      genius: 'Genius',
      cache: 'Sync'
    };
    const label = map[String(provider || '').toLowerCase()] || (provider || '');
    if (!hasSync) return 'Teks';
    return label || 'Sync';
  }

  async function requestAcousticLyricsAlignment(track, reqSeq, key, timeline) {
    if (!track || !key || !Array.isArray(timeline) || timeline.length === 0) return;
    if (isDemoMode() || bentoState.lyricsHasSync === false) return;
    if (bentoState.lyricsAutoAlignedKey === key) return;

    const vocalOnly = timeline
      .filter((l) => l && !l.isInstrumental && l.synced && l.text)
      .map((l) => ({ time: l.time, endTime: l.endTime || null, text: l.text }));
    if (vocalOnly.length < 3) return;

    // Wait briefly for native audio src to populate if playback stream is still resolving
    const audio = getAudioEl();
    let srcUrl = (audio && (audio.currentSrc || audio.getAttribute('src') || audio.src)) || '';
    for (let attempt = 0; attempt < 12 && !srcUrl; attempt++) {
      await new Promise((r) => setTimeout(r, 250));
      if (bentoState.lyricsReqSeq !== reqSeq || bentoState.lyricsTrackKey !== key) return;
      srcUrl = (audio && (audio.currentSrc || audio.getAttribute('src') || audio.src)) || '';
    }

    if (bentoState.lyricsReqSeq !== reqSeq || bentoState.lyricsTrackKey !== key) return;
    const resolvedVid = extractTrackVideoId(track);
    const trackId = String(track.id || track._origId || '').trim();
    const localPath = track.platform === 'local' ? String(track.path || '') : '';
    if (!srcUrl && !resolvedVid && !trackId && !localPath) return;

    const variantKind = typeof Logic.extractSpeedVariantKind === 'function'
      ? (Logic.extractSpeedVariantKind(track.title || '') || Logic.extractSpeedVariantKind((track._sourceMeta && track._sourceMeta.title) || ''))
      : '';

    try {
      const tok = (window.electronAPI && window.electronAPI.serverToken) || '';
      const headers = { 'Content-Type': 'application/json' };
      if (tok) headers['x-riff-token'] = tok;

      const res = await fetch(await apiUrl('/api/lyrics-align'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          trackId,
          resolvedId: resolvedVid || (track._cachedId || ''),
          platform: track.platform || '',
          streamUrl: srcUrl,
          localPath,
          title: track.title || '',
          artist: track.artist || '',
          variantKind,
          lyricsSource: bentoState.lyricsSourceProvider || '',
          audioDuration: (audio && Number.isFinite(audio.duration) ? audio.duration : 0),
          lyricsDuration: Number(bentoState.lyricsServerDuration) || 0,
          initialScale: Number(bentoState.lyricsTimeScale) || 1,
          lines: vocalOnly
        })
      });
      if (!res.ok) return;
      const aligned = await res.json();
      if (bentoState.lyricsReqSeq !== reqSeq || bentoState.lyricsTrackKey !== key) return;
      if (!aligned || !aligned.ok) return;

      bentoState.lyricsAutoAlignedKey = key;
      bentoState.lyricsVocalBins = Array.isArray(aligned.vocalBins) ? aligned.vocalBins : null;

      let timingUpdated = false;
      const isFirstPartyYtm = !variantKind && bentoState.lyricsSourceProvider === 'ytmusic';
      if (aligned.autoApplied && !isFirstPartyYtm) {
        if (!hasManualLyricsOffset(key) && Number.isFinite(Number(aligned.autoOffsetSec))) {
          bentoState.lyricsAutoOffsetSec = Number(aligned.autoOffsetSec);
          timingUpdated = true;
        }
        if (variantKind && Number.isFinite(Number(aligned.autoScale)) && Math.abs(Number(aligned.autoScale) - 1) >= 0.02) {
          bentoState.lyricsAutoScale = Number(aligned.autoScale);
          timingUpdated = true;
        }
      }

      if (timingUpdated) {
        syncSharedLyricsTimingGlobals();
        updateLyricsOffsetUI();
      }

      // Refine non-explicit instrumental breaks using the real acoustic 2Hz vocal energy curve!
      if (bentoState.lyricsVocalBins && typeof Logic.refineTimelineWithVocalBins === 'function') {
        const realDur = (audio && Number.isFinite(audio.duration) && audio.duration > 20)
          ? audio.duration
          : (Number(bentoState.lyricsFetchedDuration || track.duration) || 0);
        const refined = Logic.refineTimelineWithVocalBins(bentoState.lyricsLines, bentoState.lyricsVocalBins, {
          scale: getEffectiveLyricsTimeScale(),
          offsetSec: getEffectiveLyricsOffsetSec(),
          trackDuration: realDur
        });
        if (refined && refined !== bentoState.lyricsLines && refined.length !== bentoState.lyricsLines.length) {
          bentoState.lyricsLines = refined;
          renderLyricsPanel(refined);
          timingUpdated = true;
        }
      }

      if (timingUpdated) {
        bentoState.activeLyricIdx = -1;
        syncActiveLyricLine(audio ? audio.currentTime : 0, true);
      }
    } catch (_) {}
  }

  async function loadLiveLyrics(track, overrideDuration = 0, forceRefetch = false) {
    if (!track || !track.title) return;
    const key = trackKey(track);
    const audio = getAudioEl();
    const rawCatalogDur = Number(track._catalogDuration || track.duration) || 0;
    const isDummyCatalogDur = Math.round(rawCatalogDur) === 189 || Math.round(rawCatalogDur) === 228;
    const fallbackTrackDur = (rawCatalogDur > 20 && !isDummyCatalogDur)
      ? Math.round(rawCatalogDur)
      : (rawCatalogDur > 20 && !isDummyCatalogDur && /slowed|reverb|sped|nightcore/i.test(track.title || '') ? Math.round(rawCatalogDur) : 0);
    const readyDurNow = (bentoState.audioMetaTrackKey === key && audio && Number.isFinite(audio.duration) && audio.duration > 20)
      ? Math.round(audio.duration)
      : 0;
    const initialDur = Math.round(overrideDuration || readyDurNow || fallbackTrackDur || 0);

    if (!forceRefetch && bentoState.lyricsTrackKey === key && bentoState.lyricsLines.length > 0) {
      if (!(initialDur > 20 && bentoState.lyricsFetchedDuration > 20 && Math.abs(initialDur - bentoState.lyricsFetchedDuration) >= 3)) {
        recomputeLyricsTimeScale(track);
        startLyricSyncLoop();
        return;
      }
    }

    const reqSeq = ++bentoState.lyricsReqSeq;
    bentoState.lyricsTrackKey = key;
    if (!forceRefetch) {
      bentoState.lyricsResyncedKey = '';
      bentoState.lyricsAutoOffsetSec = 0;
      bentoState.lyricsAutoScale = 1;
      bentoState.lyricsAutoAlignedKey = '';
      bentoState.lyricsVocalBins = null;
      bentoState.lyricsOffsetSec = Number(bentoState.lyricsOffsets[key]) || 0;
      syncSharedLyricsTimingGlobals();
      updateLyricsOffsetUI();
    } else {
      bentoState.lyricsAutoOffsetSec = 0;
      bentoState.lyricsAutoScale = 1;
      bentoState.lyricsAutoAlignedKey = '';
      bentoState.lyricsVocalBins = null;
      syncSharedLyricsTimingGlobals();
      updateLyricsOffsetUI();
    }
    bentoState.lyricsLines = [];
    bentoState.lyricsServerDuration = 0;
    bentoState.lyricsIsVariantFallback = false;
    bentoState.lyricsSourceProvider = '';
    bentoState.lyricsHasWordSync = false;
    bentoState.lyricsTimeScale = 1;
    bentoState.lyricsTargetScrollTop = null;
    bentoState.activeLyricIdx = -1;

    if (dom['bento-lyrics-status']) dom['bento-lyrics-status'].textContent = 'Memuat...';
    if (dom['bento-lyrics-scroll']) {
      dom['bento-lyrics-scroll'].innerHTML = '<div class="bento-lyrics-empty">Mencari lirik sinkron...</div>';
    }
    if (window.NessSingMode && typeof window.NessSingMode.syncLyrics === 'function') {
      window.NessSingMode.syncLyrics([], false, 'Mencari lirik sinkron...');
    }
    if (dom['di-compact-lyric']) {
      const initialTxt = `${track.title} · ${track.artist || ''}`;
      dom['di-compact-lyric'].textContent = initialTxt;
      updateIslandDynamicWidth(initialTxt);
      pushOsIslandState(true);
    }

    if (isDemoMode()) return;

    if (!overrideDuration && bentoState.audioMetaTrackKey !== key) {
      await waitForAudioMetadataForKey(key, 6500);
      if (bentoState.lyricsReqSeq !== reqSeq || bentoState.lyricsTrackKey !== key) return;
    }

    const latestAudioDur = (bentoState.audioMetaTrackKey === key && audio && Number.isFinite(audio.duration) && audio.duration > 20)
      ? Math.round(audio.duration)
      : 0;
    const targetDur = Math.round(overrideDuration || latestAudioDur || fallbackTrackDur || 0);
    bentoState.lyricsFetchedDuration = targetDur;

    let isConfirmedInstrumental = false;
    try {
      const onlineAllowed = localStorage.getItem('riff_adv_online_lyrics') !== 'false';
      const lyricsSource = localStorage.getItem('riff_lyrics_source') || 'auto';
      const fbArtist = (track._sourceMeta && track._sourceMeta.artist) || '';
      const videoId = extractTrackVideoId(track);
      const q = new URLSearchParams({
        title: track.title || '',
        artist: track.artist || '',
        fallbackArtist: fbArtist,
        videoId,
        online: onlineAllowed ? '1' : '0',
        source: lyricsSource,
        duration: String(targetDur || 0)
      });
      const res = await fetch(await apiUrl(`/api/lyrics?${q.toString()}`));
      const data = await res.json();
      if (bentoState.lyricsReqSeq !== reqSeq || bentoState.lyricsTrackKey !== key) return;
      isConfirmedInstrumental = Boolean(data && data.instrumental);

      if (data && data.success && (data.lyrics || (Array.isArray(data.lines) && data.lines.length > 0))) {
        const timelineInput = (Array.isArray(data.lines) && data.lines.length > 0) ? data.lines : data.lyrics;
        const timeline = typeof Logic.buildLyricsTimeline === 'function'
          ? Logic.buildLyricsTimeline(timelineInput, { trackDuration: targetDur || track.duration || 0 })
          : Logic.parseLrcLyrics(data.lyrics || '', targetDur || track.duration || 210);
        const hasRealSync = timeline.some((l) => l.synced);
        bentoState.lyricsLines = timeline;
        bentoState.lyricsHasSync = hasRealSync;
        bentoState.lyricsServerDuration = Number(data.lyricsDuration) || 0;
        bentoState.lyricsIsVariantFallback = Boolean(data.isVariantFallback);
        bentoState.lyricsSourceProvider = data.pickedFrom || data.source || '';
        bentoState.lyricsHasWordSync = Boolean(data.hasWordSync);
        recomputeLyricsTimeScale(track);
        syncSharedLyricsTimingGlobals();
        renderLyricsPanel(timeline);
        if (dom['bento-lyrics-status']) {
          const prov = data.pickedFrom || data.source || '';
          dom['bento-lyrics-status'].textContent = formatProviderBadgeLabel(prov, hasRealSync);
          dom['bento-lyrics-status'].title = hasRealSync
            ? `Lirik tersinkron (${prov || 'otomatis'}${data.hasWordSync ? ' · word-level' : ''})`
            : `Lirik teks (tanpa stempel waktu)`;
        }
        const curAudio = getAudioEl();
        if (hasRealSync) {
          syncActiveLyricLine(curAudio ? curAudio.currentTime : 0, true);
          startLyricSyncLoop();
          // Run non-blocking acoustic DSP alignment + vocal-gap refinement in background (~250-550ms)
          requestAcousticLyricsAlignment(track, reqSeq, key, timeline);
        } else {
          // Plain unsynced text (e.g. Genius): show cleanly readable without bogus drifting fake-sync!
          const container = dom['bento-lyrics-scroll'];
          if (container) {
            container.querySelectorAll('.bento-lyric-line').forEach((node) => {
              node.classList.remove('is-active', 'is-past', 'is-near', 'is-mid', 'is-far');
              node.classList.add('is-plain');
            });
          }
          if (dom['di-compact-lyric']) {
            const plainTxt = `${track.title} · ${track.artist || ''}`;
            dom['di-compact-lyric'].textContent = plainTxt;
            updateIslandDynamicWidth(plainTxt);
            pushOsIslandState(true);
          }
        }
        return;
      }
    } catch (_) {}

    if (bentoState.lyricsTrackKey !== key) return;
    if (dom['bento-lyrics-status']) {
      dom['bento-lyrics-status'].textContent = isConfirmedInstrumental ? 'Instrumental' : 'Belum Tersedia';
    }
    if (dom['bento-lyrics-scroll']) {
      dom['bento-lyrics-scroll'].innerHTML = isConfirmedInstrumental
        ? '<div class="bento-lyrics-empty">Lagu instrumental — nikmati alunan musiknya.</div>'
        : '<div class="bento-lyrics-empty">Lirik belum tersedia untuk lagu ini.</div>';
    }
    if (window.NessSingMode && typeof window.NessSingMode.syncLyrics === 'function') {
      window.NessSingMode.syncLyrics(
        [],
        false,
        isConfirmedInstrumental ? 'Lagu instrumental — nikmati alunan musiknya.' : 'Lirik belum tersedia untuk lagu ini.'
      );
    }
    if (dom['di-lyric-prev']) dom['di-lyric-prev'].textContent = track.artist || '';
    if (dom['di-lyric-curr']) dom['di-lyric-curr'].textContent = track.title || '';
    if (dom['di-lyric-next']) {
      dom['di-lyric-next'].textContent = isConfirmedInstrumental ? '♪ Instrumental' : 'Lirik belum tersedia';
    }
  }

  function interludeKindLabel(kind) {
    if (kind === 'intro') return 'Intro · Instrumental';
    if (kind === 'outro') return 'Outro · Instrumental';
    return 'Instrumental';
  }

  function renderLyricsPanel(lines) {
    const container = dom['bento-lyrics-scroll'];
    if (!container) return;
    if (!container.__nessScrollBound) {
      container.__nessScrollBound = true;
      const pauseAutoScroll = () => {
        bentoState.lyricsUserScrollUntil = performance.now() + 2800;
        bentoState.lyricsTargetScrollTop = null;
      };
      container.addEventListener('wheel', pauseAutoScroll, { passive: true });
      container.addEventListener('pointerdown', pauseAutoScroll, { passive: true });
      container.addEventListener('touchstart', pauseAutoScroll, { passive: true });
    }
    if (!lines || lines.length === 0) {
      container.innerHTML = '<div class="bento-lyrics-empty">Lirik belum tersedia untuk lagu ini.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    lines.forEach((line, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.idx = String(idx);
      if (line.isInstrumental) {
        btn.className = 'bento-lyric-line bento-lyric-interlude';
        btn.dataset.kind = line.kind || 'interlude';
        const durSec = Math.max(0, Math.round((Number(line.endTime) || 0) - (Number(line.time) || 0)));
        const baseLabel = interludeKindLabel(line.kind);
        btn.innerHTML = `
          <span class="bento-interlude-row">
            <span class="bento-interlude-dots" aria-hidden="true"><i></i><i></i><i></i></span>
            <span class="bento-interlude-label">${baseLabel}</span>
            ${durSec >= 3 ? `<span class="bento-interlude-time">${Logic.formatDuration(durSec)}</span>` : ''}
          </span>
          <span class="bento-interlude-bar" aria-hidden="true"><span class="bento-interlude-fill"></span></span>
        `;
        btn.title = line.kind === 'outro' ? 'Bagian instrumental penutup' : 'Klik untuk lompat ke vokal berikutnya';
        btn.addEventListener('click', () => {
          const audio = getAudioEl();
          if (!audio) return;
          // Seek to the next vocal line (or start of outro if outro)
          let targetLine = line;
          for (let j = idx + 1; j < lines.length; j++) {
            if (lines[j] && !lines[j].isInstrumental) { targetLine = lines[j]; break; }
          }
          bentoState.lyricsUserScrollUntil = 0;
          const scale = getEffectiveLyricsTimeScale();
          const offset = getEffectiveLyricsOffsetSec();
          const seekTarget = Math.max(0, (targetLine.time - offset) / scale);
          audio.currentTime = seekTarget;
          if (audio.paused) handleTogglePlay();
          syncActiveLyricLine(seekTarget, true);
        });
      } else {
        btn.className = 'bento-lyric-line';
        btn.textContent = line.text;
        btn.addEventListener('click', () => {
          const audio = getAudioEl();
          if (audio) {
            bentoState.lyricsUserScrollUntil = 0;
            const scale = getEffectiveLyricsTimeScale();
            const offset = getEffectiveLyricsOffsetSec();
            const seekTarget = Math.max(0, (line.time - offset) / scale);
            audio.currentTime = seekTarget;
            if (audio.paused) handleTogglePlay();
            syncActiveLyricLine(seekTarget, true);
          }
        });
      }
      frag.appendChild(btn);
    });
    container.innerHTML = '';
    container.appendChild(frag);
    container.scrollTop = 0;
    bentoState.lyricsCurrentScrollTop = 0;
    bentoState.lyricsTargetScrollTop = null;
    if (window.NessSingMode && typeof window.NessSingMode.syncLyrics === 'function') {
      window.NessSingMode.syncLyrics(lines, bentoState.lyricsHasSync !== false);
    }
  }

  function updateActiveInterludeVisual(container, idx, line, effectiveTime, heardAudioTime = 0, scale = 1, offset = 0) {
    if (!container || !line || !line.isInstrumental) return;
    const node = container.children[idx];
    if (!node || !node.classList.contains('bento-lyric-interlude')) return;
    let span;
    let elapsed;
    if (line.kind === 'intro' && offset < 0) {
      // Account for extended Music Video / fan-video intro before lyric t=0 so countdown & progress bar stay smooth from 0:00!
      const totalIntroAudioSec = Math.max(0.5, ((Number(line.endTime) || 4) - offset) / (scale || 1));
      span = totalIntroAudioSec;
      elapsed = Math.max(0, Math.min(span, heardAudioTime));
    } else {
      span = Math.max(0.5, (Number(line.endTime) || (line.time + 4)) - line.time);
      elapsed = Math.max(0, Math.min(span, effectiveTime - line.time));
    }
    const progress = Math.max(0, Math.min(1, elapsed / span));
    const fill = node.querySelector('.bento-interlude-fill');
    if (fill) fill.style.transform = `scaleX(${progress.toFixed(4)})`;
    const remSec = Math.max(0, Math.ceil(span - elapsed));
    const timeEl = node.querySelector('.bento-interlude-time');
    if (timeEl && timeEl.dataset.lastRem !== String(remSec)) {
      timeEl.dataset.lastRem = String(remSec);
      timeEl.textContent = remSec > 0 ? Logic.formatDuration(remSec) : '';
    }
  }

  function findNeighborVocalText(lines, fromIdx, step) {
    for (let j = fromIdx + step; j >= 0 && j < lines.length; j += step) {
      if (lines[j] && !lines[j].isInstrumental && lines[j].text) return lines[j].text;
    }
    return '';
  }

  function syncActiveLyricLine(currentTime, force = false) {
    const lines = bentoState.lyricsLines;
    if (!lines || lines.length === 0 || bentoState.lyricsHasSync === false) return;

    const scale = getEffectiveLyricsTimeScale();
    const offset = getEffectiveLyricsOffsetSec();
    const heardTime = Math.max(0, (Number(currentTime) || 0) - getAudioPlaybackLatencySec());
    const effectiveTime = Math.max(0, heardTime * scale + offset);
    const rawIdx = typeof Logic.findActiveTimelineIndex === 'function'
      ? Logic.findActiveTimelineIndex(lines, effectiveTime)
      : Logic.findActiveLyricIndex(lines, effectiveTime);
    const isSyncedIntro = Boolean(lines[0] && lines[0].synced && !lines[0].isInstrumental && rawIdx < 0);
    const nextIdxState = isSyncedIntro ? -1 : (rawIdx >= 0 ? rawIdx : 0);

    const container = dom['bento-lyrics-scroll'];
    const activeEntry = nextIdxState >= 0 ? lines[nextIdxState] : null;
    if (activeEntry && activeEntry.isInstrumental && container) {
      updateActiveInterludeVisual(container, nextIdxState, activeEntry, effectiveTime, heardTime, scale, offset);
    }

    if (!force && nextIdxState === bentoState.activeLyricIdx) return;
    bentoState.activeLyricIdx = nextIdxState;

    if (container) {
      const nodes = container.children;
      const len = nodes.length;
      for (let idx = 0; idx < len; idx++) {
        const node = nodes[idx];
        if (!node || !node.classList || !node.classList.contains('bento-lyric-line')) continue;
        if (isSyncedIntro) {
          node.classList.remove('is-active', 'is-past');
          node.classList.toggle('is-near', idx === 0);
          node.classList.toggle('is-mid', idx === 1);
          node.classList.toggle('is-far', idx >= 2);
        } else {
          const dist = idx - nextIdxState;
          const absDist = Math.abs(dist);
          node.classList.toggle('is-active', dist === 0);
          node.classList.toggle('is-past', dist < 0);
          node.classList.toggle('is-near', absDist === 1);
          node.classList.toggle('is-mid', absDist === 2);
          node.classList.toggle('is-far', absDist >= 3);
        }
      }
      const autoScroll = localStorage.getItem('riff_adv_lyrics_autoscroll') !== 'false';
      const now = performance.now();
      if (isSyncedIntro && autoScroll && bentoState.view === 'home' && now >= bentoState.lyricsUserScrollUntil) {
        bentoState.lyricsTargetScrollTop = 0;
        startLyricSyncLoop();
      } else {
        const activeNode = nextIdxState >= 0 ? nodes[nextIdxState] : null;
        if (activeNode && autoScroll && bentoState.view === 'home' && now >= bentoState.lyricsUserScrollUntil && container.clientHeight > 0) {
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
          const targetTop = Math.max(0, Math.min(maxScroll, activeNode.offsetTop - container.clientHeight * 0.36));
          if (bentoState.lyricsTargetScrollTop === null) {
            bentoState.lyricsCurrentScrollTop = container.scrollTop;
          }
          if (force && Math.abs(bentoState.lyricsCurrentScrollTop - targetTop) > container.clientHeight * 1.4) {
            const preSnap = targetTop - Math.sign(targetTop - bentoState.lyricsCurrentScrollTop) * 56;
            container.scrollTop = preSnap;
            bentoState.lyricsCurrentScrollTop = preSnap;
          }
          bentoState.lyricsTargetScrollTop = targetTop;
          startLyricSyncLoop();
        }
      }
    }

    let currText = '';
    let prevText = '';
    let nextText = '';
    if (isSyncedIntro) {
      const firstTs = Number(lines[0]?.time) || 0;
      const trackTitle = bentoState.activeTrack?.title || 'Intro';
      currText = firstTs >= 3 ? `♪ Intro · ${trackTitle}` : trackTitle;
      prevText = bentoState.activeTrack?.artist || '';
      nextText = lines[0]?.text || '';
    } else if (activeEntry && activeEntry.isInstrumental) {
      const trackTitle = bentoState.activeTrack?.title || '';
      currText = activeEntry.kind === 'intro'
        ? `♪ Intro · ${trackTitle}`
        : (activeEntry.kind === 'outro' ? `♪ Outro · Instrumental` : '♪ Instrumental');
      prevText = findNeighborVocalText(lines, nextIdxState, -1) || (bentoState.activeTrack?.artist || '');
      nextText = findNeighborVocalText(lines, nextIdxState, 1) || '';
    } else {
      currText = activeEntry?.text || (bentoState.activeTrack?.title || '');
      prevText = findNeighborVocalText(lines, nextIdxState, -1) || (bentoState.activeTrack?.artist || '');
      nextText = findNeighborVocalText(lines, nextIdxState, 1) || '';
    }

    animateLyricSwap(dom['di-compact-lyric'], currText, 5);
    animateLyricSwap(dom['di-lyric-prev'], prevText || '\u00A0', 3);
    animateLyricSwap(dom['di-lyric-curr'], currText, 5);
    animateLyricSwap(dom['di-lyric-next'], nextText || '\u00A0', 3);
    updateIslandDynamicWidth(currText);
    syncPiPContent();
    pushOsIslandState(true);
    if (window.NessSingMode && typeof window.NessSingMode.syncActiveIndex === 'function') {
      window.NessSingMode.syncActiveIndex(nextIdxState);
    }
  }

  // ==========================================================================
  // Artist Canvas Visual (Right 30% Card)
  // ==========================================================================
  function extractRealArtistForTrack(artistName, trackTitle = '') {
    const cleaned = cleanHistoryEntryDisplay({
      title: String(trackTitle || '').normalize('NFKC'),
      artist: String(artistName || '').normalize('NFKC')
    });
    const baseArtist = (cleaned && cleaned.artist) ? cleaned.artist : String(artistName || '').normalize('NFKC');
    return baseArtist.split(/,|&|\bfeat\.?|\bft\.?/i)[0].trim();
  }

  async function loadArtistCanvas(artistName, fallbackArt) {
    const primaryArtist = extractRealArtistForTrack(artistName, bentoState.activeTrack?.title || '');
    if (dom['bento-artist-name']) dom['bento-artist-name'].textContent = primaryArtist || 'NESS';
    if (!primaryArtist) {
      if (dom['bento-artist-img'] && fallbackArt) dom['bento-artist-img'].src = fallbackArt;
      return;
    }

    const key = primaryArtist.toLowerCase();
    bentoState.artistFetchKey = key;

    if (bentoState.artistPhotoCache.has(key)) {
      if (dom['bento-artist-img']) dom['bento-artist-img'].src = bentoState.artistPhotoCache.get(key);
      return;
    }

    if (dom['bento-artist-img'] && fallbackArt) {
      dom['bento-artist-img'].src = fallbackArt;
    }

    if (isDemoMode()) return;

    try {
      const res = await fetch(await apiUrl(`/api/artist?name=${encodeURIComponent(primaryArtist)}`));
      const data = await res.json();
      if (bentoState.artistFetchKey !== key) return;
      const artistImg = data && data.artist && (data.artist.banner || data.artist.avatar || (data.artist.banners && data.artist.banners[0]));
      if (artistImg) {
        bentoState.artistPhotoCache.set(key, artistImg);
        if (dom['bento-artist-img']) dom['bento-artist-img'].src = artistImg;
      }
    } catch (_) {}
  }

  // ==========================================================================
  // T5: Weekly Stats Card, 39-Cover Unique Mosaic & 4 History-Driven Daily Mixes
  // ==========================================================================
  function setRightCardTab(tab, userAction = false) {
    const next = tab === 'lyrics' ? 'lyrics' : 'stats';
    bentoState.rightCardTab = next;
    if (userAction) bentoState.rightCardUserPinned = true;
    if (dom['bento-tab-stats']) {
      dom['bento-tab-stats'].classList.toggle('active', next === 'stats');
      dom['bento-tab-stats'].setAttribute('aria-selected', String(next === 'stats'));
    }
    if (dom['bento-tab-lyrics']) {
      dom['bento-tab-lyrics'].classList.toggle('active', next === 'lyrics');
      dom['bento-tab-lyrics'].setAttribute('aria-selected', String(next === 'lyrics'));
    }
    if (dom['bento-stats-pane']) dom['bento-stats-pane'].classList.toggle('active', next === 'stats');
    if (dom['bento-lyrics-pane']) dom['bento-lyrics-pane'].classList.toggle('active', next === 'lyrics');
    if (dom['bento-lyrics-card']) dom['bento-lyrics-card'].classList.toggle('is-stats-mode', next === 'stats');
    if (dom['bento-lyrics-controls']) dom['bento-lyrics-controls'].style.display = next === 'lyrics' ? 'flex' : 'none';
    if (next === 'lyrics' && bentoState.lyricsLines.length > 0) {
      requestAnimationFrame(() => {
        const audio = getAudioEl();
        bentoState.lyricsUserScrollUntil = 0;
        syncActiveLyricLine(audio ? audio.currentTime : 0, true);
      });
    }
  }

  function cleanHistoryEntryDisplay(item) {
    if (!item || typeof item !== 'object' || !item.title) return null;
    let title = String(item.title || '').trim();
    let artist = String(item.artist || '').replace(/\s*-\s*topic$/i, '').trim();
    // Clean YouTube channel uploads where title embeds "Real Artist - Real Song (Official Music Video)"
    const dashMatch = title.match(/^([^—–\-]{2,42}?)\s*[-–—]\s+(.{2,120})$/);
    if (dashMatch) {
      const candArt = dashMatch[1].trim();
      const candTitle = dashMatch[2]
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|hd|hq|4k)[\)\]]\s*$/gi, '')
        .trim();
      if (candArt && candTitle && (!artist || !artist.toLowerCase().includes(candArt.toLowerCase()) || /world|vevo|official|channel|records|music|tv$/i.test(artist))) {
        artist = candArt;
        title = candTitle;
      }
    }
    title = title.replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|audio)|music\s*video|hd|4k)[\)\]]\s*$/gi, '').trim();
    if (!title) return null;
    if (title === item.title && artist === item.artist) return item;
    return Object.assign({}, item, { title, artist: artist || item.artist || 'Artis' });
  }

  function getMergedPlayHistory() {
    if (isDemoMode()) return bentoState.historyTracks || [];
    const log = Array.isArray(bentoState.playLog) ? bentoState.playLog : [];
    let legacy = [];
    try {
      const parsed = JSON.parse(localStorage.getItem('devsize_history') || '[]');
      if (Array.isArray(parsed)) legacy = parsed;
    } catch (_) {}
    const sessionHist = Array.isArray(bentoState.historyTracks) ? bentoState.historyTracks : [];
    const combined = [...log, ...sessionHist, ...legacy];
    if (combined.length === 0) return [];
    const out = [];
    const seen = new Set();
    for (const raw of combined) {
      const cleaned = cleanHistoryEntryDisplay(raw);
      if (!cleaned) continue;
      const primaryArt = String(cleaned.artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim().toLowerCase();
      const normT = String(cleaned.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const dedupKey = `${primaryArt}|${normT}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push(cleaned);
    }
    return out;
  }

  function renderWeeklyStatsCard() {
    const pane = dom['bento-stats-pane'];
    if (!pane || !window.NessStats) return;

    const rawHistory = getMergedPlayHistory();
    const hasTimed = rawHistory.some((e) => e && Number.isFinite(Number(e.playedAt ?? e.timestamp ?? e.ts)));
    const stats = window.NessStats.weeklyStats(rawHistory, Date.now(), { includeUntimed: !hasTimed });

    if (!stats || stats.trackCount === 0) {
      pane.innerHTML = `
        <div class="bento-stats-kicker">STATISTIK MINGGU INI</div>
        <div class="bento-stats-empty">
          <div class="bento-stats-empty-title">Belum ada pemutaran</div>
          <div class="bento-stats-empty-sub">Putar lagu untuk merekam total waktu dengar, artis teratas, dan lagu favorit minggu ini.</div>
        </div>
        <div class="bento-stats-footer">
          <button type="button" class="bento-stats-link" id="bento-stats-open-search">Mulai Jelajahi</button>
        </div>
      `;
      const searchBtn = pane.querySelector('#bento-stats-open-search');
      if (searchBtn) searchBtn.addEventListener('click', () => switchView('search'));
      return;
    }

    const durLabel = window.NessStats.formatListenDuration(stats.totalListenSec);
    const topArtistName = stats.topArtist ? stats.topArtist.name : 'NESS';
    const topArtistPlays = stats.topArtist ? `${stats.topArtist.plays}× diputar` : '';
    const topTrack = stats.topTrack;

    pane.innerHTML = `
      <div class="bento-stats-kicker">STATISTIK MINGGU INI</div>
      <div class="bento-stats-hero-row">
        <span class="bento-stats-big">${stats.trackCount}</span>
        <span class="bento-stats-unit">putar · ${escapeHtml(durLabel)}</span>
      </div>
      <div class="bento-stats-artist" title="${escapeHtml(topArtistName)}">${escapeHtml(topArtistName)}</div>
      <div class="bento-stats-artist-sub">Artis teratas · ${escapeHtml(topArtistPlays)}</div>
      ${topTrack ? `
        <button type="button" class="bento-stats-top-track" id="bento-stats-play-top" title="Putar ${escapeHtml(topTrack.title)}">
          <img src="${escapeHtml(topTrack.cover || DEFAULT_ART)}" alt="${escapeHtml(topTrack.title)}" referrerpolicy="no-referrer" />
          <div class="bento-stats-top-meta">
            <div class="bento-stats-top-title">${escapeHtml(topTrack.title)}</div>
            <div class="bento-stats-top-sub">${escapeHtml(topTrack.artist)} · ${topTrack.plays}×</div>
          </div>
        </button>
      ` : ''}
      <div class="bento-stats-footer">
        <button type="button" class="bento-stats-link" id="bento-stats-open-history">Lihat Riwayat</button>
      </div>
    `;

    const playTopBtn = pane.querySelector('#bento-stats-play-top');
    if (playTopBtn && topTrack && topTrack.track) {
      playTopBtn.addEventListener('click', () => playBentoTrack(topTrack.track, bentoState.catalogTracks));
    }
    const histBtn = pane.querySelector('#bento-stats-open-history');
    if (histBtn) {
      histBtn.addEventListener('click', () => switchView('queue'));
    }

    const bigEl = pane.querySelector('.bento-stats-big');
    const targetVal = Number(stats.trackCount) || 0;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (bigEl && targetVal > 1 && !reduceMotion) {
      const startAt = performance.now();
      const durMs = 440;
      const stepCount = (now) => {
        const p = Math.min(1, (now - startAt) / durMs);
        const eased = 1 - Math.pow(1 - p, 3);
        bigEl.textContent = String(Math.round(eased * targetVal));
        if (p < 1) requestAnimationFrame(stepCount);
      };
      bigEl.textContent = '0';
      requestAnimationFrame(stepCount);
    }
  }

  function renderAlbumMarquee(tracks) {
    const wall = dom['bento-mosaic-grid'];
    if (!wall) return;

    const started = hasUserStartedListening();
    const coldPool = getColdStartPool().length > 0
      ? getColdStartPool()
      : (Array.isArray(tracks) ? tracks : []);
    const activePl = started ? getActivePlaylistForMarquee() : { name: 'Jelajah Acak', tracks: [] };
    const historyPool = started ? getMergedPlayHistory() : [];
    const baseSuggestions = started
      ? (isDemoMode()
          ? [...(Array.isArray(tracks) ? tracks : []), ...(Array.isArray(bentoState.catalogTracks) ? bentoState.catalogTracks : [])]
          : (Array.isArray(bentoState.adaptiveSuggestions) && bentoState.adaptiveSuggestions.length > 0
              ? bentoState.adaptiveSuggestions
              : coldPool))
      : coldPool;

    let rows;
    if (!started && coldPool.length > 0) {
      // Brand-new cold-start user: 3 vibrant, non-overlapping randomized multi-genre discovery rows
      const third = Math.max(10, Math.floor(coldPool.length / 3));
      const row1Pool = coldPool.slice(0, third);
      const row2Pool = coldPool.slice(third, third * 2);
      const row3Pool = coldPool.slice(third * 2);
      rows = [
        { id: 'playlist', label: 'Jelajah Acak', dir: 'left', hasNativeData: false, tracks: row1Pool },
        { id: 'history', label: 'Lagi Ramai', dir: 'right', hasNativeData: false, tracks: row2Pool.length >= 6 ? row2Pool : coldPool.slice(6, 22) },
        { id: 'suggestions', label: 'Saran Musik', dir: 'left', hasNativeData: false, tracks: row3Pool.length >= 6 ? row3Pool : coldPool.slice(12, 28) }
      ];
    } else {
      const fullPlaylistRowTracks = activePl.tracks.length > 0 ? activePl.tracks : coldPool.slice(0, 18);
      const playlistRowTracks = sampleEvenly(fullPlaylistRowTracks, 44);
      const playlistRowLabel = activePl.tracks.length > 0 ? 'Playlist' : 'Jelajah Acak';
      const rerankedSugg = (Taste && bentoState.tasteProfile && baseSuggestions.length > 0)
        ? Taste.rerankWithDiversity(baseSuggestions, bentoState.tasteProfile, {
            limit: 28,
            maxPerArtist: 2,
            minArtistGap: 2,
            externalCounts: getTasteExternalCounts()
          })
        : baseSuggestions;
      rows = window.NessStats && typeof window.NessStats.buildCuratedMarqueeRows === 'function'
        ? window.NessStats.buildCuratedMarqueeRows({
            strictRows: true,
            playlistLabel: playlistRowLabel,
            maxPlaylistTracks: 14,
            maxHistoryTracks: 12,
            maxSuggestionTracks: 12,
            playlistTracks: playlistRowTracks,
            historyTracks: historyPool,
            suggestionTracks: rerankedSugg
          }, 12)
        : [
            { id: 'playlist', label: playlistRowLabel, dir: 'left', tracks: playlistRowTracks.slice(0, 20) },
            { id: 'history', label: 'Riwayat', dir: 'right', tracks: historyPool.slice(0, 16) },
            { id: 'suggestions', label: 'Saran Musik', dir: 'left', tracks: rerankedSugg.slice(0, 16) }
          ];
      if (rows[0] && rows[0].id === 'playlist') {
        rows[0].fullQueueTracks = fullPlaylistRowTracks;
      }
    }

    const emptyRowHints = {
      playlist: 'Memuat musik pilihan lintas genre...',
      history: !started
        ? 'Memuat lagu populer...'
        : 'Belum ada lagu diputar — klik lagu untuk mulai merekam riwayat',
      suggestions: bentoState.adaptiveInFlight
        ? 'Menyesuaikan saran musik online sesuai seleramu...'
        : 'Memuat saran musik online lintas genre...'
    };

    const activeKey = trackKey(bentoState.activeTrack);
    const hydrateGen = (bentoState.marqueeHydrateGen = (bentoState.marqueeHydrateGen || 0) + 1);
    const deferredImgs = [];
    const frag = document.createDocumentFragment();
    rows.forEach((rowDef) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'bento-marquee-row';
      rowEl.dataset.marqueeRow = rowDef.id;
      const rowTracks = Array.isArray(rowDef.tracks) ? rowDef.tracks : [];
      if (rowDef.id === 'playlist' && activePl.name && rowTracks.length > 0) {
        const totalInPl = Array.isArray(rowDef.fullQueueTracks) ? rowDef.fullQueueTracks.length : rowTracks.length;
        rowEl.dataset.playlistName = activePl.name;
        rowEl.dataset.playlistCount = String(totalInPl);
      }

      const labelEl = document.createElement('span');
      labelEl.className = 'bento-marquee-row-label';
      labelEl.textContent = rowDef.label;
      if (rowDef.id === 'playlist' && activePl.name && rowTracks.length > 0) {
        const totalInPl = Array.isArray(rowDef.fullQueueTracks) ? rowDef.fullQueueTracks.length : rowTracks.length;
        labelEl.title = `${activePl.name} (${totalInPl} lagu)`;
      }
      rowEl.appendChild(labelEl);

      const viewport = document.createElement('div');
      viewport.className = 'bento-marquee-viewport';

      if (rowTracks.length === 0) {
        const emptyHint = document.createElement('div');
        emptyHint.className = 'bento-marquee-row-empty';
        emptyHint.textContent = emptyRowHints[rowDef.id] || 'Kosong';
        viewport.appendChild(emptyHint);
        rowEl.appendChild(viewport);
        frag.appendChild(rowEl);
        return;
      }

      const shouldLoop = rowTracks.length >= 10;
      const trackStrip = document.createElement('div');
      trackStrip.className = shouldLoop
        ? `bento-marquee-track dir-${rowDef.dir === 'right' ? 'right' : 'left'}`
        : 'bento-marquee-track is-static';

      if (shouldLoop) {
        // Constant calm ~24 px/sec linear glide regardless of whether row has 12 or 188 songs
        const durSec = Math.max(28, Math.round((rowTracks.length * 64) / 24));
        trackStrip.style.setProperty('--marquee-dur', `${durSec}s`);
      }

      const renderItems = shouldLoop ? rowTracks.concat(rowTracks) : rowTracks;
      renderItems.forEach((track, idx) => {
        const uniqueIdx = idx % rowTracks.length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bento-album-tile' + (trackKey(track) === activeKey ? ' is-playing' : '');
        btn.dataset.trackKey = trackKey(track);
        btn.dataset.uniqueIndex = String(uniqueIdx);
        const rowPrefix = (rowDef.id === 'playlist' && activePl.name) ? `${activePl.name}` : rowDef.label;
        btn.title = `${rowPrefix}: ${track.title || ''} — ${track.artist || ''}`;
        btn.setAttribute('aria-label', `Putar ${track.title || 'lagu'} oleh ${track.artist || 'artis'}`);
        const fullArtUrl = getTrackArt(track);
        const artUrl = getTrackThumb(track, 96);
        // Never use loading="lazy" inside overflow:hidden CSS translate3d strips (Chromium skips offscreen lazy decode).
        // Load first 24 unique covers immediately; hydrate remaining covers in staggered batches using compact Retina thumbs.
        const immediate = uniqueIdx < 24;
        btn.innerHTML = `
          <img src="${escapeHtml(immediate ? artUrl : DEFAULT_ART)}" data-orig-src="${escapeHtml(fullArtUrl)}" data-fallback-src="${escapeHtml(DEFAULT_ART)}" alt="${escapeHtml(track.title || 'Cover album')}" width="56" height="56" decoding="async" referrerpolicy="no-referrer" />
          <span class="bento-album-tile-play" aria-hidden="true">${ICONS.play}</span>
        `;
        const tileImg = btn.querySelector('img');
        if (tileImg) {
          tileImg.addEventListener('error', () => {
            if (fullArtUrl && tileImg.src !== fullArtUrl && !tileImg.dataset.triedFull) {
              tileImg.dataset.triedFull = '1';
              tileImg.src = fullArtUrl;
            } else if (tileImg.src !== DEFAULT_ART) {
              tileImg.src = DEFAULT_ART;
            }
          });
          if (!immediate && artUrl && artUrl !== DEFAULT_ART) {
            deferredImgs.push({ img: tileImg, src: artUrl });
          }
        }
        btn.addEventListener('pointerenter', () => scheduleHoverPrewarm(track));
        btn.addEventListener('click', () => {
          const queueList = (Array.isArray(rowDef.fullQueueTracks) && rowDef.fullQueueTracks.length > 0)
            ? rowDef.fullQueueTracks
            : rowTracks;
          const qIdx = Math.max(0, queueList.findIndex((t) => trackKey(t) === trackKey(track)));
          const ctxKind = rowDef.id === 'playlist' ? 'playlist' : (rowDef.id === 'history' ? 'history' : 'discovery');
          const lbl = rowDef.id === 'playlist' && activePl.name ? `Playlist · ${activePl.name}` : rowDef.label;
          playBentoTrack(track, queueList, qIdx, ctxKind, lbl);
        });
        btn.addEventListener('contextmenu', (e) => {
          openTrackMenu(e, track, btn);
        });
        trackStrip.appendChild(btn);
      });

      viewport.appendChild(trackStrip);
      rowEl.appendChild(viewport);
      frag.appendChild(rowEl);
    });

    wall.innerHTML = '';
    wall.appendChild(frag);

    if (deferredImgs.length > 0) {
      let cursor = 0;
      const pumpBatch = () => {
        if (bentoState.marqueeHydrateGen !== hydrateGen) return;
        const end = Math.min(deferredImgs.length, cursor + 48);
        for (; cursor < end; cursor++) {
          const item = deferredImgs[cursor];
          if (item.img && item.img.isConnected) {
            item.img.src = item.src;
          }
        }
        if (cursor < deferredImgs.length) {
          setTimeout(pumpBatch, 110);
        }
      };
      setTimeout(pumpBatch, 110);
    }
  }

  function renderDailyMixes(tracks) {
    const container = dom['bento-mix-grid'];
    if (!container) return;
    const started = hasUserStartedListening();
    const coldMixes = (bentoState.coldStartDiscovery && Array.isArray(bentoState.coldStartDiscovery.mixes))
      ? bentoState.coldStartDiscovery.mixes
      : [];
    const coldPool = getColdStartPool();

    let mixes = [];
    if (!started) {
      // Brand-new cold-start user: 4 vibrant genre-distinct random exploration mixes
      if (coldMixes.length > 0) {
        mixes = coldMixes.slice(0, 4);
      } else {
        const fallbackSrc = coldPool.length > 0 ? coldPool : (tracks || []);
        mixes = window.NessStats
          ? window.NessStats.buildHistoryDailyMixes([], fallbackSrc)
          : Logic.buildDailyMixes(fallbackSrc).slice(0, 4);
      }
    } else {
      const mixSourcePool = (Array.isArray(bentoState.adaptiveSuggestions) && bentoState.adaptiveSuggestions.length > 0)
        ? [...bentoState.adaptiveSuggestions, ...(tracks || []), ...coldPool]
        : [...(tracks || []), ...coldPool];
      const rerankedPool = (Taste && bentoState.tasteProfile)
        ? Taste.rerankWithDiversity(mixSourcePool, bentoState.tasteProfile, {
            limit: 48,
            maxPerArtist: 3,
            minArtistGap: 1,
            externalCounts: getTasteExternalCounts()
          })
        : mixSourcePool;

      // Seed history mixes prioritizing TasteEngine top-affinity artists (so skips don't dominate Mix Harian!)
      const hist = getMergedPlayHistory();
      const topTasteArtists = (Taste && bentoState.tasteProfile)
        ? Taste.getTopTasteArtists(bentoState.tasteProfile, 4)
        : [];
      const weightedHistory = [];
      topTasteArtists.forEach((ta) => {
        if (ta && ta.sampleTrack) {
          const copies = Math.max(1, Math.min(4, Math.round(ta.affinity)));
          for (let c = 0; c < copies; c++) {
            weightedHistory.push({ ...ta.sampleTrack, playedAt: Date.now() - c * 1000 });
          }
        }
      });
      hist.forEach((h) => {
        if (Taste && bentoState.tasteProfile) {
          const ak = Taste.normalizeArtistKey(h.artist);
          const rec = ak ? bentoState.tasteProfile.artists[ak] : null;
          if (rec && Taste.getEffectiveArtistAffinity(rec) <= -1.0) return;
        }
        weightedHistory.push(h);
      });

      mixes = window.NessStats
        ? window.NessStats.buildHistoryDailyMixes(weightedHistory, rerankedPool.length > 0 ? rerankedPool : mixSourcePool)
        : Logic.buildDailyMixes(rerankedPool.length > 0 ? rerankedPool : mixSourcePool).slice(0, 4);

      // During warming stage (1-2 artists known), keep 1-2 fresh discovery mixes for natural exploration
      const stageInfo = getTasteStageInfo();
      if (stageInfo.stage === 'warming' && topTasteArtists.length > 0 && topTasteArtists.length < 3 && coldMixes.length > 0) {
        const keepPersonal = Math.max(1, Math.min(2, topTasteArtists.length));
        const personalPart = mixes.slice(0, keepPersonal);
        const usedCov = new Set(personalPart.map((m) => String(m.cover || '').toLowerCase()));
        const explorePart = coldMixes.filter((m) => !usedCov.has(String(m.cover || '').toLowerCase())).slice(0, 4 - personalPart.length);
        if (explorePart.length > 0) {
          mixes = [...personalPart, ...explorePart].slice(0, 4);
        }
      }
    }
    bentoState.dailyMixes = mixes;

    if (!mixes.length) {
      container.innerHTML = '<div class="bento-user-playlists-empty" style="grid-column:1 / -1;"><span>Memuat Mix Eksplorasi lintas genre...</span></div>';
      return;
    }

    const frag = document.createDocumentFragment();
    mixes.forEach((mix) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bento-mix-card';
      card.setAttribute('aria-label', `Putar ${mix.title}: ${mix.subtitle}`);
      const mixOrigCover = mix.cover || DEFAULT_ART;
      const mixCompactCover = typeof window.nessCompactThumbUrl === 'function' ? window.nessCompactThumbUrl(mixOrigCover, 360) : mixOrigCover;
      card.innerHTML = `
        <div class="bento-mix-cover-wrap">
          <img class="bento-mix-cover" src="${escapeHtml(mixCompactCover)}" data-orig-src="${escapeHtml(mixOrigCover)}" alt="${escapeHtml(mix.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
          <div class="bento-mix-scrim" aria-hidden="true"></div>
        </div>
        <div class="bento-mix-overlay">
          <div class="bento-mix-title">${escapeHtml(mix.title)}</div>
          <div class="bento-mix-sub">${escapeHtml(mix.subtitle)}</div>
        </div>
        <span class="bento-mix-play-fab" aria-hidden="true">${ICONS.play}</span>
      `;
      card.addEventListener('pointerenter', () => {
        if (mix.tracks && mix.tracks[0]) scheduleHoverPrewarm(mix.tracks[0]);
      });
      card.addEventListener('click', () => {
        if (mix.tracks && mix.tracks.length > 0) {
          setActivePlaylistContext({
            id: mix.id || mix.title,
            name: mix.title || 'Daily Mix',
            kind: 'daily-mix',
            tracks: mix.tracks
          }, true);
          playBentoTrack(mix.tracks[0], mix.tracks, 0, 'daily-mix', mix.title || 'Mix Harian');
        }
      });
      frag.appendChild(card);
    });
    container.innerHTML = '';
    container.appendChild(frag);
  }

  function renderSpotifyQuickPicks(tracks, mixes) {
    const container = dom['ness-quick-picks'];
    if (!container || typeof Logic.buildSpotifyQuickPicks !== 'function') return;
    const started = hasUserStartedListening();
    const coldPool = getColdStartPool();
    let sourcePool;
    if (!started) {
      sourcePool = coldPool.length > 0 ? coldPool : (tracks || []);
    } else {
      const combined = (Array.isArray(bentoState.adaptiveSuggestions) && bentoState.adaptiveSuggestions.length > 0)
        ? [...bentoState.adaptiveSuggestions, ...(tracks || []), ...coldPool]
        : [...(tracks || []), ...coldPool];
      sourcePool = (Taste && bentoState.tasteProfile)
        ? Taste.rerankWithDiversity(combined, bentoState.tasteProfile, {
            limit: 36,
            maxPerArtist: 2,
            minArtistGap: 2,
            externalCounts: getTasteExternalCounts()
          })
        : combined;
    }
    const picks = Logic.buildSpotifyQuickPicks(sourcePool, mixes, bentoState.feedRegion);
    bentoState.quickPicks = picks;

    if (!picks.length) {
      container.innerHTML = '<div class="bento-user-playlists-empty" style="grid-column:1 / -1;"><span>Memuat Pilihan Cepat lintas genre...</span></div>';
      return;
    }

    const frag = document.createDocumentFragment();
    picks.forEach((pick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ness-quick-pick';
      btn.setAttribute('aria-label', `Putar ${pick.title}`);
      const pickOrig = pick.cover || DEFAULT_ART;
      const pickThumb = typeof window.nessCompactThumbUrl === 'function' ? window.nessCompactThumbUrl(pickOrig, 128) : pickOrig;
      btn.innerHTML = `
        <img src="${escapeHtml(pickThumb)}" data-orig-src="${escapeHtml(pickOrig)}" alt="${escapeHtml(pick.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
        <div class="ness-quick-pick-meta">
          <div class="ness-quick-pick-title">${escapeHtml(pick.title)}</div>
          <div class="ness-quick-pick-sub">${escapeHtml(pick.subtitle)}</div>
        </div>
        <span class="ness-quick-pick-play" aria-hidden="true">${ICONS.play}</span>
      `;
      btn.addEventListener('pointerenter', () => {
        if (pick.tracks && pick.tracks[0]) scheduleHoverPrewarm(pick.tracks[0]);
      });
      btn.addEventListener('click', () => {
        if (pick.tracks && pick.tracks.length > 0) {
          playBentoTrack(pick.tracks[0], pick.tracks, 0);
        }
      });
      frag.appendChild(btn);
    });
    container.innerHTML = '';
    container.appendChild(frag);
  }

  // ==========================================================================
  // T6: 64-Bar Real Web Audio Spectrum Visualizer (audioEngine.getAnalyserNode)
  // Uses existing analyser node (never creates AudioContext or alters fftSize).
  // Stops requestAnimationFrame completely when document.hidden or audio paused.
  // ==========================================================================
  function startVisualizerLoop() {
    const canvas = dom['bento-viz-canvas'];
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const barCount = 64;
    if (bentoState.vizHeights.length !== barCount) {
      bentoState.vizHeights = new Float32Array(barCount);
    }
    let freqBuf = new Uint8Array(barCount);
    let topColor = '#F59E0B';
    let bottomColor = '#FFD60A';
    let frameCounter = 0;

    function resizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      return true;
    }

    function readSpectrumColors() {
      try {
        const cs = getComputedStyle(document.body);
        topColor = cs.getPropertyValue('--mesh-2').trim() || cs.getPropertyValue('--g2').trim() || '#F59E0B';
        bottomColor = cs.getPropertyValue('--mesh-1').trim() || cs.getPropertyValue('--g1').trim() || '#FFD60A';
      } catch (_) {}
    }

    function getSharedAnalyser() {
      if (window.audioEngine && typeof window.audioEngine.getAnalyserNode === 'function') {
        try {
          return window.audioEngine.getAnalyserNode() || null;
        } catch (_) {}
      }
      return null;
    }

    function isAudioActivelyPlaying() {
      const audio = getAudioEl();
      return Boolean(audio && !audio.paused && !audio.ended);
    }

    function shouldAnimate() {
      return Boolean(!document.hidden && bentoState.view === 'home' && !document.body.classList.contains('ness-settings-open') && isAudioActivelyPlaying());
    }

    function renderBars(liveMode) {
      if (!resizeCanvas()) return;
      const w = canvas.width;
      const h = canvas.height;
      if (w <= 0 || h <= 0) return;

      if (!liveMode || frameCounter % 6 === 0) readSpectrumColors();
      ctx.clearRect(0, 0, w, h);

      let nonZeroBins = 0;
      let hasLiveFft = false;
      if (liveMode) {
        const analyser = getSharedAnalyser();
        if (analyser && analyser.frequencyBinCount > 0) {
          if (freqBuf.length !== analyser.frequencyBinCount) {
            freqBuf = new Uint8Array(analyser.frequencyBinCount);
          }
          try {
            analyser.getByteFrequencyData(freqBuf);
            for (let i = 0; i < freqBuf.length; i++) {
              if (freqBuf[i] > 3) nonZeroBins++;
            }
            hasLiveFft = nonZeroBins > 0;
          } catch (_) {}
        } else if (window.audioEngine && typeof window.audioEngine.getFrequencyData === 'function') {
          try {
            window.audioEngine.getFrequencyData(freqBuf);
            for (let i = 0; i < freqBuf.length; i++) {
              if (freqBuf[i] > 3) nonZeroBins++;
            }
            hasLiveFft = nonZeroBins > 0;
          } catch (_) {}
        }
        bentoState.vizLastNonZeroBins = nonZeroBins;
      }

      // Luminous Horizontal Neon Gradient Spectrum (matching contoh foto 3!) or Obsidian Solar in liquidgold
      const isLiquidObsidian = !bentoState.adaptiveCoverBg && bentoState.mood === 'liquidgold';
      let neonHorizGrad = null;
      if (!isLiquidObsidian) {
        const cs = getComputedStyle(document.body);
        const g1 = cs.getPropertyValue('--g1').trim() || '#A78BFA';
        const g2 = cs.getPropertyValue('--g2').trim() || '#F472B6';
        const g3 = cs.getPropertyValue('--g3').trim() || '#FB923C';
        const g4 = cs.getPropertyValue('--g4').trim() || '#FDE047';
        neonHorizGrad = ctx.createLinearGradient(0, 0, w, 0);
        neonHorizGrad.addColorStop(0.0, g1);
        neonHorizGrad.addColorStop(0.36, g2);
        neonHorizGrad.addColorStop(0.70, g3);
        neonHorizGrad.addColorStop(1.0, g4);
      }

      const gradYellow = ctx.createLinearGradient(0, 0, 0, h);
      gradYellow.addColorStop(0.0, isLiquidObsidian ? '#FFF96B' : topColor);
      gradYellow.addColorStop(0.55, isLiquidObsidian ? '#F6F21E' : bottomColor);
      gradYellow.addColorStop(1.0, isLiquidObsidian ? '#D9C90A' : bottomColor);

      const gradCream = ctx.createLinearGradient(0, 0, 0, h);
      gradCream.addColorStop(0.0, isLiquidObsidian ? '#FFFDF0' : '#FFFFFF');
      gradCream.addColorStop(1.0, isLiquidObsidian ? '#FBF0A4' : topColor);

      const gradWhite = ctx.createLinearGradient(0, 0, 0, h);
      gradWhite.addColorStop(0.0, '#FFFFFF');
      gradWhite.addColorStop(1.0, 'rgba(244, 244, 248, 0.88)');

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const gap = Math.max(1.8 * dpr, Math.min(3.2 * dpr, (w / barCount) * 0.34));
      const barW = Math.max(2 * dpr, (w - gap * (barCount - 1)) / barCount);
      const radius = barW * 0.5;
      const slotPad = 3 * dpr;
      const maxBarH = Math.max(12 * dpr, h - slotPad * 2);

      if (liveMode) {
        bentoState.vizPhase += 0.08;
        frameCounter++;
        bentoState.vizActiveFrames++;
        if (frameCounter % 2 === 0) {
          let bassSum = 0;
          const bassBins = Math.min(6, freqBuf.length || 6);
          if (hasLiveFft && bassBins > 0) {
            for (let b = 0; b < bassBins; b++) bassSum += freqBuf[b];
            bassSum = bassSum / (bassBins * 255);
          } else {
            bassSum = 0.32 + 0.24 * Math.sin(bentoState.vizPhase * 1.15);
          }
          const clampedBass = Math.max(0, Math.min(1, bassSum));
          bentoState.bassEnergy = ((Number(bentoState.bassEnergy) || 0) * 0.72) + (clampedBass * 0.28);
          const beatStr = bentoState.bassEnergy.toFixed(3);
          const homeEl = dom['view-home'];
          if (homeEl && homeEl.classList.contains('active')) {
            homeEl.style.setProperty('--ness-beat', beatStr);
          }
        }
      } else {
        bentoState.bassEnergy = 0;
      }

      for (let i = 0; i < barCount; i++) {
        const normPos = i / (barCount - 1);
        let target;
        if (liveMode && hasLiveFft) {
          const bin = Math.min(freqBuf.length - 1, Math.floor(normPos * (freqBuf.length - 1)));
          const boost = 0.92 + normPos * 0.22;
          target = Math.max(0.10, Math.min(0.98, (freqBuf[bin] / 255) * boost));
        } else if (liveMode) {
          const env = 0.42 + 0.34 * Math.cos(normPos * Math.PI * 1.45 + 0.1);
          const wave = Math.sin(bentoState.vizPhase * 1.3 + i * 0.22) * 0.16;
          target = Math.max(0.12, Math.min(0.94, env + wave));
        } else {
          // Crisp sculptural resting silhouette when paused or Demo mode (0 RAF calls)
          const resting = isDemoMode()
            ? (0.28 + 0.46 * Math.pow(Math.cos(normPos * Math.PI * 0.72), 2) + 0.12 * Math.sin(i * 0.34))
            : (0.26 + 0.34 * Math.pow(Math.sin(normPos * Math.PI * 0.92 + 0.25), 1.3) + 0.10 * Math.cos(i * 0.42));
          target = Math.max(0.14, Math.min(0.88, resting));
        }

        if (liveMode) {
          const smooth = target > bentoState.vizHeights[i] ? 0.34 : 0.16;
          bentoState.vizHeights[i] += (target - bentoState.vizHeights[i]) * smooth;
        } else {
          bentoState.vizHeights[i] = target;
        }

        const x = i * (barW + gap);

        // 1. Subtle luminous glass vertical slot track behind every capsule bar
        ctx.fillStyle = isLiquidObsidian ? 'rgba(255, 255, 255, 0.065)' : 'rgba(255, 255, 255, 0.10)';
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, slotPad, barW, maxBarH, radius);
        } else {
          ctx.rect(x, slotPad, barW, maxBarH);
        }
        ctx.fill();

        // 2. Active luminous capsule bar
        const val = bentoState.vizHeights[i];
        const barH = Math.max(barW * 1.5, val * maxBarH);
        const y = h - slotPad - barH;

        if (!isLiquidObsidian && neonHorizGrad) {
          ctx.fillStyle = neonHorizGrad;
        } else if (val > 0.74 || (i >= 24 && i <= 32 && val > 0.42)) {
          ctx.fillStyle = gradWhite;
        } else if (i % 7 === 2 || i % 7 === 5) {
          ctx.fillStyle = gradCream;
        } else {
          ctx.fillStyle = gradYellow;
        }

        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, y, barW, barH, radius);
        } else {
          ctx.rect(x, y, barW, barH);
        }
        ctx.fill();
      }
    }

    function stopLoop(drawRestingFrame = false) {
      if (bentoState.vizRaf) {
        cancelAnimationFrame(bentoState.vizRaf);
        bentoState.vizRaf = 0;
      }
      if (drawRestingFrame && !document.hidden && bentoState.view === 'home') {
        renderBars(false);
      }
    }

    function tick() {
      bentoState.vizRaf = 0;
      if (!shouldAnimate()) {
        renderBars(false);
        return;
      }
      renderBars(true);
      if (shouldAnimate()) {
        bentoState.vizRaf = requestAnimationFrame(tick);
      }
    }

    function syncVisualizerLifecycle(forceStaticRepaint = false) {
      if (shouldAnimate()) {
        if (!bentoState.vizRaf) {
          bentoState.vizRaf = requestAnimationFrame(tick);
        }
      } else {
        stopLoop(forceStaticRepaint);
      }
    }

    bentoState.vizSyncFn = syncVisualizerLifecycle;

    document.addEventListener('visibilitychange', () => {
      syncVisualizerLifecycle(!document.hidden);
    });
    window.addEventListener('resize', () => {
      if (!shouldAnimate()) renderBars(false);
    }, { passive: true });

    // Render 1 crisp static resting frame on startup, and only spin RAF while playing
    syncVisualizerLifecycle(true);
  }

  // ==========================================================================
  // OS-Level Always-On-Top Liquid Glass Dynamic Island (Electron Overlay + PiP Fallback)
  // ==========================================================================
  async function openAlwaysOnTopIsland() {
    bentoState.islandDismissed = false;
    const api = window.electronAPI;
    if (api && typeof api.islandSetMode === 'function') {
      bentoState.islandPinnedAlways = !bentoState.islandPinnedAlways;
      await api.islandSetMode({
        enabled: true,
        pinnedAlways: bentoState.islandPinnedAlways
      });
      if (dom['di-btn-pip']) {
        dom['di-btn-pip'].classList.toggle('is-active', bentoState.islandPinnedAlways);
        dom['di-btn-pip'].title = bentoState.islandPinnedAlways
          ? 'Lepas pin pulau mengambang di atas aplikasi lain'
          : 'Pin pulau mengambang selalu di atas semua aplikasi';
      }
      updateDynamicIslandVisibility();
      pushOsIslandState(true);
      return;
    }

    if (!('documentPictureInPicture' in window)) {
      if (dom['dynamic-island']) dom['dynamic-island'].classList.toggle('is-expanded');
      return;
    }

    try {
      if (bentoState.pipWindow && !bentoState.pipWindow.closed) {
        bentoState.pipWindow.close();
        bentoState.pipWindow = null;
        return;
      }
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 420,
        height: 150
      });
      bentoState.pipWindow = pipWin;
      pipWin.document.head.innerHTML = `
        <title>NESS Dynamic Island</title>
        <style>
          body { margin: 0; background: #060609; color: #fff; font-family: -apple-system, BlinkMacSystemFont, 'Plus Jakarta Sans', sans-serif; display: flex; align-items: center; gap: 12px; padding: 14px 16px; height: 100vh; box-sizing: border-box; overflow: hidden; }
          img { width: 62px; height: 62px; border-radius: 14px; object-fit: cover; flex-shrink: 0; }
          .meta { flex: 1; min-width: 0; }
          .lyric { font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .sub { font-size: 12px; color: rgba(255,255,255,0.65); margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .btns { display: flex; gap: 8px; margin-top: 10px; }
          button { border: none; background: rgba(255,255,255,0.14); color: #fff; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
          button:hover { background: rgba(255,255,255,0.24); }
        </style>
      `;
      pipWin.document.body.innerHTML = `
        <img id="pip-art" referrerpolicy="no-referrer" alt="Cover" />
        <div class="meta">
          <div class="lyric" id="pip-lyric">NESS Dynamic Island</div>
          <div class="sub" id="pip-sub">Putar musik</div>
          <div class="btns">
            <button id="pip-prev">Prev</button>
            <button id="pip-play">Play / Pause</button>
            <button id="pip-next">Next</button>
          </div>
        </div>
      `;
      pipWin.document.getElementById('pip-prev').addEventListener('click', handlePrevTrack);
      pipWin.document.getElementById('pip-play').addEventListener('click', handleTogglePlay);
      pipWin.document.getElementById('pip-next').addEventListener('click', handleNextTrack);
      pipWin.addEventListener('pagehide', () => { bentoState.pipWindow = null; });
      syncPiPContent();
    } catch (_) {
      if (dom['dynamic-island']) dom['dynamic-island'].classList.toggle('is-expanded');
    }
  }

  function syncPiPContent() {
    const pipWin = bentoState.pipWindow;
    if (!pipWin || pipWin.closed) return;
    const artEl = pipWin.document.getElementById('pip-art');
    const lyricEl = pipWin.document.getElementById('pip-lyric');
    const subEl = pipWin.document.getElementById('pip-sub');
    if (artEl && bentoState.activeTrack) artEl.src = getTrackArt(bentoState.activeTrack);
    if (lyricEl && dom['di-compact-lyric']) lyricEl.textContent = dom['di-compact-lyric'].textContent;
    if (subEl && bentoState.activeTrack) {
      subEl.textContent = `${bentoState.activeTrack.title || ''} · ${bentoState.activeTrack.artist || ''}`;
    }
  }

  // ==========================================================================
  // Native Riff Settings -> Live Bento UI Bridge
  // ==========================================================================
  function syncNativeRiffSettingsToBento() {
    const rootStyle = document.documentElement.style;
    const prev = bentoState._lastRiffSync || (bentoState._lastRiffSync = {});
    const fontKey = localStorage.getItem('riff_font') || '';
    const fontMap = {
      google: "'Plus Jakarta Sans', 'Google Sans', sans-serif",
      inter: "'Inter', 'Plus Jakarta Sans', sans-serif",
      sf: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Plus Jakarta Sans', sans-serif",
      system: "system-ui, -apple-system, 'Segoe UI', sans-serif"
    };
    const nextFont = fontMap[fontKey] || '';
    if (nextFont && prev.font !== nextFont) {
      prev.font = nextFont;
      rootStyle.setProperty('--bento-font-body', nextFont);
    }

    const rawBlur = parseInt(localStorage.getItem('riff_panel_blur') || '', 10);
    if (Number.isFinite(rawBlur) && rawBlur >= 0 && rawBlur <= 40 && prev.blur !== rawBlur) {
      prev.blur = rawBlur;
      rootStyle.setProperty('--bento-blur', `${rawBlur}px`);
    }

    const rawRadius = parseInt(localStorage.getItem('riff_corner_radius') || '', 10);
    // Keep NESS's signature 24px Liquid Glass card radius when Riff is still on its legacy 12px factory default
    const nextRadius = (Number.isFinite(rawRadius) && rawRadius >= 8 && rawRadius <= 28 && rawRadius !== 12)
      ? `${rawRadius}px`
      : '24px';
    if (prev.radius !== nextRadius) {
      prev.radius = nextRadius;
      rootStyle.setProperty('--bento-radius', nextRadius);
    }

    const reduceMotion = localStorage.getItem('riff_adv_reduce_motion') === 'true' || document.body.classList.contains('reduce-motion');
    const perfMode = localStorage.getItem('riff_perf_mode') === '1' || document.body.classList.contains('perf');
    if (prev.reduceMotion !== reduceMotion) {
      prev.reduceMotion = reduceMotion;
      document.body.classList.toggle('bento-reduce-motion', reduceMotion);
    }
    if (prev.perfMode !== perfMode) {
      prev.perfMode = perfMode;
      document.body.classList.toggle('bento-perf-mode', perfMode);
    }

    const rawFontScale = parseInt(localStorage.getItem('riff_font_scale') || '100', 10);
    const clampedFontScale = (Number.isFinite(rawFontScale) && rawFontScale >= 80 && rawFontScale <= 130) ? (rawFontScale / 100) : 1;
    if (prev.fontScale !== clampedFontScale) {
      prev.fontScale = clampedFontScale;
      rootStyle.setProperty('--bento-font-scale', clampedFontScale.toFixed(3));
    }

    const rawUiAlpha = parseInt(localStorage.getItem('riff_ui_alpha') || '100', 10);
    const clampedUiAlpha = (Number.isFinite(rawUiAlpha) && rawUiAlpha >= 20 && rawUiAlpha <= 100) ? (rawUiAlpha / 100) : 1;
    if (prev.uiAlpha !== clampedUiAlpha) {
      prev.uiAlpha = clampedUiAlpha;
      rootStyle.setProperty('--ness-ui-alpha', clampedUiAlpha.toFixed(2));
    }

    const noHandCursor = localStorage.getItem('riff_no_hand_cursor') === '1';
    if (prev.noHandCursor !== noHandCursor) {
      prev.noHandCursor = noHandCursor;
      document.body.classList.toggle('no-hand', noHandCursor);
    }

    const spTableColsOn = localStorage.getItem('riff_sp_table_cols') !== '0';
    if (prev.spTableColsOn !== spTableColsOn) {
      prev.spTableColsOn = spTableColsOn;
      document.body.classList.toggle('hide-sp-table-cols', !spTableColsOn);
    }

    // Show track source badge next to artist by default unless user explicitly turned it off in Settings -> Tracks
    if (localStorage.getItem('riff_show_source_logo') === null) {
      try { localStorage.setItem('riff_show_source_logo', '1'); } catch (_) {}
    }
    const showSourceLogo = localStorage.getItem('riff_show_source_logo') !== '0';
    if (prev.showSourceLogo !== showSourceLogo) {
      prev.showSourceLogo = showSourceLogo;
      document.body.classList.toggle('show-source-logo', showSourceLogo);
      const btnShowSrc = document.getElementById('btn-show-source-logo');
      if (btnShowSrc) btnShowSrc.classList.toggle('active', showSourceLogo);
    }

    syncNeonIntensityToLiquidBg();
  }

  // ==========================================================================
  // User Playlists (Spotify / Apple / YouTube / SoundCloud / JSON Imports)
  // ==========================================================================
  function getUserPlaylists() {
    if (window.state && Array.isArray(window.state.playlists)) {
      return window.state.playlists;
    }
    try {
      const parsed = JSON.parse(localStorage.getItem('devsize_playlists') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function getPlaylistCover(pl) {
    if (!pl) return DEFAULT_ART;
    if (pl.cover) return pl.cover;
    const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
    const firstWithArt = tracks.find((t) => t && (t.thumbnail || t.cover || t.localThumbnail));
    return firstWithArt ? getTrackArt(firstWithArt) : DEFAULT_ART;
  }

  function openSpotifyImportTrigger(mode = 'link') {
    const btn = document.getElementById('btn-open-spotify-import');
    if (btn) btn.click();
    if (mode && mode !== 'link') {
      setTimeout(() => {
        const modeBtn = document.querySelector(`#sp-modes button[data-mode="${mode}"]`);
        if (modeBtn) modeBtn.click();
      }, 40);
    }
  }

  function renderCollectionTracksFiltered(tracksEl, allTracks, fallbackCover, filterText = '') {
    if (!tracksEl) return;
    const q = String(filterText || '').trim().toLowerCase();
    const list = q
      ? allTracks.filter((t) => (`${t.title || ''} ${t.artist || ''}`).toLowerCase().includes(q))
      : allTracks;
    if (!list.length) {
      tracksEl.innerHTML = `<div class="bento-greeting-sub" style="padding:14px 4px;">${q ? `Tidak ada lagu cocok dengan "${escapeHtml(q)}".` : 'Playlist ini belum berisi lagu.'}</div>`;
      return;
    }
    const showExplicit = localStorage.getItem('riff_show_explicit') !== '0';
    const frag = document.createDocumentFragment();
    list.slice(0, 300).forEach((t) => {
      const origIdx = allTracks.indexOf(t);
      const row = document.createElement('div');
      row._trackData = t;
      row.className = 'bento-track-row';
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      const canDownload = isDownloadableTrack(t);
      const explicitBadge = showExplicit && t.explicit ? '<span class="bento-explicit-tag">E</span>' : '';
      row.innerHTML = `
        <img class="bento-track-row-img" src="${escapeHtml(getTrackThumb(t, 128, fallbackCover))}" data-orig-src="${escapeHtml(getTrackArt(t, fallbackCover))}" data-fallback-src="${escapeHtml(fallbackCover || DEFAULT_ART)}" alt="${escapeHtml(t.title || '')}" width="46" height="46" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
        <div class="bento-track-row-meta">
          <div class="bento-track-row-title">${escapeHtml(t.title || 'Tanpa Judul')}${explicitBadge}</div>
          <div class="bento-track-row-artist">${getSourceBadgeHtml(t)}<span>${escapeHtml(t.artist || '')}</span></div>
        </div>
        <span class="bento-track-row-dur">${Logic.formatDuration(t.duration || 0)}</span>
        <div class="bento-track-row-actions">
          ${canDownload ? `<button type="button" class="bento-icon-btn bento-track-dl-btn" aria-label="Unduh ${escapeHtml(t.title || 'lagu')}" title="Unduh lagu">${ICONS.download}</button>` : ''}
          <button type="button" class="bento-icon-btn bento-track-play-btn" aria-label="Putar ${escapeHtml(t.title || 'lagu')}" title="Putar">${ICONS.play}</button>
        </div>
      `;
      const playThis = () => playBentoTrack(t, allTracks, origIdx >= 0 ? origIdx : 0);
      const dlBtn = row.querySelector('.bento-track-dl-btn');
      if (dlBtn) {
        dlBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openTrackDownload(t);
        });
      }
      row.addEventListener('pointerenter', () => scheduleHoverPrewarm(t));
      row.addEventListener('click', playThis);
      row.addEventListener('contextmenu', (e) => openTrackMenu(e, t, row, origIdx));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          playThis();
        }
      });
      frag.appendChild(row);
    });
    tracksEl.innerHTML = '';
    tracksEl.appendChild(frag);
  }

  function openUserPlaylist(pl) {
    if (!pl) return;
    setActivePlaylistContext({
      id: pl.id || pl.name || 'user_pl',
      name: pl.name || 'Playlist',
      kind: 'user',
      tracks: Array.isArray(pl.tracks) ? pl.tracks : []
    }, true);
    // Prefer native Riff #view-playlist-detail (cover, metadata, 6-col table, source badges, full context menu)
    if (pl.id && typeof window.openPlaylistDetail === 'function') {
      if (window.state && Array.isArray(window.state.playlists) && !window.state.playlists.some((p) => p && p.id === pl.id)) {
        window.state.playlists.push(pl);
      }
      window.openPlaylistDetail(pl.id);
      const nativePlView = document.getElementById('view-playlist-detail');
      if (nativePlView) {
        nativePlView.classList.add('active');
        if (bentoState.view !== 'native-detail') {
          bentoState.returnView = bentoState.view || 'home';
        }
        bentoState.view = 'native-detail';
        document.querySelectorAll('.bento-view').forEach((v) => {
          v.classList.toggle('active', v.id === 'view-native-detail');
        });
        decorateNativeTrackRowBadges(nativePlView);
      }
      return;
    }

    const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
    const cover = getPlaylistCover(pl);
    const panel = dom['bento-collection-panel'];
    const tracksEl = dom['bento-col-tracks'];
    if (!panel || !tracksEl) return;
    bentoState.activeCollection = { kind: 'user-playlist', item: pl, tracks };
    if (dom['bento-col-cover']) dom['bento-col-cover'].src = cover;
    if (dom['bento-col-kicker']) dom['bento-col-kicker'].textContent = pl.importedPlatform ? `PLAYLIST ${String(pl.importedPlatform).toUpperCase()}` : 'PLAYLIST KAMU';
    if (dom['bento-col-title']) dom['bento-col-title'].textContent = pl.name || 'Playlist';
    if (dom['bento-col-sub']) dom['bento-col-sub'].textContent = `${tracks.length} lagu`;
    if (dom['bento-col-save']) dom['bento-col-save'].style.display = 'none';
    if (dom['bento-col-filter']) dom['bento-col-filter'].value = '';
    renderCollectionTracksFiltered(tracksEl, tracks, cover, '');
    panel.classList.add('is-open');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderUserPlaylistsInto(container, target) {
    if (!container) return;
    const playlists = getUserPlaylists();
    if (!playlists.length) {
      container.innerHTML = `
        <div class="bento-user-playlists-empty" style="grid-column:1 / -1;">
          <span>Belum ada playlist.</span>
          <button type="button" class="bento-action-btn bento-empty-import-btn">Impor Spotify</button>
        </div>
      `;
      const btn = container.querySelector('.bento-empty-import-btn');
      if (btn) btn.addEventListener('click', openSpotifyImportTrigger);
      return;
    }

    const frag = document.createDocumentFragment();
    playlists.forEach((pl) => {
      const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
      const cover = getPlaylistCover(pl);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bento-media-card';
      card.dataset.playlistId = pl.id || '';
      const sourceText = pl.importedPlatform
        ? `Impor ${pl.importedPlatform.charAt(0).toUpperCase() + pl.importedPlatform.slice(1)}`
        : 'Playlist NESS';
      card.innerHTML = `
        <div class="bento-media-cover-wrap">
          <img src="${escapeHtml(cover)}" alt="${escapeHtml(pl.name || 'Playlist')}" loading="lazy" referrerpolicy="no-referrer" />
          <span class="bento-media-play-fab" aria-hidden="true">${ICONS.play}</span>
        </div>
        <div class="bento-media-title">${escapeHtml(pl.name || 'Playlist')}</div>
        <div class="bento-media-sub">${escapeHtml(sourceText)}</div>
        <div class="bento-media-meta">${tracks.length} lagu</div>
      `;
      const playFab = card.querySelector('.bento-media-play-fab');
      if (playFab) {
        playFab.addEventListener('click', (e) => {
          e.stopPropagation();
          const activeCtx = window.state && window.state.activePlaybackContext;
          const isThisActive = Boolean(activeCtx && activeCtx.type === 'playlist' && String(activeCtx.id) === String(pl.id || ''));
          if (isThisActive && typeof window.togglePlayPause === 'function') {
            window.togglePlayPause();
            return;
          }
          if (tracks.length > 0) {
            bentoState.activePlaylistCtx = { id: pl.id, name: pl.name, cover, tracks };
            if (window.state) {
              window.state.currentPlaylistId = pl.id;
              window.state.activePlaylistName = pl.name;
            }
            const startIdx = (window.state && window.state.isShuffle)
              ? Math.floor(Math.random() * tracks.length)
              : 0;
            playBentoTrack(tracks[startIdx], tracks, startIdx, 'playlist', pl.name || 'Playlist');
          } else {
            openUserPlaylist(pl, target);
          }
        });
      }
      card.addEventListener('click', () => openUserPlaylist(pl, target));
      card.addEventListener('contextmenu', (e) => {
        if (typeof window.openPlaylistInAppMenu === 'function' && pl.id) {
          window.openPlaylistInAppMenu(e, pl.id);
        }
      });
      frag.appendChild(card);
    });
    container.innerHTML = '';
    container.appendChild(frag);
    bindPlaylistGridDragReorder(container);
  }

  function bindPlaylistGridDragReorder(container) {
    if (!container || container.dataset.dragBound === '1') return;
    container.dataset.dragBound = '1';
    container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.bento-media-play-fab, button.bento-empty-import-btn')) return;
      const card = e.target.closest('.bento-media-card[data-playlist-id]');
      if (!card || !container.contains(card)) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let targetCard = null;
      let insertAfter = false;
      let suppressClick = false;

      const clearMarkers = () => {
        container.querySelectorAll('.bento-media-card').forEach((c) => {
          c.classList.remove('is-dragging-row', 'is-drop-before', 'is-drop-after');
        });
      };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) > 9) {
          dragging = true;
          suppressClick = true;
          card.classList.add('is-dragging-row');
        }
        if (!dragging) return;
        const elAt = document.elementFromPoint(ev.clientX, ev.clientY);
        const over = elAt && elAt.closest ? elAt.closest('.bento-media-card[data-playlist-id]') : null;
        clearMarkers();
        card.classList.add('is-dragging-row');
        if (over && over !== card && container.contains(over)) {
          const rect = over.getBoundingClientRect();
          insertAfter = ev.clientX > rect.left + rect.width / 2;
          targetCard = over;
          over.classList.add(insertAfter ? 'is-drop-after' : 'is-drop-before');
        } else {
          targetCard = null;
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        clearMarkers();
        if (suppressClick) {
          const cancelClick = (cev) => {
            cev.stopImmediatePropagation();
            cev.preventDefault();
          };
          container.addEventListener('click', cancelClick, { capture: true, once: true });
          setTimeout(() => container.removeEventListener('click', cancelClick, true), 120);
        }
        if (dragging && targetCard) {
          const fromId = card.dataset.playlistId;
          const toId = targetCard.dataset.playlistId;
          const playlists = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : null;
          if (playlists && fromId && toId && fromId !== toId) {
            const fromIdx = playlists.findIndex((p) => String(p.id) === String(fromId));
            let toIdx = playlists.findIndex((p) => String(p.id) === String(toId));
            if (fromIdx >= 0 && toIdx >= 0) {
              if (insertAfter) toIdx += 1;
              const [moved] = playlists.splice(fromIdx, 1);
              if (fromIdx < toIdx) toIdx--;
              playlists.splice(Math.max(0, Math.min(playlists.length, toIdx)), 0, moved);
              try { localStorage.setItem('devsize_playlists', JSON.stringify(playlists)); } catch (_) {}
              renderUserPlaylists();
              if (typeof window.renderPlaylistsList === 'function') window.renderPlaylistsList();
            }
          }
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  function renderUserPlaylists() {
    renderUserPlaylistsInto(dom['bento-user-playlists-grid'], 'home');
    renderUserPlaylistsInto(dom['bento-lib-playlists-grid'], 'library');
    renderAlbumMarquee(bentoState.catalogTracks);
    syncCollectionPlaybackUI();
  }

  // ==========================================================================
  // Search, Library, Queue, and 10-Band EQ Views
  // ==========================================================================
  function savePlaylistToUserLibrary(name, tracks, cover, platformName) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    let created = null;
    if (typeof window.createPlaylist === 'function') {
      created = window.createPlaylist(name || 'Playlist Impor', tracks, cover || '', {
        importedPlatform: platformName || 'spotify',
        skipOpen: true
      });
    } else {
      const existing = getUserPlaylists();
      created = {
        id: 'pl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        name: name || 'Playlist Impor',
        cover: cover || '',
        importedPlatform: platformName || 'spotify',
        importedAt: Date.now(),
        tracks
      };
      existing.push(created);
      if (window.state) window.state.playlists = existing;
      try { localStorage.setItem('devsize_playlists', JSON.stringify(existing)); } catch (_) {}
    }
    tracks.slice(0, 6).forEach((t) => recordTasteSignal('playlist_add', t));
    bentoState.sessionHasInteracted = true;
    renderUserPlaylists();
    scheduleAdaptiveWallRefresh(false);
    return created;
  }

  function renderLocalPlaylistMatches(qLower) {
    const playlists = getUserPlaylists();
    const matchedPlaylists = [];
    const matchedTracks = [];
    const seen = new Set();

    playlists.forEach((pl) => {
      const plName = String(pl.name || '');
      const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
      if (plName.toLowerCase().includes(qLower)) {
        matchedPlaylists.push(pl);
      }
      tracks.forEach((t) => {
        const hay = `${t.title || ''} ${t.artist || ''}`.toLowerCase();
        if (hay.includes(qLower)) {
          const k = trackKey(t);
          if (!seen.has(k)) {
            seen.add(k);
            matchedTracks.push({ track: t, playlist: pl });
          }
        }
      });
    });

    if (!matchedPlaylists.length && !matchedTracks.length) return null;
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '16px';

    if (matchedPlaylists.length) {
      const h = document.createElement('div');
      h.className = 'bento-search-subhead';
      h.textContent = `Playlist Kamu (${matchedPlaylists.length})`;
      wrap.appendChild(h);

      const grid = document.createElement('div');
      grid.className = 'bento-media-grid';
      matchedPlaylists.slice(0, 5).forEach((pl) => {
        const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'bento-media-card';
        card.innerHTML = `
          <div class="bento-media-cover-wrap">
            <img src="${escapeHtml(getPlaylistCover(pl))}" alt="${escapeHtml(pl.name)}" loading="lazy" referrerpolicy="no-referrer" />
            <span class="bento-media-play-fab" aria-hidden="true">${ICONS.play}</span>
          </div>
          <div class="bento-media-title">${escapeHtml(pl.name || 'Playlist')}</div>
          <div class="bento-media-sub">${pl.importedPlatform ? `Impor ${escapeHtml(pl.importedPlatform)}` : 'Playlist Kamu'}</div>
          <div class="bento-media-meta">${tracks.length} lagu</div>
        `;
        card.addEventListener('click', () => {
          openUserPlaylist(pl);
        });
        grid.appendChild(card);
      });
      wrap.appendChild(grid);
    }

    if (matchedTracks.length) {
      const h = document.createElement('div');
      h.className = 'bento-search-subhead';
      h.textContent = `Lagu di Playlist Kamu (${matchedTracks.length})`;
      wrap.appendChild(h);

      const listEl = document.createElement('div');
      listEl.className = 'bento-track-list';
      renderTrackList(listEl, matchedTracks.slice(0, 8).map((m) => m.track));
      wrap.appendChild(listEl);
    }

    return wrap;
  }

  async function openSearchPlaylistPreview(pl, inheritedSeq = null) {
    const slot = dom['bento-search-local-slot'] || dom['bento-search-results'];
    const nativeSearchEl = document.getElementById('search-results-container');
    if (!slot || !pl || !pl.url) return;
    const seq = Number.isInteger(inheritedSeq) ? inheritedSeq : ++bentoState.searchSeq;
    if (nativeSearchEl) nativeSearchEl.classList.add('hidden', 'view-hidden');
    if (dom['bento-search-status']) {
      dom['bento-search-status'].style.display = 'block';
      dom['bento-search-status'].textContent = `Memuat playlist...`;
    }
    try {
      const isSpotifyUrl = /open\.spotify\.com\/playlist\/|spotify:playlist:/i.test(pl.url);
      const endpoint = isSpotifyUrl
        ? `/api/spotify-import?url=${encodeURIComponent(pl.url)}`
        : `/api/playlist-import?url=${encodeURIComponent(pl.url)}`;
      const res = await fetch(await apiUrl(endpoint));
      const data = await res.json();
      if (seq !== bentoState.searchSeq) return;
      const tracks = Array.isArray(data && data.tracks) ? data.tracks : [];
      const name = (data && data.name) || pl.title || 'Playlist Spotify';
      const cover = (data && data.cover) || pl.cover || pl.thumbnail || DEFAULT_ART;

      slot.innerHTML = '';
      const banner = document.createElement('div');
      banner.className = 'bento-search-playlist-banner';
      banner.innerHTML = `
        <img src="${escapeHtml(cover)}" data-fallback-src="${DEFAULT_ART}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer" />
        <div style="flex:1;min-width:160px;">
          <div class="bento-artist-kicker">${isSpotifyUrl ? 'SPOTIFY' : 'PLAYLIST'}</div>
          <div style="font-family:var(--bento-font-display);font-size:18px;font-weight:700;color:#fff;">${escapeHtml(name)}</div>
          <div style="font-size:12.5px;color:rgba(255,255,255,0.72);">${tracks.length} lagu</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="bento-action-btn" id="bento-sp-preview-play">Putar Semua</button>
          <button type="button" class="bento-action-btn" id="bento-sp-preview-save">Simpan &amp; Buka</button>
        </div>
      `;
      slot.appendChild(banner);

      const playAllBtn = banner.querySelector('#bento-sp-preview-play');
      if (playAllBtn) {
        playAllBtn.addEventListener('click', () => {
          if (tracks.length > 0) playBentoTrack(tracks[0], tracks, 0);
        });
      }
      const saveBtn = banner.querySelector('#bento-sp-preview-save');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const saved = savePlaylistToUserLibrary(name, tracks, cover, isSpotifyUrl ? 'spotify' : 'online');
          if (saved) {
            saveBtn.textContent = 'Tersimpan';
            saveBtn.disabled = true;
            openUserPlaylist(saved);
          }
        });
      }

      const listEl = document.createElement('div');
      listEl.className = 'bento-track-list';
      renderTrackList(listEl, tracks.slice(0, 150), 'Playlist kosong.', cover);
      slot.appendChild(listEl);

      if (dom['bento-search-status']) {
        dom['bento-search-status'].style.display = 'none';
      }
    } catch (_) {
      if (seq !== bentoState.searchSeq) return;
      if (dom['bento-search-status']) {
        dom['bento-search-status'].style.display = 'block';
        dom['bento-search-status'].textContent = 'Gagal memuat playlist.';
      }
    }
  }

  async function openSpotifyEntityPreview(rawUrl, inheritedSeq = null) {
    const slot = dom['bento-search-local-slot'] || dom['bento-search-results'];
    const nativeSearchEl = document.getElementById('search-results-container');
    if (!slot || !rawUrl) return;
    const seq = Number.isInteger(inheritedSeq) ? inheritedSeq : ++bentoState.searchSeq;
    if (nativeSearchEl) nativeSearchEl.classList.add('hidden', 'view-hidden');
    if (dom['bento-search-status']) {
      dom['bento-search-status'].style.display = 'block';
      dom['bento-search-status'].textContent = 'Memuat dari Spotify...';
    }
    try {
      const isPlaylistUrl = /open\.spotify\.com\/(?:embed\/)?playlist\/|^spotify:playlist:/i.test(rawUrl);
      const endpoint = isPlaylistUrl
        ? `/api/spotify-import?url=${encodeURIComponent(rawUrl)}`
        : `/api/spotify-embed-entity?url=${encodeURIComponent(rawUrl)}`;
      const res = await fetch(await apiUrl(endpoint));
      const data = await res.json();
      if (seq !== bentoState.searchSeq) return;
      const rawTracks = Array.isArray(data && data.tracks) ? data.tracks : [];
      const tracks = rawTracks.map((t) => ({ ...t, platform: t.platform || 'spotify', source: t.source || 'spotify' }));
      if (!data || !data.success || tracks.length === 0) {
        if (dom['bento-search-status']) dom['bento-search-status'].textContent = (data && data.error) ? data.error : 'Tautan Spotify tidak dapat dibaca.';
        return;
      }
      const name = data.name || (isPlaylistUrl ? 'Spotify Playlist' : 'Spotify');
      const cover = data.cover || DEFAULT_ART;
      const kind = isPlaylistUrl ? 'playlist' : (data.kind || 'album');
      const kindLabel = kind === 'track' ? 'SPOTIFY TRACK' : (kind === 'playlist' ? 'SPOTIFY PLAYLIST' : 'SPOTIFY ALBUM');
      slot.innerHTML = '';
      const banner = document.createElement('div');
      banner.className = 'bento-search-playlist-banner';
      banner.innerHTML = `
        <img src="${escapeHtml(cover)}" data-fallback-src="${DEFAULT_ART}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer" />
        <div style="flex:1;min-width:160px;">
          <div class="bento-artist-kicker">${kindLabel}</div>
          <div style="font-family:var(--bento-font-display);font-size:18px;font-weight:700;color:#fff;">${escapeHtml(name)}</div>
          <div style="font-size:12.5px;color:rgba(255,255,255,0.72);">${escapeHtml(data.artist || '')}${tracks.length > 1 ? ` · ${tracks.length} lagu` : ''}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="bento-action-btn" id="bento-sp-entity-play">${kind === 'track' ? 'Putar' : 'Putar Semua'}</button>
          ${tracks.length > 1 ? '<button type="button" class="bento-action-btn" id="bento-sp-entity-save">Simpan &amp; Buka</button>' : ''}
        </div>
      `;
      slot.appendChild(banner);
      const playBtn = banner.querySelector('#bento-sp-entity-play');
      if (playBtn) playBtn.addEventListener('click', () => playBentoTrack(tracks[0], tracks, 0));
      const saveBtn = banner.querySelector('#bento-sp-entity-save');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const saved = savePlaylistToUserLibrary(name, tracks, cover, 'spotify');
          if (saved) {
            saveBtn.textContent = 'Tersimpan';
            saveBtn.disabled = true;
            openUserPlaylist(saved);
          }
        });
      }
      const listEl = document.createElement('div');
      listEl.className = 'bento-track-list';
      renderTrackList(listEl, tracks.slice(0, 150), 'Tidak ada lagu.', cover);
      slot.appendChild(listEl);
      if (dom['bento-search-status']) dom['bento-search-status'].style.display = 'none';
    } catch (_) {
      if (seq !== bentoState.searchSeq) return;
      if (dom['bento-search-status']) {
        dom['bento-search-status'].style.display = 'block';
        dom['bento-search-status'].textContent = 'Gagal memuat tautan Spotify.';
      }
    }
  }

  async function ensureSpotifyConnectAction(slot) {
    const chipsBar = document.getElementById('search-filter-chips');
    const existingBtn = document.getElementById('bento-connect-spotify-inline');
    if (bentoState.searchPlatform !== 'spotify') {
      if (existingBtn) existingBtn.remove();
      return;
    }
    try {
      const res = await fetch(await apiUrl('/api/spotify-status'));
      const data = await res.json();
      bentoState.spotifyConnected = Boolean(data && data.connected);
    } catch (_) {
      bentoState.spotifyConnected = false;
    }
    if (bentoState.spotifyConnected) {
      if (existingBtn) existingBtn.remove();
      return;
    }
    if (existingBtn) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bento-action-btn bento-spotify-connect-btn';
    btn.id = 'bento-connect-spotify-inline';
    btn.style.marginLeft = 'auto';
    btn.innerHTML = `${SOURCE_BADGE_META.spotify.svg}<span>Hubungkan Spotify</span>`;
    btn.addEventListener('click', () => openSpotifyImportTrigger('login'));
    if (chipsBar) {
      chipsBar.appendChild(btn);
    } else if (slot) {
      slot.appendChild(btn);
    }
  }

  // ==========================================================================
  // Live Online Search Autocomplete & Instant Song Suggestions (Zero Enter)
  // ==========================================================================
  function detectSuggestRegion() {
    const reg = String(bentoState.feedRegion || '').toLowerCase();
    if (reg === 'id' || reg === 'jp' || reg === 'kr') return reg;
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (/Jakarta|Makassar|Jayapura|Pontianak/i.test(tz)) return 'id';
      const lang = String(navigator.language || '').toLowerCase();
      if (lang.startsWith('id')) return 'id';
    } catch (_) {}
    return 'us';
  }

  function saveRecentSearchQuery(q) {
    const clean = String(q || '').trim();
    if (!clean || clean.length < 2 || /^(?:https?:\/\/|open\.spotify\.com\/|spotify:)/i.test(clean)) return;
    bentoState.recentSearches = [
      clean,
      ...bentoState.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())
    ].slice(0, 12);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(bentoState.recentSearches));
    } catch (_) {}
  }

  function formatQueryCompletionHtml(suggestionText, typedQuery) {
    const text = String(suggestionText || '');
    const q = String(typedQuery || '').trim();
    if (!q) return escapeHtml(text);
    const lowText = text.toLowerCase();
    const lowQ = q.toLowerCase();
    const idx = lowText.indexOf(lowQ);
    if (idx < 0) return `<strong>${escapeHtml(text)}</strong>`;
    const before = text.slice(0, idx);
    const match = text.slice(idx, idx + q.length);
    const after = text.slice(idx + q.length);
    // Google / Spotify style: prefix typed stays regular, predicted continuation is bold
    return `${before ? `<strong>${escapeHtml(before)}</strong>` : ''}<span class="bento-sug-typed">${escapeHtml(match)}</span>${after ? `<strong>${escapeHtml(after)}</strong>` : ''}`;
  }

  function formatTrackHighlightHtml(titleText, typedQuery) {
    const text = String(titleText || '');
    const q = String(typedQuery || '').trim();
    if (!q) return escapeHtml(text);
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return escapeHtml(text);
    return `${escapeHtml(text.slice(0, idx))}<mark class="bento-sug-mark">${escapeHtml(text.slice(idx, idx + q.length))}</mark>${escapeHtml(text.slice(idx + q.length))}`;
  }

  function closeSearchSuggest() {
    clearTimeout(bentoState.suggestTimer);
    if (bentoState.suggestAbort) {
      try { bentoState.suggestAbort.abort(); } catch (_) {}
      bentoState.suggestAbort = null;
    }
    bentoState.suggestOpen = false;
    bentoState.suggestActiveIdx = -1;
    bentoState.suggestItems = [];
    const panel = dom['bento-search-suggest'];
    if (panel) {
      panel.hidden = true;
      panel.classList.remove('is-open');
    }
    if (dom['bento-search-input']) {
      dom['bento-search-input'].setAttribute('aria-expanded', 'false');
    }
  }

  function syncSearchClearButton() {
    const btn = dom['bento-search-clear'];
    const inp = dom['bento-search-input'];
    if (!btn || !inp) return;
    btn.hidden = !inp.value.trim();
  }

  function updateSearchSuggestHighlight(nextIdx) {
    const panel = dom['bento-search-suggest'];
    if (!panel) return;
    const items = bentoState.suggestItems || [];
    if (items.length === 0) {
      bentoState.suggestActiveIdx = -1;
      return;
    }
    const clamped = ((nextIdx % items.length) + items.length) % items.length;
    bentoState.suggestActiveIdx = clamped;
    panel.querySelectorAll('[data-sug-idx]').forEach((el) => {
      const isAct = Number(el.dataset.sugIdx) === clamped;
      el.classList.toggle('is-highlighted', isAct);
      el.setAttribute('aria-selected', String(isAct));
      if (isAct && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function activateSearchSuggestItem(idx) {
    const entry = (bentoState.suggestItems || [])[idx];
    if (!entry) return false;
    const inp = dom['bento-search-input'];
    if (entry.kind === 'query' || entry.kind === 'all') {
      const targetQ = entry.query || '';
      if (inp) inp.value = targetQ;
      syncSearchClearButton();
      closeSearchSuggest();
      performSearch(targetQ);
      return true;
    }
    if (entry.kind === 'artist') {
      const name = entry.artist?.name || '';
      closeSearchSuggest();
      if (name && typeof window.openArtistProfile === 'function') {
        window.openArtistProfile(name);
      } else if (name) {
        if (inp) inp.value = name;
        syncSearchClearButton();
        performSearch(name);
      }
      return true;
    }
    if (entry.kind === 'track' && entry.track) {
      if (inp) inp.value = `${entry.track.title}${entry.track.artist ? ` - ${entry.track.artist}` : ''}`;
      syncSearchClearButton();
      saveRecentSearchQuery(entry.track.title);
      recordTasteSignal('search_select', entry.track);
      closeSearchSuggest();
      // Play ONLY the selected track cleanly as search context (so Next plays similar recommendations, not unrelated search dropdown items)
      playBentoTrack(entry.track, [entry.track], 0, 'search', 'Hasil Pencarian');
      return true;
    }
    return false;
  }

  function renderSearchSuggestPanel(data, query, isLoading = false) {
    const panel = dom['bento-search-suggest'];
    if (!panel) return;
    const q = String(query || '').trim();
    if (!q) {
      closeSearchSuggest();
      return;
    }

    const queries = Array.isArray(data?.queries) ? data.queries : [];
    const artists = Array.isArray(data?.artists) ? data.artists : [];
    const tracks = Array.isArray(data?.tracks) ? data.tracks : [];

    // Local recent search prefix matches (shown instantly while online fetch resolves)
    const qLow = q.toLowerCase();
    const recentMatches = bentoState.recentSearches
      .filter((r) => r.toLowerCase().includes(qLow) && !queries.some((sq) => sq.toLowerCase() === r.toLowerCase()))
      .slice(0, 2);
    const mergedQueries = [...recentMatches.map((text) => ({ text, isRecent: true })), ...queries.map((text) => ({ text, isRecent: false }))].slice(0, 6);

    const hasAnything = mergedQueries.length > 0 || artists.length > 0 || tracks.length > 0;
    if (!hasAnything && !isLoading) {
      closeSearchSuggest();
      return;
    }

    const flatItems = [];
    const registerItem = (spec) => {
      const idx = flatItems.length;
      flatItems.push(spec);
      return idx;
    };

    const hasLeft = mergedQueries.length > 0;
    const hasRight = artists.length > 0 || tracks.length > 0;

    let leftHtml = '';
    if (hasLeft) {
      const rowsHtml = mergedQueries.map((item) => {
        const idx = registerItem({ kind: 'query', query: item.text });
        return `
          <button type="button" class="bento-sug-query-row" role="option" aria-selected="false" data-sug-idx="${idx}">
            <span class="bento-sug-ico" aria-hidden="true">${item.isRecent ? ICONS.clock : ICONS.search}</span>
            <span class="bento-sug-query-text">${formatQueryCompletionHtml(item.text, q)}</span>
            <span class="bento-sug-fill-hint" aria-hidden="true">↗</span>
          </button>
        `;
      }).join('');
      leftHtml = `
        <div class="bento-sug-col bento-sug-col-queries">
          <div class="bento-sug-heading">Saran Pencarian</div>
          <div class="bento-sug-list">${rowsHtml}</div>
        </div>
      `;
    }

    let rightHtml = '';
    if (hasRight) {
      const artistHtml = artists.map((art) => {
        const idx = registerItem({ kind: 'artist', artist: art });
        const imgSrc = art.cover || DEFAULT_ART;
        return `
          <button type="button" class="bento-sug-entity-row is-artist" role="option" aria-selected="false" data-sug-idx="${idx}">
            <img class="bento-sug-art is-round" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(art.name)}" decoding="async" referrerpolicy="no-referrer" />
            <div class="bento-sug-meta">
              <div class="bento-sug-title">${formatTrackHighlightHtml(art.name, q)}</div>
              <div class="bento-sug-sub">${escapeHtml(art.subtitle || 'Artis')}</div>
            </div>
            <span class="bento-sug-tag">Artis</span>
          </button>
        `;
      }).join('');

      const trackHtml = tracks.map((tr, tIdx) => {
        const idx = registerItem({ kind: 'track', track: tr, trackPool: tracks, trackIdx: tIdx });
        const imgSrc = getTrackArt(tr);
        const durLabel = tr.duration > 0 ? Logic.formatDuration(tr.duration) : '';
        const metaExtra = [tr.artist || 'Artis', tr.plays || ''].filter(Boolean).join(' · ');
        return `
          <button type="button" class="bento-sug-entity-row" role="option" aria-selected="false" data-sug-idx="${idx}">
            <div class="bento-sug-art-wrap">
              <img class="bento-sug-art" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(tr.title)}" decoding="async" referrerpolicy="no-referrer" />
              <span class="bento-sug-play-overlay" aria-hidden="true">${ICONS.play}</span>
            </div>
            <div class="bento-sug-meta">
              <div class="bento-sug-title">${formatTrackHighlightHtml(tr.title, q)}</div>
              <div class="bento-sug-sub">${getSourceBadgeHtml(tr)}<span>${escapeHtml(metaExtra)}</span></div>
            </div>
            ${durLabel ? `<span class="bento-sug-dur">${durLabel}</span>` : ''}
          </button>
        `;
      }).join('');

      rightHtml = `
        <div class="bento-sug-col bento-sug-col-tracks">
          <div class="bento-sug-heading">Lagu &amp; Artis Langsung</div>
          <div class="bento-sug-list">${artistHtml}${trackHtml}</div>
        </div>
      `;
    } else if (isLoading) {
      rightHtml = `
        <div class="bento-sug-col bento-sug-col-tracks">
          <div class="bento-sug-heading">Lagu &amp; Artis Langsung</div>
          <div class="bento-sug-loading">Mencari saran lagu untuk "${escapeHtml(q)}"...</div>
        </div>
      `;
    }

    const footerIdx = registerItem({ kind: 'all', query: q });
    const bodyGridClass = (hasLeft && (hasRight || isLoading)) ? 'bento-sug-grid is-split' : 'bento-sug-grid';

    panel.innerHTML = `
      <div class="${bodyGridClass}">
        ${leftHtml}
        ${rightHtml}
      </div>
      <div class="bento-sug-footer">
        <button type="button" class="bento-sug-all-btn" role="option" aria-selected="false" data-sug-idx="${footerIdx}">
          <span>Lihat semua hasil untuk <strong>"${escapeHtml(q)}"</strong></span>
          <kbd class="bento-sug-kbd">Enter</kbd>
        </button>
      </div>
    `;

    panel.querySelectorAll('[data-sug-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.sugIdx);
      btn.addEventListener('pointerenter', () => {
        bentoState.suggestActiveIdx = idx;
        panel.querySelectorAll('[data-sug-idx]').forEach((el) => {
          const isAct = Number(el.dataset.sugIdx) === idx;
          el.classList.toggle('is-highlighted', isAct);
          el.setAttribute('aria-selected', String(isAct));
        });
        const item = bentoState.suggestItems[idx];
        if (item && item.kind === 'track' && item.track) {
          scheduleHoverPrewarm(item.track);
        }
      });
      // Use mousedown/pointerdown so clicks execute reliably before any input blur
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        activateSearchSuggestItem(idx);
      });
    });

    bentoState.suggestItems = flatItems;
    bentoState.suggestActiveIdx = -1;
    bentoState.suggestOpen = true;
    panel.hidden = false;
    panel.classList.add('is-open');
    if (dom['bento-search-input']) {
      dom['bento-search-input'].setAttribute('aria-expanded', 'true');
    }
  }

  function scheduleSearchSuggest(rawQuery, immediate = false) {
    const q = String(rawQuery || '').trim();
    bentoState.suggestQuery = q;
    clearTimeout(bentoState.suggestTimer);
    if (!q || /^(?:https?:\/\/|open\.spotify\.com\/|spotify:)/i.test(q)) {
      closeSearchSuggest();
      return;
    }

    const delayMs = immediate ? 20 : (q.length === 1 ? 170 : 120);
    bentoState.suggestTimer = setTimeout(async () => {
      if (bentoState.suggestAbort) {
        try { bentoState.suggestAbort.abort(); } catch (_) {}
      }
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      bentoState.suggestAbort = controller;
      const reqSeq = ++bentoState.suggestSeq;

      // Render instant placeholder / recent matches if dropdown isn't already showing results
      if (!bentoState.suggestOpen) {
        renderSearchSuggestPanel({ queries: [], artists: [], tracks: [] }, q, true);
      }

      try {
        const plat = bentoState.searchPlatform || 'rifflibrary';
        const reg = detectSuggestRegion();
        const url = await apiUrl(`/api/search-suggest?q=${encodeURIComponent(q)}&platform=${encodeURIComponent(plat)}&region=${encodeURIComponent(reg)}`);
        const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
        if (reqSeq !== bentoState.suggestSeq) return;
        if (!res.ok) return;
        const data = await res.json();
        if (reqSeq !== bentoState.suggestSeq) return;
        const curInputVal = dom['bento-search-input'] ? dom['bento-search-input'].value.trim() : '';
        if (curInputVal.toLowerCase() !== q.toLowerCase()) return;
        bentoState.suggestLastPayload = data;
        renderSearchSuggestPanel(data, q, false);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (reqSeq === bentoState.suggestSeq && !bentoState.suggestItems.length) {
          closeSearchSuggest();
        }
      }
    }, delayMs);
  }

  async function performSearch(query) {
    const q = String(query || '').trim();
    if (!q) return;
    closeSearchSuggest();
    saveRecentSearchQuery(q);
    syncSearchClearButton();
    const seq = ++bentoState.searchSeq;

    // Direct Spotify album, playlist, or track link pasted into Search box
    if (/^(?:https?:\/\/)?open\.spotify\.com\/(?:embed\/)?(?:album|track|playlist)\/[a-zA-Z0-9]{22}/i.test(q)) {
      await openSpotifyEntityPreview(q, seq);
      return;
    }

    // Direct Spotify/YouTube/SoundCloud playlist link pasted into Search box
    if (/^(?:https?:\/\/)?(?:open\.spotify\.com\/playlist\/|spotify:playlist:|(?:www\.|music\.)?youtube\.com\/playlist\?|soundcloud\.com\/.+\/sets\/)/i.test(q)) {
      await openSearchPlaylistPreview({ url: q, title: 'Playlist' }, seq);
      return;
    }

    if (dom['bento-search-status']) dom['bento-search-status'].style.display = 'none';

    const localSlot = dom['bento-search-local-slot'];
    if (localSlot) {
      localSlot.innerHTML = '';
      const localBlock = renderLocalPlaylistMatches(q.toLowerCase());
      if (localBlock) localSlot.appendChild(localBlock);
    }
    ensureSpotifyConnectAction(localSlot);

    // Trigger native Riff search engine so #search-results-container renders Top Result, Songs, Artists, Albums, Playlists, and full context menu
    const nativeInput = document.getElementById('search-input');
    const nativeBtn = document.getElementById('search-icon-btn');
    const nativeResults = document.getElementById('search-results-container');

    if (nativeInput && nativeBtn) {
      const plat = bentoState.searchPlatform || 'rifflibrary';
      if (plat === 'rifflibrary') {
        localStorage.setItem('riff_library_enabled', '1');
        if (window.state) window.state.platform = 'ytmusic';
      } else {
        localStorage.setItem('riff_library_enabled', '0');
        if (plat === 'youtube') localStorage.setItem('riff_show_yt_platform', '1');
        if (window.state) window.state.platform = plat;
      }
      if (nativeResults) nativeResults.classList.remove('hidden', 'view-hidden');
      nativeInput.value = q;
      nativeBtn.click();
      return;
    }

    // Fallback path if native search input is unavailable
    try {
      const res = await fetch(await apiUrl(`/api/search?q=${encodeURIComponent(q)}&platform=${encodeURIComponent(bentoState.searchPlatform || 'rifflibrary')}&limit=18`));
      const data = await res.json();
      if (seq !== bentoState.searchSeq) return;
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];
      bentoState.searchResults = tracks;
      const container = dom['bento-search-results'];
      if (container) {
        container.style.display = '';
        renderTrackList(container, tracks);
      }
    } catch (_) {}
  }

  function renderTrackList(container, tracks, emptyMsg = 'Belum ada lagu di daftar ini.', fallbackCover = DEFAULT_ART) {
    if (!container) return;
    if (!tracks || tracks.length === 0) {
      container.innerHTML = `<div class="bento-greeting-sub" style="padding:18px 4px;">${escapeHtml(emptyMsg)}</div>`;
      return;
    }
    const activeKey = trackKey(bentoState.activeTrack);
    const frag = document.createDocumentFragment();
    tracks.forEach((track, idx) => {
      const row = document.createElement('div');
      row._trackData = track;
      row.className = 'bento-track-row' + (trackKey(track) === activeKey ? ' is-active' : '');
      row.dataset.offlineKey = track.id ? String(track.id) : `${String(track.artist || '').trim().toLowerCase()}::${String(track.title || '').trim().toLowerCase()}`;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      const canDownload = isDownloadableTrack(track);
      const showExplicit = localStorage.getItem('riff_show_explicit') !== '0';
      const explicitBadge = showExplicit && track.explicit ? '<span class="bento-explicit-tag">E</span>' : '';
      const resolvedFallback = fallbackCover || DEFAULT_ART;
      row.innerHTML = `
        <img class="bento-track-row-img" src="${escapeHtml(getTrackThumb(track, 128, resolvedFallback))}" data-orig-src="${escapeHtml(getTrackArt(track, resolvedFallback))}" data-fallback-src="${escapeHtml(resolvedFallback)}" alt="${escapeHtml(track.title || '')}" width="46" height="46" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
        <div class="bento-track-row-meta">
          <div class="bento-track-row-title">${escapeHtml(track.title || 'Tanpa Judul')}${explicitBadge}</div>
          <div class="bento-track-row-artist">${getSourceBadgeHtml(track)}<span>${escapeHtml(track.artist || 'Artis')}</span></div>
        </div>
        <span class="bento-track-row-dur">${Logic.formatDuration(track.duration || 0)}</span>
        <div class="bento-track-row-actions">
          ${canDownload ? `<button type="button" class="bento-icon-btn bento-track-dl-btn" aria-label="Unduh ${escapeHtml(track.title || 'lagu')}" title="Unduh lagu">${ICONS.download}</button>` : ''}
          <button type="button" class="bento-icon-btn bento-track-play-btn" aria-label="Putar ${escapeHtml(track.title || 'lagu')}" title="Putar">${ICONS.play}</button>
        </div>
      `;
      const playThis = () => playBentoTrack(track, tracks, idx);
      const dlBtn = row.querySelector('.bento-track-dl-btn');
      if (dlBtn) {
        dlBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openTrackDownload(track);
        });
      }
      row.addEventListener('pointerenter', () => scheduleHoverPrewarm(track));
      row.addEventListener('click', playThis);
      row.addEventListener('contextmenu', (e) => openTrackMenu(e, track, row, idx));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          playThis();
        }
      });
      frag.appendChild(row);
    });
    container.innerHTML = '';
    container.appendChild(frag);
    if (window.NessOffline && typeof window.NessOffline.refreshStatusForTracks === 'function') {
      window.NessOffline.refreshStatusForTracks(tracks);
    }
  }

  function renderLikedView() {
    const seen = new Set();
    const merged = [];
    const pushUnique = (t) => {
      if (!t || (!t.title && !t.id)) return;
      const k = trackKey(t);
      if (seen.has(k)) return;
      seen.add(k);
      merged.push(t);
    };
    bentoState.likedTracks.forEach(pushUnique);
    if (window.state && Array.isArray(window.state.favorites)) {
      window.state.favorites.forEach(pushUnique);
    }
    if (window.state && Array.isArray(window.state.localTracks)) {
      window.state.localTracks.forEach(pushUnique);
    }
    renderTrackList(
      dom['bento-liked-list'],
      merged,
      'Belum ada lagu favorit atau audio lokal. Klik ikon hati atau tombol Import Audio Lokal.'
    );
  }

  // Provide Taste-Engine / Discovery fallback recommendations strictly AFTER a playlist finishes
  window.nessGetAutoplayFallback = function nessGetAutoplayFallback(curTrack) {
    const curK = trackKey(curTrack);
    const pool = [
      ...(Array.isArray(bentoState.adaptiveSuggestions) ? bentoState.adaptiveSuggestions : []),
      ...(Array.isArray(bentoState.catalogTracks) ? bentoState.catalogTracks : []),
      ...getColdStartPool()
    ];
    const seen = new Set(curK ? [curK] : []);
    const existingQ = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : [];
    existingQ.forEach((t) => { if (t) seen.add(trackKey(t)); });
    const filtered = [];
    for (const item of pool) {
      if (!item || !item.title || item.platform === 'local') continue;
      const k = trackKey(item);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      filtered.push({ ...item, _isAutoplay: true });
      if (filtered.length >= 12) break;
    }
    return filtered;
  };

  function buildQueueRowEl(track, displayIdx, opts = {}) {
    const row = document.createElement('div');
    row._trackData = track;
    row.className = 'bento-track-row' + (opts.isNowPlaying ? ' is-playing' : '');
    if (opts.draggable && Number.isInteger(opts.realIdx)) {
      row.dataset.realIdx = String(opts.realIdx);
      row.dataset.queueDraggable = '1';
    }
    const fullArt = getTrackArt(track);
    const thumbArt = getTrackThumb(track, 128);
    const badgeText = opts.badge || (track.platform === 'local' ? 'Lokal' : (track._isAutoplay ? 'Rekomendasi' : ''));
    row.innerHTML = `
      ${opts.draggable ? '<button type="button" class="bento-drag-handle" title="Seret untuk ubah urutan" aria-label="Seret untuk ubah urutan">⋮⋮</button>' : ''}
      <span class="bento-track-row-num">${opts.isNowPlaying ? '▶' : displayIdx}</span>
      <img class="bento-track-row-img" src="${escapeHtml(thumbArt)}" data-orig-src="${escapeHtml(fullArt)}" data-fallback-src="${escapeHtml(DEFAULT_ART)}" alt="${escapeHtml(track.title || '')}" width="46" height="46" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
      <div class="bento-track-row-meta">
        <div class="bento-track-row-title">${escapeHtml(track.title || 'Tanpa Judul')}${badgeText ? ` <span class="bento-queue-tag">${escapeHtml(badgeText)}</span>` : ''}</div>
        <div class="bento-track-row-artist">${getSourceBadgeHtml(track)}<span>${escapeHtml(track.artist || 'Artis')}</span></div>
      </div>
      <span class="bento-track-row-dur">${track.duration ? Logic.formatDuration(track.duration) : ''}</span>
      ${opts.removable ? '<button type="button" class="bento-queue-rm-btn" title="Hapus dari antrean" aria-label="Hapus dari antrean">✕</button>' : ''}
    `;
    const playTarget = () => {
      if (typeof opts.onPlay === 'function') opts.onPlay();
    };
    row.addEventListener('click', (e) => {
      if (e.target && e.target.closest('.bento-queue-rm-btn, .bento-drag-handle, .ness-source-inline')) return;
      playTarget();
    });
    const rmBtn = row.querySelector('.bento-queue-rm-btn');
    if (rmBtn && typeof opts.onRemove === 'function') {
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        opts.onRemove();
      });
    }
    return row;
  }

  function bindQueueDragReorder(container) {
    if (!container || container.dataset.queueDragBound === '1') return;
    container.dataset.queueDragBound = '1';
    container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const handle = e.target.closest('.bento-drag-handle');
      const row = e.target.closest('.bento-track-row[data-queue-draggable="1"]');
      if (!row || !handle || !container.contains(row)) return;
      e.preventDefault();
      const fromRealIdx = parseInt(row.dataset.realIdx, 10);
      if (!Number.isInteger(fromRealIdx)) return;

      let targetRow = null;
      let insertAfter = false;
      row.classList.add('is-dragging-row');

      const clearMarkers = () => {
        container.querySelectorAll('.bento-track-row[data-queue-draggable="1"]').forEach((r) => {
          r.classList.remove('is-drop-before', 'is-drop-after');
        });
      };

      const onMove = (ev) => {
        const elAt = document.elementFromPoint(ev.clientX, ev.clientY);
        const over = elAt && elAt.closest ? elAt.closest('.bento-track-row[data-queue-draggable="1"]') : null;
        clearMarkers();
        if (over && over !== row && container.contains(over)) {
          const rect = over.getBoundingClientRect();
          insertAfter = ev.clientY > rect.top + rect.height / 2;
          targetRow = over;
          over.classList.add(insertAfter ? 'is-drop-after' : 'is-drop-before');
        } else {
          targetRow = null;
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        row.classList.remove('is-dragging-row');
        clearMarkers();
        if (targetRow) {
          const rawToIdx = parseInt(targetRow.dataset.realIdx, 10);
          const q = window.state && Array.isArray(window.state.queue) ? window.state.queue : null;
          if (q && Number.isInteger(rawToIdx) && rawToIdx !== fromRealIdx && q[fromRealIdx]) {
            let destIdx = insertAfter ? rawToIdx + 1 : rawToIdx;
            const [moved] = q.splice(fromRealIdx, 1);
            if (fromRealIdx < destIdx) destIdx--;
            q.splice(Math.max(0, Math.min(q.length, destIdx)), 0, moved);
            if (typeof window.notifyQueueUpdated === 'function') window.notifyQueueUpdated();
            else renderQueueView();
          }
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  function renderQueueView() {
    const container = dom['bento-queue-list'];
    if (!container) return;

    const tabsWrap = document.getElementById('bento-queue-tabs');
    if (tabsWrap && !tabsWrap._bound) {
      tabsWrap._bound = true;
      tabsWrap.querySelectorAll('.bento-queue-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          bentoState.queueTab = btn.dataset.queueTab || 'queue';
          tabsWrap.querySelectorAll('.bento-queue-tab').forEach((b) => {
            const active = (b.dataset.queueTab || 'queue') === bentoState.queueTab;
            b.classList.toggle('active', active);
            b.setAttribute('aria-selected', String(active));
          });
          renderQueueView();
        });
      });
    }

    const activeTab = bentoState.queueTab || 'queue';
    const subEl = document.getElementById('bento-queue-subtitle');
    container.innerHTML = '';

    if (activeTab === 'history') {
      const hist = getMergedPlayHistory();
      if (subEl) subEl.textContent = `Riwayat lagu yang pernah kamu putar (${hist.length} lagu)`;
      if (!hist.length) {
        container.innerHTML = '<div class="bento-user-playlists-empty"><span>Belum ada riwayat pemutaran.</span></div>';
        return;
      }
      const frag = document.createDocumentFragment();
      hist.slice(0, 80).forEach((track, i) => {
        frag.appendChild(buildQueueRowEl(track, i + 1, {
          onPlay: () => playBentoTrack(track, hist, i, 'history', 'Riwayat')
        }));
      });
      container.appendChild(frag);
      return;
    }

    // Tab: Live Playback Queue (100% synced 1:1 with window.state.queue & window.state.queueIndex!)
    const liveQueue = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : [];
    const liveIdx = (window.state && Number.isInteger(window.state.queueIndex)) ? window.state.queueIndex : -1;
    const nowTrack = (liveIdx >= 0 && liveQueue[liveIdx]) ? liveQueue[liveIdx] : (bentoState.activeTrack || (window.state && window.state.currentTrack));
    const sourceLabel = (window.state && window.state.queueSourceLabel) || (bentoState.activePlaylistCtx && bentoState.activePlaylistCtx.name ? `Playlist · ${bentoState.activePlaylistCtx.name}` : 'Antrean Putar');
    const isShuf = Boolean(window.state ? window.state.isShuffle : bentoState.isShuffle);
    const repMode = (window.state && window.state.repeatMode) || bentoState.repeatMode || 'off';
    const modeNote = `${isShuf ? 'Acak Aktif' : 'Berurutan'}${repMode === 'one' ? ' · Ulangi 1 Lagu' : (repMode === 'all' ? ' · Ulangi Semua' : '')}`;
    if (subEl) subEl.textContent = `${sourceLabel} · ${modeNote}`;

    if (!nowTrack && liveQueue.length === 0) {
      container.innerHTML = '<div class="bento-user-playlists-empty"><span>Antrean kosong. Putar lagu atau playlist untuk mengisi antrean.</span></div>';
      return;
    }

    const frag = document.createDocumentFragment();

    if (nowTrack) {
      const hNow = document.createElement('div');
      hNow.className = 'bento-queue-sec-title';
      hNow.textContent = 'Sedang Diputar';
      frag.appendChild(hNow);
      frag.appendChild(buildQueueRowEl(nowTrack, 1, {
        isNowPlaying: true,
        badge: sourceLabel,
        onPlay: () => handleTogglePlay()
      }));
    }

    const upcomingEntries = [];
    for (let i = Math.max(0, liveIdx + 1); i < liveQueue.length; i++) {
      if (liveQueue[i]) upcomingEntries.push({ track: liveQueue[i], realIdx: i });
    }
    const primaryNext = upcomingEntries.filter((e) => !e.track._isAutoplay);
    const recNext = upcomingEntries.filter((e) => e.track._isAutoplay);

    const clearBtn = document.getElementById('bento-btn-clear-queue');
    if (clearBtn) {
      if (!clearBtn._bound) {
        clearBtn._bound = true;
        clearBtn.addEventListener('click', () => {
          if (window.state && Array.isArray(window.state.queue)) {
            const curIdx = Number.isInteger(window.state.queueIndex) ? window.state.queueIndex : -1;
            window.state.queue.splice(Math.max(0, curIdx + 1));
            if (typeof window.notifyQueueUpdated === 'function') window.notifyQueueUpdated();
            else renderQueueView();
            if (typeof window.showToast === 'function') window.showToast('Antrean berikutnya dibersihkan', 'info');
          }
        });
      }
      clearBtn.style.display = (activeTab === 'queue' && upcomingEntries.length > 0) ? 'inline-flex' : 'none';
    }

    if (primaryNext.length > 0) {
      const hNext = document.createElement('div');
      hNext.className = 'bento-queue-sec-title';
      hNext.textContent = `Berikutnya dari ${sourceLabel} (${primaryNext.length} lagu)`;
      frag.appendChild(hNext);
      const maxVisibleQueue = 50;
      primaryNext.slice(0, maxVisibleQueue).forEach((entry, n) => {
        frag.appendChild(buildQueueRowEl(entry.track, n + 1, {
          removable: true,
          draggable: true,
          realIdx: entry.realIdx,
          badge: entry.track._isManualQueue ? 'Diputar Berikutnya' : '',
          onPlay: () => {
            if (typeof window.playTrack === 'function') {
              window.state.queueIndex = entry.realIdx;
              window.playTrack(entry.track, window.state.queue, entry.realIdx, 'queue');
              syncGlobalActiveTrackNow();
              renderQueueView();
            } else {
              playBentoTrack(entry.track, liveQueue, entry.realIdx, 'queue', sourceLabel);
            }
          },
          onRemove: () => {
            if (window.state && Array.isArray(window.state.queue)) {
              window.state.queue.splice(entry.realIdx, 1);
              if (typeof window.notifyQueueUpdated === 'function') window.notifyQueueUpdated();
              else renderQueueView();
            }
          }
        }));
      });
      if (primaryNext.length > maxVisibleQueue) {
        const moreEl = document.createElement('div');
        moreEl.className = 'bento-queue-sec-empty';
        moreEl.textContent = `+ ${primaryNext.length - maxVisibleQueue} lagu lainnya siap diputar dalam antrean`;
        frag.appendChild(moreEl);
      }
    }

    if (recNext.length > 0) {
      const hRec = document.createElement('div');
      hRec.className = 'bento-queue-sec-title';
      hRec.textContent = `Rekomendasi Otomatis Setelah Antrean Habis (${recNext.length} lagu)`;
      frag.appendChild(hRec);
      recNext.slice(0, 20).forEach((entry, n) => {
        frag.appendChild(buildQueueRowEl(entry.track, n + 1, {
          removable: true,
          draggable: true,
          realIdx: entry.realIdx,
          badge: 'Rekomendasi',
          onPlay: () => {
            if (typeof window.playTrack === 'function') {
              window.state.queueIndex = entry.realIdx;
              window.playTrack(entry.track, window.state.queue, entry.realIdx, 'queue');
              syncGlobalActiveTrackNow();
              renderQueueView();
            }
          },
          onRemove: () => {
            if (window.state && Array.isArray(window.state.queue)) {
              window.state.queue.splice(entry.realIdx, 1);
              if (typeof window.notifyQueueUpdated === 'function') window.notifyQueueUpdated();
              else renderQueueView();
            }
          }
        }));
      });
    }

    if (primaryNext.length === 0 && recNext.length === 0) {
      const emptyNext = document.createElement('div');
      emptyNext.className = 'bento-queue-sec-empty';
      emptyNext.textContent = 'Lagu rekomendasi serupa akan otomatis disiapkan saat lagu hampir selesai.';
      frag.appendChild(emptyNext);
    }

    container.appendChild(frag);
    bindQueueDragReorder(container);
  }
  window.syncNessQueueUI = () => {
    syncGlobalActiveTrackNow();
    if (bentoState.view === 'queue') renderQueueView();
  };

  function mountEqSliders() {
    const container = dom['bento-eq-sliders'];
    if (!container) return;
    const labels = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    container.innerHTML = '';
    labels.forEach((lbl, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'bento-eq-band';
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '-12';
      slider.max = '12';
      slider.step = '1';
      slider.value = String(bentoState.eqBands[idx] || 0);
      slider.setAttribute('aria-label', `Equalizer ${lbl} Hz`);
      slider.addEventListener('input', () => {
        bentoState.eqBands[idx] = Number(slider.value);
        applyAudioEngineSettings();
      });
      const caption = document.createElement('span');
      caption.textContent = lbl;
      wrap.appendChild(slider);
      wrap.appendChild(caption);
      container.appendChild(wrap);
    });
  }

  function persistAudioSettingsNow(settings, activePresetId) {
    if (localStorage.getItem('riff_persist_sound_settings') !== '1') return;
    try {
      localStorage.setItem('riff_audio_settings', JSON.stringify(settings));
      localStorage.setItem('riff_active_preset', activePresetId || '');
    } catch (_) {}
  }

  function fixLegacySlowedDefault() {
    // One-time migration for profiles initialized from legacy defaults.json (p_slowed 0.82x)
    const MIGRATION_KEY = 'ness_fix_slowed_default_v1';
    if (localStorage.getItem(MIGRATION_KEY) === '1') return;
    try {
      const s = window.state && window.state.audioSettings;
      const presetId = (window.state && window.state.activePresetId) || localStorage.getItem('riff_active_preset') || '';
      const isLegacySlowed = Boolean(
        s &&
        presetId === 'p_slowed' &&
        Math.abs((s.speedPitch ?? 1) - 0.82) < 0.01 &&
        Number(s.reverb) === 65 &&
        Number(s.echo) === 15
      );
      if (isLegacySlowed) {
        const clean = {
          speed: 1.0,
          speedPitch: 1.0,
          pitch: 0,
          reverb: 0,
          distortion: 0,
          volume: 1.0,
          echo: 0,
          eq: { low: 0, mid: 0, high: 0 },
          eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
        };
        Object.assign(window.state.audioSettings, clean);
        window.state.activePresetId = 'p_default';
        persistAudioSettingsNow(window.state.audioSettings, 'p_default');
        if (typeof window.applyAudioSettings === 'function') {
          window.applyAudioSettings();
        } else if (window.audioEngine && typeof window.audioEngine.setAudioSettings === 'function') {
          window.audioEngine.setAudioSettings(window.state.audioSettings);
          const audio = getAudioEl();
          if (audio && typeof window.audioEngine.applySettings === 'function') {
            window.audioEngine.applySettings(audio);
          }
        }
        if (typeof window.syncSettingsSlidersToState === 'function') window.syncSettingsSlidersToState();
        if (typeof window.renderPresets === 'function') window.renderPresets();
      }
      localStorage.setItem(MIGRATION_KEY, '1');
    } catch (_) {}
  }

  function fixLegacyClippingEqDefault() {
    // One-time repair for profiles where activePresetId was 'p_default' (Flat)
    // yet old uncompensated Bass EQ [7,6,4,2,0,0,1,1,2,2] stayed stuck and clipped every track (+9.2 dB)
    const MIGRATION_KEY = 'ness_fix_clipping_eq_v1';
    if (localStorage.getItem(MIGRATION_KEY) === '1') return;
    try {
      const s = window.state && window.state.audioSettings;
      const presetId = (window.state && window.state.activePresetId) || localStorage.getItem('riff_active_preset') || '';
      const bands = Array.isArray(s && s.eqBands) ? s.eqBands.map((v) => Number(v) || 0) : [];
      const isOldClippingBass = bands.length === 10 &&
        bands[0] === 7 && bands[1] === 6 && bands[2] === 4 && bands[3] === 2 &&
        bands[4] === 0 && bands[5] === 0 && bands[6] === 1 && bands[7] === 1 && bands[8] === 2 && bands[9] === 2;
      if (isOldClippingBass && (!presetId || presetId === 'p_default')) {
        s.eqBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        s.eq = { low: 0, mid: 0, high: 0 };
        s.distortion = 0;
        window.state.activePresetId = 'p_default';
        persistAudioSettingsNow(s, 'p_default');
        if (typeof window.applyAudioSettings === 'function') {
          window.applyAudioSettings();
        } else if (window.audioEngine && typeof window.audioEngine.setAudioSettings === 'function') {
          window.audioEngine.setAudioSettings(s);
        }
        if (typeof window.syncSettingsSlidersToState === 'function') window.syncSettingsSlidersToState();
        if (typeof window.renderPresets === 'function') window.renderPresets();
      }
      localStorage.setItem(MIGRATION_KEY, '1');
    } catch (_) {}
  }

  function syncBentoAudioControlsFromState() {
    const s = window.state && window.state.audioSettings;
    if (!s) return;
    const effSpeed = Math.abs((s.speedPitch ?? 1) - 1) > 0.001
      ? Number(s.speedPitch)
      : (Math.abs((s.speed ?? 1) - 1) > 0.001 ? Number(s.speed) : 1);
    const reverb = Number.isFinite(Number(s.reverb)) ? Number(s.reverb) : 0;
    let hasNonZeroEq = false;
    if (Array.isArray(s.eqBands) && s.eqBands.length === 10) {
      bentoState.eqBands = s.eqBands.map((v) => Number(v) || 0);
      hasNonZeroEq = bentoState.eqBands.some((v) => Math.abs(v) > 0.05);
      const inputs = dom['bento-eq-sliders'] ? dom['bento-eq-sliders'].querySelectorAll('input') : [];
      inputs.forEach((inp, i) => { inp.value = String(bentoState.eqBands[i] || 0); });
    }
    if (dom['bento-speed-slider']) dom['bento-speed-slider'].value = String(effSpeed);
    if (dom['bento-speed-val']) dom['bento-speed-val'].textContent = `${effSpeed.toFixed(2)}x`;
    if (dom['bento-reverb-slider']) dom['bento-reverb-slider'].value = String(reverb);
    if (dom['bento-reverb-val']) dom['bento-reverb-val'].textContent = `${reverb}%`;

    const nativePreset = window.state && window.state.activePresetId;
    let mappedPreset = 'custom';
    if (nativePreset === 'p_slowed') mappedPreset = 'slowed';
    else if (nativePreset === 'p_nightcore') mappedPreset = 'nightcore';
    else if (!hasNonZeroEq && Math.abs(effSpeed - 1) < 0.005 && reverb === 0) mappedPreset = 'flat';
    else if (bentoState.eqPreset && bentoState.eqPreset !== 'flat') mappedPreset = bentoState.eqPreset;
    bentoState.eqPreset = mappedPreset;
    document.querySelectorAll('.bento-preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === mappedPreset);
    });
  }

  function applyAudioEngineSettings(opts = {}) {
    const rawSpeed = dom['bento-speed-slider'] ? Number(dom['bento-speed-slider'].value) : 1;
    const speed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
    const rawReverb = dom['bento-reverb-slider'] ? Number(dom['bento-reverb-slider'].value) : 0;
    const reverb = Number.isFinite(rawReverb) ? rawReverb : 0;
    if (dom['bento-speed-val']) dom['bento-speed-val'].textContent = `${speed.toFixed(2)}x`;
    if (dom['bento-reverb-val']) dom['bento-reverb-val'].textContent = `${reverb}%`;

    const isNormalSpeed = Math.abs(speed - 1) < 0.005;
    const linkPitch = opts.forceSpeedPitch !== undefined
      ? Boolean(opts.forceSpeedPitch)
      : (localStorage.getItem('riff_link_speed_pitch') !== '0');
    const nextSpeed = isNormalSpeed ? 1.0 : (linkPitch ? 1.0 : speed);
    const nextSpeedPitch = isNormalSpeed ? 1.0 : (linkPitch ? speed : 1.0);
    const nextEcho = typeof opts.echo === 'number' ? opts.echo : (isNormalSpeed && reverb === 0 ? 0 : undefined);
    const presetMap = { flat: 'p_default', slowed: 'p_slowed', nightcore: 'p_nightcore' };
    const nextPresetId = Object.prototype.hasOwnProperty.call(presetMap, bentoState.eqPreset)
      ? presetMap[bentoState.eqPreset]
      : null;

    if (window.state && window.state.audioSettings) {
      window.state.audioSettings.speed = nextSpeed;
      window.state.audioSettings.speedPitch = nextSpeedPitch;
      window.state.audioSettings.pitch = 0;
      window.state.audioSettings.reverb = reverb;
      if (nextEcho !== undefined) window.state.audioSettings.echo = nextEcho;
      if (opts.resetFx) {
        window.state.audioSettings.distortion = 0;
        window.state.audioSettings.echo = 0;
        window.state.audioSettings.eq = { low: 0, mid: 0, high: 0 };
      }
      window.state.audioSettings.eqBands = bentoState.eqBands.slice();
      window.state.activePresetId = nextPresetId;
      persistAudioSettingsNow(window.state.audioSettings, nextPresetId);
    }

    if (typeof window.applyAudioSettings === 'function') {
      try {
        window.applyAudioSettings();
        if (typeof window.syncSettingsSlidersToState === 'function') window.syncSettingsSlidersToState();
        if (typeof window.renderPresets === 'function') window.renderPresets();
        return;
      } catch (_) {}
    }

    const audio = getAudioEl();
    if (window.audioEngine && typeof window.audioEngine.setAudioSettings === 'function') {
      try {
        window.audioEngine.setAudioSettings({
          speed: nextSpeed,
          speedPitch: nextSpeedPitch,
          pitch: 0,
          reverb,
          ...(nextEcho !== undefined ? { echo: nextEcho } : {}),
          eqBands: bentoState.eqBands.slice()
        });
        if (audio && typeof window.audioEngine.applySettings === 'function') {
          window.audioEngine.applySettings(audio);
        }
      } catch (_) {}
    }
    if (audio) {
      audio.playbackRate = speed;
      audio.defaultPlaybackRate = speed;
    }
  }

  function applyEqPreset(preset) {
    const presets = {
      flat: { bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], speed: 1, reverb: 0, echo: 0, resetFx: true, forceSpeedPitch: false },
      bass: { bands: [4.5, 3.5, 2, 0.5, 0, 0, 0.5, 1, 1.5, 1], speed: 1, reverb: 0, echo: 0, resetFx: true, forceSpeedPitch: false },
      vocal: { bands: [-1.5, -1, 0, 1, 2.5, 3, 2.5, 1.5, 0.5, 0], speed: 1, reverb: 0, echo: 0, resetFx: true, forceSpeedPitch: false },
      slowed: { bands: [2.5, 2, 1, 0, 0, -0.5, -0.5, 0, 1, 1.5], speed: 0.85, reverb: 48, echo: 12, resetFx: false, forceSpeedPitch: true },
      nightcore: { bands: [1.5, 1, 0, 0, 0.5, 1.5, 2, 2.5, 2.5, 2], speed: 1.25, reverb: 12, echo: 0, resetFx: false, forceSpeedPitch: true }
    };
    const cfg = presets[preset] || presets.flat;
    bentoState.eqPreset = preset;
    bentoState.eqBands = cfg.bands.slice();
    const inputs = dom['bento-eq-sliders'] ? dom['bento-eq-sliders'].querySelectorAll('input') : [];
    inputs.forEach((inp, i) => { inp.value = String(cfg.bands[i] || 0); });
    if (dom['bento-speed-slider']) dom['bento-speed-slider'].value = String(cfg.speed);
    if (dom['bento-reverb-slider']) dom['bento-reverb-slider'].value = String(cfg.reverb);
    document.querySelectorAll('.bento-preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
    });
    applyAudioEngineSettings({ echo: cfg.echo, resetFx: cfg.resetFx, forceSpeedPitch: cfg.forceSpeedPitch });
  }

  // ==========================================================================
  // Wire All Interactive Controls & Audio Events
  // ==========================================================================
  function bindEvents() {
    // Left Rail navigation
    document.querySelectorAll('.bento-rail-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    if (dom['bento-logo-btn']) {
      dom['bento-logo-btn'].addEventListener('click', () => switchView('home'));
    }

    // Hero, Bottom Bar & Dynamic Island playback controls
    const bindCleanClick = (el, fn) => {
      if (!el) return;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        fn(e);
      });
    };
    [dom['hero-btn-play'], dom['bottom-btn-play'], dom['di-btn-play']].forEach((b) => bindCleanClick(b, handleTogglePlay));
    [dom['hero-btn-next'], dom['bottom-btn-next'], dom['di-btn-next']].forEach((b) => bindCleanClick(b, handleNextTrack));
    [dom['hero-btn-prev'], dom['bottom-btn-prev'], dom['di-btn-prev']].forEach((b) => bindCleanClick(b, handlePrevTrack));
    [dom['hero-btn-shuffle'], dom['bottom-btn-shuffle'], dom['di-btn-shuffle']].forEach((b) => bindCleanClick(b, toggleShuffle));
    [dom['hero-btn-repeat'], dom['bottom-btn-repeat'], dom['di-btn-repeat']].forEach((b) => bindCleanClick(b, cycleRepeat));
    [dom['bottom-btn-like']].forEach((b) => bindCleanClick(b, toggleLikeActiveTrack));
    bindCleanClick(dom['di-btn-passthrough'], () => setIslandPassthrough(!bentoState.islandPassthrough, true, true));
    const diGhostUnlock = document.getElementById('di-btn-ghost-unlock');
    if (diGhostUnlock) {
      diGhostUnlock.addEventListener('click', (e) => {
        e.stopPropagation();
        setIslandPassthrough(false, true, true);
      });
    }
    if (dom['ness-island-restore-chip']) {
      dom['ness-island-restore-chip'].addEventListener('click', (e) => {
        e.stopPropagation();
        setIslandPassthrough(false, true, true);
      });
    }
    bindCleanClick(dom['di-btn-pip'], openAlwaysOnTopIsland);
    bindCleanClick(dom['di-btn-unpin'], async () => {
      bentoState.islandPinnedAlways = false;
      bentoState.islandDismissed = true;
      setIslandPassthrough(false, true, false);
      if (dom['dynamic-island']) dom['dynamic-island'].classList.remove('is-expanded');
      if (dom['di-btn-pip']) dom['di-btn-pip'].classList.remove('is-active');
      if (window.electronAPI && typeof window.electronAPI.islandSetMode === 'function') {
        await window.electronAPI.islandSetMode({ enabled: false, pinnedAlways: false });
      }
      updateDynamicIslandVisibility();
    });

    // Listen to OS-level passthrough toggle (from global shortcut Alt+Shift+I, tray menu, or OS island button)
    if (window.electronAPI && typeof window.electronAPI.onIslandPassthrough === 'function') {
      window.electronAPI.onIslandPassthrough((enabled) => {
        setIslandPassthrough(Boolean(enabled), false, true);
      });
    }
    // Web-mode fallback shortcut Alt+Shift+I
    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.shiftKey && String(e.key || '').toLowerCase() === 'i') {
        if (!window.electronAPI || window.electronAPI.__isWebShim) {
          e.preventDefault();
          setIslandPassthrough(!bentoState.islandPassthrough, false, true);
        }
      } else if (e.key === 'Escape' && bentoState.devicesPopoverOpen) {
        setDevicesPopoverOpen(false);
      }
    });

    // Motion-reactive crystal refraction on #dynamic-island (pointer angle + stage scroll)
    if (dom['dynamic-island']) {
      dom['dynamic-island'].addEventListener('pointermove', (e) => {
        const r = dom['dynamic-island'].getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const rx = (e.clientX - r.left) / r.width;
        const ry = (e.clientY - r.top) / r.height;
        const deg = Math.round((Math.atan2(ry - 0.5, rx - 0.5) * 180) / Math.PI + 180);
        _diPrismAngle = deg;
        dom['dynamic-island'].style.setProperty('--di-prism-angle', `${deg}deg`);
        dom['dynamic-island'].style.setProperty('--di-prism-x', `${Math.round(rx * 100)}%`);
        dom['dynamic-island'].style.setProperty('--di-prism-y', `${Math.round(ry * 100)}%`);
        dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.44');
      }, { passive: true });
      dom['dynamic-island'].addEventListener('pointerleave', () => {
        dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.30');
      }, { passive: true });
    }
    if (dom['bento-stage']) {
      let scrollPrismRaf = 0;
      dom['bento-stage'].addEventListener('scroll', () => {
        if (scrollPrismRaf || !dom['dynamic-island']) return;
        scrollPrismRaf = requestAnimationFrame(() => {
          scrollPrismRaf = 0;
          const st = dom['bento-stage'] ? dom['bento-stage'].scrollTop : 0;
          const deg = Math.round((132 + st * 0.45) % 360);
          _diPrismAngle = deg;
          dom['dynamic-island'].style.setProperty('--di-prism-angle', `${deg}deg`);
        });
      }, { passive: true });
    }

    // Listen to commands & visibility updates from the OS-level Always-On-Top Dynamic Island window
    if (window.electronAPI && typeof window.electronAPI.onOsIslandVisibility === 'function') {
      window.electronAPI.onOsIslandVisibility((visible) => {
        bentoState.osIslandVisible = Boolean(visible);
        updateDynamicIslandVisibility();
      });
    }
    if (window.electronAPI && typeof window.electronAPI.onIslandCommand === 'function') {
      window.electronAPI.onIslandCommand((cmd) => {
        if (!cmd || !cmd.action) return;
        if (cmd.action === 'unpinned') {
          bentoState.islandPinnedAlways = false;
          bentoState.osIslandVisible = false;
          if (dom['di-btn-pip']) {
            dom['di-btn-pip'].classList.remove('is-active');
            dom['di-btn-pip'].title = 'Pin pulau mengambang selalu di atas semua aplikasi';
            dom['di-btn-pip'].setAttribute('aria-pressed', 'false');
          }
          savePrefs();
          updateDynamicIslandVisibility();
        } else if (cmd.action === 'toggle-play') handleTogglePlay();
        else if (cmd.action === 'prev') handlePrevTrack();
        else if (cmd.action === 'next') handleNextTrack();
        else if (cmd.action === 'like') toggleLikeActiveTrack();
        else if (cmd.action === 'shuffle') toggleShuffle();
        else if (cmd.action === 'repeat') cycleRepeat();
        else if (cmd.action === 'seek' && Number.isFinite(Number(cmd.payload))) {
          seekToRatio(Number(cmd.payload));
        }
      });
    }

    // Wire native Theme Intensity slider directly to live WebGL neon brightness
    const themeIntSlider = document.getElementById('slider-theme-intensity');
    if (themeIntSlider) {
      const onIntChange = () => {
        try { localStorage.setItem('riff_theme_intensity', String(themeIntSlider.value)); } catch (_) {}
        syncNeonIntensityToLiquidBg();
      };
      themeIntSlider.addEventListener('input', onIntChange);
      themeIntSlider.addEventListener('change', onIntChange);
    }

    // Bottom shortcuts & context menus for active track
    if (dom['bottom-btn-download']) {
      dom['bottom-btn-download'].addEventListener('click', () => {
        openTrackDownload(bentoState.activeTrack);
      });
    }
    const heroCardEl = document.querySelector('.bento-hero-card');
    if (heroCardEl) {
      heroCardEl.addEventListener('contextmenu', (e) => {
        if (bentoState.activeTrack) openTrackMenu(e, bentoState.activeTrack, heroCardEl);
      });
    }
    const bottomLeftEl = document.querySelector('.bento-bottom-left');
    if (bottomLeftEl) {
      bottomLeftEl.addEventListener('contextmenu', (e) => {
        if (bentoState.activeTrack) openTrackMenu(e, bentoState.activeTrack, bottomLeftEl);
      });
    }
    if (dom['bottom-btn-devices']) {
      dom['bottom-btn-devices'].addEventListener('click', (e) => {
        e.stopPropagation();
        setDevicesPopoverOpen(!bentoState.devicesPopoverOpen);
      });
    }

    document.addEventListener('pointerdown', (e) => {
      if (!bentoState.devicesPopoverOpen) return;
      const pop = document.getElementById('bento-devices-popover');
      const trig = dom['bottom-btn-devices'];
      if (pop && pop.contains(e.target)) return;
      if (trig && trig.contains(e.target)) return;
      setDevicesPopoverOpen(false);
    });
    if (dom['bento-tab-stats']) {
      dom['bento-tab-stats'].addEventListener('click', () => setRightCardTab('stats', true));
    }
    if (dom['bento-tab-lyrics']) {
      dom['bento-tab-lyrics'].addEventListener('click', () => setRightCardTab('lyrics', true));
    }
    if (dom['bottom-btn-queue']) {
      dom['bottom-btn-queue'].addEventListener('click', () => switchView('queue'));
    }
    if (dom['bottom-btn-eq']) {
      dom['bottom-btn-eq'].addEventListener('click', () => switchView('eq'));
    }
    const openSingOverlay = () => {
      if (!window.NessSingMode) return;
      const track = bentoState.activeTrack || (window.state && window.state.currentTrack) || null;
      if (track) {
        const qualText = dom['hero-stream-source'] ? dom['hero-stream-source'].textContent.trim() : '';
        window.NessSingMode.syncTrack({
          title: track.title || 'Belum Ada Lagu',
          artist: track.artist || '',
          art: getTrackArt(track),
          duration: track.duration || 0,
          qualityLabel: qualText
        });
      }
      window.NessSingMode.syncLyrics(bentoState.lyricsLines || [], bentoState.lyricsHasSync !== false);
      window.NessSingMode.syncActiveIndex(bentoState.activeLyricIdx);
      window.NessSingMode.toggle({
        controller: {
          seekToLyricTime(lyricTimeSec) {
            const audio = getAudioEl();
            if (!audio) return;
            bentoState.lyricsUserScrollUntil = 0;
            const scale = getEffectiveLyricsTimeScale();
            const offset = getEffectiveLyricsOffsetSec();
            const seekTarget = Math.max(0, (lyricTimeSec - offset) / scale);
            audio.currentTime = seekTarget;
            if (audio.paused) handleTogglePlay();
            syncActiveLyricLine(seekTarget, true);
          },
          onSeek(t) {
            syncActiveLyricLine(t, true);
          }
        }
      });
    };
    if (dom['bento-btn-expand-lyrics']) {
      dom['bento-btn-expand-lyrics'].addEventListener('click', openSingOverlay);
    }
    if (dom['bottom-btn-sing']) {
      dom['bottom-btn-sing'].addEventListener('click', openSingOverlay);
    }

    // Artist click -> Open rich Artist Profile view (fallback to Search)
    const openArtistSearch = () => {
      if (!bentoState.activeTrack || (!bentoState.activeTrack.artist && !bentoState.activeTrack.title)) return;
      const cleanPrimaryArtist = extractRealArtistForTrack(bentoState.activeTrack.artist, bentoState.activeTrack.title);
      if (cleanPrimaryArtist && typeof window.openArtistProfile === 'function' && bentoState.activeTrack.platform !== 'local') {
        window.openArtistProfile(cleanPrimaryArtist);
        return;
      }
      switchView('search');
      if (dom['bento-search-input']) {
        dom['bento-search-input'].value = cleanPrimaryArtist || bentoState.activeTrack.artist;
        performSearch(cleanPrimaryArtist || bentoState.activeTrack.artist);
      }
    };
    if (dom['hero-artist']) dom['hero-artist'].addEventListener('click', openArtistSearch);
    if (dom['bento-artist-card']) {
      dom['bento-artist-card'].addEventListener('click', openArtistSearch);
      dom['bento-artist-card'].addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openArtistSearch();
        }
      });
    }

    // Interactive Scrubbers
    function bindScrubber(trackEl) {
      if (!trackEl) return;
      const calcRatio = (clientX) => {
        const rect = trackEl.getBoundingClientRect();
        return rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
      };
      trackEl.addEventListener('pointerdown', (e) => {
        bentoState.isDraggingProgress = true;
        trackEl.classList.add('is-dragging');
        seekToRatio(calcRatio(e.clientX));
        const onMove = (ev) => seekToRatio(calcRatio(ev.clientX));
        const onUp = () => {
          bentoState.isDraggingProgress = false;
          trackEl.classList.remove('is-dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    }
    bindScrubber(dom['hero-progress-track']);
    bindScrubber(dom['bottom-progress-track']);
    bindScrubber(dom['di-scrubber']);

    // Volume & Mute (Synchronized with AudioEngine + Full Gain Protection)
    const applyUserVolume = (volRaw, forceMuted = null) => {
      const vol = Math.max(0, Math.min(1, Number.isFinite(Number(volRaw)) ? Number(volRaw) : 1.0));
      const isMuted = forceMuted !== null ? Boolean(forceMuted) : (vol <= 0.001);
      try { localStorage.setItem('riff_volume', String(vol)); } catch (_) {}
      if (window.state) {
        window.state.volume = vol;
        window.state.isMuted = isMuted;
      }
      if (dom['bottom-volume-slider']) {
        dom['bottom-volume-slider'].value = String(vol);
        dom['bottom-volume-slider'].style.setProperty('--vol-pct', `${isMuted ? 0 : Math.round(vol * 100)}%`);
      }
      const nativeSlider = document.getElementById('volume-slider');
      if (nativeSlider) nativeSlider.value = String(vol);
      if (window.audioEngine && typeof window.audioEngine.setVolume === 'function') {
        try { window.audioEngine.setVolume(vol, isMuted); } catch (_) {}
      }
      const audio = getAudioEl();
      if (audio) {
        const mappedVol = isMuted ? 0 : (vol >= 0.99 ? 1.0 : Math.pow(vol, 1.35));
        audio.volume = mappedVol;
        audio.muted = (window.audioEngine && window.audioEngine.graphInitialized) ? false : isMuted;
      }
      if (dom['bottom-btn-mute']) {
        dom['bottom-btn-mute'].innerHTML = isMuted ? ICONS.volumeMute : ICONS.volume;
      }
    };

    const ensureFullAudioGain = () => {
      const audio = getAudioEl();
      const eng = window.audioEngine;
      const savedVolRaw = parseFloat(localStorage.getItem('riff_volume'));
      const sliderVal = dom['bottom-volume-slider'] ? Number(dom['bottom-volume-slider'].value) : NaN;
      const targetVol = Number.isFinite(sliderVal)
        ? sliderVal
        : (Number.isFinite(savedVolRaw) ? savedVolRaw : 1.0);
      const isMuted = Boolean(window.state && window.state.isMuted) || targetVol <= 0.001;
      if (eng) {
        if (eng.ctx && eng.ctx.state === 'suspended') {
          try { eng.ctx.resume().catch(() => {}); } catch (_) {}
        }
        if (eng.fadeGain && eng.ctx && !isMuted) {
          try {
            if (eng.fadeGain.gain.value < 0.98) {
              eng.fadeGain.gain.cancelScheduledValues(eng.ctx.currentTime);
              eng.fadeGain.gain.setValueAtTime(1.0, eng.ctx.currentTime);
            }
          } catch (_) {}
        }
        if (eng.normGain && eng.ctx && localStorage.getItem('riff_audio_normalize') !== '1') {
          try {
            if (Math.abs(eng.normGain.gain.value - 1.0) > 0.01) {
              eng.normGain.gain.cancelScheduledValues(eng.ctx.currentTime);
              eng.normGain.gain.setValueAtTime(1.0, eng.ctx.currentTime);
            }
          } catch (_) {}
        }
        if (typeof eng.setVolume === 'function') {
          try { eng.setVolume(targetVol, isMuted); } catch (_) {}
        }
      }
      if (audio && !isMuted && targetVol >= 0.99 && audio.volume < 0.99) {
        audio.volume = 1.0;
      }
    };
    bentoState.ensureFullAudioGain = ensureFullAudioGain;

    // Initialize bottom volume slider to saved volume (default 1.0 full loudness!)
    const initialSavedVol = parseFloat(localStorage.getItem('riff_volume'));
    const initialVol = Number.isFinite(initialSavedVol) && initialSavedVol >= 0 && initialSavedVol <= 1 ? initialSavedVol : 1.0;
    applyUserVolume(initialVol, initialVol <= 0.001);

    if (dom['bottom-volume-slider']) {
      dom['bottom-volume-slider'].addEventListener('input', (e) => {
        applyUserVolume(Number(e.target.value), null);
      });
    }
    if (dom['bottom-btn-mute']) {
      dom['bottom-btn-mute'].addEventListener('click', () => {
        const curMuted = Boolean((window.state && window.state.isMuted) || (window.audioEngine && window.audioEngine.isMuted));
        const sliderVal = dom['bottom-volume-slider'] ? Number(dom['bottom-volume-slider'].value) : 1.0;
        if (curMuted) {
          applyUserVolume(sliderVal > 0.01 ? sliderVal : 1.0, false);
        } else {
          applyUserVolume(sliderVal, true);
        }
      });
    }

    // Search form, live online autocomplete (zero Enter required), keyboard nav & platform tabs
    if (dom['bento-search-form']) {
      dom['bento-search-form'].addEventListener('submit', (e) => {
        e.preventDefault();
        if (bentoState.suggestOpen && bentoState.suggestActiveIdx >= 0) {
          if (activateSearchSuggestItem(bentoState.suggestActiveIdx)) return;
        }
        closeSearchSuggest();
        performSearch(dom['bento-search-input'] ? dom['bento-search-input'].value : '');
      });
    }
    if (dom['bento-search-input']) {
      const inp = dom['bento-search-input'];
      inp.addEventListener('input', () => {
        syncSearchClearButton();
        scheduleSearchSuggest(inp.value, false);
      });
      inp.addEventListener('focus', () => {
        const val = inp.value.trim();
        if (val && !bentoState.suggestOpen) {
          if (bentoState.suggestLastPayload && String(bentoState.suggestLastPayload.query || '').toLowerCase() === val.toLowerCase()) {
            renderSearchSuggestPanel(bentoState.suggestLastPayload, val, false);
          } else {
            scheduleSearchSuggest(val, true);
          }
        }
      });
      inp.addEventListener('keydown', (e) => {
        if (!bentoState.suggestOpen) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = bentoState.suggestActiveIdx < 0 ? 0 : bentoState.suggestActiveIdx + 1;
          updateSearchSuggestHighlight(next);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = bentoState.suggestActiveIdx <= 0 ? (bentoState.suggestItems.length - 1) : bentoState.suggestActiveIdx - 1;
          updateSearchSuggestHighlight(prev);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeSearchSuggest();
        }
      });
    }
    if (dom['bento-search-clear']) {
      dom['bento-search-clear'].addEventListener('click', () => {
        if (dom['bento-search-input']) {
          dom['bento-search-input'].value = '';
          dom['bento-search-input'].focus();
        }
        syncSearchClearButton();
        closeSearchSuggest();
      });
    }
    document.addEventListener('pointerdown', (e) => {
      if (!bentoState.suggestOpen) return;
      const anchor = dom['bento-search-anchor'];
      if (anchor && anchor.contains(e.target)) return;
      closeSearchSuggest();
    });
    document.querySelectorAll('.bento-seg-btn[data-platform]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.platform === bentoState.searchPlatform);
      btn.addEventListener('click', () => {
        bentoState.searchPlatform = btn.dataset.platform;
        savePrefs();
        document.querySelectorAll('.bento-seg-btn[data-platform]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        const q = dom['bento-search-input'] ? dom['bento-search-input'].value.trim() : '';
        if (q) {
          if (bentoState.suggestOpen) scheduleSearchSuggest(q, true);
          else performSearch(q);
        }
      });
    });

    // Recover broken external cover images inside Bento shell so tracks never leave blank squares
    const bentoRootEl = document.getElementById('bento-root');
    if (bentoRootEl) {
      bentoRootEl.addEventListener('error', (e) => {
        const img = e.target;
        if (!img || img.tagName !== 'IMG') return;
        const stage = Number(img.dataset.bentoFallbackStage || '0');
        const customFallback = img.dataset.fallbackSrc || '';
        if (stage === 0 && customFallback && customFallback !== DEFAULT_ART) {
          img.dataset.bentoFallbackStage = '1';
          img.src = customFallback;
        } else if (stage < 2) {
          img.dataset.bentoFallbackStage = '2';
          img.src = DEFAULT_ART;
        }
      }, true);
    }

    // Frameless Electron window controls (Minimize, Maximize/Restore, Close)
    const winControlsWrap = document.getElementById('bento-win-controls');
    const btnWinMin = document.getElementById('bento-win-min');
    const btnWinMax = document.getElementById('bento-win-max');
    const btnWinClose = document.getElementById('bento-win-close');
    if (winControlsWrap && (!window.electronAPI || typeof window.electronAPI.minimizeWindow !== 'function')) {
      winControlsWrap.style.display = 'none';
    } else {
      if (btnWinMin) btnWinMin.addEventListener('click', () => window.electronAPI.minimizeWindow());
      if (btnWinMax) btnWinMax.addEventListener('click', () => window.electronAPI.maximizeWindow());
      if (btnWinClose) btnWinClose.addEventListener('click', () => window.electronAPI.closeWindow());
    }

    // Quick import & collection preview buttons
    if (dom['bento-home-import-spotify']) {
      dom['bento-home-import-spotify'].addEventListener('click', () => openSpotifyImportTrigger('link'));
    }
    if (dom['bento-lib-import-spotify']) {
      dom['bento-lib-import-spotify'].addEventListener('click', () => openSpotifyImportTrigger('link'));
    }

    // Per-track live lyrics sync offset controls (-0.25s / reset / +0.25s, Shift+click = ±1.0s)
    const adjustLyricsOffset = (delta) => {
      const key = trackKey(bentoState.activeTrack) || bentoState.lyricsTrackKey;
      if (!key) return;
      if (delta === null) {
        bentoState.lyricsAutoOffsetSec = 0;
        saveLyricsOffset(key, 0);
      } else {
        const baseVal = getEffectiveLyricsOffsetSec();
        saveLyricsOffset(key, baseVal + delta);
      }
      const audio = getAudioEl();
      syncActiveLyricLine(audio ? audio.currentTime : 0, true);
    };
    if (dom['bento-lyrics-offset-minus']) {
      dom['bento-lyrics-offset-minus'].addEventListener('click', (e) => adjustLyricsOffset(e.shiftKey ? -1.0 : -0.25));
    }
    if (dom['bento-lyrics-offset-plus']) {
      dom['bento-lyrics-offset-plus'].addEventListener('click', (e) => adjustLyricsOffset(e.shiftKey ? 1.0 : 0.25));
    }
    if (dom['bento-lyrics-offset-val']) {
      dom['bento-lyrics-offset-val'].addEventListener('click', () => adjustLyricsOffset(null));
    }
    if (dom['bento-col-filter']) {
      dom['bento-col-filter'].addEventListener('input', (e) => {
        const col = bentoState.activeCollection;
        if (!col || !Array.isArray(col.tracks)) return;
        const cover = (col.item && (col.item.cover || col.item.thumbnail)) || getPlaylistCover(col.item);
        renderCollectionTracksFiltered(dom['bento-col-tracks'], col.tracks, cover, e.target.value);
      });
    }
    if (dom['bento-col-save']) {
      dom['bento-col-save'].addEventListener('click', () => {
        const col = bentoState.activeCollection;
        if (!col || !Array.isArray(col.tracks) || !col.tracks.length) return;
        const saved = savePlaylistToUserLibrary(
          (col.item && (col.item.title || col.item.name)) || 'Playlist Online',
          col.tracks,
          (col.item && (col.item.cover || col.item.thumbnail)) || '',
          col.kind === 'playlist' ? 'spotify' : 'album'
        );
        if (saved && dom['bento-col-save']) {
          dom['bento-col-save'].textContent = 'Tersimpan';
          dom['bento-col-save'].disabled = true;
        }
      });
    }

    // Bridge #bento-stage scroll events into Riff virtualized track lists & Search infinite scroll
    bindStageVirtualScrollBridge();

    // Auto-refresh Bento user playlists whenever native Riff updates #playlists-list
    const nativePlaylistsEl = document.getElementById('playlists-list');
    if (nativePlaylistsEl && typeof MutationObserver === 'function') {
      let plRefreshTimer = 0;
      const isPillNode = (n) => Boolean(
        n && n.nodeType === 1 && (
          n.classList?.contains('ness-pl-active-pill') ||
          n.classList?.contains('ness-pl-eq') ||
          n.closest?.('.ness-pl-active-pill')
        )
      );
      const plObserver = new MutationObserver((mutations) => {
        const hasRealPlaylistChange = mutations.some((m) => {
          if (m.target && isPillNode(m.target)) return false;
          const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
          if (nodes.length === 0) return false;
          return nodes.some((n) => !isPillNode(n));
        });
        if (!hasRealPlaylistChange) return;
        clearTimeout(plRefreshTimer);
        plRefreshTimer = setTimeout(renderUserPlaylists, 30);
      });
      plObserver.observe(nativePlaylistsEl, { childList: true, subtree: true });
    }

    // Sync native Riff settings edits inside #view-settings directly to Bento UI
    const nativeSettingsEl = document.getElementById('view-settings');
    if (nativeSettingsEl) {
      let settingsSyncTimer = 0;
      const scheduleSync = () => {
        clearTimeout(settingsSyncTimer);
        settingsSyncTimer = setTimeout(syncNativeRiffSettingsToBento, 45);
      };
      nativeSettingsEl.addEventListener('click', (e) => {
        if (!e.target || e.target.closest('.settings-nav-btn')) return;
        if (e.target.closest('button, input, select, label, .toggle-switch, .setting-item')) {
          scheduleSync();
        }
      });
      nativeSettingsEl.addEventListener('input', scheduleSync);
      nativeSettingsEl.addEventListener('change', scheduleSync);
    }

    // Local audio file import
    if (dom['bento-import-local']) {
      dom['bento-import-local'].addEventListener('click', async () => {
        if (!window.electronAPI || !window.electronAPI.pickLocalFiles) return;
        const tracks = await window.electronAPI.pickLocalFiles();
        if (Array.isArray(tracks) && tracks.length > 0) {
          bentoState.likedTracks = [...tracks, ...bentoState.likedTracks];
          tracks.forEach((t) => bentoState.likedIds.add(trackKey(t)));
          saveLiked();
          renderLikedView();
          playBentoTrack(tracks[0], tracks, 0);
        }
      });
    }

    // Audio EQ Controls
    mountEqSliders();
    if (dom['bento-preset-row']) {
      dom['bento-preset-row'].querySelectorAll('.bento-preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => applyEqPreset(btn.dataset.preset));
      });
    }
    if (dom['bento-speed-slider']) {
      dom['bento-speed-slider'].addEventListener('input', () => {
        bentoState.eqPreset = 'custom';
        document.querySelectorAll('.bento-preset-btn').forEach((b) => b.classList.remove('active'));
        applyAudioEngineSettings();
      });
    }
    if (dom['bento-reverb-slider']) {
      dom['bento-reverb-slider'].addEventListener('input', () => {
        bentoState.eqPreset = 'custom';
        document.querySelectorAll('.bento-preset-btn').forEach((b) => b.classList.remove('active'));
        applyAudioEngineSettings();
      });
    }

    // ========================================================================
    // Full Native NESS Settings Modal Wiring
    // ========================================================================
    const syncSettingsModalInputs = () => {
      if (dom['pref-name-input']) dom['pref-name-input'].value = bentoState.userName;
      if (dom['pref-marquee-toggle']) dom['pref-marquee-toggle'].checked = bentoState.marqueeMotion;
      if (dom['pref-island-toggle']) dom['pref-island-toggle'].checked = bentoState.islandAlwaysVisible;
      if (dom['pref-adaptive-bg-toggle']) dom['pref-adaptive-bg-toggle'].checked = bentoState.adaptiveCoverBg;
      if (dom['pref-mesh-motion-toggle']) dom['pref-mesh-motion-toggle'].checked = bentoState.meshMotion;
      if (dom['pref-glass-select']) dom['pref-glass-select'].value = bentoState.glassDensity;
      if (dom['pref-scale-slider']) dom['pref-scale-slider'].value = String(bentoState.uiScale);
      if (dom['pref-scale-val']) dom['pref-scale-val'].textContent = `${bentoState.uiScale}%`;
      if (dom['pref-region-select']) dom['pref-region-select'].value = bentoState.feedRegion;
      if (dom['pref-logo-custom-color']) dom['pref-logo-custom-color'].value = bentoState.logoCustomColor;

      document.querySelectorAll('.bento-mood-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mood === bentoState.mood);
      });
      document.querySelectorAll('.bento-logo-color-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.logoMode === bentoState.logoColorMode);
      });
      updateLiveAudioSpecReadout();
    };
    bentoState.syncSettingsModalInputs = syncSettingsModalInputs;

    const openDrawer = (initialCat = null) => {
      if (!dom['bento-drawer-backdrop']) return;
      document.body.classList.add('ness-settings-open');
      if (window.NessLiquid && typeof window.NessLiquid.setPaused === 'function') {
        window.NessLiquid.setPaused(true);
      }
      if (typeof bentoState.vizSyncFn === 'function') {
        bentoState.vizSyncFn(false);
      }
      if (typeof bentoState.pruneDeadLegacySettings === 'function') {
        try { bentoState.pruneDeadLegacySettings(); } catch (_) {}
      }
      syncSettingsModalInputs();
      dom['bento-drawer-backdrop'].classList.add('is-open');
      dom['bento-drawer-backdrop'].setAttribute('aria-hidden', 'false');
      activateNativeSettingsCategory(initialCat || bentoState.settingsTab || 'interface');
    };

    const closeDrawer = () => {
      if (!dom['bento-drawer-backdrop']) return;
      dom['bento-drawer-backdrop'].classList.remove('is-open');
      dom['bento-drawer-backdrop'].setAttribute('aria-hidden', 'true');
      const nativeSettings = document.getElementById('view-settings');
      if (nativeSettings) nativeSettings.classList.remove('modal-open');
      document.body.classList.remove('ness-settings-open');
      if (window.NessLiquid && typeof window.NessLiquid.setPaused === 'function') {
        window.NessLiquid.setPaused(!bentoState.meshMotion);
      }
      if (typeof bentoState.vizSyncFn === 'function') {
        bentoState.vizSyncFn(true);
      }
    };

    if (dom['bento-open-personalize']) dom['bento-open-personalize'].addEventListener('click', () => openDrawer('theme'));
    if (dom['bento-rail-settings']) dom['bento-rail-settings'].addEventListener('click', () => openDrawer('interface'));
    if (dom['bento-close-drawer']) dom['bento-close-drawer'].addEventListener('click', closeDrawer);
    if (dom['bento-drawer-backdrop']) {
      dom['bento-drawer-backdrop'].addEventListener('click', (e) => {
        if (e.target === dom['bento-drawer-backdrop']) closeDrawer();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dom['bento-drawer-backdrop'] && dom['bento-drawer-backdrop'].classList.contains('is-open')) {
        closeDrawer();
      }
    });

    // Injected NESS Dashboard Interface controls
    if (dom['pref-name-input']) {
      dom['pref-name-input'].addEventListener('input', (e) => {
        bentoState.userName = e.target.value.trim() || 'NESS';
        savePrefs();
        updateGreetingAndClock();
        const navAccName = document.getElementById('settings-nav-account-name');
        if (navAccName) navAccName.textContent = bentoState.userName;
      });
    }
    document.querySelectorAll('.bento-logo-color-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        bentoState.logoColorMode = btn.dataset.logoMode;
        document.querySelectorAll('.bento-logo-color-btn').forEach((b) => b.classList.toggle('active', b === btn));
        savePrefs();
        applyLogoColor();
      });
    });
    if (dom['pref-logo-custom-color']) {
      dom['pref-logo-custom-color'].addEventListener('input', (e) => {
        bentoState.logoCustomColor = e.target.value;
        bentoState.logoColorMode = 'custom';
        document.querySelectorAll('.bento-logo-color-btn').forEach((b) => b.classList.remove('active'));
        savePrefs();
        applyLogoColor();
      });
    }
    if (dom['pref-scale-slider']) {
      dom['pref-scale-slider'].addEventListener('input', (e) => {
        bentoState.uiScale = Number(e.target.value) || 100;
        if (dom['pref-scale-val']) dom['pref-scale-val'].textContent = `${bentoState.uiScale}%`;
        savePrefs();
        applyPreferencesToDom();
      });
    }
    if (dom['pref-region-select']) {
      dom['pref-region-select'].addEventListener('change', (e) => {
        bentoState.feedRegion = e.target.value;
        savePrefs();
        syncRegionButtons();
        loadHomeFeed(true);
      });
    }
    if (dom['pref-marquee-toggle']) {
      dom['pref-marquee-toggle'].addEventListener('change', (e) => {
        bentoState.marqueeMotion = e.target.checked;
        savePrefs();
        applyPreferencesToDom();
      });
    }
    if (dom['pref-island-toggle']) {
      dom['pref-island-toggle'].addEventListener('change', (e) => {
        bentoState.islandAlwaysVisible = e.target.checked;
        if (bentoState.islandAlwaysVisible) bentoState.islandDismissed = false;
        savePrefs();
        applyPreferencesToDom();
        if (window.electronAPI && typeof window.electronAPI.islandSetMode === 'function') {
          window.electronAPI.islandSetMode({
            enabled: bentoState.islandAlwaysVisible,
            pinnedAlways: bentoState.islandAlwaysVisible ? bentoState.islandPinnedAlways : false
          });
        }
      });
    }

    // Injected NESS Flowing Gradient & Glass controls
    document.querySelectorAll('.bento-mood-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        bentoState.mood = btn.dataset.mood;
        bentoState.adaptiveCoverBg = false;
        try {
          localStorage.setItem('ness_bento_adaptive_bg', 'false');
          localStorage.setItem('ness_theme_color_source_v1', 'preset');
          localStorage.setItem('ness_last_locked_color_source_v1', 'preset');
          if (window.state && window.state.themeMode === 'auto') {
            const targetMode = document.body.classList.contains('theme-light') ? 'light' : 'dark';
            window.state.themeMode = targetMode;
            localStorage.setItem('riff_theme_mode', targetMode);
            document.querySelectorAll('.theme-mode-btn[data-theme-mode]').forEach((b) => {
              b.classList.toggle('active', b.dataset.themeMode === targetMode);
            });
          }
        } catch (_) {}
        if (dom['pref-adaptive-bg-toggle']) dom['pref-adaptive-bg-toggle'].checked = false;
        document.querySelectorAll('.bento-mood-btn').forEach((b) => b.classList.toggle('active', b === btn));
        savePrefs();
        applyPreferencesToDom();
      });
    });
    if (dom['pref-adaptive-bg-toggle']) {
      dom['pref-adaptive-bg-toggle'].addEventListener('change', (e) => {
        const nextAdaptive = Boolean(e.target.checked);
        bentoState.adaptiveCoverBg = nextAdaptive;
        try {
          localStorage.setItem('ness_bento_adaptive_bg', nextAdaptive ? 'true' : 'false');
          if (nextAdaptive) {
            const curSrc = localStorage.getItem('ness_theme_color_source_v1');
            if (curSrc && curSrc !== 'cover') localStorage.setItem('ness_last_locked_color_source_v1', curSrc);
            localStorage.setItem('ness_theme_color_source_v1', 'cover');
            if (window.state) {
              window.state.themeMode = 'auto';
              localStorage.setItem('riff_theme_mode', 'auto');
            }
          } else {
            const curSrc = localStorage.getItem('ness_theme_color_source_v1');
            if (curSrc === 'cover') {
              const prevLocked = localStorage.getItem('ness_last_locked_color_source_v1') || 'preset';
              localStorage.setItem('ness_theme_color_source_v1', prevLocked);
            }
            if (window.state && window.state.themeMode === 'auto') {
              const targetMode = document.body.classList.contains('theme-light') ? 'light' : 'dark';
              window.state.themeMode = targetMode;
              localStorage.setItem('riff_theme_mode', targetMode);
            }
          }
          document.querySelectorAll('.theme-mode-btn[data-theme-mode]').forEach((b) => {
            const modeVal = (window.state && window.state.themeMode) || (nextAdaptive ? 'auto' : 'dark');
            b.classList.toggle('active', b.dataset.themeMode === modeVal);
          });
        } catch (_) {}
        savePrefs();
        reapplyActiveTheme();
      });
    }
    if (dom['pref-mesh-motion-toggle']) {
      dom['pref-mesh-motion-toggle'].addEventListener('change', (e) => {
        bentoState.meshMotion = e.target.checked;
        savePrefs();
        applyPreferencesToDom();
      });
    }
    if (dom['pref-glass-select']) {
      dom['pref-glass-select'].addEventListener('change', (e) => {
        bentoState.glassDensity = e.target.value;
        savePrefs();
        applyPreferencesToDom();
      });
    }
    if (dom['pref-reset-all-btn']) {
      dom['pref-reset-all-btn'].addEventListener('click', () => {
        localStorage.removeItem(PREFS_KEY);
        localStorage.removeItem('riff_bento_prefs_v2');
        localStorage.removeItem('riff_bento_prefs_v1');
        bentoState.userName = 'NESS';
        bentoState.mood = 'sunset';
        bentoState.meshMotion = true;
        bentoState.adaptiveCoverBg = false;
        bentoState.glassDensity = 'balanced';
        bentoState.logoColorMode = 'white';
        bentoState.uiScale = 100;
        bentoState.marqueeMotion = true;
        bentoState.islandAlwaysVisible = true;
        bentoState.feedRegion = 'us';
        try { localStorage.setItem('riff_theme_intensity', '95'); } catch (_) {}
        const slider = document.getElementById('slider-theme-intensity');
        if (slider) slider.value = '95';
        savePrefs();
        if (window.NessThemeBridge && typeof window.NessThemeBridge.resetToPresetMode === 'function') {
          window.NessThemeBridge.resetToPresetMode();
        }
        applyPreferencesToDom();
        syncSettingsModalInputs();
      });
    }

    // Live Discovery Region Switcher, Fast Refresh, and Inline Collection Preview
    if (dom['bento-region-tabs']) {
      dom['bento-region-tabs'].querySelectorAll('.bento-region-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          bentoState.feedRegion = btn.dataset.region;
          savePrefs();
          syncRegionButtons();
          loadHomeFeed(true);
        });
      });
    }
    if (dom['bento-refresh-feed']) {
      dom['bento-refresh-feed'].addEventListener('click', () => loadHomeFeed(true));
    }
    if (dom['bento-col-close']) {
      dom['bento-col-close'].addEventListener('click', () => {
        if (dom['bento-collection-panel']) dom['bento-collection-panel'].classList.remove('is-open');
      });
    }
    if (dom['bento-col-play-all']) {
      dom['bento-col-play-all'].addEventListener('click', () => {
        if (bentoState.activeCollection && bentoState.activeCollection.tracks && bentoState.activeCollection.tracks.length > 0) {
          const colKind = bentoState.activeCollection.kind === 'album' ? 'album' : 'playlist';
          const colTitle = (bentoState.activeCollection.item && bentoState.activeCollection.item.title) || 'Koleksi Online';
          playBentoTrack(bentoState.activeCollection.tracks[0], bentoState.activeCollection.tracks, 0, colKind, colTitle);
        }
      });
    }

    // Bind Native Audio Events from #native-audio
    const audio = getAudioEl();
    if (audio) {
      audio.addEventListener('loadstart', () => {
        setBufferingUI(true);
        syncGlobalActiveTrackNow();
      });
      audio.addEventListener('waiting', () => setBufferingUI(true));
      audio.addEventListener('canplay', () => setBufferingUI(false));
      audio.addEventListener('play', () => {
        syncGlobalActiveTrackNow();
        updatePlayingStateUI(true);
        startLyricSyncLoop();
        if (typeof bentoState.ensureFullAudioGain === 'function') bentoState.ensureFullAudioGain();
        if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(false);
      });
      audio.addEventListener('playing', () => {
        setBufferingUI(false);
        updatePlayingStateUI(true);
        startLyricSyncLoop();
        if (typeof bentoState.ensureFullAudioGain === 'function') {
          bentoState.ensureFullAudioGain();
          setTimeout(bentoState.ensureFullAudioGain, 260);
        }
        if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(false);
      });
      audio.addEventListener('pause', () => {
        setBufferingUI(false);
        updatePlayingStateUI(false);
        if (bentoState.lyricsTargetScrollTop === null) stopLyricSyncLoop();
        if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(true);
      });
      audio.addEventListener('error', () => setBufferingUI(false));
      audio.addEventListener('ended', () => {
        setBufferingUI(false);
        updatePlayingStateUI(false);
        stopLyricSyncLoop();
        evaluateActivePlaySession(true);
        if (typeof bentoState.vizSyncFn === 'function') bentoState.vizSyncFn(true);
        // Only trigger fallback next-track when native modules/audio.js queue engine is NOT active
        // (avoids racing against native stream recovery & RDAMVM autoplay!).
        const hasNativeQueueEngine = typeof window.playNext === 'function' && window.state && Array.isArray(window.state.queue) && window.state.queue.length > 0;
        if (!hasNativeQueueEngine) {
          const autoplay = localStorage.getItem('riff_autoplay') !== '0';
          if (bentoState.repeatMode === 'all' || autoplay) handleNextTrack();
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopLyricSyncLoop();
        else if (audio && !audio.paused) startLyricSyncLoop();
      });
      audio.addEventListener('timeupdate', () => {
        const curT = audio.currentTime || 0;
        const durT = audio.duration || 0;
        updateProgressUI(curT, durT);
        const sess = bentoState.activePlaySession;
        if (sess && !sess.evaluated) {
          if (Number.isFinite(durT) && durT > 20) sess.duration = durT;
          const dt = curT - (Number(sess.lastTime) || 0);
          if (dt > 0 && dt < 3.5) {
            sess.listenedSec += dt;
          }
          sess.lastTime = curT;
          const ratio = sess.duration > 20 ? (sess.listenedSec / sess.duration) : 0;
          if (sess.listenedSec >= 90 || ratio >= 0.72) {
            sess.evaluated = true;
            recordTasteSignal('play_complete', sess.track);
            scheduleAdaptiveWallRefresh(false);
          }
        }
      });
      audio.addEventListener('seeked', () => {
        bentoState.lyricsUserScrollUntil = 0;
        syncActiveLyricLine(audio.currentTime || 0, true);
      });
      const reconcileStreamMetaAndLyricsDuration = () => {
        const curTrack = (window.state && window.state.currentTrack) || bentoState.activeTrack;
        if (!curTrack) return;
        updateHeroStreamSourceBadge(curTrack);
        const key = trackKey(curTrack);
        const realDur = Number(audio.duration);
        if (!Number.isFinite(realDur) || realDur <= 20) return;
        bentoState.audioMetaTrackKey = key;
        if (Array.isArray(bentoState.audioMetaWaiters) && bentoState.audioMetaWaiters.length > 0) {
          bentoState.audioMetaWaiters.slice().forEach((fn) => { try { fn(key); } catch (_) {} });
        }
        const fetchedDur = Number(bentoState.lyricsFetchedDuration) || 0;
        if (bentoState.lyricsTrackKey === key && bentoState.lyricsLines.length > 0) {
          recomputeLyricsTimeScale(curTrack);
          // Append instrumental outro segment if real audio extends >= 4.5s past last vocal line
          const lastItem = bentoState.lyricsLines[bentoState.lyricsLines.length - 1];
          if (bentoState.lyricsHasSync && lastItem && !lastItem.isInstrumental && Number.isFinite(lastItem.endTime) && (realDur - lastItem.endTime) >= 4.5) {
            bentoState.lyricsLines.push({
              time: Number(lastItem.endTime.toFixed(3)),
              endTime: Number(realDur.toFixed(2)),
              text: '',
              synced: true,
              isInstrumental: true,
              kind: 'outro'
            });
            renderLyricsPanel(bentoState.lyricsLines);
            syncActiveLyricLine(audio.currentTime || 0, true);
          }
          if (bentoState.lyricsAutoAlignedKey !== key) {
            requestAcousticLyricsAlignment(curTrack, bentoState.lyricsReqSeq, key, bentoState.lyricsLines);
          }
        }
        if (bentoState.lyricsTrackKey === key && bentoState.lyricsResyncedKey !== key && fetchedDur > 0 && Math.abs(realDur - fetchedDur) >= 3) {
          bentoState.lyricsResyncedKey = key;
          loadLiveLyrics(curTrack, Math.round(realDur), true);
        }
      };

      audio.addEventListener('loadedmetadata', () => {
        updateProgressUI(audio.currentTime || 0, audio.duration || 0);
        reconcileStreamMetaAndLyricsDuration();
      });
      audio.addEventListener('durationchange', reconcileStreamMetaAndLyricsDuration);
    }

    // Event-driven track state sync + low-frequency safety fallback (eliminates 6.7Hz idle CPU wakes)
    const syncCurrentTrackFromState = () => {
      if (window.state && window.state.currentTrack) {
        if (trackKey(window.state.currentTrack) !== trackKey(bentoState.activeTrack)) {
          bentoState.sessionHasInteracted = true;
          beginPlaySession(window.state.currentTrack);
          if (Array.isArray(window.state.queue) && window.state.queue.length > 1) {
            detectPlaylistContextFromQueue(window.state.queue);
          }
          bentoState.activeTrack = window.state.currentTrack;
          if (!bentoState.rightCardUserPinned) {
            setRightCardTab('lyrics', false);
          }
          syncTrackVisuals(window.state.currentTrack, true);
          recordPlayEvent(window.state.currentTrack);
          updateLiveAudioSpecReadout();
        } else {
          updateHeroStreamSourceBadge(window.state.currentTrack);
        }
      }
    };
    window.addEventListener('ness-track-changed', syncCurrentTrackFromState);
    setInterval(() => {
      if (document.hidden) return;
      syncCurrentTrackFromState();
    }, 1200);
  }

  // ==========================================================================
  // Spotify-Style Fast Aggregated Home Feed (SWR Local Cache + Single Endpoint)
  // ==========================================================================
  function syncRegionButtons() {
    if (dom['bento-region-tabs']) {
      dom['bento-region-tabs'].querySelectorAll('.bento-region-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.region === bentoState.feedRegion);
      });
    }
    if (dom['pref-region-select']) {
      dom['pref-region-select'].value = bentoState.feedRegion;
    }
  }

  function renderNewReleases(tracks) {
    const container = dom['bento-releases-grid'];
    if (!container) return;
    const list = Logic.normalizeDiscoveryItems(tracks, 10);
    bentoState.newReleases = list;

    const frag = document.createDocumentFragment();
    list.forEach((track, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bento-release-item';
      btn.innerHTML = `
        <span class="bento-release-rank">${idx + 1}</span>
        <img class="bento-release-art" src="${escapeHtml(getTrackThumb(track, 160))}" data-orig-src="${escapeHtml(getTrackArt(track))}" alt="${escapeHtml(track.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
        <div class="bento-release-meta">
          <div class="bento-release-title">${escapeHtml(track.title)}</div>
          <div class="bento-release-artist">${escapeHtml(track.artist || 'Artis')}</div>
        </div>
        <span class="bento-release-dur">${track.duration ? Logic.formatDuration(track.duration) : 'LIVE'}</span>
      `;
      btn.addEventListener('pointerenter', () => scheduleHoverPrewarm(track));
      btn.addEventListener('click', () => playBentoTrack(track, list, idx, 'discovery', 'Rilis Baru'));
      btn.addEventListener('contextmenu', (e) => openTrackMenu(e, track, btn, idx));
      frag.appendChild(btn);
    });
    container.innerHTML = '';
    container.appendChild(frag);
  }

  function renderOnlineAlbums(albums) {
    const container = dom['bento-albums-grid'];
    if (!container) return;
    const list = Logic.normalizeDiscoveryItems(albums, 5);
    bentoState.onlineAlbums = list;

    const frag = document.createDocumentFragment();
    list.forEach((album) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bento-media-card';
      const origCov = album.cover || album.thumbnail || DEFAULT_ART;
      const thumbCov = typeof window.nessCompactThumbUrl === 'function' ? window.nessCompactThumbUrl(origCov, 260) : origCov;
      card.innerHTML = `
        <div class="bento-media-cover-wrap">
          <img src="${escapeHtml(thumbCov)}" data-orig-src="${escapeHtml(origCov)}" alt="${escapeHtml(album.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
          <span class="bento-media-play-fab" aria-hidden="true">${ICONS.play}</span>
        </div>
        <div class="bento-media-title">${escapeHtml(album.title)}</div>
        <div class="bento-media-sub">${escapeHtml(album.artist || 'Album Online')}</div>
        <div class="bento-media-meta">${escapeHtml([album.year, album.trackCount ? `${album.trackCount} lagu` : ''].filter(Boolean).join(' · ') || 'Album')}</div>
      `;
      card.addEventListener('click', () => openOnlineCollection('album', album));
      frag.appendChild(card);
    });
    container.innerHTML = '';
    container.appendChild(frag);
  }

  function renderOnlinePlaylists(playlists) {
    const container = dom['bento-playlists-grid'];
    if (!container) return;
    const list = Logic.normalizeDiscoveryItems(playlists, 5);
    bentoState.onlinePlaylists = list;

    const frag = document.createDocumentFragment();
    list.forEach((pl) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bento-media-card';
      const origCov = pl.cover || pl.thumbnail || DEFAULT_ART;
      const thumbCov = typeof window.nessCompactThumbUrl === 'function' ? window.nessCompactThumbUrl(origCov, 260) : origCov;
      card.innerHTML = `
        <div class="bento-media-cover-wrap">
          <img src="${escapeHtml(thumbCov)}" data-orig-src="${escapeHtml(origCov)}" alt="${escapeHtml(pl.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
          <span class="bento-media-play-fab" aria-hidden="true">${ICONS.play}</span>
        </div>
        <div class="bento-media-title">${escapeHtml(pl.title)}</div>
        <div class="bento-media-sub">${escapeHtml(pl.author || 'Kurasi Online')}</div>
        <div class="bento-media-meta">${pl.trackCount ? `${pl.trackCount} lagu` : 'Playlist Online'}</div>
      `;
      card.addEventListener('click', () => openOnlineCollection('playlist', pl));
      frag.appendChild(card);
    });
    container.innerHTML = '';
    container.appendChild(frag);
  }

  async function openOnlineCollection(kind, item) {
    const panel = dom['bento-collection-panel'];
    const tracksEl = dom['bento-col-tracks'];
    if (!panel || !tracksEl) return;

    if (dom['bento-col-cover']) dom['bento-col-cover'].src = item.cover || item.thumbnail || DEFAULT_ART;
    if (dom['bento-col-kicker']) dom['bento-col-kicker'].textContent = kind === 'album' ? 'ALBUM ONLINE' : 'PLAYLIST ONLINE';
    if (dom['bento-col-title']) dom['bento-col-title'].textContent = item.title || 'Koleksi';
    if (dom['bento-col-sub']) dom['bento-col-sub'].textContent = 'Memuat daftar lagu dari server NESS...';
    tracksEl.innerHTML = '';
    panel.classList.add('is-open');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    try {
      const endpoint = kind === 'album'
        ? `/api/albums/tracks?id=${encodeURIComponent(item.id || '')}&artist=${encodeURIComponent(item.artist || '')}&title=${encodeURIComponent(item.title || '')}`
        : `/api/playlist-import?url=${encodeURIComponent(item.url || '')}`;
      const res = await fetch(await apiUrl(endpoint));
      const data = await res.json();
      const tracks = Array.isArray(data && data.tracks) ? data.tracks : [];
      bentoState.activeCollection = { kind, item, tracks };
      if (tracks.length > 0) {
        setActivePlaylistContext({
          id: item.id || item.url || item.title || 'online_col',
          name: item.title || item.name || 'Koleksi Online',
          kind: `online-${kind}`,
          tracks
        }, true);
      }

      if (dom['bento-col-sub']) {
        dom['bento-col-sub'].textContent = `${item.artist || item.author || 'Online'} · ${tracks.length} lagu tersedia`;
      }
      if (dom['bento-col-save']) {
        dom['bento-col-save'].style.display = tracks.length > 0 ? '' : 'none';
        dom['bento-col-save'].textContent = 'Simpan Playlist';
        dom['bento-col-save'].disabled = false;
      }
      if (dom['bento-col-filter']) dom['bento-col-filter'].value = '';

      renderCollectionTracksFiltered(tracksEl, tracks, item.cover || item.thumbnail || DEFAULT_ART, '');
      if (tracks[0]) prewarmTrackStream(tracks[0]);
    } catch (_) {
      if (dom['bento-col-sub']) dom['bento-col-sub'].textContent = 'Gagal memuat daftar lagu. Coba koleksi lain.';
    }
  }

  function applyHomeFeedData(payload, fromCache = false) {
    if (!payload) return;
    // Prioritize directly playable YouTube Music tracks ahead of Deezer chart IDs (dz-*)
    const directPool = [];
    const fallbackPool = [];
    const pushTrack = (t) => {
      if (!t || (!t.thumbnail && !t.cover)) return;
      const isDeezer = String(t.id || '').startsWith('dz-');
      if (isDeezer) fallbackPool.push(t);
      else directPool.push(t);
    };

    if (payload.featured) pushTrack(payload.featured);
    if (Array.isArray(payload.hot)) payload.hot.forEach(pushTrack);
    if (Array.isArray(payload.trending)) payload.trending.forEach(pushTrack);
    if (Array.isArray(payload.chart)) payload.chart.forEach(pushTrack);

    const pool = [...directPool, ...fallbackPool];
    const seen = new Set();
    const cleanPool = [];
    for (const t of pool) {
      const k = trackKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      cleanPool.push(t);
    }

    if (payload.discoveryByGenre && typeof payload.discoveryByGenre === 'object') {
      bentoState.discoveryByGenre = payload.discoveryByGenre;
    }

    if (cleanPool.length > 0 || Object.keys(bentoState.discoveryByGenre).length > 0) {
      bentoState.catalogTracks = cleanPool;
      if (Taste) {
        const seed = (bentoState.tasteProfile && bentoState.tasteProfile.sessionSeed) || 1337;
        bentoState.coldStartDiscovery = Taste.buildColdStartDiscovery(
          bentoState.discoveryByGenre,
          cleanPool,
          { sessionSeed: seed, limit: 54 }
        );
      }
      renderAlbumMarquee(cleanPool);
      renderDailyMixes(cleanPool);
      renderSpotifyQuickPicks(cleanPool, bentoState.dailyMixes);

      const releases = [];
      if (Array.isArray(payload.hot)) payload.hot.forEach((t) => { if (!String(t.id || '').startsWith('dz-')) releases.push(t); });
      if (Array.isArray(payload.trending)) payload.trending.forEach((t) => { if (!String(t.id || '').startsWith('dz-')) releases.push(t); });
      if (Array.isArray(payload.trending)) releases.push(...payload.trending);
      renderNewReleases(releases.length > 0 ? releases : cleanPool.slice(1));

      if (!bentoState.activeTrack) {
        const initialHeroTrack = hasUserStartedListening()
          ? (getMergedPlayHistory()[0] || cleanPool[0])
          : (getColdStartPool()[0] || cleanPool[0]);
        if (initialHeroTrack) {
          bentoState.activeTrack = initialHeroTrack;
          syncTrackVisuals(initialHeroTrack, false);
        }
      }
      if (hasUserStartedListening() && bentoState.adaptiveSuggestions.length === 0) {
        scheduleAdaptiveWallRefresh(true);
      }

      // Background pre-warm top 3 tracks for zero-latency click-to-play
      if (!fromCache) {
        (getColdStartPool().length > 0 ? getColdStartPool() : cleanPool).slice(0, 3).forEach((t, i) => {
          setTimeout(() => prewarmTrackStream(t), 400 + i * 600);
        });
      }
    }

    if (Array.isArray(payload.albums) && payload.albums.length > 0) {
      renderOnlineAlbums(payload.albums);
    }
    if (Array.isArray(payload.playlists) && payload.playlists.length > 0) {
      renderOnlinePlaylists(payload.playlists);
    }
  }

  function isDemoMode() {
    return false;
  }

  async function loadHomeFeed(forceRefresh = false) {
    syncRegionButtons();
    const reg = bentoState.feedRegion || 'us';
    const cacheKey = FEED_CACHE_PREFIX + reg;

    // Instant SWR hydration from localStorage on first load (0ms paint!)
    if (!forceRefresh) {
      try {
        const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
        if (cached && cached.data && Date.now() - (cached.ts || 0) < 30 * 60 * 1000) {
          applyHomeFeedData(cached.data, true);
        }
      } catch (_) {}
    }

    if (dom['bento-refresh-feed']) dom['bento-refresh-feed'].classList.add('is-loading');

    try {
      const url = await apiUrl(`/api/home-feed?region=${encodeURIComponent(reg)}${forceRefresh ? '&refresh=1' : ''}`);
      const res = await fetch(url);
      if (res.ok) {
        const payload = await res.json();
        applyHomeFeedData(payload, false);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: payload }));
        } catch (_) {}
      }
    } catch (err) {
      console.warn('[NESS] Home feed fetch failed:', err);
    }

    bentoState.lastFeedSync = new Date();
    if (dom['bento-feed-updated']) {
      dom['bento-feed-updated'].textContent = `Diperbarui ${Logic.formatClockTime(bentoState.lastFeedSync)}`;
    }
    if (dom['bento-refresh-feed']) dom['bento-refresh-feed'].classList.remove('is-loading');
  }

  // ==========================================================================
  // Entrypoint
  // ==========================================================================
  function start() {
    try {
      localStorage.setItem('riff_library_streaming', '0');
      localStorage.setItem('riff_adv_cover_bg', 'false');
      document.body.classList.remove('cover-bg-on');
    } catch (_) {}
    loadPrefs();
    fixLegacySlowedDefault();
    fixLegacyClippingEqDefault();
    mountBentoShell();
    applyPreferencesToDom();
    syncNativeRiffSettingsToBento();
    bindEvents();
    syncBentoAudioControlsFromState();
    syncTransportModeButtons();
    setRightCardTab('stats', false);
    renderWeeklyStatsCard();
    renderUserPlaylists();
    startVisualizerLoop();
    requestAnimationFrame(() => moveRailLiquidPill(bentoState.view, false));
    window.addEventListener('resize', () => {
      moveRailLiquidPill(bentoState.view, false);
      if (dom['di-compact-lyric']) updateIslandDynamicWidth(dom['di-compact-lyric'].textContent);
    }, { passive: true });
    if (window.electronAPI && typeof window.electronAPI.islandSetMode === 'function') {
      window.electronAPI.islandSetMode({ enabled: bentoState.islandAlwaysVisible, pinnedAlways: false });
    }
    pushOsIslandState(true);
    setInterval(updateGreetingAndClock, 15000);
    window.addEventListener('ness-stream-quality-meta', (ev) => {
      if (ev && ev.detail && ev.detail.qualityMeta) {
        bentoState.lastStreamQualityMeta = ev.detail.qualityMeta;
        updateLiveAudioSpecReadout();
      }
    });
    window.addEventListener('ness-audio-quality-changed', () => {
      updateLiveAudioSpecReadout();
    });
    if (window.NessMediaPickers && typeof window.NessMediaPickers.configure === 'function') {
      window.NessMediaPickers.configure({
        apiUrl,
        getActiveTrack: () => bentoState.activeTrack || (window.state && window.state.currentTrack) || null,
        getAudioEl,
        showToast: (msg) => showBentoToast(msg),
        onLyricsChanged: (tr) => {
          const cur = bentoState.activeTrack || (window.state && window.state.currentTrack) || tr;
          if (cur) loadLiveLyrics(cur, 0, true);
        },
        onAudioSourceChanged: (tr) => {
          updateHeroStreamSourceBadge(tr);
          decorateNativeTrackRowBadges(document.getElementById('view-native-detail'));
          decorateNativeTrackRowBadges(document.getElementById('ness-native-search-host'));
          if (bentoState.view === 'queue') renderQueueView();
          else if (bentoState.view === 'library') renderLikedView();
          if (typeof window.playTrack === 'function' && window.state) {
            window.playTrack(tr, window.state.queue || [tr], window.state.queueIndex || 0, window.state.currentTrackContext || 'playlist');
          }
          setTimeout(() => {
            if (tr) loadLiveLyrics(tr, 0, true);
          }, 500);
        }
      });
    }
    const changeLyrBtn = document.getElementById('bento-btn-change-lyrics');
    if (changeLyrBtn) {
      changeLyrBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.NessMediaPickers) window.NessMediaPickers.openLyricsPicker();
      });
    }
    if (dom['bento-lyrics-scroll']) {
      dom['bento-lyrics-scroll'].addEventListener('contextmenu', (e) => {
        if (!bentoState.activeTrack) return;
        e.preventDefault();
        if (window.NessMediaPickers) window.NessMediaPickers.openLyricsPicker();
      });
    }
    if (dom['hero-stream-source']) {
      dom['hero-stream-source'].addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.NessMediaPickers) window.NessMediaPickers.openAudioPicker();
      });
    }
    if (dom['bottom-stream-source']) {
      dom['bottom-stream-source'].addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.NessMediaPickers) window.NessMediaPickers.openAudioPicker();
      });
    }
    const bentoRootEl = document.getElementById('bento-root');
    if (bentoRootEl && bentoRootEl.dataset.badgePickerBound !== '1') {
      bentoRootEl.dataset.badgePickerBound = '1';
      const handleRowBadgeActivate = (e) => {
        const badge = e.target && e.target.closest('.ness-source-inline, .track-source-logo-badge');
        if (!badge) return;
        e.preventDefault();
        e.stopPropagation();
        if (!window.NessMediaPickers) return;
        const row = badge.closest('.track-row, .bento-track-row, #search-top-result-card');
        const targetTrack = (row && row._trackData)
          || (row && row.id === 'search-top-result-card' && window.state && Array.isArray(window.state.searchResults) && window.state.searchResults[0])
          || bentoState.activeTrack;
        if (targetTrack) window.NessMediaPickers.openAudioPicker(targetTrack);
      };
      bentoRootEl.addEventListener('click', handleRowBadgeActivate, true);
      bentoRootEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target && e.target.closest && e.target.closest('.ness-source-inline, .track-source-logo-badge')) {
          handleRowBadgeActivate(e);
        }
      });
    }
    window.addEventListener('ness-lyrics-settings-changed', () => {
      const cur = bentoState.activeTrack || (window.state && window.state.currentTrack);
      if (cur) loadLiveLyrics(cur, 0, true);
    });
    updateLiveAudioSpecReadout();
    renderAlbumMarquee([]);
    if (hasUserStartedListening() && bentoState.adaptiveSuggestions.length === 0) {
      scheduleAdaptiveWallRefresh(true);
    }
    loadHomeFeed(false);
    // Keep VideoCaptureService unspawned at boot unless user has a custom output sink saved
    try {
      const savedSink = localStorage.getItem('riff_audio_output_device') || 'default';
      if (savedSink && savedSink !== 'default') {
        refreshDevicesPopoverList().catch(() => {});
      }
    } catch (_) {}
    // Release hidden legacy Riff SVG/canvas GPU bitmaps (~4-10MB) while in Bento mode
    try {
      const hiddenHomeIcon = document.getElementById('nav-home-app-icon');
      if (hiddenHomeIcon && hiddenHomeIcon.getAttribute('src')) {
        hiddenHomeIcon.dataset.origSrc = hiddenHomeIcon.getAttribute('src');
        hiddenHomeIcon.removeAttribute('src');
      }
      if (typeof window.releaseHiddenLegacyCanvases === 'function') {
        window.releaseHiddenLegacyCanvases();
      }
    } catch (_) {}
    if (dom['bottom-volume-slider']) {
      const initVol = Number(dom['bottom-volume-slider'].value);
      dom['bottom-volume-slider'].style.setProperty('--vol-pct', `${Number.isFinite(initVol) ? Math.round(initVol * 100) : 100}%`);
    }

    // Signal Electron main process after first 2 compositor frames so mainWindow.show() opens straight onto NESS with zero Riff glitch
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (window.electronAPI && typeof window.electronAPI.notifyUiReady === 'function') {
          window.electronAPI.notifyUiReady();
        }
      });
    });

    // Expose tiny test/debug hook for verifying live state without polluting UI
    window.__NESS_DEBUG__ = {
      getState: () => bentoState,
      setIslandPassthrough: (en) => setIslandPassthrough(Boolean(en), true, false),
      openDevicesPopover: (open) => setDevicesPopoverOpen(Boolean(open)),
      switchDevicesTab: (tab) => window.NessDevices && window.NessDevices.switchTab(tab),
      getDevicesState: () => (window.NessDevices && typeof window.NessDevices.getState === 'function')
        ? window.NessDevices.getState()
        : { open: bentoState.devicesPopoverOpen, activeId: bentoState.activeOutputDeviceId, activeLabel: bentoState.activeOutputLabel, rowCount: 0 },
      switchView: (v) => switchView(v),
      setMood: (m) => {
        bentoState.mood = m;
        savePrefs();
        applyPreferencesToDom();
      },
      setIntensity: (pct) => {
        const clamped = Math.max(0, Math.min(100, Number(pct)));
        try { localStorage.setItem('riff_theme_intensity', String(clamped)); } catch (_) {}
        const slider = document.getElementById('slider-theme-intensity');
        if (slider) slider.value = String(clamped);
        return syncNeonIntensityToLiquidBg();
      },
      setPreviewLyric: (text) => {
        if (dom['di-compact-lyric']) dom['di-compact-lyric'].textContent = text;
        if (dom['di-lyric-curr']) dom['di-lyric-curr'].textContent = text;
        const w = updateIslandDynamicWidth(text);
        pushOsIslandState(true);
        return w;
      },
      getIslandMetrics: () => {
        const el = dom['dynamic-island'];
        const pill = dom['bento-rail-liquid-pill'];
        return {
          compactWidthPx: bentoState.islandWidthPx,
          renderedWidth: el ? Math.round(el.getBoundingClientRect().width) : 0,
          cssVarWidth: el ? el.style.getPropertyValue('--di-compact-w') : '',
          lyricText: dom['di-compact-lyric'] ? dom['di-compact-lyric'].textContent : '',
          pinnedAlways: bentoState.islandPinnedAlways,
          railPillY: bentoState.railPillY,
          railPillCssY: pill ? pill.style.getPropertyValue('--pill-y') : ''
        };
      },
      getAudioGainState: () => {
        const audio = getAudioEl();
        const eng = window.audioEngine;
        return {
          sliderVal: dom['bottom-volume-slider'] ? Number(dom['bottom-volume-slider'].value) : null,
          audioVolume: audio ? audio.volume : null,
          audioMuted: audio ? audio.muted : null,
          masterGain: eng && eng.masterGain ? eng.masterGain.gain.value : null,
          fadeGain: eng && eng.fadeGain ? eng.fadeGain.gain.value : null,
          normGain: eng && eng.normGain ? eng.normGain.gain.value : null,
          eqPreampGain: eng && eng.eqPreamp ? eng.eqPreamp.gain.value : null,
          signalPath: eng && typeof eng.getSignalPathInfo === 'function' ? eng.getSignalPathInfo() : null,
          eqBands: window.state && window.state.audioSettings ? window.state.audioSettings.eqBands : null,
          playbackRate: audio ? audio.playbackRate : null,
          normalizeEnabled: localStorage.getItem('riff_audio_normalize') === '1'
        };
      },
      getVizMetrics: () => {
        const analyser = (window.audioEngine && typeof window.audioEngine.getAnalyserNode === 'function')
          ? window.audioEngine.getAnalyserNode()
          : null;
        return {
          barCount: bentoState.vizHeights.length,
          rafRunning: Boolean(bentoState.vizRaf),
          activeFrames: bentoState.vizActiveFrames,
          lastNonZeroBins: bentoState.vizLastNonZeroBins,
          hasAnalyser: Boolean(analyser),
          frequencyBinCount: analyser ? analyser.frequencyBinCount : 0
        };
      },
      playTrackByIndex: (i) => {
        const t = bentoState.catalogTracks[i || 0];
        if (t) playBentoTrack(t, bentoState.catalogTracks, i || 0);
      },
      getTasteSnapshot: () => ({
        stage: getTasteStageInfo(),
        exported: (Taste && bentoState.tasteProfile)
          ? Taste.exportForServer(bentoState.tasteProfile, {
              history: getMergedPlayHistory(),
              liked: bentoState.likedTracks,
              playlistTrackCount: getTasteExternalCounts().playlistTrackCount
            })
          : null,
        coldStartCount: (bentoState.coldStartDiscovery && bentoState.coldStartDiscovery.tracks.length) || 0,
        coldMixCount: (bentoState.coldStartDiscovery && bentoState.coldStartDiscovery.mixes.length) || 0,
        adaptiveCount: bentoState.adaptiveSuggestions.length
      }),
      recordTasteEvent: (eventType, track) => {
        recordTasteSignal(eventType, track);
        bentoState.sessionHasInteracted = true;
        renderAlbumMarquee(bentoState.catalogTracks);
        renderDailyMixes(bentoState.catalogTracks);
        renderSpotifyQuickPicks(bentoState.catalogTracks, bentoState.dailyMixes);
        return getTasteStageInfo();
      },
      refreshAdaptiveNow: () => refreshAdaptiveWallOnline(true),
      reapplyTheme: () => reapplyActiveTheme(),
      setAdaptiveCoverBg: (enabled, opts = {}) => {
        bentoState.adaptiveCoverBg = Boolean(enabled);
        try { localStorage.setItem('ness_bento_adaptive_bg', bentoState.adaptiveCoverBg ? 'true' : 'false'); } catch (_) {}
        if (dom['pref-adaptive-bg-toggle']) dom['pref-adaptive-bg-toggle'].checked = bentoState.adaptiveCoverBg;
        savePrefs();
        if (!opts || !opts.skipReapply) reapplyActiveTheme();
      },
      openSettings: (cat) => {
        if (dom['bento-drawer-backdrop']) {
          if (typeof bentoState.syncSettingsModalInputs === 'function') bentoState.syncSettingsModalInputs();
          dom['bento-drawer-backdrop'].classList.add('is-open');
          dom['bento-drawer-backdrop'].setAttribute('aria-hidden', 'false');
          activateNativeSettingsCategory(cat || 'interface');
        }
      }
    };
    window.NessBento = window.__NESS_DEBUG__;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
