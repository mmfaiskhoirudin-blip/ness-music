package io.github.ness.mobile.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.ness.mobile.data.AppUpdateInfo
import io.github.ness.mobile.data.AppUpdater
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.AudioStudioSettings
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.CloudConfig
import io.github.ness.mobile.data.CloudPlaybackState
import io.github.ness.mobile.data.CloudPresenceDevice
import io.github.ness.mobile.data.CloudUserSession
import io.github.ness.mobile.data.ConnectionStatus
import io.github.ness.mobile.data.DiscoveredDesktop
import io.github.ness.mobile.data.EqPreset
import io.github.ness.mobile.data.HomeShelf
import io.github.ness.mobile.data.InstallTriggerResult
import io.github.ness.mobile.data.LanDiscoveryManager
import io.github.ness.mobile.data.LocalLibrarySnapshot
import io.github.ness.mobile.data.LocalLibraryStore
import io.github.ness.mobile.data.LocalPlaylist
import io.github.ness.mobile.data.LyricsRepository
import io.github.ness.mobile.data.NessConnectClient
import io.github.ness.mobile.data.OfflineTrackEntry
import io.github.ness.mobile.data.OriginGlassPreset
import io.github.ness.mobile.data.PlaybackSnapshot
import io.github.ness.mobile.data.ProtocolParser
import io.github.ness.mobile.data.RemoteLyrics
import io.github.ness.mobile.data.SessionStore
import io.github.ness.mobile.data.SupabaseCloudClient
import io.github.ness.mobile.data.TvDevice
import io.github.ness.mobile.data.UpdateCheckOutcome
import io.github.ness.mobile.BuildConfig
import io.github.ness.mobile.player.NessPlayerEngine
import io.github.ness.mobile.player.PhoneAudioCoordinator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

enum class MainTab { HOME, SEARCH, LIBRARY, ACCOUNT }
enum class PlayerStage { COVER, LYRICS, QUEUE }
enum class ActiveOutputMode { LOCAL_PHONE, CLOUD_REMOTE, LAN_DESKTOP, LAN_CAST }
enum class LibraryFilter { ALL, PLAYLISTS, OFFLINE, HISTORY }

data class NessUiState(
    // Navigation & overlays
    val activeTab: MainTab = MainTab.HOME,
    val playerExpanded: Boolean = false,
    val playerStage: PlayerStage = PlayerStage.COVER,
    val deviceSheetOpen: Boolean = false,
    val fxSheetOpen: Boolean = false,
    val contextMenuTrack: CanonicalTrack? = null,
    val addToPlaylistTrack: CanonicalTrack? = null,
    val toastMessage: String? = null,
    val uiVisible: Boolean = true,

    // Home Feed (100% Standalone YT Music)
    val selectedMood: String? = null,
    val homeShelves: List<HomeShelf> = emptyList(),
    val loadingHome: Boolean = true,
    val homeError: String? = null,

    // Search (Live Debounced YT Music + Genre Grid)
    val searchQuery: String = "",
    val searchSongsOnly: Boolean = true,
    val searching: Boolean = false,
    val searchResults: List<CanonicalTrack> = emptyList(),
    val searchHistory: List<String> = emptyList(),

    // Local + Cloud Synced Library + Permanent Offline Downloads
    val libraryFilter: LibraryFilter = LibraryFilter.ALL,
    val likedTracks: List<CanonicalTrack> = emptyList(),
    val playlists: List<LocalPlaylist> = emptyList(),
    val recentHistory: List<CanonicalTrack> = emptyList(),
    val offlineEntries: Map<String, OfflineTrackEntry> = emptyMap(),
    val offlineProgress: Map<String, Int> = emptyMap(),
    val openPlaylistId: String? = null,
    val openLikedView: Boolean = false,
    val openOfflineView: Boolean = false,
    val collectionSearchQuery: String = "",

    // Unified Playback State (Service-owned Local Phone OR Cloud Account Device OR LAN/TV)
    val outputMode: ActiveOutputMode = ActiveOutputMode.LOCAL_PHONE,
    val activeDeviceLabel: String = "HP Ini",
    val currentTrack: CanonicalTrack? = null,
    val queue: List<CanonicalTrack> = emptyList(),
    val queueIndex: Int = 0,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val volume: Float = 0.9f,
    val shuffle: Boolean = false,
    val repeatMode: String = "off",
    val activeStreamBadge: String = "",
    val lyrics: RemoteLyrics = RemoteLyrics(),
    val loadingLyrics: Boolean = false,
    val audioFx: AudioFxPreset = AudioFxPreset.NORMAL,
    val audioStudio: AudioStudioSettings = AudioStudioSettings(),
    val glassPreset: OriginGlassPreset = OriginGlassPreset.NATURAL,
    val sleepTimerRemainingMin: Int? = null,
    val sleepStopAtEndOfTrack: Boolean = false,

    // Official Zero-Config NESS Cloud Account & Multi-Device Spotify Connect
    val thisDeviceName: String = "HP Android",
    val cloudConfig: CloudConfig = CloudConfig(),
    val cloudUser: CloudUserSession? = null,
    val cloudRealtimeConnected: Boolean = false,
    val cloudAuthBusy: Boolean = false,
    val cloudAuthError: String = "",
    val cloudSyncBusy: Boolean = false,
    val lastSyncLabel: String = "",
    val onlineCloudDevices: List<CloudPresenceDevice> = emptyList(),
    val cloudActiveDeviceId: String = "",
    val availableUpdate: AppUpdateInfo? = null,
    val checkingUpdate: Boolean = false,
    val updateStatusText: String = "Ketuk Cek Pembaruan untuk memeriksa versi terbaru",
    val downloadingUpdate: Boolean = false,
    val updateDownloadPct: Int = 0,
    val updateDownloadedMb: Double = 0.0,
    val readyUpdateApkPath: String? = null,

    // Hybrid Optional Wi-Fi LAN / Smart TV Bridge
    val lanPaired: Boolean = false,
    val lanStatus: ConnectionStatus = ConnectionStatus.DISCONNECTED,
    val lanDesktopName: String = "NESS Desktop",
    val discoveredHosts: List<DiscoveredDesktop> = emptyList(),
    val discoveredTvs: List<TvDevice> = emptyList(),
    val scanningTvs: Boolean = false,
    val lanPairBusy: Boolean = false,
    val lanPairError: String = "",
    val lanSnapshot: PlaybackSnapshot? = null
) {
    val activePlaylist: LocalPlaylist?
        get() = openPlaylistId?.let { id -> playlists.firstOrNull { it.id == id } }

    fun isTrackLiked(track: CanonicalTrack?): Boolean {
        if (track == null) return false
        val k = track.stableKey
        return likedTracks.any { it.stableKey == k }
    }

    fun isTrackDownloaded(track: CanonicalTrack?): Boolean {
        if (track == null) return false
        return offlineEntries.containsKey(track.stableKey)
    }

    fun downloadProgressOf(track: CanonicalTrack?): Int? {
        if (track == null) return null
        return offlineProgress[track.stableKey]
    }
}

class NessViewModel(application: Application) : AndroidViewModel(application) {
    private val sessionStore = SessionStore(application)
    private val libraryStore = LocalLibraryStore(application)
    private val engine = NessPlayerEngine.getInstance(application)
    private val innerTube = engine.innerTube
    private val offlineManager = engine.offlineManager
    private val lyricsRepo = LyricsRepository()
    private val discovery = LanDiscoveryManager(application)

    val deviceId: String = sessionStore.getOrCreateDeviceId()

    private val _uiState: MutableStateFlow<NessUiState> = MutableStateFlow(NessUiState())
    val uiState: StateFlow<NessUiState> = _uiState.asStateFlow()

    val cloudClient: SupabaseCloudClient = SupabaseCloudClient(
        scope = viewModelScope,
        deviceId = deviceId,
        initialDeviceName = sessionStore.getCustomDeviceName(),
        onSessionRefreshed = { sessionStore.saveCloudUser(it) }
    )

