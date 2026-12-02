/**
 * Smart Offline Mode, Per-Playlist Download Progress, & "Hanya Lagu Offline" Filter.
 */
(function initNessOffline() {
  'use strict';

  const offlineState = {
    statusMap: new Map(), // key -> { offline: bool, cachedId: string }
    filterOnly: false,
    job: null, // { playlistId, playlistName, total, done, failed, currentTitle, cancelled, itemStates: Map }
    hooked: false
  };

  function getServerPort() {
    if (typeof window.getNessServerPort === 'function') return window.getNessServerPort();
    if (window.state && window.state.serverPort) return window.state.serverPort;
    return 38479;
  }

  function makeTrackKey(t) {
    if (!t) return '';
    if (t.id) return String(t.id).trim();
    return `${String(t.artist || '').trim().toLowerCase()}::${String(t.title || '').trim().toLowerCase()}`;
  }

  function getPlaylistById(playlistId) {
    const pls = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : [];
    return pls.find((p) => String(p.id) === String(playlistId)) || null;
  }

  async function refreshStatusForTracks(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return {};
    try {
      const payloadTracks = tracks.slice(0, 400).map((t) => ({
        key: makeTrackKey(t),
        id: t.id || '',
        title: t.title || '',
        artist: t.artist || '',
        platform: t.platform || 'ytmusic',
        duration: Number(t.duration) || 0
      }));
      const res = await fetch(`http://127.0.0.1:${getServerPort()}/api/offline-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracks: payloadTracks })
      });
      const data = await res.json().catch(() => ({}));
      if (data && data.success && data.status) {
        Object.entries(data.status).forEach(([k, val]) => {
          offlineState.statusMap.set(k, val);
        });
        decorateVisibleRows();
        return data.status;
      }
    } catch (_) {}
    return {};
  }

  function isTrackOffline(t) {
    if (!t) return false;
    if (t.platform === 'local') return true;
    const st = offlineState.statusMap.get(makeTrackKey(t));
    return Boolean(st && st.offline);
  }

  function ensureFloatingProgressPill() {
    let pill = document.getElementById('ness-offline-progress-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'ness-offline-progress-pill';
      pill.className = 'ness-offline-progress-pill';
      pill.setAttribute('aria-live', 'polite');
      pill.innerHTML = `
        <div class="ness-offline-pill-head">
          <strong id="ness-offline-pill-title">Mengunduh Playlist</strong>
          <button type="button" id="ness-offline-pill-cancel" class="ness-offline-pill-cancel">Batal</button>
        </div>
        <div id="ness-offline-pill-sub" class="ness-offline-pill-sub">Menyiapkan...</div>
        <div class="ness-offline-pill-bar"><div id="ness-offline-pill-fill" class="ness-offline-pill-fill"></div></div>
      `;
      document.body.appendChild(pill);
      const cancelBtn = pill.querySelector('#ness-offline-pill-cancel');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          if (offlineState.job) offlineState.job.cancelled = true;
        });
      }
    }
    return pill;
  }

  function renderFloatingProgressPill() {
    const job = offlineState.job;
    const pill = ensureFloatingProgressPill();
    if (!job) {
      pill.classList.remove('is-visible');
      return;
    }
    pill.classList.add('is-visible');
    const titleEl = pill.querySelector('#ness-offline-pill-title');
    const subEl = pill.querySelector('#ness-offline-pill-sub');
    const fillEl = pill.querySelector('#ness-offline-pill-fill');
    const pct = job.total > 0 ? Math.min(100, Math.round(((job.done + job.failed) / job.total) * 100)) : 0;
    if (titleEl) titleEl.textContent = `Unduh: ${job.playlistName}`;
    if (subEl) subEl.textContent = `${job.done}/${job.total} selesai${job.failed ? ` · ${job.failed} gagal` : ''}${job.currentTitle ? ` · ${job.currentTitle}` : ''}`;
    if (fillEl) fillEl.style.width = `${pct}%`;
  }

  function decorateRowBadge(row, key, fallbackTrack = null) {
    if (!row) return;
    const jobState = offlineState.job && offlineState.job.itemStates.get(key);
    const st = offlineState.statusMap.get(key);
    const offline = (fallbackTrack && fallbackTrack.platform === 'local') || Boolean(st && st.offline);

    let badge = row.querySelector('.ness-offline-badge');
    if (jobState || offline) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'ness-offline-badge';
        const anchor = row.querySelector('.track-row-title-row, .bento-track-row-title');
        if (anchor) anchor.appendChild(badge);
        else row.appendChild(badge);
      }
      badge.classList.remove('is-done', 'is-loading', 'is-wait', 'is-fail');
      if (jobState === 'downloading') {
        badge.classList.add('is-loading');
        badge.textContent = 'Mengunduh...';
      } else if (jobState === 'pending') {
        badge.classList.add('is-wait');
        badge.textContent = 'Menunggu';
      } else if (jobState === 'failed') {
        badge.classList.add('is-fail');
        badge.textContent = 'Gagal';
      } else if (offline) {
        badge.classList.add('is-done');
        badge.textContent = '✓ Offline';
      }
    } else if (badge) {
      badge.remove();
    }

    if (offlineState.filterOnly) {
      row.classList.toggle('ness-hidden-offline-filter', !offline);
    } else {
      row.classList.remove('ness-hidden-offline-filter');
    }
  }

  function decorateVisibleRows() {
    const activePl = window.state && window.state.currentPlaylistId ? getPlaylistById(window.state.currentPlaylistId) : null;
    const plTrackRows = document.querySelectorAll('#playlist-tracks-list .track-row, #playlist-tracks-list .track-item');
    if (plTrackRows.length) {
      const byTitleArtist = new Map();
      if (activePl && Array.isArray(activePl.tracks)) {
        activePl.tracks.forEach((t) => {
          byTitleArtist.set(`${(t.title || '').trim().toLowerCase()}::${(t.artist || '').trim().toLowerCase()}`, t);
        });
      }
      plTrackRows.forEach((row) => {
        const idx = parseInt(row.dataset.trackIndex || row.dataset.index || '-1', 10);
        let tr = row._trackData || (activePl && Array.isArray(activePl.tracks) && idx >= 0 ? activePl.tracks[idx] : null);
        if (!tr && (row.dataset.trackId || row.dataset.trackTitle)) {
          tr = {
            id: row.dataset.trackId || '',
            title: row.dataset.trackTitle || '',
            artist: row.dataset.trackArtist || ''
          };
        }
        if (!tr) {
          const tEl = row.querySelector('.track-row-title, .track-title, .song-title');
          const aEl = row.querySelector('.track-row-artist, .track-artist, .song-artist');
          if (tEl) {
            tr = byTitleArtist.get(`${tEl.textContent.trim().toLowerCase()}::${(aEl ? aEl.textContent.trim().toLowerCase() : '')}`);
          }
        }
        if (tr) decorateRowBadge(row, makeTrackKey(tr), tr);
      });
    }

    document.querySelectorAll('.bento-track-row[data-track-key], #bento-liked-list .bento-track-row').forEach((row) => {
      const titleEl = row.querySelector('.bento-track-row-title');
      const artEl = row.querySelector('.bento-track-row-artist');
      const idKey = row.dataset.offlineKey || row.dataset.trackId || '';
      const key = idKey || (titleEl && artEl ? `${artEl.textContent.trim().toLowerCase()}::${titleEl.textContent.trim().toLowerCase()}` : '');
      if (key) decorateRowBadge(row, key, null);
    });
  }

  async function downloadPlaylistForOffline(playlist) {
    const pl = playlist || (window.state && window.state.currentPlaylistId ? getPlaylistById(window.state.currentPlaylistId) : null);
    if (!pl || !Array.isArray(pl.tracks) || pl.tracks.length === 0) {
      if (typeof window.showToast === 'function') window.showToast('Playlist kosong atau tidak ditemukan', 'info');
      return;
    }
    if (offlineState.job) {
      if (typeof window.showToast === 'function') window.showToast('Unduhan playlist lain sedang berjalan', 'info');
      return;
    }

    const remoteTracks = pl.tracks.filter((t) => t && t.platform !== 'local');
    const preStatus = await refreshStatusForTracks(remoteTracks);
    const queue = remoteTracks.filter((t) => {
      const k = makeTrackKey(t);
      return !(preStatus[k] && preStatus[k].offline);
    });

    if (queue.length === 0) {
      if (typeof window.showToast === 'function') window.showToast(`Semua ${remoteTracks.length} lagu di "${pl.name}" sudah tersedia offline!`, 'success');
      return;
    }

    const itemStates = new Map();
    queue.forEach((t) => itemStates.set(makeTrackKey(t), 'pending'));

    offlineState.job = {
      playlistId: pl.id,
      playlistName: pl.name || 'Playlist',
      total: queue.length,
      done: 0,
      failed: 0,
      currentTitle: queue[0].title || '',
      cancelled: false,
      itemStates
    };
    renderFloatingProgressPill();
    decorateVisibleRows();

    for (const tr of queue) {
      if (!offlineState.job || offlineState.job.cancelled) break;
      const k = makeTrackKey(tr);
      offlineState.job.currentTitle = tr.title || '';
      offlineState.job.itemStates.set(k, 'downloading');
      renderFloatingProgressPill();
      decorateVisibleRows();

      try {
        const res = await fetch(`http://127.0.0.1:${getServerPort()}/api/offline-download-track`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track: tr })
        });
        const data = await res.json().catch(() => ({}));
        if (data && data.success) {
          offlineState.statusMap.set(k, { offline: true, cachedId: data.cachedId || tr.id });
          offlineState.job.itemStates.delete(k);
          offlineState.job.done++;
        } else {
          offlineState.job.itemStates.set(k, 'failed');
          offlineState.job.failed++;
        }
      } catch (_) {
        offlineState.job.itemStates.set(k, 'failed');
        offlineState.job.failed++;
      }
      renderFloatingProgressPill();
      decorateVisibleRows();
    }

    const summary = offlineState.job ? { ...offlineState.job } : null;
    offlineState.job = null;
    renderFloatingProgressPill();
    decorateVisibleRows();

    if (summary && typeof window.showToast === 'function') {
      if (summary.cancelled) {
        window.showToast(`Unduhan "${summary.playlistName}" dibatalkan (${summary.done} tersimpan)`, 'info');
      } else if (summary.failed === 0) {
        window.showToast(`Playlist "${summary.playlistName}" siap offline (${summary.done} lagu)`, 'success');
      } else {
        window.showToast(`Selesai: ${summary.done} offline, ${summary.failed} gagal`, 'info');
      }
    }
  }

  function setOfflineFilterOnly(next) {
    offlineState.filterOnly = Boolean(next);
    document.querySelectorAll('#ness-btn-filter-offline, #bento-lib-filter-offline').forEach((btn) => {
      btn.classList.toggle('active', offlineState.filterOnly);
      btn.setAttribute('aria-pressed', String(offlineState.filterOnly));
    });
    const activePl = window.state && window.state.currentPlaylistId ? getPlaylistById(window.state.currentPlaylistId) : null;
    if (activePl && Array.isArray(activePl.tracks)) {
      refreshStatusForTracks(activePl.tracks).then(decorateVisibleRows);
    } else {
      decorateVisibleRows();
    }
  }

  function injectButtons() {
    const actionsBar = document.querySelector('#view-playlist-detail .action-bar.playlist-actions');
    if (actionsBar) {
      if (!document.getElementById('ness-btn-offline-playlist')) {
        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.id = 'ness-btn-offline-playlist';
        dlBtn.className = 'btn-outline-pill ness-offline-pill-btn';
        dlBtn.title = 'Simpan semua lagu terverifikasi ke cache offline';
        dlBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg><span>Unduh Playlist</span>`;
        dlBtn.addEventListener('click', () => downloadPlaylistForOffline(null));
        actionsBar.appendChild(dlBtn);
      }
      if (!document.getElementById('ness-btn-filter-offline')) {
        const fltBtn = document.createElement('button');
        fltBtn.type = 'button';
        fltBtn.id = 'ness-btn-filter-offline';
        fltBtn.className = 'btn-outline-pill ness-offline-pill-btn';
        fltBtn.setAttribute('aria-pressed', String(offlineState.filterOnly));
        fltBtn.textContent = 'Hanya lagu offline';
        fltBtn.addEventListener('click', () => setOfflineFilterOnly(!offlineState.filterOnly));
        actionsBar.appendChild(fltBtn);
      }
    }

    const libActions = document.querySelector('#view-library .bento-header-actions');
    if (libActions && !document.getElementById('bento-lib-filter-offline')) {
      const libBtn = document.createElement('button');
      libBtn.type = 'button';
      libBtn.id = 'bento-lib-filter-offline';
      libBtn.className = 'bento-personalize-btn ness-offline-filter-pill';
      libBtn.setAttribute('aria-pressed', String(offlineState.filterOnly));
      libBtn.textContent = 'Hanya lagu offline';
      libBtn.addEventListener('click', () => {
        setOfflineFilterOnly(!offlineState.filterOnly);
        const pls = (window.state && Array.isArray(window.state.playlists)) ? window.state.playlists : [];
        const allTracks = pls.flatMap((p) => (Array.isArray(p.tracks) ? p.tracks : []));
        if (allTracks.length) refreshStatusForTracks(allTracks);
      });
      libActions.appendChild(libBtn);
    }
  }

  function updateNetworkBanner() {
    const isOfflineNet = navigator.onLine === false;
    let banner = document.getElementById('ness-offline-net-banner');
    if (isOfflineNet) {
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'ness-offline-net-banner';
        banner.className = 'ness-offline-net-banner';
        banner.innerHTML = `
          <span>Mode Offline Aktif — Koneksi internet terputus</span>
          <button type="button" id="ness-offline-banner-filter">Tampilkan hanya lagu offline</button>
        `;
        document.body.appendChild(banner);
        banner.querySelector('#ness-offline-banner-filter').addEventListener('click', () => {
          setOfflineFilterOnly(true);
        });
      }
      banner.classList.add('is-visible');
    } else if (banner) {
      banner.classList.remove('is-visible');
    }
  }

  function attachObservers() {
    if (offlineState.hooked) return;
    offlineState.hooked = true;
    injectButtons();
    updateNetworkBanner();

    window.addEventListener('online', updateNetworkBanner);
    window.addEventListener('offline', updateNetworkBanner);

    const listEl = document.getElementById('playlist-tracks-list');
    if (listEl) {
      let debounceTimer = 0;
      const obs = new MutationObserver(() => {
        injectButtons();
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          const pl = window.state && window.state.currentPlaylistId ? getPlaylistById(window.state.currentPlaylistId) : null;
          if (pl && Array.isArray(pl.tracks) && pl.tracks.length) {
            refreshStatusForTracks(pl.tracks);
          } else {
            decorateVisibleRows();
          }
        }, 120);
      });
      obs.observe(listEl, { childList: true });
    }
  }

  window.NessOffline = {
    refreshStatusForTracks,
    downloadPlaylist: downloadPlaylistForOffline,
    setOfflineFilterOnly,
    isOfflineFilterOnly: () => offlineState.filterOnly,
    isTrackOffline,
    decorateVisibleRows,
    injectButtons
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(attachObservers, 350));
  } else {
    setTimeout(attachObservers, 350);
  }
})();

