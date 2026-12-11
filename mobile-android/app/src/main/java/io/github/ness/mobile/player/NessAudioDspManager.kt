package io.github.ness.mobile.player

import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import io.github.ness.mobile.data.AudioStudioSettings
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Hardware Android Audio Studio DSP Engine (`Equalizer`, `BassBoost`, `LoudnessEnhancer`)
 * bound safely to Media3 ExoPlayer's `audioSessionId`.
 * Modules are only enabled when actively tuned so flat playback stays bit-transparent & zero-overhead.
 */
@UnstableApi
class NessAudioDspManager {
    private var attachedSessionId: Int = 0
    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentSettings: AudioStudioSettings = AudioStudioSettings()

    @Synchronized
    fun attachSession(sessionId: Int, settings: AudioStudioSettings = currentSettings) {
        currentSettings = settings
        if (sessionId <= 0 || sessionId == C.AUDIO_SESSION_ID_UNSET) return
        if (attachedSessionId != sessionId) {
            release()
            attachedSessionId = sessionId
            equalizer = runCatching { Equalizer(0, sessionId) }.getOrNull()
            bassBoost = runCatching { BassBoost(0, sessionId) }.getOrNull()
            loudnessEnhancer = runCatching { LoudnessEnhancer(sessionId) }.getOrNull()
        }
        applySettings(settings)
    }

    @Synchronized
    fun applySettings(settings: AudioStudioSettings) {
        currentSettings = settings

        // 1. 5-Band Parametric Mapping (-10..+10 dB -> hardware millibels)
        equalizer?.let { eq ->
            runCatching {
                val bandsDb = settings.effectiveBandsDb()
                val eqActive = bandsDb.any { abs(it) >= 0.25f }
                val numBands = eq.numberOfBands.toInt()
                val range = eq.bandLevelRange
                val minMb = range.getOrElse(0) { (-1500).toShort() }.toFloat()
                val maxMb = range.getOrElse(1) { 1500.toShort() }.toFloat()
                if (numBands > 0) {
                    val denom = (numBands - 1).coerceAtLeast(1).toFloat()
                    for (b in 0 until numBands) {
                        val pos = (b / denom) * 4f
                        val loIdx = pos.toInt().coerceIn(0, 4)
                        val hiIdx = (loIdx + 1).coerceIn(0, 4)
                        val frac = pos - loIdx
                        val gainDb = bandsDb[loIdx] * (1f - frac) + bandsDb[hiIdx] * frac
                        val targetMb = (gainDb * 100f).coerceIn(minMb, maxMb).roundToInt().toShort()
                        eq.setBandLevel(b.toShort(), targetMb)
                    }
                }
                eq.enabled = eqActive
            }
        }

        // 2. Bass Boost (0..100% -> 0..1000)
        bassBoost?.let { bb ->
            runCatching {
                val pct = settings.bassBoostPct.coerceIn(0, 100)
                if (bb.strengthSupported && pct > 0) {
                    bb.setStrength((pct * 10).coerceIn(0, 1000).toShort())
                }
                bb.enabled = pct > 0 && bb.strengthSupported
            }
        }

        // 3. Clarity / Loudness Enhancer (0..100% -> 0..550 mB safe headroom)
        loudnessEnhancer?.let { le ->
            runCatching {
                val pct = settings.clarityPct.coerceIn(0, 100)
                val targetGainMb = ((pct / 100f) * 550f).roundToInt().coerceIn(0, 550)
                if (pct > 0) le.setTargetGain(targetGainMb)
                le.enabled = pct > 0
            }
        }
    }

    @Synchronized
    fun release() {
        runCatching { equalizer?.release() }
        runCatching { bassBoost?.release() }
        runCatching { loudnessEnhancer?.release() }
        equalizer = null
        bassBoost = null
        loudnessEnhancer = null
        attachedSessionId = 0
    }
}
