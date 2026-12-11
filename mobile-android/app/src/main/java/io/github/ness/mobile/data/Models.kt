package io.github.ness.mobile.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.Locale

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
    val stableKey: String
        get() = when {
            id.length == 11 && !id.contains(":") -> id
            canonicalId.isNotBlank() -> canonicalId
            else -> "${title.lowercase(Locale.ROOT)}::${artist.lowercase(Locale.ROOT)}"
        }

    val bestVideoId: String?
        get() {
            val clean = id.trim()
            if (clean.matches(YT_ID_REGEX)) return clean
            val fromCanon = canonicalId.substringAfterLast(":").trim()
            if (fromCanon.matches(YT_ID_REGEX)) return fromCanon
            val m = YT_URL_ID_REGEX.find(url)
            if (m != null) return m.groupValues[1]
            return null
        }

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

    companion object {
        private val YT_ID_REGEX = Regex("^[A-Za-z0-9_-]{11}$")
        private val YT_URL_ID_REGEX = Regex("(?:v=|youtu\\.be/|/embed/)([A-Za-z0-9_-]{11})")
    }
}

data class HomeShelf(
    val id: String,
    val title: String,
    val subtitle: String = "",
    val tracks: List<CanonicalTrack>
)

data class LocalPlaylist(
    val id: String,
    val name: String,
    val cover: String = "",
    val tracks: List<CanonicalTrack> = emptyList(),
    val updatedAtMs: Long = System.currentTimeMillis()
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("cover", cover.ifBlank { tracks.firstOrNull()?.thumbnail.orEmpty() })
        put("updatedAtMs", updatedAtMs)
        put("tracks", JSONArray().apply { tracks.forEach { put(it.toJson()) } })
    }
}

enum class OriginGlassPreset(
    val id: String,
    val label: String,
    val subtitle: String,
    val blurDp: Float,
    val tintAlpha: Float,
    val specularPeak: Float,
    val bevelAlpha: Float
) {
    SOFT("soft", "Halus", "Frosted satin lembut", 32f, 0.68f, 0.34f, 0.10f),
    NATURAL("natural", "Natural", "Refraksi & kilau seimbang", 24f, 0.54f, 0.52f, 0.16f),
    REAL("real", "Kristal", "Kaca optik Origin 7 tajam", 16f, 0.38f, 0.70f, 0.23f);

    companion object {
        fun fromId(raw: String?): OriginGlassPreset =
            entries.firstOrNull { it.id == raw } ?: NATURAL
    }
}

enum class EqPreset(
    val id: String,
    val label: String,
    val bandGainsDb: List<Float>
) {
    FLAT("flat", "Natural", listOf(0f, 0f, 0f, 0f, 0f)),
    BASS_PUNCH("bass", "Bass Dalam", listOf(5.5f, 3.5f, -0.5f, 1.0f, 1.5f)),
    VOCAL_CLEAR("vocal", "Vokal Jernih", listOf(-1.5f, 0.5f, 3.8f, 4.2f, 2.0f)),
    WARM_ACOUSTIC("acoustic", "Akustik", listOf(2.5f, 2.0f, 1.0f, 2.5f, 3.0f)),
    LIVE_STAGE("live", "Panggung", listOf(3.0f, 1.0f, 2.0f, 3.5f, 4.5f)),
    SOFT_NIGHT("night", "Malam Lembut", listOf(2.0f, 1.5f, -1.0f, -2.0f, -2.5f)),
    CUSTOM("custom", "Kustom", listOf(0f, 0f, 0f, 0f, 0f));

    companion object {
        fun fromId(raw: String?): EqPreset =
            entries.firstOrNull { it.id == raw } ?: FLAT
    }
}

data class AudioStudioSettings(
    val eqPreset: EqPreset = EqPreset.FLAT,
    val customBandsDb: List<Float> = listOf(0f, 0f, 0f, 0f, 0f),
    val bassBoostPct: Int = 0,
    val clarityPct: Int = 0,
    val crossfadeSec: Int = 0
) {
    fun effectiveBandsDb(): List<Float> {
        val raw = if (eqPreset == EqPreset.CUSTOM) customBandsDb else eqPreset.bandGainsDb
        return List(5) { idx -> raw.getOrElse(idx) { 0f }.coerceIn(-10f, 10f) }
    }

    val isDspActive: Boolean
        get() = bassBoostPct > 0 || clarityPct > 0 || effectiveBandsDb().any { kotlin.math.abs(it) >= 0.25f }
}

