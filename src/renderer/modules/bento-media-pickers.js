'use strict';

/**
 * NESS Media Pickers (Modular extraction — zero God-File bloat in bento-app.js)
 * 1. Upstream Riff 45a5793 "Ganti Lirik" (Change Lyrics Picker per song across
 *    LRCLIB, Musixmatch, Kugou, NetEase, Genius + Back to Automatic + No Lyrics + Write My Own)
 * 2. Interactive "Ganti Sumber Audio" (Fix Wrong Audio Source across YT Music,
 *    YouTube, SoundCloud with live duration/platform preview & persistent lock)
 */
(function initNessMediaPickers() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const PROVIDER_LABELS = {
    ytmusic: 'YT Music (Asli)',
    apple_ttml: 'Apple Studio',
    lrclib: 'LRCLIB',
    musixmatch: 'Musixmatch',
    kugou: 'Kugou',
    netease: 'NetEase',
    genius: 'Genius'
  };

  const PLATFORM_LABELS = {
    ytmusic: 'YT Music',
    youtube: 'YouTube',
    soundcloud: 'SoundCloud'
  };

  let deps = {
    apiUrl: async (p) => p,
    getActiveTrack: () => (window.state && window.state.currentTrack) || null,
    getAudioEl: () => document.getElementById('native-audio'),
    showToast: (msg) => { if (typeof window.showToast === 'function') window.showToast(msg); },
    onLyricsChanged: () => {},
    onAudioSourceChanged: () => {}
  };

  const st = {
    lyricsTrack: null,
    lyricsOptions: [],
    lyricsSelected: -1,
    lyricsReqToken: 0,
    audioTrack: null,
    audioOptions: [],
    audioReqToken: 0,
    audioPlatformFilter: 'all',
    spotifyRef: null,
    previewAudio: null
  };

  function getAuthHeaders(withJson = false) {
    const tok = (window.electronAPI && window.electronAPI.serverToken) || '';
    const h = {};
    if (tok) h['x-riff-token'] = tok;
    if (withJson) h['Content-Type'] = 'application/json';
    return h;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function formatDur(sec) {
    const total = Math.round(Number(sec) || 0);
    if (!total || total <= 0) return '';
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function lyricsPlainPreview(raw) {
    return String(raw || '')
      .split('\n')
      .map((line) => line.replace(/^\s*(\[\d+:\d+(?:[.:]\d+)?\])+/, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, '').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function ensureModalRoot() {
    let lyrModal = document.getElementById('ness-lyrics-picker-modal');
    if (!lyrModal) {
      lyrModal = document.createElement('div');
      lyrModal.id = 'ness-lyrics-picker-modal';
      lyrModal.className = 'ness-picker-backdrop';
      lyrModal.setAttribute('aria-hidden', 'true');
      lyrModal.innerHTML = `
        <div class="ness-picker-dialog ness-lyrics-picker-dialog" role="dialog" aria-modal="true" aria-label="Ganti Sumber Lirik">
          <div class="ness-picker-head">
            <div>
              <h3 class="ness-picker-title">Ganti Lirik Lagu Ini</h3>
              <p class="ness-picker-sub">Pilih lirik terbaik dari LRCLIB, Musixmatch, Kugou, NetEase, atau Genius — disimpan khusus untuk lagu ini.</p>
            </div>
            <button type="button" class="ness-picker-close" id="ness-lyr-picker-close" aria-label="Tutup">✕</button>
          </div>
          <form class="ness-picker-search-row" id="ness-lyr-picker-form">
            <input type="text" class="ness-picker-input" id="ness-lyr-picker-title" placeholder="Judul lagu" spellcheck="false" />
            <input type="text" class="ness-picker-input" id="ness-lyr-picker-artist" placeholder="Artis" spellcheck="false" />
            <button type="submit" class="ness-picker-btn primary" id="ness-lyr-picker-search-btn">Cari</button>
          </form>
          <div class="ness-lyrics-picker-grid">
            <div class="ness-picker-list" id="ness-lyr-picker-list"></div>
            <pre class="ness-lyrics-preview" id="ness-lyr-picker-preview">Pilih kandidat di sebelah kiri untuk melihat pratinjau lirik.</pre>
          </div>
          <div class="ness-picker-footer">
            <button type="button" class="ness-picker-btn" id="ness-lyr-picker-auto">Kembali Otomatis</button>
            <button type="button" class="ness-picker-btn" id="ness-lyr-picker-none">Tanpa Lirik</button>
            <button type="button" class="ness-picker-btn" id="ness-lyr-picker-edit">Edit Manual</button>
            <button type="button" class="ness-picker-btn primary" id="ness-lyr-picker-use" disabled>Pakai Lirik Ini</button>
          </div>
        </div>
      `;
      document.body.appendChild(lyrModal);

      lyrModal.addEventListener('click', (e) => { if (e.target === lyrModal) closeLyricsPicker(); });
      document.getElementById('ness-lyr-picker-close').addEventListener('click', closeLyricsPicker);
      document.getElementById('ness-lyr-picker-form').addEventListener('submit', (e) => { e.preventDefault(); searchLyricsOptions(); });
      document.getElementById('ness-lyr-picker-use').addEventListener('click', applySelectedLyricsOption);
      document.getElementById('ness-lyr-picker-auto').addEventListener('click', async () => {
        const track = st.lyricsTrack;
        closeLyricsPicker();
        if (track) await saveLyricsChoice(track, { reset: true }, 'Lirik dikembalikan ke pencarian otomatis');
      });
      document.getElementById('ness-lyr-picker-none').addEventListener('click', async () => {
        const track = st.lyricsTrack;
        closeLyricsPicker();
        if (track) await saveLyricsChoice(track, { lyrics: '' }, 'Lirik disembunyikan untuk lagu ini');
      });
      document.getElementById('ness-lyr-picker-edit').addEventListener('click', () => {
        const opt = st.lyricsOptions[st.lyricsSelected];
        closeLyricsPicker();
        if (typeof window.openCustomLyricsEditor === 'function') {
          window.openCustomLyricsEditor();
          const ta = document.getElementById('custom-lyrics-textarea');
          if (opt && ta) ta.value = lyricsPlainPreview(opt.lyrics);
        }
      });
    }

    let audModal = document.getElementById('ness-audio-picker-modal');
    if (!audModal) {
      audModal = document.createElement('div');
      audModal.id = 'ness-audio-picker-modal';
      audModal.className = 'ness-picker-backdrop';
      audModal.setAttribute('aria-hidden', 'true');
      audModal.innerHTML = `
        <div class="ness-picker-dialog ness-audio-picker-dialog" role="dialog" aria-modal="true" aria-label="Ganti Sumber Audio">
          <div class="ness-picker-head">
            <div>
              <h3 class="ness-picker-title">Ganti Sumber Audio Lagu Ini</h3>
              <p class="ness-picker-sub">Jika suara lagu playlist tidak sama dengan di Spotify, pilih versi resmi YT Music / YouTube / SoundCloud yang tepat di bawah ini.</p>
            </div>
            <button type="button" class="ness-picker-close" id="ness-aud-picker-close" aria-label="Tutup">✕</button>
          </div>
          <form class="ness-picker-search-row" id="ness-aud-picker-form">
            <input type="text" class="ness-picker-input" id="ness-aud-picker-title" placeholder="Judul lagu" spellcheck="false" />
            <input type="text" class="ness-picker-input" id="ness-aud-picker-artist" placeholder="Artis" spellcheck="false" />
            <button type="submit" class="ness-picker-btn primary" id="ness-aud-picker-search-btn">Cari</button>
          </form>
          <div class="ness-aud-picker-toolbar" id="ness-aud-picker-toolbar">
            <div class="ness-aud-filter-tabs" id="ness-aud-filter-tabs" role="tablist" aria-label="Filter penyedia">
              <button type="button" class="ness-aud-filter-tab is-active" data-filter="all">Semua</button>
              <button type="button" class="ness-aud-filter-tab" data-filter="ytmusic">YT Music</button>
              <button type="button" class="ness-aud-filter-tab" data-filter="youtube">YouTube</button>
              <button type="button" class="ness-aud-filter-tab" data-filter="soundcloud">SoundCloud</button>
            </div>
            <button type="button" class="ness-picker-btn ness-aud-preview-btn" id="ness-aud-picker-preview-btn" style="display:none;" title="Putar cuplikan resmi Spotify 22 detik untuk mencocokkan suara">Putar Cuplikan Spotify</button>
          </div>
          <div class="ness-picker-list ness-audio-picker-list" id="ness-aud-picker-list"></div>
          <div class="ness-picker-footer">
            <button type="button" class="ness-picker-btn" id="ness-aud-picker-reset" title="Hapus kunci manual dan cari ulang sumber otomatis">Reset ke Otomatis</button>
            <span class="ness-picker-hint" id="ness-aud-picker-hint">Sumber yang dipilih akan dikunci permanen dan mengganti cache lama.</span>
            <button type="button" class="ness-picker-btn" id="ness-aud-picker-cancel">Tutup</button>
          </div>
        </div>
      `;
      document.body.appendChild(audModal);

      audModal.addEventListener('click', (e) => { if (e.target === audModal) closeAudioPicker(); });
      document.getElementById('ness-aud-picker-close').addEventListener('click', closeAudioPicker);
      document.getElementById('ness-aud-picker-cancel').addEventListener('click', closeAudioPicker);
      document.getElementById('ness-aud-picker-form').addEventListener('submit', (e) => { e.preventDefault(); searchAudioOptions(); });
      document.getElementById('ness-aud-picker-reset').addEventListener('click', () => resetAudioSourceToAuto());
      document.getElementById('ness-aud-picker-preview-btn').addEventListener('click', toggleSpotifyRefPreview);
      audModal.querySelectorAll('.ness-aud-filter-tab').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
          st.audioPlatformFilter = tabBtn.getAttribute('data-filter') || 'all';
          audModal.querySelectorAll('.ness-aud-filter-tab').forEach((b) => b.classList.toggle('is-active', b === tabBtn));
          renderAudioOptionsList();
        });
      });
    }
  }

  // ==========================================================================
  // 1. CHANGE LYRICS PICKER (Upstream Riff 45a5793)
  // ==========================================================================
  function selectLyricsOption(index) {
    st.lyricsSelected = index;
    const opt = st.lyricsOptions[index] || null;
    const list = document.getElementById('ness-lyr-picker-list');
    const preview = document.getElementById('ness-lyr-picker-preview');
    const useBtn = document.getElementById('ness-lyr-picker-use');
    if (list) {
      list.querySelectorAll('.ness-picker-item').forEach((el, i) => el.classList.toggle('is-selected', i === index));
    }
    if (preview) {
      preview.textContent = opt ? lyricsPlainPreview(opt.lyrics) : 'Tidak ada pratinjau lirik.';
      preview.scrollTop = 0;
    }
    if (useBtn) useBtn.disabled = !opt;
  }

  async function searchLyricsOptions() {
    const tok = ++st.lyricsReqToken;
    const title = (document.getElementById('ness-lyr-picker-title')?.value || '').trim();
    const artist = (document.getElementById('ness-lyr-picker-artist')?.value || '').trim();
    const listEl = document.getElementById('ness-lyr-picker-list');
    if (listEl) listEl.innerHTML = '<div class="ness-picker-empty">Mencari lirik dari LRCLIB, Musixmatch, Kugou, NetEase, &amp; Genius...</div>';
    selectLyricsOption(-1);

    const audio = deps.getAudioEl();
    const realDur = (audio && Number.isFinite(audio.duration) && audio.duration > 20)
      ? Math.round(audio.duration)
      : (st.lyricsTrack && st.lyricsTrack.duration && st.lyricsTrack.duration !== 228 ? Math.round(st.lyricsTrack.duration) : 0);
    const fbArtist = (st.lyricsTrack && st.lyricsTrack._sourceMeta && st.lyricsTrack._sourceMeta.artist) || '';
    const rawVid = (st.lyricsTrack && (st.lyricsTrack.resolvedYtId || (st.lyricsTrack._sourceMeta && st.lyricsTrack._sourceMeta.id) || (st.lyricsTrack.platform !== 'soundcloud' ? st.lyricsTrack.id : ''))) || '';
    const videoId = /^[A-Za-z0-9_-]{11}$/.test(String(rawVid)) ? String(rawVid) : '';

    let options = [];
    try {
      const qs = new URLSearchParams({
        title,
        artist,
        fallbackArtist: fbArtist,
        videoId,
        duration: String(realDur || 0)
      });
      const res = await fetch(await deps.apiUrl(`/api/lyrics-options?${qs.toString()}`), { headers: getAuthHeaders(false) });
      const data = await res.json();
      options = Array.isArray(data && data.options) ? data.options : [];
    } catch (_) {}

    if (tok !== st.lyricsReqToken) return;
    st.lyricsOptions = options;
    if (!listEl) return;
    listEl.innerHTML = '';

    if (!options.length) {
      listEl.innerHTML = '<div class="ness-picker-empty">Tidak ditemukan kandidat lirik. Coba ubah judul atau artis di atas lalu klik Cari.</div>';
      selectLyricsOption(-1);
      return;
    }

    options.forEach((opt, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ness-picker-item';
      const provName = PROVIDER_LABELS[opt.provider] || opt.provider || 'Lirik';
      const syncTag = opt.synced ? '<span class="ness-picker-badge synced">Tersinkron</span>' : '<span class="ness-picker-badge">Teks</span>';
      const durStr = formatDur(opt.duration);
      const albumStr = opt.album && opt.album.toLowerCase() !== String(opt.title || title).toLowerCase() ? opt.album : '';
      btn.innerHTML = `
        <div class="ness-picker-item-main">
          <div class="ness-picker-item-title">${escapeHtml(opt.title || title)} ${syncTag}</div>
          <div class="ness-picker-item-meta">${escapeHtml([opt.artist, albumStr, provName, durStr].filter(Boolean).join(' · '))}</div>
        </div>
      `;
      btn.addEventListener('click', () => selectLyricsOption(i));
      btn.addEventListener('dblclick', () => { selectLyricsOption(i); applySelectedLyricsOption(); });
      listEl.appendChild(btn);
    });
    selectLyricsOption(0);
  }

  async function saveLyricsChoice(track, payload, toastMsg) {
    if (!track) return false;
    try {
      const qs = new URLSearchParams({ title: track.title || '', artist: track.artist || '' });
      const res = await fetch(await deps.apiUrl(`/api/save-custom-lyrics?${qs.toString()}`), {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data || !data.success) throw new Error((data && data.error) || 'Gagal menyimpan');
      if (window.lyricsSessionCache && typeof window.lyricsSessionCache.clear === 'function') window.lyricsSessionCache.clear();
      deps.showToast(toastMsg);
      window.dispatchEvent(new CustomEvent('ness-lyrics-picked', { detail: { track, reset: Boolean(payload.reset) } }));
      if (typeof deps.onLyricsChanged === 'function') deps.onLyricsChanged(track);
      return true;
    } catch (err) {
      deps.showToast(`Gagal mengubah lirik: ${err.message}`);
      return false;
    }
  }

  async function applySelectedLyricsOption() {
    const opt = st.lyricsOptions[st.lyricsSelected];
    if (!opt || !st.lyricsTrack) return;
    const track = st.lyricsTrack;
    closeLyricsPicker();
    const provName = PROVIDER_LABELS[opt.provider] || opt.provider || 'Provider';
    await saveLyricsChoice(
      track,
      { lyrics: `[by:riff-pick:${opt.provider || 'lrclib'}]\n${opt.lyrics}` },
      `Lirik ${provName} dipasang untuk lagu ini`
    );
  }

  function openLyricsPicker(trackOverride = null) {
    ensureModalRoot();
    const track = trackOverride || deps.getActiveTrack();
    if (!track) {
      deps.showToast('Putar lagu terlebih dahulu untuk mengganti lirik');
      return;
    }
    st.lyricsTrack = track;
    const tIn = document.getElementById('ness-lyr-picker-title');
    const aIn = document.getElementById('ness-lyr-picker-artist');
    if (tIn) tIn.value = track.title || '';
    const artistVal = (/^(?:various artists|unknown artist)$/i.test(String(track.artist || '').trim()) && track._sourceMeta && track._sourceMeta.artist)
      ? track._sourceMeta.artist
      : (track.artist || '');
    if (aIn) aIn.value = artistVal;
    const modal = document.getElementById('ness-lyrics-picker-modal');
    if (modal) {
      modal.classList.add('is-open');
      modal.setAttribute('aria-hidden', 'false');
    }
    searchLyricsOptions();
  }

  function closeLyricsPicker() {
    st.lyricsReqToken++;
    const modal = document.getElementById('ness-lyrics-picker-modal');
    if (modal) {
      modal.classList.remove('is-open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  // ==========================================================================
  // 2. INTERACTIVE CHANGE AUDIO SOURCE PICKER (Fix Spotify Mismatches)
  // ==========================================================================
  function stopSpotifyRefPreview() {
    if (st.previewAudio) {
      try { st.previewAudio.pause(); } catch (_) {}
      try { st.previewAudio.removeAttribute('src'); } catch (_) {}
      st.previewAudio = null;
    }
    const prevBtn = document.getElementById('ness-aud-picker-preview-btn');
    if (prevBtn) {
      prevBtn.classList.remove('is-playing');
      prevBtn.textContent = 'Putar Cuplikan Spotify';
    }
  }

  function toggleSpotifyRefPreview() {
    const refUrl = st.spotifyRef && st.spotifyRef.audioPreviewUrl;
    const prevBtn = document.getElementById('ness-aud-picker-preview-btn');
    if (!refUrl || !prevBtn) return;
    if (st.previewAudio && !st.previewAudio.paused) {
      stopSpotifyRefPreview();
      return;
    }
    stopSpotifyRefPreview();
    const mainAudio = deps.getAudioEl && deps.getAudioEl();
    if (mainAudio && !mainAudio.paused) {
      try { mainAudio.pause(); } catch (_) {}
    }
    const pv = new Audio(refUrl);
    pv.volume = mainAudio ? Math.max(0.25, Math.min(1, Number(mainAudio.volume) || 0.85)) : 0.85;
    st.previewAudio = pv;
    prevBtn.classList.add('is-playing');
    prevBtn.textContent = 'Hentikan Cuplikan';
    pv.addEventListener('ended', stopSpotifyRefPreview, { once: true });
    pv.addEventListener('error', () => {
      stopSpotifyRefPreview();
      deps.showToast('Cuplikan Spotify tidak tersedia untuk lagu ini');
    }, { once: true });
    pv.play().catch(() => stopSpotifyRefPreview());
  }

  function renderAudioOptionsList() {
    const listEl = document.getElementById('ness-aud-picker-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const activeFilter = st.audioPlatformFilter || 'all';
    const filtered = activeFilter === 'all'
      ? st.audioOptions
      : st.audioOptions.filter((opt) => (opt.platform || '') === activeFilter);

    if (!filtered.length) {
      listEl.innerHTML = '<div class="ness-picker-empty">Tidak ditemukan sumber audio untuk filter ini. Coba tab Semua atau ubah kata kunci pencarian di atas.</div>';
      return;
    }

    const tr = st.audioTrack;
    const curId = (tr && ((tr._manualSource && tr._manualSource.id) || tr.resolvedYtId || (tr._sourceMeta && tr._sourceMeta.id) || tr.id)) || '';
    const curPlat = (tr && ((tr._manualSource && tr._manualSource.platform) || (tr._sourceMeta && tr._sourceMeta.platform) || '')) || '';
    filtered.forEach((opt) => {
      const row = document.createElement('button');
      row.type = 'button';
      const isCur = Boolean(curId && opt.id === curId && (!curPlat || curPlat === opt.platform));
      row.className = 'ness-picker-item ness-audio-picker-item' + (isCur ? ' is-selected' : '');
      const platLabel = PLATFORM_LABELS[opt.platform] || opt.platform || 'Audio';
      const officialTag = opt.isOfficial ? '<span class="ness-picker-badge synced">Resmi</span>' : '';
      const activeTag = isCur ? '<span class="ness-picker-badge">Dipakai</span>' : '';
      const durStr = formatDur(opt.duration);
      row.innerHTML = `
        <img class="ness-audio-picker-thumb" src="${escapeHtml(opt.thumbnail || '../../assets/ness-sunset.svg')}" alt="" referrerpolicy="no-referrer" />
        <div class="ness-picker-item-main">
          <div class="ness-picker-item-title">${escapeHtml(opt.title || 'Untitled')} ${officialTag} ${activeTag}</div>
          <div class="ness-picker-item-meta">${escapeHtml([opt.artist, platLabel, durStr].filter(Boolean).join(' · '))}</div>
        </div>
        <span class="ness-audio-picker-cta">${isCur ? 'Dipakai' : 'Pilih'}</span>
      `;
      row.addEventListener('click', () => applySelectedAudioSource(opt));
      listEl.appendChild(row);
    });
  }

  async function searchAudioOptions() {
    const tok = ++st.audioReqToken;
    const title = (document.getElementById('ness-aud-picker-title')?.value || '').trim();
    const artist = (document.getElementById('ness-aud-picker-artist')?.value || '').trim();
    const listEl = document.getElementById('ness-aud-picker-list');
    const prevBtn = document.getElementById('ness-aud-picker-preview-btn');
    if (prevBtn) prevBtn.style.display = 'none';
    if (listEl) listEl.innerHTML = '<div class="ness-picker-empty">Mencari sumber audio resmi di YT Music, YouTube, &amp; SoundCloud...</div>';

    let options = [];
    let spotifyReference = null;
    try {
      const tr = st.audioTrack;
      const trackId = (tr && (tr._origId || tr.spotifyId || tr.id)) || '';
      const rawDur = (tr && Number(tr._catalogDuration || tr.duration)) || 0;
      const qs = new URLSearchParams({
        title,
        artist,
        trackId: String(trackId),
        duration: String(rawDur && Math.round(rawDur) !== 228 ? Math.round(rawDur) : 0)
      });
      const res = await fetch(await deps.apiUrl(`/api/audio-options?${qs.toString()}`), { headers: getAuthHeaders(false) });
      const data = await res.json();
      options = Array.isArray(data && data.options) ? data.options : [];
      spotifyReference = (data && data.spotifyReference) || null;
      if (data && data.resolvedQuery && data.resolvedQuery.artist) {
        const aIn = document.getElementById('ness-aud-picker-artist');
        if (aIn && !aIn.value.trim()) aIn.value = data.resolvedQuery.artist;
        if (tr && /^(?:various artists|unknown artist)$/i.test(String(tr.artist || '').trim())) {
          tr.artist = data.resolvedQuery.artist;
        }
      }
    } catch (_) {}

    if (tok !== st.audioReqToken) return;
    st.audioOptions = options;
    st.spotifyRef = spotifyReference;
    if (prevBtn) {
      prevBtn.style.display = (spotifyReference && spotifyReference.audioPreviewUrl) ? 'inline-flex' : 'none';
    }
    if (!options.length && listEl) {
      listEl.innerHTML = '<div class="ness-picker-empty">Tidak ditemukan sumber audio. Coba perbaiki judul atau artis di atas lalu klik Cari.</div>';
      return;
    }
    renderAudioOptionsList();
  }

  async function applySelectedAudioSource(opt) {
    const track = st.audioTrack;
    if (!track || !opt) return;
    stopSpotifyRefPreview();
    closeAudioPicker();
    deps.showToast(`Mengalihkan audio ke ${opt.artist || ''} - ${opt.title || ''}...`);

    const prevId = (track._manualSource && track._manualSource.id) || track.resolvedYtId || (track._sourceMeta && track._sourceMeta.id) || track.id || '';
    const origId = track._origId || track.id || '';
    const origPlatform = track._origPlatform || (/^(?:sp_|dz_|it_)/i.test(String(origId)) ? (String(origId).startsWith('sp_') ? 'spotify' : (String(origId).startsWith('dz_') ? 'deezer' : 'itunes')) : (track.platform || 'ytmusic'));
    track._origId = origId;
    track._origPlatform = origPlatform;
    const isCatalogTrack = origPlatform === 'spotify' || origPlatform === 'deezer' || origPlatform === 'itunes' || /^(?:sp_|dz_|dz-|it_|it-)/i.test(String(origId));

    if (typeof window.evictClientTrackCache === 'function') {
      window.evictClientTrackCache(track, prevId);
    }

    delete track._preloadedStreamUrl;
    delete track._preloadedStreamQuality;
    delete track._preloadedQualityMeta;
    delete track._preloadedSourceMeta;
    delete track._preloadedAt;
    delete track._cachedId;
    delete track.streamUrl;
    track.isCached = false;
    track._forceBustOnce = true;
    track._nessCacheVerified = true;
    track._retryCount = 0;
    track._gaveUp = false;
    track._errorRetryStage = 0;

    track._manualSource = {
      id: opt.id,
      platform: opt.platform || 'ytmusic',
      url: opt.url || '',
      userSelected: true
    };
    track._sourceMeta = {
      id: opt.id,
      title: opt.title || track.title,
      artist: opt.artist || track.artist,
      thumbnail: opt.thumbnail || track.thumbnail || '',
      platform: opt.platform || 'ytmusic',
      url: opt.url || '',
      userSelected: true
    };

    if (isCatalogTrack) {
      // Never mutate immutable Spotify/Deezer/iTunes track.id or track.platform so multi-hop switches always stay reversible!
      track.platform = origPlatform;
      track.id = origId;
      track.resolvedYtId = (opt.platform === 'soundcloud') ? '' : opt.id;
      track.url = opt.url || (opt.platform !== 'soundcloud' && opt.id ? `https://www.youtube.com/watch?v=${opt.id}` : '');
    } else if (opt.platform === 'soundcloud') {
      track.platform = 'soundcloud';
      track.url = opt.url || '';
      track.resolvedYtId = '';
      if (opt.id) track.id = opt.id;
    } else {
      track.platform = opt.platform || 'ytmusic';
      track.resolvedYtId = opt.id;
      track.url = opt.url || (opt.id ? `https://www.youtube.com/watch?v=${opt.id}` : '');
    }
    if (opt.duration > 20) {
      track.duration = opt.duration;
      track._catalogDuration = opt.duration;
    }

    try {
      await fetch(await deps.apiUrl('/api/save-track-source'), {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          artist: track.artist || '',
          title: track.title || '',
          cleanId: origId,
          prevId,
          origPlatform,
          resolvedId: opt.id,
          url: opt.url || '',
          platform: opt.platform || 'ytmusic',
          duration: Number(opt.duration || track._catalogDuration || track.duration) || 0,
          userSelected: true,
          sourceMeta: track._sourceMeta
        })
      });
    } catch (_) {}

    if (typeof deps.onAudioSourceChanged === 'function') {
      deps.onAudioSourceChanged(track, opt);
    } else if (typeof window.playTrack === 'function' && window.state) {
      window.playTrack(track, window.state.queue || [track], window.state.queueIndex || 0, window.state.currentTrackContext || 'playlist');
    }
  }

  async function resetAudioSourceToAuto() {
    const track = st.audioTrack;
    if (!track) return;
    stopSpotifyRefPreview();
    closeAudioPicker();
    deps.showToast('Mengembalikan sumber audio ke pencarian otomatis resmi...');

    const prevId = (track._manualSource && track._manualSource.id) || track.resolvedYtId || (track._sourceMeta && track._sourceMeta.id) || track.id || '';
    const origId = track._origId || track.id || '';
    const origPlatform = track._origPlatform || (/^(?:sp_|dz_|it_)/i.test(String(origId)) ? (String(origId).startsWith('sp_') ? 'spotify' : (String(origId).startsWith('dz_') ? 'deezer' : 'itunes')) : (track.platform || 'ytmusic'));

    if (typeof window.evictClientTrackCache === 'function') {
      window.evictClientTrackCache(track, prevId);
    }
    delete track._manualSource;
    delete track._sourceMeta;
    delete track._preloadedStreamUrl;
    delete track._preloadedStreamQuality;
    delete track._preloadedQualityMeta;
    delete track._preloadedSourceMeta;
    delete track._preloadedAt;
    delete track._cachedId;
    delete track.streamUrl;
    track.resolvedYtId = '';
    track.platform = origPlatform;
    track.id = origId;
    if (/^(?:spotify|deezer|itunes)$/i.test(origPlatform)) track.url = '';
    track.isCached = false;
    track._forceBustOnce = true;

    try {
      await fetch(await deps.apiUrl('/api/reset-track-source'), {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({
          cleanId: origId,
          prevId,
          artist: track.artist || '',
          title: track.title || '',
          origPlatform
        })
      });
    } catch (_) {}

    if (typeof deps.onAudioSourceChanged === 'function') {
      deps.onAudioSourceChanged(track, null);
    } else if (typeof window.playTrack === 'function' && window.state) {
      window.playTrack(track, window.state.queue || [track], window.state.queueIndex || 0, window.state.currentTrackContext || 'playlist');
    }
  }

  function openAudioPicker(trackOverride = null) {
    ensureModalRoot();
    stopSpotifyRefPreview();
    const track = trackOverride || deps.getActiveTrack();
    if (!track) {
      deps.showToast('Putar lagu terlebih dahulu untuk mengganti sumber audio');
      return;
    }
    st.audioTrack = track;
    st.audioPlatformFilter = 'all';
    document.querySelectorAll('#ness-aud-filter-tabs .ness-aud-filter-tab').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-filter') === 'all');
    });
    const tIn = document.getElementById('ness-aud-picker-title');
    const aIn = document.getElementById('ness-aud-picker-artist');
    if (tIn) tIn.value = track.title || '';
    if (aIn) aIn.value = /^(?:various artists|unknown artist)$/i.test(String(track.artist || '').trim()) ? '' : (track.artist || '');
    const modal = document.getElementById('ness-audio-picker-modal');
    if (modal) {
      modal.classList.add('is-open');
      modal.setAttribute('aria-hidden', 'false');
    }
    searchAudioOptions();
  }

  function closeAudioPicker() {
    st.audioReqToken++;
    stopSpotifyRefPreview();
    const modal = document.getElementById('ness-audio-picker-modal');
    if (modal) {
      modal.classList.remove('is-open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLyricsPicker();
      closeAudioPicker();
    }
  });

  window.NessMediaPickers = {
    configure(options = {}) {
      deps = Object.assign({}, deps, options);
    },
    openLyricsPicker,
    closeLyricsPicker,
    openAudioPicker,
    closeAudioPicker,
    getState: () => ({
      lyricsOpen: Boolean(document.getElementById('ness-lyrics-picker-modal')?.classList.contains('is-open')),
      audioOpen: Boolean(document.getElementById('ness-audio-picker-modal')?.classList.contains('is-open')),
      lyricsCount: st.lyricsOptions.length,
      audioCount: st.audioOptions.length
    })
  };
})();
