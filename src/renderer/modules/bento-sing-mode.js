/**
 * Fullscreen Now Playing & Apple Music Sing Mode Overlay
 * Renders a blurred cover backdrop, large album artwork + transport controls + Sing Vocal slider on the left,
 * and large interactive synced lyrics on the right where clicking any line seeks to that timestamp.
 */
(function initNessSingMode() {
  'use strict';

  const singState = {
    isOpen: false,
    built: false,
    track: null,
    lines: [],
    hasSync: false,
    activeIdx: -1,
    vocalMixPct: 100,
    userScrollUntil: 0,
    controller: null,
    rafId: 0
  };

  let overlayEl = null;

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildOverlay() {
    if (singState.built && overlayEl) return overlayEl;
    overlayEl = document.getElementById('ness-sing-overlay');
    if (!overlayEl) {
      overlayEl = document.createElement('div');
      overlayEl.id = 'ness-sing-overlay';
      overlayEl.className = 'ness-sing-overlay';
      overlayEl.setAttribute('role', 'dialog');
      overlayEl.setAttribute('aria-modal', 'true');
      overlayEl.setAttribute('aria-hidden', 'true');
      overlayEl.setAttribute('aria-label', 'Layar Penuh & Mode Sing');
      overlayEl.innerHTML = `
        <div class="ness-sing-backdrop">
          <div class="ness-sing-bg-img" id="sing-bg-img"></div>
          <div class="ness-sing-bg-scrim"></div>
        </div>
        <header class="ness-sing-topbar">
          <div class="ness-sing-pill-label">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>
            <span>Mode Lirik Layar Penuh</span>
          </div>
          <button type="button" class="ness-sing-close-btn" id="sing-btn-close" aria-label="Tutup mode layar penuh" title="Tutup (Esc)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>
          </button>
        </header>
        <div class="ness-sing-grid">
          <section class="ness-sing-left" aria-label="Info Lagu & Pemutar">
            <div class="ness-sing-art-frame">
              <img id="sing-cover-img" class="ness-sing-cover-img" src="" alt="Album Cover" referrerpolicy="no-referrer" />
            </div>
            <div class="ness-sing-meta">
              <div class="ness-sing-title-row">
                <h2 id="sing-track-title" class="ness-sing-title">Belum Ada Lagu</h2>
                <span id="sing-quality-badge" class="ness-sing-quality-badge" style="display:none;">HQ</span>
              </div>
              <p id="sing-track-artist" class="ness-sing-artist">Putar lagu untuk memulai Sing Mode</p>
            </div>
            <div class="ness-sing-progress-wrap">
              <div class="ness-sing-progress-bar" id="sing-progress-track" role="slider" aria-label="Progres lagu" tabindex="0">
                <div class="ness-sing-progress-rail">
                  <div class="ness-sing-progress-fill" id="sing-progress-fill"></div>
                </div>
              </div>
              <div class="ness-sing-time-row">
                <span id="sing-time-curr">0:00</span>
                <span id="sing-time-dur">0:00</span>
              </div>
            </div>
            <div class="ness-sing-controls">
              <button type="button" class="ness-sing-ctrl-btn" id="sing-btn-shuffle" aria-label="Acak" title="Acak">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>
              </button>
              <button type="button" class="ness-sing-ctrl-btn" id="sing-btn-prev" aria-label="Sebelumnya" title="Sebelumnya">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"></path></svg>
              </button>
              <button type="button" class="ness-sing-play-btn" id="sing-btn-play" aria-label="Putar / Jeda" title="Putar / Jeda">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" id="sing-play-icon"><path d="M8 5v14l11-7z"></path></svg>
              </button>
              <button type="button" class="ness-sing-ctrl-btn" id="sing-btn-next" aria-label="Berikutnya" title="Berikutnya">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zm-10 12l8.5-6L6 6z"></path></svg>
              </button>
              <button type="button" class="ness-sing-ctrl-btn" id="sing-btn-repeat" aria-label="Ulangi" title="Ulangi">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>
              </button>
            </div>
            <div class="ness-sing-vocal-card" title="Turunkan volume vokal untuk berkaraoke">
              <div class="ness-sing-vocal-head">
                <span>Vokal Sing</span>
                <div class="ness-sing-vocal-right">
                  <span id="sing-vocal-val">100%</span>
                  <button type="button" class="ness-sing-vocal-reset" id="sing-vocal-reset">Reset</button>
                </div>
              </div>
              <input type="range" id="sing-vocal-slider" class="ness-sing-vocal-slider" min="0" max="100" value="100" aria-label="Level vokal karaoke" />
            </div>
          </section>
          <section class="ness-sing-right" aria-label="Lirik Sinkron">
            <div class="ness-sing-lyrics-scroll" id="sing-lyrics-scroll">
              <div class="ness-sing-lyrics-empty">Pilih lagu untuk melihat lirik layar penuh...</div>
            </div>
          </section>
        </div>
      `;
      document.body.appendChild(overlayEl);
      bindEvents();
    }
    singState.built = true;
    return overlayEl;
  }

  function applyVocalSlider(pct, isReset = false) {
    const val = Math.max(0, Math.min(100, Number(pct)));
    singState.vocalMixPct = val;
    const slider = document.getElementById('sing-vocal-slider');
    const label = document.getElementById('sing-vocal-val');
    if (slider) slider.value = String(val);
    if (label) label.textContent = val <= 20 ? `${val}% (Karaoke)` : `${val}%`;
    if (window.audioEngine && typeof window.audioEngine.setSingVocalMix === 'function') {
      window.audioEngine.setSingVocalMix(isReset ? null : val);
    }
  }

  function bindEvents() {
    if (!overlayEl) return;
    const btnClose = overlayEl.querySelector('#sing-btn-close');
    if (btnClose) btnClose.addEventListener('click', () => close());

    const clickMirror = (singId, nativeId) => {
      const btn = overlayEl.querySelector(`#${singId}`);
      if (!btn) return;
      btn.addEventListener('click', () => {
        const target = document.getElementById(nativeId);
        if (target) target.click();
      });
    };
    clickMirror('sing-btn-prev', 'bottom-btn-prev');
    clickMirror('sing-btn-play', 'bottom-btn-play');
    clickMirror('sing-btn-next', 'bottom-btn-next');
    clickMirror('sing-btn-shuffle', 'bottom-btn-shuffle');
    clickMirror('sing-btn-repeat', 'bottom-btn-repeat');

    const progressTrack = overlayEl.querySelector('#sing-progress-track');
    if (progressTrack) {
      const seekAtClientX = (clientX) => {
        const rect = progressTrack.getBoundingClientRect();
        const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
        const audio = document.getElementById('native-audio');
        if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
          const t = ratio * audio.duration;
          audio.currentTime = t;
          if (singState.controller && typeof singState.controller.onSeek === 'function') {
            singState.controller.onSeek(t);
          }
          syncProgress();
        }
      };
      let dragging = false;
      progressTrack.addEventListener('pointerdown', (e) => {
        dragging = true;
        seekAtClientX(e.clientX);
      });
      window.addEventListener('pointermove', (e) => { if (dragging) seekAtClientX(e.clientX); });
      window.addEventListener('pointerup', () => { dragging = false; });
    }

    const vocalSlider = overlayEl.querySelector('#sing-vocal-slider');
    if (vocalSlider) {
      vocalSlider.addEventListener('input', (e) => applyVocalSlider(e.target.value, false));
    }
    const vocalReset = overlayEl.querySelector('#sing-vocal-reset');
    if (vocalReset) {
      vocalReset.addEventListener('click', () => applyVocalSlider(100, true));
    }

    const scrollBox = overlayEl.querySelector('#sing-lyrics-scroll');
    if (scrollBox) {
      const pauseAuto = () => { singState.userScrollUntil = performance.now() + 2600; };
      scrollBox.addEventListener('wheel', pauseAuto, { passive: true });
      scrollBox.addEventListener('touchstart', pauseAuto, { passive: true });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && singState.isOpen) {
        e.preventDefault();
        close();
      }
    });
  }

  function renderLines() {
    if (!singState.built) return;
    const scrollEl = overlayEl && overlayEl.querySelector('#sing-lyrics-scroll');
    if (!scrollEl) return;

    const lines = singState.lines;
    if (!Array.isArray(lines) || lines.length === 0) {
      scrollEl.innerHTML = '<div class="ness-sing-lyrics-empty">Belum ada lirik tersedia untuk lagu ini.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    lines.forEach((line, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (line.isInstrumental) {
        btn.className = 'ness-sing-line ness-sing-interlude';
        btn.innerHTML = `<span class="ness-sing-dots"><i></i><i></i><i></i></span><span>${escHtml(line.kind === 'intro' ? 'Intro' : (line.kind === 'outro' ? 'Outro' : 'Instrumental'))}</span>`;
      } else {
        btn.className = 'ness-sing-line';
        btn.textContent = line.text || '';
      }
      if (singState.hasSync && Number.isFinite(Number(line.time))) {
        btn.title = `Loncat ke ${formatSec(line.time)}`;
        btn.addEventListener('click', () => {
          singState.userScrollUntil = 0;
          let seekTarget = Math.max(0, Number(line.time) || 0);
          if (line.isInstrumental) {
            for (let j = idx + 1; j < lines.length; j++) {
              if (lines[j] && !lines[j].isInstrumental && Number.isFinite(Number(lines[j].time))) {
                seekTarget = Math.max(0, Number(lines[j].time) || 0);
                break;
              }
            }
          }
          if (singState.controller && typeof singState.controller.seekToLyricTime === 'function') {
            singState.controller.seekToLyricTime(seekTarget);
          } else {
            const audio = document.getElementById('native-audio');
            if (audio) {
              audio.currentTime = seekTarget;
              if (audio.paused) audio.play().catch(() => {});
            }
          }
          syncProgress();
        });
      } else {
        btn.disabled = true;
        btn.classList.add('is-plain');
      }
      frag.appendChild(btn);
    });
    scrollEl.innerHTML = '';
    scrollEl.appendChild(frag);
    scrollActiveVisual(true);
  }

  function scrollActiveVisual(instant = false) {
    if (!singState.built || !singState.isOpen || !overlayEl) return;
    const scrollEl = overlayEl.querySelector('#sing-lyrics-scroll');
    if (!scrollEl) return;
    const nodes = scrollEl.children;
    const activeIdx = singState.activeIdx;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || !node.classList || !node.classList.contains('ness-sing-line')) continue;
      if (!singState.hasSync) {
        node.classList.remove('is-active', 'is-past', 'is-near', 'is-mid', 'is-far');
        continue;
      }
      if (activeIdx < 0) {
        node.classList.remove('is-active', 'is-past');
        node.classList.toggle('is-near', i === 0);
        node.classList.toggle('is-mid', i === 1);
        node.classList.toggle('is-far', i >= 2);
      } else {
        const dist = i - activeIdx;
        const absDist = Math.abs(dist);
        node.classList.toggle('is-active', dist === 0);
        node.classList.toggle('is-past', dist < 0);
        node.classList.toggle('is-near', absDist === 1);
        node.classList.toggle('is-mid', absDist === 2);
        node.classList.toggle('is-far', absDist >= 3);
      }
    }

    if (singState.hasSync && activeIdx >= 0 && performance.now() >= singState.userScrollUntil && scrollEl.clientHeight > 0) {
      const activeNode = nodes[activeIdx];
      if (activeNode) {
        const targetTop = Math.max(0, activeNode.offsetTop - scrollEl.clientHeight * 0.36);
        scrollEl.scrollTo({ top: targetTop, behavior: instant ? 'auto' : 'smooth' });
      }
    }
  }

  function syncProgress() {
    if (!singState.isOpen || !overlayEl) return;
    const audio = document.getElementById('native-audio');
    const cur = audio ? (Number(audio.currentTime) || 0) : 0;
    const dur = audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : (Number(singState.track?.duration) || 0);
    const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;

    const fill = overlayEl.querySelector('#sing-progress-fill');
    const curEl = overlayEl.querySelector('#sing-time-curr');
    const durEl = overlayEl.querySelector('#sing-time-dur');
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    if (curEl) curEl.textContent = formatSec(cur);
    if (durEl) durEl.textContent = dur > 0 ? formatSec(dur) : '0:00';

    const playing = Boolean(audio && !audio.paused);
    overlayEl.classList.toggle('is-playing', playing);
    const playIcon = overlayEl.querySelector('#sing-play-icon');
    if (playIcon) {
      playIcon.innerHTML = playing
        ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"></path>'
        : '<path d="M8 5v14l11-7z"></path>';
    }

    const mirrorActive = (singId, nativeId) => {
      const sb = overlayEl.querySelector(`#${singId}`);
      const nb = document.getElementById(nativeId);
      if (sb && nb) sb.classList.toggle('active', nb.classList.contains('active'));
    };
    mirrorActive('sing-btn-shuffle', 'bottom-btn-shuffle');
    mirrorActive('sing-btn-repeat', 'bottom-btn-repeat');
  }

  function startProgressTick() {
    if (singState.rafId) cancelAnimationFrame(singState.rafId);
    const tick = () => {
      if (!singState.isOpen) { singState.rafId = 0; return; }
      syncProgress();
      singState.rafId = requestAnimationFrame(tick);
    };
    singState.rafId = requestAnimationFrame(tick);
  }

  function applyTrackToOverlay() {
    if (!singState.built || !overlayEl) return;
    const t = singState.track || {};
    const art = t.art || t.thumbnail || t.cover || '../../assets/icon-512x512.png';
    const bgEl = overlayEl.querySelector('#sing-bg-img');
    const covEl = overlayEl.querySelector('#sing-cover-img');
    const titleEl = overlayEl.querySelector('#sing-track-title');
    const artistEl = overlayEl.querySelector('#sing-track-artist');
    const qualEl = overlayEl.querySelector('#sing-quality-badge');

    if (bgEl) bgEl.style.backgroundImage = `url("${art.replace(/"/g, '%22')}")`;
    if (covEl && covEl.src !== art) covEl.src = art;
    if (titleEl) titleEl.textContent = t.title || 'Belum Ada Lagu';
    if (artistEl) artistEl.textContent = t.artist || 'Putar lagu untuk memulai Sing Mode';
    if (qualEl) {
      const qLabel = t.qualityLabel || '';
      qualEl.textContent = qLabel;
      qualEl.style.display = qLabel ? 'inline-flex' : 'none';
    }
    syncProgress();
  }

  function open(opts = {}) {
    buildOverlay();
    if (opts && opts.controller) singState.controller = opts.controller;
    singState.isOpen = true;
    overlayEl.classList.add('is-open');
    overlayEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ness-sing-open');
    applyTrackToOverlay();
    renderLines();
    scrollActiveVisual(true);
    startProgressTick();
  }

  function close() {
    singState.isOpen = false;
    if (singState.rafId) {
      cancelAnimationFrame(singState.rafId);
      singState.rafId = 0;
    }
    if (overlayEl) {
      overlayEl.classList.remove('is-open');
      overlayEl.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('ness-sing-open');
    if (singState.vocalMixPct !== 100 && window.audioEngine && typeof window.audioEngine.setSingVocalMix === 'function') {
      applyVocalSlider(100, true);
    }
  }

  function toggle(opts = {}) {
    if (singState.isOpen) close();
    else open(opts);
  }

  window.NessSingMode = {
    open,
    close,
    toggle,
    isOpen: () => singState.isOpen,
    setController(ctrl) { singState.controller = ctrl; },
    syncTrack(track) {
      singState.track = track || null;
      if (singState.isOpen) applyTrackToOverlay();
    },
    syncLyrics(lines, hasSync, message = '') {
      singState.lines = Array.isArray(lines) ? lines : [];
      singState.hasSync = Boolean(hasSync);
      if (singState.isOpen) {
        if (!singState.lines.length && message && overlayEl) {
          const scrollEl = overlayEl.querySelector('#sing-lyrics-scroll');
          if (scrollEl) scrollEl.innerHTML = `<div class="ness-sing-lyrics-empty">${escHtml(message)}</div>`;
        } else {
          renderLines();
        }
      }
    },
    syncActiveIndex(idx) {
      singState.activeIdx = Number.isInteger(idx) ? idx : -1;
      if (singState.isOpen) scrollActiveVisual(false);
    },
    syncPlayback() {
      if (singState.isOpen) syncProgress();
    }
  };
})();
