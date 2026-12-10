package io.github.ness.mobile.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.CloudConfig
import io.github.ness.mobile.data.CloudPlaybackState
import io.github.ness.mobile.data.CloudPresenceDevice
import io.github.ness.mobile.data.CloudUserSession
import io.github.ness.mobile.data.ConnectionStatus
import io.github.ness.mobile.data.DiscoveredDesktop
import io.github.ness.mobile.data.HomeShelf
import io.github.ness.mobile.data.InnerTubeClient
import io.github.ness.mobile.data.LanDiscoveryManager
import io.github.ness.mobile.data.LocalLibrarySnapshot
import io.github.ness.mobile.data.LocalLibraryStore
import io.github.ness.mobile.data.LocalPlaylist
import io.github.ness.mobile.data.LyricsRepository
import io.github.ness.mobile.data.NessConnectClient
import io.github.ness.mobile.data.PlaybackSnapshot
import io.github.ness.mobile.data.ProtocolParser
import io.github.ness.mobile.data.RemoteLyrics
import io.github.ness.mobile.data.SessionStore
import io.github.ness.mobile.data.SupabaseCloudClient
import io.github.ness.mobile.data.TvDevice
import io.github.ness.mobile.player.PhoneAudioCoordinator
import io.github.ness.mobile.player.StandalonePlayerController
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

data class NessUiState(
    // Navigation & overlays
    val activeTab: MainTab = MainTab.HOME,
    val playerExpanded: Boolean = false,
    val playerStage: PlayerStage = PlayerStage.COVER,
    val deviceSheetOpen: Boolean = false,
    val fxSheetOpen: Boolean = false,
    val addToPlaylistTrack: CanonicalTrack? = null,
    val toastMessage: String? = null,

    // Home Feed (100% Standalone YT Music)
    val selectedMood: String? = null,
    val homeShelves: List<HomeShelf> = emptyList(),
    val loadingHome: Boolean = true,
    val homeError: String? = null,

    // Search (100% Standalone YT Music)
    val searchQuery: String = "",
    val searchSongsOnly: Boolean = true,
    val searching: Boolean = false,
    val searchResults: List<CanonicalTrack> = emptyList(),
    val searchHistory: List<String> = emptyList(),

    // Local + Cloud Synced Library
    val likedTracks: List<CanonicalTrack> = emptyList(),
    val playlists: List<LocalPlaylist> = emptyList(),
    val recentHistory: List<CanonicalTrack> = emptyList(),
    val openPlaylistId: String? = null,
    val openLikedView: Boolean = false,

    // Active Playback Unified State (Local Phone OR Cloud Remote OR LAN Remote)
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
    val repeatMode: String = "off", // "off" | "all" | "one"
    val lyrics: RemoteLyrics = RemoteLyrics(),
    val loadingLyrics: Boolean = false,
    val audioFx: AudioFxPreset = AudioFxPreset.NORMAL,
    val sleepTimerRemainingMin: Int? = null,

    // NESS Cloud Account (Supabase Auth + Postgres Sync + Spotify Connect Realtime)
    val cloudConfig: CloudConfig = CloudConfig(),
    val cloudUser: CloudUserSession? = null,
    val cloudRealtimeConnected: Boolean = false,
    val cloudAuthBusy: Boolean = false,
    val cloudAuthError: String = "",
    val cloudSyncBusy: Boolean = false,
    val lastSyncLabel: String = "",
    val onlineCloudDevices: List<CloudPresenceDevice> = emptyList(),
    val cloudActiveDeviceId: String = "",

    // Hybrid LAN / Smart TV Bridge (Optional, never blocks app!)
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
}

class NessViewModel(application: Application) : AndroidViewModel(application) {
    private val sessionStore = SessionStore(application)
    private val libraryStore = LocalLibraryStore(application)
    private val innerTube = InnerTubeClient()
    private val lyricsRepo = LyricsRepository()
    private val discovery = LanDiscoveryManager(application)

