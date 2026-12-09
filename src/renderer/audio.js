
(function (global) {
  'use strict';

  class RiffAudioEngine {
    constructor() {
      this.ctx = null;
      this.mediaSource = null;
      this.graphInitialized = false;

      this.stdInput = null;
      this.dryGain = null;
      this.distortionNode = null;
      this.distortionGain = null;
      this.delayNode = null;
      this.delayFeedback = null;
      this.delayGain = null;
      this.convolverNode = null;
      this.reverbGain = null;

      this.hqInput = null;
      this.hqCompressor = null;
      this.hqBass = null;
      this.hqVocal = null;
      this.hqAir = null;
      this.hqSaturation = null;
      this.hqLimiter = null;

      this.eqLow = null;
      this.eqMid = null;
      this.eqHigh = null;
      this.eqBands = [];
      this.eqPreamp = null;
      this._eqPeakBoostDb = 0;

      this.masterGain = null;
      this.safetyLimiter = null;
      this.analyserNode = null;
      this.normGain = null;
      this.normLimiter = null;
      this.levelAnalyser = null;
      this.levelBuf = null;
      this.fadeGain = null;
      this.bus = null;
      this._analyserConnected = false;
      this._suspendTimer = null;
      this._attachedElement = null;
      this._routingState = null;

      this.hqEnabled = false;
      this.hqSettings = {
        engine: 'hqmusic-3',
        preset: 'studio',
        vocal: 0,
        air: 0,
        bass: 0
      };
      this.audioSettings = {
        speed: 1.0,
        speedPitch: 1.0,
        pitch: 0,
        reverb: 0,
        distortion: 0,
        volume: 1.0,
        echo: 0,
        eq: { low: 0, mid: 0, high: 0 },
        eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
      };
      this.isMuted = false;
      this._externalOutputMuted = false;
      this.volume = 0.85;
    }

    setExternalOutputMuted(muted) {
      this._externalOutputMuted = Boolean(muted);
      this._applyMasterVolume();
    }

    isExternalOutputMuted() {
      return Boolean(this._externalOutputMuted);
    }


    _createReverbImpulse(ctx) {
      const rate = ctx.sampleRate;
      const len = Math.floor(rate * 0.6);
      const impulse = ctx.createBuffer(2, len, rate);
      const left = impulse.getChannelData(0);
      const right = impulse.getChannelData(1);
      for (let i = 0; i < len; i++) {
        const decay = Math.exp(-i / (rate * 0.15));
        left[i] = (Math.random() * 2 - 1) * decay;
        right[i] = (Math.random() * 2 - 1) * decay;
      }
      return impulse;
    }

    _makeDistortionCurve(amount = 0) {
      const n = 256;
      const curve = new Float32Array(n);
      const k = amount * 2.5;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        if (k <= 0) {
          curve[i] = x;
        } else {
          curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
        }
      }
      return curve;
    }

    _makeHarmonicCurve(amount = 0) {
      const n = 256;
      const curve = new Float32Array(n);
      const k = amount * 0.02;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = x - k * Math.pow(x, 3);
      }
      return curve;
    }


    init(audioElement) {
      if (!audioElement) return;

      if (this.ctx) {
        if (!audioElement.paused && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      } else {
        const AC = window.AudioContext || window.webkitAudioContext;
        // Let Chromium match the OS/DAC native sample rate (44.1kHz Bluetooth/Realtek or 48kHz DAC)
        // instead of forcing software resampling via hardcoded 48000Hz.
        try {
          this.ctx = new AC({ latencyHint: 'playback' });
        } catch (_) {
          this.ctx = new AC();
        }
      }

      if (this._attachedElement !== audioElement) {
        this._attachedElement = audioElement;
        audioElement.addEventListener('play', () => this.resumeAudioContext());
        audioElement.addEventListener('pause', () => this.suspendAudioContextDebounced(5000));
        audioElement.addEventListener('ended', () => this.suspendAudioContextDebounced(5000));
      }

      if (!this.graphInitialized) {
        try {
          this.mediaSource = this.ctx.createMediaElementSource(audioElement);

          this.stdInput = this.ctx.createGain();
          this.hqInput = this.ctx.createGain();

          this.hqCompressor = this.ctx.createDynamicsCompressor();

          this.hqBass = this.ctx.createBiquadFilter();
          this.hqBass.type = 'lowshelf';
          this.hqBass.frequency.value = 80;

          this.hqVocal = this.ctx.createBiquadFilter();
          this.hqVocal.type = 'peaking';
          this.hqVocal.frequency.value = 2500;
          this.hqVocal.Q.value = 1.2;

          this.hqAir = this.ctx.createBiquadFilter();
          this.hqAir.type = 'highshelf';
          this.hqAir.frequency.value = 9000;

          this.hqSaturation = this.ctx.createWaveShaper();
          this.hqSaturation.oversample = '2x';

          this.hqLimiter = this.ctx.createDynamicsCompressor();
          this.hqLimiter.threshold.value = -1;
          this.hqLimiter.knee.value = 0;
          this.hqLimiter.ratio.value = 20;
          this.hqLimiter.attack.value = 0.005;
          this.hqLimiter.release.value = 0.05;

          this.hqInput.connect(this.hqCompressor);
          this.hqCompressor.connect(this.hqBass);
          this.hqBass.connect(this.hqVocal);
          this.hqVocal.connect(this.hqAir);
          this.hqAir.connect(this.hqSaturation);
          this.hqSaturation.connect(this.hqLimiter);

          this.dryGain = this.ctx.createGain();
          this.dryGain.gain.value = 1.0;

          this.distortionNode = this.ctx.createWaveShaper();
          this.distortionNode.oversample = 'none';
          this.distortionNode.curve = this._makeDistortionCurve(0);
          this.distortionGain = this.ctx.createGain();
          this.distortionGain.gain.value = 0.0;

          this.delayNode = this.ctx.createDelay(1.0);
          this.delayNode.delayTime.value = 0.3;
          this.delayFeedback = this.ctx.createGain();
          this.delayFeedback.gain.value = 0.35;
          this.delayGain = this.ctx.createGain();
          this.delayGain.gain.value = 0.0;
          this.delayNode.connect(this.delayFeedback);
          this.delayFeedback.connect(this.delayNode);
          this.delayNode.connect(this.delayGain);

          this.convolverNode = this.ctx.createConvolver();
          this.convolverNode.buffer = this._createReverbImpulse(this.ctx);
          this.reverbGain = this.ctx.createGain();
          this.reverbGain.gain.value = 0.0;

          this.masterGain = this.ctx.createGain();
          this.safetyLimiter = this.ctx.createDynamicsCompressor();
          this.safetyLimiter.threshold.value = -0.6;
          this.safetyLimiter.knee.value = 3;
          this.safetyLimiter.ratio.value = 12;
          this.safetyLimiter.attack.value = 0.002;
          this.safetyLimiter.release.value = 0.08;
          this.analyserNode = this.ctx.createAnalyser();
          this.analyserNode.fftSize = 128;
          this.analyserNode.smoothingTimeConstant = 0.8;

          this.normGain = this.ctx.createGain();
          this.normLimiter = this.ctx.createDynamicsCompressor();
          this.normLimiter.threshold.value = -2;
          this.normLimiter.knee.value = 0;
          this.normLimiter.ratio.value = 20;
          this.normLimiter.attack.value = 0.003;
          this.normLimiter.release.value = 0.1;
          this.levelAnalyser = this.ctx.createAnalyser();
          this.levelAnalyser.fftSize = 2048;
          this.levelBuf = new Float32Array(this.levelAnalyser.fftSize);

          this.eqPreamp = this.ctx.createGain();
          this.eqPreamp.gain.value = 1.0;

          this.eqLow = this.ctx.createBiquadFilter();
          this.eqLow.type = 'lowshelf';
          this.eqLow.frequency.value = 200;
          this.eqMid = this.ctx.createBiquadFilter();
          this.eqMid.type = 'peaking';
          this.eqMid.frequency.value = 1000;
          this.eqMid.Q.value = 1.0;
          this.eqHigh = this.ctx.createBiquadFilter();
          this.eqHigh.type = 'highshelf';
          this.eqHigh.frequency.value = 4000;
          this.eqPreamp.connect(this.eqLow);
          this.eqLow.connect(this.eqMid);
          this.eqMid.connect(this.eqHigh);

          const EQ_BAND_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
          this.eqBands = EQ_BAND_FREQS.map(f => {
            const node = this.ctx.createBiquadFilter();
            node.type = 'peaking';
            node.frequency.value = f;
            node.Q.value = 1.414;
            node.gain.value = 0;
            return node;
          });
          this.eqHigh.connect(this.eqBands[0]);
          for (let i = 0; i < this.eqBands.length - 1; i++) {
            this.eqBands[i].connect(this.eqBands[i + 1]);
          }

          this.bus = this.ctx.createGain();
          this.fadeGain = this.ctx.createGain();
          this.fadeGain.gain.value = 1.0;
          this._outputStageMode = '';
          this._limiterActive = false;

          this.graphInitialized = true;
          this._updateOutputStage();
          this._updateRouting();
        } catch (e) {
          console.warn('[AudioEngine] Graph initialization notice:', e);
        }
      }

      this.applySettings();
      if (audioElement.paused) this.suspendAudioContextDebounced(5000);
    }

    _isDspBoostOrFxActive() {
      const s = this.audioSettings || {};
      return Boolean(
        this._isEqActive() ||
        (s.reverb || 0) > 0 ||
        (s.echo || 0) > 0 ||
        (s.distortion || 0) > 0 ||
        this.hqEnabled
      );
    }

    _computeEqPeakBoostDb(settingsOverride) {
      const s = settingsOverride || this.audioSettings || {};
      const bands = Array.isArray(s.eqBands) ? s.eqBands : [];
      const eq3 = s.eq || { low: 0, mid: 0, high: 0 };
      const hasAnyPositive =
        (Number(eq3.low) || 0) > 0 ||
        (Number(eq3.mid) || 0) > 0 ||
        (Number(eq3.high) || 0) > 0 ||
        bands.some((v) => (Number(v) || 0) > 0);
      if (!hasAnyPositive) return 0;

      const fs = (this.ctx && this.ctx.sampleRate) ? this.ctx.sampleRate : 48000;
      const bandFreqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
      const probeFreqs = [24, 32, 45, 64, 90, 125, 180, 250, 355, 500, 710, 1000, 1410, 2000, 2830, 4000, 5660, 8000, 11300, 16000];

      const evalPeakingDb = (freq, f0, q, gainDb) => {
        if (Math.abs(gainDb) < 1e-4) return 0;
        const A = Math.pow(10, gainDb / 40);
        const w0 = (2 * Math.PI * f0) / fs;
        const alpha = Math.sin(w0) / (2 * q);
        const b0 = 1 + alpha * A, b1 = -2 * Math.cos(w0), b2 = 1 - alpha * A;
        const a0 = 1 + alpha / A, a1 = -2 * Math.cos(w0), a2 = 1 - alpha / A;
        const w = (2 * Math.PI * freq) / fs;
        const c1 = Math.cos(-w), s1 = Math.sin(-w), c2 = Math.cos(-2 * w), s2 = Math.sin(-2 * w);
        const nr = b0 + b1 * c1 + b2 * c2, ni = b1 * s1 + b2 * s2;
        const dr = a0 + a1 * c1 + a2 * c2, di = a1 * s1 + a2 * s2;
        const mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di));
        return 20 * Math.log10(Math.max(1e-12, mag));
      };

      const evalShelfDb = (freq, f0, gainDb, isHigh) => {
        if (Math.abs(gainDb) < 1e-4) return 0;
        const A = Math.pow(10, gainDb / 40);
        const w0 = (2 * Math.PI * f0) / fs;
        const cosW = Math.cos(w0);
        const alpha = (Math.sin(w0) / 2) * Math.sqrt(2);
        const twoSqrtA = 2 * Math.sqrt(A) * alpha;
        let b0, b1, b2, a0, a1, a2;
        if (!isHigh) {
          b0 = A * ((A + 1) - (A - 1) * cosW + twoSqrtA);
          b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
          b2 = A * ((A + 1) - (A - 1) * cosW - twoSqrtA);
          a0 = (A + 1) + (A - 1) * cosW + twoSqrtA;
          a1 = -2 * ((A - 1) + (A + 1) * cosW);
          a2 = (A + 1) + (A - 1) * cosW - twoSqrtA;
        } else {
          b0 = A * ((A + 1) + (A - 1) * cosW + twoSqrtA);
          b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
          b2 = A * ((A + 1) + (A - 1) * cosW - twoSqrtA);
          a0 = (A + 1) - (A - 1) * cosW + twoSqrtA;
          a1 = 2 * ((A - 1) - (A + 1) * cosW);
          a2 = (A + 1) - (A - 1) * cosW - twoSqrtA;
        }
        const w = (2 * Math.PI * freq) / fs;
        const c1 = Math.cos(-w), s1 = Math.sin(-w), c2 = Math.cos(-2 * w), s2 = Math.sin(-2 * w);
        const nr = b0 + b1 * c1 + b2 * c2, ni = b1 * s1 + b2 * s2;
        const dr = a0 + a1 * c1 + a2 * c2, di = a1 * s1 + a2 * s2;
        const mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di));
        return 20 * Math.log10(Math.max(1e-12, mag));
      };

      let maxDb = 0;
      for (const f of probeFreqs) {
        if (f >= fs * 0.48) continue;
        let sum = 0;
        sum += evalShelfDb(f, 200, Number(eq3.low) || 0, false);
        sum += evalPeakingDb(f, 1000, 1.0, Number(eq3.mid) || 0);
        sum += evalShelfDb(f, 4000, Number(eq3.high) || 0, true);
        for (let i = 0; i < bandFreqs.length; i++) {
          const g = Number(bands[i]) || 0;
          if (g !== 0) sum += evalPeakingDb(f, bandFreqs[i], 1.414, g);
        }
        if (sum > maxDb) maxDb = sum;
      }
      return Number(maxDb.toFixed(2));
    }

    _updateEqPreamp() {
      const peakDb = this._isEqActive() ? this._computeEqPeakBoostDb() : 0;
      this._eqPeakBoostDb = peakDb;
      // Exact automatic headroom attenuation prevents hard digital clipping on 0 dBFS mastered tracks
      const targetGain = peakDb > 0.1
        ? Math.max(0.12, Math.min(1.0, Math.pow(10, -(peakDb + 0.5) / 20)))
        : 1.0;
      this._eqPreampTargetGain = targetGain;
      if (this.eqPreamp) {
        const isActivelyPlaying = Boolean(
          this.ctx &&
          this.ctx.state === 'running' &&
          this.ctx.currentTime > 0 &&
          this._attachedElement &&
          !this._attachedElement.paused
        );
        try {
          if (this.ctx && this.eqPreamp.gain.cancelScheduledValues) {
            this.eqPreamp.gain.cancelScheduledValues(this.ctx.currentTime);
          }
        } catch (_) {}
        if (isActivelyPlaying && this.eqPreamp.gain.setValueAtTime && this.eqPreamp.gain.linearRampToValueAtTime) {
          const now = this.ctx.currentTime;
          this.eqPreamp.gain.setValueAtTime(this.eqPreamp.gain.value, now);
          this.eqPreamp.gain.linearRampToValueAtTime(targetGain, now + 0.03);
        } else {
          this.eqPreamp.gain.value = targetGain;
        }
      }
      return targetGain;
    }

    _updateOutputStage() {
      if (!this.graphInitialized || !this.masterGain || !this.analyserNode || !this.fadeGain || !this.ctx) return;
      const normalizeOn = (typeof localStorage !== 'undefined' && localStorage.getItem('riff_audio_normalize') === '1');
      const dspActive = this._isDspBoostOrFxActive();
      const mode = normalizeOn ? 'normalized' : (dspActive ? 'dsp_protected' : 'bit_transparent_direct');
      if (this._outputStageMode === mode) return;
      this._outputStageMode = mode;
      this._limiterActive = normalizeOn || dspActive;

      try { this.masterGain.disconnect(); } catch (_) {}
      try { if (this.normGain) this.normGain.disconnect(); } catch (_) {}
      try { if (this.normLimiter) this.normLimiter.disconnect(); } catch (_) {}
      try { if (this.safetyLimiter) this.safetyLimiter.disconnect(); } catch (_) {}
      try { this.analyserNode.disconnect(); } catch (_) {}
      try { this.fadeGain.disconnect(); } catch (_) {}

      if (normalizeOn && this.normGain && this.normLimiter) {
        this.masterGain.connect(this.normGain);
        if (this.levelAnalyser) this.masterGain.connect(this.levelAnalyser);
        this.normGain.connect(this.normLimiter);
        this.normLimiter.connect(this.analyserNode);
      } else if (dspActive && this.safetyLimiter) {
        // Protective transparent peak limiter (-0.6 dBFS) prevents raspy clipping when EQ/FX boosts gain
        this.masterGain.connect(this.safetyLimiter);
        this.safetyLimiter.connect(this.analyserNode);
      } else {
        // Bit-transparent studio direct path: 100% pure uncolored audio when Flat & FX off
        this.masterGain.connect(this.analyserNode);
      }
      this.analyserNode.connect(this.fadeGain);
      this.fadeGain.connect(this.ctx.destination);
    }

    getSignalPathInfo() {
      const s = this.audioSettings || {};
      const eqBypassed = !this._isEqActive();
      const fxBypassed = !((s.reverb || 0) > 0 || (s.echo || 0) > 0 || (s.distortion || 0) > 0);
      const hqBypassed = !this.hqEnabled;
      const limiterBypassed = !this._limiterActive;
      return {
        sampleRate: (this.ctx && this.ctx.sampleRate) ? this.ctx.sampleRate : 48000,
        limiterBypassed,
        eqBypassed,
        fxBypassed,
        hqBypassed,
        eqPeakBoostDb: this._eqPeakBoostDb || 0,
        eqPreampGain: this.eqPreamp ? Number(this.eqPreamp.gain.value.toFixed(3)) : 1,
        outputStageMode: this._outputStageMode || 'bit_transparent_direct',
        bitTransparent: Boolean(limiterBypassed && eqBypassed && fxBypassed && hqBypassed)
      };
    }

    getOutputLatencySec() {
      if (!this.ctx || !this.graphInitialized) return 0;
      const base = Number.isFinite(this.ctx.baseLatency) ? this.ctx.baseLatency : 0;
      const out = Number.isFinite(this.ctx.outputLatency) ? this.ctx.outputLatency : 0;
      return Math.max(0, Math.min(0.6, base + out));
    }


    _isEqActive() {
      const s = this.audioSettings;
      if (s.eq && (s.eq.low !== 0 || s.eq.mid !== 0 || s.eq.high !== 0)) return true;
      if (Array.isArray(s.eqBands) && s.eqBands.some(v => v !== 0)) return true;
      return false;
    }

    _updateRouting() {
      if (!this.graphInitialized || !this.mediaSource) return;

      const s = this.audioSettings;
      const isEqOn = this._isEqActive();
      const isReverbOn = (s.reverb || 0) > 0;
      const isEchoOn = (s.echo || 0) > 0;
      const isDistortionOn = (s.distortion || 0) > 0;
      const isHqOn = !!this.hqEnabled;

      const stateKey = `${isHqOn}_${isEqOn}_${isReverbOn}_${isEchoOn}_${isDistortionOn}`;
      if (this._routingState === stateKey) {
        this._applyHqParams();
        return;
      }
      this._routingState = stateKey;

      try {
        this.mediaSource.disconnect();
        this.stdInput.disconnect();
        this.hqLimiter.disconnect();
        this.bus.disconnect();
        this.dryGain.disconnect();
        if (this.eqBands && this.eqBands.length) {
          this.eqBands[this.eqBands.length - 1].disconnect();
        }
        this.distortionNode.disconnect();
        this.distortionGain.disconnect();
        this.delayGain.disconnect();
        this.convolverNode.disconnect();
        this.reverbGain.disconnect();
      } catch (e) {}

      const inputNode = isHqOn ? this.hqLimiter : this.stdInput;
      if (isHqOn) {
        this.mediaSource.connect(this.hqInput);
      } else {
        this.mediaSource.connect(this.stdInput);
      }

      if (isEqOn) {
        inputNode.connect(this.eqPreamp || this.eqLow);
        this.eqBands[this.eqBands.length - 1].connect(this.bus);
      } else {
        inputNode.connect(this.bus);
      }

      this.bus.connect(this.dryGain);
      this.dryGain.connect(this.masterGain);

      if (isDistortionOn) {
        this.bus.connect(this.distortionNode);
        this.distortionNode.connect(this.distortionGain);
        this.distortionGain.connect(this.masterGain);
      }

      if (isEchoOn) {
        this.bus.connect(this.delayNode);
        this.delayGain.connect(this.masterGain);
      }

      if (isReverbOn) {
        this.bus.connect(this.convolverNode);
        this.convolverNode.connect(this.reverbGain);
        this.reverbGain.connect(this.masterGain);
      }

      this._updateEqPreamp();
      this._updateOutputStage();
      this._applyHqParams();
    }

    flushEffects() {
      if (!this.graphInitialized || !this.ctx) return;
      try {
        if (this.delayNode) {
          const dt = this.delayNode.delayTime.value;
          const fb = this.delayFeedback ? this.delayFeedback.gain.value : 0.35;
          try {
            this.delayNode.disconnect();
            if (this.delayFeedback) this.delayFeedback.disconnect();
          } catch (e) {}
          this.delayNode = this.ctx.createDelay(1.0);
          this.delayNode.delayTime.value = dt;
          this.delayFeedback = this.ctx.createGain();
          this.delayFeedback.gain.value = fb;
          this.delayNode.connect(this.delayFeedback);
          this.delayFeedback.connect(this.delayNode);
          if (this.delayGain) this.delayNode.connect(this.delayGain);
        }
        if (this.convolverNode) {
          try {
            this.convolverNode.disconnect();
          } catch (e) {}
          this.convolverNode = this.ctx.createConvolver();
          this.convolverNode.buffer = this._createReverbImpulse(this.ctx);
          if (this.reverbGain) this.convolverNode.connect(this.reverbGain);
        }
        this._routingState = null;
        this._updateRouting();
      } catch (e) {}
    }


    setHqEnabled(enabled) {
      this.hqEnabled = enabled;
      if (this.graphInitialized) {
        this._updateRouting();
        this._applyHqParams();
      }
    }

    setHqSettings(settings) {
      Object.assign(this.hqSettings, settings);
      if (this.graphInitialized) this._applyHqParams();
    }

    _applyHqParams() {
      if (!this.hqCompressor) return;

      if (!this.hqEnabled) {
        const ctx = this.ctx;
        if (ctx) {
          if (this.hqBass) this.hqBass.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
          if (this.hqVocal) this.hqVocal.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
          if (this.hqAir) this.hqAir.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
        }
        return;
      }

      let baseBass = 0, baseVocal = 0, baseAir = 0;
      let satAmount = 0;

      this.hqCompressor.threshold.value = -12;
      this.hqCompressor.knee.value = 10;
      this.hqCompressor.ratio.value = 1.5;
      this.hqCompressor.attack.value = 0.01;
      this.hqCompressor.release.value = 0.1;

      switch (this.hqSettings.engine) {
        case 'hqmusic-3':
          satAmount = 0.5;
          break;
        case 'glyphs-7B':
          satAmount = 0.2;
          baseAir = 2.5;
          this.hqAir.frequency.value = 9000;
          break;
        case 'fyro1.1':
          satAmount = 0.2;
          baseBass = 3.0;
          this.hqBass.frequency.value = 80;
          this.hqCompressor.ratio.value = 2.0;
          break;
      }

      this.hqSaturation.curve = this._makeHarmonicCurve(satAmount);

      this.hqBass.gain.value = Math.max(-4, Math.min(4, baseBass + (this.hqSettings.bass * 0.08)));
      this.hqVocal.gain.value = this._singVocalOverrideDb !== null && this._singVocalOverrideDb !== undefined
        ? this._singVocalOverrideDb
        : Math.max(-4, Math.min(4, baseVocal + (this.hqSettings.vocal * 0.08)));
      this.hqAir.gain.value = Math.max(-4, Math.min(4, baseAir + (this.hqSettings.air * 0.08)));
    }

    setSingVocalMix(pctOrNull) {
      if (pctOrNull === null || pctOrNull === undefined) {
        this._singVocalOverrideDb = null;
      } else {
        const pct = Math.max(0, Math.min(100, Number(pctOrNull) || 0));
        // 0% -> -11 dB (karaoke attenuate), 100% -> 0..+2 dB normal vocal presence
        this._singVocalOverrideDb = pct >= 95 ? 0 : (-11 + (pct / 95) * 11);
      }
      if (this.hqVocal && this.ctx) {
        if (this._singVocalOverrideDb !== null) {
          this.hqVocal.gain.setTargetAtTime(this._singVocalOverrideDb, this.ctx.currentTime, 0.03);
        } else {
          this.applySettings();
        }
      }
    }


    setAudioSettings(settings) {
      Object.assign(this.audioSettings, settings);
      this.applySettings();
    }

    setEq(eq) {
      if (!eq) return;
      if (!this.audioSettings.eq) this.audioSettings.eq = { low: 0, mid: 0, high: 0 };
      const clamp = v => Math.max(-12, Math.min(12, typeof v === 'number' ? v : 0));
      if (eq.low !== undefined) this.audioSettings.eq.low = clamp(eq.low);
      if (eq.mid !== undefined) this.audioSettings.eq.mid = clamp(eq.mid);
      if (eq.high !== undefined) this.audioSettings.eq.high = clamp(eq.high);
      if (this.eqLow) this.eqLow.gain.value = this.audioSettings.eq.low;
      if (this.eqMid) this.eqMid.gain.value = this.audioSettings.eq.mid;
      if (this.eqHigh) this.eqHigh.gain.value = this.audioSettings.eq.high;
      this._updateEqPreamp();
      if (this.graphInitialized) {
        this._updateRouting();
        this._updateOutputStage();
      }
    }

    setEqBands(gains) {
      if (!Array.isArray(gains)) return;
      if (!Array.isArray(this.audioSettings.eqBands)) {
        this.audioSettings.eqBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      }
      const clamp = v => Math.max(-12, Math.min(12, typeof v === 'number' ? v : 0));
      for (let i = 0; i < 10; i++) {
        const val = clamp(gains[i]);
        this.audioSettings.eqBands[i] = val;
        if (this.eqBands && this.eqBands[i]) {
          const isActivelyPlaying = Boolean(
            this.ctx &&
            this.ctx.state === 'running' &&
            this.ctx.currentTime > 0 &&
            this._attachedElement &&
            !this._attachedElement.paused
          );
          try {
            if (this.ctx && this.eqBands[i].gain.cancelScheduledValues) {
              this.eqBands[i].gain.cancelScheduledValues(this.ctx.currentTime);
            }
          } catch (_) {}
          if (isActivelyPlaying && this.eqBands[i].gain.setValueAtTime && this.eqBands[i].gain.linearRampToValueAtTime) {
            const now = this.ctx.currentTime;
            this.eqBands[i].gain.setValueAtTime(this.eqBands[i].gain.value, now);
            this.eqBands[i].gain.linearRampToValueAtTime(val, now + 0.025);
          } else {
            this.eqBands[i].gain.value = val;
          }
        }
      }
      this._updateEqPreamp();
      if (this.graphInitialized) {
        this._updateRouting();
        this._updateOutputStage();
      }
    }

    setVolume(volume, isMuted) {
      this.volume = volume;
      this.isMuted = isMuted;
      this._applyMasterVolume();
    }

    applySettings(audioElement) {
      const s = this.audioSettings;

      if (audioElement) {
        const effSpeedPitch = Math.abs((Number(s.speedPitch) || 1.0) - 1.0) < 0.005 ? 1.0 : Number(s.speedPitch);
        const effPitch = Math.abs(Number(s.pitch) || 0) < 0.05 ? 0 : Number(s.pitch);
        const effSpeed = Math.abs((Number(s.speed) || 1.0) - 1.0) < 0.005 ? 1.0 : Number(s.speed);
        if (effSpeedPitch !== 1.0 || effPitch !== 0) {
          audioElement.preservesPitch = false;
          audioElement.webkitPreservesPitch = false;
          audioElement.mozPreservesPitch = false;
          const pitchMultiplier = Math.pow(2, effPitch / 12);
          audioElement.playbackRate = effSpeedPitch * pitchMultiplier;
        } else {
          audioElement.preservesPitch = true;
          audioElement.webkitPreservesPitch = true;
          audioElement.mozPreservesPitch = true;
          audioElement.playbackRate = effSpeed;
        }
      }

      if (s.eq) this.setEq(s.eq);
      if (s.eqBands) this.setEqBands(s.eqBands);

      if (this.reverbGain) this.reverbGain.gain.value = s.reverb / 100;

      if (this.delayGain) this.delayGain.gain.value = s.echo / 100;

      if (this.distortionNode && this.distortionGain) {
        if (s.distortion > 0) {
          this.distortionNode.curve = this._makeDistortionCurve(s.distortion);
          this.distortionGain.gain.value = (s.distortion / 100) * 0.75;
          if (this.dryGain) this.dryGain.gain.value = 1.0 - (s.distortion / 100) * 0.4;
        } else {
          this.distortionGain.gain.value = 0.0;
          if (this.dryGain) this.dryGain.gain.value = 1.0;
        }
      }

      if (this.graphInitialized) {
        this._updateEqPreamp();
        this._updateRouting();
        this._updateOutputStage();
      }
      this._applyMasterVolume();
    }

    _applyMasterVolume() {
      const normalizeOn = (typeof localStorage !== 'undefined' && localStorage.getItem('riff_audio_normalize') === '1');
      const effectiveMuted = Boolean(this.isMuted || this._externalOutputMuted);
      if (this.graphInitialized) this._updateOutputStage();
      if (this.fadeGain && this.ctx && !effectiveMuted) {
        try {
          if (this.fadeGain.gain.value < 0.98) {
            this.fadeGain.gain.cancelScheduledValues(this.ctx.currentTime);
            this.fadeGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
          }
        } catch (_) {}
      }
      if (this.normGain && this.ctx && !normalizeOn) {
        try {
          if (Math.abs(this.normGain.gain.value - 1.0) > 0.01) {
            this.normGain.gain.cancelScheduledValues(this.ctx.currentTime);
            this.normGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
          }
        } catch (_) {}
      }
      const raw = effectiveMuted ? 0 : Math.max(0, Math.min(1, Number.isFinite(this.volume) ? this.volume : 1.0));
      // Gentle perceptual curve that guarantees true 1.0 full loudness at max slider (never crushed by raw*raw)
      const vol = raw <= 0 ? 0 : (raw >= 0.99 ? 1.0 : Math.pow(raw, 1.35));
      this.appliedElementVolume = vol;
      if (this._attachedElement) {
        try {
          this._attachedElement.volume = vol;
          // When routed to an external device (Smart TV Cast or Phone Audio), ALWAYS mute the local element too.
          this._attachedElement.muted = this._externalOutputMuted
            ? true
            : (this.graphInitialized ? false : !!this.isMuted);
        } catch (_) {}
      }
      if (this.masterGain) {
        this.masterGain.gain.value = effectiveMuted ? 0 : (Number.isFinite(this.audioSettings.volume) ? this.audioSettings.volume : 1.0);
      }
    }

    isModified() {
      const s = this.audioSettings;
      const eqMod = s.eq ? (s.eq.low !== 0 || s.eq.mid !== 0 || s.eq.high !== 0) : false;
      const eqBandsMod = Array.isArray(s.eqBands) ? s.eqBands.some(v => v !== 0) : false;
      return s.speed !== 1.0 || s.speedPitch !== 1.0 || s.pitch !== 0 ||
        s.reverb !== 0 || s.distortion !== 0 || s.volume !== 1.0 || s.echo !== 0 || eqMod || eqBandsMod;
    }


    fadeOut(durationSec = 0.25) {
      if (this.masterGain && this.ctx) {
        const current = this.masterGain.gain.value;
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.setValueAtTime(Math.max(0.001, current), this.ctx.currentTime);
        this.masterGain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + durationSec);
      }
    }

    fadeIn(durationSec = 0.35) {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        if (this._externalOutputMuted || this.isMuted) {
          this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
          return;
        }
        this.masterGain.gain.setValueAtTime(0.001, this.ctx.currentTime);
        const targetVol = this.audioSettings.volume || 1.0;
        this.masterGain.gain.exponentialRampToValueAtTime(
          Math.max(0.001, targetVol), this.ctx.currentTime + durationSec
        );
      }
    }


    getAnalyserNode() {
      return this.analyserNode;
    }

    setAnalyserEnabled(enabled) {
      this._analyserConnected = !!enabled;
    }

    suspendAudioContextDebounced(delayMs = 5000) {
      if (this._suspendTimer) clearTimeout(this._suspendTimer);
      this._suspendTimer = setTimeout(() => {
        this._suspendTimer = null;
        if (this.ctx && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      }, delayMs);
    }

    resumeAudioContext() {
      if (this._suspendTimer) {
        clearTimeout(this._suspendTimer);
        this._suspendTimer = null;
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        return this.ctx.resume().catch(() => {});
      }
    }

    setHidden(hidden) {
      if (this.analyserNode) {
        this.analyserNode.fftSize = hidden ? 32 : 128;
      }
      if (hidden) this.setAnalyserEnabled(false);
    }

    getFrequencyData(buffer) {
      if (!this._analyserConnected) this.setAnalyserEnabled(true);
      if (this.analyserNode) this.analyserNode.getByteFrequencyData(buffer);
    }

    getTimeDomainData(buffer) {
      if (!this._analyserConnected) this.setAnalyserEnabled(true);
      if (this.analyserNode) this.analyserNode.getByteTimeDomainData(buffer);
    }

    getLevelDb() {
      if (!this.levelAnalyser) return -120;
      this.levelAnalyser.getFloatTimeDomainData(this.levelBuf);
      let sum = 0;
      for (let i = 0; i < this.levelBuf.length; i++) sum += this.levelBuf[i] * this.levelBuf[i];
      const rms = Math.sqrt(sum / this.levelBuf.length);
      return rms > 0 ? 20 * Math.log10(rms) : -120;
    }

    setNormalizeGainDb(db) {
      if (!this.normGain || !this.ctx) return;
      this.normGain.gain.setTargetAtTime(Math.pow(10, db / 20), this.ctx.currentTime, 0.8);
    }


    isLiveStream(audioElement) {
      if (!audioElement) return false;
      const dur = audioElement.duration;
      return !isFinite(dur) || isNaN(dur);
    }


    async renderOffline(sourceBuffer, settingsOverride, hqOverride) {
      const s = settingsOverride || { ...this.audioSettings };
      const hq = hqOverride || { ...this.hqSettings };
      const useHq = this.hqEnabled;

      const speedFactor = (s.speedPitch !== 1.0 || s.pitch !== 0)
        ? s.speedPitch * Math.pow(2, s.pitch / 12)
        : s.speed;
      const outputLength = Math.ceil(sourceBuffer.length / Math.max(0.1, speedFactor));

      const offline = new OfflineAudioContext(
        sourceBuffer.numberOfChannels,
        outputLength,
        sourceBuffer.sampleRate
      );

      const src = offline.createBufferSource();
      src.buffer = sourceBuffer;
      src.playbackRate.value = speedFactor;

      const eqPreamp = offline.createGain();
      const offlinePeakBoost = this._computeEqPeakBoostDb(s);
      eqPreamp.gain.value = offlinePeakBoost > 0.1
        ? Math.max(0.12, Math.min(1.0, Math.pow(10, -(offlinePeakBoost + 0.5) / 20)))
        : 1.0;

      const eqL = offline.createBiquadFilter(); eqL.type = 'lowshelf'; eqL.frequency.value = 200; eqL.gain.value = Math.max(-12, Math.min(12, s.eq?.low || 0));
      const eqM = offline.createBiquadFilter(); eqM.type = 'peaking'; eqM.frequency.value = 1000; eqM.Q.value = 1.0; eqM.gain.value = Math.max(-12, Math.min(12, s.eq?.mid || 0));
      const eqH = offline.createBiquadFilter(); eqH.type = 'highshelf'; eqH.frequency.value = 4000; eqH.gain.value = Math.max(-12, Math.min(12, s.eq?.high || 0));
      eqPreamp.connect(eqL);
      eqL.connect(eqM); eqM.connect(eqH);

      let offlineEqTail = eqH;
      if (Array.isArray(s.eqBands)) {
        const freqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
        const bands = freqs.map((f, i) => {
          const filter = offline.createBiquadFilter();
          filter.type = 'peaking';
          filter.frequency.value = f;
          filter.Q.value = 1.414;
          filter.gain.value = Math.max(-12, Math.min(12, s.eqBands[i] || 0));
          return filter;
        });
        offlineEqTail.connect(bands[0]);
        for (let i = 0; i < bands.length - 1; i++) {
          bands[i].connect(bands[i + 1]);
        }
        offlineEqTail = bands[bands.length - 1];
      }

      if (useHq) {
        const comp = offline.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 10;
        comp.ratio.value = hq.engine === 'fyro1.1' ? 2.0 : 1.5;
        comp.attack.value = 0.01;
        comp.release.value = 0.1;

        const bass = offline.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 80;
        const baseBass = hq.engine === 'fyro1.1' ? 3.0 : 0;
        bass.gain.value = Math.max(-4, Math.min(4, baseBass + (hq.bass * 0.08)));

        const vocal = offline.createBiquadFilter();
        vocal.type = 'peaking';
        vocal.frequency.value = 2500;
        vocal.Q.value = 1.2;
        vocal.gain.value = Math.max(-4, Math.min(4, hq.vocal * 0.08));

        const air = offline.createBiquadFilter();
        air.type = 'highshelf';
        air.frequency.value = 9000;
        const baseAir = hq.engine === 'glyphs-7B' ? 2.5 : 0;
        air.gain.value = Math.max(-4, Math.min(4, baseAir + (hq.air * 0.08)));

        const sat = offline.createWaveShaper();
        sat.oversample = '4x';
        const satAmount = hq.engine === 'hqmusic-3' ? 0.5 : 0.2;
        sat.curve = this._makeHarmonicCurve(satAmount);

        const limiter = offline.createDynamicsCompressor();
        limiter.threshold.value = -1;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.005;
        limiter.release.value = 0.05;

        const master = offline.createGain();
        master.gain.value = s.volume;

        src.connect(comp);
        comp.connect(bass);
        bass.connect(vocal);
        vocal.connect(air);
        air.connect(sat);
        sat.connect(limiter);
        limiter.connect(eqPreamp);
        offlineEqTail.connect(master);
        master.connect(offline.destination);

      } else {
        const dry = offline.createGain();
        const distNode = offline.createWaveShaper();
        distNode.oversample = 'none';
        const distGain = offline.createGain();
        const delay = offline.createDelay(1.0);
        delay.delayTime.value = 0.3;
        const feedback = offline.createGain();
        feedback.gain.value = 0.35;
        const echoGain = offline.createGain();
        const conv = offline.createConvolver();
        conv.buffer = this._createReverbImpulse(offline);
        const revGain = offline.createGain();
        const master = offline.createGain();

        revGain.gain.value = s.reverb / 100;
        echoGain.gain.value = s.echo / 100;

        if (s.distortion > 0) {
          distNode.curve = this._makeDistortionCurve(s.distortion);
          distGain.gain.value = (s.distortion / 100) * 0.75;
          dry.gain.value = 1.0 - (s.distortion / 100) * 0.4;
        } else {
          distNode.curve = this._makeDistortionCurve(0);
          distGain.gain.value = 0.0;
          dry.gain.value = 1.0;
        }

        master.gain.value = s.volume;

        src.connect(eqPreamp);

        delay.connect(feedback);
        feedback.connect(delay);

        offlineEqTail.connect(dry);
        dry.connect(master);

        offlineEqTail.connect(distNode);
        distNode.connect(distGain);
        distGain.connect(master);

        offlineEqTail.connect(delay);
        delay.connect(echoGain);
        echoGain.connect(master);

        offlineEqTail.connect(conv);
        conv.connect(revGain);
        revGain.connect(master);

        master.connect(offline.destination);
      }

      src.start(0);
      return offline.startRendering();
    }

    audioBufferToWav(buffer) {
      const numChannels = buffer.numberOfChannels;
      const sampleRate = buffer.sampleRate;
      const bitDepth = 16;

      const channels = [];
      for (let i = 0; i < numChannels; i++) {
        channels.push(buffer.getChannelData(i));
      }

      const length = channels[0].length;
      const bytesPerSample = bitDepth / 8;
      const blockAlign = numChannels * bytesPerSample;
      const dataSize = length * blockAlign;
      const headerSize = 44;
      const totalSize = headerSize + dataSize;

      const arrayBuffer = new ArrayBuffer(totalSize);
      const view = new DataView(arrayBuffer);

      const writeString = (offset, str) => {
        for (let i = 0; i < str.length; i++) {
          view.setUint8(offset + i, str.charCodeAt(i));
        }
      };

      writeString(0, 'RIFF');
      view.setUint32(4, totalSize - 8, true);
      writeString(8, 'WAVE');

      writeString(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * blockAlign, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, bitDepth, true);

      writeString(36, 'data');
      view.setUint32(40, dataSize, true);

      let offset = 44;
      for (let i = 0; i < length; i++) {
        for (let ch = 0; ch < numChannels; ch++) {
          const sample = Math.max(-1, Math.min(1, channels[ch][i]));
          view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
          offset += 2;
        }
      }

      return new Blob([arrayBuffer], { type: 'audio/wav' });
    }
  }

  global.RiffAudioEngine = RiffAudioEngine;

})(typeof window !== 'undefined' ? window : globalThis);
