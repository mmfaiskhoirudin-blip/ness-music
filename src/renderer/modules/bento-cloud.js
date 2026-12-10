'use strict';

/**
 * NESS Cloud Account & Spotify-Style Multi-Device Connect (Supabase)
 * Mirror of Android NESS Mobile v2.0 `SupabaseCloudClient.kt`:
 *  - Auth: Email/Password Sign-In, Sign-Up, JWT Refresh (`/auth/v1/`)
 *  - Cloud Library Sync: Bidirectional `ness_playlists` (InterMood!) & `ness_liked_tracks`
 *  - Cross-Internet Connect: Phoenix Realtime WebSocket (Presence + Broadcast)
 *    for instant 4G HP <-> Wi-Fi PC playback control & device handoff.
 */
(function initNessCloudModule() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const CFG_KEY = 'ness_cloud_config_v1';
  const USER_KEY = 'ness_cloud_user_v1';
  const DEV_ID_KEY = 'ness_cloud_device_id_v1';

  function getOrCreateDeviceId() {
    try {
      const existing = localStorage.getItem(DEV_ID_KEY);
      if (existing && existing.trim()) return existing.trim();
      const id = 'win_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      localStorage.setItem(DEV_ID_KEY, id);
      return id;
    } catch (_) {
      return 'win_desktop';
    }
  }

  const state = {
    deviceId: getOrCreateDeviceId(),
    deviceName: 'NESS Desktop',
    config: { supabaseUrl: '', supabaseAnonKey: '' },
    user: null,
    ws: null,
    wsEpoch: 0,
    refSeq: 1,
    hbTimer: 0,
    reconnectTimer: 0,
    publishTimer: 0,
    connected: false,
    busy: false,
    syncBusy: false,
    error: '',
    lastSyncLabel: '',
    onlineDevices: [],
    authMode: 'signin', // 'signin' | 'signup'
    showServerConfig: false
  };

  let deps = {
    showToast: () => {},
    getAudioEl: () => document.getElementById('native-audio'),
    getBentoState: () => ({}),
    togglePlay: () => {},
    nextTrack: () => {},
    prevTrack: () => {},
    playTrack: () => {},
    onLibrarySynced: () => {}
  };

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function normalizeSupabaseUrl(raw) {
    const t = String(raw || '').trim().replace(/\/+$/, '');
    if (!t) return '';
    const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
    try {
      const u = new URL(withScheme);
      if (!u.hostname || !u.hostname.includes('.')) return '';
      return `${u.protocol}//${u.host}`;
    } catch (_) {
      return '';
    }
  }

  function isConfigured() {
    return Boolean(state.config.supabaseUrl && /^https?:\/\//i.test(state.config.supabaseUrl) && String(state.config.supabaseAnonKey || '').length >= 20);
  }

  function loadPersisted() {
    try {
      const rawCfg = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (rawCfg && typeof rawCfg === 'object') {
        state.config.supabaseUrl = normalizeSupabaseUrl(rawCfg.supabaseUrl || '');
        state.config.supabaseAnonKey = String(rawCfg.supabaseAnonKey || '').trim();
      }
    } catch (_) {}
    try {
      const rawUser = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      if (rawUser && rawUser.userId && (rawUser.accessToken || rawUser.refreshToken)) {
        state.user = rawUser;
      }
    } catch (_) {}
    state.showServerConfig = !isConfigured();
  }

  function saveConfig(url, anonKey) {
    const cleanUrl = normalizeSupabaseUrl(url);
    const cleanKey = String(anonKey || '').trim();
    if (!cleanUrl || cleanKey.length < 20) {
      state.error = 'URL Supabase (https://...supabase.co) atau Anon Key belum valid.';
      renderCloudPane();
      return false;
    }
    state.config = { supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey };
    state.error = '';
    state.showServerConfig = false;
    try { localStorage.setItem(CFG_KEY, JSON.stringify(state.config)); } catch (_) {}
    deps.showToast('Konfigurasi Supabase Cloud tersimpan');
    renderCloudPane();
    return true;
  }

  function saveUser(u) {
    state.user = u;
    try {
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch (_) {}
  }

  function buildCloudConfigLink() {
    if (!isConfigured()) return '';
    return `ness://cloud?sbUrl=${encodeURIComponent(state.config.supabaseUrl)}&sbKey=${encodeURIComponent(state.config.supabaseAnonKey)}`;
  }

  async function ensureAccessToken() {
    if (!isConfigured() || !state.user) return null;
    if (state.user.accessToken && Date.now() < (state.user.expiresAtMs || 0) - 60000) {
      return state.user.accessToken;
    }
    if (!state.user.refreshToken) return state.user.accessToken || null;
    try {
      const res = await fetch(`${state.config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: state.config.supabaseAnonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: state.user.refreshToken })
      });
      const json = await res.json();
      if (!res.ok || !json.access_token) return null;
      const updated = {
        ...state.user,
        accessToken: json.access_token,
        refreshToken: json.refresh_token || state.user.refreshToken,
        expiresAtMs: Date.now() + Number(json.expires_in || 3600) * 1000
      };
      saveUser(updated);
      return updated.accessToken;
    } catch (_) {
      return null;
    }
  }

  async function authRequest(mode, email, password, displayName) {
    if (!isConfigured()) {
      state.error = 'Isi URL & Anon Key Supabase terlebih dahulu.';
      renderCloudPane();
      return;
    }
    state.busy = true;
    state.error = '';
    renderCloudPane();
    try {
      const isSignup = mode === 'signup';
      const endpoint = isSignup ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
      const payload = isSignup
        ? { email: email.trim(), password, data: { display_name: (displayName || email.split('@')[0]).trim() } }
        : { email: email.trim(), password };
      const res = await fetch(`${state.config.supabaseUrl}${endpoint}`, {
        method: 'POST',
        headers: { apikey: state.config.supabaseAnonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        state.error = json.error_description || json.msg || json.message || `Gagal masuk (HTTP ${res.status})`;
        return;
      }
      if (!json.access_token) {
        state.error = 'Akun dibuat! Cek email untuk konfirmasi lalu klik Masuk.';
        state.authMode = 'signin';
        return;
      }
      const uObj = json.user || {};
      const session = {
        userId: String(uObj.id || ''),
        email: String(uObj.email || email),
        displayName: String((uObj.user_metadata && uObj.user_metadata.display_name) || displayName || email.split('@')[0]),
        accessToken: String(json.access_token),
        refreshToken: String(json.refresh_token || ''),
        expiresAtMs: Date.now() + Number(json.expires_in || 3600) * 1000
      };
      saveUser(session);
      deps.showToast(`Masuk sebagai ${session.displayName}`);
      connectRealtime();
      await syncLibraryNow(false);
    } catch (e) {
      state.error = `Tidak dapat menghubungi Supabase (${e && e.message ? e.message : 'offline'})`;
    } finally {
      state.busy = false;
      renderCloudPane();
    }
  }

  function signOut() {
    disconnectRealtime();
    saveUser(null);
    state.onlineDevices = [];
    state.lastSyncLabel = '';
    deps.showToast('Keluar dari Akun NESS Cloud');
    renderCloudPane();
  }

  function readDesktopPlaylists() {
    let raw = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : null;
    if (!raw || raw.length === 0) {
      try { raw = JSON.parse(localStorage.getItem('devsize_playlists') || '[]'); } catch (_) { raw = []; }
    }
    if (!Array.isArray(raw)) return [];
    const canon = window.NessCanonicalTrack;
    return raw.map((pl, idx) => {
      const tracks = Array.isArray(pl.tracks)
        ? pl.tracks.slice(0, 500).map((t) => (canon ? canon.toCanonicalTrack(t) : t)).filter(Boolean)
        : [];
      return {
        id: String(pl.id || `pl_${idx}`),
        name: String(pl.name || 'Playlist'),
        cover: String(pl.cover || pl.customCover || (tracks[0] && tracks[0].thumbnail) || ''),
        tracks,
        updatedAtMs: Number(pl.updatedAtMs || pl.updatedAt || Date.now())
      };
    });
  }

  function readDesktopLiked() {
    let raw = (window.state && Array.isArray(window.state.likedSongs)) ? window.state.likedSongs : null;
    if (!raw) {
      try { raw = JSON.parse(localStorage.getItem('devsize_liked') || '[]'); } catch (_) { raw = []; }
    }
    if (!Array.isArray(raw)) return [];
    const canon = window.NessCanonicalTrack;
    return raw.slice(0, 500).map((t) => (canon ? canon.toCanonicalTrack(t) : t)).filter(Boolean);
  }

  async function syncLibraryNow(silent = true) {
    const token = await ensureAccessToken();
    if (!token || !state.user) return false;
    state.syncBusy = true;
    renderCloudPane();
    try {
      const uid = state.user.userId;
      const headers = {
        apikey: state.config.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      };
      // 1. Pull remote playlists
      const pullRes = await fetch(
        `${state.config.supabaseUrl}/rest/v1/ness_playlists?user_id=eq.${encodeURIComponent(uid)}&deleted=eq.false`,
        { headers }
      );
      const remotePls = pullRes.ok ? await pullRes.json().catch(() => []) : [];
      const localPls = readDesktopPlaylists();

      // Push all local playlists (including InterMood!) up to Supabase
      for (const pl of localPls) {
        const remote = Array.isArray(remotePls) ? remotePls.find((r) => r.id === pl.id) : null;
        if (!remote || pl.tracks.length >= (Array.isArray(remote.tracks_json) ? remote.tracks_json.length : 0)) {
          await fetch(`${state.config.supabaseUrl}/rest/v1/ness_playlists?on_conflict=user_id,id`, {
            method: 'POST',
            headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({
              id: pl.id,
              user_id: uid,
              name: pl.name,
              cover: pl.cover,
              tracks_json: pl.tracks,
              updated_at: Date.now(),
              deleted: false
            })
          });
        }
      }

      // Merge any mobile-created playlists back into Desktop memory/storage safely
      if (Array.isArray(remotePls) && remotePls.length > 0 && window.state && Array.isArray(window.state.playlists)) {
        const localIds = new Set(window.state.playlists.map((p) => String(p.id)));
        let added = 0;
        for (const r of remotePls) {
          if (r && r.id && !localIds.has(String(r.id)) && Array.isArray(r.tracks_json)) {
            window.state.playlists.push({
              id: String(r.id),
              name: String(r.name || 'Playlist HP'),
              cover: String(r.cover || ''),
              tracks: r.tracks_json,
              updatedAtMs: Number(r.updated_at || Date.now())
            });
            added++;
          }
        }
        if (added > 0) {
          try { localStorage.setItem('devsize_playlists', JSON.stringify(window.state.playlists)); } catch (_) {}
          deps.onLibrarySynced();
        }
      }

      // Push Desktop liked tracks
      const liked = readDesktopLiked();
      if (liked.length > 0) {
        await fetch(`${state.config.supabaseUrl}/rest/v1/ness_liked_tracks?on_conflict=user_id`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            user_id: uid,
            tracks_json: liked,
            updated_at: Date.now()
          })
        });
      }

      state.lastSyncLabel = `Tersinkron (${localPls.length} playlist)`;
      if (!silent) deps.showToast(`Pustaka & ${localPls.length} playlist tersinkron ke Cloud`);
      return true;
    } catch (_) {
      if (!silent) deps.showToast('Sinkron Cloud gagal — cek koneksi atau SQL schema');
      return false;
    } finally {
      state.syncBusy = false;
      renderCloudPane();
    }
  }

  function buildCloudSnapshot() {
    const audio = deps.getAudioEl();
    const bs = (typeof deps.getBentoState === 'function' ? deps.getBentoState() : {}) || {};
    const rawTrack = bs.activeTrack || (window.state && window.state.currentTrack) || null;
    const canon = window.NessCanonicalTrack;
    const track = rawTrack && canon ? canon.toCanonicalTrack(rawTrack) : rawTrack;
    const rawQueue = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : [];
    const queue = rawQueue.slice(0, 30).map((t) => (canon ? canon.toCanonicalTrack(t) : t)).filter(Boolean);
    const queueIndex = (window.state && Number.isFinite(Number(window.state.queueIndex))) ? Number(window.state.queueIndex) : 0;
    const posMs = audio && Number.isFinite(audio.currentTime) ? Math.round(audio.currentTime * 1000) : 0;
    const durMs = audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? Math.round(audio.duration * 1000)
      : (track && track.duration ? Math.round(track.duration * 1000) : 0);

    return {
      user_id: state.user ? state.user.userId : '',
      active_device_id: state.deviceId,
      active_device_name: state.deviceName,
      active_device_type: 'desktop',
      track_json: track || null,
      queue_json: queue,
      queue_index: queueIndex,
      is_playing: Boolean(audio && !audio.paused && !audio.ended),
      position_ms: posMs,
      duration_ms: durMs,
      playback_rate: audio ? Number(audio.playbackRate || 1) : 1,
      volume: audio ? Number(audio.volume) : 0.85,
      updated_at: Date.now()
    };
  }

  function sendBroadcast(eventName, payload) {
    if (!state.ws || state.ws.readyState !== 1 || !state.connected || !state.user) return;
    try {
      state.ws.send(JSON.stringify({
        topic: `realtime:ness_connect_${state.user.userId}`,
        event: 'broadcast',
        ref: String(state.refSeq++),
        payload: { type: 'broadcast', event: eventName, payload }
      }));
    } catch (_) {}
  }

  function schedulePublishState(delayMs = 260) {
    if (!state.connected || !state.user) return;
    clearTimeout(state.publishTimer);
    state.publishTimer = setTimeout(async () => {
      const snap = buildCloudSnapshot();
      sendBroadcast('playback_state', snap);
      const token = await ensureAccessToken();
      if (!token) return;
      fetch(`${state.config.supabaseUrl}/rest/v1/ness_playback_sessions?on_conflict=user_id`, {
        method: 'POST',
        headers: {
          apikey: state.config.supabaseAnonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(snap)
      }).catch(() => {});
    }, delayMs);
  }

  function sendCommandToDevice(action, targetDeviceId, extra = {}) {
    sendBroadcast('playback_cmd', {
      action,
      targetDeviceId,
      senderDeviceId: state.deviceId,
      senderDeviceName: state.deviceName,
      sentAt: Date.now(),
      ...extra
    });
  }

  function transferPlaybackToDevice(dev) {
    if (!dev || !dev.deviceId || dev.isSelf) return;
    const snap = buildCloudSnapshot();
    const audio = deps.getAudioEl();
    if (audio && !audio.paused) {
      try { audio.pause(); } catch (_) {}
    }
    sendCommandToDevice('TRANSFER_IN', dev.deviceId, {
      track: snap.track_json,
      queue: snap.queue_json,
      queueIndex: snap.queue_index,
      positionMs: snap.position_ms,
      isPlaying: true
    });
    deps.showToast(`Memindahkan pemutaran ke ${dev.deviceName}`);
  }

  function handleIncomingCloudCommand(cmd) {
    if (!cmd || cmd.senderDeviceId === state.deviceId) return;
    if (cmd.targetDeviceId && cmd.targetDeviceId !== state.deviceId && cmd.action !== 'RELEASE_PLAYBACK') return;
    const audio = deps.getAudioEl();
    switch (cmd.action) {
      case 'RELEASE_PLAYBACK':
        if (audio && !audio.paused) {
          try { audio.pause(); } catch (_) {}
          deps.showToast(`Pemutaran pindah ke ${cmd.senderDeviceName || 'HP'}`);
        }
        break;
      case 'TRANSFER_IN':
        if (cmd.track && typeof deps.playTrack === 'function') {
          const q = Array.isArray(cmd.queue) && cmd.queue.length > 0 ? cmd.queue : [cmd.track];
          const idx = Number.isFinite(Number(cmd.queueIndex)) ? Number(cmd.queueIndex) : 0;
          deps.playTrack(cmd.track, q, idx);
          if (Number(cmd.positionMs) > 1500 && audio) {
            const targetSec = Number(cmd.positionMs) / 1000;
            const onReady = () => {
              try { audio.currentTime = targetSec; } catch (_) {}
              audio.removeEventListener('loadedmetadata', onReady);
            };
            audio.addEventListener('loadedmetadata', onReady);
          }
          deps.showToast(`Lanjut memutar dari ${cmd.senderDeviceName || 'HP'}`);
          schedulePublishState(500);
        }
        break;
      case 'TOGGLE': deps.togglePlay(); break;
      case 'PLAY': if (audio && audio.paused) deps.togglePlay(); break;
      case 'PAUSE': if (audio && !audio.paused) deps.togglePlay(); break;
      case 'NEXT': deps.nextTrack(); break;
      case 'PREV': deps.prevTrack(); break;
      case 'SEEK':
        if (audio && Number.isFinite(Number(cmd.positionSec))) {
          try { audio.currentTime = Math.max(0, Number(cmd.positionSec)); } catch (_) {}
        }
        break;
      case 'VOLUME':
        if (audio && Number.isFinite(Number(cmd.value))) {
          const v = Math.max(0, Math.min(1, Number(cmd.value)));
          try { audio.volume = v; } catch (_) {}
          const sl = document.getElementById('bottom-volume-slider');
          if (sl) sl.value = String(v);
        }
        break;
      case 'PLAY_TRACK':
        if (cmd.track && typeof deps.playTrack === 'function') {
          deps.playTrack(cmd.track, [cmd.track], 0);
        }
        break;
      default: break;
    }
  }

  function updatePresenceState(payload) {
    const out = [];
    for (const key of Object.keys(payload || {})) {
      const metas = payload[key] && payload[key].metas;
      const m = Array.isArray(metas) ? metas[0] : null;
      if (!m) continue;
      const dId = String(m.deviceId || key);
      out.push({
        deviceId: dId,
        deviceName: String(m.deviceName || 'Perangkat NESS'),
        deviceType: String(m.deviceType || 'android'),
        isSelf: dId === state.deviceId
      });
    }
    state.onlineDevices = out;
    renderCloudPane();
  }

  function applyPresenceDiff(payload) {
    const map = new Map(state.onlineDevices.map((d) => [d.deviceId, d]));
    for (const k of Object.keys((payload && payload.leaves) || {})) map.delete(k);
    for (const k of Object.keys((payload && payload.joins) || {})) {
      const metas = payload.joins[k] && payload.joins[k].metas;
      const m = Array.isArray(metas) ? metas[0] : null;
      if (!m) continue;
      const dId = String(m.deviceId || k);
      map.set(dId, {
        deviceId: dId,
        deviceName: String(m.deviceName || 'Perangkat NESS'),
        deviceType: String(m.deviceType || 'android'),
        isSelf: dId === state.deviceId
      });
    }
    state.onlineDevices = Array.from(map.values());
    renderCloudPane();
  }

  async function connectRealtime() {
    if (!isConfigured() || !state.user) return;
    const token = await ensureAccessToken();
    if (!token) return;
    disconnectRealtime(true);
    const myEpoch = ++state.wsEpoch;
    const wsBase = state.config.supabaseUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(state.config.supabaseAnonKey)}&vsn=1.0.0`;
    const topic = `realtime:ness_connect_${state.user.userId}`;
    try {
      const ws = new WebSocket(wsUrl);
      state.ws = ws;
      ws.onopen = () => {
        if (state.wsEpoch !== myEpoch) { ws.close(); return; }
        state.connected = true;
        ws.send(JSON.stringify({
          topic,
          event: 'phx_join',
          ref: String(state.refSeq++),
          payload: {
            access_token: token,
            config: {
              broadcast: { self: false, ack: false },
              presence: { key: state.deviceId }
            }
          }
        }));
        ws.send(JSON.stringify({
          topic,
          event: 'presence',
          ref: String(state.refSeq++),
          payload: {
            type: 'presence',
            event: 'track',
            payload: {
              deviceId: state.deviceId,
              deviceName: state.deviceName,
              deviceType: 'desktop',
              onlineAt: Date.now()
            }
          }
        }));
        clearInterval(state.hbTimer);
        state.hbTimer = setInterval(() => {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(state.refSeq++) }));
          }
        }, 25000);
        renderCloudPane();
      };
      ws.onmessage = (ev) => {
        if (state.wsEpoch !== myEpoch) return;
        try {
          const frame = JSON.parse(ev.data);
          if (frame.event === 'presence_state') updatePresenceState(frame.payload);
          else if (frame.event === 'presence_diff') applyPresenceDiff(frame.payload);
          else if (frame.event === 'broadcast' && frame.payload && frame.payload.event === 'playback_cmd') {
            handleIncomingCloudCommand(frame.payload.payload);
          }
        } catch (_) {}
      };
      ws.onclose = () => {
        if (state.wsEpoch !== myEpoch) return;
        state.connected = false;
        clearInterval(state.hbTimer);
        renderCloudPane();
        if (state.user && isConfigured()) {
          clearTimeout(state.reconnectTimer);
          state.reconnectTimer = setTimeout(() => connectRealtime(), 4000);
        }
      };
    } catch (_) {}
  }

  function disconnectRealtime(silent = false) {
    state.wsEpoch++;
    clearInterval(state.hbTimer);
    clearTimeout(state.reconnectTimer);
    if (state.ws) {
      try { state.ws.close(); } catch (_) {}
      state.ws = null;
    }
    state.connected = false;
    if (!silent) renderCloudPane();
  }

  function renderCloudPane() {
    const host = document.getElementById('bento-cloud-pane-body');
    if (!host) return;
    const configured = isConfigured();
    const others = state.onlineDevices.filter((d) => !d.isSelf);

    const serverBox = state.showServerConfig ? `
      <div class="bento-cloud-box">
        <div class="bento-remote-label">Konfigurasi Supabase Cloud (Gratis $0/bln)</div>
        <input type="text" class="bento-cloud-input" id="bento-cloud-url" placeholder="https://xxxx.supabase.co" value="${esc(state.config.supabaseUrl)}" />
        <input type="password" class="bento-cloud-input" id="bento-cloud-key" placeholder="Supabase Anon Public Key" value="${esc(state.config.supabaseAnonKey)}" />
        <button type="button" class="bento-remote-primary-btn" id="bento-cloud-save-cfg">Simpan Konfigurasi</button>
      </div>
    ` : '';

    if (state.user) {
      const devicesHtml = others.length > 0
        ? others.map((d) => `
            <div class="bento-cloud-dev-row">
              <div>
                <div class="bento-cloud-dev-name">${esc(d.deviceName)}</div>
                <div class="bento-cloud-dev-sub">Online · Akun sama (4G / Wi-Fi)</div>
              </div>
              <button type="button" class="bento-dev-mini-btn" data-transfer-dev="${esc(d.deviceId)}">Pindah ke HP</button>
            </div>
          `).join('')
        : '<div class="bento-remote-client-empty">Buka NESS Mobile v2.0 dengan akun yang sama agar muncul di sini (jalan di 4G &amp; Wi-Fi).</div>';

      host.innerHTML = `
        <div class="bento-cloud-wrap">
          <div class="bento-cloud-profile">
            <div>
              <div class="bento-cloud-name">${esc(state.user.displayName)}</div>
              <div class="bento-cloud-email">${esc(state.user.email)} · <span style="color:#34D399">${state.connected ? 'Realtime Aktif' : 'Menghubungkan...'}</span></div>
              ${state.lastSyncLabel ? `<div class="bento-cloud-sync-tag">${esc(state.lastSyncLabel)}</div>` : ''}
            </div>
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-logout">Keluar</button>
          </div>
          <div class="bento-remote-actions">
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-sync-btn">${state.syncBusy ? 'Menyinkron...' : 'Sinkron InterMood'}</button>
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-copy-link">Salin Link Cloud HP</button>
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-toggle-srv">${state.showServerConfig ? 'Tutup Server' : 'Server'}</button>
          </div>
          ${serverBox}
          <div class="bento-remote-label" style="margin-top:4px;">Perangkat Akun Online</div>
          <div class="bento-cloud-dev-list">${devicesHtml}</div>
          ${state.error ? `<div class="bento-cloud-err">${esc(state.error)}</div>` : ''}
        </div>
      `;
    } else {
      const authForm = configured ? `
        <div class="bento-cloud-box">
          <div class="bento-cloud-mode-row">
            <button type="button" class="bento-dev-mini-btn ${state.authMode === 'signin' ? 'is-selected' : ''}" id="bento-cloud-tab-in">Masuk</button>
            <button type="button" class="bento-dev-mini-btn ${state.authMode === 'signup' ? 'is-selected' : ''}" id="bento-cloud-tab-up">Daftar Baru</button>
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-copy-link">Link Cloud HP</button>
          </div>
          ${state.authMode === 'signup' ? '<input type="text" class="bento-cloud-input" id="bento-cloud-name" placeholder="Nama tampilan" />' : ''}
          <input type="email" class="bento-cloud-input" id="bento-cloud-email" placeholder="Email akun NESS" />
          <input type="password" class="bento-cloud-input" id="bento-cloud-pass" placeholder="Kata sandi (min. 6 karakter)" />
          <button type="button" class="bento-remote-primary-btn" id="bento-cloud-submit" ${state.busy ? 'disabled' : ''}>
            ${state.busy ? 'Memproses...' : (state.authMode === 'signup' ? 'Buat Akun NESS Cloud' : 'Masuk Akun NESS Cloud')}
          </button>
        </div>
      ` : '';

      host.innerHTML = `
        <div class="bento-cloud-wrap">
          <div class="bento-remote-off-title">Akun NESS Cloud (Spotify Connect)</div>
          <div class="bento-remote-off-desc">Login dengan akun yang sama di Desktop &amp; HP Android untuk sinkron otomatis playlist <b>InterMood</b> dan kontrol lintas jaringan (4G ↔ Wi-Fi).</div>
          <div class="bento-remote-actions">
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-toggle-srv">${state.showServerConfig ? 'Sembunyikan Server' : 'Atur Supabase'}</button>
          </div>
          ${serverBox}
          ${authForm}
          ${state.error ? `<div class="bento-cloud-err">${esc(state.error)}</div>` : ''}
        </div>
      `;
    }

    const bind = (id, fn) => {
      const el = host.querySelector(`#${id}`);
      if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    bind('bento-cloud-toggle-srv', () => { state.showServerConfig = !state.showServerConfig; renderCloudPane(); });
    bind('bento-cloud-save-cfg', () => {
      const u = host.querySelector('#bento-cloud-url')?.value || '';
      const k = host.querySelector('#bento-cloud-key')?.value || '';
      saveConfig(u, k);
    });
    bind('bento-cloud-tab-in', () => { state.authMode = 'signin'; renderCloudPane(); });
    bind('bento-cloud-tab-up', () => { state.authMode = 'signup'; renderCloudPane(); });
    bind('bento-cloud-submit', () => {
      const em = host.querySelector('#bento-cloud-email')?.value || '';
      const pw = host.querySelector('#bento-cloud-pass')?.value || '';
      const nm = host.querySelector('#bento-cloud-name')?.value || '';
      authRequest(state.authMode, em, pw, nm);
    });
    bind('bento-cloud-logout', signOut);
    bind('bento-cloud-sync-btn', () => syncLibraryNow(false));
    bind('bento-cloud-copy-link', () => {
      const link = buildCloudConfigLink();
      if (link && navigator.clipboard) {
        navigator.clipboard.writeText(link).then(() => deps.showToast('Link Cloud HP disalin — tempel di tab Akun NESS Mobile')).catch(() => {});
      }
    });
    host.querySelectorAll('[data-transfer-dev]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dev = state.onlineDevices.find((d) => d.deviceId === btn.dataset.transferDev);
        if (dev) transferPlaybackToDevice(dev);
      });
    });
  }

  function bindAudioEvents() {
    const audio = deps.getAudioEl();
    if (!audio || audio.__nessCloudBound) return;
    audio.__nessCloudBound = true;
    ['play', 'pause', 'seeked', 'volumechange', 'loadedmetadata'].forEach((ev) => {
      audio.addEventListener(ev, () => schedulePublishState(180));
    });
    window.addEventListener('ness-track-changed', () => schedulePublishState(200));
  }

  function init(options = {}) {
    deps = Object.assign({}, deps, options);
    loadPersisted();
    bindAudioEvents();
    renderCloudPane();
    if (isConfigured() && state.user) {
      setTimeout(() => {
        connectRealtime();
        syncLibraryNow(true);
      }, 1200);
    }
  }

  window.NessCloud = {
    init,
    renderCloudPane,
    syncLibraryNow,
    connectRealtime,
    disconnectRealtime,
    getState: () => ({
      configured: isConfigured(),
      signedIn: Boolean(state.user),
      connected: state.connected,
      onlineDevices: state.onlineDevices.slice()
    })
  };
})();
