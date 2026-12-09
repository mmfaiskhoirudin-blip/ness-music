package io.github.ness.mobile.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.ConnectionStatus
import io.github.ness.mobile.data.DiscoveredDesktop
import io.github.ness.mobile.data.LanDiscoveryManager
import io.github.ness.mobile.data.NessConnectClient
import io.github.ness.mobile.data.PlaybackSnapshot
import io.github.ness.mobile.data.PlaylistDetail
import io.github.ness.mobile.data.PlaylistSummary
import io.github.ness.mobile.data.ProtocolParser
import io.github.ness.mobile.data.SessionStore
import io.github.ness.mobile.data.TvDevice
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

enum class MainTab { QUEUE, LIBRARY, SEARCH }

data class NessUiState(
    val isPaired: Boolean = false,
    val connectionStatus: ConnectionStatus = ConnectionStatus.DISCONNECTED,
    val discoveredHosts: List<DiscoveredDesktop> = emptyList(),
    val isScanningLan: Boolean = false,
    val pairBusy: Boolean = false,
    val pairError: String = "",
    val activeTab: MainTab = MainTab.QUEUE,
    val snapshot: PlaybackSnapshot? = null,
    val selfClientId: String = "",
    val livePositionMs: Long = 0L,
    val playerExpanded: Boolean = false,
    val playerShowLyrics: Boolean = false,
    val deviceSheetOpen: Boolean = false,
    val discoveredTvs: List<TvDevice> = emptyList(),
    val scanningTvs: Boolean = false,
    val playlists: List<PlaylistSummary> = emptyList(),
    val loadingPlaylists: Boolean = false,
    val openPlaylist: PlaylistDetail? = null,
    val loadingPlaylistDetail: Boolean = false,
    val searchQuery: String = "",
    val searchPlatform: String = "ytmusic",
    val searching: Boolean = false,
    val searchResults: List<CanonicalTrack> = emptyList(),
    val toastMessage: String? = null
)

class NessViewModel(application: Application) : AndroidViewModel(application) {
    private val sessionStore = SessionStore(application)
    private val discovery = LanDiscoveryManager(application)
    private val _uiState: MutableStateFlow<NessUiState> = MutableStateFlow(NessUiState())
    val uiState: StateFlow<NessUiState> = _uiState.asStateFlow()

    val client: NessConnectClient = NessConnectClient(
        scope = viewModelScope,
        onSelfClientId = { cid ->
            sessionStore.updateClientId(cid)
            _uiState.update { it.copy(selfClientId = cid) }
            phoneAudio.sync(_uiState.value.snapshot)
        }
    )
    private val phoneAudio: PhoneAudioCoordinator = PhoneAudioCoordinator(application, client)

    private var toastJob: Job? = null
    private var volumeDebounceJob: Job? = null

    init {
        viewModelScope.launch {
            discovery.hosts.collectLatest { list ->
                _uiState.update { it.copy(discoveredHosts = list) }
            }
        }
        viewModelScope.launch {
            discovery.isScanning.collectLatest { scanning ->
                _uiState.update { it.copy(isScanningLan = scanning) }
            }
        }
        viewModelScope.launch {
            client.status.collectLatest { st ->
                if (st == ConnectionStatus.UNAUTHORIZED) {
                    phoneAudio.stopAndClear()
                    sessionStore.clear()
                    client.disconnect()
                    discovery.startDiscovery()
                    _uiState.update {
                        it.copy(
                            isPaired = false,
                            connectionStatus = ConnectionStatus.DISCONNECTED,
                            playerExpanded = false,
                            deviceSheetOpen = false,
                            pairError = "Sesi diputus dari NESS Desktop. Masukkan PIN baru."
                        )
                    }
                } else {
                    _uiState.update { it.copy(connectionStatus = st) }
                    if (st == ConnectionStatus.LIVE && _uiState.value.playlists.isEmpty()) {
                        refreshPlaylists()
                    }
                }
            }
        }
        viewModelScope.launch {
            client.snapshot.collectLatest { snap ->
                _uiState.update {
                    it.copy(
                        snapshot = snap,
                        selfClientId = client.selfClientId,
                        livePositionMs = snap?.livePositionMs() ?: 0L
                    )
                }
                phoneAudio.sync(snap)
            }
        }
        // Smooth live progress ticker (updates ~15Hz while playing — silky scrubber & exact lyrics sync with minimal battery use)
        viewModelScope.launch {
            while (isActive) {
                val snap = _uiState.value.snapshot
                if (snap != null && snap.isPlaying) {
                    _uiState.update { it.copy(livePositionMs = snap.livePositionMs()) }
                    delay(66L)
                } else {
                    delay(280L)
                }
            }
        }

        // Restore saved session or start mDNS auto-discovery immediately
        val saved = sessionStore.load()
        if (saved != null) {
            client.configure(saved)
            _uiState.update { it.copy(isPaired = true, selfClientId = saved.selfClientId) }
            client.connectWebSocket()
        } else {
            discovery.startDiscovery()
        }
    }

