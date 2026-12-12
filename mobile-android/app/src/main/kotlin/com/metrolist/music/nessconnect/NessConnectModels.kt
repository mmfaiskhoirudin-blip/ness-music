package com.metrolist.music.nessconnect

import android.content.Context
import android.os.Build
import com.metrolist.music.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.UUID

data class DiscoveredDesktop(
    val id: String,
    val name: String,
    val host: String,
    val port: Int,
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
    val queueIndex: Int = -1,
) {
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

data class RemotePlaylistSummary(
    val id: String,
    val name: String,
    val cover: String,
    val trackCount: Int,
)

data class RemotePlaylistDetail(
    val id: String,
    val name: String,
    val cover: String,
    val tracks: List<CanonicalTrack>,
)

data class TvDevice(
    val id: String,
    val name: String,
    val protocol: String,
)

data class CloudConfig(
    val supabaseUrl: String = "",
    val supabaseAnonKey: String = "",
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
    val expiresAtMs: Long,
)

data class CloudPresenceDevice(
    val deviceId: String,
    val deviceName: String,
    val deviceType: String,
    val isSelf: Boolean = false,
    val lastSeenMs: Long = System.currentTimeMillis(),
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
    val updatedAtMs: Long = System.currentTimeMillis(),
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
    val desktopName: String = "NESS Desktop",
    val activeTarget: String = "desktop",
    val audioOwnerClientId: String? = null,
    val audioOwnerClientName: String = "",
    val castDevice: TvDevice? = null,
    val track: CanonicalTrack? = null,
    val isPlaying: Boolean = false,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val playbackRate: Double = 1.0,
    val syncedAtLocalMs: Long = System.currentTimeMillis(),
    val volume: Float = 0.85f,
    val queue: List<CanonicalTrack> = emptyList(),
    val queueIndex: Int = 0,
) {
    fun livePositionMs(nowMs: Long = System.currentTimeMillis()): Long {
        if (!isPlaying) return positionMs.coerceAtLeast(0L)
        val elapsed = ((nowMs - syncedAtLocalMs).coerceAtLeast(0L) * playbackRate).toLong()
        val cur = positionMs + elapsed
        return if (durationMs > 0L) cur.coerceIn(0L, durationMs) else cur.coerceAtLeast(0L)
    }
}

enum class LanConnectionStatus {
    DISCONNECTED,
    CONNECTING,
    LIVE,
    RECONNECTING,
    UNAUTHORIZED,
}

data class SavedLanSession(
    val baseUrl: String,
    val sessionToken: String,
    val selfClientId: String,
    val desktopName: String,
)

data class ParsedPairLink(
    val baseUrl: String,
    val pairToken: String,
)

object NessProtocolParser {
    fun parsePairUrl(rawInput: String): ParsedPairLink? {
        val trimmed = rawInput.trim()
        if (!trimmed.startsWith("http://", true) && !trimmed.startsWith("https://", true)) return null
        return try {
            val uri = URI(trimmed)
            val host = uri.host ?: return null
            val port = if (uri.port > 0) uri.port else 38480
            val base = "${uri.scheme}://$host:$port"
            var token = ""
            for (part in (uri.rawQuery ?: "").split("&")) {
                val eq = part.indexOf('=')
                if (eq > 0) {
                    val k = part.substring(0, eq)
                    val v = URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8.name())
                    if (k == "pair" && v.isNotBlank()) token = v
                }
            }
            ParsedPairLink(base, token)
        } catch (_: Throwable) {
            null
        }
    }

    fun normalizeManualBaseUrl(rawHost: String): String {
        val trimmed = rawHost.trim()
        if (trimmed.isEmpty()) return ""
        val withScheme = if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) {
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
            queueIndex = obj.optInt("queueIndex", -1),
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
            playbackRate = obj.optDouble("playback_rate", obj.optDouble("playbackRate", 1.0)).let {
                if (it.isNaN() || it <= 0.0) 1.0 else it
            },
            volume = obj.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
            updatedAtMs = obj.optLong("updated_at", obj.optLong("updatedAtMs", System.currentTimeMillis())),
        )
    }

    fun parseSnapshot(obj: JSONObject, prev: PlaybackSnapshot? = null, isFull: Boolean = true): PlaybackSnapshot {
        val castDev = if (obj.has("castDevice")) {
            val c = obj.optJSONObject("castDevice")
            if (c != null && c.optString("id").isNotEmpty()) {
                TvDevice(c.optString("id"), c.optString("name", "Smart TV"), c.optString("protocol", "cast"))
            } else null
        } else if (!isFull && prev != null) prev.castDevice else null

        val track = if (obj.has("track")) parseTrack(obj.optJSONObject("track")) else prev?.track
        val queue = if (obj.has("queue") && !obj.isNull("queue")) {
            val qArr = obj.optJSONArray("queue") ?: JSONArray()
            buildList(qArr.length()) {
                for (i in 0 until qArr.length()) parseTrack(qArr.optJSONObject(i))?.let { add(it) }
            }
        } else if (!isFull && prev != null) prev.queue else emptyList()

        return PlaybackSnapshot(
            rev = obj.optLong("rev", prev?.rev ?: 0L),
            desktopName = obj.optString("desktopName", prev?.desktopName ?: "NESS Desktop"),
            activeTarget = obj.optString("activeTarget", prev?.activeTarget ?: "desktop"),
            audioOwnerClientId = obj.optString("audioOwnerClientId", prev?.audioOwnerClientId.orEmpty()).ifBlank { null },
            audioOwnerClientName = obj.optString("audioOwnerClientName", prev?.audioOwnerClientName.orEmpty()),
            castDevice = castDev,
            track = track,
            isPlaying = obj.optBoolean("isPlaying", prev?.isPlaying ?: false),
            positionMs = obj.optLong("positionMs", prev?.positionMs ?: 0L).coerceAtLeast(0L),
            durationMs = obj.optLong("durationMs", prev?.durationMs ?: 0L).coerceAtLeast(0L),
            playbackRate = obj.optDouble("playbackRate", prev?.playbackRate ?: 1.0).let { if (it.isNaN() || it <= 0.0) 1.0 else it },
            syncedAtLocalMs = System.currentTimeMillis(),
            volume = obj.optDouble("volume", (prev?.volume ?: 0.85f).toDouble()).toFloat().coerceIn(0f, 1f),
            queue = queue,
            queueIndex = obj.optInt("queueIndex", prev?.queueIndex ?: 0),
        )
    }

    fun parsePlaylists(json: JSONObject): List<RemotePlaylistSummary> {
        val arr = json.optJSONArray("playlists") ?: return emptyList()
        return buildList(arr.length()) {
            for (i in 0 until arr.length()) {
                val p = arr.optJSONObject(i) ?: continue
                add(
                    RemotePlaylistSummary(
                        id = p.optString("id", "pl_$i"),
                        name = p.optString("name", "Playlist"),
                        cover = p.optString("cover", ""),
                        trackCount = p.optInt("trackCount", 0),
                    ),
                )
            }
        }
    }

    fun parsePlaylistDetail(json: JSONObject): RemotePlaylistDetail? {
        val p = json.optJSONObject("playlist") ?: return null
        val arr = p.optJSONArray("tracks") ?: JSONArray()
        val tracks = buildList(arr.length()) {
            for (i in 0 until arr.length()) parseTrack(arr.optJSONObject(i))?.let { add(it) }
        }
        return RemotePlaylistDetail(
            id = p.optString("id", ""),
            name = p.optString("name", "Playlist"),
            cover = p.optString("cover", ""),
            tracks = tracks,
        )
    }
}

