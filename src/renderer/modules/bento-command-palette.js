'use strict';

/**
 * NESS Command Palette (Ctrl+K / Cmd+K)
 * Fast keyboard-first launcher for playlists, queue tracks, output device switching,
 * quick actions, and instant online music search.
 */
(function initNessCommandPalette() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const state = {
    open: false,
    query: '',
    selectedIdx: 0,
    items: [],
    mounted: false
  };

  let deps = {
    showToast: () => {},
    openView: () => {},
    openPlaylist: () => {},
    openSettings: () => {},
    runOnlineSearch: () => {},
    playTrack: () => {},
    togglePlay: () => {},
    openEqualizer: () => {},
    openSingMode: () => {}
  };

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getPlaylists() {
    const raw = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : [];
    return raw.map((pl, idx) => ({
      id: String(pl.id || `pl_${idx}`),
      name: String(pl.name || 'Playlist'),
      count: Array.isArray(pl.tracks) ? pl.tracks.length : 0,
      raw: pl
    }));
  }

  function buildActions() {
    return [
      {
        id: 'act-toggle',
        group: 'Aksi Cepat',
        title: 'Putar / Jeda Lagu',
        sub: 'Kontrol pemutaran aktif (PC / Smart TV / HP)',
        kbd: 'Space',
        run: () => deps.togglePlay()
      },
      {
        id: 'act-remote',
        group: 'Perangkat',
        title: 'Buka Remote HP (QR & PIN)',
        sub: 'Hubungkan HP lewat Wi-Fi LAN · Port 38480',
        kbd: 'Connect',
        run: () => {
          if (window.NessDevices) {
            window.NessDevices.switchTab('remote');
            window.NessDevices.setOpen(true);
          }
        }
      },
      {
        id: 'act-cast',
        group: 'Perangkat',
        title: 'Pindai & Cast ke Smart TV',
        sub: 'Chromecast / Google TV / DLNA Wi-Fi (Eksklusif)',
        kbd: 'TV',
        run: () => {
          if (window.NessDevices) {
            window.NessDevices.switchTab('cast');
            window.NessDevices.setOpen(true);
          }
        }
      },
      {
        id: 'act-output-pc',
        group: 'Perangkat',
        title: 'Pindah Audio ke Speaker Laptop',
        sub: 'Hentikan TV Cast & HP Audio, kembalikan ke PC',
        kbd: 'PC',
        run: () => {
          if (window.NessDevices && typeof window.NessDevices.sendCastControl === 'function') {
            window.NessDevices.sendCastControl('stop');
            window.NessDevices.setRemoteAudioOwner(null);
          }
          if (window.NessConnect && typeof window.NessConnect.reclaimDesktopOutput === 'function') {
            window.NessConnect.reclaimDesktopOutput();
          }
          deps.showToast('Audio dikembalikan ke Laptop');
        }
      },
      {
        id: 'act-eq',
        group: 'Audio',
        title: 'Buka Equalizer & Efek Studio',
        sub: '10-band EQ, Bass, Reverb & Speed',
        kbd: 'EQ',
        run: () => deps.openEqualizer()
      },
      {
        id: 'act-sing',
        group: 'Lirik',
        title: 'Buka Mode Karaoke (Sing Mode)',
        sub: 'Tampilan lirik layar penuh',
        kbd: 'Lirik',
        run: () => deps.openSingMode()
      },
      {
        id: 'act-diag',
        group: 'Sistem',
        title: 'Diagnostik Cepat & Update yt-dlp',
        sub: 'Cek status server, binary engine & cadangan playlist',
        kbd: 'Sistem',
        run: () => deps.openSettings('advanced')
      },
      {
        id: 'act-backup',
        group: 'Sistem',
        title: 'Cadangkan Playlist Sekarang',
        sub: 'Simpan salinan aman ke folder backups',
        kbd: 'Backup',
        run: async () => {
          if (window.electronAPI && typeof window.electronAPI.createStorageBackup === 'function') {
            const res = await window.electronAPI.createStorageBackup();
            deps.showToast(res && res.ok ? 'Cadangan playlist berhasil disimpan' : (res?.error || 'Gagal mencadangkan'));
          }
        }
      }
    ];
  }

  function computeItems(queryRaw) {
    const q = String(queryRaw || '').trim().toLowerCase();
    const out = [];

    // Local playlists (highest priority when matching!)
    const pls = getPlaylists();
    for (const pl of pls) {
      if (!q || pl.name.toLowerCase().includes(q)) {
        out.push({
          id: `pl-${pl.id}`,
          group: 'Playlist Kamu',
          title: pl.name,
          sub: `${pl.count} lagu · Buka playlist`,
          kbd: 'Playlist',
          run: () => deps.openPlaylist(pl.id, pl.raw)
        });
      }
      // Match tracks inside playlists when user types >= 2 chars
      if (q.length >= 2 && Array.isArray(pl.raw.tracks)) {
        let hits = 0;
        for (let i = 0; i < pl.raw.tracks.length && hits < 5; i++) {
          const tr = pl.raw.tracks[i];
          if (!tr) continue;
          const hay = `${tr.title || ''} ${tr.artist || ''}`.toLowerCase();
          if (hay.includes(q)) {
            hits += 1;
            out.push({
              id: `pltr-${pl.id}-${i}`,
              group: `Di Playlist ${pl.name}`,
              title: tr.title || 'Tanpa Judul',
              sub: tr.artist || '',
              kbd: 'Putar',
              run: () => deps.playTrack(tr, pl.raw.tracks, i)
            });
          }
        }
      }
    }

    // Current queue tracks
    const queue = (window.state && Array.isArray(window.state.queue)) ? window.state.queue : [];
    if (q.length >= 2 && queue.length > 0) {
      let qHits = 0;
      for (let i = 0; i < queue.length && qHits < 4; i++) {
        const tr = queue[i];
        if (!tr) continue;
        const hay = `${tr.title || ''} ${tr.artist || ''}`.toLowerCase();
        if (hay.includes(q)) {
          qHits += 1;
          out.push({
            id: `qtr-${i}`,
            group: 'Antrean Aktif',
            title: tr.title || 'Tanpa Judul',
            sub: tr.artist || '',
            kbd: `#${i + 1}`,
            run: () => deps.playTrack(tr, queue, i)
          });
        }
      }
    }

    // Quick actions
    const actions = buildActions();
    for (const act of actions) {
      if (!q || `${act.title} ${act.sub} ${act.group}`.toLowerCase().includes(q)) {
        out.push(act);
      }
    }

    // Online search option (automatically becomes #1 when no local match exists)
    if (q.length >= 2) {
      out.push({
        id: 'search-online',
        group: 'Pencarian Online',
        title: `Cari "${queryRaw.trim()}" di YT Music / Spotify`,
        sub: 'Tekan Enter untuk langsung mencari lagu online',
        kbd: 'Online',
        run: () => deps.runOnlineSearch(queryRaw.trim())
      });
    }

    return out.slice(0, 14);
  }

  function renderList() {
    const listEl = document.getElementById('ness-cmdk-list');
    if (!listEl) return;
    state.items = computeItems(state.query);
    if (state.selectedIdx >= state.items.length) state.selectedIdx = Math.max(0, state.items.length - 1);

    if (state.items.length === 0) {
      listEl.innerHTML = '<div class="ness-cmdk-empty">Tidak ada hasil yang cocok.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    let prevGroup = '';
    state.items.forEach((item, idx) => {
      if (item.group !== prevGroup) {
        prevGroup = item.group;
        const grp = document.createElement('div');
        grp.className = 'ness-cmdk-group';
        grp.textContent = item.group;
        frag.appendChild(grp);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ness-cmdk-item' + (idx === state.selectedIdx ? ' is-selected' : '');
      btn.dataset.idx = String(idx);
      btn.innerHTML = `
        <div class="ness-cmdk-item-copy">
          <div class="ness-cmdk-item-title">${esc(item.title)}</div>
          <div class="ness-cmdk-item-sub">${esc(item.sub)}</div>
        </div>
        ${item.kbd ? `<kbd class="ness-cmdk-kbd">${esc(item.kbd)}</kbd>` : ''}
      `;
      btn.addEventListener('mouseenter', () => {
        state.selectedIdx = idx;
        updateSelectedClass();
      });
      btn.addEventListener('click', () => executeItem(idx));
      frag.appendChild(btn);
    });
    listEl.innerHTML = '';
    listEl.appendChild(frag);
  }

  function updateSelectedClass() {
    const rows = document.querySelectorAll('#ness-cmdk-list .ness-cmdk-item');
    rows.forEach((el) => {
      const idx = Number(el.dataset.idx);
      el.classList.toggle('is-selected', idx === state.selectedIdx);
      if (idx === state.selectedIdx) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function executeItem(idx) {
    const item = state.items[idx];
    setOpen(false);
    if (item && typeof item.run === 'function') {
      try { item.run(); } catch (_) {}
    }
  }

  function setOpen(next) {
    const open = Boolean(next);
    state.open = open;
    const backdrop = document.getElementById('ness-cmdk-backdrop');
    if (!backdrop) return;
    backdrop.classList.toggle('is-open', open);
    backdrop.setAttribute('aria-hidden', String(!open));
    if (open) {
      state.query = '';
      state.selectedIdx = 0;
      const inp = document.getElementById('ness-cmdk-input');
      if (inp) {
        inp.value = '';
        setTimeout(() => inp.focus(), 10);
      }
      renderList();
    }
  }

  function mount(options = {}) {
    deps = Object.assign({}, deps, options);
    if (state.mounted) return;
    state.mounted = true;

    const root = document.getElementById('bento-root') || document.body;
    let backdrop = document.getElementById('ness-cmdk-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'ness-cmdk-backdrop';
      backdrop.className = 'ness-cmdk-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', 'Command Palette NESS');
      backdrop.setAttribute('aria-hidden', 'true');
      backdrop.innerHTML = `
        <div class="ness-cmdk-card">
          <div class="ness-cmdk-head">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>
            <input type="text" id="ness-cmdk-input" class="ness-cmdk-input" placeholder="Cari lagu, playlist, perangkat TV/HP, atau aksi..." autocomplete="off" />
            <kbd class="ness-cmdk-kbd">Esc</kbd>
          </div>
          <div class="ness-cmdk-list" id="ness-cmdk-list"></div>
          <div class="ness-cmdk-foot">
            <span>↑↓ Pilih</span>
            <span>Enter Jalankan</span>
            <span>Ctrl+K Buka/Tutup</span>
          </div>
        </div>
      `;
      root.appendChild(backdrop);
    }

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) setOpen(false);
    });

    const inp = document.getElementById('ness-cmdk-input');
    if (inp) {
      inp.addEventListener('input', (e) => {
        state.query = e.target.value || '';
        state.selectedIdx = 0;
        renderList();
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (state.items.length > 0) {
            state.selectedIdx = (state.selectedIdx + 1) % state.items.length;
            updateSelectedClass();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.items.length > 0) {
            state.selectedIdx = (state.selectedIdx - 1 + state.items.length) % state.items.length;
            updateSelectedClass();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (state.items.length > 0) executeItem(state.selectedIdx);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || String(e.key || '').toLowerCase() === 'k')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(!state.open);
      } else if (e.key === 'Escape' && state.open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    }, true);
  }

  window.NessCommandPalette = {
    mount,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!state.open),
    isOpen: () => state.open
  };
})();
