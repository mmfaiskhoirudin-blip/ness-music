'use strict';

(function initModule(root) {
  function createNessIslandBridge(ctx = {}) {
    const {
      Logic,
      bentoState,
      dom,
      trackKey,
      isTrackLiked,
      DEFAULT_ART,
      getTrackArt,
      getAudioEl,
      handleTogglePlay,
      handleNextTrack,
      handlePrevTrack,
      showBentoToast
    } = ctx;

    let _islandMeasureCtx = null;
    let _diPrismAngle = 132;
    let _diPrismTimer = 0;

    function pulseInAppIslandRefraction(deltaDeg = 38) {
      const el = dom['dynamic-island'];
      if (!el) return;
      _diPrismAngle = (_diPrismAngle + deltaDeg) % 360;
      el.style.setProperty('--di-prism-angle', `${Math.round(_diPrismAngle)}deg`);
      el.classList.remove('is-refracting');
      void el.offsetWidth;
      el.classList.add('is-refracting');
      clearTimeout(_diPrismTimer);
      _diPrismTimer = setTimeout(() => el.classList.remove('is-refracting'), 540);
    }

    function measureIslandLyricWidth(text) {
      const clean = String(text || '').trim();
      if (!clean) return 260;
      try {
        if (!_islandMeasureCtx) {
          const c = document.createElement('canvas');
          _islandMeasureCtx = c.getContext('2d');
        }
        if (_islandMeasureCtx) {
          _islandMeasureCtx.font = "700 13px 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif";
          const textPx = _islandMeasureCtx.measureText(clean).width;
          // Cap compact width <= 456px so expanding to 484px NEVER shrinks away from the user's cursor!
          const maxAllowed = Math.min(456, Math.max(300, (window.innerWidth || 1280) - 48));
          return Math.round(Math.max(210, Math.min(maxAllowed, textPx + 108)));
        }
      } catch (_) {}
      return Math.round(Math.max(210, Math.min(456, clean.length * 7.6 + 112)));
    }

    function updateIslandDynamicWidth(text) {
      const w = measureIslandLyricWidth(text);
      const prev = bentoState.islandWidthPx || 0;
      bentoState.islandWidthPx = w;
      if (dom['dynamic-island']) {
        dom['dynamic-island'].style.setProperty('--di-compact-w', `${w}px`);
        if (Math.abs(w - prev) >= 10) pulseInAppIslandRefraction(34);
      }
      return w;
    }


    function pushOsIslandState(force = false, overrideIsPlaying = null) {
      const api = window.electronAPI;
      if (!api || typeof api.islandUpdate !== 'function') return;
      const now = Date.now();
      if (!force && now - bentoState.lastOsIslandPushAt < 380) return;

      const audio = getAudioEl();
      const track = bentoState.activeTrack || (window.state && window.state.currentTrack) || null;
      const isPlaying = typeof overrideIsPlaying === 'boolean'
        ? overrideIsPlaying
        : Boolean(audio && !audio.paused && !audio.ended);
      const dur = (audio && Number.isFinite(audio.duration) && audio.duration > 0)
        ? audio.duration
        : (track && track.duration ? Number(track.duration) : 0);
      const curr = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;
      const progressPct = dur > 0 ? Math.max(0, Math.min(100, (curr / dur) * 100)) : 0;
      const compactLyric = (dom['di-compact-lyric'] && dom['di-compact-lyric'].textContent)
        || (track ? `${track.title || ''} · ${track.artist || ''}` : 'NESS Audio Studio');
      const lyricCurr = (dom['di-lyric-curr'] && dom['di-lyric-curr'].textContent) || compactLyric;
      const isLiked = isTrackLiked(track);
      const isPassthrough = Boolean(bentoState.islandPassthrough);
      const timeCurr = Logic.formatDuration(curr);
      const timeDur = Logic.formatDuration(dur);
      const sig = `${trackKey(track)}|${isPlaying ? 1 : 0}|${isLiked ? 1 : 0}|${isPassthrough ? 1 : 0}|${bentoState.isShuffle ? 1 : 0}|${bentoState.repeatMode}|${compactLyric}|${lyricCurr}|${timeCurr}|${progressPct.toFixed(1)}|${bentoState.islandWidthPx || 300}`;
      if (!force && sig === bentoState.lastOsPayloadSig) return;
      bentoState.lastOsIslandPushAt = now;
      bentoState.lastOsPayloadSig = sig;

      api.islandUpdate({
        art: track ? getTrackArt(track) : DEFAULT_ART,
        title: (track && track.title) || 'Siap Memutar',
        artist: (track && track.artist) || 'NESS Audio Engine',
        compactLyric,
        lyricPrev: (dom['di-lyric-prev'] && dom['di-lyric-prev'].textContent) || '',
        lyricCurr,
        lyricNext: (dom['di-lyric-next'] && dom['di-lyric-next'].textContent) || '',
        timeCurr,
        timeDur,
        progressPct,
        isPlaying,
        isSessionActive: isIslandSessionActive(),
        isLiked,
        isPassthrough,
        isShuffle: Boolean(bentoState.isShuffle),
        repeatMode: bentoState.repeatMode || 'off',
        widthPx: bentoState.islandWidthPx || 300
      });
    }


    function setIslandPassthrough(enabled, syncMain = true, announce = false) {
      const next = Boolean(enabled);
      const changed = next !== Boolean(bentoState.islandPassthrough);
      bentoState.islandPassthrough = next;
      if (dom['dynamic-island']) {
        dom['dynamic-island'].classList.toggle('is-passthrough', next);
        if (next) {
          dom['dynamic-island'].classList.remove('is-expanded');
          dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.20');
        } else {
          dom['dynamic-island'].style.setProperty('--di-prism-boost', '0.30');
        }
      }
      if (dom['di-btn-passthrough']) {
        dom['di-btn-passthrough'].classList.toggle('is-active', next);
        dom['di-btn-passthrough'].setAttribute('aria-pressed', String(next));
      }
      if (dom['ness-island-restore-chip']) {
        dom['ness-island-restore-chip'].classList.toggle('is-visible', next);
      }
      if (syncMain && window.electronAPI && typeof window.electronAPI.islandSetPassthrough === 'function') {
        window.electronAPI.islandSetPassthrough(next).catch(() => {});
      }
      pushOsIslandState(true);
      if (announce && changed) {
        showBentoToast(
          next
            ? 'Island Mode Tembus Klik aktif · Klik "Pulihkan Island" atau tekan Alt+Shift+I'
            : 'Dynamic Island kembali interaktif (hover aktif)'
        );
      }
    }


    function isIslandSessionActive() {
      const audio = getAudioEl();
      if (audio && !audio.paused && !audio.ended) return true;
      if (bentoState.isBuffering) return true;
      if (Date.now() < (bentoState.islandTransitionUntil || 0)) return true;
      if (window.state && (window.state.isLoadingTrack || Date.now() < (window.state.trackSwitchUntil || 0))) return true;
      const di = dom['dynamic-island'];
      if (bentoState.activeTrack && di && (di.classList.contains('is-expanded') || di.matches(':hover'))) return true;
      return false;
    }

    function updateDynamicIslandVisibility() {
      if (!dom['dynamic-island']) return;
      // Automatically hide in-app island whenever the OS-level Always-On-Top island is visible or user detached it,
      // while keeping it rock-steady during track transitions (Next/Prev clicks) and buffering!
      const shouldShow = !bentoState.osIslandVisible && !bentoState.islandDismissed && (bentoState.islandAlwaysVisible || isIslandSessionActive());
      dom['dynamic-island'].classList.toggle('is-hidden', !shouldShow);
    }


    async function openAlwaysOnTopIsland() {
      bentoState.islandDismissed = false;
      const api = window.electronAPI;
      if (api && typeof api.islandSetMode === 'function') {
        bentoState.islandPinnedAlways = !bentoState.islandPinnedAlways;
        await api.islandSetMode({
          enabled: true,
          pinnedAlways: bentoState.islandPinnedAlways
        });
        if (dom['di-btn-pip']) {
          dom['di-btn-pip'].classList.toggle('is-active', bentoState.islandPinnedAlways);
          dom['di-btn-pip'].title = bentoState.islandPinnedAlways
            ? 'Lepas pin pulau mengambang di atas aplikasi lain'
            : 'Pin pulau mengambang selalu di atas semua aplikasi';
        }
        updateDynamicIslandVisibility();
        pushOsIslandState(true);
        return;
      }

      if (!('documentPictureInPicture' in window)) {
        if (dom['dynamic-island']) dom['dynamic-island'].classList.toggle('is-expanded');
        return;
      }

      try {
        if (bentoState.pipWindow && !bentoState.pipWindow.closed) {
          bentoState.pipWindow.close();
          bentoState.pipWindow = null;
          return;
        }
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 420,
          height: 150
        });
        bentoState.pipWindow = pipWin;
        pipWin.document.head.innerHTML = `
          <title>NESS Dynamic Island</title>
          <style>
            body { margin: 0; background: #060609; color: #fff; font-family: -apple-system, BlinkMacSystemFont, 'Plus Jakarta Sans', sans-serif; display: flex; align-items: center; gap: 12px; padding: 14px 16px; height: 100vh; box-sizing: border-box; overflow: hidden; }
            img { width: 62px; height: 62px; border-radius: 14px; object-fit: cover; flex-shrink: 0; }
            .meta { flex: 1; min-width: 0; }
            .lyric { font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sub { font-size: 12px; color: rgba(255,255,255,0.65); margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .btns { display: flex; gap: 8px; margin-top: 10px; }
            button { border: none; background: rgba(255,255,255,0.14); color: #fff; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
            button:hover { background: rgba(255,255,255,0.24); }
          </style>
        `;
        pipWin.document.body.innerHTML = `
          <img id="pip-art" referrerpolicy="no-referrer" alt="Cover" />
          <div class="meta">
            <div class="lyric" id="pip-lyric">NESS Dynamic Island</div>
            <div class="sub" id="pip-sub">Putar musik</div>
            <div class="btns">
              <button id="pip-prev">Prev</button>
              <button id="pip-play">Play / Pause</button>
              <button id="pip-next">Next</button>
            </div>
          </div>
        `;
        pipWin.document.getElementById('pip-prev').addEventListener('click', handlePrevTrack);
        pipWin.document.getElementById('pip-play').addEventListener('click', handleTogglePlay);
        pipWin.document.getElementById('pip-next').addEventListener('click', handleNextTrack);
        pipWin.addEventListener('pagehide', () => { bentoState.pipWindow = null; });
        syncPiPContent();
      } catch (_) {
        if (dom['dynamic-island']) dom['dynamic-island'].classList.toggle('is-expanded');
      }
    }

    function syncPiPContent() {
      const pipWin = bentoState.pipWindow;
      if (!pipWin || pipWin.closed) return;
      const artEl = pipWin.document.getElementById('pip-art');
      const lyricEl = pipWin.document.getElementById('pip-lyric');
      const subEl = pipWin.document.getElementById('pip-sub');
      if (artEl && bentoState.activeTrack) artEl.src = getTrackArt(bentoState.activeTrack);
      if (lyricEl && dom['di-compact-lyric']) lyricEl.textContent = dom['di-compact-lyric'].textContent;
      if (subEl && bentoState.activeTrack) {
        subEl.textContent = `${bentoState.activeTrack.title || ''} · ${bentoState.activeTrack.artist || ''}`;
      }
    }


    function setPrismAngle(deg) {
      _diPrismAngle = deg;
    }

    return {
      setPrismAngle,
      pulseInAppIslandRefraction,
      measureIslandLyricWidth,
      updateIslandDynamicWidth,
      pushOsIslandState,
      setIslandPassthrough,
      isIslandSessionActive,
      updateDynamicIslandVisibility,
      openAlwaysOnTopIsland,
      syncPiPContent
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createNessIslandBridge };
  }
  if (root) {
    root.createNessIslandBridge = createNessIslandBridge;
  }
})(typeof window !== 'undefined' ? window : globalThis);