enum class AudioFxPreset(
    val id: String,
    val label: String,
    val subtitle: String,
    val speed: Float,
    val pitch: Float
) {
    NORMAL("normal", "Normal", "1.0x standar", 1.0f, 1.0f),
    SLOWED("slowed", "Slowed", "0.85x santai & dalam", 0.85f, 0.90f),
    SPED_UP("sped_up", "Sped-Up", "1.16x enerjik", 1.16f, 1.06f),
    NIGHTCORE("nightcore", "Nightcore", "1.24x cepat & cerah", 1.24f, 1.15f);

    companion object {
        fun fromId(raw: String?): AudioFxPreset =
            entries.firstOrNull { it.id == raw } ?: NORMAL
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

data class CloudConfig(
    val supabaseUrl: String = "",
    val supabaseAnonKey: String = ""
) {
    val isConfigured: Boolean
        get() = supabaseUrl.startsWith("https://", ignoreCase = true) && supabaseAnonKey.length >= 20
}

data class CloudUserSession(
    val userId: String,
    val email: String,
    val displayName: String,
    val accessToken: String,
    val refreshToken: String,
    val expiresAtMs: Long
)

data class CloudPresenceDevice(
    val deviceId: String,
    val deviceName: String,
    val deviceType: String, // "android" | "desktop"
    val isSelf: Boolean = false,
    val lastSeenMs: Long = System.currentTimeMillis()
)

data class CloudPlaybackState(
    val activeDeviceId: String = "",
    val activeDeviceName: String = "",
    val activeDeviceType: String = "android",
    val track: CanonicalTrack? = null,
    val queue: List<CanonicalTrack> = emptyList(),
    val queueIndex: Int = 0,
    val isPlaying: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val playbackRate: Double = 1.0,
    val volume: Float = 0.85f,
    val updatedAtMs: Long = System.currentTimeMillis()
) {
    fun livePositionMs(nowMs: Long = System.currentTimeMillis()): Long {
        if (!isPlaying) return positionMs.coerceAtLeast(0L)
        val elapsed = ((nowMs - updatedAtMs).coerceAtLeast(0L) * playbackRate).toLong()
        val cur = positionMs + elapsed
        return if (durationMs > 0L) cur.coerceIn(0L, durationMs) else cur.coerceAtLeast(0L)
    }

    fun toJson(userId: String): JSONObject = JSONObject().apply {
        put("user_id", userId)
        put("active_device_id", activeDeviceId)
        put("active_device_name", activeDeviceName)
        put("active_device_type", activeDeviceType)
        put("track_json", track?.toJson() ?: JSONObject.NULL)
        put("queue_json", JSONArray().apply { queue.take(40).forEach { put(it.toJson()) } })
        put("queue_index", queueIndex)
        put("is_playing", isPlaying)
        put("position_ms", positionMs)
        put("duration_ms", durationMs)
        put("playback_rate", playbackRate)
        put("volume", volume.toDouble())
        put("updated_at", updatedAtMs)
    }
}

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

    fun parseCloudConfigLink(rawInput: String): CloudConfig? {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("{")) {
            return try {
                val obj = JSONObject(trimmed)
                val u = normalizeSupabaseUrl(obj.optString("supabaseUrl", obj.optString("url", "")))
                val k = obj.optString("supabaseAnonKey", obj.optString("anonKey", obj.optString("key", ""))).trim()
                if (u.isNotBlank() && k.length >= 20) CloudConfig(u, k) else null
            } catch (_: Throwable) {
                null
            }
        }
        return try {
            val uri = URI(trimmed)
            val query = uri.rawQuery ?: return null
            var url = ""
            var key = ""
            for (part in query.split("&")) {
                val eq = part.indexOf('=')
                if (eq > 0) {
                    val k = part.substring(0, eq)
                    val v = URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8.name())
                    when (k) {
                        "sbUrl", "supabaseUrl", "url" -> url = normalizeSupabaseUrl(v)
                        "sbKey", "supabaseAnonKey", "anonKey", "key" -> key = v.trim()
                    }
                }
            }
            if (url.isNotBlank() && key.length >= 20) CloudConfig(url, key) else null
        } catch (_: Throwable) {
            null
        }
    }

    fun normalizeSupabaseUrl(raw: String): String {
        val trimmed = raw.trim().removeSuffix("/")
        if (trimmed.isEmpty()) return ""
        val withScheme = if (trimmed.startsWith("https://", true) || trimmed.startsWith("http://", true)) {
            trimmed
        } else {
            "https://$trimmed"
        }
        return try {
            val uri = URI(withScheme)
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return ""
            if (scheme != "https" && scheme != "http") return ""
            val host = uri.host?.trim()?.takeIf { it.isNotEmpty() && it.contains(".") } ?: return ""
            val portPart = if (uri.port > 0 && uri.port != 443 && uri.port != 80) ":${uri.port}" else ""
            "$scheme://$host$portPart"
        } catch (_: Throwable) {
            ""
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
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return ""
            if (scheme != "http" && scheme != "https") return ""
            val host = uri.host?.trim()?.takeIf { it.isNotEmpty() } ?: return ""
            val port = if (uri.port > 0) uri.port else 38480
            "$scheme://$host:$port"
        } catch (_: Throwable) {
            ""
        }
    }

    fun cleanTitleForLyrics(rawTitle: String): String {
        return rawTitle
            .replace(Regex("\\s*[\\(\\[]\\s*(?:official\\s*(?:music\\s*)?(?:video|audio|lyric(?:s)?)|lyrics?|mv|hd|4k|hq|audio|visualizer|slowed(?:\\s*\\+?\\s*reverb)?|sped\\s*up|nightcore|tiktok\\s*version|bass\\s*boosted|explicit|clean|remastered(?:\\s*\\d{4})?)[^\\)\\]]*[\\)\\]]", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s*(?:ft\\.?|feat\\.?|featuring)\\s+.*$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    fun parseLrcToLines(lrcText: String): List<LyricLine> {
        if (lrcText.isBlank()) return emptyList()
        val tagRegex = Regex("\\[(\\d{1,2}):(\\d{2})(?:[.:](\\d{1,3}))?\\]")
        val parsed = mutableListOf<LyricLine>()
        for (rawLine in lrcText.lineSequence()) {
            val matches = tagRegex.findAll(rawLine).toList()
            if (matches.isEmpty()) continue
            val text = rawLine.replace(tagRegex, "").trim()
            for (m in matches) {
                val min = m.groupValues[1].toIntOrNull() ?: 0
                val sec = m.groupValues[2].toIntOrNull() ?: 0
                val fracRaw = m.groupValues[3]
                val frac = when (fracRaw.length) {
                    0 -> 0.0
                    1 -> (fracRaw.toDoubleOrNull() ?: 0.0) / 10.0
                    2 -> (fracRaw.toDoubleOrNull() ?: 0.0) / 100.0
                    else -> (fracRaw.take(3).toDoubleOrNull() ?: 0.0) / 1000.0
                }
                val ts = min * 60.0 + sec + frac
                if (text.isNotEmpty()) {
                    parsed.add(LyricLine(timeSec = ts, text = text))
                } else {
                    parsed.add(LyricLine(timeSec = ts, text = "", isInstrumental = true, kind = "break"))
                }
            }
        }
        parsed.sortBy { it.timeSec }
        if (parsed.isNotEmpty() && parsed.first().timeSec >= 6.0 && !parsed.first().isInstrumental) {
            parsed.add(0, LyricLine(timeSec = 0.0, text = "", isInstrumental = true, kind = "intro"))
        }
        return parsed
    }

    fun parseDurationTextToSec(raw: String): Double {
        val parts = raw.trim().split(":").mapNotNull { it.toIntOrNull() }
        return when (parts.size) {
            2 -> (parts[0] * 60 + parts[1]).toDouble()
            3 -> (parts[0] * 3600 + parts[1] * 60 + parts[2]).toDouble()
            else -> 0.0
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

    fun parseLocalPlaylist(obj: JSONObject?): LocalPlaylist? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        val name = obj.optString("name", "").trim()
        if (id.isEmpty() || name.isEmpty()) return null
        val arr = obj.optJSONArray("tracks") ?: obj.optJSONArray("tracks_json") ?: JSONArray()
        val tracks = buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                parseTrack(arr.optJSONObject(i))?.let { add(it) }
            }
        }
        return LocalPlaylist(
            id = id,
            name = name,
            cover = obj.optString("cover", "").ifBlank { tracks.firstOrNull()?.thumbnail.orEmpty() },
            tracks = tracks,
            updatedAtMs = obj.optLong("updatedAtMs", obj.optLong("updated_at", System.currentTimeMillis()))
        )
    }

    fun parseCloudPlaybackState(obj: JSONObject?): CloudPlaybackState? {
        if (obj == null) return null
        val trackObj = obj.optJSONObject("track_json") ?: obj.optJSONObject("track")
        val qArr = obj.optJSONArray("queue_json") ?: obj.optJSONArray("queue") ?: JSONArray()
        val queue = buildList(qArr.length()) {
            for (i in 0 until qArr.length()) {
                parseTrack(qArr.optJSONObject(i))?.let { add(it) }
            }
        }
        return CloudPlaybackState(
            activeDeviceId = obj.optString("active_device_id", obj.optString("activeDeviceId", "")),
            activeDeviceName = obj.optString("active_device_name", obj.optString("activeDeviceName", "")),
            activeDeviceType = obj.optString("active_device_type", obj.optString("activeDeviceType", "desktop")),
            track = parseTrack(trackObj),
            queue = queue,
            queueIndex = obj.optInt("queue_index", obj.optInt("queueIndex", 0)),
            isPlaying = obj.optBoolean("is_playing", obj.optBoolean("isPlaying", false)),
            positionMs = obj.optLong("position_ms", obj.optLong("positionMs", 0L)).coerceAtLeast(0L),
            durationMs = obj.optLong("duration_ms", obj.optLong("durationMs", 0L)).coerceAtLeast(0L),
            playbackRate = obj.optDouble("playback_rate", obj.optDouble("playbackRate", 1.0)).let { if (it.isNaN() || it <= 0.0) 1.0 else it },
            volume = obj.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
            updatedAtMs = obj.optLong("updated_at", obj.optLong("updatedAtMs", System.currentTimeMillis()))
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
