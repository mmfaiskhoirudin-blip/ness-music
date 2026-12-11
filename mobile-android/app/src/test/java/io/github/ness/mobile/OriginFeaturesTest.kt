package io.github.ness.mobile

import io.github.ness.mobile.data.AppUpdater
import io.github.ness.mobile.data.AudioStudioSettings
import io.github.ness.mobile.data.EqPreset
import io.github.ness.mobile.data.OriginGlassPreset
import io.github.ness.mobile.data.UpdateCheckOutcome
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
        assertTrue(AppUpdater.isNewerSemver("2.3.0", "2.2.0"))
        assertFalse(AppUpdater.isNewerSemver("2.2.0", "2.2.0"))
    }

    @Test
    fun parseLatestReleaseSelectsHighestSemverAssetAndExtractsSha256() {
        val sampleDigest = "516ef9c5ae1c189e134616a00b550d68bba9b76eab7483cfcfc3bedb1e78e6ec"
        val json = """
            [
              {
                "draft": false,
                "html_url": "https://github.com/mmfaiskhoirudin-blip/ness-music/releases/tag/v1.5.0",
                "body": "## Update\n- Tambah auto updater native\n- Fix kaca OriginOS 7",
                "assets": [
                  {
                    "name": "NESS-Mobile-v2.1.0.apk",
                    "size": 4424964,
                    "browser_download_url": "https://example.com/2.1.0.apk"
                  },
                  {
                    "name": "NESS-Mobile-v2.3.0.apk",
                    "size": 4510000,
                    "digest": "sha256:$sampleDigest",
                    "browser_download_url": "https://example.com/2.3.0.apk"
                  },
                  {
                    "name": "NESS-Mobile-v2.2.0.apk",
                    "size": 4482429,
                    "browser_download_url": "https://example.com/2.2.0.apk"
                  }
                ]
              }
            ]
        """.trimIndent()

        val found = AppUpdater.parseLatestReleaseFromJson(json, "2.1.0")
        assertTrue(found is UpdateCheckOutcome.UpdateAvailable)
        val info = (found as UpdateCheckOutcome.UpdateAvailable).info
        assertEquals("2.3.0", info.latestVersion)
        assertEquals("https://example.com/2.3.0.apk", info.apkDownloadUrl)
        assertEquals(4510000L, info.sizeBytes)
        assertEquals(sampleDigest, info.sha256Hex)
        assertTrue(info.releaseNotes.contains("Tambah auto updater native"))

        val same = AppUpdater.parseLatestReleaseFromJson(json, "2.3.0")
        assertTrue(same is UpdateCheckOutcome.UpToDate)
    }
}