    fun showToast(message: String) {
        toastJob?.cancel()
        _uiState.update { it.copy(toastMessage = message) }
        toastJob = viewModelScope.launch {
            delay(2200L)
            _uiState.update { it.copy(toastMessage = null) }
        }
    }

    fun refreshLanDiscovery() {
        discovery.stopDiscovery()
        discovery.startDiscovery()
    }

    fun pairWithPin(rawHostOrBase: String, rawPin: String) {
        val base = ProtocolParser.normalizeManualBaseUrl(rawHostOrBase)
        val pin = rawPin.filter { it.isDigit() }
        if (base.isBlank()) {
            _uiState.update { it.copy(pairError = "Alamat IP PC tidak valid (contoh: 192.168.1.10)") }
            return
        }
        if (pin.length != 6) {
            _uiState.update { it.copy(pairError = "Masukkan 6 angka PIN dari NESS Desktop.") }
            return
        }
        runPairing(base, pin = pin, pairToken = "")
    }

    fun pairWithLink(rawLink: String) {
        val parsed = ProtocolParser.parsePairUrl(rawLink)
        if (parsed == null || parsed.pairToken.isBlank()) {
            _uiState.update { it.copy(pairError = "Tautan QR tidak valid. Salin dari tombol \"Link HP\" di NESS Desktop.") }
            return
        }
        runPairing(parsed.baseUrl, pin = "", pairToken = parsed.pairToken)
    }

