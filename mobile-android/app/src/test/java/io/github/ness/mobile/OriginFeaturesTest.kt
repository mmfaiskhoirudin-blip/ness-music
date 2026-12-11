package io.github.ness.mobile

import io.github.ness.mobile.data.AppUpdater
import io.github.ness.mobile.data.AudioStudioSettings
import io.github.ness.mobile.data.EqPreset
import io.github.ness.mobile.data.OriginGlassPreset
import io.github.ness.mobile.ui.components.WaveformGenerator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OriginFeaturesTest {

    @Test
    fun waveformGeneratorIsDeterministicAndBoundedAcrossTracks() {
        val sampleKeys = listOf(
            "Cl5Vkd4N03Q",
            "yt:E7kHvjvU6JY",
            "20zVdUxZdwg",
            "InterMood_Track_01",
            "After Dark::Mr.Kitty",
            ""
        )
        for (key in sampleKeys) {
            val barsA = WaveformGenerator.generateBars(key, 48)
            val barsB = WaveformGenerator.generateBars(key, 48)
            assertEquals(48, barsA.size)
            assertEquals(barsA, barsB)
            assertTrue("All bars for '$key' must be within [0.16f, 1.0f]", barsA.all { it in 0.16f..1.0f })
        }
        val diffA = WaveformGenerator.generateBars("track_alpha", 48)
        val diffB = WaveformGenerator.generateBars("track_beta", 48)
        assertFalse(diffA == diffB)
    }

    @Test
    fun originGlassAndEqStudioClampingBehaveAccurately() {
        assertEquals(OriginGlassPreset.SOFT, OriginGlassPreset.fromId("soft"))
        assertEquals(OriginGlassPreset.NATURAL, OriginGlassPreset.fromId("natural"))
        assertEquals(OriginGlassPreset.REAL, OriginGlassPreset.fromId("real"))
        assertEquals(OriginGlassPreset.NATURAL, OriginGlassPreset.fromId("missing"))

        assertTrue(OriginGlassPreset.REAL.specularPeak > OriginGlassPreset.SOFT.specularPeak)
        assertTrue(OriginGlassPreset.SOFT.blurDp > OriginGlassPreset.REAL.blurDp)

        assertEquals(EqPreset.BASS_PUNCH, EqPreset.fromId("bass"))
        assertEquals(EqPreset.FLAT, EqPreset.fromId("unknown_eq"))

        val flat = AudioStudioSettings()
        assertFalse(flat.isDspActive)
        assertEquals(listOf(0f, 0f, 0f, 0f, 0f), flat.effectiveBandsDb())

        val extremeCustom = AudioStudioSettings(
            eqPreset = EqPreset.CUSTOM,
            customBandsDb = listOf(22f, -19f, 3.5f, 0f, -10.5f),
            bassBoostPct = 45,
            clarityPct = 20,
            crossfadeSec = 4
        )
        assertTrue(extremeCustom.isDspActive)
        assertEquals(listOf(10f, -10f, 3.5f, 0f, -10f), extremeCustom.effectiveBandsDb())
    }

    @Test
    fun versionUpgradeFrom210To220IsDetected() {
        assertTrue(AppUpdater.isNewerSemver("2.2.0", "2.1.0"))
        assertFalse(AppUpdater.isNewerSemver("2.2.0", "2.2.0"))
    }
}