    val deviceId: String = sessionStore.getOrCreateDeviceId()

    private val _uiState: MutableStateFlow<NessUiState> = MutableStateFlow(NessUiState())
    val uiState: StateFlow<NessUiState> = _uiState.asStateFlow()

    val cloudClient: SupabaseCloudClient = SupabaseCloudClient(
        scope = viewModelScope,
        deviceId = deviceId,
        onSessionRefreshed = { sessionStore.saveCloudUser(it) }
    )

    val lanClient: NessConnectClient = NessConnectClient(
        scope = viewModelScope,
        onSelfClientId = { cid -> sessionStore.updateClientId(cid) }
    )

    private val standalonePlayer: StandalonePlayerController = StandalonePlayerController(
        context = application,
        onTrackEnded = { viewModelScope.launch { handleLocalTrackEnded() } }
    )

    private val lanPhoneAudio: PhoneAudioCoordinator = PhoneAudioCoordinator(application, lanClient)

    private var toastJob: Job? = null
    private var playResolveJob: Job? = null
    private var lyricsJob: Job? = null
    private var sleepTimerJob: Job? = null
    private var volumeDebounceJob: Job? = null
    private var cloudPublishJob: Job? = null
    private var lastCloudRemoteSnapshot: CloudPlaybackState? = null
    private var likedUpdatedAtMs: Long = 0L

    init {
        // 1. Hydrate local library & preferences immediately (instant offline launch!)
        val localLib = libraryStore.load()
        likedUpdatedAtMs = localLib.likedUpdatedAtMs
        val savedFx = sessionStore.loadAudioFx()
        val savedCloudCfg = sessionStore.loadCloudConfig()
        val savedCloudUser = sessionStore.loadCloudUser()

        _uiState.update {
            it.copy(
                likedTracks = localLib.likedTracks,
                playlists = localLib.playlists,
                recentHistory = localLib.recentHistory,
                searchHistory = localLib.searchHistory,
                audioFx = savedFx,
                cloudConfig = savedCloudCfg,
                cloudUser = savedCloudUser
            )
        }

        // 2. Fetch live standalone Home feed from YouTube Music immediately
        loadHomeFeed()

        // 3. Connect Supabase Cloud if already configured & signed in
        cloudClient.configure(savedCloudCfg, savedCloudUser)
        if (savedCloudCfg.isConfigured && savedCloudUser != null) {
            cloudClient.connectRealtime()
            viewModelScope.launch { syncWithCloud(silent = true) }
        }

        // 4. Restore optional LAN session in background (never blocks UI!)
        val savedLan = sessionStore.load()
        if (savedLan != null) {
            lanClient.configure(savedLan)
            _uiState.update { it.copy(lanPaired = true, lanDesktopName = savedLan.desktopName) }
            lanClient.connectWebSocket()
        }

        observeStreams()
    }

    private fun observeStreams() {
        // Observe Local Media3 ExoPlayer status
        viewModelScope.launch {
            standalonePlayer.status.collectLatest { st ->
                if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                    _uiState.update { cur ->
                        val fallbackDur = (cur.currentTrack?.durationSec ?: 0.0) * 1000.0
                        cur.copy(
                            isPlaying = st.isPlaying,
                            isBuffering = st.isBuffering,
                            positionMs = st.positionMs,
                            durationMs = if (st.durationMs > 0L) st.durationMs else fallbackDur.toLong()
                        )
                    }
                }
            }
        }

        // Smooth 15Hz live position ticker for karaoke lyrics & scrubber
        viewModelScope.launch {
            while (isActive) {
                val s = _uiState.value
                when (s.outputMode) {
                    ActiveOutputMode.LOCAL_PHONE -> {
                        if (s.isPlaying || s.isBuffering) {
                            standalonePlayer.pollPosition()
                            delay(66L)
                        } else {
                            delay(260L)
                        }
                    }
                    ActiveOutputMode.CLOUD_REMOTE -> {
                        val snap = lastCloudRemoteSnapshot
                        if (snap != null && snap.isPlaying) {
                            _uiState.update { it.copy(positionMs = snap.livePositionMs()) }
                            delay(66L)
                        } else {
                            delay(260L)
                        }
                    }
                    ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> {
                        val snap = s.lanSnapshot
                        if (snap != null && snap.isPlaying) {
                            _uiState.update { it.copy(positionMs = snap.livePositionMs()) }
                            delay(66L)
                        } else {
                            delay(260L)
                        }
                    }
                }
            }
        }