    val lanClient: NessConnectClient = NessConnectClient(
        scope = viewModelScope,
        onSelfClientId = { cid -> sessionStore.updateClientId(cid) }
    )

    private val lanPhoneAudio: PhoneAudioCoordinator = PhoneAudioCoordinator(application, lanClient)

    private var toastJob: Job? = null
    private var liveSearchJob: Job? = null
    private var lyricsJob: Job? = null
    private var sleepTimerJob: Job? = null
    private var volumeDebounceJob: Job? = null
    private var cloudPublishJob: Job? = null
    private var updateDownloadJob: Job? = null
    private var waitingInstallPermissionFile: java.io.File? = null
    private var lastCloudRemoteSnapshot: CloudPlaybackState? = null
    private var likedUpdatedAtMs: Long = 0L

    init {
        val localLib = libraryStore.load()
        likedUpdatedAtMs = localLib.likedUpdatedAtMs
        val savedFx = sessionStore.loadAudioFx()
        engine.applyAudioFx(savedFx)
        val savedStudio = sessionStore.loadAudioStudio()
        engine.applyAudioStudio(savedStudio)
        val savedGlass = sessionStore.loadOriginGlassPreset()
        val savedCloudCfg = sessionStore.loadCloudConfig()
        val savedCloudUser = sessionStore.loadCloudUser()
        val devName = sessionStore.getCustomDeviceName()

        _uiState.update {
            it.copy(
                thisDeviceName = devName,
                likedTracks = localLib.likedTracks,
                playlists = localLib.playlists,
                recentHistory = localLib.recentHistory,
                searchHistory = localLib.searchHistory,
                audioFx = savedFx,
                audioStudio = savedStudio,
                glassPreset = savedGlass,
                cloudConfig = savedCloudCfg,
                cloudUser = savedCloudUser
            )
        }

        // Hook Service Engine callbacks -> Recent History, Lyrics, Sleep End, and Cloud Broadcast!
        engine.onTrackStartedCallback = { track ->
            onLocalTrackStarted(track)
        }
        engine.onStateChangedForCloudCallback = { immediate ->
            scheduleCloudStatePublish(immediate = immediate)
        }
        engine.onSleepEndedCallback = {
            _uiState.update { it.copy(sleepStopAtEndOfTrack = false, sleepTimerRemainingMin = null) }
            showToast("Sleep timer akhir lagu selesai — pemutaran dijeda")
        }

        loadHomeFeed()

        // Connect Official NESS Cloud immediately if user is signed in
        cloudClient.configure(savedCloudCfg, savedCloudUser)
        if (savedCloudCfg.isConfigured && savedCloudUser != null) {
            cloudClient.connectRealtime()
            viewModelScope.launch { syncWithCloud(silent = true) }
        }

        // Clean old cached APKs & check GitHub Releases quietly for newer APK
        viewModelScope.launch(Dispatchers.IO) {
            AppUpdater.cleanupOldUpdateApks(getApplication())
        }
        checkAppUpdate(manual = false)

        val savedLan = sessionStore.load()
        if (savedLan != null) {
            lanClient.configure(savedLan)
            _uiState.update { it.copy(lanPaired = true, lanDesktopName = savedLan.desktopName) }
            lanClient.connectWebSocket()
        }

        observeStreams()
    }

    private fun onLocalTrackStarted(track: CanonicalTrack) {
        val updatedHistory = (listOf(track) + _uiState.value.recentHistory.filterNot { it.stableKey == track.stableKey }).take(60)
        _uiState.update { it.copy(recentHistory = updatedHistory) }
        persistLocalLibrary()
        fetchLyricsForTrack(track)
        if (_uiState.value.cloudRealtimeConnected && _uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
            cloudClient.sendConnectCommand("RELEASE_PLAYBACK", targetDeviceId = "")
        }
    }

    private fun observeStreams() {
        // 1. Observe Service-level NessPlayerEngine
        viewModelScope.launch {
            engine.state.collectLatest { est ->
                if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                    val prevKey = _uiState.value.currentTrack?.stableKey
                    _uiState.update { cur ->
                        cur.copy(
                            currentTrack = est.currentTrack ?: cur.currentTrack,
                            queue = if (est.queue.isNotEmpty()) est.queue else cur.queue,
                            queueIndex = est.queueIndex,
                            isPlaying = est.isPlaying,
                            isBuffering = est.isBuffering,
                            positionMs = est.positionMs,
                            durationMs = est.durationMs,
                            volume = est.volume,
                            shuffle = est.shuffle,
                            repeatMode = est.repeatMode,
                            audioFx = est.audioFx,
                            activeStreamBadge = est.activeStreamBadge
                        )
                    }
                    if (est.currentTrack != null && est.currentTrack.stableKey != prevKey) {
                        fetchLyricsForTrack(est.currentTrack)
                    }
                }
            }
        }

        // 2. Observe Permanent Offline Downloads & Progress
        viewModelScope.launch {
            offlineManager.entries.collectLatest { map ->
                _uiState.update { it.copy(offlineEntries = map) }
            }
        }
        viewModelScope.launch {
            offlineManager.activeProgress.collectLatest { prog ->
                _uiState.update { it.copy(offlineProgress = prog) }
            }
        }

        // 3. Battery-Smart 15Hz Live Position Ticker (PAUSES completely when screen off / app in background!)
        viewModelScope.launch {
            while (isActive) {
                val s = _uiState.value
                if (!s.uiVisible) {
                    delay(1000L)
                    continue
                }
                when (s.outputMode) {
                    ActiveOutputMode.LOCAL_PHONE -> {
                        if (s.isPlaying || s.isBuffering) {
                            engine.syncExoPosition()
                            delay(66L)
                        } else {
                            delay(300L)
                        }
                    }
                    ActiveOutputMode.CLOUD_REMOTE -> {
                        val snap = lastCloudRemoteSnapshot
                        if (snap != null && snap.isPlaying) {
                            _uiState.update { it.copy(positionMs = snap.livePositionMs()) }
                            delay(66L)
                        } else {
                            delay(300L)
                        }
                    }
                    ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> {
                        val snap = s.lanSnapshot
                        if (snap != null && snap.isPlaying) {
                            _uiState.update { it.copy(positionMs = snap.livePositionMs()) }
                            delay(66L)
                        } else {
                            delay(300L)
                        }
                    }
                }
            }
        }