/**
 * Preserves backward-compatible SharedPreferences ("ness_connect_prefs") with v2.x so existing
 * NESS Cloud logins and paired LAN desktops persist seamlessly across in-place upgrades.
 */
class NessConnectStore(context: Context) {
    private val prefs = context.getSharedPreferences("ness_connect_prefs", Context.MODE_PRIVATE)

    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString("device_uuid", "") ?: ""
        if (existing.isNotBlank()) return existing
        val created = "and_${UUID.randomUUID().toString().replace("-", "").take(12)}"
        prefs.edit().putString("device_uuid", created).apply()
        return created
    }

    fun getDeviceName(): String {
        val custom = prefs.getString("device_custom_label", "")?.trim().orEmpty()
        if (custom.isNotBlank()) return custom
        return "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}"
            .trim()
            .take(36)
            .ifBlank { "NESS Android" }
    }

    fun saveDeviceName(name: String) {
        prefs.edit().putString("device_custom_label", name.trim().take(36)).apply()
    }

    fun loadLanSession(): SavedLanSession? {
        val url = prefs.getString("base_url", "") ?: ""
        val tok = prefs.getString("session_token", "") ?: ""
        if (url.isBlank() || tok.isBlank()) return null
        return SavedLanSession(
            baseUrl = url,
            sessionToken = tok,
            selfClientId = prefs.getString("self_client_id", "") ?: "",
            desktopName = prefs.getString("desktop_name", "NESS Desktop") ?: "NESS Desktop",
        )
    }

    fun saveLanSession(session: SavedLanSession) {
        prefs.edit()
            .putString("base_url", session.baseUrl)
            .putString("session_token", session.sessionToken)
            .putString("self_client_id", session.selfClientId)
            .putString("desktop_name", session.desktopName)
            .apply()
    }

    fun updateClientId(clientId: String) {
        if (clientId.isBlank()) return
        prefs.edit().putString("self_client_id", clientId).apply()
    }

    fun clearLanSession() {
        prefs.edit()
            .remove("base_url")
            .remove("session_token")
            .remove("self_client_id")
            .remove("desktop_name")
            .apply()
    }

    fun loadCloudConfig(): CloudConfig {
        val customUrl = (prefs.getString("supabase_url", "") ?: "").trim().removeSuffix("/")
        val customKey = (prefs.getString("supabase_anon_key", "") ?: "").trim()
        return if (customUrl.startsWith("https://", true) && customKey.length >= 20) {
            CloudConfig(customUrl, customKey)
        } else {
            CloudConfig(
                supabaseUrl = BuildConfig.DEFAULT_SUPABASE_URL,
                supabaseAnonKey = BuildConfig.DEFAULT_SUPABASE_ANON_KEY,
            )
        }
    }

    fun loadCloudUser(): CloudUserSession? {
        val uid = prefs.getString("cloud_user_id", "") ?: ""
        val token = prefs.getString("cloud_user_access", "") ?: ""
        val refresh = prefs.getString("cloud_user_refresh", "") ?: ""
        if (uid.isBlank() || (token.isBlank() && refresh.isBlank())) return null
        return CloudUserSession(
            userId = uid,
            email = prefs.getString("cloud_user_email", "") ?: "",
            displayName = prefs.getString("cloud_user_name", "") ?: "",
            accessToken = token,
            refreshToken = refresh,
            expiresAtMs = prefs.getLong("cloud_user_expires", 0L),
        )
    }

    fun saveCloudUser(session: CloudUserSession) {
        prefs.edit()
            .putString("cloud_user_id", session.userId)
            .putString("cloud_user_email", session.email)
            .putString("cloud_user_name", session.displayName)
            .putString("cloud_user_access", session.accessToken)
            .putString("cloud_user_refresh", session.refreshToken)
            .putLong("cloud_user_expires", session.expiresAtMs)
            .apply()
    }

    fun clearCloudUser() {
        prefs.edit()
            .remove("cloud_user_id")
            .remove("cloud_user_email")
            .remove("cloud_user_name")
            .remove("cloud_user_access")
            .remove("cloud_user_refresh")
            .remove("cloud_user_expires")
            .apply()
    }
}
