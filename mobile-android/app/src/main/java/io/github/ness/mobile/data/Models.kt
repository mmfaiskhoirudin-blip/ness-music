package io.github.ness.mobile.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

data class DiscoveredDesktop(
    val id: String,
    val name: String,
    val host: String,
    val port: Int
) {
    val baseUrl: String get() = "http://$host:$port"
}

data class CanonicalTrack(
    val canonicalId: String,
    val id: String,
    val title: String,
    val artist: String,
    val album: String = "",
    val durationSec: Double = 0.0,
    val platform: String = "ytmusic",
    val thumbnail: String = "",
    val url: String = "",
    val queueIndex: Int = -1
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("canonicalId", canonicalId)
        put("id", id)
        put("title", title)
        put("artist", artist)
        if (album.isNotEmpty()) put("album", album)
        put("duration", durationSec)
        put("platform", platform)
        if (thumbnail.isNotEmpty()) put("thumbnail", thumbnail)
        if (url.isNotEmpty()) put("url", url)
    }
}

data class LyricLine(
    val timeSec: Double,
    val text: String,
    val isInstrumental: Boolean = false,
    val kind: String = ""
)

data class RemoteLyrics(
    val trackKey: String = "",
    val hasSync: Boolean = false,
    val provider: String = "",
    val offsetSec: Double = 0.0,
    val timeScale: Double = 1.0,
    val lines: List<LyricLine> = emptyList()
)

data class PlaylistSummary(
    val id: String,
    val name: String,
    val cover: String,
    val trackCount: Int
)

data class PlaylistDetail(
    val id: String,
    val name: String,
    val cover: String,
    val tracks: List<CanonicalTrack>
)

data class TvDevice(
    val id: String,
    val name: String,
    val protocol: String
)

data class PlaybackSnapshot(
    val rev: Long = 0,
    val leaseEpoch: Long = 0,
    val streamRev: Int = 0,
    val desktopName: String = "NESS Desktop",
    val activeTarget: String = "desktop", // "desktop" | "cast" | "phone"
    val audioOwnerClientId: String? = null,
    val audioOwnerClientName: String = "",
    val hasAudioStream: Boolean = false,
    val castDevice: TvDevice? = null,
    val track: CanonicalTrack? = null,
    val isPlaying: Boolean = false,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val playbackRate: Double = 1.0,
    val syncedAtLocalMs: Long = System.currentTimeMillis(),
    val volume: Float = 0.85f,
    val muted: Boolean = false,
    val shuffle: Boolean = false,
    val repeat: String = "off",
    val liked: Boolean = false,
    val queue: List<CanonicalTrack> = emptyList(),
    val queueIndex: Int = 0,
    val lyrics: RemoteLyrics = RemoteLyrics()
) {
    fun livePositionMs(nowMs: Long = System.currentTimeMillis()): Long {
        if (!isPlaying) return positionMs.coerceAtLeast(0L)
        val elapsed = ((nowMs - syncedAtLocalMs).coerceAtLeast(0L) * playbackRate).toLong()
        val cur = positionMs + elapsed
        return if (durationMs > 0L) cur.coerceIn(0L, durationMs) else cur.coerceAtLeast(0L)
    }

    fun isOwnedByThisPhone(selfClientId: String): Boolean {
        return activeTarget == "phone" && selfClientId.isNotEmpty() && audioOwnerClientId == selfClientId
    }
}

enum class ConnectionStatus {
    DISCONNECTED,
    CONNECTING,
    LIVE,
    RECONNECTING,
    UNAUTHORIZED
}

data class ParsedPairLink(
    val baseUrl: String,
    val pairToken: String
)

object ProtocolParser {

