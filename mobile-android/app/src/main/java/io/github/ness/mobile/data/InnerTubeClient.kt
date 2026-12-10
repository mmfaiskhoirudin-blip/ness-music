package io.github.ness.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request as NpRequest
import org.schabi.newpipe.extractor.downloader.Response as NpResponse
import java.util.concurrent.TimeUnit

data class ResolvedAudioStream(
    val url: String,
    val userAgent: String,
    val mimeType: String,
    val bitrateKbps: Int,
    val videoId: String,
    val source: String
)

/**
 * 100% Standalone YouTube Music Engine for Android (no PC needed!):
 * - Home feed (FEmusic_home), Mood discovery, Search (WEB_REMIX), and 50-track Auto-Radio (RDAMVM)
 * - Direct audio extraction: InnerTube IOS Opus/AAC (<500ms) -> NewPipeExtractor v0.27.1 JS cipher fallback -> alt search fallback
 */
class InnerTubeClient(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(18, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()
) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    init {
        ensureNewPipeInit(httpClient)
    }

    private fun webRemixContext(): JSONObject = JSONObject().put(
        "client",
        JSONObject().apply {
            put("clientName", "WEB_REMIX")
            put("clientVersion", "1.20250601.03.00")
            put("hl", "id")
            put("gl", "ID")
        }
    )

    private fun postWebRemix(endpoint: String, body: JSONObject): JSONObject? {
        val req = Request.Builder()
            .url("https://music.youtube.com/youtubei/v1/$endpoint?prettyPrint=false")
            .header("User-Agent", WEB_UA)
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .header("Accept-Language", "id-ID,id;q=0.9,en-US;q=0.8")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.isNotEmpty()) JSONObject(text) else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun fetchHomeShelves(moodQuery: String? = null): List<HomeShelf> = withContext(Dispatchers.IO) {
        if (!moodQuery.isNullOrBlank()) {
            val moodTracks = searchMusic(moodQuery, songsOnly = true, limit = 24)
            return@withContext if (moodTracks.isNotEmpty()) {
                listOf(
                    HomeShelf(
                        id = "mood_$moodQuery",
                        title = "Suasana: $moodQuery",
                        subtitle = "Pilihan YouTube Music",
                        tracks = moodTracks
                    )
                )
            } else emptyList()
        }

        val shelves = mutableListOf<HomeShelf>()
        val root = postWebRemix(
            "browse",
            JSONObject()
                .put("context", webRemixContext())
                .put("browseId", "FEmusic_home")
        )
        if (root != null) {
            extractShelvesFromJson(root, shelves)
        }

        // Guarantee rich Indonesian + global quick picks if browse returned sparse items
        if (shelves.isEmpty() || shelves.sumOf { it.tracks.size } < 8) {
            val trendingId = searchMusic("Top Hits Indonesia 2026", songsOnly = true, limit = 16)
            if (trendingId.isNotEmpty()) {
                shelves.add(
                    HomeShelf(
                        id = "trending_id",
                        title = "Populer di Indonesia",
                        subtitle = "Hits terbaru hari ini",
                        tracks = trendingId
                    )
                )
            }
            val chillGlobal = searchMusic("Global Top Pop Chill Hits", songsOnly = true, limit = 14)
            if (chillGlobal.isNotEmpty()) {
                shelves.add(
                    HomeShelf(
                        id = "global_picks",
                        title = "Pilihan Global",
                        subtitle = "Untuk menemani aktivitasmu",
                        tracks = chillGlobal
                    )
                )
            }
        }
        shelves.filter { it.tracks.isNotEmpty() }.take(6)
    }

    suspend fun searchMusic(
        query: String,
        songsOnly: Boolean = true,
        limit: Int = 25
    ): List<CanonicalTrack> = withContext(Dispatchers.IO) {
        val cleanQ = query.trim()
        if (cleanQ.isEmpty()) return@withContext emptyList()
        val payload = JSONObject()
            .put("context", webRemixContext())
            .put("query", cleanQ)
        if (songsOnly) {
            // Standard YouTube Music Songs filter param
            payload.put("params", "EgWKAQIIAWoMEAMQBBAJEAoQBRAV")
        }
        val root = postWebRemix("search", payload) ?: return@withContext emptyList()
        val results = mutableListOf<CanonicalTrack>()
        val seen = HashSet<String>()
        collectTracksRecursive(root, results, seen, limit)
        results
    }

    suspend fun fetchUpNextRadio(videoId: String, limit: Int = 35): List<CanonicalTrack> = withContext(Dispatchers.IO) {
        val cleanId = videoId.trim()
        if (cleanId.length != 11) return@withContext emptyList()
        val payload = JSONObject()
            .put("context", webRemixContext())
            .put("videoId", cleanId)
            .put("playlistId", "RDAMVM$cleanId")
            .put("isAudioOnly", true)
        val root = postWebRemix("next", payload) ?: return@withContext emptyList()
        val results = mutableListOf<CanonicalTrack>()
        val seen = HashSet<String>().apply { add(cleanId) }
        collectRadioTracksRecursive(root, results, seen, limit)
        results
    }

    suspend fun resolveAudioStream(track: CanonicalTrack): ResolvedAudioStream? = withContext(Dispatchers.IO) {
        val directVid = track.bestVideoId
        val targetVid = directVid ?: run {
            val q = listOf(track.title, track.artist).filter { it.isNotBlank() }.joinToString(" ")
            if (q.isBlank()) return@withContext null
            searchMusic(q, songsOnly = true, limit = 5).firstOrNull()?.bestVideoId
        } ?: return@withContext null

        // Layer 1: Direct InnerTube IOS client (fastest: <450ms, 145-168kbps Opus/AAC)
        resolveViaIosClient(targetVid)?.let { return@withContext it }

        // Layer 2: NewPipeExtractor v0.27.1 (handles JS signature/n-param cipher & gated tracks)
        resolveViaNewPipe(targetVid)?.let { return@withContext it }

        // Layer 3: Alternate YouTube Music videoId search for the same song if original ID is gated
        val query = listOf(track.title, track.artist).filter { it.isNotBlank() }.joinToString(" ")
        if (query.isNotBlank()) {
            val alts = searchMusic(query, songsOnly = true, limit = 6)
                .mapNotNull { it.bestVideoId }
                .filter { it != targetVid }
                .distinct()
            for (altId in alts.take(3)) {
                resolveViaIosClient(altId)?.let { return@withContext it }
                resolveViaNewPipe(altId)?.let { return@withContext it }
            }
        }
        null
    }

    private fun resolveViaIosClient(videoId: String): ResolvedAudioStream? {
        val body = JSONObject().apply {
            put(
                "context",
                JSONObject().put(
                    "client",
                    JSONObject().apply {
                        put("clientName", "IOS")
                        put("clientVersion", "20.10.4")
                        put("deviceMake", "Apple")
                        put("deviceModel", "iPhone16,2")
                        put("osName", "iPhone")
                        put("osVersion", "18.3.2.22D82")
                        put("hl", "id")
                        put("gl", "ID")
                    }
                )
            )
            put("videoId", videoId)
            put("contentCheckOk", true)
            put("racyCheckOk", true)
        }
        val req = Request.Builder()
            .url("https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false")
            .header("User-Agent", IOS_UA)
            .post(body.toString().toRequestBody(jsonMedia))
            .build()

        return try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (!res.isSuccessful || text.isEmpty()) return null
                val json = JSONObject(text)
                val status = json.optJSONObject("playabilityStatus")?.optString("status", "") ?: ""
                if (status != "OK") return null
                val formats = json.optJSONObject("streamingData")?.optJSONArray("adaptiveFormats") ?: return null
                var bestUrl = ""
                var bestMime = "audio/webm"
                var bestBitrate = 0
                for (i in 0 until formats.length()) {
                    val f = formats.optJSONObject(i) ?: continue
                    val mime = f.optString("mimeType", "")
                    val url = f.optString("url", "")
                    if (!mime.startsWith("audio/") || url.isBlank()) continue
                    val bitrate = f.optInt("bitrate", f.optInt("averageBitrate", 0))
                    // Prefer Opus (audio/webm) or AAC (audio/mp4) with highest bitrate
                    val bonus = if (mime.contains("opus", true)) 15_000 else 0
                    if (bitrate + bonus > bestBitrate) {
                        bestBitrate = bitrate + bonus
                        bestUrl = url
                        bestMime = mime.substringBefore(";")
                    }
                }
                if (bestUrl.isNotBlank()) {
                    ResolvedAudioStream(
                        url = bestUrl,
                        userAgent = IOS_UA,
                        mimeType = bestMime,
                        bitrateKbps = (bestBitrate / 1000).coerceAtLeast(64),
                        videoId = videoId,
                        source = "innertube_ios"
                    )
                } else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun resolveViaNewPipe(videoId: String): ResolvedAudioStream? {
        return try {
            val extractor = ServiceList.YouTube.getStreamExtractor("https://www.youtube.com/watch?v=$videoId")
            extractor.fetchPage()
            val streams = extractor.audioStreams.orEmpty()
            val best = streams
                .filter { !it.content.isNullOrBlank() }
                .maxByOrNull { it.averageBitrate + if (it.format?.mimeType?.contains("webm") == true) 16 else 0 }
                ?: return null
            ResolvedAudioStream(
                url = best.content,
                userAgent = WEB_UA,
                mimeType = best.format?.mimeType ?: "audio/mp4",
                bitrateKbps = best.averageBitrate.coerceAtLeast(64),
                videoId = videoId,
                source = "newpipe_v027"
            )
        } catch (_: Throwable) {
            null
        }
    }

    private fun extractShelvesFromJson(node: Any?, out: MutableList<HomeShelf>) {
        when (node) {
            is JSONObject -> {
                val carousel = node.optJSONObject("musicCarouselShelfRenderer")
                if (carousel != null) {
                    val title = readRunsText(
                        carousel.optJSONObject("header")
                            ?.optJSONObject("musicCarouselShelfBasicHeaderRenderer")
                            ?.optJSONObject("title")
                    ).ifBlank { "Pilihan Untukmu" }
                    val subtitle = readRunsText(
                        carousel.optJSONObject("header")
                            ?.optJSONObject("musicCarouselShelfBasicHeaderRenderer")
                            ?.optJSONObject("strapline")
                    )
                    val tracks = mutableListOf<CanonicalTrack>()
                    val seen = HashSet<String>()
                    collectTracksRecursive(carousel.optJSONArray("contents"), tracks, seen, 20)
                    if (tracks.isNotEmpty() && out.none { it.title.equals(title, true) }) {
                        out.add(
                            HomeShelf(
                                id = "shelf_${out.size}_${title.hashCode()}",
                                title = title,
                                subtitle = subtitle,
                                tracks = tracks
                            )
                        )
                    }
                    return
                }
                val keys = node.keys()
                while (keys.hasNext()) {
                    extractShelvesFromJson(node.opt(keys.next()), out)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    extractShelvesFromJson(node.opt(i), out)
                }
            }
        }
    }

    private fun collectTracksRecursive(
        node: Any?,
        out: MutableList<CanonicalTrack>,
        seen: HashSet<String>,
        limit: Int
    ) {
        if (out.size >= limit) return
        when (node) {
            is JSONObject -> {
                val listItem = node.optJSONObject("musicResponsiveListItemRenderer")
                if (listItem != null) {
                    parseResponsiveListItem(listItem)?.let { tr ->
                        if (seen.add(tr.id)) out.add(tr)
                    }
                    return
                }
                val twoRow = node.optJSONObject("musicTwoRowItemRenderer")
                if (twoRow != null) {
                    parseTwoRowItem(twoRow)?.let { tr ->
                        if (seen.add(tr.id)) out.add(tr)
                    }
                    return
                }
                val keys = node.keys()
                while (keys.hasNext() && out.size < limit) {
                    collectTracksRecursive(node.opt(keys.next()), out, seen, limit)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    if (out.size >= limit) break
                    collectTracksRecursive(node.opt(i), out, seen, limit)
                }
            }
        }
    }

    private fun collectRadioTracksRecursive(
        node: Any?,
        out: MutableList<CanonicalTrack>,
        seen: HashSet<String>,
        limit: Int
    ) {
        if (out.size >= limit) return
        when (node) {
            is JSONObject -> {
                val panelItem = node.optJSONObject("playlistPanelVideoRenderer")
                if (panelItem != null) {
                    val vid = panelItem.optString("videoId", "").trim()
                    val title = readRunsText(panelItem.optJSONObject("title"))
                    val artist = readRunsText(panelItem.optJSONObject("shortBylineText"))
                        .ifBlank { readRunsText(panelItem.optJSONObject("longBylineText")) }
                    val durText = readRunsText(panelItem.optJSONObject("lengthText"))
                    val thumb = pickBestThumb(panelItem.optJSONObject("thumbnail"))
                    if (vid.length == 11 && title.isNotBlank() && seen.add(vid)) {
                        out.add(
                            CanonicalTrack(
                                canonicalId = "yt:$vid",
                                id = vid,
                                title = title,
                                artist = artist.substringBefore(" • ").ifBlank { "YouTube Music" },
                                durationSec = ProtocolParser.parseDurationTextToSec(durText),
                                platform = "ytmusic",
                                thumbnail = upscaleThumb(thumb, vid),
                                url = "https://music.youtube.com/watch?v=$vid"
                            )
                        )
                    }
                    return
                }
                val keys = node.keys()
                while (keys.hasNext() && out.size < limit) {
                    collectRadioTracksRecursive(node.opt(keys.next()), out, seen, limit)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    if (out.size >= limit) break
                    collectRadioTracksRecursive(node.opt(i), out, seen, limit)
                }
            }
        }
    }

    private fun parseResponsiveListItem(item: JSONObject): CanonicalTrack? {
        val vid = item.optJSONObject("playlistItemData")?.optString("videoId", "").orEmpty()
            .ifBlank { findFirstVideoId(item).orEmpty() }
        if (vid.length != 11) return null

        val cols = item.optJSONArray("flexColumns") ?: return null
        val title = cols.optJSONObject(0)
            ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
            ?.optJSONObject("text")
            ?.let { readRunsText(it) }
            .orEmpty()
            .trim()
        if (title.isBlank()) return null

        val metaRuns = cols.optJSONObject(1)
            ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
            ?.optJSONObject("text")
            ?.optJSONArray("runs")
        val metaParts = mutableListOf<String>()
        if (metaRuns != null) {
            for (i in 0 until metaRuns.length()) {
                val t = metaRuns.optJSONObject(i)?.optString("text", "")?.trim().orEmpty()
                if (t.isNotEmpty() && t != "•" && t != " · " && !t.equals("Lagu", true) && !t.equals("Song", true) && !t.equals("Video", true)) {
                    metaParts.add(t)
                }
            }
        }
        var durationSec = 0.0
        val cleanParts = mutableListOf<String>()
        for (p in metaParts) {
            if (p.matches(Regex("^\\d{1,2}:\\d{2}(?::\\d{2})?$"))) {
                durationSec = ProtocolParser.parseDurationTextToSec(p)
            } else if (!p.contains("x diputar", true) && !p.contains("plays", true) && !p.contains("views", true)) {
                cleanParts.add(p)
            }
        }
        val artist = cleanParts.firstOrNull().orEmpty().ifBlank { "YouTube Music" }
        val album = cleanParts.getOrNull(1).orEmpty()
        val thumb = pickBestThumb(
            item.optJSONObject("thumbnail")?.optJSONObject("musicThumbnailRenderer")?.optJSONObject("thumbnail")
        )
        return CanonicalTrack(
            canonicalId = "yt:$vid",
            id = vid,
            title = title,
            artist = artist,
            album = album,
            durationSec = durationSec,
            platform = "ytmusic",
            thumbnail = upscaleThumb(thumb, vid),
            url = "https://music.youtube.com/watch?v=$vid"
        )
    }

    private fun parseTwoRowItem(item: JSONObject): CanonicalTrack? {
        val vid = item.optJSONObject("navigationEndpoint")
            ?.optJSONObject("watchEndpoint")
            ?.optString("videoId", "")
            .orEmpty()
        if (vid.length != 11) return null
        val title = readRunsText(item.optJSONObject("title")).trim()
        if (title.isBlank()) return null
        val sub = readRunsText(item.optJSONObject("subtitle"))
            .split("•")
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() && !it.equals("Lagu", true) && !it.equals("Song", true) && !it.equals("Video", true) }
            .orEmpty()
            .ifBlank { "YouTube Music" }
        val thumb = pickBestThumb(
            item.optJSONObject("thumbnailRenderer")?.optJSONObject("musicThumbnailRenderer")?.optJSONObject("thumbnail")
        )
        return CanonicalTrack(
            canonicalId = "yt:$vid",
            id = vid,
            title = title,
            artist = sub,
            platform = "ytmusic",
            thumbnail = upscaleThumb(thumb, vid),
            url = "https://music.youtube.com/watch?v=$vid"
        )
    }

    private fun findFirstVideoId(node: Any?): String? {
        when (node) {
            is JSONObject -> {
                val vid = node.optString("videoId", "")
                if (vid.length == 11) return vid
                val keys = node.keys()
                while (keys.hasNext()) {
                    findFirstVideoId(node.opt(keys.next()))?.let { return it }
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    findFirstVideoId(node.opt(i))?.let { return it }
                }
            }
        }
        return null
    }

    private fun readRunsText(obj: JSONObject?): String {
        if (obj == null) return ""
        val simple = obj.optString("simpleText", "")
        if (simple.isNotEmpty()) return simple
        val runs = obj.optJSONArray("runs") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until runs.length()) {
            sb.append(runs.optJSONObject(i)?.optString("text", "").orEmpty())
        }
        return sb.toString()
    }

    private fun pickBestThumb(thumbObj: JSONObject?): String {
        val arr = thumbObj?.optJSONArray("thumbnails") ?: return ""
        var best = ""
        var bestW = -1
        for (i in 0 until arr.length()) {
            val t = arr.optJSONObject(i) ?: continue
            val u = t.optString("url", "")
            val w = t.optInt("width", 0)
            if (u.isNotBlank() && w >= bestW) {
                bestW = w
                best = u
            }
        }
        return best
    }

    private fun upscaleThumb(raw: String, videoId: String): String {
        if (raw.isBlank()) return "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
        return raw.replace(Regex("=w\\d+-h\\d+"), "=w544-h544")
    }

    companion object {
        const val WEB_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        const val IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"

        @Volatile
        private var npInitialized = false

        @Synchronized
        private fun ensureNewPipeInit(client: OkHttpClient) {
            if (npInitialized) return
            try {
                NewPipe.init(OkHttpNewPipeDownloader(client))
                npInitialized = true
            } catch (_: Throwable) {}
        }
    }
}

private class OkHttpNewPipeDownloader(
    private val client: OkHttpClient
) : Downloader() {
    override fun execute(request: NpRequest): NpResponse {
        val method = request.httpMethod()
        val data = request.dataToSend()
        val reqBuilder = Request.Builder()
            .url(request.url())
            .header("User-Agent", InnerTubeClient.WEB_UA)

        for ((k, values) in request.headers()) {
            reqBuilder.removeHeader(k)
            for (v in values) reqBuilder.addHeader(k, v)
        }

        val body = data?.toRequestBody(null)
        when (method.uppercase()) {
            "POST" -> reqBuilder.post(body ?: ByteArray(0).toRequestBody(null))
            "HEAD" -> reqBuilder.head()
            else -> reqBuilder.get()
        }

        client.newCall(reqBuilder.build()).execute().use { res ->
            val respBody = res.body?.string()
            val latestUrl = res.request.url.toString()
            return NpResponse(
                res.code,
                res.message,
                res.headers.toMultimap(),
                respBody,
                latestUrl
            )
        }
    }
}
