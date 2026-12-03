'use strict';

(function initModule(root) {
  function createNessLyrics(ctx = {}) {
    const {
      Logic,
      LYRICS_OFFSETS_KEY,
      bentoState,
      dom,
      apiUrl,
      trackKey,
      getAudioEl,
      updateIslandDynamicWidth,
      pushOsIslandState,
      handleTogglePlay,
      syncPiPContent,
      isDemoMode
    } = ctx;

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


    const reducedMotionMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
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
      bentoState.lyricsUserScrollUntil = 0;
      bentoState.activeLyricIdx = -1;
      if (dom['bento-lyrics-scroll']) {
        setReturnToLiveVisible(dom['bento-lyrics-scroll'], false);
      }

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

    function ensureReturnToLiveBtn(container) {
      const pane = container && container.parentElement;
      if (!pane) return null;
      let btn = pane.querySelector('#bento-lyrics-return-btn');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'bento-lyrics-return-btn';
        btn.className = 'bento-lyrics-return-btn';
        btn.setAttribute('aria-label', 'Kembali ke baris lirik aktif');
        btn.textContent = 'Kembali ke Live';
        btn.addEventListener('click', () => {
          bentoState.lyricsUserScrollUntil = 0;
          btn.classList.remove('is-visible');
          const audio = getAudioEl();
          syncActiveLyricLine(audio ? audio.currentTime : 0, true);
        });
        pane.appendChild(btn);
      }
      return btn;
    }

    let returnBtnHideTimer = 0;

    function setReturnToLiveVisible(container, visible) {
      const btn = ensureReturnToLiveBtn(container);
      if (!btn) return;
      if (!visible && returnBtnHideTimer) {
        clearTimeout(returnBtnHideTimer);
        returnBtnHideTimer = 0;
      }
      const shouldShow = Boolean(visible && bentoState.lyricsHasSync && bentoState.lyricsLines && bentoState.lyricsLines.length > 0);
      btn.classList.toggle('is-visible', shouldShow);
    }

    function renderLyricsPanel(lines) {
      const container = dom['bento-lyrics-scroll'];
      if (!container) return;
      ensureReturnToLiveBtn(container);
      bentoState.lyricsUserScrollUntil = 0;
      setReturnToLiveVisible(container, false);
      if (!container.__nessScrollBound) {
        container.__nessScrollBound = true;
        const pauseAutoScroll = (ev) => {
          if (ev && ev.type === 'pointerdown' && ev.button !== 0) return;
          if (!bentoState.lyricsHasSync || !bentoState.lyricsLines || bentoState.lyricsLines.length === 0) return;
          bentoState.lyricsUserScrollUntil = performance.now() + 4500;
          bentoState.lyricsTargetScrollTop = null;
          setReturnToLiveVisible(container, true);
          if (returnBtnHideTimer) clearTimeout(returnBtnHideTimer);
          returnBtnHideTimer = setTimeout(() => {
            returnBtnHideTimer = 0;
            if (performance.now() >= bentoState.lyricsUserScrollUntil - 50) {
              setReturnToLiveVisible(container, false);
              const audio = getAudioEl();
              if (audio && !audio.paused) syncActiveLyricLine(audio.currentTime || 0, true);
            }
          }, 4600);
        };
        container.addEventListener('wheel', pauseAutoScroll, { passive: true });
        container.addEventListener('pointerdown', pauseAutoScroll, { passive: true });
        container.addEventListener('touchstart', pauseAutoScroll, { passive: true });
      }
      if (!lines || lines.length === 0) {
        setReturnToLiveVisible(container, false);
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
            setReturnToLiveVisible(container, false);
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
              setReturnToLiveVisible(container, false);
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
      if (window.NessConnect && typeof window.NessConnect.scheduleStatePush === 'function') {
        window.NessConnect.scheduleStatePush(120);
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


    return {
      hasManualLyricsOffset,
      getEffectiveLyricsOffsetSec,
      getEffectiveLyricsTimeScale,
      syncSharedLyricsTimingGlobals,
      saveLyricsOffset,
      updateLyricsOffsetUI,
      animateLyricSwap,
      recomputeLyricsTimeScale,
      startLyricSyncLoop,
      stopLyricSyncLoop,
      waitForAudioMetadataForKey,
      extractTrackVideoId,
      getAudioPlaybackLatencySec,
      formatProviderBadgeLabel,
      requestAcousticLyricsAlignment,
      loadLiveLyrics,
      interludeKindLabel,
      renderLyricsPanel,
      updateActiveInterludeVisual,
      findNeighborVocalText,
      syncActiveLyricLine
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createNessLyrics };
  }
  if (root) {
    root.createNessLyrics = createNessLyrics;
  }
})(typeof window !== 'undefined' ? window : globalThis);
