package io.github.ness.mobile.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class LocalLibrarySnapshot(
    val likedTracks: List<CanonicalTrack> = emptyList(),
    val playlists: List<LocalPlaylist> = emptyList(),
    val recentHistory: List<CanonicalTrack> = emptyList(),
    val searchHistory: List<String> = emptyList(),
    val likedUpdatedAtMs: Long = 0L
)

/**
 * Atomic JSON-backed on-device music library persistence.
 * Stores Liked Songs, Playlists (including cloud/LAN synced InterMood), Recent History, and Search History.
 */
class LocalLibraryStore(context: Context) {
    private val file = File(context.filesDir, "ness_library_v2.json")
    private val tmpFile = File(context.filesDir, "ness_library_v2.json.tmp")

    @Synchronized
    fun load(): LocalLibrarySnapshot {
        if (!file.exists()) return LocalLibrarySnapshot()
        return try {
            val root = JSONObject(file.readText(Charsets.UTF_8))
            val likedArr = root.optJSONArray("likedTracks") ?: JSONArray()
            val liked = buildList(likedArr.length()) {
                for (i in 0 until likedArr.length()) {
                    ProtocolParser.parseTrack(likedArr.optJSONObject(i))?.let { add(it) }
                }
            }
            val plArr = root.optJSONArray("playlists") ?: JSONArray()
            val playlists = buildList(plArr.length()) {
                for (i in 0 until plArr.length()) {
                    ProtocolParser.parseLocalPlaylist(plArr.optJSONObject(i))?.let { add(it) }
                }
            }
            val histArr = root.optJSONArray("recentHistory") ?: JSONArray()
            val history = buildList(histArr.length()) {
                for (i in 0 until histArr.length()) {
                    ProtocolParser.parseTrack(histArr.optJSONObject(i))?.let { add(it) }
                }
            }
            val shArr = root.optJSONArray("searchHistory") ?: JSONArray()
            val searchHist = buildList(shArr.length()) {
                for (i in 0 until shArr.length()) {
                    val q = shArr.optString(i, "").trim()
                    if (q.isNotEmpty()) add(q)
                }
            }
            LocalLibrarySnapshot(
                likedTracks = liked,
                playlists = playlists,
                recentHistory = history,
                searchHistory = searchHist,
                likedUpdatedAtMs = root.optLong("likedUpdatedAtMs", 0L)
            )
        } catch (_: Throwable) {
            LocalLibrarySnapshot()
        }
    }

    @Synchronized
    fun save(snapshot: LocalLibrarySnapshot) {
        try {
            val root = JSONObject().apply {
                put("likedUpdatedAtMs", snapshot.likedUpdatedAtMs)
                put("likedTracks", JSONArray().apply { snapshot.likedTracks.forEach { put(it.toJson()) } })
                put("playlists", JSONArray().apply { snapshot.playlists.forEach { put(it.toJson()) } })
                put("recentHistory", JSONArray().apply { snapshot.recentHistory.take(60).forEach { put(it.toJson()) } })
                put("searchHistory", JSONArray().apply { snapshot.searchHistory.take(15).forEach { put(it) } })
            }
            tmpFile.writeText(root.toString(), Charsets.UTF_8)
            if (file.exists()) file.delete()
            tmpFile.renameTo(file)
        } catch (_: Throwable) {}
    }
}