        // Observe Cloud Realtime connection & online devices (Presence)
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

        // Observe Cloud Playback State from other devices on the same account (Spotify Connect!)
        viewModelScope.launch {
            cloudClient.remotePlaybackState.collectLatest { remote ->
                if (remote == null) return@collectLatest
                lastCloudRemoteSnapshot = remote
                _uiState.update { it.copy(cloudActiveDeviceId = remote.activeDeviceId) }
                val isOtherDevice = remote.activeDeviceId.isNotBlank() && remote.activeDeviceId != deviceId
                if (isOtherDevice && (_uiState.value.outputMode == ActiveOutputMode.CLOUD_REMOTE || !_uiState.value.isPlaying)) {
                    // If phone isn't actively playing locally (or already following remote), mirror remote state!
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
                                volume = remote.volume
                            )
                        }
                        if (remote.track != null && remote.track.stableKey != prevTrackKey) {
                            fetchLyricsForTrack(remote.track)
                        }
                    }
                }
            }
        }

        // Observe incoming Spotify-Connect commands targeted at THIS phone from Laptop/other device!
        viewModelScope.launch {
            cloudClient.incomingCommands.collect { cmd ->
                if (cmd.targetDeviceId.isNotBlank() && cmd.targetDeviceId != deviceId && cmd.action != "RELEASE_PLAYBACK") {
                    return@collect
                }
                when (cmd.action) {
                    "RELEASE_PLAYBACK" -> {
                        if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                            standalonePlayer.setPlaying(false)
                            val newOwnerName = cmd.payload.optString("senderDeviceName", "Perangkat Lain")
                            val newOwnerId = cmd.senderDeviceId
                            _uiState.update {
                                it.copy(
                                    outputMode = ActiveOutputMode.CLOUD_REMOTE,
                                    activeDeviceLabel = newOwnerName,
                                    cloudActiveDeviceId = newOwnerId,
                                    isPlaying = false
                                )
                            }
                            showToast("Pemutaran pindah ke $newOwnerName")
                        }
                    }
                    "TRANSFER_IN" -> {
                        val trackObj = cmd.payload.optJSONObject("track")
                        val track = ProtocolParser.parseTrack(trackObj) ?: return@collect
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
                        playLocalTrack(track, queue, qIdx, startPositionMs = posMs, autoPlay = shouldPlay, fetchRadio = queue.size <= 1)
                        showToast("Lanjut memutar di HP ini")
                    }
                    "TOGGLE" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) togglePlay()
                    "PLAY" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        standalonePlayer.setPlaying(true)
                        scheduleCloudStatePublish()
                    }
                    "PAUSE" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        standalonePlayer.setPlaying(false)
                        scheduleCloudStatePublish()
                    }
                    "NEXT" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) nextTrack()
                    "PREV" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) prevTrack()
                    "SEEK" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        val ms = cmd.payload.optLong("positionMs", (cmd.payload.optDouble("positionSec", 0.0) * 1000.0).toLong())
                        seekToMs(ms)
                    }
                    "VOLUME" -> if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        setVolume(cmd.payload.optDouble("value", 0.85).toFloat())
                    }
                    "PLAY_TRACK" -> {
                        val tr = ProtocolParser.parseTrack(cmd.payload.optJSONObject("track"))
                        if (tr != null) playTrackStandalone(tr)
                    }
                }
            }
        }

        // Observe optional LAN discovery & LAN Desktop state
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
                    } else {
                        snap.desktopName
                    }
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

    // ==================== NAVIGATION & UI ====================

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
        if (tab == MainTab.ACCOUNT) discovery.startDiscovery()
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
            discovery.startDiscovery()
            if (_uiState.value.lanPaired) scanSmartTvs()
        }
    }

    fun openFxSheet(open: Boolean) {
        _uiState.update { it.copy(fxSheetOpen = open) }
    }

    fun openAddToPlaylistSheet(track: CanonicalTrack?) {
        _uiState.update { it.copy(addToPlaylistTrack = track) }
    }

    // ==================== HOME & SEARCH (STANDALONE) ====================

    fun loadHomeFeed(mood: String? = _uiState.value.selectedMood) {
        viewModelScope.launch {
            _uiState.update { it.copy(selectedMood = mood, loadingHome = true, homeError = null) }
            val shelves = innerTube.fetchHomeShelves(mood)
            if (shelves.isEmpty()) {
                _uiState.update {
                    it.copy(
                        loadingHome = false,
                        homeError = "Gagal memuat beranda YouTube Music. Periksa koneksi internet lalu coba lagi."
                    )
                }
            } else {
                _uiState.update { it.copy(homeShelves = shelves, loadingHome = false, homeError = null) }
            }
        }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun setSearchSongsOnly(songsOnly: Boolean) {
        _uiState.update { it.copy(searchSongsOnly = songsOnly) }
        if (_uiState.value.searchQuery.isNotBlank()) runSearch()
    }

    fun runSearch(overrideQuery: String? = null) {
        val q = (overrideQuery ?: _uiState.value.searchQuery).trim()
        if (q.isEmpty()) return
        val newHistory = (listOf(q) + _uiState.value.searchHistory.filterNot { it.equals(q, true) }).take(12)
        _uiState.update { it.copy(searchQuery = q, searching = true, searchHistory = newHistory) }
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

    // ==================== PLAYBACK ENGINE (LOCAL + CLOUD + LAN) ====================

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
                showToast("Memutar ${track.title} di ${_uiState.value.activeDeviceLabel}")
                return
            }
        } else if (mode == ActiveOutputMode.LAN_DESKTOP || mode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("playTrack", mapOf("track" to track.toJson()))
            showToast("Memutar ${track.title} di ${_uiState.value.activeDeviceLabel}")
            return
        }

        val finalQueue = queueList?.takeIf { it.isNotEmpty() } ?: listOf(track)
        val idx = startIndex.coerceIn(0, finalQueue.lastIndex)
        playLocalTrack(
            track = finalQueue[idx],
            queue = finalQueue,
            index = idx,
            startPositionMs = 0L,
            autoPlay = true,
            fetchRadio = queueList == null
        )
    }

    private fun playLocalTrack(
        track: CanonicalTrack,
        queue: List<CanonicalTrack>,
        index: Int,
        startPositionMs: Long = 0L,
        autoPlay: Boolean = true,
        fetchRadio: Boolean = false
    ) {
        playResolveJob?.cancel()
        val updatedHistory = (listOf(track) + _uiState.value.recentHistory.filterNot { it.stableKey == track.stableKey }).take(60)
        _uiState.update {
            it.copy(
                outputMode = ActiveOutputMode.LOCAL_PHONE,
                activeDeviceLabel = "HP Ini",
                cloudActiveDeviceId = deviceId,
                currentTrack = track,
                queue = queue,
                queueIndex = index,
                isBuffering = true,
                positionMs = startPositionMs,
                durationMs = (track.durationSec * 1000.0).toLong().coerceAtLeast(0L),
                recentHistory = updatedHistory
            )
        }
        persistLocalLibrary()
        fetchLyricsForTrack(track)

        // Notify other cloud devices on same account to pause so only 1 device plays!
        if (_uiState.value.cloudRealtimeConnected) {
            cloudClient.sendConnectCommand("RELEASE_PLAYBACK", targetDeviceId = "")
        }

        playResolveJob = viewModelScope.launch {
            val resolved = innerTube.resolveAudioStream(track)
            if (resolved == null) {
                _uiState.update { it.copy(isBuffering = false, isPlaying = false) }
                showToast("Stream lagu ini gagal dimuat — coba lagu lain")
                return@launch
            }
            standalonePlayer.playStream(
                track = track,
                streamUrl = resolved.url,
                userAgent = resolved.userAgent,
                startPositionMs = startPositionMs,
                autoPlay = autoPlay,
                fxPreset = _uiState.value.audioFx
            )
            scheduleCloudStatePublish(immediate = true)

            if (fetchRadio && resolved.videoId.length == 11) {
                val radio = innerTube.fetchUpNextRadio(resolved.videoId, limit = 35)
                if (radio.isNotEmpty() && _uiState.value.currentTrack?.stableKey == track.stableKey) {
                    val mergedQueue = listOf(track) + radio.filterNot { it.stableKey == track.stableKey }
                    _uiState.update { it.copy(queue = mergedQueue, queueIndex = 0) }
                    scheduleCloudStatePublish()
                }
            }
        }
    }

    private fun fetchLyricsForTrack(track: CanonicalTrack) {
        lyricsJob?.cancel()
        _uiState.update { it.copy(loadingLyrics = true, lyrics = RemoteLyrics(trackKey = track.stableKey)) }
        lyricsJob = viewModelScope.launch {
            val lyr = lyricsRepo.fetchLyrics(track)
            if (_uiState.value.currentTrack?.stableKey == track.stableKey) {
                _uiState.update { it.copy(lyrics = lyr, loadingLyrics = false) }
            }
        }
    }

    private fun handleLocalTrackEnded() {
        val s = _uiState.value
        if (s.outputMode != ActiveOutputMode.LOCAL_PHONE) return
        if (s.repeatMode == "one" && s.currentTrack != null) {
            standalonePlayer.seekToMs(0L)
            standalonePlayer.setPlaying(true)
            return
        }
        nextTrack()
    }

    fun togglePlay() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> {
                standalonePlayer.togglePlayPause()
                scheduleCloudStatePublish(immediate = true)
            }
            ActiveOutputMode.CLOUD_REMOTE -> {
                cloudClient.sendConnectCommand("TOGGLE", _uiState.value.cloudActiveDeviceId)
                _uiState.update { it.copy(isPlaying = !it.isPlaying) }
            }
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("toggle")
        }
    }

    fun nextTrack() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> {
                val q = _uiState.value.queue
                if (q.isEmpty()) return
                val nextIdx = if (_uiState.value.shuffle && q.size > 1) {
                    (q.indices - _uiState.value.queueIndex).random()
                } else {
                    val candidate = _uiState.value.queueIndex + 1
                    when {
                        candidate < q.size -> candidate
                        _uiState.value.repeatMode == "all" -> 0
                        else -> return
                    }
                }
                playLocalTrack(q[nextIdx], q, nextIdx)
            }
            ActiveOutputMode.CLOUD_REMOTE -> cloudClient.sendConnectCommand("NEXT", _uiState.value.cloudActiveDeviceId)
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("next")
        }
    }

    fun prevTrack() {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> {
                if (_uiState.value.positionMs > 4000L) {
                    seekToMs(0L)
                    return
                }
                val q = _uiState.value.queue
                if (q.isEmpty()) return
                val prevIdx = (_uiState.value.queueIndex - 1).coerceAtLeast(0)
                playLocalTrack(q[prevIdx], q, prevIdx)
            }
            ActiveOutputMode.CLOUD_REMOTE -> cloudClient.sendConnectCommand("PREV", _uiState.value.cloudActiveDeviceId)
            ActiveOutputMode.LAN_DESKTOP, ActiveOutputMode.LAN_CAST -> lanClient.sendCommand("prev")
        }
    }

    fun playQueueIndex(index: Int) {
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> {
                val q = _uiState.value.queue
                if (index in q.indices) playLocalTrack(q[index], q, index)
            }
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

    fun enqueueTrack(track: CanonicalTrack) {
        if (_uiState.value.outputMode == ActiveOutputMode.LAN_DESKTOP || _uiState.value.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("enqueue", mapOf("track" to track.toJson()))
            showToast("Ditambahkan ke antrean")
            return
        }
        val curQ = _uiState.value.queue
        val updated = curQ + track
        _uiState.update { it.copy(queue = updated) }
        showToast("${track.title} ditambahkan ke antrean")
    }

    fun seekToMs(ms: Long) {
        val clamped = ms.coerceAtLeast(0L)
        _uiState.update { it.copy(positionMs = clamped) }
        when (_uiState.value.outputMode) {
            ActiveOutputMode.LOCAL_PHONE -> {
                standalonePlayer.seekToMs(clamped)
                scheduleCloudStatePublish()
            }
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
            ActiveOutputMode.LOCAL_PHONE -> standalonePlayer.setVolume(clamped)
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
        _uiState.update { it.copy(shuffle = !it.shuffle) }
    }

    fun cycleRepeat() {
        if (_uiState.value.outputMode == ActiveOutputMode.LAN_DESKTOP || _uiState.value.outputMode == ActiveOutputMode.LAN_CAST) {
            lanClient.sendCommand("repeat")
            return
        }
        val next = when (_uiState.value.repeatMode) {
            "off" -> "all"
            "all" -> "one"
            else -> "off"
        }
        _uiState.update { it.copy(repeatMode = next) }
    }

    fun setAudioFx(preset: AudioFxPreset) {
        sessionStore.saveAudioFx(preset)
        _uiState.update { it.copy(audioFx = preset) }
        standalonePlayer.applyAudioFx(preset)
        showToast("Efek audio: ${preset.label}")
    }

    fun setSleepTimer(minutes: Int?) {
        sleepTimerJob?.cancel()
        if (minutes == null || minutes <= 0) {
            _uiState.update { it.copy(sleepTimerRemainingMin = null) }
            showToast("Sleep timer dimatikan")
            return
        }
        _uiState.update { it.copy(sleepTimerRemainingMin = minutes) }
        showToast("Musik otomatis berhenti dalam $minutes menit")
        sleepTimerJob = viewModelScope.launch {
            var remaining = minutes
            while (remaining > 0 && isActive) {
                delay(60_000L)
                remaining -= 1
                _uiState.update { it.copy(sleepTimerRemainingMin = if (remaining > 0) remaining else null) }
            }
            if (isActive) {
                if (_uiState.value.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                    standalonePlayer.setPlaying(false)
                } else {
                    togglePlay()
                }
                showToast("Sleep timer selesai — pemutaran dijeda")
            }
        }
    }

    // ==================== LIBRARY & PLAYLISTS (LOCAL + CLOUD SYNC) ====================

    fun toggleLikeCurrent() {
        val tr = _uiState.value.currentTrack ?: return
        toggleLikeTrack(tr)
    }

    fun toggleLikeTrack(track: CanonicalTrack) {
        val cur = _uiState.value.likedTracks
        val exists = cur.any { it.stableKey == track.stableKey }
        val updated = if (exists) cur.filterNot { it.stableKey == track.stableKey } else listOf(track) + cur
        likedUpdatedAtMs = System.currentTimeMillis()
        _uiState.update { it.copy(likedTracks = updated) }
        persistLocalLibrary()
        showToast(if (exists) "Dihapus dari Lagu Disukai" else "Disimpan ke Lagu Disukai")
        if (_uiState.value.cloudUser != null && _uiState.value.cloudConfig.isConfigured) {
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
        if (_uiState.value.cloudUser != null && _uiState.value.cloudConfig.isConfigured) {
            viewModelScope.launch { cloudClient.pushPlaylist(pl) }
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
            if (_uiState.value.cloudUser != null && _uiState.value.cloudConfig.isConfigured) {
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
        if (changed != null && _uiState.value.cloudUser != null && _uiState.value.cloudConfig.isConfigured) {
            viewModelScope.launch { cloudClient.pushPlaylist(changed!!) }
        }
    }

    fun openPlaylist(playlistId: String?) {
        _uiState.update { it.copy(openPlaylistId = playlistId, openLikedView = false) }
    }

    fun openLikedSongs(open: Boolean) {
        _uiState.update { it.copy(openLikedView = open, openPlaylistId = null) }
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

    // ==================== NESS CLOUD ACCOUNT (SUPABASE) & SPOTIFY CONNECT ====================

    fun saveCloudConfig(rawUrl: String, rawAnonKey: String) {
        val cleanUrl = ProtocolParser.normalizeSupabaseUrl(rawUrl)
        val cleanKey = rawAnonKey.trim()
        if (cleanUrl.isBlank() || cleanKey.length < 20) {
            _uiState.update { it.copy(cloudAuthError = "URL Supabase (https://...supabase.co) atau Anon Key belum valid.") }
            return
        }
        val cfg = CloudConfig(cleanUrl, cleanKey)
        sessionStore.saveCloudConfig(cfg)
        cloudClient.configure(cfg, _uiState.value.cloudUser)
        _uiState.update { it.copy(cloudConfig = cfg, cloudAuthError = "") }
        showToast("Konfigurasi Supabase Cloud tersimpan")
    }

    fun applyCloudConfigLink(rawLink: String) {
        val parsed = ProtocolParser.parseCloudConfigLink(rawLink)
        if (parsed == null) {
            _uiState.update { it.copy(cloudAuthError = "Tautan Cloud tidak valid. Salin dari NESS Desktop -> Pengaturan -> Akun Cloud.") }
            return
        }
        saveCloudConfig(parsed.supabaseUrl, parsed.supabaseAnonKey)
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
                showToast("Akun dibuat & terhubung ke Cloud")
            } else if (res.ok && res.needsEmailConfirm) {
                _uiState.update { it.copy(cloudAuthBusy = false, cloudAuthError = res.error) }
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
        showToast("Keluar dari akun NESS Cloud")
    }

    fun syncWithCloud(silent: Boolean = false) {
        if (_uiState.value.cloudUser == null || !_uiState.value.cloudConfig.isConfigured) return
        viewModelScope.launch {
            _uiState.update { it.copy(cloudSyncBusy = true) }
            val pulled = cloudClient.pullLibrary()
            if (pulled != null) {
                // Bidirectional merge by updatedAtMs (never wipes local playlists!)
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
                        lastSyncLabel = "Tersinkron (${mergedPlaylists.size} playlist)"
                    )
                }
                persistLocalLibrary()
                if (!silent) showToast("Pustaka & playlist tersinkron dengan Cloud")
            } else {
                _uiState.update { it.copy(cloudSyncBusy = false) }
                if (!silent) showToast("Sinkron Cloud gagal — cek jaringan atau tabel SQL")
            }

            // Also fetch last active multi-device session snapshot
            cloudClient.fetchPlaybackSession()?.let { sess ->
                lastCloudRemoteSnapshot = sess
                if (_uiState.value.currentTrack == null && sess.track != null) {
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
            if (!immediate) delay(350L)
            val s = _uiState.value
            val state = CloudPlaybackState(
                activeDeviceId = deviceId,
                activeDeviceName = cloudClient.deviceName,
                activeDeviceType = "android",
                track = s.currentTrack,
                queue = s.queue.take(30),
                queueIndex = s.queueIndex,
                isPlaying = s.isPlaying,
                positionMs = standalonePlayer.currentPositionMs(),
                durationMs = standalonePlayer.currentDurationMs().takeIf { it > 0L } ?: s.durationMs,
                playbackRate = s.audioFx.speed.toDouble(),
                volume = s.volume,
                updatedAtMs = System.currentTimeMillis()
            )
            cloudClient.publishPlaybackSession(state)
        }
    }

    // ==================== SPOTIFY-CONNECT DEVICE SWITCHER ====================

    fun switchToThisPhone() {
        val s = _uiState.value
        val track = s.currentTrack
        val posMs = s.positionMs
        val wasPlaying = s.isPlaying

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
            playLocalTrack(
                track = track,
                queue = s.queue.ifEmpty { listOf(track) },
                index = s.queueIndex.coerceIn(0, (s.queue.size - 1).coerceAtLeast(0)),
                startPositionMs = posMs,
                autoPlay = wasPlaying || true,
                fetchRadio = s.queue.size <= 1
            )
        }
        showToast("Pemutaran aktif di HP ini")
    }

    fun transferToCloudDevice(target: CloudPresenceDevice) {
        if (target.isSelf) {
            switchToThisPhone()
            return
        }
        val s = _uiState.value
        val curPos = if (s.outputMode == ActiveOutputMode.LOCAL_PHONE) standalonePlayer.currentPositionMs() else s.positionMs
        val wasPlaying = s.isPlaying
        standalonePlayer.setPlaying(false)

        val payload = JSONObject().apply {
            if (s.currentTrack != null) put("track", s.currentTrack.toJson())
            put("queue", JSONArray().apply { s.queue.take(30).forEach { put(it.toJson()) } })
            put("queueIndex", s.queueIndex)
            put("positionMs", curPos)
            put("isPlaying", wasPlaying || s.currentTrack != null)
        }
        cloudClient.sendConnectCommand("TRANSFER_IN", target.deviceId, payload)
        _uiState.update {
            it.copy(
                outputMode = ActiveOutputMode.CLOUD_REMOTE,
                activeDeviceLabel = target.deviceName,
                cloudActiveDeviceId = target.deviceId,
                deviceSheetOpen = false
            )
        }
        showToast("Memindahkan pemutaran ke ${target.deviceName}")
    }

    // ==================== HYBRID LAN & SMART TV BRIDGE (OPTIONAL) ====================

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
                _uiState.update {
                    it.copy(
                        lanPairBusy = false,
                        lanPaired = true,
                        lanDesktopName = res.session.desktopName,
                        lanPairError = ""
                    )
                }
                lanClient.connectWebSocket()
                importPlaylistsFromLanDesktop()
                showToast("Wi-Fi LAN terhubung ke ${res.session.desktopName}")
            } else {
                _uiState.update { it.copy(lanPairBusy = false, lanPairError = res.error) }
            }
        }
    }

    fun pairLanLink(rawLink: String) {
        // Also auto-apply Cloud config if desktop link includes sbUrl/sbKey!
        ProtocolParser.parseCloudConfigLink(rawLink)?.let { cfg ->
            saveCloudConfig(cfg.supabaseUrl, cfg.supabaseAnonKey)
        }
        val parsed = ProtocolParser.parsePairUrl(rawLink)
        if (parsed == null || parsed.pairToken.isBlank()) {
            _uiState.update { it.copy(lanPairError = "Link HP tidak valid.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(lanPairBusy = true, lanPairError = "") }
            val res = lanClient.pair(parsed.baseUrl, pairToken = parsed.pairToken)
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
                map[det.id] = LocalPlaylist(
                    id = det.id,
                    name = det.name,
                    cover = det.cover.ifBlank { det.tracks.firstOrNull()?.thumbnail.orEmpty() },
                    tracks = det.tracks,
                    updatedAtMs = System.currentTimeMillis()
                )
                importedCount++
            }
            if (importedCount > 0) {
                _uiState.update { it.copy(playlists = map.values.sortedByDescending { p -> p.updatedAtMs }) }
                persistLocalLibrary()
                showToast("$importedCount playlist PC (termasuk InterMood) tersimpan di HP")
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
        standalonePlayer.setPlaying(false)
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
        standalonePlayer.release()
        lanPhoneAudio.release()
        cloudClient.disconnectRealtime()
        lanClient.disconnect()
        super.onCleared()
    }
}
