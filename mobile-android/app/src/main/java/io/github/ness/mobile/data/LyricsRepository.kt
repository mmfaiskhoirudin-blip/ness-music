package io.github.ness.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * Direct Standalone Synced Lyrics Repository powered by LRCLIB.
 * Works 100% natively on Android (4G/Wi-Fi, no PC needed).
 */
class LyricsRepository(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(7, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()
) {
    private val cache = HashMap<String, RemoteLyrics>()

    suspend fun fetchLyrics(track: CanonicalTrack): RemoteLyrics = withContext(Dispatchers.IO) {
        val key = track.stableKey
        cache[key]?.let { return@withContext it }

        val cleanTitle = ProtocolParser.cleanTitleForLyrics(track.title)
        val primaryArtist = track.artist
            .substringBefore(",")
            .substringBefore("&")
            .substringBefore(" ft.")
            .substringBefore(" feat.")
            .trim()

        // 1. Exact LRCLIB /api/get lookup
        if (cleanTitle.isNotBlank() && primaryArtist.isNotBlank()) {
            val encTitle = URLEncoder.encode(cleanTitle, StandardCharsets.UTF_8.name())
            val encArtist = URLEncoder.encode(primaryArtist, StandardCharsets.UTF_8.name())
            val durPart = if (track.durationSec > 15.0) "&duration=${track.durationSec.toInt()}" else ""
            val exactUrl = "https://lrclib.net/api/get?track_name=$encTitle&artist_name=$encArtist$durPart"
            val exactObj = getJsonObject(exactUrl)
            if (exactObj != null) {
                buildFromLrcObj(key, exactObj)?.let { res ->
                    cache[key] = res
                    return@withContext res
                }
            }
        }

        // 2. Fuzzy LRCLIB /api/search lookup with duration + title + artist scoring
        val query = listOf(cleanTitle.ifBlank { track.title }, primaryArtist)
            .filter { it.isNotBlank() }
            .joinToString(" ")
        if (query.isNotBlank()) {
            val encQ = URLEncoder.encode(query, StandardCharsets.UTF_8.name())
            val arr = getJsonArray("https://lrclib.net/api/search?q=$encQ")
            if (arr != null && arr.length() > 0) {
                val best = pickBestCandidate(arr, cleanTitle.ifBlank { track.title }, primaryArtist, track.durationSec)
                if (best != null) {
                    buildFromLrcObj(key, best)?.let { res ->
                        cache[key] = res
                        return@withContext res
                    }
                }
            }
        }

        RemoteLyrics(trackKey = key, hasSync = false, provider = "none", lines = emptyList())
    }

    private fun buildFromLrcObj(trackKey: String, obj: JSONObject): RemoteLyrics? {
        val synced = obj.optString("syncedLyrics", "").trim()
        if (synced.isNotBlank() && synced != "null") {
            val lines = ProtocolParser.parseLrcToLines(synced)
            if (lines.isNotEmpty()) {
                return RemoteLyrics(
                    trackKey = trackKey,
                    hasSync = true,
                    provider = "lrclib",
                    lines = lines
                )
            }
        }
        val plain = obj.optString("plainLyrics", "").trim()
        if (plain.isNotBlank() && plain != "null") {
            val lines = plain.lineSequence()
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .map { LyricLine(timeSec = 0.0, text = it) }
                .toList()
            if (lines.isNotEmpty()) {
                return RemoteLyrics(
                    trackKey = trackKey,
                    hasSync = false,
                    provider = "lrclib-plain",
                    lines = lines
                )
            }
        }
        return null
    }

    private fun pickBestCandidate(
        arr: JSONArray,
        targetTitle: String,
        targetArtist: String,
        targetDurationSec: Double
    ): JSONObject? {
        val tLow = targetTitle.lowercase(Locale.ROOT)
        val aLow = targetArtist.lowercase(Locale.ROOT)
        var bestObj: JSONObject? = null
        var bestScore = -1000.0
        for (i in 0 until arr.length().coerceAtMost(15)) {
            val item = arr.optJSONObject(i) ?: continue
            val synced = item.optString("syncedLyrics", "")
            val plain = item.optString("plainLyrics", "")
            if (synced.isBlank() && plain.isBlank()) continue

            var score = 0.0
            if (synced.isNotBlank() && synced != "null") score += 45.0
            val name = item.optString("trackName", "").lowercase(Locale.ROOT)
            val art = item.optString("artistName", "").lowercase(Locale.ROOT)
            if (name == tLow) score += 35.0
            else if (name.contains(tLow) || tLow.contains(name)) score += 18.0
            if (aLow.isNotBlank()) {
                if (art == aLow) score += 30.0
                else if (art.contains(aLow) || aLow.contains(art)) score += 16.0
            }
            val dur = item.optDouble("duration", 0.0)
            if (targetDurationSec > 15.0 && dur > 15.0) {
                val diff = abs(dur - targetDurationSec)
                score += when {
                    diff <= 3.0 -> 25.0
                    diff <= 8.0 -> 12.0
                    diff <= 18.0 -> 2.0
                    else -> -25.0
                }
            }
            if (score > bestScore) {
                bestScore = score
                bestObj = item
            }
        }
        return if (bestScore >= 20.0) bestObj else null
    }

    private fun getJsonObject(url: String): JSONObject? {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "NESSMusicMobile/2.0 (https://github.com/mmfaiskhoirudin-blip/ness-music)")
            .get()
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("{")) JSONObject(text) else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun getJsonArray(url: String): JSONArray? {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "NESSMusicMobile/2.0 (https://github.com/mmfaiskhoirudin-blip/ness-music)")
            .get()
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) JSONArray(text) else null
            }
        } catch (_: Throwable) {
            null
        }
    }
}
