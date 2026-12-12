package com.metrolist.music.nessconnect

import android.content.Context
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.media3.common.MediaItem
import com.metrolist.innertube.models.WatchEndpoint
import com.metrolist.music.extensions.metadata
import com.metrolist.music.extensions.toMediaItem
import com.metrolist.music.models.MediaMetadata
import com.metrolist.music.playback.PlayerConnection
import com.metrolist.music.playback.queues.ListQueue
import com.metrolist.music.playback.queues.YouTubeQueue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

val LocalNessConnectCoordinator = staticCompositionLocalOf<NessConnectCoordinator?> { null }

class NessConnectCoordinator(
    context: Context,
    private val scope: CoroutineScope,
) {
    val store = NessConnectStore(context.applicationContext)

    val cloudClient = SupabaseCloudClient(
        scope = scope,
        deviceId = store.getOrCreateDeviceId(),
        initialDeviceName = store.getDeviceName(),
        onSessionRefreshed = { session ->
            store.saveCloudUser(session)
            _cloudUser.value = session
        },
    )

    val lanClient = NessLanClient(
        scope = scope,
        onSelfClientId = { store.updateClientId(it) },
    )

    val lanDiscovery = LanDiscoveryManager(context.applicationContext)

    private val _cloudUser = MutableStateFlow(store.loadCloudUser())
    val cloudUser: StateFlow<CloudUserSession?> = _cloudUser.asStateFlow()

    val cloudConnected: StateFlow<Boolean> = cloudClient.connected
    val onlineCloudDevices: StateFlow<List<CloudPresenceDevice>> = cloudClient.onlineDevices
    val remoteCloudState: StateFlow<CloudPlaybackState?> = cloudClient.remotePlaybackState

    private val _cloudPlaylists = MutableStateFlow<List<RemotePlaylistDetail>>(emptyList())
    val cloudPlaylists: StateFlow<List<RemotePlaylistDetail>> = _cloudPlaylists.asStateFlow()

    val lanStatus: StateFlow<LanConnectionStatus> = lanClient.status
    val lanSnapshot: StateFlow<PlaybackSnapshot?> = lanClient.snapshot
    val discoveredDesktops: StateFlow<List<DiscoveredDesktop>> = lanDiscovery.hosts

    private val _lanPlaylists = MutableStateFlow<List<RemotePlaylistSummary>>(emptyList())
    val lanPlaylists: StateFlow<List<RemotePlaylistSummary>> = _lanPlaylists.asStateFlow()

    private val _selectedPlaylistDetail = MutableStateFlow<RemotePlaylistDetail?>(null)
    val selectedPlaylistDetail: StateFlow<RemotePlaylistDetail?> = _selectedPlaylistDetail.asStateFlow()

    private val _busyMessage = MutableStateFlow<String?>(null)
    val busyMessage: StateFlow<String?> = _busyMessage.asStateFlow()

    private val _statusBanner = MutableStateFlow<String?>(null)
    val statusBanner: StateFlow<String?> = _statusBanner.asStateFlow()

    @Volatile
    private var currentPlayerConnection: PlayerConnection? = null
    private var playerObserverJob: Job? = null
    private var periodicSyncJob: Job? = null
    private var commandListenerJob: Job? = null

    init {
        val cfg = store.loadCloudConfig()
        val usr = _cloudUser.value
        cloudClient.configure(cfg, usr)
        if (usr != null) {
            cloudClient.connectRealtime()
            scope.launch { refreshCloudPlaylists() }
        }
        store.loadLanSession()?.let { saved ->
            lanClient.configure(saved)
            lanClient.connectWebSocket()
            scope.launch { refreshLanPlaylists() }
        }
        startCloudCommandListener()
    }

    private fun startCloudCommandListener() {
        commandListenerJob?.cancel()
        commandListenerJob = scope.launch {
            cloudClient.incomingCommands.collect { cmd ->
                val isForMe = cmd.targetDeviceId == cloudClient.deviceId ||
                    cmd.targetDeviceId == "all" ||
                    cmd.targetDeviceId.isBlank()
                if (!isForMe) return@collect

                val pc = currentPlayerConnection ?: return@collect
                withContext(Dispatchers.Main) {
                    when (cmd.action) {
                        "toggle" -> pc.togglePlayPause()
                        "play" -> pc.play()
                        "pause" -> pc.pause()
                        "next" -> pc.seekToNext()
                        "prev" -> pc.seekToPrevious()
                        "seek" -> {
                            val sec = cmd.payload.optDouble("timeSec", Double.NaN)
                            val ms = if (!sec.isNaN()) (sec * 1000.0).toLong() else cmd.payload.optLong("positionMs", 0L)
                            pc.seekTo(ms.coerceAtLeast(0L))
                        }
                        "setVolume" -> {
                            val vol = cmd.payload.optDouble("volume", 1.0).toFloat().coerceIn(0f, 1f)
                            runCatching { pc.service.playerVolume.value = vol }
                        }
                        "playTrack" -> {
                            val track = NessProtocolParser.parseTrack(cmd.payload.optJSONObject("track"))
                            val vid = track?.bestVideoId
                                ?: cmd.payload.optString("videoId", "").trim().takeIf { it.length == 11 }
                            val posSec = cmd.payload.optDouble("positionSec", 0.0)
                            val posMs = if (posSec.isNaN() || posSec < 0.0) 0L else (posSec * 1000.0).toLong()
                            if (track != null && vid != null) {
                                val item = track.toMetrolistMediaItem(vid)
                                pc.playQueue(
                                    ListQueue(
                                        title = "NESS Connect",
                                        items = listOf(item),
                                        startIndex = 0,
                                        position = posMs,
                                    ),
                                )
                            } else if (vid != null) {
                                pc.playQueue(
                                    YouTubeQueue(
                                        WatchEndpoint(videoId = vid),
                                    ),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    fun attachPlayerConnection(pc: PlayerConnection?) {
        currentPlayerConnection = pc
        playerObserverJob?.cancel()
        periodicSyncJob?.cancel()
        if (pc == null) return

        var wasActiveLocalPublisher = false

        playerObserverJob = scope.launch {
            combine(pc.mediaMetadata, pc.isPlaying) { meta, playing ->
                meta to playing
            }.collect { (meta, playing) ->
                if (_cloudUser.value == null || meta == null) return@collect
                if (playing) {
                    wasActiveLocalPublisher = true
                    publishLocalStateToCloud(pc, meta, isPlaying = true)
                } else if (wasActiveLocalPublisher) {
                    wasActiveLocalPublisher = false
                    publishLocalStateToCloud(pc, meta, isPlaying = false)
                }
            }
        }

        periodicSyncJob = scope.launch {
            while (isActive) {
                delay(12_000L)
                val meta = pc.mediaMetadata.value
                if (_cloudUser.value != null && meta != null && pc.isPlaying.value) {
                    publishLocalStateToCloud(pc, meta, isPlaying = true)
                }
            }
        }
    }

    private fun buildCanonicalFromMetadata(meta: MediaMetadata, index: Int = -1): CanonicalTrack {
        val artistNames = meta.artists.joinToString(", ") { it.name }.ifBlank { "NESS" }
        return CanonicalTrack(
            canonicalId = "yt:${meta.id}",
            id = meta.id,
            title = meta.title,
            artist = artistNames,
            album = meta.album?.title.orEmpty(),
            durationSec = if (meta.duration > 0) meta.duration.toDouble() else 0.0,
            platform = "ytmusic",
            thumbnail = meta.thumbnailUrl.orEmpty(),
            queueIndex = index,
        )
    }

    private suspend fun publishLocalStateToCloud(
        pc: PlayerConnection,
        meta: MediaMetadata,
        isPlaying: Boolean,
    ) {
        val (posMs, durMs, vol, queueTracks, qIdx) = withContext(Dispatchers.Main) {
            val p = runCatching { pc.player }.getOrNull()
            val curPos = runCatching { p?.currentPosition?.coerceAtLeast(0L) ?: 0L }.getOrDefault(0L)
            val curDur = runCatching {
                val d = p?.duration ?: -1L
                if (d > 0L) d else (meta.duration.takeIf { it > 0 }?.times(1000L) ?: 0L)
            }.getOrDefault(0L)
            val v = runCatching { pc.service.playerVolume.value }.getOrDefault(0.85f)
            val idx = pc.currentWindowIndex.value.coerceAtLeast(0)
            val qList = pc.queueWindows.value.take(25).mapIndexedNotNull { i, w ->
                w.mediaItem.metadata?.let { buildCanonicalFromMetadata(it, i) }
            }
            Tuple5(curPos, curDur, v, qList, idx)
        }

        val state = CloudPlaybackState(
            activeDeviceId = cloudClient.deviceId,
            activeDeviceName = cloudClient.deviceName,
            activeDeviceType = "android",
            track = buildCanonicalFromMetadata(meta, qIdx),
            queue = queueTracks,
            queueIndex = qIdx,
            isPlaying = isPlaying,
            positionMs = posMs,
            durationMs = durMs,
            playbackRate = 1.0,
            volume = vol,
            updatedAtMs = System.currentTimeMillis(),
        )
        cloudClient.publishPlaybackSession(state)
    }

    fun setDiscoveryActive(active: Boolean) {
        if (active) lanDiscovery.startDiscovery() else lanDiscovery.stopDiscovery()
    }

    fun dismissBanner() {
        _statusBanner.value = null
    }

    fun signInCloud(email: String, password: String) {
        if (email.isBlank() || password.isBlank()) {
            _statusBanner.value = "Email dan kata sandi wajib diisi."
            return
        }
        scope.launch {
            _busyMessage.value = "Masuk ke NESS Cloud..."
            _statusBanner.value = null
            val res = cloudClient.signIn(email, password)
            _busyMessage.value = null
            if (res.ok && res.session != null) {
                store.saveCloudUser(res.session)
                _cloudUser.value = res.session
                cloudClient.connectRealtime()
                refreshCloudPlaylists()
                _statusBanner.value = "Terhubung sebagai ${res.session.displayName}."
            } else {
                _statusBanner.value = res.error.ifBlank { "Gagal masuk ke NESS Cloud." }
            }
        }
    }

    fun signUpCloud(email: String, password: String, displayName: String) {
        if (email.isBlank() || password.length < 6) {
            _statusBanner.value = "Email wajib valid dan kata sandi minimal 6 karakter."
            return
        }
        scope.launch {
            _busyMessage.value = "Membuat akun NESS Cloud..."
            _statusBanner.value = null
            val res = cloudClient.signUp(email, password, displayName)
            _busyMessage.value = null
            if (res.ok && res.session != null) {
                store.saveCloudUser(res.session)
                _cloudUser.value = res.session
                cloudClient.connectRealtime()
                refreshCloudPlaylists()
                _statusBanner.value = "Akun NESS Cloud siap digunakan."
            } else {
                _statusBanner.value = res.error.ifBlank { "Gagal mendaftarkan akun." }
            }
        }
    }

    fun signOutCloud() {
        cloudClient.signOut()
        store.clearCloudUser()
        _cloudUser.value = null
        _cloudPlaylists.value = emptyList()
        _statusBanner.value = "Keluar dari NESS Cloud."
    }

    fun refreshCloudPlaylists() {
        scope.launch {
            _cloudPlaylists.value = cloudClient.fetchCloudPlaylists()
        }
    }

    fun pairLanManual(hostOrLink: String, pin: String) {
        scope.launch {
            val parsedLink = NessProtocolParser.parsePairUrl(hostOrLink)
            val baseUrl = parsedLink?.baseUrl ?: NessProtocolParser.normalizeManualBaseUrl(hostOrLink)
            if (baseUrl.isBlank()) {
                _statusBanner.value = "Masukkan alamat IP / URL NESS Desktop yang valid."
                return@launch
            }
            _busyMessage.value = "Menghubungkan ke NESS Desktop..."
            _statusBanner.value = null
            val res = lanClient.pair(baseUrl, pin = pin, pairToken = parsedLink?.pairToken.orEmpty())
            _busyMessage.value = null
            if (res.ok && res.session != null) {
                store.saveLanSession(res.session)
                lanClient.connectWebSocket()
                refreshLanPlaylists()
                _statusBanner.value = "Terhubung ke ${res.session.desktopName} (Wi-Fi Lokal)."
            } else {
                _statusBanner.value = res.error.ifBlank { "Gagal menghubungkan ke Desktop." }
            }
        }
    }

    fun pairDiscoveredDesktop(desktop: DiscoveredDesktop, pin: String) {
        pairLanManual(desktop.baseUrl, pin)
    }

    fun disconnectLan() {
        lanClient.disconnect()
        store.clearLanSession()
        _lanPlaylists.value = emptyList()
        _statusBanner.value = "Koneksi Wi-Fi Lokal diputuskan."
    }

    fun refreshLanPlaylists() {
        scope.launch {
            _lanPlaylists.value = lanClient.fetchPlaylists()
        }
    }

    fun openLanPlaylistDetail(playlistId: String) {
        scope.launch {
            _busyMessage.value = "Memuat daftar lagu Desktop..."
            val detail = lanClient.fetchPlaylistDetail(playlistId)
            _busyMessage.value = null
            if (detail != null) {
                _selectedPlaylistDetail.value = detail
            } else {
                _statusBanner.value = "Gagal memuat lagu playlist dari Desktop."
            }
        }
    }

    fun openCloudPlaylistDetail(detail: RemotePlaylistDetail) {
        _selectedPlaylistDetail.value = detail
    }

    fun clearSelectedPlaylistDetail() {
        _selectedPlaylistDetail.value = null
    }

    fun transferCurrentToCloudDevice(target: CloudPresenceDevice) {
        val pc = currentPlayerConnection
        val meta = pc?.mediaMetadata?.value
        if (pc == null || meta == null) {
            _statusBanner.value = "Putar lagu terlebih dahulu di HP sebelum memindahkan."
            return
        }
        scope.launch {
            val posMs = withContext(Dispatchers.Main) {
                val p = runCatching { pc.player }.getOrNull()
                val cur = runCatching { p?.currentPosition?.coerceAtLeast(0L) ?: 0L }.getOrDefault(0L)
                pc.pause()
                cur
            }
            val canonical = buildCanonicalFromMetadata(meta)
            val extra = JSONObject().apply {
                put("videoId", meta.id)
                put("positionSec", posMs / 1000.0)
                put("track", canonical.toJson())
            }
            cloudClient.sendConnectCommand("playTrack", target.deviceId, extra)
            _statusBanner.value = "Memindahkan '${meta.title}' ke ${target.deviceName}."
        }
    }

    fun pullCloudPlaybackToPhone() {
        val pc = currentPlayerConnection
        val remote = remoteCloudState.value
        val track = remote?.track
        if (pc == null || track == null) {
            _statusBanner.value = "Belum ada pemutaran aktif di Cloud."
            return
        }
        scope.launch {
            val candidates = if (remote.queue.isNotEmpty()) remote.queue else listOf(track)
            val playablePairs = candidates.mapNotNull { t -> t.bestVideoId?.let { vid -> t to vid } }
            if (playablePairs.isEmpty()) {
                _statusBanner.value = "Lagu remote belum memiliki ID audio YouTube yang valid."
                return@launch
            }
            val matchedIndex = playablePairs.indexOfFirst { (t, vid) ->
                vid == track.bestVideoId || (t.title == track.title && t.artist == track.artist)
            }.let { if (it >= 0) it else remote.queueIndex.coerceIn(0, playablePairs.lastIndex) }

            val items = playablePairs.map { (t, vid) -> t.toMetrolistMediaItem(vid) }
            val startPos = remote.livePositionMs()

            if (remote.activeDeviceId.isNotBlank() && remote.activeDeviceId != cloudClient.deviceId) {
                cloudClient.sendConnectCommand("pause", remote.activeDeviceId)
            }
            withContext(Dispatchers.Main) {
                pc.playQueue(
                    ListQueue(
                        title = "NESS Connect · ${remote.activeDeviceName.ifBlank { "Cloud" }}",
                        items = items,
                        startIndex = matchedIndex,
                        position = startPos,
                    ),
                )
            }
            _statusBanner.value = "Lagu '${track.title}' dipindahkan ke HP ini."
        }
    }

    fun sendRemoteCloudCommand(targetDeviceId: String, action: String, extra: JSONObject = JSONObject()) {
        cloudClient.sendConnectCommand(action, targetDeviceId, extra)
    }

    fun pullLanPlaybackToPhone() {
        val pc = currentPlayerConnection
        val snap = lanSnapshot.value
        val track = snap?.track
        if (pc == null || track == null) {
            _statusBanner.value = "Tidak ada lagu yang sedang diputar di NESS Desktop."
            return
        }
        scope.launch {
            val candidates = if (snap.queue.isNotEmpty()) snap.queue else listOf(track)
            val playablePairs = candidates.mapNotNull { t -> t.bestVideoId?.let { vid -> t to vid } }
            if (playablePairs.isEmpty()) {
                _statusBanner.value = "Lagu Desktop tidak memiliki ID audio yang dapat diputar."
                return@launch
            }
            val matchedIndex = playablePairs.indexOfFirst { (t, vid) ->
                vid == track.bestVideoId || (t.title == track.title && t.artist == track.artist)
            }.let { if (it >= 0) it else snap.queueIndex.coerceIn(0, playablePairs.lastIndex) }

            val items = playablePairs.map { (t, vid) -> t.toMetrolistMediaItem(vid) }
            val startPos = snap.livePositionMs()

            lanClient.sendCommand("pause")
            withContext(Dispatchers.Main) {
                pc.playQueue(
                    ListQueue(
                        title = "Handoff · ${snap.desktopName}",
                        items = items,
                        startIndex = matchedIndex,
                        position = startPos,
                    ),
                )
            }
            _statusBanner.value = "Memutar '${track.title}' di HP ini."
        }
    }

    fun transferCurrentToLanDesktop() {
        val pc = currentPlayerConnection
        val meta = pc?.mediaMetadata?.value
        if (pc == null || meta == null) {
            _statusBanner.value = "Putar lagu dulu di HP ini sebelum mengirim ke Desktop."
            return
        }
        scope.launch {
            val posMs = withContext(Dispatchers.Main) {
                val p = runCatching { pc.player }.getOrNull()
                val cur = runCatching { p?.currentPosition?.coerceAtLeast(0L) ?: 0L }.getOrDefault(0L)
                pc.pause()
                cur
            }
            val artistNames = meta.artists.joinToString(", ") { it.name }.ifBlank { "NESS" }
            lanClient.sendCommand(
                "playTrack",
                mapOf(
                    "videoId" to meta.id,
                    "title" to meta.title,
                    "artist" to artistNames,
                    "thumbnail" to meta.thumbnailUrl.orEmpty(),
                    "positionSec" to (posMs / 1000.0),
                ),
            )
            _statusBanner.value = "Memindahkan '${meta.title}' ke NESS Desktop."
        }
    }

    fun sendLanCommand(action: String, extra: Map<String, Any?> = emptyMap()) {
        lanClient.sendCommand(action, extra)
    }

    fun playPlaylistOnPhone(detail: RemotePlaylistDetail, startIndex: Int = 0) {
        val pc = currentPlayerConnection
        if (pc == null) {
            _statusBanner.value = "Pemutar audio belum siap. Tunggu sebentar lalu coba lagi."
            return
        }
        val playable = detail.tracks.mapIndexedNotNull { idx, track ->
            track.bestVideoId?.let { vid -> Triple(idx, track, vid) }
        }
        if (playable.isEmpty()) {
            _statusBanner.value = "Playlist '${detail.name}' belum memiliki lagu ber-ID YouTube."
            return
        }
        val mappedStart = playable.indexOfFirst { it.first >= startIndex }.let { if (it >= 0) it else 0 }
        val items = playable.map { (_, track, vid) -> track.toMetrolistMediaItem(vid) }
        pc.playQueue(
            ListQueue(
                title = detail.name,
                items = items,
                startIndex = mappedStart,
                position = 0L,
            ),
        )
        _statusBanner.value = "Memutar '${detail.name}' (${items.size} lagu) di HP ini."
    }

    fun dispose() {
        playerObserverJob?.cancel()
        periodicSyncJob?.cancel()
        commandListenerJob?.cancel()
        lanDiscovery.stopDiscovery()
        lanClient.disconnect()
        cloudClient.disconnectRealtime()
    }

    private fun CanonicalTrack.toMetrolistMediaItem(videoId: String = bestVideoId ?: id): MediaItem {
        return MediaMetadata(
            id = videoId,
            title = title.ifBlank { "NESS Track" },
            artists = listOf(MediaMetadata.Artist(id = null, name = artist.ifBlank { "NESS" })),
            duration = durationSec.toInt().takeIf { it > 0 } ?: -1,
            thumbnailUrl = thumbnail.ifBlank { "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" },
            album = album.takeIf { it.isNotBlank() }?.let { MediaMetadata.Album(id = "", title = it) },
        ).toMediaItem()
    }

    private data class Tuple5<A, B, C, D, E>(
        val first: A,
        val second: B,
        val third: C,
        val fourth: D,
        val fifth: E,
    )
}