    fun parsePairUrl(rawInput: String): ParsedPairLink? {
        val trimmed = rawInput.trim()
        if (!trimmed.startsWith("http://", ignoreCase = true) && !trimmed.startsWith("https://", ignoreCase = true)) {
            return null
        }
        return try {
            val uri = URI(trimmed)
            val host = uri.host ?: return null
            val port = if (uri.port > 0) uri.port else 38480
            val base = "${uri.scheme}://$host:$port"
            val query = uri.rawQuery ?: ""
            var token = ""
            for (part in query.split("&")) {
                val eq = part.indexOf('=')
                if (eq > 0) {
                    val k = part.substring(0, eq)
                    val v = URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8.name())
                    if (k == "pair" && v.isNotBlank()) token = v
                }
            }
            ParsedPairLink(baseUrl = base, pairToken = token)
        } catch (_: Throwable) {
            null
        }
    }

    fun normalizeManualBaseUrl(rawHost: String): String {
        val trimmed = rawHost.trim()
        if (trimmed.isEmpty()) return ""
        val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            trimmed
        } else {
            "http://$trimmed"
        }
        return try {
            val uri = URI(withScheme)
            val scheme = uri.scheme?.lowercase() ?: return ""
            if (scheme != "http" && scheme != "https") return ""
            val host = uri.host?.trim()?.takeIf { it.isNotEmpty() } ?: return ""
            val port = if (uri.port > 0) uri.port else 38480
            "$scheme://$host:$port"
        } catch (_: Throwable) {
            ""
        }
    }

    fun parseTrack(obj: JSONObject?): CanonicalTrack? {
        if (obj == null) return null
        val title = obj.optString("title", "").trim()
        if (title.isEmpty()) return null
        val id = obj.optString("id", "").ifEmpty { obj.optString("canonicalId", title) }
        val canonicalId = obj.optString("canonicalId", id)
        return CanonicalTrack(
            canonicalId = canonicalId,
            id = id,
            title = title,
            artist = obj.optString("artist", ""),
            album = obj.optString("album", ""),
            durationSec = obj.optDouble("duration", 0.0).let { if (it.isNaN()) 0.0 else it },
            platform = obj.optString("platform", "ytmusic"),
            thumbnail = obj.optString("thumbnail", ""),
            url = obj.optString("url", ""),
            queueIndex = obj.optInt("queueIndex", -1)
        )
    }

    fun parseLyrics(obj: JSONObject?): RemoteLyrics {
        if (obj == null) return RemoteLyrics()
        val arr = obj.optJSONArray("lines") ?: JSONArray()
        val lines = ArrayList<LyricLine>(arr.length())
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            lines.add(
                LyricLine(
                    timeSec = item.optDouble("time", 0.0).let { if (it.isNaN()) 0.0 else it },
                    text = item.optString("text", ""),
                    isInstrumental = item.optBoolean("isInstrumental", false),
                    kind = item.optString("kind", "")
                )
            )
        }
        return RemoteLyrics(
            trackKey = obj.optString("trackKey", ""),
            hasSync = obj.optBoolean("hasSync", false),
            provider = obj.optString("provider", ""),
            offsetSec = obj.optDouble("offsetSec", 0.0).let { if (it.isNaN()) 0.0 else it },
            timeScale = obj.optDouble("timeScale", 1.0).let { if (it.isNaN() || it <= 0.0) 1.0 else it },
            lines = lines
        )
    }

    fun parseSnapshot(obj: JSONObject, prev: PlaybackSnapshot? = null, isFull: Boolean = true): PlaybackSnapshot {
        val castDev = if (obj.has("castDevice")) {
            val castObj = obj.optJSONObject("castDevice")
            if (castObj != null && castObj.optString("id").isNotEmpty()) {
                TvDevice(
                    id = castObj.optString("id"),
                    name = castObj.optString("name", "Smart TV"),
                    protocol = castObj.optString("protocol", "cast")
                )
            } else null
        } else if (!isFull && prev != null) {
            prev.castDevice
        } else null

        val track = if (obj.has("track")) parseTrack(obj.optJSONObject("track")) else prev?.track

        val queue = if (obj.has("queue") && !obj.isNull("queue")) {
            val qArr = obj.optJSONArray("queue") ?: JSONArray()
            buildList(qArr.length()) {
                for (i in 0 until qArr.length()) {
                    parseTrack(qArr.optJSONObject(i))?.let { add(it) }
                }
            }
        } else if (!isFull && prev != null) {
            prev.queue
        } else {
            emptyList()
        }

        val lyrics = if (obj.has("lyrics") && !obj.isNull("lyrics")) {
            parseLyrics(obj.optJSONObject("lyrics"))
        } else if (!isFull && prev != null) {
            prev.lyrics
        } else {
            RemoteLyrics()
        }

        val ownerId = if (obj.has("audioOwnerClientId")) {
            if (obj.isNull("audioOwnerClientId")) null
            else obj.optString("audioOwnerClientId", "").let { if (it.isEmpty() || it == "null") null else it }
        } else if (!isFull && prev != null) {
            prev.audioOwnerClientId
        } else null

        val ownerName = if (obj.has("audioOwnerClientName")) {
            if (obj.isNull("audioOwnerClientName")) ""
            else obj.optString("audioOwnerClientName", "").let { if (it == "null") "" else it }
        } else if (!isFull && prev != null) {
            prev.audioOwnerClientName
        } else ""

        return PlaybackSnapshot(
            rev = obj.optLong("rev", prev?.rev ?: 0L),
            leaseEpoch = obj.optLong("leaseEpoch", prev?.leaseEpoch ?: 0L),
            streamRev = obj.optInt("streamRev", prev?.streamRev ?: 0),
            desktopName = obj.optString("desktopName", prev?.desktopName ?: "NESS Desktop"),
            activeTarget = obj.optString("activeTarget", prev?.activeTarget ?: "desktop"),
            audioOwnerClientId = ownerId,
            audioOwnerClientName = ownerName,
            hasAudioStream = obj.optBoolean("hasAudioStream", prev?.hasAudioStream ?: false),
            castDevice = castDev,
            track = track,
            isPlaying = obj.optBoolean("isPlaying", prev?.isPlaying ?: false),
            positionMs = obj.optLong("positionMs", prev?.positionMs ?: 0L).coerceAtLeast(0L),
            durationMs = obj.optLong("durationMs", prev?.durationMs ?: 0L).coerceAtLeast(0L),
            playbackRate = obj.optDouble("playbackRate", prev?.playbackRate ?: 1.0).let { if (it.isNaN() || it <= 0.0) 1.0 else it },
            syncedAtLocalMs = System.currentTimeMillis(),
            volume = obj.optDouble("volume", (prev?.volume ?: 0.85f).toDouble()).toFloat().coerceIn(0f, 1f),
            muted = obj.optBoolean("muted", prev?.muted ?: false),
            shuffle = obj.optBoolean("shuffle", prev?.shuffle ?: false),
            repeat = obj.optString("repeat", prev?.repeat ?: "off"),
            liked = obj.optBoolean("liked", prev?.liked ?: false),
            queue = queue,
            queueIndex = obj.optInt("queueIndex", prev?.queueIndex ?: 0),
            lyrics = lyrics
        )
    }

    fun parsePlaylists(json: JSONObject): List<PlaylistSummary> {
        val arr = json.optJSONArray("playlists") ?: return emptyList()
        return buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                val p = arr.optJSONObject(i) ?: continue
                add(
                    PlaylistSummary(
                        id = p.optString("id", "pl_$i"),
                        name = p.optString("name", "Playlist"),
                        cover = p.optString("cover", ""),
                        trackCount = p.optInt("trackCount", 0)
                    )
                )
            }
        }
    }

    fun parsePlaylistDetail(json: JSONObject): PlaylistDetail? {
        val p = json.optJSONObject("playlist") ?: return null
        val arr = p.optJSONArray("tracks") ?: JSONArray()
        val tracks = buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                parseTrack(arr.optJSONObject(i))?.let { add(it) }
            }
        }
        return PlaylistDetail(
            id = p.optString("id", ""),
            name = p.optString("name", "Playlist"),
            cover = p.optString("cover", ""),
            tracks = tracks
        )
    }

    fun parseSearchResults(json: JSONObject): List<CanonicalTrack> {
        val arr = json.optJSONArray("tracks") ?: return emptyList()
        return buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                parseTrack(arr.optJSONObject(i))?.let { add(it) }
            }
        }
    }

    fun parseTvDevices(json: JSONObject): List<TvDevice> {
        val arr = json.optJSONArray("devices") ?: return emptyList()
        return buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                val d = arr.optJSONObject(i) ?: continue
                val id = d.optString("id", "")
                if (id.isNotEmpty()) {
                    add(
                        TvDevice(
                            id = id,
                            name = d.optString("name", "Smart TV"),
                            protocol = d.optString("protocol", "cast")
                        )
                    )
                }
            }
        }
    }
}
