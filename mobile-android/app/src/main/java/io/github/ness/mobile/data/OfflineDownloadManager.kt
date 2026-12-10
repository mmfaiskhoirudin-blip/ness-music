package io.github.ness.mobile.data

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

data class OfflineTrackEntry(
    val track: CanonicalTrack,
    val fileName: String,
    val sizeBytes: Long,
    val downloadedAtMs: Long
)

/**
 * Permanent Offline Audio Download Manager (never evicted by LRU cache!).
 * Stores downloaded tracks under `filesDir/offline_tracks/` so songs & playlists (like InterMood)
 * play instantaneously in Airplane Mode with 0 internet.
 */
class OfflineDownloadManager(
    context: Context,
    private val innerTube: InnerTubeClient
) {
    private val dir = File(context.applicationContext.filesDir, "offline_tracks").apply { mkdirs() }
    private val indexFile = File(dir, "offline_index_v1.json")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val downloadSemaphore = Semaphore(2)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val _entries = MutableStateFlow<Map<String, OfflineTrackEntry>>(emptyMap())
    val entries: StateFlow<Map<String, OfflineTrackEntry>> = _entries.asStateFlow()

    private val _activeProgress = MutableStateFlow<Map<String, Int>>(emptyMap())
    val activeProgress: StateFlow<Map<String, Int>> = _activeProgress.asStateFlow()

    init {
        loadIndex()
    }

    fun isDownloaded(track: CanonicalTrack?): Boolean {
        if (track == null) return false
        val entry = _entries.value[track.stableKey] ?: return false
        return File(dir, entry.fileName).exists()
    }

    fun getOfflineUri(track: CanonicalTrack): Uri? {
        val entry = _entries.value[track.stableKey] ?: return null
        val f = File(dir, entry.fileName)
        return if (f.exists() && f.length() > 8192L) Uri.fromFile(f) else null
    }

    fun totalOfflineBytes(): Long = _entries.value.values.sumOf { it.sizeBytes }

    fun downloadTrack(track: CanonicalTrack, onDone: ((Boolean) -> Unit)? = null) {
        val key = track.stableKey
        if (isDownloaded(track) || _activeProgress.value.containsKey(key)) {
            onDone?.invoke(true)
            return
        }
        _activeProgress.update { it + (key to 1) }
        scope.launch {
            val ok = downloadSemaphore.withPermit {
                performDownload(track)
            }
            _activeProgress.update { it - key }
            onDone?.invoke(ok)
        }
    }

    fun downloadPlaylist(tracks: List<CanonicalTrack>, onProgressToast: ((Int, Int) -> Unit)? = null) {
        val pending = tracks.filterNot { isDownloaded(it) }
        if (pending.isEmpty()) {
            onProgressToast?.invoke(tracks.size, tracks.size)
            return
        }
        var doneCount = tracks.size - pending.size
        for (tr in pending) {
            downloadTrack(tr) { ok ->
                if (ok) {
                    doneCount++
                    onProgressToast?.invoke(doneCount, tracks.size)
                }
            }
        }
    }

    fun removeDownload(track: CanonicalTrack) {
        val key = track.stableKey
        val existing = _entries.value[key] ?: return
        try { File(dir, existing.fileName).delete() } catch (_: Throwable) {}
        _entries.update { it - key }
        saveIndex()
    }

    private suspend fun performDownload(track: CanonicalTrack): Boolean {
        val key = track.stableKey
        val resolved = innerTube.resolveAudioStream(track) ?: return false
        val safeBase = key.replace(Regex("[^A-Za-z0-9_-]"), "_").take(36)
        val ext = if (resolved.mimeType.contains("webm", true)) "webm" else "m4a"
        val fileName = "${safeBase}_${key.hashCode().toUInt()}.$ext"
        val targetFile = File(dir, fileName)
        val partFile = File(dir, "$fileName.part")

        val req = Request.Builder()
            .url(resolved.url)
            .header("User-Agent", resolved.userAgent)
            .get()
            .build()

        return try {
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return false
                val body = res.body ?: return false
                val total = body.contentLength()
                var written = 0L
                body.byteStream().use { input ->
                    FileOutputStream(partFile).use { out ->
                        val buf = ByteArray(32 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            written += n
                            if (total > 0L) {
                                val pct = ((written * 100L) / total).toInt().coerceIn(2, 99)
                                _activeProgress.update { it + (key to pct) }
                            }
                        }
                    }
                }
                if (written < 8192L) {
                    partFile.delete()
                    return false
                }
                if (targetFile.exists()) targetFile.delete()
                if (!partFile.renameTo(targetFile)) {
                    partFile.copyTo(targetFile, overwrite = true)
                    partFile.delete()
                }
                val entry = OfflineTrackEntry(
                    track = track,
                    fileName = fileName,
                    sizeBytes = targetFile.length(),
                    downloadedAtMs = System.currentTimeMillis()
                )
                _entries.update { it + (key to entry) }
                saveIndex()
                true
            }
        } catch (_: Throwable) {
            try { partFile.delete() } catch (_: Throwable) {}
            false
        }
    }

    @Synchronized
    private fun loadIndex() {
        if (!indexFile.exists()) return
        try {
            val arr = JSONArray(indexFile.readText(Charsets.UTF_8))
            val map = LinkedHashMap<String, OfflineTrackEntry>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val tr = ProtocolParser.parseTrack(obj.optJSONObject("track")) ?: continue
                val fn = obj.optString("fileName", "")
                val f = File(dir, fn)
                if (fn.isNotBlank() && f.exists() && f.length() > 8192L) {
                    map[tr.stableKey] = OfflineTrackEntry(
                        track = tr,
                        fileName = fn,
                        sizeBytes = f.length(),
                        downloadedAtMs = obj.optLong("downloadedAtMs", 0L)
                    )
                }
            }
            _entries.value = map
        } catch (_: Throwable) {}
    }

    @Synchronized
    private fun saveIndex() {
        try {
            val arr = JSONArray()
            for (e in _entries.value.values) {
                arr.put(
                    JSONObject().apply {
                        put("track", e.track.toJson())
                        put("fileName", e.fileName)
                        put("sizeBytes", e.sizeBytes)
                        put("downloadedAtMs", e.downloadedAtMs)
                    }
                )
            }
            val tmp = File(dir, "offline_index_v1.json.tmp")
            tmp.writeText(arr.toString(), Charsets.UTF_8)
            if (indexFile.exists()) indexFile.delete()
            tmp.renameTo(indexFile)
        } catch (_: Throwable) {}
    }
}
