package io.github.ness.mobile

import io.github.ness.mobile.data.AppUpdater
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.ProtocolParser
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolParserTest {

    @Test
    fun parsePairUrlAndCloudConfigLinksAcrossFormats() {
        val parsed = ProtocolParser.parsePairUrl("http://192.168.1.10:38480/remote?pair=a1b2c3d4e5f6789012345678")
        assertNotNull(parsed)
        assertEquals("http://192.168.1.10:38480", parsed!!.baseUrl)
        assertEquals("a1b2c3d4e5f6789012345678", parsed.pairToken)

        val key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test_anon_key_12345"
        val cloudLink = ProtocolParser.parseCloudConfigLink(
            "ness://cloud?sbUrl=https%3A%2F%2Fdemo.supabase.co&sbKey=$key"
        )
        assertNotNull(cloudLink)
        assertEquals("https://demo.supabase.co", cloudLink!!.supabaseUrl)
        assertEquals(key, cloudLink.supabaseAnonKey)

        val jsonLink = ProtocolParser.parseCloudConfigLink(
            """{"supabaseUrl":"demo2.supabase.co/","supabaseAnonKey":"$key"}"""
        )
        assertNotNull(jsonLink)
        assertEquals("https://demo2.supabase.co", jsonLink!!.supabaseUrl)

        assertNull(ProtocolParser.parseCloudConfigLink("invalid"))
        assertEquals("", ProtocolParser.normalizeSupabaseUrl("https://"))
    }

    @Test
    fun normalizeManualBaseUrlHandlesBareIpCustomPortHttpsAndInvalidInputs() {
        assertEquals("http://192.168.1.10:38480", ProtocolParser.normalizeManualBaseUrl("192.168.1.10"))
        assertEquals("http://192.168.1.10:39000", ProtocolParser.normalizeManualBaseUrl("http://192.168.1.10:39000/"))
        assertEquals("https://ness.local:4443", ProtocolParser.normalizeManualBaseUrl("https://ness.local:4443/"))
        assertEquals("http://192.168.100.55:38480", ProtocolParser.normalizeManualBaseUrl("  192.168.100.55/  "))
        assertEquals("", ProtocolParser.normalizeManualBaseUrl("   "))
        assertEquals("", ProtocolParser.normalizeManualBaseUrl("http://"))
    }

    @Test
    fun cleanTitleAndParseLrcLyricsProduceAccurateTimestampsAndIntroMarker() {
        assertEquals(
            "After Dark",
            ProtocolParser.cleanTitleForLyrics("After Dark (Official Music Video) [Slowed + Reverb]")
        )
        assertEquals(
            "Die With A Smile",
            ProtocolParser.cleanTitleForLyrics("Die With A Smile (Lyrics) ft. Bruno Mars")
        )

        val lrc = """
            [00:12.50]Perjalanan membawamu
            [00:18.25]Bertemu denganku
            [00:25.00]
            [00:31.500]Ku bertemu kamu
        """.trimIndent()
        val lines = ProtocolParser.parseLrcToLines(lrc)
        assertEquals(5, lines.size)
        assertTrue(lines[0].isInstrumental)
        assertEquals("intro", lines[0].kind)
        assertEquals(12.5, lines[1].timeSec, 0.001)
        assertEquals("Perjalanan membawamu", lines[1].text)
        assertTrue(lines[3].isInstrumental)
        assertEquals(31.5, lines[4].timeSec, 0.001)
    }

    @Test
    fun durationParsingVideoIdExtractionAndAudioFxPresetsWork() {
        assertEquals(242.0, ProtocolParser.parseDurationTextToSec("4:02"), 0.01)
        assertEquals(3665.0, ProtocolParser.parseDurationTextToSec("1:01:05"), 0.01)
        assertEquals(0.0, ProtocolParser.parseDurationTextToSec("invalid"), 0.01)

        val t1 = CanonicalTrack("yt:E7kHvjvU6JY", "E7kHvjvU6JY", "Hati-Hati di Jalan", "Tulus")
        assertEquals("E7kHvjvU6JY", t1.bestVideoId)

        val t2 = CanonicalTrack(
            "sp:123",
            "sp:123",
            "After Dark",
            "Mr.Kitty",
            url = "https://music.youtube.com/watch?v=Cl5Vkd4N03Q"
        )
        assertEquals("Cl5Vkd4N03Q", t2.bestVideoId)

        assertEquals(AudioFxPreset.SLOWED, AudioFxPreset.fromId("slowed"))
        assertEquals(AudioFxPreset.NORMAL, AudioFxPreset.fromId("unknown"))

        assertTrue(AppUpdater.isNewerSemver("2.2.0", "2.1.0"))
        assertTrue(AppUpdater.isNewerSemver("3.0.0", "2.9.9"))
        assertFalse(AppUpdater.isNewerSemver("2.1.0", "2.1.0"))
        assertFalse(AppUpdater.isNewerSemver("2.0.0", "2.1.0"))
    }

    @Test
    fun parseCloudPlaybackStateAndInterpolateLivePositionCorrectly() {
        val now = 1_700_000_000_000L
        val json = JSONObject().apply {
            put("active_device_id", "win_desktop_01")
            put("active_device_name", "DESKTOP-F7BSF17")
            put("active_device_type", "desktop")
            put("is_playing", true)
            put("position_ms", 30000L)
            put("duration_ms", 180000L)
            put("playback_rate", 1.0)
            put("volume", 0.72)
            put("updated_at", now)
            put("track_json", JSONObject().apply {
                put("id", "20zVdUxZdwg")
                put("canonicalId", "yt:20zVdUxZdwg")
                put("title", "Glimpse of Us")
                put("artist", "Joji")
                put("duration", 233)
            })
        }
        val state = ProtocolParser.parseCloudPlaybackState(json)
        assertNotNull(state)
        assertEquals("win_desktop_01", state!!.activeDeviceId)
        assertEquals("Glimpse of Us", state.track?.title)
        assertEquals(35000L, state.livePositionMs(now + 5000L))
        assertEquals(180000L, state.livePositionMs(now + 999_000L))
    }

    @Test
    fun parseSnapshotAndExclusiveOwnershipHandlesPhonePatchAndDesktopHandoff() {
        val json = JSONObject().apply {
            put("rev", 12)
            put("streamRev", 3)
            put("desktopName", "DESKTOP-NESS")
            put("activeTarget", "phone")
            put("audioOwnerClientId", "rem_abc123")
            put("audioOwnerClientName", "Pixel 8")
            put("hasAudioStream", true)
            put("isPlaying", true)
            put("positionMs", 42000)
            put("durationMs", 242000)
            put("volume", 0.75)
            put("track", JSONObject().apply {
                put("canonicalId", "yt:123")
                put("id", "123")
                put("title", "Hati-Hati di Jalan")
                put("artist", "Tulus")
                put("duration", 242)
            })
        }

        val snap = ProtocolParser.parseSnapshot(json, null, true)
        assertTrue(snap.isOwnedByThisPhone("rem_abc123"))
        val posPatch = JSONObject().put("rev", 13).put("positionMs", 45000)
        val afterPos = ProtocolParser.parseSnapshot(posPatch, snap, false)
        assertTrue(afterPos.isOwnedByThisPhone("rem_abc123"))

        val stopPatch = JSONObject()
            .put("rev", 14)
            .put("activeTarget", "desktop")
            .put("audioOwnerClientId", JSONObject.NULL)
            .put("isPlaying", false)
        val afterStop = ProtocolParser.parseSnapshot(stopPatch, afterPos, false)
        assertFalse(afterStop.isOwnedByThisPhone("rem_abc123"))
        assertEquals("desktop", afterStop.activeTarget)
    }

    @Test
    fun parseLocalPlaylistFromSupabaseRowPreservesInterMoodTracks() {
        val row = JSONObject().apply {
            put("id", "pl_intermood")
            put("name", "InterMood")
            put("cover", "https://example.com/cover.jpg")
            put("updated_at", 1_750_000_000_000L)
            put("tracks_json", JSONArray().apply {
                put(JSONObject().put("id", "Cl5Vkd4N03Q").put("title", "After Dark").put("artist", "Mr.Kitty").put("duration", 259))
                put(JSONObject().put("id", "_BJpBN9ZReQ").put("title", "Evaluasi").put("artist", "Hindia").put("duration", 195))
            })
        }
        val pl = ProtocolParser.parseLocalPlaylist(row)
        assertNotNull(pl)
        assertEquals("InterMood", pl!!.name)
        assertEquals(2, pl.tracks.size)
        assertEquals("Hindia", pl.tracks[1].artist)
    }
}
