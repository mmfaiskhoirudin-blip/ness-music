'use strict';

/**
 * NESS Connect Desktop Controller — Bidirectional Sync Bridge & Remote HP UI
 * Connects NESS Desktop <-> Local Connect Hub (0.0.0.0:38480) <-> Mobile Remote PWA / App.
 */
(function initNessConnectModule() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const AUTO_START_KEY = 'ness_connect_enabled';

  const state = {
    enabled: false,
    loading: false,
    info: null,
    clients: [],
    sse: null,
    sseSeq: 0,
    pushTimer: 0,
    heartbeatTimer: 0,
    lastPlaylistsSig: '',
    mounted: false
  };

  let deps = {
    apiUrl: async (p) => `http://127.0.0.1:${typeof window.getNessServerPort === 'function' ? window.getNessServerPort() : 38479}${p}`,
    showToast: () => {},
    getAudioEl: () => document.getElementById('native-audio'),
    getBentoState: () => ({}),
    togglePlay: () => {},
    nextTrack: () => {},
    prevTrack: () => {},
    toggleShuffle: () => {},
    cycleRepeat: () => {},
    toggleLike: () => {},
    isTrackLiked: () => false,
    playTrack: () => {},
    syncVolume: null,
    onClientsChanged: () => {}
  };

  function authHeaders() {
    const tok = (window.electronAPI && window.electronAPI.serverToken) || '';
    return tok
      ? { 'x-riff-token': tok, 'Content-Type': 'application/json' }
      : { 'Content-Type': 'application/json' };
  }

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function readLocalPlaylistsSnapshot() {
    let raw = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : null;
    if (!raw || raw.length === 0) {
      try {
        const parsed = JSON.parse(localStorage.getItem('devsize_playlists') || '[]');
        if (Array.isArray(parsed)) raw = parsed;
      } catch (_) {}
    }
    if (!Array.isArray(raw)) return [];
    const canon = window.NessCanonicalTrack;
    return raw.slice(0, 60).map((pl, idx) => {
      const tracks = Array.isArray(pl.tracks)
        ? pl.tracks.slice(0, 400).map((t) => (canon ? canon.toCanonicalTrack(t) : t)).filter(Boolean)
        : [];
      return {
        id: String(pl.id || `pl_${idx}`),
        name: String(pl.name || 'Playlist'),
        cover: String(pl.cover || pl.customCover || (tracks[0] && tracks[0].thumbnail) || ''),
        tracks
      };
    });
  }

  function buildDesktopSnapshot(opts = {}) {
    const audio = deps.getAudioEl();
    const bs = (typeof deps.getBentoState === 'function' ? deps.getBentoState() : {}) || {};
    const rawTrack = bs.activeTrack || (window.state && window.state.currentTrack) || null;
    const canon = window.NessCanonicalTrack;
    const track = rawTrack && canon ? canon.toCanonicalTrack(rawTrack) : rawTrack;
    const rawQueue = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : [];
    const queueIndex = (window.state && Number.isFinite(Number(window.state.queueIndex)))
      ? Number(window.state.queueIndex)
      : 0;
    const posMs = audio && Number.isFinite(audio.currentTime) ? Math.round(audio.currentTime * 1000) : 0;
    const durMs = audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? Math.round(audio.duration * 1000)
      : (track && track.duration ? Math.round(track.duration * 1000) : 0);

    const sliderEl = document.getElementById('bottom-volume-slider');
    const sliderVol = sliderEl ? Number(sliderEl.value) : NaN;
    const liveVolume = Number.isFinite(sliderVol)
      ? Math.max(0, Math.min(1, sliderVol))
      : (audio ? Number(audio.volume) : 0.85);
    const liveMuted = Boolean((window.state && window.state.isMuted) || (window.audioEngine && window.audioEngine.isMuted));
    const liveStreamUrl = (audio && (audio.currentSrc || audio.getAttribute('src'))) || '';

    const payload = {
      track,
      streamUrl: liveStreamUrl,
      isPlaying: Boolean(audio && !audio.paused && !audio.ended),
      positionMs: posMs,
      durationMs: durMs,
      playbackRate: audio ? Number(audio.playbackRate || 1) : 1,
      volume: liveVolume,
      muted: liveMuted,
      shuffle: Boolean(bs.isShuffle || (window.state && window.state.isShuffle)),
      repeat: bs.repeatMode || (window.state && window.state.repeatMode) || 'off',
      liked: Boolean(rawTrack && deps.isTrackLiked(rawTrack)),
      queue: rawQueue,
      queueIndex,
      lyrics: {
        trackKey: bs.lyricsTrackKey || '',
        hasSync: Boolean(bs.lyricsHasSync),
        provider: bs.lyricsSourceProvider || '',
        offsetSec: Number(bs.lyricsAutoOffsetSec || 0),
        timeScale: Number(bs.lyricsTimeScale || 1),
        lines: Array.isArray(bs.lyricsLines) ? bs.lyricsLines : []
      }
    };

    if (opts.activeOutput) {
      payload.activeOutput = opts.activeOutput;
    }

    const pls = readLocalPlaylistsSnapshot();
    const plSig = pls.map((p) => `${p.id}:${p.name}:${p.tracks.length}`).join('|');
    if (opts.forcePlaylists || plSig !== state.lastPlaylistsSig) {
      state.lastPlaylistsSig = plSig;
      payload.playlists = pls;
    }

    return payload;
  }

  async function pushStateNow(opts = {}) {
    if (!state.enabled) return;
    try {
      const url = await deps.apiUrl('/api/connect/state');
      const payload = buildDesktopSnapshot(opts);
      await fetch(url, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload)
      });
    } catch (_) {}
  }

  function reclaimDesktopOutput() {
    pushStateNow({ activeOutput: 'desktop' }).catch(() => {});
  }

  function scheduleStatePush(delayMs = 120) {
    if (!state.enabled) return;
    if (state.pushTimer) clearTimeout(state.pushTimer);
    state.pushTimer = setTimeout(() => {
      state.pushTimer = 0;
      pushStateNow();
    }, delayMs);
  }

  function handleIncomingRemoteCommand(evt) {
    if (!evt || typeof evt !== 'object') return;
    if (evt.type === 'clientsChanged' || evt.type === 'connected') {
      state.clients = Array.isArray(evt.clients) ? evt.clients : [];
      if (state.info) state.info.clients = state.clients;
      renderRemotePane();
      deps.onClientsChanged(state.clients);
      syncHeartbeat();
      return;
    }

    if (evt.type === 'outputTargetChanged') {
      if (window.NessDevices && typeof window.NessDevices.setRemoteAudioOwner === 'function') {
        if (evt.target === 'phone' && evt.clientId) {
          window.NessDevices.setRemoteAudioOwner({ id: evt.clientId, name: evt.clientName || 'HP Remote' });
          deps.showToast(`Audio dialihkan ke ${evt.clientName || 'HP'} (Laptop diam)`);
        } else {
          window.NessDevices.setRemoteAudioOwner(null);
          if (evt.target === 'desktop') deps.showToast('Audio kembali ke Laptop');
        }
      }
      renderRemotePane();
      scheduleStatePush(120);
      return;
    }

    if (evt.type === 'castStatus') {
      const audioEl = deps.getAudioEl();
      if (window.NessDevices) {
        if (typeof window.NessDevices.markExternalControlEcho === 'function') window.NessDevices.markExternalControlEcho(900);
        if (typeof window.NessDevices.syncExternalCastState === 'function') window.NessDevices.syncExternalCastState(evt.state);
      }
      if (audioEl) {
        if (Number.isFinite(Number(evt.currentTime)) && Math.abs((audioEl.currentTime || 0) - Number(evt.currentTime)) > 2.0) {
          const dur = Number.isFinite(audioEl.duration) ? audioEl.duration : Infinity;
          audioEl.currentTime = Math.max(0, Math.min(dur, Number(evt.currentTime)));
        }
        if (evt.state === 'paused' && !audioEl.paused) audioEl.pause();
        else if (evt.state === 'playing' && audioEl.paused) audioEl.play().catch(() => {});
      }
      return;
    }

    if (evt.type === 'castEnded') {
      deps.nextTrack();
      return;
    }

    if (evt.type === 'castChanged') {
      if (window.NessDevices && typeof window.NessDevices.syncExternalCastState === 'function') {
        window.NessDevices.syncExternalCastState(null);
      }
      scheduleStatePush(150);
      return;
    }

    if (evt.type === 'castConnect' && evt.deviceId) {
      if (window.NessDevices && typeof window.NessDevices.castToDeviceById === 'function') {
        window.NessDevices.castToDeviceById(evt.deviceId).then(() => scheduleStatePush(400)).catch(() => {});
      }
      return;
    }

    if (evt.type !== 'remoteCommand') return;
    const action = evt.action;
    const payload = evt.payload || {};
    const audio = deps.getAudioEl();

    // If command was already executed on Smart TV Cast, mark echo suppression & sync local state without looping back to TV
    if (evt.mirroredFromCast) {
      if (window.NessDevices && typeof window.NessDevices.markExternalControlEcho === 'function') {
        window.NessDevices.markExternalControlEcho(900);
      }
      if (action === 'pause') {
        if (window.NessDevices && typeof window.NessDevices.syncExternalCastState === 'function') {
          window.NessDevices.syncExternalCastState('paused');
        }
        if (audio && !audio.paused) audio.pause();
      } else if (action === 'play') {
        if (window.NessDevices && typeof window.NessDevices.syncExternalCastState === 'function') {
          window.NessDevices.syncExternalCastState('playing');
        }
        if (audio && audio.paused) audio.play().catch(() => {});
      } else if (action === 'seek' && audio && Number.isFinite(Number(payload.value))) {
        const dur = Number.isFinite(audio.duration) ? audio.duration : Infinity;
        audio.currentTime = Math.max(0, Math.min(dur, Number(payload.value)));
      }
      return;
    }

    switch (action) {
      case 'toggle':
        deps.togglePlay();
        break;
      case 'play':
        if (audio && audio.paused) deps.togglePlay();
        break;
      case 'pause':
        if (audio && !audio.paused) deps.togglePlay();
        break;
      case 'next':
        deps.nextTrack();
        break;
      case 'prev':
        deps.prevTrack();
        break;
      case 'seek':
        if (audio && Number.isFinite(Number(payload.positionSec))) {
          const dur = Number.isFinite(audio.duration) ? audio.duration : Infinity;
          audio.currentTime = Math.max(0, Math.min(dur, Number(payload.positionSec)));
        }
        break;
      case 'volume':
        if (Number.isFinite(Number(payload.value))) {
          const v = Math.max(0, Math.min(1, Number(payload.value)));
          if (typeof deps.syncVolume === 'function') {
            deps.syncVolume(v);
          } else {
            const slider = document.getElementById('bottom-volume-slider');
            if (slider) {
              const maxAttr = Number(slider.max);
              slider.value = String(maxAttr > 2 ? Math.round(v * maxAttr) : Number(v.toFixed(2)));
              slider.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (audio) {
              audio.volume = v;
              audio.muted = v <= 0.001;
            }
          }
        }
        break;
      case 'mute': {
        const muteBtn = document.getElementById('bottom-btn-mute');
        if (muteBtn) muteBtn.click();
        else if (audio) audio.muted = !audio.muted;
        break;
      }
      case 'shuffle':
        deps.toggleShuffle();
        break;
      case 'repeat':
        deps.cycleRepeat();
        break;
      case 'like':
        deps.toggleLike();
        break;
      case 'playTrack':
        if (payload.track) {
          deps.playTrack(payload.track);
        }
        break;
      case 'enqueue':
        if (payload.track && window.state) {
          if (!Array.isArray(window.state.queue)) window.state.queue = [];
          window.state.queue.push(payload.track);
          deps.showToast(`Remote HP menambahkan "${payload.track.title}" ke antrean`);
        }
        break;
      case 'playQueueIndex':
        if (window.state && Array.isArray(window.state.queue)) {
          const idx = Number(payload.index);
          if (Number.isInteger(idx) && idx >= 0 && idx < window.state.queue.length) {
            const tr = window.state.queue[idx];
            if (tr) deps.playTrack(tr, window.state.queue, idx);
          }
        }
        break;
      case 'playPlaylistTrack': {
        const pls = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : [];
        const pl = pls.find((p, i) => String(p.id || `pl_${i}`) === String(payload.playlistId || ''));
        if (pl && Array.isArray(pl.tracks) && pl.tracks.length > 0) {
          const idx = Number.isInteger(Number(payload.trackIndex))
            ? Math.max(0, Math.min(pl.tracks.length - 1, Number(payload.trackIndex)))
            : 0;
          const tr = pl.tracks[idx];
          if (tr) deps.playTrack(tr, pl.tracks, idx);
        }
        break;
      }
      default:
        break;
    }
    scheduleStatePush(140);
  }

  async function openDesktopSse() {
    const seq = ++state.sseSeq;
    closeDesktopSse();
    if (!state.enabled) return;
    try {
      const tok = (window.electronAPI && window.electronAPI.serverToken) || '';
      const url = await deps.apiUrl(`/api/connect/desktop-events?token=${encodeURIComponent(tok)}`);
      if (!state.enabled || seq !== state.sseSeq) return;
      closeDesktopSse();
      const es = new EventSource(url);
      es.onmessage = (ev) => {
        try {
          handleIncomingRemoteCommand(JSON.parse(ev.data));
        } catch (_) {}
      };
      es.onerror = () => {};
      state.sse = es;
    } catch (_) {}
  }

  function closeDesktopSse() {
    if (state.sse) {
      try { state.sse.close(); } catch (_) {}
      state.sse = null;
    }
  }

  function syncHeartbeat() {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = 0;
    }
    if (state.enabled && state.clients.length > 0) {
      state.heartbeatTimer = setInterval(() => {
        if (!document.hidden) pushStateNow();
      }, 8000);
    }
  }

  async function refreshStatus() {
    try {
      const url = await deps.apiUrl('/api/connect/status');
      const res = await fetch(url, { headers: authHeaders() });
      const data = await res.json();
      if (data && data.ok) {
        state.info = data;
        state.enabled = Boolean(data.enabled);
        state.clients = Array.isArray(data.clients) ? data.clients : [];
        if (state.enabled && !state.sse) {
          openDesktopSse();
          scheduleStatePush(100);
        }
        renderRemotePane();
        deps.onClientsChanged(state.clients);
        syncHeartbeat();
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  async function enableHub(persist = true) {
    state.loading = true;
    renderRemotePane();
    try {
      const url = await deps.apiUrl('/api/connect/enable');
      const res = await fetch(url, { method: 'POST', headers: authHeaders(), body: '{}' });
      const data = await res.json();
      if (data && data.ok && data.enabled) {
        state.info = data;
        state.enabled = true;
        state.clients = Array.isArray(data.clients) ? data.clients : [];
        if (persist) {
          try { localStorage.setItem(AUTO_START_KEY, '1'); } catch (_) {}
        }
        await openDesktopSse();
        await pushStateNow();
        syncHeartbeat();
      } else {
        deps.showToast(`Gagal mengaktifkan NESS Connect: ${data?.error || 'error'}`);
      }
      return data;
    } catch (err) {
      deps.showToast(`Gagal mengaktifkan NESS Connect`);
      return null;
    } finally {
      state.loading = false;
      renderRemotePane();
    }
  }

  async function disableHub() {
    state.loading = true;
    renderRemotePane();
    try {
      const url = await deps.apiUrl('/api/connect/disable');
      const res = await fetch(url, { method: 'POST', headers: authHeaders(), body: '{}' });
      const data = await res.json();
      state.enabled = false;
      state.clients = [];
      state.info = data || null;
      try { localStorage.setItem(AUTO_START_KEY, '0'); } catch (_) {}
      closeDesktopSse();
      syncHeartbeat();
      deps.onClientsChanged([]);
      deps.showToast('NESS Connect dimatikan');
    } catch (_) {}
    finally {
      state.loading = false;
      renderRemotePane();
    }
  }

  async function resetPin() {
    try {
      const url = await deps.apiUrl('/api/connect/reset-pin');
      const res = await fetch(url, { method: 'POST', headers: authHeaders(), body: '{}' });
      const data = await res.json();
      if (data && data.ok) {
        state.info = data;
        state.clients = [];
        deps.onClientsChanged([]);
        deps.showToast('PIN & QR baru dibuat. Semua perangkat diputus.');
        renderRemotePane();
      }
    } catch (_) {}
  }

  function formatPin(pin) {
    const s = String(pin || '').replace(/\D+/g, '');
    return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
  }

  function renderRemotePane() {
    const host = document.getElementById('bento-remote-pane-body');
    if (!host) return;

    if (state.loading) {
      host.innerHTML = '<div class="bento-devices-empty">Menyiapkan NESS Connect...</div>';
      return;
    }

    if (!state.enabled || !state.info) {
      host.innerHTML = `
        <div class="bento-remote-off">
          <div class="bento-remote-off-title">Kontrol PC &amp; Smart TV dari HP</div>
          <div class="bento-remote-off-desc">Aktifkan NESS Connect untuk scan QR di Wi-Fi rumah — kontrol lagu, volume, antrean, cari lagu, dan lirik sinkron tanpa install aplikasi tambahan.</div>
          <button type="button" class="bento-remote-primary-btn" id="bento-remote-enable-btn">Aktifkan NESS Connect</button>
        </div>
      `;
      const enBtn = host.querySelector('#bento-remote-enable-btn');
      if (enBtn) enBtn.addEventListener('click', (e) => { e.stopPropagation(); enableHub(true); });
      return;
    }

    const info = state.info;
    const qrHtml = (window.NessQrSvg && info.pairUrl)
      ? window.NessQrSvg.renderQrSvg(info.pairUrl, { pixelSize: 152, margin: 3, darkColor: '#111115', lightColor: '#ffffff' })
      : '';

    const clientsHtml = state.clients.length > 0
      ? state.clients.map((c) => `
          <div class="bento-remote-client-pill">
            <span class="bento-remote-dot"></span>
            <span>${esc(c.name || 'HP Terhubung')}</span>
          </div>
        `).join('')
      : '<div class="bento-remote-client-empty">Belum ada HP terhubung · Scan QR di Wi-Fi yang sama</div>';

    host.innerHTML = `
      <div class="bento-remote-card">
        <div class="bento-remote-qr-row">
          <div class="bento-remote-qr-box" id="bento-remote-qr-box">${qrHtml}</div>
          <div class="bento-remote-creds">
            <div class="bento-remote-label">PIN 6 Digit</div>
            <div class="bento-remote-pin" id="bento-remote-pin">${esc(formatPin(info.pin))}</div>
            <div class="bento-remote-label">Alamat LAN</div>
            <div class="bento-remote-url" id="bento-remote-url" title="${esc(info.remoteUrl)}">${esc(info.remoteUrl)}</div>
            <div class="bento-remote-actions">
              <button type="button" class="bento-dev-mini-btn" id="bento-remote-copy-btn">Link HP</button>
              <button type="button" class="bento-dev-mini-btn" id="bento-remote-copy-tv-btn">Link TV</button>
              <button type="button" class="bento-dev-mini-btn" id="bento-remote-reset-btn">Ganti PIN</button>
            </div>
          </div>
        </div>
        <div class="bento-remote-clients">${clientsHtml}</div>
        <div class="bento-remote-foot">
          <span class="bento-devices-pane-hint">Port LAN ${esc(info.port)} · mDNS aktif</span>
          <button type="button" class="bento-dev-mini-btn" id="bento-remote-disable-btn">Matikan</button>
        </div>
      </div>
    `;

    const copyBtn = host.querySelector('#bento-remote-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const text = info.pairUrl || info.remoteUrl || '';
        if (navigator.clipboard && text) {
          navigator.clipboard.writeText(text).then(() => deps.showToast('Link NESS Remote HP disalin')).catch(() => {});
        }
      });
    }
    const copyTvBtn = host.querySelector('#bento-remote-copy-tv-btn');
    if (copyTvBtn) {
      copyTvBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const text = info.tvPairUrl || info.tvUrl || '';
        if (navigator.clipboard && text) {
          navigator.clipboard.writeText(text).then(() => deps.showToast('Link Layar Smart TV (/tv) disalin')).catch(() => {});
        }
      });
    }
    const resetBtn = host.querySelector('#bento-remote-reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', (e) => { e.stopPropagation(); resetPin(); });
    const disBtn = host.querySelector('#bento-remote-disable-btn');
    if (disBtn) disBtn.addEventListener('click', (e) => { e.stopPropagation(); disableHub(); });
  }

  function bindAudioEvents() {
    const audio = deps.getAudioEl();
    if (!audio || audio.__nessConnectBound) return;
    audio.__nessConnectBound = true;
    ['play', 'pause', 'seeked', 'volumechange', 'loadedmetadata', 'ended'].forEach((ev) => {
      audio.addEventListener(ev, () => scheduleStatePush(80));
    });
    const volSlider = document.getElementById('bottom-volume-slider');
    if (volSlider) volSlider.addEventListener('input', () => scheduleStatePush(90));
    const muteBtn = document.getElementById('bottom-btn-mute');
    if (muteBtn) muteBtn.addEventListener('click', () => scheduleStatePush(90));
    window.addEventListener('ness-track-changed', () => scheduleStatePush(90));
  }

  function init(options = {}) {
    deps = Object.assign({}, deps, options);
    if (!state.mounted) {
      state.mounted = true;
      bindAudioEvents();
      window.addEventListener('beforeunload', closeDesktopSse);
    }
    let wantAuto = false;
    try { wantAuto = localStorage.getItem(AUTO_START_KEY) === '1'; } catch (_) {}
    if (wantAuto) {
      setTimeout(() => enableHub(false), 900);
    } else {
      renderRemotePane();
    }
  }

  window.NessConnect = {
    init,
    enableHub,
    disableHub,
    resetPin,
    refreshStatus,
    renderRemotePane,
    pushStateNow,
    scheduleStatePush,
    reclaimDesktopOutput,
    getState: () => ({
      enabled: state.enabled,
      port: state.info ? state.info.port : 0,
      pin: state.info ? state.info.pin : '',
      pairUrl: state.info ? state.info.pairUrl : '',
      remoteUrl: state.info ? state.info.remoteUrl : '',
      clientCount: state.clients.length
    })
  };
})();
