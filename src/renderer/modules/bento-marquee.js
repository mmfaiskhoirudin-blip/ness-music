'use strict';

(function initModule(root) {
  function createNessMarquee(ctx = {}) {
    const {
      Taste,
      ICONS,
      ADAPTIVE_RECS_KEY,
      ADAPTIVE_ONLINE_PL_KEY,
      bentoState,
      dom,
      apiUrl,
      openTrackMenu,
      getTasteExternalCounts,
      getColdStartPool,
      hasUserStartedListening,
      getActivePlaylistForMarquee,
      trackKey,
      DEFAULT_ART,
      getTrackArt,
      getTrackThumb,
      sampleEvenly,
      escapeHtml,
      switchView,
      scheduleHoverPrewarm,
      playBentoTrack,
      renderDailyMixes,
      renderSpotifyQuickPicks,
      getUserPlaylists,
      isDemoMode
    } = ctx;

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


    return {
      scheduleAdaptiveWallRefresh,
      refreshAdaptiveWallOnline,
      cleanHistoryEntryDisplay,
      getMergedPlayHistory,
      renderWeeklyStatsCard,
      renderAlbumMarquee
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createNessMarquee };
  }
  if (root) {
    root.createNessMarquee = createNessMarquee;
  }
})(typeof window !== 'undefined' ? window : globalThis);
