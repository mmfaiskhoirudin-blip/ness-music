'use strict';

/**
 * NESS In-App Devices, Bluetooth Pairing & Smart TV Cast Controller
 * Modular UI controller extracted from bento-app.js.
 * Runs 100% inside NESS:
 *  - Local audio output switching via setSinkId
 *  - In-app Windows Bluetooth paired listing, nearby discovery, pairing & A2DP connect
 *  - In-app Smart TV & Wi-Fi Speaker discovery + casting (Chromecast / Google TV + DLNA/UPnP)
 */
(function initNessDevicesModule() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const ICONS = {
    speaker: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><line x1="12" y1="6" x2="12.01" y2="6"/></svg>',
    bluetooth: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5"/></svg>',
    tv: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
    cast: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><line x1="2" y1="20" x2="2.01" y2="20"/></svg>',
    phone: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
    cloud: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>',
    check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>'
  };

  const devState = {
    open: false,
    tab: 'local', // 'local' | 'bluetooth' | 'cast' | 'remote'
    activeOutputDeviceId: 'default',
    activeOutputLabel: 'Default Sistem',
    btPaired: [],
    btNearby: [],
    btLoading: false,
    btScanning: false,
    castDevices: [],
    castLoading: false,
    activeCast: null,
    remoteAudioOwner: null, // { id, name } when a phone owns exclusive audio
    lanIp: ''
  };

  let castLoadSeq = 0;
  let lastCastSrc = '';
  let staleSrcBeforeTrackSwitch = '';
  let castSwitchingUntil = 0;
  let suppressCastEchoUntil = 0;
  let castVolTimer = 0;

  function markExternalControlEcho(ms = 800) {
    suppressCastEchoUntil = Math.max(suppressCastEchoUntil, Date.now() + ms);
  }

  function syncExclusiveDesktopMute() {
    const shouldSilenceLaptop = Boolean((devState.activeCast && devState.activeCast.device) || devState.remoteAudioOwner);
    const audio = deps.getAudioEl();
    if (window.audioEngine && typeof window.audioEngine.setExternalOutputMuted === 'function') {
      try { window.audioEngine.setExternalOutputMuted(shouldSilenceLaptop); } catch (_) {}
    }
    if (audio) {
      try {
        if (shouldSilenceLaptop) {
          audio.muted = true;
        } else {
          const userMuted = Boolean((window.state && window.state.isMuted) || (window.audioEngine && window.audioEngine.isMuted));
          audio.muted = (window.audioEngine && window.audioEngine.graphInitialized) ? false : userMuted;
        }
      } catch (_) {}
    }
  }

  function forwardVolumeToCast(vol) {
    if (!devState.activeCast || !devState.activeCast.device) return;
    if (Date.now() < suppressCastEchoUntil) return;
    const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
    clearTimeout(castVolTimer);
    castVolTimer = setTimeout(() => {
      sendCastControl('volume', clamped).catch(() => {});
    }, 90);
  }

  function setRemoteAudioOwner(owner) {
    devState.remoteAudioOwner = (owner && owner.id) ? { id: owner.id, name: owner.name || 'HP Remote' } : null;
    syncExclusiveDesktopMute();
    updateTriggerBadge();
    renderCastList();
    if (devState.open && devState.tab === 'local') {
      refreshLocalOutputs().catch(() => {});
    }
  }

  let deps = {
    apiUrl: async (p) => `http://127.0.0.1:${(window.state && window.state.serverPort) || (typeof window.getNessServerPort === 'function' ? window.getNessServerPort() : 38479)}${p}`,
    showToast: () => {},
    getAudioEl: () => document.getElementById('native-audio'),
    getActiveTrack: () => (window.state && window.state.currentTrack) || null
  };

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function classifyOutputDevice(label) {
    const low = String(label || '').toLowerCase();
    if (/(bluetooth|airpods|buds|headphone|headset|wh-|wf-|jbl|bose|marshall|earphone|tws|hands-free|beats|tozo|sony\s+w)/i.test(low)) {
      return { kind: 'bluetooth', icon: ICONS.bluetooth, tag: 'Bluetooth' };
    }
    if (/(tv|hdmi|displayport|samsung|lg\s|bravia|roku|chromecast|nvidia\s+high|amd\s+high|intel.*display|monitor|projector)/i.test(low)) {
      return { kind: 'tv', icon: ICONS.tv, tag: 'TV / HDMI' };
    }
    return { kind: 'speaker', icon: ICONS.speaker, tag: 'Speaker' };
  }

  function authHeaders() {
    const tok = (window.electronAPI && window.electronAPI.serverToken) || '';
    return tok ? { 'x-riff-token': tok, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
  }

  function updateTriggerBadge() {
    const btn = document.getElementById('bottom-btn-devices');
    const sub = document.getElementById('bento-devices-active-sub');
    const isCasting = Boolean(devState.activeCast && devState.activeCast.device);
    const isPhoneAudio = Boolean(!isCasting && devState.remoteAudioOwner);
    const isExternal = isCasting || isPhoneAudio || (devState.activeOutputDeviceId && devState.activeOutputDeviceId !== 'default');
    const label = isCasting
      ? `TV: ${devState.activeCast.device.name} (Laptop diam)`
      : (isPhoneAudio
        ? `HP: ${devState.remoteAudioOwner.name} (Laptop diam)`
        : `Output: ${devState.activeOutputLabel}`);
    if (btn) {
      btn.classList.toggle('has-external-device', isExternal);
      btn.title = isExternal
        ? `${label} · Klik untuk kelola perangkat`
        : 'Hubungkan ke TV / Bluetooth / Speaker / Remote HP';
    }
    if (sub) sub.textContent = label;
  }

  function buildPopoverMarkup() {
    return `
      <div class="bento-devices-head">
        <div class="bento-devices-head-info">
          <div class="bento-devices-title">Hubungkan Perangkat</div>
          <div class="bento-devices-sub" id="bento-devices-active-sub">Output: Default Sistem</div>
        </div>
        <button type="button" class="bento-icon-btn bento-devices-refresh-btn" id="bento-devices-refresh" aria-label="Segarkan perangkat" title="Segarkan perangkat">${ICONS.refresh}</button>
      </div>
      <div class="bento-devices-tabs" role="tablist" aria-label="Jenis koneksi perangkat">
        <button type="button" class="bento-devices-tab active" data-dev-tab="local" role="tab" aria-selected="true">${ICONS.speaker}<span>Output</span></button>
        <button type="button" class="bento-devices-tab" data-dev-tab="bluetooth" role="tab" aria-selected="false">${ICONS.bluetooth}<span>BT</span></button>
        <button type="button" class="bento-devices-tab" data-dev-tab="cast" role="tab" aria-selected="false">${ICONS.cast}<span>TV</span></button>
        <button type="button" class="bento-devices-tab" data-dev-tab="remote" role="tab" aria-selected="false">${ICONS.phone}<span>LAN</span></button>
        <button type="button" class="bento-devices-tab" data-dev-tab="cloud" role="tab" aria-selected="false">${ICONS.cloud}<span>Cloud</span></button>
      </div>
      <div class="bento-devices-pane active" id="bento-dev-pane-local">
        <div class="bento-devices-list" id="bento-devices-list"></div>
      </div>
      <div class="bento-devices-pane" id="bento-dev-pane-bluetooth">
        <div class="bento-devices-pane-toolbar">
          <span class="bento-devices-pane-hint">Pairing &amp; sambung Bluetooth langsung di NESS</span>
          <button type="button" class="bento-dev-mini-btn" id="bento-bt-scan-btn">Pindai Sekitar</button>
        </div>
        <div class="bento-devices-list" id="bento-bt-list"></div>
      </div>
      <div class="bento-devices-pane" id="bento-dev-pane-cast">
        <div class="bento-devices-pane-toolbar">
          <span class="bento-devices-pane-hint" id="bento-cast-lan-hint">Chromecast, Google TV &amp; DLNA Wi-Fi</span>
          <button type="button" class="bento-dev-mini-btn" id="bento-cast-scan-btn">Pindai TV</button>
        </div>
        <div id="bento-cast-active-banner" class="bento-cast-banner" style="display:none;"></div>
        <div class="bento-devices-list" id="bento-cast-list"></div>
      </div>
      <div class="bento-devices-pane" id="bento-dev-pane-remote">
        <div id="bento-remote-pane-body"></div>
      </div>
      <div class="bento-devices-pane" id="bento-dev-pane-cloud">
        <div id="bento-cloud-pane-body"></div>
      </div>
    `;
  }

  async function selectLocalAudioOutput(deviceId, label) {
    // Reclaim exclusive audio output back to Laptop if TV Cast or Phone Audio was active
    if (devState.activeCast && devState.activeCast.device) {
      await sendCastControl('stop');
    }
    if (devState.remoteAudioOwner) {
      devState.remoteAudioOwner = null;
      syncExclusiveDesktopMute();
      if (window.NessConnect && typeof window.NessConnect.reclaimDesktopOutput === 'function') {
        window.NessConnect.reclaimDesktopOutput();
      }
    }
    const targetId = (!deviceId || deviceId === 'default') ? 'default' : deviceId;
    try {
      if (typeof window.applyAudioOutputDevice === 'function') {
        await window.applyAudioOutputDevice(targetId);
      } else {
        try { localStorage.setItem('riff_audio_output_device', targetId); } catch (_) {}
        const sink = targetId === 'default' ? '' : targetId;
        const audio = deps.getAudioEl();
        if (audio && typeof audio.setSinkId === 'function') await audio.setSinkId(sink).catch(() => {});
        if (window.audioEngine && window.audioEngine.ctx && typeof window.audioEngine.ctx.setSinkId === 'function') {
          await window.audioEngine.ctx.setSinkId(sink).catch(() => {});
        }
      }
    } catch (_) {}
    devState.activeOutputDeviceId = targetId;
    devState.activeOutputLabel = label || 'Default Sistem';
    syncExclusiveDesktopMute();
    updateTriggerBadge();
    deps.showToast(`Audio dialihkan ke ${devState.activeOutputLabel}`);
    await refreshLocalOutputs();
  }

  let deviceChangeBound = false;
  function ensureDeviceChangeListener() {
    if (deviceChangeBound) return;
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      deviceChangeBound = true;
      navigator.mediaDevices.addEventListener('devicechange', () => {
        if (devState.open || (devState.activeOutputDeviceId && devState.activeOutputDeviceId !== 'default')) {
          refreshLocalOutputs().catch(() => {});
        }
      });
    }
  }

  async function refreshLocalOutputs() {
    const listEl = document.getElementById('bento-devices-list');
    if (!listEl) return;
    ensureDeviceChangeListener();
    const savedId = localStorage.getItem('riff_audio_output_device') || 'default';
    let osDefaultName = '';
    try {
      if (window.electronAPI && typeof window.electronAPI.getAudioOutputInfo === 'function') {
        const info = await window.electronAPI.getAudioOutputInfo();
        const raw = info && info.name ? String(info.name).trim() : '';
        if (raw && !/^default(\s+output|\s+audio)?$/i.test(raw)) osDefaultName = raw;
      }
    } catch (_) {}

    let outputs = [];
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const devs = await navigator.mediaDevices.enumerateDevices();
        outputs = devs.filter((d) => d && d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
      }
    } catch (_) {}

    const frag = document.createDocumentFragment();
    const isDef = !savedId || savedId === 'default';
    let activeLabel = osDefaultName ? `Default Sistem · ${osDefaultName}` : 'Default Sistem';

    const makeRow = (id, label, iconHtml, tagText, isSelected) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bento-device-row' + (isSelected ? ' is-selected' : '');
      btn.dataset.deviceId = id;
      btn.innerHTML = `
        <span class="bento-device-icon">${iconHtml}</span>
        <span class="bento-device-copy">
          <span class="bento-device-name">${esc(label)}</span>
          <span class="bento-device-tag">${esc(tagText)}</span>
        </span>
        <span class="bento-device-check" aria-hidden="true">${isSelected ? ICONS.check : ''}</span>
      `;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectLocalAudioOutput(id, label);
      });
      return btn;
    };

    frag.appendChild(makeRow('default', activeLabel, ICONS.speaker, 'Otomatis mengikuti OS', isDef));
    for (const dev of outputs) {
      const cleanLabel = (dev.label || `Perangkat Audio (${dev.deviceId.slice(0, 5)})`).replace(/^Default\s*-\s*/i, '').trim();
      const cls = classifyOutputDevice(cleanLabel);
      const isSel = dev.deviceId === savedId;
      if (isSel) activeLabel = cleanLabel;
      frag.appendChild(makeRow(dev.deviceId, cleanLabel, cls.icon, cls.tag, isSel));
    }
    listEl.innerHTML = '';
    listEl.appendChild(frag);
    devState.activeOutputDeviceId = savedId;
    devState.activeOutputLabel = activeLabel;
    updateTriggerBadge();
  }

  function renderBluetoothList() {
    const listEl = document.getElementById('bento-bt-list');
    if (!listEl) return;
    if (devState.btLoading && devState.btPaired.length === 0 && devState.btNearby.length === 0) {
      listEl.innerHTML = '<div class="bento-dev-empty">Memuat perangkat Bluetooth...</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    const paired = devState.btPaired || [];
    const nearby = devState.btNearby || [];

    if (paired.length > 0) {
      const lbl = document.createElement('div');
      lbl.className = 'bento-devices-section-label';
      lbl.textContent = `Terpasang (${paired.length})`;
      frag.appendChild(lbl);

      for (const dev of paired) {
        const row = document.createElement('div');
        row.className = 'bento-device-row bento-bt-row' + (dev.connected ? ' is-selected' : '');
        row.innerHTML = `
          <span class="bento-device-icon">${ICONS.bluetooth}</span>
          <span class="bento-device-copy">
            <span class="bento-device-name">${esc(dev.name)}</span>
            <span class="bento-device-tag">${dev.connected ? 'Tersambung · Siap diputar' : 'Terpasang · Belum tersambung'}</span>
          </span>
          <button type="button" class="bento-dev-inline-action" data-bt-connect="${esc(dev.name)}">${dev.connected ? 'Pakai' : 'Sambung'}</button>
        `;
        const actBtn = row.querySelector('[data-bt-connect]');
        if (actBtn) {
          actBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            actBtn.disabled = true;
            actBtn.textContent = '...';
            try {
              const r = await fetch(await deps.apiUrl('/api/bt/connect'), {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ id: dev.name })
              });
              const d = await r.json();
              deps.showToast(d.message || (d.ok ? `Tersambung ke ${dev.name}` : `Aktifkan ${dev.name} lalu coba lagi`));
              await refreshLocalOutputs();
              // Automatically route audio to the newly connected Bluetooth sink if Chromium sees it
              if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
                const sinks = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'audiooutput');
                const matched = sinks.find((x) => x.label && x.label.toLowerCase().includes(dev.name.toLowerCase().slice(0, 10)));
                if (matched) await selectLocalAudioOutput(matched.deviceId, matched.label);
              }
              await refreshBluetoothPaired();
            } catch (_) {
              deps.showToast(`Gagal menyambung ke ${dev.name}`);
            } finally {
              actBtn.disabled = false;
            }
          });
        }
        frag.appendChild(row);
      }
    }

    if (devState.btScanning) {
      const scanHint = document.createElement('div');
      scanHint.className = 'bento-dev-empty';
      scanHint.textContent = 'Memindai perangkat Bluetooth sekitar (5 detik)...';
      frag.appendChild(scanHint);
    } else if (nearby.length > 0) {
      const lbl2 = document.createElement('div');
      lbl2.className = 'bento-devices-section-label';
      lbl2.textContent = `Ditemukan di Sekitar (${nearby.length})`;
      frag.appendChild(lbl2);

      for (const dev of nearby) {
        const row = document.createElement('div');
        row.className = 'bento-device-row bento-bt-row';
        row.innerHTML = `
          <span class="bento-device-icon">${ICONS.bluetooth}</span>
          <span class="bento-device-copy">
            <span class="bento-device-name">${esc(dev.name)}</span>
            <span class="bento-device-tag">${dev.protocol === 'ble' ? 'Bluetooth LE' : 'Bluetooth Audio'} · Belum dipasangkan</span>
          </span>
          <button type="button" class="bento-dev-inline-action is-primary" data-bt-pair="${esc(dev.id)}">Pasangkan</button>
        `;
        const pairBtn = row.querySelector('[data-bt-pair]');
        if (pairBtn) {
          pairBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            pairBtn.disabled = true;
            pairBtn.textContent = 'Pairing...';
            try {
              const r = await fetch(await deps.apiUrl('/api/bt/pair'), {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ id: dev.id })
              });
              const d = await r.json();
              deps.showToast(d.message || (d.ok ? `${dev.name} dipasangkan!` : 'Pairing gagal'));
              if (d.ok) {
                devState.btNearby = devState.btNearby.filter((x) => x.id !== dev.id);
                await refreshBluetoothPaired();
                await refreshLocalOutputs();
              }
            } catch (_) {
              deps.showToast(`Gagal memasangkan ${dev.name}`);
            } finally {
              pairBtn.disabled = false;
              pairBtn.textContent = 'Pasangkan';
            }
          });
        }
        frag.appendChild(row);
      }
    } else if (paired.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bento-dev-empty';
      empty.textContent = 'Belum ada perangkat Bluetooth terdeteksi. Nyalakan mode pairing lalu klik "Pindai Sekitar".';
      frag.appendChild(empty);
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);
  }

  async function refreshBluetoothPaired() {
    devState.btLoading = true;
    renderBluetoothList();
    try {
      const r = await fetch(await deps.apiUrl('/api/bt/devices'), { headers: authHeaders() });
      const d = await r.json();
      if (d && Array.isArray(d.devices)) devState.btPaired = d.devices;
    } catch (_) {}
    devState.btLoading = false;
    renderBluetoothList();
  }

  async function scanBluetoothNearby() {
    if (devState.btScanning) return;
    devState.btScanning = true;
    const btn = document.getElementById('bento-bt-scan-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Memindai...'; }
    renderBluetoothList();
    try {
      const r = await fetch(await deps.apiUrl('/api/bt/scan'), { headers: authHeaders() });
      const d = await r.json();
      if (d && Array.isArray(d.devices)) devState.btNearby = d.devices;
      if (!d.devices || d.devices.length === 0) {
        deps.showToast('Tidak ada perangkat Bluetooth baru dalam mode pairing di sekitar.');
      }
    } catch (_) {
      deps.showToast('Pemindaian Bluetooth gagal.');
    } finally {
      devState.btScanning = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Pindai Sekitar'; }
      renderBluetoothList();
    }
  }

  function renderCastList() {
    const listEl = document.getElementById('bento-cast-list');
    const bannerEl = document.getElementById('bento-cast-active-banner');
    const lanHint = document.getElementById('bento-cast-lan-hint');
    if (lanHint && devState.lanIp) {
      lanHint.textContent = `Wi-Fi LAN ${devState.lanIp} · Chromecast & DLNA TV`;
    }

    if (bannerEl) {
      if (devState.activeCast && devState.activeCast.device) {
        const cTrack = devState.activeCast.track || deps.getActiveTrack() || {};
        const artSrc = cTrack.cover || cTrack.thumbnail || '';
        const isPaused = devState.activeCast.state === 'paused';
        bannerEl.style.display = 'flex';
        bannerEl.innerHTML = `
          ${artSrc ? `<img class="bento-cast-banner-art" src="${esc(artSrc)}" alt="" />` : `<div class="bento-cast-banner-art bento-cast-banner-art-ph">${ICONS.tv}</div>`}
          <div class="bento-cast-banner-info">
            <div class="bento-cast-banner-head">
              <span class="bento-cast-live-dot ${isPaused ? 'is-paused' : ''}"></span>
              <strong>${esc(devState.activeCast.device.name)}</strong>
            </div>
            <small>${esc(cTrack.title || 'Aktif')} · ${isPaused ? 'Dijeda' : 'Memutar di TV'} (Laptop diam)</small>
          </div>
          <div class="bento-cast-banner-actions">
            <button type="button" class="bento-dev-inline-action" id="bento-cast-toggle-btn">${isPaused ? 'Putar' : 'Jeda'}</button>
            <button type="button" class="bento-dev-inline-action is-danger" id="bento-cast-disconnect-btn">Ke PC</button>
          </div>
        `;
        const togBtn = bannerEl.querySelector('#bento-cast-toggle-btn');
        if (togBtn) {
          togBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const audio = deps.getAudioEl();
            const nextAct = isPaused ? 'play' : 'pause';
            await sendCastControl(nextAct);
            markExternalControlEcho(700);
            if (audio) {
              if (nextAct === 'pause' && !audio.paused) audio.pause();
              else if (nextAct === 'play' && audio.paused) audio.play().catch(() => {});
            }
          });
        }
        const discBtn = bannerEl.querySelector('#bento-cast-disconnect-btn');
        if (discBtn) {
          discBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            await sendCastControl('stop');
            deps.showToast('Audio dikembalikan ke Laptop');
          });
        }
      } else {
        bannerEl.style.display = 'none';
        bannerEl.innerHTML = '';
      }
    }

    if (!listEl) return;
    if (devState.castLoading && devState.castDevices.length === 0) {
      listEl.innerHTML = '<div class="bento-dev-empty">Memindai Smart TV, Chromecast &amp; DLNA di jaringan Wi-Fi...</div>';
      return;
    }
    if (devState.castDevices.length === 0) {
      listEl.innerHTML = '<div class="bento-dev-empty">Belum ada Smart TV / Chromecast terdeteksi di Wi-Fi yang sama. Pastikan TV menyala lalu klik "Pindai TV".</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const dev of devState.castDevices) {
      const isActive = Boolean(devState.activeCast && devState.activeCast.device && devState.activeCast.device.id === dev.id);
      const row = document.createElement('div');
      row.className = 'bento-device-row bento-bt-row' + (isActive ? ' is-selected' : '');
      row.innerHTML = `
        <span class="bento-device-icon">${dev.protocol === 'chromecast' ? ICONS.cast : ICONS.tv}</span>
        <span class="bento-device-copy">
          <span class="bento-device-name">${esc(dev.name)}</span>
          <span class="bento-device-tag">${esc(dev.model)} · ${dev.protocol === 'chromecast' ? 'Chromecast' : 'DLNA TV'} (${esc(dev.host)})</span>
        </span>
        <button type="button" class="bento-dev-inline-action ${isActive ? 'is-danger' : 'is-primary'}" data-cast-id="${esc(dev.id)}">${isActive ? 'Putus' : 'Cast'}</button>
      `;
      const castBtn = row.querySelector('[data-cast-id]');
      if (castBtn) {
        castBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (isActive) {
            await sendCastControl('stop');
            return;
          }
          castBtn.disabled = true;
          castBtn.textContent = 'Cast...';
          try {
            await castActiveTrackToDevice(dev);
          } finally {
            castBtn.disabled = false;
            renderCastList();
          }
        });
      }
      frag.appendChild(row);
    }
    listEl.innerHTML = '';
    listEl.appendChild(frag);
  }

  async function discoverCastDevices() {
    if (devState.castLoading) return;
    devState.castLoading = true;
    const btn = document.getElementById('bento-cast-scan-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Memindai...'; }
    renderCastList();
    try {
      const r = await fetch(await deps.apiUrl('/api/cast/discover'), { headers: authHeaders() });
      const d = await r.json();
      if (d) {
        devState.lanIp = d.lanIp || '';
        if (Array.isArray(d.devices)) devState.castDevices = d.devices;
        devState.activeCast = d.activeCast || null;
      }
    } catch (_) {}
    devState.castLoading = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Pindai TV'; }
    updateTriggerBadge();
    renderCastList();
  }

  async function castActiveTrackToDevice(device, opts = {}) {
    const audio = deps.getAudioEl();
    const track = deps.getActiveTrack();
    const streamUrl = opts.streamUrl || (audio && audio.currentSrc) || (audio && audio.getAttribute('src')) || '';
    if (!streamUrl) {
      deps.showToast('Putar sebuah lagu dulu agar bisa di-Cast ke Smart TV.');
      return;
    }
    const mySeq = ++castLoadSeq;
    lastCastSrc = streamUrl;
    const isSameActiveDevice = Boolean(devState.activeCast && devState.activeCast.device && devState.activeCast.device.id === device.id);
    const startSec = Number.isFinite(Number(opts.currentTime))
      ? Math.max(0, Number(opts.currentTime))
      : ((audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0);

    // Silence Laptop IMMEDIATELY (exclusive output) so Laptop and TV NEVER play at the same time
    devState.remoteAudioOwner = null;
    if (!devState.activeCast) {
      devState.activeCast = { device, protocol: device.protocol, track, state: 'playing' };
    }
    syncExclusiveDesktopMute();

    const payload = {
      deviceId: device.id,
      device,
      streamUrl,
      title: (track && track.title) || 'NESS Audio',
      artist: (track && track.artist) || 'NESS',
      album: (track && track.album) || 'NESS Music',
      cover: (track && (track.cover || track.thumbnail)) || '',
      currentTime: startSec
    };

    try {
      const endpoint = isSameActiveDevice ? '/api/cast/control' : '/api/cast/connect';
      const bodyObj = isSameActiveDevice ? Object.assign({ action: 'load' }, payload) : payload;
      const r = await fetch(await deps.apiUrl(endpoint), {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(bodyObj)
      });
      const d = await r.json();
      if (mySeq !== castLoadSeq) return; // superseded by a newer song click
      if (d && d.ok) {
        castSwitchingUntil = 0;
        devState.activeCast = d.activeCast || { device, protocol: device.protocol, track, state: 'playing' };
        syncExclusiveDesktopMute();
        updateTriggerBadge();
        renderCastList();
        if (window.NessConnect && typeof window.NessConnect.scheduleStatePush === 'function') {
          window.NessConnect.scheduleStatePush(100);
        }
        if (!opts.silentToast) {
          deps.showToast(`Memutar di ${device.name}`);
        }
      } else if (!d || !d.superseded) {
        if (!isSameActiveDevice) {
          devState.activeCast = null;
          syncExclusiveDesktopMute();
          updateTriggerBadge();
          renderCastList();
        }
        deps.showToast((d && d.error) || `Gagal Cast ke ${device.name}`);
      }
    } catch (_) {
      if (mySeq !== castLoadSeq) return;
      if (!isSameActiveDevice) {
        devState.activeCast = null;
        syncExclusiveDesktopMute();
        updateTriggerBadge();
        renderCastList();
      }
      deps.showToast(`Gagal menghubungi ${device.name}`);
    }
  }

  async function sendCastControl(action, value) {
    if (!devState.activeCast && action !== 'stop') return;
    try {
      if (action === 'stop') {
        castLoadSeq += 1;
        lastCastSrc = '';
      }
      const r = await fetch(await deps.apiUrl('/api/cast/control'), {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ action, value })
      });
      const d = await r.json();
      if (action === 'stop') {
        devState.activeCast = null;
        syncExclusiveDesktopMute();
      } else if (d && d.activeCast) {
        devState.activeCast = d.activeCast;
      } else if (devState.activeCast) {
        if (action === 'pause') devState.activeCast.state = 'paused';
        else if (action === 'play') devState.activeCast.state = 'playing';
      }
      updateTriggerBadge();
      renderCastList();
      if (window.NessConnect && typeof window.NessConnect.scheduleStatePush === 'function') {
        window.NessConnect.scheduleStatePush(100);
      }
    } catch (_) {}
  }

  function syncExternalCastState(nextState) {
    if (nextState === null) {
      devState.activeCast = null;
      lastCastSrc = '';
      syncExclusiveDesktopMute();
    } else if (devState.activeCast && typeof nextState === 'string') {
      devState.activeCast.state = nextState;
      syncExclusiveDesktopMute();
    }
    updateTriggerBadge();
    renderCastList();
  }

  function switchTab(tab) {
    devState.tab = ['local', 'bluetooth', 'cast', 'remote', 'cloud'].includes(tab) ? tab : 'local';
    document.querySelectorAll('.bento-devices-tab[data-dev-tab]').forEach((b) => {
      const isAct = b.dataset.devTab === devState.tab;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', String(isAct));
    });
    ['local', 'bluetooth', 'cast', 'remote', 'cloud'].forEach((k) => {
      const pane = document.getElementById(`bento-dev-pane-${k}`);
      if (pane) pane.classList.toggle('active', k === devState.tab);
    });
    if (devState.tab === 'local') refreshLocalOutputs().catch(() => {});
    else if (devState.tab === 'bluetooth') refreshBluetoothPaired().catch(() => {});
    else if (devState.tab === 'cast') discoverCastDevices().catch(() => {});
    else if (devState.tab === 'remote' && window.NessConnect) window.NessConnect.refreshStatus().catch(() => {});
    else if (devState.tab === 'cloud' && window.NessCloud) window.NessCloud.renderCloudPane();
  }

  async function castToDeviceById(deviceId) {
    if (!deviceId) return false;
    let dev = devState.castDevices.find((d) => d && d.id === deviceId);
    if (!dev) {
      await discoverCastDevices().catch(() => {});
      dev = devState.castDevices.find((d) => d && d.id === deviceId);
    }
    if (!dev) return false;
    await castActiveTrackToDevice(dev);
    return true;
  }

  function setOpen(open) {
    const next = Boolean(open);
    devState.open = next;
    const pop = document.getElementById('bento-devices-popover');
    const trig = document.getElementById('bottom-btn-devices');
    if (pop) {
      pop.classList.toggle('is-open', next);
      pop.setAttribute('aria-hidden', String(!next));
    }
    if (trig) {
      trig.classList.toggle('is-active', next);
      trig.setAttribute('aria-expanded', String(next));
    }
    if (next) {
      switchTab(devState.tab);
      if (!devState.btPaired.length && !devState.btBusy) {
        refreshBluetoothPaired().catch(() => {});
      }
    }
  }

  function mount(options = {}) {
    deps = Object.assign({}, deps, options);
    let pop = document.getElementById('bento-devices-popover');
    if (!pop) {
      pop = document.createElement('section');
      pop.id = 'bento-devices-popover';
      pop.className = 'bento-devices-popover';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Hubungkan ke TV atau Perangkat Audio');
      pop.setAttribute('aria-hidden', 'true');
      document.body.appendChild(pop);
    }
    pop.innerHTML = buildPopoverMarkup();

    pop.querySelectorAll('.bento-devices-tab[data-dev-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        switchTab(btn.dataset.devTab);
      });
    });

    const refreshBtn = document.getElementById('bento-devices-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        refreshBtn.classList.add('is-spinning');
        const job = devState.tab === 'bluetooth'
          ? refreshBluetoothPaired()
          : (devState.tab === 'cast'
            ? discoverCastDevices()
            : (devState.tab === 'remote' && window.NessConnect
              ? window.NessConnect.refreshStatus()
              : (devState.tab === 'cloud' && window.NessCloud
                ? window.NessCloud.syncLibraryNow(false)
                : refreshLocalOutputs())));
        Promise.resolve(job).finally(() => setTimeout(() => refreshBtn.classList.remove('is-spinning'), 260));
      });
    }

    const btScanBtn = document.getElementById('bento-bt-scan-btn');
    if (btScanBtn) {
      btScanBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        scanBluetoothNearby();
      });
    }

    const castScanBtn = document.getElementById('bento-cast-scan-btn');
    if (castScanBtn) {
      castScanBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        discoverCastDevices();
      });
    }

    // Auto-sync track switches, play/pause & seek cleanly to an active Smart TV Cast session
    const audioEl = deps.getAudioEl();
    if (audioEl && !audioEl.__nessDevicesBound) {
      audioEl.__nessDevicesBound = true;
      const pushNewTrackToCast = () => {
        if (!devState.activeCast || !devState.activeCast.device) return;
        const src = audioEl.currentSrc || audioEl.getAttribute('src') || '';
        if (!src || src === lastCastSrc) return;
        // Guard: never send the previous song's still-loaded stream URL while the new song is resolving!
        if (staleSrcBeforeTrackSwitch && src === staleSrcBeforeTrackSwitch) return;
        staleSrcBeforeTrackSwitch = '';
        castSwitchingUntil = Date.now() + 2600;
        syncExclusiveDesktopMute();
        castActiveTrackToDevice(devState.activeCast.device, {
          streamUrl: src,
          currentTime: 0,
          silentToast: true
        }).catch(() => {});
      };

      window.addEventListener('ness-track-changed', () => {
        if (!devState.activeCast || !devState.activeCast.device) return;
        // Prevent the HTML5 <audio> internal pause during src swap from pausing the TV,
        // and block any stale re-cast of the old song's URL while the new song resolves.
        castSwitchingUntil = Date.now() + 3500;
        staleSrcBeforeTrackSwitch = audioEl.currentSrc || audioEl.getAttribute('src') || '';
        lastCastSrc = '';
        syncExclusiveDesktopMute();
      });

      audioEl.addEventListener('loadstart', pushNewTrackToCast);
      audioEl.addEventListener('loadedmetadata', pushNewTrackToCast);

      audioEl.addEventListener('pause', () => {
        if (!devState.activeCast || !devState.activeCast.device) return;
        if (Date.now() < suppressCastEchoUntil || Date.now() < castSwitchingUntil) return;
        if (audioEl.ended) return;
        sendCastControl('pause').catch(() => {});
      });

      audioEl.addEventListener('play', () => {
        syncExclusiveDesktopMute();
        if (!devState.activeCast || !devState.activeCast.device) return;
        if (Date.now() < suppressCastEchoUntil || Date.now() < castSwitchingUntil) return;
        sendCastControl('play').catch(() => {});
      });

      audioEl.addEventListener('seeked', () => {
        if (!devState.activeCast || !devState.activeCast.device) return;
        if (Date.now() < suppressCastEchoUntil || Date.now() < castSwitchingUntil) return;
        const pos = Number(audioEl.currentTime);
        if (Number.isFinite(pos) && pos >= 0) {
          sendCastControl('seek', pos).catch(() => {});
        }
      });
    }

    // Keep Chromium VideoCaptureService (~130MB) & Bluetooth PowerShell unspawned at boot
    // unless the user explicitly saved a custom non-default output sink or opens Devices popover.
    let savedBootSink = 'default';
    try { savedBootSink = localStorage.getItem('riff_audio_output_device') || 'default'; } catch (_) {}
    if (savedBootSink && savedBootSink !== 'default') {
      refreshLocalOutputs().catch(() => {});
    } else {
      updateTriggerBadge();
    }
  }

  window.NessDevices = {
    mount,
    setOpen,
    toggle: () => setOpen(!devState.open),
    switchTab,
    refreshLocalOutputs,
    refreshBluetoothPaired,
    scanBluetoothNearby,
    discoverCastDevices,
    castToDeviceById,
    syncExternalCastState,
    sendCastControl,
    forwardVolumeToCast,
    markExternalControlEcho,
    setRemoteAudioOwner,
    syncExclusiveDesktopMute,
    getState: () => ({
      open: devState.open,
      tab: devState.tab,
      activeId: devState.activeOutputDeviceId,
      activeLabel: devState.activeOutputLabel,
      btPairedCount: devState.btPaired.length,
      btNearbyCount: devState.btNearby.length,
      castCount: devState.castDevices.length,
      activeCast: devState.activeCast,
      remoteAudioOwner: devState.remoteAudioOwner,
      rowCount: document.querySelectorAll('#bento-devices-list .bento-device-row').length
    })
  };
})();
