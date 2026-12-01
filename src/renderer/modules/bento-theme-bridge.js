'use strict';

/**
 * NESS Theme & Background Live Bridge (Modular extraction from bento-app.js)
 * Connects EVERY control in Settings -> Tema & Warna & Banner Profil directly to
 * the live WebGL liquid shader (#ness-liquid), #cover-bg, #custom-bg, and Bento CSS tokens.
 */
(function initNessThemeBridge() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const OVERRIDE_KEY = 'ness_theme_color_source_v1'; // 'preset' | 'accent'
  const LIQUID_OPACITY_KEY = 'ness_liquid_opacity_v1';

  function hexToRgb(hex) {
    const clean = String(hex || '#6D28D9').replace('#', '').trim();
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const num = parseInt(full, 16);
    if (!Number.isFinite(num)) return { r: 109, g: 40, b: 217 };
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
  }

  function hslToHex(h, s, l) {
    const hh = ((h % 360) + 360) % 360;
    const ss = Math.max(0, Math.min(100, s)) / 100;
    const ll = Math.max(0, Math.min(100, l)) / 100;
    const a = ss * Math.min(ll, 1 - ll);
    const f = (n) => {
      const k = (n + hh / 30) % 12;
      return ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    };
    return '#' + [f(0), f(8), f(4)].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
  }

  function buildHarmonicPaletteFromAccent(hexColor, paletteStyle = 'classic', intensityPct = 85) {
    const rgb = hexToRgb(hexColor);
    const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    const h = hsl.h;
    const style = String(paletteStyle || 'classic').toLowerCase();
    const isMono = Number(intensityPct) < 8 || style === 'neutral';

    if (isMono) {
      return {
        c1: '#B8B8C4',
        c2: '#3B3B45',
        c3: '#18181E',
        c4: '#050507',
        g1: '#E5E7EB',
        g2: '#9CA3AF',
        g3: '#D1D5DB',
        g4: '#FFFFFF',
        sculptural: true
      };
    }

    const spreadMap = {
      classic: [0, 28, 56, 86],
      'tonal-spot': [0, 14, 34, 62],
      expressive: [0, 52, 112, 165],
      vibrant: [0, 38, 76, 118]
    };
    const shifts = spreadMap[style] || spreadMap.classic;
    const satBoost = style === 'vibrant' ? 1.18 : (style === 'expressive' ? 1.12 : 1.0);
    const baseSat = Math.max(46, Math.min(96, Math.round((hsl.s || 70) * satBoost)));

    const c1 = hslToHex(h + shifts[0], Math.min(96, baseSat), 48);
    const c2 = hslToHex(h + shifts[1], Math.min(98, Math.round(baseSat * 1.05)), 56);
    const c3 = hslToHex(h + shifts[2], Math.min(96, baseSat), 58);
    const c4 = hslToHex(h + shifts[3], Math.min(94, Math.round(baseSat * 0.94)), 54);

    const g1 = hslToHex(h + shifts[0], Math.min(98, baseSat), 76);
    const g2 = hslToHex(h + shifts[1], Math.min(98, baseSat), 70);
    const g3 = hslToHex(h + shifts[2], Math.min(98, baseSat), 68);
    const g4 = hslToHex(h + shifts[3], Math.min(98, baseSat), 72);

    return { c1, c2, c3, c4, g1, g2, g3, g4, sculptural: false };
  }

  function applyPaletteTokensAndWebGL(palette) {
    if (!palette || !palette.c1) return;
    const targets = [document.documentElement.style, document.body.style];
    targets.forEach((st) => {
      st.setProperty('--c1', palette.c1);
      st.setProperty('--c2', palette.c2);
      st.setProperty('--c3', palette.c3);
      st.setProperty('--c4', palette.c4);
      st.setProperty('--g1', palette.g1 || palette.c1);
      st.setProperty('--g2', palette.g2 || palette.c2);
      st.setProperty('--g3', palette.g3 || palette.c3);
      st.setProperty('--g4', palette.g4 || palette.c4);
    });
    if (window.NessLiquid && typeof window.NessLiquid.setPalette === 'function') {
      window.NessLiquid.setPalette(palette.c1, palette.c2, palette.c3, palette.c4, {
        sculptural: Boolean(palette.sculptural)
      });
    }
  }

  function syncBackgroundLayerVisibility() {
    const hasCustomBg = Boolean(localStorage.getItem('riff_bg_url'));
    const hasCoverBg = localStorage.getItem('riff_adv_cover_bg') === 'true';
    const savedLiqOp = localStorage.getItem(LIQUID_OPACITY_KEY);
    const liqOpPct = savedLiqOp !== null && Number.isFinite(parseFloat(savedLiqOp))
      ? Math.max(0, Math.min(100, parseFloat(savedLiqOp)))
      : 100;

    const customBgEl = document.getElementById('custom-bg');
    const coverBgEl = document.getElementById('cover-bg');
    const coverHasActiveLayer = Boolean(
      coverBgEl &&
      coverBgEl.querySelector('.cover-bg-layer.on') &&
      coverBgEl.querySelector('.cover-bg-layer.on').style.backgroundImage &&
      coverBgEl.querySelector('.cover-bg-layer.on').style.backgroundImage !== 'none'
    );
    const showCoverNow = hasCoverBg && !hasCustomBg && coverHasActiveLayer;

    document.body.classList.toggle('has-custom-bg', hasCustomBg);
    document.body.classList.toggle('cover-bg-on', showCoverNow);

    if (customBgEl) {
      customBgEl.style.display = hasCustomBg ? 'block' : 'none';
    }
    if (coverBgEl) {
      coverBgEl.style.display = showCoverNow ? 'block' : 'none';
    }

    const savedCovBright = parseFloat(localStorage.getItem('riff_cover_bg_brightness') || '65');
    const normBright = Number.isFinite(savedCovBright) ? Math.max(0.58, Math.min(1.18, 0.52 + (savedCovBright / 100) * 0.66)) : 0.85;
    document.documentElement.style.setProperty('--cover-bg-brightness', normBright.toFixed(2));
    const savedBgBlur = parseFloat(localStorage.getItem('riff_bg_blur') || '0');
    const coverBlurPx = (Number.isFinite(savedBgBlur) && savedBgBlur > 0) ? Math.max(10, Math.min(54, Math.round(savedBgBlur * 1.4))) : 34;
    document.documentElement.style.setProperty('--ness-cover-blur', `${coverBlurPx}px`);

    if (window.NessLiquid && typeof window.NessLiquid.setOpacity === 'function') {
      if (hasCustomBg) {
        window.NessLiquid.setOpacity(0.18);
      } else if (showCoverNow) {
        window.NessLiquid.setOpacity(0.24);
      } else {
        window.NessLiquid.setOpacity(liqOpPct <= 0 ? 0.0 : Math.max(0.22, liqOpPct / 100));
      }
    }
  }

  function syncThemeUniforms(detail = null) {
    const mode = (detail && detail.mode)
      || document.body.getAttribute('data-theme')
      || (document.body.classList.contains('theme-light') ? 'light' : 'dark');
    const isLight = mode === 'light';

    document.body.classList.toggle('theme-light', isLight);
    document.body.classList.toggle('bento-light-mode', isLight);
    document.body.classList.toggle('theme-dark', !isLight);

    const rawInt = detail && Number.isFinite(Number(detail.intensity))
      ? Number(detail.intensity)
      : parseFloat(localStorage.getItem('riff_theme_intensity') || '');
    const hasExplicitInt = Number.isFinite(rawInt);
    const intPct = hasExplicitInt ? Math.max(0, Math.min(100, rawInt)) : 95;

    const rawBright = detail && Number.isFinite(Number(detail.brightness))
      ? Number(detail.brightness)
      : parseFloat(localStorage.getItem('riff_theme_brightness') || '');
    const hasExplicitBright = Number.isFinite(rawBright);
    const brightPct = hasExplicitBright ? Math.max(0, Math.min(100, rawBright)) : 50;

    // Map intensity (0..100) -> shader glow & saturation
    const mappedGlow = hasExplicitInt ? (0.48 + (intPct / 100) * 0.83) : 1.31;
    const mappedSat = hasExplicitInt ? (intPct / 100) * 1.12 : 1.05;
    // Map brightness (0..100, legacy Riff default 0 = deep dark, 50 = balanced, 100 = bright) -> 0.78..1.34
    const mappedBright = hasExplicitBright ? (0.78 + (brightPct / 100) * 0.56) : 1.0;

    document.documentElement.style.setProperty('--ness-neon-intensity', mappedGlow.toFixed(2));
    document.documentElement.style.setProperty('--ness-vignette-opacity', isLight ? '0.02' : (0.28 - (intPct / 100) * 0.18).toFixed(2));

    if (window.NessLiquid) {
      if (typeof window.NessLiquid.setLightMode === 'function') window.NessLiquid.setLightMode(isLight);
      if (typeof window.NessLiquid.setIntensity === 'function') window.NessLiquid.setIntensity(mappedGlow);
      if (typeof window.NessLiquid.setSaturation === 'function') window.NessLiquid.setSaturation(mappedSat);
      if (typeof window.NessLiquid.setBrightness === 'function') window.NessLiquid.setBrightness(mappedBright);
    }

    syncBackgroundLayerVisibility();
    return { isLight, intPct, brightPct, mappedGlow, mappedSat, mappedBright };
  }

  function applyCustomAccentFromTheme(detail) {
    if (!detail || !detail.hexColor) return;
    const effInt = Number.isFinite(Number(detail.intensity)) ? Number(detail.intensity) : 90;
    const palette = buildHarmonicPaletteFromAccent(detail.hexColor, detail.paletteStyle, effInt);
    applyPaletteTokensAndWebGL(palette);
  }

  function reapplySavedAccent() {
    const hex = (window.state && window.state.themeAccent) || localStorage.getItem('riff_theme_accent');
    if (!hex) return false;
    const style = (window.state && window.state.paletteStyle) || localStorage.getItem('riff_palette_style') || 'classic';
    const intVal = parseFloat((window.state && window.state.themeIntensity) ?? localStorage.getItem('riff_theme_intensity') ?? '95');
    applyCustomAccentFromTheme({ hexColor: hex, paletteStyle: style, intensity: Number.isFinite(intVal) ? intVal : 95 });
    return true;
  }

  function leaveAutoModeIfActive() {
    try { localStorage.setItem('ness_bento_adaptive_bg', 'false'); } catch (_) {}
    const toggle = document.getElementById('pref-adaptive-bg-toggle');
    if (toggle) toggle.checked = false;
    if (window.state && window.state.themeMode === 'auto') {
      const targetMode = document.body.classList.contains('theme-light') ? 'light' : 'dark';
      window.state.themeMode = targetMode;
      try { localStorage.setItem('riff_theme_mode', targetMode); } catch (_) {}
      document.querySelectorAll('.theme-mode-btn[data-theme-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.themeMode === targetMode);
      });
    }
    if (window.NessBento && typeof window.NessBento.setAdaptiveCoverBg === 'function') {
      window.NessBento.setAdaptiveCoverBg(false, { skipReapply: true });
    }
  }

  function bindSettingsThemeBridge() {
    // Only mark color source as 'accent' on EXPLICIT user interaction with accent swatches, color picker, hue slider, or palette style!
    const markAccentOverride = (ensureColorful = false) => {
      try {
        localStorage.setItem(OVERRIDE_KEY, 'accent');
        localStorage.setItem('ness_last_locked_color_source_v1', 'accent');
      } catch (_) {}
      leaveAutoModeIfActive();
      if (ensureColorful) {
        const curInt = (window.state && Number.isFinite(Number(window.state.themeIntensity)))
          ? Number(window.state.themeIntensity)
          : parseFloat(localStorage.getItem('riff_theme_intensity') || '95');
        if (!Number.isFinite(curInt) || curInt < 15) {
          if (window.state) window.state.themeIntensity = 90;
          try { localStorage.setItem('riff_theme_intensity', '90'); } catch (_) {}
          const sl = document.getElementById('slider-theme-intensity');
          if (sl) sl.value = '90';
          const vl = document.getElementById('val-theme-intensity');
          if (vl) vl.textContent = '90%';
        }
      }
    };
    const markPresetOverride = () => {
      try {
        localStorage.setItem(OVERRIDE_KEY, 'preset');
        localStorage.setItem('ness_last_locked_color_source_v1', 'preset');
      } catch (_) {}
      leaveAutoModeIfActive();
    };

    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('.bento-mood-btn')) {
        markPresetOverride();
        return;
      }
      if (t.closest('.theme-swatch') || t.closest('#palette-style-menu .m3-dropdown-option')) {
        markAccentOverride(true);
      }
      if (t.closest('[data-adv="cover_bg"]')) {
        setTimeout(() => {
          if (typeof window.updateActiveCoverBg === 'function') window.updateActiveCoverBg();
          syncBackgroundLayerVisibility();
        }, 30);
      }
      if (t.closest('.theme-mode-btn[data-theme-mode]')) {
        setTimeout(() => syncThemeUniforms(), 30);
      }
    }, true);

    const bindInputSync = (id, isAccentControl) => {
      const el = document.getElementById(id);
      if (!el) return;
      const handler = () => {
        if (isAccentControl) markAccentOverride(true);
        const hex = (window.state && window.state.themeAccent) || localStorage.getItem('riff_theme_accent') || '#6D28D9';
        const style = (window.state && window.state.paletteStyle) || localStorage.getItem('riff_palette_style') || 'classic';
        const intVal = parseFloat(document.getElementById('slider-theme-intensity')?.value ?? localStorage.getItem('riff_theme_intensity') ?? '95');
        const brVal = parseFloat(document.getElementById('slider-theme-brightness')?.value ?? localStorage.getItem('riff_theme_brightness') ?? '50');
        const meshVal = parseFloat(document.getElementById('slider-mesh-brightness')?.value ?? '100');
        if (id === 'slider-mesh-brightness') {
          try {
            localStorage.setItem('riff_mesh_brightness', String(meshVal));
            localStorage.setItem(LIQUID_OPACITY_KEY, String(meshVal));
          } catch (_) {}
        }
        if (id === 'slider-theme-brightness') {
          try { localStorage.setItem('riff_theme_brightness', String(brVal)); } catch (_) {}
        }
        if (id === 'slider-theme-intensity') {
          try { localStorage.setItem('riff_theme_intensity', String(intVal)); } catch (_) {}
        }
        if (isAccentControl || localStorage.getItem(OVERRIDE_KEY) === 'accent') {
          applyCustomAccentFromTheme({ hexColor: hex, paletteStyle: style, intensity: intVal });
        }
        syncThemeUniforms({ intensity: intVal, brightness: brVal });
      };
      el.addEventListener('input', handler);
      el.addEventListener('change', handler);
    };

    bindInputSync('settings-custom-color-input', true);
    bindInputSync('slider-theme-hue', true);
    bindInputSync('slider-theme-intensity', false);
    bindInputSync('slider-theme-brightness', false);
    bindInputSync('slider-mesh-brightness', false);

    ['slider-cover-bg-brightness', 'slider-bg-blur'].forEach((sid) => {
      const sl = document.getElementById(sid);
      if (!sl) return;
      const onSl = () => {
        if (sid === 'slider-cover-bg-brightness') {
          try { localStorage.setItem('riff_cover_bg_brightness', String(sl.value)); } catch (_) {}
        } else if (sid === 'slider-bg-blur') {
          try { localStorage.setItem('riff_bg_blur', String(sl.value)); } catch (_) {}
        }
        syncBackgroundLayerVisibility();
      };
      sl.addEventListener('input', onSl);
      sl.addEventListener('change', onSl);
    });

    window.addEventListener('ness-theme-updated', (ev) => {
      const detail = ev && ev.detail ? ev.detail : null;
      if (!detail) return;
      const src = localStorage.getItem(OVERRIDE_KEY);
      if (src === 'accent') {
        applyCustomAccentFromTheme(detail);
      }
      syncThemeUniforms(detail);
    });

    window.addEventListener('ness-bg-layer-updated', () => {
      syncBackgroundLayerVisibility();
    });

    // Apply saved state cleanly on boot
    setTimeout(() => {
      const savedMode = (window.state && window.state.themeMode) || localStorage.getItem('riff_theme_mode') || 'dark';
      const src = localStorage.getItem(OVERRIDE_KEY) || 'preset';
      if (savedMode !== 'auto' && src === 'accent') {
        reapplySavedAccent();
      } else if (window.NessBento && typeof window.NessBento.reapplyTheme === 'function') {
        window.NessBento.reapplyTheme();
      }
      syncThemeUniforms();
    }, 120);
  }

  window.NessThemeBridge = {
    buildHarmonicPaletteFromAccent,
    reapplyAccent: reapplySavedAccent,
    syncThemeUniforms,
    syncBackgroundLayerVisibility,
    resetToPresetMode() {
      try {
        localStorage.setItem(OVERRIDE_KEY, 'preset');
        localStorage.setItem(LIQUID_OPACITY_KEY, '100');
        localStorage.removeItem('riff_bg_url');
        localStorage.setItem('riff_adv_cover_bg', 'false');
        localStorage.setItem('riff_theme_mode', 'dark');
        localStorage.setItem('riff_mesh_brightness', '100');
        localStorage.setItem('riff_theme_brightness', '50');
        localStorage.setItem('riff_theme_intensity', '95');
      } catch (_) {}
      document.body.classList.remove('theme-light', 'bento-light-mode', 'has-custom-bg', 'cover-bg-on');
      document.body.setAttribute('data-theme', 'dark');
      syncThemeUniforms({ mode: 'dark', intensity: 95, brightness: 50 });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindSettingsThemeBridge);
  } else {
    bindSettingsThemeBridge();
  }
})();
