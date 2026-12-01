'use strict';

/**
 * NESS T3 — WebGL Domain-Warping fBm Liquid Background + 4% Film Grain.
 * - Renders a half-resolution 4-octave domain-warping fBm shader onto <canvas id="ness-liquid">.
 * - Capped at 30fps, pauses automatically when document.hidden or mesh motion is disabled.
 * - Renders a single static frame when prefers-reduced-motion is active.
 * - Smoothly interpolates palette transitions over 1200ms via window.NessLiquid.setPalette(c1, c2, c3, c4).
 * - Falls back seamlessly to CSS .bento-mesh-blobs if WebGL is unavailable.
 */
(function initNessLiquidBackground() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const VERT_SRC = `
    attribute vec2 aPos;
    void main() {
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `
    precision mediump float;
    uniform vec2 uRes;
    uniform float uTime;
    uniform vec3 uC1;
    uniform vec3 uC2;
    uniform vec3 uC3;
    uniform vec3 uC4;
    uniform float uSculptural;
    uniform float uIntensity;
    uniform float uLightMode;
    uniform float uBrightness;
    uniform float uSaturation;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash(i);
      float b = hash(i + vec2(1.0, 0.0));
      float c = hash(i + vec2(0.0, 1.0));
      float d = hash(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    // 4-octave fractional Brownian motion
    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += amp * noise(p);
        p = rot * p * 2.02 + vec2(1.7, 9.2);
        amp *= 0.5;
      }
      return v;
    }

    // Sculptural 3D folded obsidian & silver silk heightfield
    float silkHeight(vec2 p, float t) {
      vec2 w1 = vec2(
        fbm(p * 0.72 + vec2(t * 0.22, -t * 0.16)),
        fbm(p * 0.72 + vec2(4.1, 2.3) - vec2(t * 0.18, t * 0.14))
      );
      vec2 wp = p + (w1 - 0.5) * 1.45;
      float sweep1 = sin(wp.x * 1.95 - wp.y * 2.65 + t * 0.45);
      float sweep2 = sin(wp.x * 3.40 + wp.y * 1.75 - t * 0.34) * 0.52;
      float ridge = abs(sin(wp.x * 1.55 - wp.y * 2.10 + w1.x * 2.6 - t * 0.25));
      return sweep1 * 0.52 + sweep2 * 0.28 + pow(1.0 - ridge, 2.1) * 0.65;
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / max(uRes, vec2(1.0));
      float aspect = uRes.x / max(uRes.y, 1.0);
      vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5) * 1.85;
      float t = uTime * 0.14;
      float glowBoost = clamp(uIntensity, 0.25, 1.38);
      float brightScale = clamp(uBrightness, 0.35, 1.45);
      float satScale = clamp(uSaturation, 0.0, 1.25);

      if (uSculptural > 0.5) {
        vec2 sp = p * 1.05;
        float eps = 0.028;
        float h = silkHeight(sp, t);
        float hx = silkHeight(sp + vec2(eps, 0.0), t);
        float hy = silkHeight(sp + vec2(0.0, eps), t);
        vec3 n = normalize(vec3((h - hx) * 4.4, (h - hy) * 4.4, 1.0));

        vec3 keyLight = normalize(vec3(-0.55, 0.72, 0.42));
        vec3 rimLight = normalize(vec3(0.68, -0.42, 0.58));
        vec3 viewDir = vec3(0.0, 0.0, 1.0);

        float diffKey = max(dot(n, keyLight), 0.0);
        float diffRim = max(dot(n, rimLight), 0.0);
        vec3 halfKey = normalize(keyLight + viewDir);
        vec3 halfRim = normalize(rimLight + viewDir);
        float specKey = pow(max(dot(n, halfKey), 0.0), 14.0);
        float specRim = pow(max(dot(n, halfRim), 0.0), 22.0);

        vec3 deepObsidian = mix(vec3(0.022, 0.022, 0.030), vec3(0.86, 0.88, 0.92), uLightMode);
        vec3 midGraphite  = mix(vec3(0.14, 0.14, 0.165), vec3(0.94, 0.95, 0.98), uLightMode);
        vec3 liquidSilver = vec3(0.90, 0.91, 0.96);

        float foldTone = smoothstep(-0.35, 0.92, h * 0.55 + diffKey * 0.72);
        vec3 col = mix(deepObsidian, midGraphite, foldTone);
        col += vec3(0.32, 0.33, 0.38) * pow(diffKey, 2.0) * mix(0.85, 0.25, uLightMode);
        col += vec3(0.20, 0.21, 0.25) * pow(diffRim, 2.2) * mix(0.58, 0.18, uLightMode);
        col += liquidSilver * (specKey * 0.68 + specRim * 0.42) * mix(1.0, 0.32, uLightMode);
        col *= mix(glowBoost * brightScale, 0.95 + (brightScale - 1.0) * 0.18, uLightMode);

        float vig = 1.0 - smoothstep(0.62, 1.48, length((uv - 0.5) * vec2(1.08, 1.04)));
        col *= mix(mix(0.54, 0.90, uLightMode), 1.05, vig);
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        return;
      }

      // Radiant Glowing Neon Plasma Currents
      vec2 q = vec2(
        fbm(p * 0.88 + vec2(0.0, 0.0) + t * 0.58),
        fbm(p * 0.88 + vec2(5.2, 1.3) - t * 0.48)
      );

      vec2 r = vec2(
        fbm(p * 0.92 + 1.85 * q + vec2(1.7, 9.2) + t * 0.36),
        fbm(p * 0.92 + 1.85 * q + vec2(8.3, 2.8) - t * 0.28)
      );

      float f = fbm(p * 0.95 + 1.65 * r);

      float sweepX = clamp(uv.x + (q.x - 0.5) * 0.38, 0.0, 1.0);
      vec3 neonSweep = mix(uC1, uC2, smoothstep(0.0, 0.46, sweepX));
      neonSweep = mix(neonSweep, uC3, smoothstep(0.36, 0.78, sweepX));
      neonSweep = mix(neonSweep, uC4 * 0.90, smoothstep(0.64, 1.0, sweepX));

      vec3 col = mix(neonSweep * 0.78, uC2 * 0.96, smoothstep(0.28, 0.84, r.x * 0.70 + f * 0.36) * 0.42);
      col = mix(col, uC3 * 0.98, smoothstep(0.38, 0.88, q.y * 0.72 + f * 0.34) * 0.36);
      col += uC4 * pow(smoothstep(0.50, 0.98, r.y * 0.58 + sweepX * 0.44), 2.2) * 0.24;

      float silkWaveA = sin(p.x * 2.5 - p.y * 2.2 + f * 5.2 + t * 0.55);
      float silkWaveB = sin(p.x * 1.7 + p.y * 2.8 - r.x * 4.4 - t * 0.40);
      float ribbonCrest = pow(1.0 - abs(silkWaveA), 3.2) * 0.34 + pow(1.0 - abs(silkWaveB), 3.6) * 0.24;
      float ribbonValley = smoothstep(-0.8, 0.8, silkWaveA * 0.6 + silkWaveB * 0.4);
      col = mix(col * 0.80, col * 1.06, ribbonValley);
      vec3 ribbonHiA = mix(uC1, vec3(1.0), 0.42);
      vec3 ribbonHiB = mix(uC4, vec3(1.0), 0.46);
      col += mix(ribbonHiA, ribbonHiB, sweepX) * ribbonCrest * 0.48;

      // Apply saturation control (0 = studio monochrome, 1 = full chroma)
      float gray = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(gray), col, satScale);

      float verticalGlow = smoothstep(0.14, 0.72, uv.y);
      float topHotspot = 1.0 - smoothstep(0.06, 1.08, length((uv - vec2(0.48, 0.84)) * vec2(0.95, 1.25)));

      // Dark obsidian studio blend vs Daylight luminous frosted pastel blend
      vec3 deepBase = mix(vec3(0.032, 0.036, 0.048), uC1 * 0.24, 0.52 * satScale);
      float lift = clamp((0.18 + verticalGlow * 0.74 + topHotspot * 0.24) * glowBoost * brightScale, 0.10, 1.15);
      vec3 darkCol = mix(deepBase, col * glowBoost * brightScale, clamp(lift, 0.0, 1.0));
      darkCol += neonSweep * topHotspot * 0.14 * glowBoost * satScale;
      darkCol = darkCol / (1.0 + darkCol * 0.16);

      vec3 lightBase = vec3(0.955, 0.962, 0.985);
      vec3 lightTint = mix(lightBase, clamp(col * 0.62 + vec3(0.46), 0.0, 1.0), clamp(0.42 * glowBoost * satScale + 0.14, 0.12, 0.72));
      lightTint += neonSweep * ribbonCrest * 0.12 * satScale;
      vec3 lightCol = clamp(lightTint * (0.90 + brightScale * 0.10), 0.76, 0.99);

      vec3 finalCol = mix(clamp(darkCol, 0.0, 0.94), lightCol, clamp(uLightMode, 0.0, 1.0));
      gl_FragColor = vec4(finalCol, 1.0);
    }
  `;

  function parseColorToRgb01(input, fallback) {
    const fb = fallback || [0.1, 0.06, 0.16];
    if (Array.isArray(input) && input.length >= 3) {
      const scale = (input[0] > 1 || input[1] > 1 || input[2] > 1) ? 255 : 1;
      return [
        Math.max(0, Math.min(1, Number(input[0]) / scale)),
        Math.max(0, Math.min(1, Number(input[1]) / scale)),
        Math.max(0, Math.min(1, Number(input[2]) / scale))
      ];
    }
    const str = String(input || '').trim();
    const hexMatch = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
      let hex = hexMatch[1];
      if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255
      ];
    }
    const rgbMatch = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (rgbMatch) {
      return [
        Math.max(0, Math.min(1, Number(rgbMatch[1]) / 255)),
        Math.max(0, Math.min(1, Number(rgbMatch[2]) / 255)),
        Math.max(0, Math.min(1, Number(rgbMatch[3]) / 255))
      ];
    }
    return fb.slice();
  }

  function clampLuminance(rgb) {
    // Preserve full luminous neon brilliance (only guard pure white clipping > 0.96)
    const luma = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    if (luma > 0.96) {
      return [rgb[0] * 0.92, rgb[1] * 0.92, rgb[2] * 0.92];
    }
    return rgb;
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const FPS_CAP = 20;
  const FRAME_INTERVAL_MS = 1000 / FPS_CAP;
  const TRANSITION_MS = 1200;

  let canvas = null;
  let gl = null;
  let program = null;
  let uniforms = null;
  let isActive = false;
  let userPaused = false;
  let windowHidden = false;
  let reducedMotion = false;
  let rafId = 0;
  let lastFrameMs = 0;
  let elapsedSec = 0;
  let renderedFrames = 0;
  let scrollFrameSkip = 0;
  let transitionStartMs = 0;
  let transitionActive = false;

  let sculpturalMode = 0.0;
  let glowIntensity = 1.31;
  let lightMode = 0.0;
  let brightnessLevel = 1.0;
  let saturationLevel = 1.0;
  let visibleOpacity = 1.0;

  function isMonochromeSculptural(pArr) {
    if (!Array.isArray(pArr) || pArr.length < 3) return false;
    let maxChroma = 0;
    for (let i = 0; i < Math.min(3, pArr.length); i++) {
      const c = pArr[i];
      const chroma = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
      if (chroma > maxChroma) maxChroma = chroma;
    }
    return maxChroma < 0.14;
  }

  // Default Radiant Neon Sunset palette (matching contoh foto 3)
  let fromPalette = [
    parseColorToRgb01('#6D28D9'),
    parseColorToRgb01('#D946EF'),
    parseColorToRgb01('#F43F5E'),
    parseColorToRgb01('#F59E0B')
  ];
  let curPalette = fromPalette.map((c) => c.slice());
  let targetPalette = fromPalette.map((c) => c.slice());

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function updateInterpolatedPalette(nowMs) {
    if (!transitionActive) return false;
    const rawT = Math.max(0, Math.min(1, (nowMs - transitionStartMs) / TRANSITION_MS));
    const k = easeInOutCubic(rawT);
    for (let i = 0; i < 4; i++) {
      for (let ch = 0; ch < 3; ch++) {
        curPalette[i][ch] = fromPalette[i][ch] + (targetPalette[i][ch] - fromPalette[i][ch]) * k;
      }
    }
    if (rawT >= 1) {
      transitionActive = false;
      curPalette = targetPalette.map((c) => c.slice());
    }
    return transitionActive;
  }

  function resizeHalfRes() {
    if (!canvas || !gl) return;
    const w = Math.max(2, Math.floor((window.innerWidth || 1280) * 0.38));
    const h = Math.max(2, Math.floor((window.innerHeight || 800) * 0.38));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  function renderOnce(nowMs) {
    if (!isActive || !gl || !program || !uniforms) return;
    resizeHalfRes();
    updateInterpolatedPalette(nowMs);
    gl.useProgram(program);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uTime, elapsedSec);
    gl.uniform3fv(uniforms.uC1, curPalette[0]);
    gl.uniform3fv(uniforms.uC2, curPalette[1]);
    gl.uniform3fv(uniforms.uC3, curPalette[2]);
    gl.uniform3fv(uniforms.uC4, curPalette[3]);
    if (uniforms.uSculptural) gl.uniform1f(uniforms.uSculptural, sculpturalMode);
    if (uniforms.uIntensity) gl.uniform1f(uniforms.uIntensity, glowIntensity);
    if (uniforms.uLightMode) gl.uniform1f(uniforms.uLightMode, lightMode);
    if (uniforms.uBrightness) gl.uniform1f(uniforms.uBrightness, brightnessLevel);
    if (uniforms.uSaturation) gl.uniform1f(uniforms.uSaturation, saturationLevel);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    renderedFrames++;
  }

  function shouldAnimate() {
    if (!isActive || document.hidden || windowHidden) return false;
    if (reducedMotion || userPaused) return transitionActive;
    return true;
  }

  function loop(nowMs) {
    rafId = 0;
    if (!shouldAnimate()) return;
    if (lastFrameMs === 0 || nowMs - lastFrameMs >= FRAME_INTERVAL_MS - 1.5) {
      const dt = lastFrameMs === 0 ? 0 : Math.min(0.1, (nowMs - lastFrameMs) / 1000);
      lastFrameMs = nowMs;
      if (!reducedMotion && !userPaused) {
        elapsedSec += dt;
      }
      const isScrolling = Boolean(document.body && document.body.classList.contains('ness-scrolling'));
      if (isScrolling) {
        scrollFrameSkip = (scrollFrameSkip + 1) % 3;
        if (scrollFrameSkip === 0) renderOnce(nowMs);
      } else {
        scrollFrameSkip = 0;
        renderOnce(nowMs);
      }
    }
    if (shouldAnimate()) {
      rafId = requestAnimationFrame(loop);
    }
  }

  function ensureRunning() {
    if (!isActive) return;
    if (!shouldAnimate()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    if (!rafId) {
      lastFrameMs = 0;
      rafId = requestAnimationFrame(loop);
    }
  }

  function mountGrainOverlay() {
    if (document.getElementById('ness-liquid-grain')) return;
    const grain = document.createElement('div');
    grain.id = 'ness-liquid-grain';
    grain.setAttribute('aria-hidden', 'true');
    document.body.appendChild(grain);
  }

  function initWebGL() {
    if (isActive) return true;
    const mql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    reducedMotion = Boolean(mql && mql.matches);
    if (mql && typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', (ev) => {
        reducedMotion = Boolean(ev.matches);
        if (reducedMotion) renderOnce(performance.now());
        ensureRunning();
      });
    }

    let el = document.getElementById('ness-liquid');
    if (!el) {
      el = document.createElement('canvas');
      el.id = 'ness-liquid';
      el.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(el, document.body.firstChild);
    }
    canvas = el;

    const ctx = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false
    });
    if (!ctx) {
      canvas.style.display = 'none';
      return false;
    }
    gl = ctx;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      canvas.style.display = 'none';
      return false;
    }

    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      canvas.style.display = 'none';
      return false;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    uniforms = {
      uRes: gl.getUniformLocation(program, 'uRes'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      uC1: gl.getUniformLocation(program, 'uC1'),
      uC2: gl.getUniformLocation(program, 'uC2'),
      uC3: gl.getUniformLocation(program, 'uC3'),
      uC4: gl.getUniformLocation(program, 'uC4'),
      uSculptural: gl.getUniformLocation(program, 'uSculptural'),
      uIntensity: gl.getUniformLocation(program, 'uIntensity'),
      uLightMode: gl.getUniformLocation(program, 'uLightMode'),
      uBrightness: gl.getUniformLocation(program, 'uBrightness'),
      uSaturation: gl.getUniformLocation(program, 'uSaturation')
    };

    isActive = true;
    document.body.classList.add('ness-webgl-active');
    mountGrainOverlay();

    // Render initial frame immediately (supports static reduced-motion too)
    renderOnce(performance.now());
    ensureRunning();

    window.addEventListener('resize', () => {
      renderOnce(performance.now());
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        lastFrameMs = 0;
        ensureRunning();
      }
    });

    if (window.electronAPI && typeof window.electronAPI.onWindowVisibility === 'function') {
      window.electronAPI.onWindowVisibility((visible) => {
        windowHidden = !visible;
        if (windowHidden) {
          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        } else {
          lastFrameMs = 0;
          ensureRunning();
        }
      });
    }

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      isActive = false;
      document.body.classList.remove('ness-webgl-active');
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    });

    return true;
  }

  window.NessLiquid = {
    setPalette(c1, c2, c3, c4, opts) {
      const next = [
        clampLuminance(parseColorToRgb01(c1, targetPalette[0])),
        clampLuminance(parseColorToRgb01(c2, targetPalette[1])),
        clampLuminance(parseColorToRgb01(c3, targetPalette[2])),
        clampLuminance(parseColorToRgb01(c4, targetPalette[3]))
      ];
      sculpturalMode = (opts && typeof opts.sculptural === 'boolean')
        ? (opts.sculptural ? 1.0 : 0.0)
        : (isMonochromeSculptural(next) ? 1.0 : 0.0);
      const now = performance.now();
      updateInterpolatedPalette(now);
      fromPalette = curPalette.map((c) => c.slice());
      targetPalette = next;
      if (reducedMotion) {
        curPalette = targetPalette.map((c) => c.slice());
        transitionActive = false;
        renderOnce(now);
      } else {
        transitionStartMs = now;
        transitionActive = true;
        ensureRunning();
      }
    },
    setIntensity(level) {
      const val = Number(level);
      if (!Number.isFinite(val)) return;
      glowIntensity = Math.max(0.25, Math.min(1.55, val));
      renderOnce(performance.now());
    },
    setLightMode(enabled) {
      lightMode = enabled ? 1.0 : 0.0;
      renderOnce(performance.now());
    },
    setBrightness(level) {
      const val = Number(level);
      if (!Number.isFinite(val)) return;
      brightnessLevel = Math.max(0.35, Math.min(1.45, val));
      renderOnce(performance.now());
    },
    setSaturation(level) {
      const val = Number(level);
      if (!Number.isFinite(val)) return;
      saturationLevel = Math.max(0.0, Math.min(1.25, val));
      renderOnce(performance.now());
    },
    setOpacity(alpha) {
      const val = Number(alpha);
      if (!Number.isFinite(val)) return;
      visibleOpacity = Math.max(0, Math.min(1, val));
      if (canvas) canvas.style.opacity = String(visibleOpacity);
    },
    setPaused(paused) {
      userPaused = Boolean(paused);
      if (userPaused && isActive && !transitionActive) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        renderOnce(performance.now());
      } else {
        ensureRunning();
      }
    },
    isActive() {
      return isActive;
    },
    isPaused() {
      return userPaused;
    },
    getState() {
      return {
        isActive,
        lightMode: lightMode > 0.5,
        sculptural: sculpturalMode > 0.5,
        intensity: glowIntensity,
        brightness: brightnessLevel,
        saturation: saturationLevel,
        opacity: visibleOpacity,
        paused: userPaused,
        palette: targetPalette.map((rgb) => '#' + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join(''))
      };
    },
    getMetrics() {
      return {
        isActive,
        fpsCap: FPS_CAP,
        renderedFrames,
        width: canvas ? canvas.width : 0,
        height: canvas ? canvas.height : 0,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        reducedMotion,
        paused: userPaused,
        rafRunning: Boolean(rafId),
        lightMode: lightMode > 0.5,
        intensity: glowIntensity,
        brightness: brightnessLevel,
        saturation: saturationLevel,
        opacity: visibleOpacity
      };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWebGL);
  } else {
    initWebGL();
  }
})();