        // 4. Observe Cloud Account Realtime & Multi-Device Roster
        viewModelScope.launch {
            cloudClient.connected.collectLatest { conn ->
                _uiState.update { it.copy(cloudRealtimeConnected = conn) }
            }
        }
        viewModelScope.launch {
            cloudClient.onlineDevices.collectLatest { devices ->
                _uiState.update { it.copy(onlineCloudDevices = devices) }
            }
        }
        viewModelScope.launch {
            cloudClient.remotePlaybackState.collectLatest { remote ->
                if (remote == null) return@collectLatest
                lastCloudRemoteSnapshot = remote
                _uiState.update { it.copy(cloudActiveDeviceId = remote.activeDeviceId) }
                val isOtherDevice = remote.activeDeviceId.isNotBlank() && remote.activeDeviceId != deviceId
                if (isOtherDevice) {
                    if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE && !_uiState.value.isPlaying && remote.isPlaying) {
                        _uiState.update {
                            it.copy(
                                outputMode = ActiveOutputMode.CLOUD_REMOTE,
                                activeDeviceLabel = remote.activeDeviceName.ifBlank { "Perangkat Lain" }
                            )
                        }
                    }
                    if (_uiState.value.outputMode == ActiveOutputMode.CLOUD_REMOTE) {
                        val prevTrackKey = _uiState.value.currentTrack?.stableKey
                        _uiState.update {
                            it.copy(
                                activeDeviceLabel = remote.activeDeviceName.ifBlank { "Perangkat Lain" },
                                currentTrack = remote.track ?: it.currentTrack,
                                queue = if (remote.queue.isNotEmpty()) remote.queue else it.queue,
                                queueIndex = remote.queueIndex,
                                isPlaying = remote.isPlaying,
                                isBuffering = false,
                                positionMs = remote.livePositionMs(),
                                durationMs = remote.durationMs,
                                volume = remote.volume,
                                activeStreamBadge = "CONNECT · ${remote.activeDeviceName.take(14)}"
                            )
                        }
                        if (remote.track != null && remote.track.stableKey != prevTrackKey) {
                            fetchLyricsForTrack(remote.track)
                        }
                    }
                }
            }
        }

        // 5. Incoming Spotify-Connect Commands from ANY other device on the same 1 account!
        viewModelScope.launch {
            cloudClient.incomingCommands.collect { cmd ->
                if (cmd.targetDeviceId.isNotBlank() && cmd.targetDeviceId != deviceId && cmd.action != "RELEASE_PLAYBACK") {
                    return@collect
                }
                when (cmd.action) {
                    "RELEASE_PLAYBACK" -> {
                        if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                            engine.setPlaying(false)
                            val newOwnerName = cmd.payload.optString("senderDeviceName", "Perangkat Lain")
                            _uiState.update {
                                it.copy(
                                    outputMode = ActiveOutputMode.CLOUD_REMOTE,
                                    activeDeviceLabel = newOwnerName,
                                    cloudActiveDeviceId = cmd.senderDeviceId,
                                    isPlaying = false
                                )
                            }
                            showToast("Pemutaran aktif di $newOwnerName")
                        }
                    }
                    "TRANSFER_IN" -> {
                        val track = ProtocolParser.parseTrack(cmd.payload.optJSONObject("track")) ?: return@collect
                        val qArr = cmd.payload.optJSONArray("queue") ?: JSONArray()
                        val queue = buildList(qArr.length()) {
                            for (i in 0 until qArr.length()) {
                                ProtocolParser.parseTrack(qArr.optJSONObject(i))?.let { add(it) }
                            }
                        }.ifEmpty { listOf(track) }
                        val qIdx = cmd.payload.optInt("queueIndex", 0).coerceIn(0, (queue.size - 1).coerceAtLeast(0))
                        val posMs = cmd.payload.optLong("positionMs", 0L).coerceAtLeast(0L)
                        val shouldPlay = cmd.payload.optBoolean("isPlaying", true)
                        _uiState.update {
                            it.copy(
                                outputMode = ActiveOutputMode.LOCAL_PHONE,
                                activeDeviceLabel = "HP Ini",
                                cloudActiveDeviceId = deviceId
                            )
                        }
                        engine.playQueue(queue, startIndex = qIdx, startPositionMs = posMs, autoPlay = shouldPlay, fetchRadioIfSingle = queue.size <= 1)
                        showToast("Lanjut memutar di HP ini")
                    }
                    "TOGGLE" -> {
                        activateLocalOutputIfIdle()
                        engine.togglePlayPause()
                    }
                    "PLAY" -> {
                        activateLocalOutputIfIdle()
                        engine.setPlaying(true)
                        scheduleCloudStatePublish(true)
                    }
                    "PAUSE" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        engine.setPlaying(false)
                        scheduleCloudStatePublish(true)
                    }
                    "NEXT" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) engine.skipNext()
                    "PREV" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) engine.skipPrevious()
                    "SEEK" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        val ms = cmd.payload.optLong("positionMs", (cmd.payload.optDouble("positionSec", 0.0) * 1000.0).toLong())
                        engine.seekToMs(ms)
                    }
                    "VOLUME" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        engine.setVolume(cmd.payload.optDouble("value", 0.85).toFloat())
                    }
                    "PLAY_TRACK" -> {
                        val tr = ProtocolParser.parseTrack(cmd.payload.optJSONObject("track"))
                        if (tr != null) {
                            _uiState.update {
                                it.copy(
                                    outputMode = ActiveOutputMode.LOCAL_PHONE,
                                    activeDeviceLabel = "HP Ini",
                                    cloudActiveDeviceId = deviceId
                                )
                            }
                            engine.playQueue(listOf(tr), 0, autoPlay = true, fetchRadioIfSingle = true)
                        }
                    }
                }
            }
        }

        // 6. Optional LAN / Smart TV Stream
        viewModelScope.launch {
            discovery.hosts.collectLatest { list ->
                _uiState.update { it.copy(discoveredHosts = list) }
            }
        }
        viewModelScope.launch {
            lanClient.status.collectLatest { st ->
                if (st == ConnectionStatus.UNAUTHORIZED) {
                    lanPhoneAudio.stopAndClear()
                    sessionStore.clear()
                    lanClient.disconnect()
                    _uiState.update {
                        it.copy(
                            lanPaired = false,
                            lanStatus = ConnectionStatus.DISCONNECTED,
                            lanSnapshot = null,
                            outputMode = if (it.outputMode == ActiveOutputMode.LAN_DESKTOP || it.outputMode == ActiveOutputMode.LAN_CAST) ActiveOutputMode.LOCAL_PHONE else it.outputMode,
                            activeDeviceLabel = if (it.outputMode == ActiveOutputMode.LAN_DESKTOP || it.outputMode == ActiveOutputMode.LAN_CAST) "HP Ini" else it.activeDeviceLabel
                        )
                    }
                } else {
                    _uiState.update { it.copy(lanStatus = st) }
                }
            }
        }
        viewModelScope.launch {
            lanClient.snapshot.collectLatest { snap ->
                _uiState.update { it.copy(lanSnapshot = snap, lanDesktopName = snap?.desktopName ?: it.lanDesktopName) }
                val mode = _uiState.value.outputMode
                if (snap != null && (mode == ActiveOutputMode.LAN_DESKTOP || mode == ActiveOutputMode.LAN_CAST)) {
                    val label = if (snap.activeTarget == "cast" && snap.castDevice != null) {
                        "TV: ${snap.castDevice.name}"
                    } else snap.desktopName
                    _uiState.update {
                        it.copy(
                            outputMode = if (snap.activeTarget == "cast") ActiveOutputMode.LAN_CAST else ActiveOutputMode.LAN_DESKTOP,
                            activeDeviceLabel = label,
                            currentTrack = snap.track ?: it.currentTrack,
                            queue = snap.queue,
                            queueIndex = snap.queueIndex,
                            isPlaying = snap.isPlaying,
                            isBuffering = false,
                            positionMs = snap.livePositionMs(),
                            durationMs = snap.durationMs,
                            volume = snap.volume,
                            shuffle = snap.shuffle,
                            repeatMode = snap.repeat,
                            lyrics = if (snap.lyrics.lines.isNotEmpty()) snap.lyrics else it.lyrics
                        )
                    }
                }
            }
        }
    }

    private fun activateLocalOutputIfIdle() {
        if (_uiState.value.outputMode != ActiveOutputMode.LOCAL_PHONE) {
            _uiState.update {
                it.copy(
                    outputMode = ActiveOutputMode.LOCAL_PHONE,
                    activeDeviceLabel = "HP Ini",
                    cloudActiveDeviceId = deviceId
                )
            }
        }
    }

    // ==================== LIFECYCLE & NAVIGATION ====================

    fun setUiVisible(visible: Boolean) {
        _uiState.update { it.copy(uiVisible = visible) }
        if (visible && _uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
            engine.syncExoPosition()
        }
    }

    fun checkAppUpdate(manual: Boolean = true) {
        if (_uiState.value.checkingUpdate) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    checkingUpdate = true,
                    updateStatusText = "Memeriksa pembaruan di GitHub..."
                )
            }
            when (val outcome = AppUpdater.checkForUpdateOutcome()) {
                is UpdateCheckOutcome.UpdateAvailable -> {
                    val info = outcome.info
                    val cached = AppUpdater.getVerifiedCachedApk(getApplication(), info)
                    _uiState.update {
                        it.copy(
                            checkingUpdate = false,
                            availableUpdate = info,
                            readyUpdateApkPath = cached?.absolutePath,
                            updateStatusText = if (cached != null) {
                                "Siap dipasang · NESS Mobile v${info.latestVersion}"
                            } else {
                                "Versi baru v${info.latestVersion} tersedia (${String.format("%.1f", info.sizeMb)} MB)"
                            }
                        )
                    }
                    if (manual) showToast("Tersedia pembaruan v${info.latestVersion}")
                }
                is UpdateCheckOutcome.UpToDate -> {
                    _uiState.update {
                        it.copy(
                            checkingUpdate = false,
                            availableUpdate = null,
                            readyUpdateApkPath = null,
                            updateStatusText = "Sudah versi terbaru (v${outcome.currentVersion})"
                        )
                    }
                    if (manual) showToast("Aplikasi sudah versi terbaru (v${outcome.currentVersion})")
                }
                is UpdateCheckOutcome.Error -> {
                    _uiState.update {
                        it.copy(
                            checkingUpdate = false,
                            updateStatusText = outcome.message
                        )
                    }
                    if (manual) showToast(outcome.message)
                }
            }
        }
    }

    fun startOrInstallAppUpdate() {
        val upd = _uiState.value.availableUpdate ?: run {
            checkAppUpdate(manual = true)
            return
        }
        if (_uiState.value.downloadingUpdate) return

        val readyPath = _uiState.value.readyUpdateApkPath
        if (!readyPath.isNullOrBlank()) {
            val f = java.io.File(readyPath)
            if (f.exists() && AppUpdater.getVerifiedCachedApk(getApplication(), upd) != null) {
                triggerInstallForFile(f)
                return
            }
        }

        updateDownloadJob?.cancel()
        updateDownloadJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    downloadingUpdate = true,
                    updateDownloadPct = 0,
                    updateDownloadedMb = 0.0,
                    updateStatusText = "Menghubungkan unduhan v${upd.latestVersion}..."
                )
            }
            val result = AppUpdater.downloadUpdateApk(getApplication(), upd) { pct, dlBytes, _ ->
                _uiState.update {
                    it.copy(
                        updateDownloadPct = pct,
                        updateDownloadedMb = dlBytes / (1024.0 * 1024.0),
                        updateStatusText = "Mengunduh v${upd.latestVersion} · $pct%"
                    )
                }
            }
            result.fold(
                onSuccess = { file ->
                    _uiState.update {
                        it.copy(
                            downloadingUpdate = false,
                            updateDownloadPct = 100,
                            updateDownloadedMb = file.length() / (1024.0 * 1024.0),
                            readyUpdateApkPath = file.absolutePath,
                            updateStatusText = "Siap dipasang · NESS Mobile v${upd.latestVersion}"
                        )
                    }
                    triggerInstallForFile(file)
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            downloadingUpdate = false,
                            updateDownloadPct = 0,
                            updateStatusText = err.message ?: "Gagal mengunduh pembaruan"
                        )
                    }
                    showToast(err.message ?: "Gagal mengunduh pembaruan")
                }
            )
        }
    }

    fun cancelAppUpdateDownload() {
        updateDownloadJob?.cancel()
        updateDownloadJob = null
        val upd = _uiState.value.availableUpdate
        _uiState.update {
            it.copy(
                downloadingUpdate = false,
                updateDownloadPct = 0,
                updateStatusText = if (upd != null) {
                    "Versi baru v${upd.latestVersion} tersedia (${String.format("%.1f", upd.sizeMb)} MB)"
                } else {
                    "Unduhan dibatalkan"
                }
            )
        }
        showToast("Unduhan pembaruan dibatalkan")
    }

    private fun triggerInstallForFile(file: java.io.File) {
        when (AppUpdater.launchApkInstaller(getApplication(), file)) {
            InstallTriggerResult.LAUNCHED_INSTALLER -> {
                waitingInstallPermissionFile = null
                showToast("Ketuk Update pada dialog Android untuk memasang")
            }
            InstallTriggerResult.NEEDS_UNKNOWN_SOURCES_PERMISSION -> {
                waitingInstallPermissionFile = file
                _uiState.update {
                    it.copy(updateStatusText = "Izinkan NESS memasang pembaruan, lalu kembali")
                }
                showToast("Aktifkan izin instalasi sekali saja, lalu kembali ke NESS")
            }
            InstallTriggerResult.FAILED -> {
                waitingInstallPermissionFile = null
                showToast("Gagal membuka pemasang APK")
            }
        }
    }

    fun onAppResumed() {
        val pendingFile = waitingInstallPermissionFile ?: return
        if (AppUpdater.canInstallPackages(getApplication())) {
            waitingInstallPermissionFile = null
            if (pendingFile.exists()) {
                AppUpdater.launchApkInstaller(getApplication(), pendingFile)
            }
        }
    }

    fun showToast(message: String) {
        toastJob?.cancel()
        _uiState.update { it.copy(toastMessage = message) }
        toastJob = viewModelScope.launch {
            delay(2300L)
            _uiState.update { it.copy(toastMessage = null) }
        }
    }

    fun selectTab(tab: MainTab) {
        _uiState.update { it.copy(activeTab = tab) }
        if (tab == MainTab.ACCOUNT && _uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.refreshDeviceRoster() }
        }
    }

    fun setPlayerExpanded(expanded: Boolean) {
        _uiState.update { it.copy(playerExpanded = expanded) }
    }

    fun setPlayerStage(stage: PlayerStage) {
        _uiState.update { it.copy(playerStage = stage) }
    }

    fun openDeviceSheet(open: Boolean) {
        _uiState.update { it.copy(deviceSheetOpen = open) }
        if (open) {
            if (_uiState.value.cloudUser != null) {
                viewModelScope.launch { cloudClient.refreshDeviceRoster() }
            }
            if (_uiState.value.lanPaired) scanSmartTvs()
        }
    }

    fun openFxSheet(open: Boolean) {
        _uiState.update { it.copy(fxSheetOpen = open) }
    }

    fun openTrackContextMenu(track: CanonicalTrack?) {
        _uiState.update { it.copy(contextMenuTrack = track) }
    }

    fun openAddToPlaylistSheet(track: CanonicalTrack?) {
        _uiState.update { it.copy(addToPlaylistTrack = track, contextMenuTrack = null) }
    }

    // ==================== HOME & LIVE DEBOUNCED SEARCH ====================

    fun loadHomeFeed(mood: String? = _uiState.value.selectedMood) {
        viewModelScope.launch {
            _uiState.update { it.copy(selectedMood = mood, loadingHome = true, homeError = null) }
            val shelves = innerTube.fetchHomeShelves(mood)
            if (shelves.isEmpty()) {
                _uiState.update {
                    it.copy(
                        loadingHome = false,
                        homeError = "Gagal memuat beranda. Periksa internet atau putar lagu dari Unduhan Offline."
                    )
                }
            } else {
                _uiState.update { it.copy(homeShelves = shelves, loadingHome = false, homeError = null) }
            }
        }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
        liveSearchJob?.cancel()
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            _uiState.update { it.copy(searchResults = emptyList(), searching = false) }
            return
        }
        if (trimmed.length >= 2) {
            liveSearchJob = viewModelScope.launch {
                delay(340L)
                val results = innerTube.searchMusic(trimmed, songsOnly = _uiState.value.searchSongsOnly, limit = 25)
                if (_uiState.value.searchQuery.trim() == trimmed) {
                    _uiState.update { it.copy(searchResults = results, searching = false) }
                }
            }
        }
    }

    fun setSearchSongsOnly(songsOnly: Boolean) {
        _uiState.update { it.copy(searchSongsOnly = songsOnly) }
        if (_uiState.value.searchQuery.isNotBlank()) runSearch()
    }

    fun runSearch(overrideQuery: String? = null) {
        liveSearchJob?.cancel()
        val q = (overrideQuery ?: _uiState.value.searchQuery).trim()
        if (q.isEmpty()) return
        val newHistory = (listOf(q) + _uiState.value.searchHistory.filterNot { it.equals(q, true) }).take(12)
        _uiState.update { it.copy(searchQuery = q, searching = true, searchHistory = newHistory, activeTab = MainTab.SEARCH) }
        persistLocalLibrary()
        viewModelScope.launch {
            val results = innerTube.searchMusic(q, songsOnly = _uiState.value.searchSongsOnly, limit = 25)
            _uiState.update { it.copy(searchResults = results, searching = false) }
        }
    }

    fun clearSearchHistory() {
        _uiState.update { it.copy(searchHistory = emptyList()) }
        persistLocalLibrary()
    }

    // ==================== UNIFIED PLAYBACK & QUEUE ====================

    fun playTrackStandalone(
        track: CanonicalTrack,
        queueList: List<CanonicalTrack>? = null,
        startIndex: Int = 0
    ) {
        val mode = _uiState.value.outputMode
        if (mode == ActiveOutputMode.CLOUD_REMOTE) {
            val targetId = _uiState.value.cloudActiveDeviceId
            if (targetId.isNotBlank() && targetId != deviceId) {
                cloudClient.sendConnectCommand(
                    action = "PLAY_TRACK",
                    targetDeviceId = targetId,
                    extra = JSONObject().put("track", track.toJson())
                )
                _uiState.update { it.copy(currentTrack = track, isPlaying = true, positionMs = 0L) }
                showToast("Memutar di ${_uiState.value.activeDeviceLabel}")
                return
            }
        } else if (mode == ActiveOutputMode.LAN_DESKTOP || mode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("playTrack", mapOf("track" to track.toJson()))
            showToast("Memutar di ${_uiState.value.activeDeviceLabel}")
            return
        }

        val finalQueue = queueList?.takeIf { it.isNotEmpty() } ?: listOf(track)
        val idx = startIndex.coerceIn(0, finalQueue.lastIndex)
        _uiState.update {
            it.copy(
                outputMode = ActiveOutputMode.LOCAL_PHONE,
                activeDeviceLabel = "HP Ini",
                cloudActiveDeviceId = deviceId
            )
        }
        engine.playQueue(
            tracks = finalQueue,
            startIndex = idx,
            startPositionMs = 0L,
            autoPlay = true,
            fetchRadioIfSingle = queueList == null
        )
    }

    fun playNextInQueue(track: CanonicalTrack) {
        _uiState.update { it.copy(contextMenuTrack = null) }
        if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
            engine.playNextInQueue(track)
            showToast("${track.title} diputar berikutnya")
        } else {
            enqueueTrack(track)
        }
    }

    fun enqueueTrack(track: CanonicalTrack) {
        _uiState.update { it.copy(contextMenuTrack = null) }
        if (_uiState.value.outputMode == ActiveOutputMode.LAN_DESKTOP || _uiState.value.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("enqueue", mapOf("track" to track.toJson()))
            showToast("Ditambahkan ke antrean")
            return
        }
        engine.enqueueEnd(track)
        showToast("${track.title} ditambahkan ke antrean")
    }

    fun startTrackRadio(track: CanonicalTrack) {
        _uiState.update { it.copy(contextMenuTrack = null) }
        playTrackStandalone(track, queueList = null, startIndex = 0)
        showToast("Memulai Radio ${track.title}")
    }

    private fun fetchLyricsForTrack(track: CanonicalTrack) {
        lyricsJob?.cancel()
        _uiState.update { it.copy(loadingLyrics = true, lyrics = RemoteLyrics(trackKey = track.stableKey)) }
        lyricsJob = viewModelScope.launch {
            // 1. Prefer Desktop DSP-aligned lyrics from Cloud if available
            val cloudAligned = if (_uiState.value.cloudUser != null) {
                cloudClient.pullCachedLyrics(track.stableKey)
            } else null

            val lyr = cloudAligned ?: lyricsRepo.fetchLyrics(track)
            if (_uiState.value.currentTrack?.stableKey == track.stableKey) {
                _uiState.update { it.copy(lyrics = lyr, loadingLyrics = false) }
            }
        }
    }

    fun togglePlay() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.togglePlayPause()
            ActiveOutputMode.CLOUD_REMOTE -> {
                cloudClient.sendConnectCommand("TOGGLE", _uiState.value.cloudActiveDeviceId)
                _uiState.update { it.copy(isPlaying = !it.isPlaying) }
            }
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("toggle")
        }
    }

    fun nextTrack() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.skipNext()
            ActiveOutputMode.CLOUD_REMOTE -> cloudClient.sendConnectCommand("NEXT", _uiState.value.cloudActiveDeviceId)
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("next")
        }
    }

    fun prevTrack() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.skipPrevious()
            ActiveOutputMode.CLOUD_REMOTE -> cloudClient.sendConnectCommand("PREV", _uiState.value.cloudActiveDeviceId)
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("prev")
        }
    }

    fun playQueueIndex(index: Int) {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.skipToQueueIndex(index)
            ActiveOutputMode.CLOUD_REMOTE -> {
                val q = _uiState.value.queue
                if (index in q.indices) {
                    cloudClient.sendConnectCommand(
                        "PLAY_TRACK",
                        _uiState.value.cloudActiveDeviceId,
                        JSONObject().put("track", q[index].toJson())
                    )
                }
            }
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> {
                lanClient.sendCommand("playQueueIndex", mapOf("index" to index))
            }
        }
    }

    fun seekToMs(ms: Long) {
        val clamped = ms.coerceAtLeast(0L)
        _uiState.update { it.copy(positionMs = clamped) }
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.seekToMs(clamped)
            ActiveOutputMode.CLOUD_REMOTE -> {
                cloudClient.sendConnectCommand(
                    "SEEK",
                    _uiState.value.cloudActiveDeviceId,
                    JSONObject().put("positionMs", clamped).put("positionSec", clamped / 1000.0)
                )
            }
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> {
                lanClient.sendCommand("seek", mapOf("positionSec" to (clamped / 1000.0)))
            }
        }
    }

    fun setVolume(v: Float) {
        val clamped = v.coerceIn(0f, 1f)
        _uiState.update { it.copy(volume = clamped) }
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> engine.setVolume(clamped)
            ActiveOutputMode.CLOUD_REMOTE -> {
                volumeDebounceJob?.cancel()
                volumeDebounceJob = viewModelScope.launch(Dispatchers.IO) {
                    delay(65L)
                    cloudClient.sendConnectCommand(
                        "VOLUME",
                        _uiState.value.cloudActiveDeviceId,
                        JSONObject().put("value", clamped.toDouble())
                    )
                }
            }
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> {
                volumeDebounceJob?.cancel()
                volumeDebounceJob = viewModelScope.launch(Dispatchers.IO) {
                    delay(65L)
                    lanClient.sendCommand("volume", mapOf("value" to clamped.toDouble()))
                }
            }
        }
    }

    fun toggleShuffle() {
        if (_uiState.value.outputMode == ActiveOutputMode.LAN_DESKTOP || _uiState.value.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("shuffle")
            return
        }
        engine.toggleShuffle()
    }

    fun cycleRepeat() {
        if (_uiState.value.outputMode == ActiveOutputMode.LAN_DESKTOP || _uiState.value.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("repeat")
            return
        }
        engine.cycleRepeat()
    }

    fun setAudioFx(preset: AudioFxPreset) {
        sessionStore.saveAudioFx(preset)
        engine.applyAudioFx(preset)
        showToast("Efek audio: ${preset.label}")
    }

    fun setOriginGlassPreset(preset: OriginGlassPreset) {
        sessionStore.saveOriginGlassPreset(preset)
        _uiState.update { it.copy(glassPreset = preset) }
        showToast("Gaya kaca Origin: ${preset.label}")
    }

    fun setEqPreset(preset: EqPreset) {
        val next = _uiState.value.audioStudio.copy(eqPreset = preset)
        updateAudioStudio(next)
        showToast("Equalizer: ${preset.label}")
    }

    fun setCustomEqBand(bandIndex: Int, gainDb: Float) {
        if (bandIndex !in 0..4) return
        val cur = _uiState.value.audioStudio
        val base = cur.effectiveBandsDb().toMutableList()
        base[bandIndex] = gainDb.coerceIn(-10f, 10f)
        updateAudioStudio(cur.copy(eqPreset = EqPreset.CUSTOM, customBandsDb = base))
    }

    fun setBassBoost(pct: Int) {
        val next = _uiState.value.audioStudio.copy(bassBoostPct = pct.coerceIn(0, 100))
        updateAudioStudio(next)
    }

    fun setClarityBoost(pct: Int) {
        val next = _uiState.value.audioStudio.copy(clarityPct = pct.coerceIn(0, 100))
        updateAudioStudio(next)
    }

    fun setCrossfadeSec(sec: Int) {
        val clamped = sec.coerceIn(0, 8)
        val next = _uiState.value.audioStudio.copy(crossfadeSec = clamped)
        updateAudioStudio(next)
        showToast(if (clamped == 0) "Crossfade dimatikan" else "Crossfade aktif: ${clamped}d")
    }

    private fun updateAudioStudio(settings: AudioStudioSettings) {
        sessionStore.saveAudioStudio(settings)
        engine.applyAudioStudio(settings)
        _uiState.update { it.copy(audioStudio = settings) }
    }

    fun removeQueueItemAt(index: Int) {
        if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
            engine.removeQueueItemAt(index)
        }
    }

    fun clearUpcomingQueue() {
        if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
            engine.clearUpcomingQueue()
            showToast("Antrean berikutnya dibersihkan")
        }
    }

    fun saveQueueAsPlaylist(rawName: String = "") {
        val tracks = _uiState.value.queue
        if (tracks.isEmpty()) return
        val currentTitle = _uiState.value.currentTrack?.title?.take(22)?.trim().orEmpty()
        val finalName = rawName.trim().ifBlank {
            if (currentTitle.isNotBlank()) "Antrean · $currentTitle" else "Antrean Mix"
        }
        val pl = LocalPlaylist(
            id = "pl_${UUID.randomUUID().toString().replace("-", "").take(10)}",
            name = finalName,
            cover = tracks.firstOrNull()?.thumbnail.orEmpty(),
            tracks = tracks,
            updatedAtMs = System.currentTimeMillis()
        )
        _uiState.update { it.copy(playlists = listOf(pl) + it.playlists) }
        persistLocalLibrary()
        if (_uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.pushPlaylist(pl) }
        }
        showToast("Disimpan sebagai playlist \"$finalName\"")
    }

    fun setSleepStopAtEndOfTrack(enabled: Boolean) {
        sleepTimerJob?.cancel()
        engine.sleepStopAtEndOfTrack = enabled
        _uiState.update { it.copy(sleepStopAtEndOfTrack = enabled, sleepTimerRemainingMin = null) }
        showToast(if (enabled) "Musik berhenti setelah lagu ini selesai" else "Timer akhir lagu dimatikan")
    }

    fun setSleepTimer(minutes: Int?) {
        sleepTimerJob?.cancel()
        engine.sleepStopAtEndOfTrack = false
        if (minutes == null || minutes <= 0) {
            _uiState.update { it.copy(sleepTimerRemainingMin = null, sleepStopAtEndOfTrack = false) }
            showToast("Sleep timer dimatikan")
            return
        }
        _uiState.update { it.copy(sleepTimerRemainingMin = minutes, sleepStopAtEndOfTrack = false) }
        showToast("Musik otomatis berhenti dalam $minutes menit")
        sleepTimerJob = viewModelScope.launch {
            var remaining = minutes
            while (remaining > 0 && isActive) {
                delay(60_000L)
                remaining -= 1
                _uiState.update { it.copy(sleepTimerRemainingMin = if (remaining > 0) remaining else null) }
            }
            if (isActive) {
                if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) engine.fadeOutAndPause(2400L)
                else togglePlay()
                showToast("Sleep timer selesai — pemutaran dijeda")
            }
        }
    }

    // ==================== OFFLINE DOWNLOADS & LIBRARY ====================

    fun toggleDownloadTrack(track: CanonicalTrack) {
        _uiState.update { it.copy(contextMenuTrack = null) }
        if (offlineManager.isDownloaded(track)) {
            offlineManager.removeDownload(track)
            showToast("Unduhan offline dihapus")
        } else {
            showToast("Mengunduh ${track.title} untuk offline...")
            offlineManager.downloadTrack(track) { ok ->
                viewModelScope.launch {
                    showToast(if (ok) "✓ ${track.title} tersimpan offline" else "Gagal mengunduh ${track.title}")
                }
            }
        }
    }

    fun downloadEntireCollection(tracks: List<CanonicalTrack>, label: String) {
        if (tracks.isEmpty()) return
        showToast("Mengunduh ${tracks.size} lagu dari $label...")
        offlineManager.downloadPlaylist(tracks) { done, total ->
            if (done == total) {
                viewModelScope.launch { showToast("✓ Semua lagu $label tersimpan offline") }
            }
        }
    }

    fun setLibraryFilter(filter: LibraryFilter) {
        _uiState.update { it.copy(libraryFilter = filter) }
    }

    fun updateCollectionSearch(query: String) {
        _uiState.update { it.copy(collectionSearchQuery = query) }
    }

    fun toggleLikeCurrent() {
        val tr = _uiState.value.currentTrack ?: return
        toggleLikeTrack(tr)
    }

    fun toggleLikeTrack(track: CanonicalTrack) {
        _uiState.update { it.copy(contextMenuTrack = null) }
        val cur = _uiState.value.likedTracks
        val exists = cur.any { it.stableKey == track.stableKey }
        val updated = if (exists) cur.filterNot { it.stableKey == track.stableKey } else listOf(track) + cur
        likedUpdatedAtMs = System.currentTimeMillis()
        _uiState.update { it.copy(likedTracks = updated) }
        persistLocalLibrary()
        showToast(if (exists) "Dihapus dari Lagu Disukai" else "Disimpan ke Lagu Disukai")
        if (_uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.pushLikedTracks(updated, likedUpdatedAtMs) }
        }
    }

    fun createPlaylist(name: String, initialTrack: CanonicalTrack? = null) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        val pl = LocalPlaylist(
            id = "pl_${UUID.randomUUID().toString().replace("-", "").take(10)}",
            name = clean,
            cover = initialTrack?.thumbnail.orEmpty(),
            tracks = listOfNotNull(initialTrack),
            updatedAtMs = System.currentTimeMillis()
        )
        _uiState.update { it.copy(playlists = listOf(pl) + it.playlists, addToPlaylistTrack = null) }
        persistLocalLibrary()
        showToast("Playlist \"$clean\" dibuat")
        if (_uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.pushPlaylist(pl) }
        }
    }

    fun deletePlaylist(playlistId: String) {
        val target = _uiState.value.playlists.firstOrNull { it.id == playlistId } ?: return
        _uiState.update {
            it.copy(
                playlists = it.playlists.filterNot { p -> p.id == playlistId },
                openPlaylistId = if (it.openPlaylistId == playlistId) null else it.openPlaylistId
            )
        }
        persistLocalLibrary()
        showToast("Playlist \"${target.name}\" dihapus")
        if (_uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.pushPlaylist(target, deleted = true) }
        }
    }

    fun addTrackToPlaylist(playlistId: String, track: CanonicalTrack) {
        var changed: LocalPlaylist? = null
        val updated = _uiState.value.playlists.map { pl ->
            if (pl.id == playlistId) {
                if (pl.tracks.any { it.stableKey == track.stableKey }) pl
                else pl.copy(
                    tracks = pl.tracks + track,
                    cover = pl.cover.ifBlank { track.thumbnail },
                    updatedAtMs = System.currentTimeMillis()
                ).also { changed = it }
            } else pl
        }
        _uiState.update { it.copy(playlists = updated, addToPlaylistTrack = null) }
        persistLocalLibrary()
        if (changed != null) {
            showToast("Ditambahkan ke ${changed!!.name}")
            if (_uiState.value.cloudUser != null) {
                viewModelScope.launch { cloudClient.pushPlaylist(changed!!) }
            }
        } else {
            showToast("Lagu sudah ada di playlist")
        }
    }

    fun removeTrackFromPlaylist(playlistId: String, trackKey: String) {
        var changed: LocalPlaylist? = null
        val updated = _uiState.value.playlists.map { pl ->
            if (pl.id == playlistId) {
                pl.copy(
                    tracks = pl.tracks.filterNot { it.stableKey == trackKey },
                    updatedAtMs = System.currentTimeMillis()
                ).also { changed = it }
            } else pl
        }
        _uiState.update { it.copy(playlists = updated) }
        persistLocalLibrary()
        if (changed != null && _uiState.value.cloudUser != null) {
            viewModelScope.launch { cloudClient.pushPlaylist(changed!!) }
        }
    }

    fun openPlaylist(playlistId: String?) {
        _uiState.update { it.copy(openPlaylistId = playlistId, openLikedView = false, openOfflineView = false, collectionSearchQuery = "") }
    }

    fun openLikedSongs(open: Boolean) {
        _uiState.update { it.copy(openLikedView = open, openPlaylistId = null, openOfflineView = false, collectionSearchQuery = "") }
    }

    fun openOfflineSongs(open: Boolean) {
        _uiState.update { it.copy(openOfflineView = open, openPlaylistId = null, openLikedView = false, collectionSearchQuery = "") }
    }

    private fun persistLocalLibrary() {
        val s = _uiState.value
        val snap = LocalLibrarySnapshot(
            likedTracks = s.likedTracks,
            playlists = s.playlists,
            recentHistory = s.recentHistory,
            searchHistory = s.searchHistory,
            likedUpdatedAtMs = likedUpdatedAtMs
        )
        viewModelScope.launch(Dispatchers.IO) { libraryStore.save(snap) }
    }

    // ==================== NESS ACCOUNT & MULTI-DEVICE SPOTIFY CONNECT ====================

    fun updateThisDeviceName(newName: String) {
        val clean = newName.trim().take(36)
        if (clean.isEmpty()) return
        sessionStore.saveCustomDeviceName(clean)
        cloudClient.deviceName = clean
        _uiState.update { it.copy(thisDeviceName = clean) }
        if (_uiState.value.cloudUser != null) {
            cloudClient.connectRealtime()
        }
        showToast("Nama perangkat diubah ke $clean")
    }

    fun signInCloud(email: String, password: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(cloudAuthBusy = true, cloudAuthError = "") }
            val res = cloudClient.signIn(email, password)
            if (res.ok && res.session != null) {
                sessionStore.saveCloudUser(res.session)
                _uiState.update { it.copy(cloudAuthBusy = false, cloudUser = res.session, cloudAuthError = "") }
                cloudClient.connectRealtime()
                syncWithCloud(silent = false)
                showToast("Masuk sebagai ${res.session.displayName}")
            } else {
                _uiState.update { it.copy(cloudAuthBusy = false, cloudAuthError = res.error) }
            }
        }
    }

    fun signUpCloud(email: String, password: String, displayName: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(cloudAuthBusy = true, cloudAuthError = "") }
            val res = cloudClient.signUp(email, password, displayName)
            if (res.ok && res.session != null) {
                sessionStore.saveCloudUser(res.session)
                _uiState.update { it.copy(cloudAuthBusy = false, cloudUser = res.session, cloudAuthError = "") }
                cloudClient.connectRealtime()
                syncWithCloud(silent = false)
                showToast("Akun NESS aktif! Gunakan akun ini di perangkat lain.")
            } else {
                _uiState.update { it.copy(cloudAuthBusy = false, cloudAuthError = res.error) }
            }
        }
    }

    fun signOutCloud() {
        cloudClient.signOut()
        sessionStore.clearCloudUser()
        _uiState.update {
            it.copy(
                cloudUser = null,
                cloudRealtimeConnected = false,
                onlineCloudDevices = emptyList(),
                cloudActiveDeviceId = "",
                outputMode = if (it.outputMode == ActiveOutputMode.CLOUD_REMOTE) ActiveOutputMode.LOCAL_PHONE else it.outputMode,
                activeDeviceLabel = if (it.outputMode == ActiveOutputMode.CLOUD_REMOTE) "HP Ini" else it.activeDeviceLabel
            )
        }
        showToast("Keluar dari akun NESS")
    }

    fun syncWithCloud(silent: Boolean = false) {
        if (_uiState.value.cloudUser == null) return
        viewModelScope.launch {
            _uiState.update { it.copy(cloudSyncBusy = true) }
            cloudClient.heartbeatDeviceRoster(_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE && _uiState.value.isPlaying)
            val pulled = cloudClient.pullLibrary()
            if (pulled != null) {
                val localMap = _uiState.value.playlists.associateBy { it.id }.toMutableMap()
                val toPush = mutableListOf<LocalPlaylist>()
                for (remotePl in pulled.playlists) {
                    val existing = localMap[remotePl.id]
                    if (existing == null || remotePl.updatedAtMs >= existing.updatedAtMs) {
                        localMap[remotePl.id] = remotePl
                    } else {
                        toPush.add(existing)
                    }
                }
                val remoteIds = pulled.playlists.map { it.id }.toSet()
                for (localPl in _uiState.value.playlists) {
                    if (localPl.id !in remoteIds) toPush.add(localPl)
                }
                val mergedPlaylists = localMap.values.sortedByDescending { it.updatedAtMs }

                val mergedLiked = if (pulled.likedUpdatedAtMs >= likedUpdatedAtMs && pulled.likedTracks.isNotEmpty()) {
                    likedUpdatedAtMs = pulled.likedUpdatedAtMs
                    pulled.likedTracks
                } else {
                    if (_uiState.value.likedTracks.isNotEmpty()) {
                        cloudClient.pushLikedTracks(_uiState.value.likedTracks, likedUpdatedAtMs.coerceAtLeast(System.currentTimeMillis()))
                    }
                    _uiState.value.likedTracks
                }

                for (pl in toPush) cloudClient.pushPlaylist(pl)

                _uiState.update {
                    it.copy(
                        playlists = mergedPlaylists,
                        likedTracks = mergedLiked,
                        cloudSyncBusy = false,
                        lastSyncLabel = "Tersinkron · ${mergedPlaylists.size} playlist"
                    )
                }
                persistLocalLibrary()
                if (!silent) showToast("Pustaka & perangkat tersinkron")
            } else {
                _uiState.update { it.copy(cloudSyncBusy = false) }
                if (!silent) showToast("Gagal menyinkronkan pustaka")
            }

            cloudClient.fetchPlaybackSession()?.let { sess ->
                lastCloudRemoteSnapshot = sess
                val isOtherPlaying = sess.activeDeviceId.isNotBlank() && sess.activeDeviceId != deviceId && sess.isPlaying
                if (isOtherPlaying && !_uiState.value.isPlaying) {
                    _uiState.update {
                        it.copy(
                            outputMode = ActiveOutputMode.CLOUD_REMOTE,
                            activeDeviceLabel = sess.activeDeviceName.ifBlank { "Perangkat Lain" },
                            cloudActiveDeviceId = sess.activeDeviceId,
                            currentTrack = sess.track,
                            queue = sess.queue.ifEmpty { listOfNotNull(sess.track) },
                            queueIndex = sess.queueIndex,
                            isPlaying = true,
                            positionMs = sess.livePositionMs(),
                            durationMs = sess.durationMs
                        )
                    }
                    sess.track?.let { fetchLyricsForTrack(it) }
                } else if (_uiState.value.currentTrack == null && sess.track != null) {
                    _uiState.update {
                        it.copy(
                            currentTrack = sess.track,
                            queue = sess.queue.ifEmpty { listOf(sess.track) },
                            queueIndex = sess.queueIndex,
                            positionMs = sess.livePositionMs(),
                            durationMs = sess.durationMs
                        )
                    }
                    fetchLyricsForTrack(sess.track)
                }
            }
        }
    }

    private fun scheduleCloudStatePublish(immediate: Boolean = false) {
        if (_uiState.value.cloudUser == null || !_uiState.value.cloudRealtimeConnected) return
        if (_uiState.value.outputMode != ActiveOutputMode.LOCAL_PHONE) return
        cloudPublishJob?.cancel()
        cloudPublishJob = viewModelScope.launch(Dispatchers.IO) {
            if (!immediate) delay(320L)
            val s = _uiState.value
            val state = CloudPlaybackState(
                activeDeviceId = deviceId,
                activeDeviceName = s.thisDeviceName,
                activeDeviceType = "android",
                track = s.currentTrack,
                queue = s.queue.take(30),
                queueIndex = s.queueIndex,
                isPlaying = s.isPlaying,
                positionMs = engine.currentPositionMs(),
                durationMs = engine.currentDurationMs().takeIf { it > 0L } ?: s.durationMs,
                playbackRate = s.audioFx.speed.toDouble(),
                volume = s.volume,
                updatedAtMs = System.currentTimeMillis()
            )
            cloudClient.publishPlaybackSession(state)
        }
    }

    fun switchToThisPhone() {
        val s = _uiState.value
        val track = s.currentTrack
        val posMs = s.positionMs
        if (s.outputMode == ActiveOutputMode.CLOUD_REMOTE && s.cloudActiveDeviceId.isNotBlank()) {
            cloudClient.sendConnectCommand("RELEASE_PLAYBACK", s.cloudActiveDeviceId)
        } else if (s.outputMode == ActiveOutputMode.LAN_DESKTOP || s.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("pause")
        }
        _uiState.update {
            it.copy(
                outputMode = ActiveOutputMode.LOCAL_PHONE,
                activeDeviceLabel = "HP Ini",
                cloudActiveDeviceId = deviceId,
                deviceSheetOpen = false
            )
        }
        if (track != null) {
            engine.playQueue(
                tracks = s.queue.ifEmpty { listOf(track) },
                startIndex = s.queueIndex.coerceIn(0, (s.queue.size - 1).coerceAtLeast(0)),
                startPositionMs = posMs,
                autoPlay = true,
                fetchRadioIfSingle = s.queue.size <= 1
            )
        }
        showToast("Suara dipindah ke HP ini")
    }

    fun transferToCloudDevice(target: CloudPresenceDevice) {
        if (target.isSelf) {
            switchToThisPhone()
            return
        }
        val s = _uiState.value
        val curPos = if (s.outputMode == ActiveOutputMode.LOCAL_PHONE) engine.currentPositionMs() else s.positionMs
        engine.setPlaying(false)

        if (s.currentTrack != null) {
            val payload = JSONObject().apply {
                put("track", s.currentTrack.toJson())
                put("queue", JSONArray().apply { s.queue.take(30).forEach { put(it.toJson()) } })
                put("queueIndex", s.queueIndex)
                put("positionMs", curPos)
                put("isPlaying", true)
            }
            cloudClient.sendConnectCommand("TRANSFER_IN", target.deviceId, payload)
        }
        _uiState.update {
            it.copy(
                outputMode = ActiveOutputMode.CLOUD_REMOTE,
                activeDeviceLabel = target.deviceName,
                cloudActiveDeviceId = target.deviceId,
                deviceSheetOpen = false
            )
        }
        showToast("Mengendalikan & memutar di ${target.deviceName}")
    }

    // ==================== OPTIONAL LAN & SMART TV BRIDGE ====================

    fun refreshLanDiscovery() {
        discovery.stopDiscovery()
        discovery.startDiscovery()
    }

    fun pairLanPin(rawHost: String, rawPin: String) {
        val base = ProtocolParser.normalizeManualBaseUrl(rawHost)
        val pin = rawPin.filter { it.isDigit() }
        if (base.isBlank() || pin.length != 6) {
            _uiState.update { it.copy(lanPairError = "Isi IP PC & 6 angka PIN dari NESS Desktop.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(lanPairBusy = true, lanPairError = "") }
            val res = lanClient.pair(base, pin = pin)
            if (res.ok && res.session != null) {
                sessionStore.save(res.session)
                _uiState.update { it.copy(lanPairBusy = false, lanPaired = true, lanDesktopName = res.session.desktopName, lanPairError = "") }
                lanClient.connectWebSocket()
                importPlaylistsFromLanDesktop()
                showToast("Wi-Fi LAN terhubung ke ${res.session.desktopName}")
            } else {
                _uiState.update { it.copy(lanPairBusy = false, lanPairError = res.error) }
            }
        }
    }

    fun importPlaylistsFromLanDesktop() {
        if (!_uiState.value.lanPaired) return
        viewModelScope.launch {
            val summaries = lanClient.fetchPlaylists()
            if (summaries.isEmpty()) return@launch
            val map = _uiState.value.playlists.associateBy { it.id }.toMutableMap()
            var importedCount = 0
            for (sum in summaries) {
                val det = lanClient.fetchPlaylistDetail(sum.id) ?: continue
                val pl = LocalPlaylist(
                    id = det.id,
                    name = det.name,
                    cover = det.cover.ifBlank { det.tracks.firstOrNull()?.thumbnail.orEmpty() },
                    tracks = det.tracks,
                    updatedAtMs = System.currentTimeMillis()
                )
                map[det.id] = pl
                if (_uiState.value.cloudUser != null) cloudClient.pushPlaylist(pl)
                importedCount++
            }
            if (importedCount > 0) {
                _uiState.update { it.copy(playlists = map.values.sortedByDescending { p -> p.updatedAtMs }) }
                persistLocalLibrary()
                showToast("$importedCount playlist PC tersimpan di HP & Cloud")
            }
        }
    }

    fun scanSmartTvs() {
        if (!_uiState.value.lanPaired) return
        viewModelScope.launch {
            _uiState.update { it.copy(scanningTvs = true) }
            val tvs = lanClient.discoverTvs()
            _uiState.update { it.copy(discoveredTvs = tvs, scanningTvs = false) }
        }
    }

    fun switchToLanDesktopOrTv(target: String, tvDevice: TvDevice? = null) {
        engine.setPlaying(false)
        val extra = buildMap<String, Any?> {
            put("target", target)
            if (tvDevice != null) put("deviceId", tvDevice.id)
        }
        lanClient.sendCommand("setOutputTarget", extra)
        _uiState.update {
            it.copy(
                outputMode = if (target == "cast") ActiveOutputMode.LAN_CAST else ActiveOutputMode.LAN_DESKTOP,
                activeDeviceLabel = if (target == "cast") "TV: ${tvDevice?.name ?: "Smart TV"}" else it.lanDesktopName,
                deviceSheetOpen = false
            )
        }
        showToast(if (target == "cast") "Memutar di ${tvDevice?.name ?: "Smart TV"}" else "Kontrol aktif: ${_uiState.value.lanDesktopName}")
    }

    fun disconnectLan() {
        viewModelScope.launch {
            lanPhoneAudio.stopAndClear()
            lanClient.unpair()
            sessionStore.clear()
            _uiState.update {
                it.copy(
                    lanPaired = false,
                    lanStatus = ConnectionStatus.DISCONNECTED,
                    lanSnapshot = null,
                    discoveredTvs = emptyList(),
                    outputMode = if (it.outputMode == ActiveOutputMode.LAN_DESKTOP || it.outputMode == ActiveOutputMode.LAN_CAST) ActiveOutputMode.LOCAL_PHONE else it.outputMode,
                    activeDeviceLabel = if (it.outputMode == ActiveOutputMode.LAN_DESKTOP || it.outputMode == ActiveOutputMode.LAN_CAST) "HP Ini" else it.activeDeviceLabel
                )
            }
            showToast("Koneksi Wi-Fi LAN diputus")
        }
    }

    fun resolveArtworkUrl(raw: String?): String? {
        val s = raw?.trim().orEmpty()
        if (s.isEmpty()) return null
        if (s.startsWith("http://", true) || s.startsWith("https://", true)) return s
        return lanClient.artProxyUrl(s)
    }

    override fun onCleared() {
        discovery.stopDiscovery()
        lanPhoneAudio.release()
        cloudClient.disconnectRealtime()
        lanClient.disconnect()
        super.onCleared()
    }
}