    private fun runPairing(baseUrl: String, pin: String, pairToken: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(pairBusy = true, pairError = "") }
            val result = client.pair(baseUrl, pin = pin, pairToken = pairToken)
            if (result.ok && result.session != null) {
                sessionStore.save(result.session)
                discovery.stopDiscovery()
                _uiState.update {
                    it.copy(
                        pairBusy = false,
                        pairError = "",
                        isPaired = true,
                        selfClientId = result.session.selfClientId,
                        snapshot = result.snapshot ?: it.snapshot
                    )
                }
                client.connectWebSocket()
                refreshPlaylists()
                showToast("Terhubung ke ${result.session.desktopName}")
            } else {
                _uiState.update { it.copy(pairBusy = false, pairError = result.error) }
            }
        }
    }

    fun unpair() {
        viewModelScope.launch {
            phoneAudio.stopAndClear()
            client.unpair()
            sessionStore.clear()
            discovery.startDiscovery()
            _uiState.update {
                NessUiState(
                    isPaired = false,
                    discoveredHosts = it.discoveredHosts,
                    isScanningLan = true,
                    toastMessage = "Sesi diputuskan"
                )
            }
        }
    }

    fun selectTab(tab: MainTab) {
        _uiState.update { it.copy(activeTab = tab) }
        if (tab == MainTab.LIBRARY && _uiState.value.playlists.isEmpty()) {
            refreshPlaylists()
        }
    }

    fun setPlayerExpanded(expanded: Boolean) {
        _uiState.update { it.copy(playerExpanded = expanded) }
    }

    fun setPlayerShowLyrics(showLyrics: Boolean) {
        _uiState.update { it.copy(playerShowLyrics = showLyrics) }
    }

    fun openDeviceSheet(open: Boolean) {
        _uiState.update { it.copy(deviceSheetOpen = open) }
        if (open) scanSmartTvs()
    }

    fun scanSmartTvs() {
        viewModelScope.launch {
            _uiState.update { it.copy(scanningTvs = true) }
            val tvs = client.discoverTvs()
            _uiState.update { it.copy(discoveredTvs = tvs, scanningTvs = false) }
        }
    }

    fun switchOutputTarget(target: String, deviceId: String? = null, label: String = "") {
        if (target != "phone") {
            phoneAudio.stopAndClear()
        }
        val extra = buildMap<String, Any?> {
            put("target", target)
            if (!deviceId.isNullOrBlank()) put("deviceId", deviceId)
        }
        client.sendCommand("setOutputTarget", extra)
        _uiState.update { it.copy(deviceSheetOpen = false) }
        val msg = when (target) {
            "phone" -> "Audio dipindah ke HP ini (PC & TV diam)"
            "cast" -> "Memutar di ${label.ifBlank { "Smart TV" }} (PC & HP diam)"
            else -> "Audio dipindah ke Laptop PC"
        }
        showToast(msg)
    }

    fun togglePlay() = client.sendCommand("toggle")
    fun nextTrack() = client.sendCommand("next")
    fun prevTrack() = client.sendCommand("prev")
    fun toggleShuffle() = client.sendCommand("shuffle")
    fun cycleRepeat() = client.sendCommand("repeat")
    fun toggleLike() = client.sendCommand("like")
    fun toggleMute() = client.sendCommand("mute")

    fun seekToSec(positionSec: Double) {
        val clamped = positionSec.coerceAtLeast(0.0)
        _uiState.update { it.copy(livePositionMs = (clamped * 1000.0).toLong()) }
        client.sendCommand("seek", mapOf("positionSec" to clamped))
    }

    fun setVolume(value: Float) {
        val v = value.coerceIn(0f, 1f)
        _uiState.update { s -> s.copy(snapshot = s.snapshot?.copy(volume = v, muted = v <= 0.001f)) }
        volumeDebounceJob?.cancel()
        volumeDebounceJob = viewModelScope.launch(Dispatchers.IO) {
            delay(55L)
            client.sendCommand("volume", mapOf("value" to v.toDouble()))
        }
    }

    fun playQueueIndex(index: Int, title: String) {
        client.sendCommand("playQueueIndex", mapOf("index" to index))
        showToast("Memutar $title")
    }

    fun refreshPlaylists() {
        viewModelScope.launch {
            _uiState.update { it.copy(loadingPlaylists = true) }
            val list = client.fetchPlaylists()
            _uiState.update { it.copy(playlists = list, loadingPlaylists = false) }
        }
    }

    fun openPlaylist(summary: PlaylistSummary) {
        viewModelScope.launch {
            _uiState.update { it.copy(loadingPlaylistDetail = true) }
            val detail = client.fetchPlaylistDetail(summary.id)
            _uiState.update { it.copy(openPlaylist = detail, loadingPlaylistDetail = false) }
        }
    }

    fun closePlaylistDetail() {
        _uiState.update { it.copy(openPlaylist = null) }
    }

    fun playPlaylistTrack(playlistId: String, trackIndex: Int, title: String) {
        client.sendCommand(
            "playPlaylistTrack",
            mapOf("playlistId" to playlistId, "trackIndex" to trackIndex)
        )
        showToast("Memutar $title")
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun selectSearchPlatform(platform: String) {
        _uiState.update { it.copy(searchPlatform = platform) }
        if (_uiState.value.searchQuery.isNotBlank()) runSearch()
    }

    fun runSearch() {
        val q = _uiState.value.searchQuery.trim()
        if (q.isEmpty()) return
        val plat = _uiState.value.searchPlatform
        viewModelScope.launch {
            _uiState.update { it.copy(searching = true) }
            val list = client.search(q, plat)
            _uiState.update { it.copy(searchResults = list, searching = false) }
        }
    }

    fun playRemoteTrack(track: CanonicalTrack) {
        client.sendCommand("playTrack", mapOf("track" to track.toJson()))
        showToast("Memutar ${track.title}")
    }

    fun enqueueRemoteTrack(track: CanonicalTrack) {
        client.sendCommand("enqueue", mapOf("track" to track.toJson()))
        showToast("Ditambahkan ke antrean")
    }

    fun artUrl(raw: String?): String? = client.artProxyUrl(raw)

    override fun onCleared() {
        discovery.stopDiscovery()
        phoneAudio.release()
        client.disconnect()
        super.onCleared()
    }
}
