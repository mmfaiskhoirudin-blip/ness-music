package io.github.ness.mobile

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
    fun parsePairUrlExtractsBaseUrlAndPairTokenAcrossEdgeCases() {
        val parsed = ProtocolParser.parsePairUrl("http://192.168.1.10:38480/remote?pair=a1b2c3d4e5f6789012345678")
        assertNotNull(parsed)
        assertEquals("http://192.168.1.10:38480", parsed!!.baseUrl)
        assertEquals("a1b2c3d4e5f6789012345678", parsed.pairToken)

        val defaultPort = ProtocolParser.parsePairUrl("http://10.0.0.5/remote?foo=1&pair=tok%2B123")
        assertNotNull(defaultPort)
        assertEquals("http://10.0.0.5:38480", defaultPort!!.baseUrl)
        assertEquals("tok+123", defaultPort.pairToken)

        val missingToken = ProtocolParser.parsePairUrl("http://192.168.0.2:38480/remote")
        assertNotNull(missingToken)
        assertEquals("", missingToken!!.pairToken)

        assertNull(ProtocolParser.parsePairUrl("not-a-url"))
        assertNull(ProtocolParser.parsePairUrl("ftp://192.168.1.10:38480/remote?pair=abc"))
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
            put("lyrics", JSONObject().apply {
                put("trackKey", "tulus-hhdj")
                put("hasSync", true)
                put("offsetSec", -0.25)
                put("timeScale", 0.85)
                put("lines", JSONArray().apply {
                    put(JSONObject().put("time", 0.0).put("text", "").put("isInstrumental", true).put("kind", "intro"))
                    put(JSONObject().put("time", 12.5).put("text", "Perjalanan membawamu"))
                })
            })
        }

        val snap = ProtocolParser.parseSnapshot(json, null, true)
        assertEquals("Hati-Hati di Jalan", snap.track?.title)
        assertEquals(2, snap.lyrics.lines.size)
        assertTrue(snap.lyrics.lines[0].isInstrumental)
        assertEquals("intro", snap.lyrics.lines[0].kind)
        assertEquals(0.85, snap.lyrics.timeScale, 0.0001)
        assertEquals(-0.25, snap.lyrics.offsetSec, 0.0001)
        assertTrue(snap.isOwnedByThisPhone("rem_abc123"))
        assertFalse(snap.isOwnedByThisPhone("rem_other"))
        assertFalse(snap.isOwnedByThisPhone(""))

        // Partial patch omitting audioOwnerClientId preserves phone audio ownership
        val posPatch = JSONObject().apply {
            put("rev", 13)
            put("positionMs", 45000)
        }
        val afterPosPatch = ProtocolParser.parseSnapshot(posPatch, snap, false)
        assertTrue(afterPosPatch.isOwnedByThisPhone("rem_abc123"))
        assertEquals("Pixel 8", afterPosPatch.audioOwnerClientName)
        assertEquals(45000L, afterPosPatch.positionMs)

        // Explicit handoff to Desktop clears phone audio ownership while keeping lyrics
        val patch = JSONObject().apply {
            put("rev", 14)
            put("activeTarget", "desktop")
            put("audioOwnerClientId", JSONObject.NULL)
            put("audioOwnerClientName", JSONObject.NULL)
            put("isPlaying", false)
        }
        val afterPatch = ProtocolParser.parseSnapshot(patch, afterPosPatch, false)
        assertEquals(2, afterPatch.lyrics.lines.size)
        assertFalse(afterPatch.isOwnedByThisPhone("rem_abc123"))
        assertNull(afterPatch.audioOwnerClientId)
        assertEquals("", afterPatch.audioOwnerClientName)
        assertEquals("desktop", afterPatch.activeTarget)
        assertFalse(afterPatch.isPlaying)
    }

    @Test
    fun parseSnapshotPreservesAndClearsCastDeviceAcrossPatches() {
        val castSnapJson = JSONObject().apply {
            put("rev", 20)
            put("activeTarget", "cast")
            put("castDevice", JSONObject().apply {
                put("id", "cast_living_tv")
                put("name", "Android TV Ruang Tamu")
                put("protocol", "chromecast")
            })
            put("isPlaying", true)
            put("positionMs", 10000)
            put("durationMs", 200000)
        }
        val castSnap = ProtocolParser.parseSnapshot(castSnapJson, null, true)
        assertEquals("cast", castSnap.activeTarget)
        assertEquals("cast_living_tv", castSnap.castDevice?.id)
        assertEquals("Android TV Ruang Tamu", castSnap.castDevice?.name)

        // Partial volume patch omits castDevice — must keep active TV device intact
        val volPatch = JSONObject().put("rev", 21).put("volume", 0.5)
        val afterVol = ProtocolParser.parseSnapshot(volPatch, castSnap, false)
        assertEquals("cast_living_tv", afterVol.castDevice?.id)
        assertEquals(0.5f, afterVol.volume, 0.001f)

        // Switching back to desktop sends castDevice: null — must clear castDevice
        val stopCastPatch = JSONObject()
            .put("rev", 22)
            .put("activeTarget", "desktop")
            .put("castDevice", JSONObject.NULL)
        val afterStop = ProtocolParser.parseSnapshot(stopCastPatch, afterVol, false)
        assertNull(afterStop.castDevice)
        assertEquals("desktop", afterStop.activeTarget)
    }

    @Test
    fun livePositionInterpolationClampsWithinDurationAndRespectsPause() {
        val snapPlaying = ProtocolParser.parseSnapshot(
            JSONObject()
                .put("isPlaying", true)
                .put("positionMs", 10000)
                .put("durationMs", 15000)
                .put("playbackRate", 1.25),
            null,
            true
        )
        val advanced = snapPlaying.livePositionMs(snapPlaying.syncedAtLocalMs + 2000L)
        assertEquals(12500L, advanced)
        val clamped = snapPlaying.livePositionMs(snapPlaying.syncedAtLocalMs + 10000L)
        assertEquals(15000L, clamped)

        val snapPaused = snapPlaying.copy(isPlaying = false, positionMs = 11000L)
        assertEquals(11000L, snapPaused.livePositionMs(snapPaused.syncedAtLocalMs + 9000L))
    }

    @Test
    fun parsePlaylistsDetailSearchResultsAndTvDevicesHandleValidAndMalformedItems() {
        val listJson = JSONObject().put(
            "playlists",
            JSONArray()
                .put(
                    JSONObject()
                        .put("id", "pl_intermood")
                        .put("name", "InterMood")
                        .put("cover", "https://example.com/art.jpg")
                        .put("trackCount", 188)
                )
                .put(
                    JSONObject()
                        .put("id", "pl_night")
                        .put("name", "Night Drive")
                        .put("cover", "")
                        .put("trackCount", 24)
                )
        )
        val summaries = ProtocolParser.parsePlaylists(listJson)
        assertEquals(2, summaries.size)
        assertEquals("InterMood", summaries[0].name)
        assertEquals(188, summaries[0].trackCount)

        val detailJson = JSONObject().put(
            "playlist",
            JSONObject()
                .put("id", "pl_intermood")
                .put("name", "InterMood")
                .put("cover", "https://example.com/art.jpg")
                .put(
                    "tracks",
                    JSONArray()
                        .put(JSONObject().put("id", "t1").put("title", "After Dark").put("artist", "Mr.Kitty").put("duration", 259))
                        .put(JSONObject().put("id", "bad_empty_title").put("title", "   "))
                        .put(JSONObject().put("id", "t2").put("title", "Glimpse of Us").put("artist", "Joji").put("duration", 233))
                )
        )
        val detail = ProtocolParser.parsePlaylistDetail(detailJson)
        assertNotNull(detail)
        assertEquals(2, detail!!.tracks.size)
        assertEquals("After Dark", detail.tracks[0].title)
        assertEquals("Joji", detail.tracks[1].artist)

        val searchJson = JSONObject().put(
            "tracks",
            JSONArray()
                .put(JSONObject().put("canonicalId", "sp:1").put("id", "1").put("title", "Die With A Smile").put("artist", "Lady Gaga, Bruno Mars").put("platform", "spotify").put("duration", 251))
                .put(JSONObject().put("canonicalId", "sc:2").put("id", "2").put("title", "Nightcall (Slowed)").put("artist", "Kavinsky").put("platform", "soundcloud").put("duration", 280))
        )
        val searchResults = ProtocolParser.parseSearchResults(searchJson)
        assertEquals(2, searchResults.size)
        assertEquals("spotify", searchResults[0].platform)
        assertEquals("soundcloud", searchResults[1].platform)

        val tvJson = JSONObject().put(
            "devices",
            JSONArray()
                .put(JSONObject().put("id", "cc1").put("name", "Google TV").put("protocol", "chromecast"))
                .put(JSONObject().put("id", "").put("name", "Invalid No ID"))
                .put(JSONObject().put("id", "dlna1").put("name", "Samsung Smart TV").put("protocol", "dlna"))
        )
        val tvs = ProtocolParser.parseTvDevices(tvJson)
        assertEquals(2, tvs.size)
        assertEquals("chromecast", tvs[0].protocol)
        assertEquals("dlna", tvs[1].protocol)
    }
}
