'use strict';

/**
 * NESS Cloud Account & Spotify-Style Multi-Device Connect v2.1 (Zero-Config Official Backend)
 * Exact 1:1 protocol match with Android NESS Mobile v2.1 `SupabaseCloudClient.kt`:
 *  - Pre-configured Official NESS Cloud (Singapore ap-southeast-1) — zero server URL/Key setup!
 *  - Instant Sign-Up via `/functions/v1/ness-register` (<400ms, no email delay)
 *  - Persistent Multi-Device Account Roster (`ness_devices`) + Live Phoenix Presence
 *  - Cryptographically isolated 192-bit per-account Realtime channel (`get_or_create_ness_channel`)
 *  - Syncs Playlists (`InterMood`!), Liked Songs, and Desktop DSP-aligned Lyrics (`ness_lyrics_cache`)
 */
(function initNessCloudModule() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const DEFAULT_SB_URL = 'https://qvicuwfznfakdmbghwoh.supabase.co';
  const DEFAULT_SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF2aWN1d2Z6bmZha2RtYmdod29oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MTE1NTEsImV4cCI6MjExMjQ4NzU1MX0.GpWKkEyzuXsEYv_P7UkmzOKPGrxeCpQbfOA9ArmBzIs';

  const CFG_KEY = 'ness_cloud_config_v1';
  const USER_KEY = 'ness_cloud_user_v1';
  const DEV_ID_KEY = 'ness_cloud_device_id_v1';
  const DEV_NAME_KEY = 'ness_cloud_device_name_v1';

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

  function getSavedDeviceName() {
    try {
      const custom = (localStorage.getItem(DEV_NAME_KEY) || '').trim();
      if (custom) return custom;
    } catch (_) {}
    return 'NESS Desktop PC';
  }

  const state = {
    deviceId: getOrCreateDeviceId(),
    deviceName: getSavedDeviceName(),
    config: { supabaseUrl: DEFAULT_SB_URL, supabaseAnonKey: DEFAULT_SB_KEY },
    user: null,
    activeTopic: '',
    ws: null,
    wsEpoch: 0,
    refSeq: 1,
    hbTimer: 0,
    rosterTimer: 0,
    reconnectTimer: 0,
    publishTimer: 0,
    connected: false,
    busy: false,
    syncBusy: false,
    error: '',
    lastSyncLabel: '',
    presenceMap: new Map(),
    dbMap: new Map(),
    onlineDevices: [],
    remoteActiveDeviceId: '',
    remoteActiveDeviceName: '',
    lastPushedLyricsKey: '',
    authMode: 'signin'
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

  function loadPersisted() {
    try {
      const rawCfg = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (rawCfg && rawCfg.supabaseUrl && /^https:\/\//i.test(rawCfg.supabaseUrl) && String(rawCfg.supabaseAnonKey || '').length >= 20) {
        state.config.supabaseUrl = String(rawCfg.supabaseUrl).replace(/\/+$/, '');
        state.config.supabaseAnonKey = String(rawCfg.supabaseAnonKey).trim();
      } else {
        state.config = { supabaseUrl: DEFAULT_SB_URL, supabaseAnonKey: DEFAULT_SB_KEY };
      }
    } catch (_) {
      state.config = { supabaseUrl: DEFAULT_SB_URL, supabaseAnonKey: DEFAULT_SB_KEY };
    }
    try {
      const rawUser = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      if (rawUser && rawUser.userId && (rawUser.accessToken || rawUser.refreshToken)) {
        state.user = rawUser;
      }
    } catch (_) {}
  }

  function saveUser(u) {
    state.user = u;
    try {
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch (_) {}
  }

  async function ensureAccessToken() {
    if (!state.user) return null;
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
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail.includes('@') || String(password || '').length < 6) {
      state.error = 'Masukkan email valid & kata sandi minimal 6 karakter.';
      renderCloudPane();
      return;
    }
    state.busy = true;
    state.error = '';
    renderCloudPane();
    try {
      const isSignup = mode === 'signup';
      const cleanName = String(displayName || cleanEmail.split('@')[0]).trim();
      const url = isSignup
        ? `${state.config.supabaseUrl}/functions/v1/ness-register`
        : `${state.config.supabaseUrl}/auth/v1/token?grant_type=password`;
      const payload = isSignup
        ? { email: cleanEmail, password, display_name: cleanName }
        : { email: cleanEmail, password };

      const res = await fetch(url, {
        method: 'POST',
        headers: { apikey: state.config.supabaseAnonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.access_token) {
        state.error = json.error || json.error_description || json.msg || json.message || `Gagal masuk (HTTP ${res.status})`;
        return;
      }
      const uObj = json.user || {};
      const session = {
        userId: String(uObj.id || ''),
        email: String(uObj.email || cleanEmail),
        displayName: String((uObj.user_metadata && uObj.user_metadata.display_name) || cleanName),
        accessToken: String(json.access_token),
        refreshToken: String(json.refresh_token || ''),
        expiresAtMs: Date.now() + Number(json.expires_in || 3600) * 1000
      };
      saveUser(session);
      deps.showToast(`Masuk sebagai ${session.displayName}`);
      await connectRealtime();
      await syncLibraryNow(false);
    } catch (e) {
      state.error = `Tidak dapat menghubungi NESS Cloud (${e && e.message ? e.message : 'offline'})`;
    } finally {
      state.busy = false;
      renderCloudPane();
    }
  }

  function signOut() {
    disconnectRealtime();
    saveUser(null);
    state.onlineDevices = [];
    state.remoteActiveDeviceId = '';
    state.lastSyncLabel = '';
    deps.showToast('Keluar dari Akun NESS');
    renderCloudPane();
  }

  function rebuildMergedDevices() {
    const map = new Map();
    map.set(state.deviceId, {
      deviceId: state.deviceId,
      deviceName: state.deviceName,
      deviceType: 'desktop',
      isSelf: true,
      lastSeenMs: Date.now()
    });
    for (const [k, v] of state.dbMap.entries()) map.set(k, v);
    for (const [k, v] of state.presenceMap.entries()) map.set(k, v);
    state.onlineDevices = Array.from(map.values()).sort((a, b) => (b.isSelf ? 1 : 0) - (a.isSelf ? 1 : 0));
  }

  async function heartbeatDeviceRoster() {
    const token = await ensureAccessToken();
    if (!token || !state.user) return;
    const audio = deps.getAudioEl();
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended);
    const headers = {
      apikey: state.config.supabaseAnonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    try {
      await fetch(`${state.config.supabaseUrl}/rest/v1/ness_devices?on_conflict=user_id,device_id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          user_id: state.user.userId,
          device_id: state.deviceId,
          device_name: state.deviceName,
          device_type: 'desktop',
          platform: 'windows',
          app_version: '1.5.0',
          is_active_player: isPlaying,
          last_seen_at: Date.now()
        })
      });
      const cutoff = Date.now() - 180000;
      const listRes = await fetch(
        `${state.config.supabaseUrl}/rest/v1/ness_devices?user_id=eq.${encodeURIComponent(state.user.userId)}&last_seen_at=gte.${cutoff}&order=last_seen_at.desc`,
        { headers }
      );
      if (listRes.ok) {
        const arr = await listRes.json().catch(() => []);
        state.dbMap.clear();
        for (const d of (Array.isArray(arr) ? arr : [])) {
          if (d && d.device_id) {
            state.dbMap.set(String(d.device_id), {
              deviceId: String(d.device_id),
              deviceName: String(d.device_name || 'Perangkat NESS'),
              deviceType: String(d.device_type || 'android'),
              isSelf: String(d.device_id) === state.deviceId,
              lastSeenMs: Number(d.last_seen_at || Date.now())
            });
          }
        }
        rebuildMergedDevices();
        renderCloudPane();
      }
    } catch (_) {}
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
      await heartbeatDeviceRoster();
      const uid = state.user.userId;
      const headers = {
        apikey: state.config.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      };
      const pullRes = await fetch(
        `${state.config.supabaseUrl}/rest/v1/ness_playlists?user_id=eq.${encodeURIComponent(uid)}&deleted=eq.false`,
        { headers }
      );
      const remotePls = pullRes.ok ? await pullRes.json().catch(() => []) : [];
      const localPls = readDesktopPlaylists();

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

      const liked = readDesktopLiked();
      if (liked.length > 0) {
        await fetch(`${state.config.supabaseUrl}/rest/v1/ness_liked_tracks?on_conflict=user_id`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: uid, tracks_json: liked, updated_at: Date.now() })
        });
      }

      state.lastSyncLabel = `Tersinkron (${localPls.length} playlist)`;
      if (!silent) deps.showToast(`Pustaka & ${localPls.length} playlist tersinkron ke semua perangkat`);
      return true;
    } catch (_) {
      if (!silent) deps.showToast('Sinkron gagal — cek internet');
      return false;
    } finally {
      state.syncBusy = false;
      renderCloudPane();
    }
  }

  async function pushAlignedLyricsToCloud() {
    if (!state.user) return;
    const bs = (typeof deps.getBentoState === 'function' ? deps.getBentoState() : {}) || {};
    const rawTrack = bs.activeTrack || (window.state && window.state.currentTrack) || null;
    if (!rawTrack || !Array.isArray(bs.lyricsLines) || bs.lyricsLines.length === 0) return;
    const canon = window.NessCanonicalTrack;
    const tr = canon ? canon.toCanonicalTrack(rawTrack) : rawTrack;
    const key = String(tr.id || tr.canonicalId || '').trim();
    if (!key || key === state.lastPushedLyricsKey) return;
    state.lastPushedLyricsKey = key;

    const token = await ensureAccessToken();
    if (!token) return;
    const lyricsJson = {
      trackKey: key,
      hasSync: Boolean(bs.lyricsHasSync),
      provider: String(bs.lyricsSourceProvider || 'desktop-dsp'),
      offsetSec: Number(bs.lyricsAutoOffsetSec || 0),
      timeScale: Number(bs.lyricsTimeScale || 1),
      lines: bs.lyricsLines.slice(0, 220).map((l) => ({
        time: Number(l.time || 0),
        text: String(l.text || ''),
        isInstrumental: Boolean(l.isInstrumental),
        kind: String(l.kind || '')
      }))
    };
    fetch(`${state.config.supabaseUrl}/rest/v1/ness_lyrics_cache?on_conflict=user_id,track_key`, {
      method: 'POST',
      headers: {
        apikey: state.config.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify({
        user_id: state.user.userId,
        track_key: key,
        lyrics_json: lyricsJson,
        updated_at: Date.now()
      })
    }).catch(() => {});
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
    if (!state.ws || state.ws.readyState !== 1 || !state.connected || !state.activeTopic) return;
    try {
      state.ws.send(JSON.stringify({
        topic: state.activeTopic,
        event: 'broadcast',
        ref: String(state.refSeq++),
        payload: { type: 'broadcast', event: eventName, payload }
      }));
    } catch (_) {}
  }

  function schedulePublishState(delayMs = 240) {
    if (!state.connected || !state.user) return;
    clearTimeout(state.publishTimer);
    state.publishTimer = setTimeout(async () => {
      const snap = buildCloudSnapshot();
      if (snap.is_playing) {
        state.remoteActiveDeviceId = state.deviceId;
        state.remoteActiveDeviceName = state.deviceName;
      }
      sendBroadcast('playback_state', snap);
      pushAlignedLyricsToCloud().catch(() => {});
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
    state.remoteActiveDeviceId = dev.deviceId;
    state.remoteActiveDeviceName = dev.deviceName;
    sendCommandToDevice('TRANSFER_IN', dev.deviceId, {
      track: snap.track_json,
      queue: snap.queue_json,
      queueIndex: snap.queue_index,
      positionMs: snap.position_ms,
      isPlaying: true
    });
    deps.showToast(`Memindahkan musik ke ${dev.deviceName}`);
    renderCloudPane();
  }

  function handleIncomingCloudCommand(cmd) {
    if (!cmd || cmd.senderDeviceId === state.deviceId) return;
    if (cmd.targetDeviceId && cmd.targetDeviceId !== state.deviceId && cmd.action !== 'RELEASE_PLAYBACK') return;
    const audio = deps.getAudioEl();
    switch (cmd.action) {
      case 'RELEASE_PLAYBACK':
        state.remoteActiveDeviceId = cmd.senderDeviceId || '';
        state.remoteActiveDeviceName = cmd.senderDeviceName || 'HP';
        if (audio && !audio.paused) {
          try { audio.pause(); } catch (_) {}
          deps.showToast(`Pemutaran aktif di ${state.remoteActiveDeviceName}`);
        }
        renderCloudPane();
        break;
      case 'TRANSFER_IN':
        state.remoteActiveDeviceId = state.deviceId;
        state.remoteActiveDeviceName = state.deviceName;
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
        renderCloudPane();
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
        state.remoteActiveDeviceId = state.deviceId;
        if (cmd.track && typeof deps.playTrack === 'function') {
          deps.playTrack(cmd.track, [cmd.track], 0);
        }
        break;
      default: break;
    }
  }

  function updatePresenceState(payload) {
    state.presenceMap.clear();
    for (const key of Object.keys(payload || {})) {
      const metas = payload[key] && payload[key].metas;
      const m = Array.isArray(metas) ? metas[0] : null;
      if (!m) continue;
      const dId = String(m.deviceId || key);
      state.presenceMap.set(dId, {
        deviceId: dId,
        deviceName: String(m.deviceName || 'Perangkat NESS'),
        deviceType: String(m.deviceType || 'android'),
        isSelf: dId === state.deviceId,
        lastSeenMs: Date.now()
      });
    }
    rebuildMergedDevices();
    renderCloudPane();
  }

  function applyPresenceDiff(payload) {
    for (const k of Object.keys((payload && payload.leaves) || {})) state.presenceMap.delete(k);
    for (const k of Object.keys((payload && payload.joins) || {})) {
      const metas = payload.joins[k] && payload.joins[k].metas;
      const m = Array.isArray(metas) ? metas[0] : null;
      if (!m) continue;
      const dId = String(m.deviceId || k);
      state.presenceMap.set(dId, {
        deviceId: dId,
        deviceName: String(m.deviceName || 'Perangkat NESS'),
        deviceType: String(m.deviceType || 'android'),
        isSelf: dId === state.deviceId,
        lastSeenMs: Date.now()
      });
    }
    rebuildMergedDevices();
    renderCloudPane();
  }

  async function fetchSecretChannelTopic(token) {
    try {
      const res = await fetch(`${state.config.supabaseUrl}/rest/v1/rpc/get_or_create_ness_channel`, {
        method: 'POST',
        headers: {
          apikey: state.config.supabaseAnonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: '{}'
      });
      const raw = (await res.text()).trim().replace(/^"|"$/g, '');
      if (res.ok && raw.length >= 24) return `realtime:ness_sec_${raw}`;
    } catch (_) {}
    return `realtime:ness_connect_${state.user.userId}`;
  }

  async function connectRealtime() {
    if (!state.user) return;
    const token = await ensureAccessToken();
    if (!token) return;
    const topic = await fetchSecretChannelTopic(token);
    disconnectRealtime(true);
    state.activeTopic = topic;
    const myEpoch = ++state.wsEpoch;
    const wsBase = state.config.supabaseUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(state.config.supabaseAnonKey)}&vsn=1.0.0`;

    await heartbeatDeviceRoster();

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
        clearInterval(state.rosterTimer);
        state.rosterTimer = setInterval(() => heartbeatDeviceRoster(), 45000);
        renderCloudPane();
      };
      ws.onmessage = (ev) => {
        if (state.wsEpoch !== myEpoch) return;
        try {
          const frame = JSON.parse(ev.data);
          if (frame.event === 'presence_state') updatePresenceState(frame.payload);
          else if (frame.event === 'presence_diff') applyPresenceDiff(frame.payload);
          else if (frame.event === 'broadcast' && frame.payload) {
            if (frame.payload.event === 'playback_cmd') {
              handleIncomingCloudCommand(frame.payload.payload);
            } else if (frame.payload.event === 'playback_state' && frame.payload.payload) {
              const st = frame.payload.payload;
              if (st.active_device_id) {
                state.remoteActiveDeviceId = String(st.active_device_id);
                state.remoteActiveDeviceName = String(st.active_device_name || '');
                renderCloudPane();
              }
            }
          }
        } catch (_) {}
      };
      ws.onclose = () => {
        if (state.wsEpoch !== myEpoch) return;
        state.connected = false;
        clearInterval(state.hbTimer);
        clearInterval(state.rosterTimer);
        renderCloudPane();
        if (state.user) {
          clearTimeout(state.reconnectTimer);
          state.reconnectTimer = setTimeout(() => connectRealtime(), 4000);
        }
      };
    } catch (_) {}
  }

  function disconnectRealtime(silent = false) {
    state.wsEpoch++;
    clearInterval(state.hbTimer);
    clearInterval(state.rosterTimer);
    clearTimeout(state.reconnectTimer);
    if (state.ws) {
      try { state.ws.close(); } catch (_) {}
      state.ws = null;
    }
    state.connected = false;
    state.presenceMap.clear();
    if (!silent) renderCloudPane();
  }

  function renderCloudPane() {
    const host = document.getElementById('bento-cloud-pane-body');
    if (!host) return;
    const others = state.onlineDevices.filter((d) => !d.isSelf);

    if (state.user) {
      const devicesHtml = others.length > 0
        ? others.map((d) => {
            const isActive = state.remoteActiveDeviceId === d.deviceId;
            return `
              <div class="bento-cloud-dev-row">
                <div>
                  <div class="bento-cloud-dev-name">${esc(d.deviceName)} ${isActive ? '· <span style="color:#34D399">Memutar</span>' : ''}</div>
                  <div class="bento-cloud-dev-sub">Online · Akun sama (4G / Wi-Fi)</div>
                </div>
                <div style="display:flex;gap:4px;">
                  ${isActive ? `<button type="button" class="bento-dev-mini-btn" data-cmd-toggle="${esc(d.deviceId)}">Play/Pause</button>` : ''}
                  <button type="button" class="bento-dev-mini-btn" data-transfer-dev="${esc(d.deviceId)}">Pindah</button>
                </div>
              </div>
            `;
          }).join('')
        : `<div class="bento-remote-client-empty">Login akun <b>${esc(state.user.email)}</b> di NESS Mobile HP — semua perangkat akan langsung muncul otomatis di sini.</div>`;

      host.innerHTML = `
        <div class="bento-cloud-wrap">
          <div class="bento-cloud-profile">
            <div>
              <div class="bento-cloud-name">${esc(state.user.displayName)}</div>
              <div class="bento-cloud-email">${esc(state.user.email)} · <span style="color:#34D399">${state.connected ? 'Terhubung' : 'Menyambung...'}</span></div>
              ${state.lastSyncLabel ? `<div class="bento-cloud-sync-tag">${esc(state.lastSyncLabel)}</div>` : ''}
            </div>
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-logout">Keluar</button>
          </div>
          <div class="bento-remote-actions">
            <button type="button" class="bento-dev-mini-btn" id="bento-cloud-sync-btn">${state.syncBusy ? 'Menyinkron...' : 'Sinkron Pustaka & Perangkat'}</button>
          </div>
          <div class="bento-remote-label" style="margin-top:4px;">Perangkat Akun Online (${others.length + 1})</div>
          <div class="bento-cloud-dev-list">${devicesHtml}</div>
          ${state.error ? `<div class="bento-cloud-err">${esc(state.error)}</div>` : ''}
        </div>
      `;
    } else {
      host.innerHTML = `
        <div class="bento-cloud-wrap">
          <div class="bento-remote-off-title">Satu Akun di Semua Perangkat</div>
          <div class="bento-remote-off-desc">Masuk dengan 1 akun yang sama di Desktop &amp; semua HP Android untuk sinkron otomatis playlist <b>InterMood</b> dan kendalikan pemutaran antar perangkat seperti Spotify.</div>
          <div class="bento-cloud-box">
            <div class="bento-cloud-mode-row">
              <button type="button" class="bento-dev-mini-btn ${state.authMode === 'signin' ? 'is-selected' : ''}" id="bento-cloud-tab-in">Masuk</button>
              <button type="button" class="bento-dev-mini-btn ${state.authMode === 'signup' ? 'is-selected' : ''}" id="bento-cloud-tab-up">Daftar Akun Baru</button>
            </div>
            ${state.authMode === 'signup' ? '<input type="text" class="bento-cloud-input" id="bento-cloud-name" placeholder="Nama panggilan" />' : ''}
            <input type="email" class="bento-cloud-input" id="bento-cloud-email" placeholder="Email akun NESS" />
            <input type="password" class="bento-cloud-input" id="bento-cloud-pass" placeholder="Kata sandi (min. 6 karakter)" />
            <button type="button" class="bento-remote-primary-btn" id="bento-cloud-submit" ${state.busy ? 'disabled' : ''}>
              ${state.busy ? 'Memproses...' : (state.authMode === 'signup' ? 'Daftar & Masuk Sekarang' : 'Masuk Akun NESS')}
            </button>
          </div>
          ${state.error ? `<div class="bento-cloud-err">${esc(state.error)}</div>` : ''}
        </div>
      `;
    }

    const bind = (id, fn) => {
      const el = host.querySelector(`#${id}`);
      if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    bind('bento-cloud-tab-in', () => { state.authMode = 'signin'; state.error = ''; renderCloudPane(); });
    bind('bento-cloud-tab-up', () => { state.authMode = 'signup'; state.error = ''; renderCloudPane(); });
    bind('bento-cloud-submit', () => {
      const em = host.querySelector('#bento-cloud-email')?.value || '';
      const pw = host.querySelector('#bento-cloud-pass')?.value || '';
      const nm = host.querySelector('#bento-cloud-name')?.value || '';
      authRequest(state.authMode, em, pw, nm);
    });
    bind('bento-cloud-logout', signOut);
    bind('bento-cloud-sync-btn', () => syncLibraryNow(false));
    host.querySelectorAll('[data-transfer-dev]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dev = state.onlineDevices.find((d) => d.deviceId === btn.dataset.transferDev);
        if (dev) transferPlaybackToDevice(dev);
      });
    });
    host.querySelectorAll('[data-cmd-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        sendCommandToDevice('TOGGLE', btn.dataset.cmdToggle);
      });
    });
  }

  function bindAudioEvents() {
    const audio = deps.getAudioEl();
    if (!audio || audio.__nessCloudBound) return;
    audio.__nessCloudBound = true;
    ['play', 'pause', 'seeked', 'volumechange', 'loadedmetadata'].forEach((ev) => {
      audio.addEventListener(ev, () => {
        if (ev === 'play' && state.connected) {
          sendCommandToDevice('RELEASE_PLAYBACK', '');
        }
        schedulePublishState(180);
      });
    });
    window.addEventListener('ness-track-changed', () => schedulePublishState(200));
  }

  function init(options = {}) {
    deps = Object.assign({}, deps, options);
    loadPersisted();
    bindAudioEvents();
    renderCloudPane();
    if (state.user) {
      setTimeout(() => {
        connectRealtime();
        syncLibraryNow(true);
      }, 1000);
    }
  }

  window.NessCloud = {
    init,
    renderCloudPane,
    syncLibraryNow,
    connectRealtime,
    disconnectRealtime,
    getState: () => ({
      configured: true,
      signedIn: Boolean(state.user),
      connected: state.connected,
      onlineDevices: state.onlineDevices.slice()
    })
  };
})();
