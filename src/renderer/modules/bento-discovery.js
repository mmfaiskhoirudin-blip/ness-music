'use strict';

(function initModule(root) {
  function createNessDiscovery(ctx = {}) {
    const {
      Logic,
      Taste,
      ICONS,
      FEED_CACHE_PREFIX,
      bentoState,
      dom,
      apiUrl,
      openTrackMenu,
      getTasteExternalCounts,
      getTasteStageInfo,
      recordTasteSignal,
      getColdStartPool,
      hasUserStartedListening,
      setActivePlaylistContext,
      scheduleAdaptiveWallRefresh,
      trackKey,
      DEFAULT_ART,
      getTrackArt,
      getTrackThumb,
      SOURCE_BADGE_META,
      escapeHtml,
      prewarmTrackStream,
      scheduleHoverPrewarm,
      playBentoTrack,
      syncTrackVisuals,
      getMergedPlayHistory,
      renderAlbumMarquee,
      getUserPlaylists,
      getPlaylistCover,
      openSpotifyImportTrigger,
      renderCollectionTracksFiltered,
      openUserPlaylist,
      renderUserPlaylists,
      renderTrackList,
      isDemoMode
    } = ctx;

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


    return {
      renderDailyMixes,
      renderSpotifyQuickPicks,
      savePlaylistToUserLibrary,
      renderLocalPlaylistMatches,
      openSearchPlaylistPreview,
      openSpotifyEntityPreview,
      ensureSpotifyConnectAction,
      syncRegionButtons,
      renderNewReleases,
      renderOnlineAlbums,
      renderOnlinePlaylists,
      openOnlineCollection,
      applyHomeFeedData,
      loadHomeFeed
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createNessDiscovery };
  }
  if (root) {
    root.createNessDiscovery = createNessDiscovery;
  }
})(typeof window !== 'undefined' ? window : globalThis);
