package io.github.ness.mobile.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.AudioStudioSettings
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.InnerTubeClient
import io.github.ness.mobile.data.OfflineDownloadManager
import io.github.ness.mobile.data.ResolvedAudioStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

data class EnginePlaybackState(
    val currentTrack: CanonicalTrack? = null,
    val queue: List<CanonicalTrack> = emptyList(),
    val queueIndex: Int = 0,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val volume: Float = 1.0f,
    val shuffle: Boolean = false,
    val repeatMode: String = "off", // "off" | "all" | "one"
    val audioFx: AudioFxPreset = AudioFxPreset.NORMAL,
    val activeStreamBadge: String = "", // e.g. "OFFLINE" | "OPUS · 160 kbps"
    val error: String? = null
)

private data class CachedResolvedStream(
    val resolved: ResolvedAudioStream,
    val cachedAtMs: Long
)

/**
 * Application-scoped, Service-backed Playback, DSP & Queue Engine:
 * 1. Service-owned queue + 35-track Auto-Radio (keeps running if Activity closes).
 * 2. Lockscreen / Notification / Bluetooth TWS skip controls via NessQueueForwardingPlayer.
 * 3. Pre-resolved next-track stream URL for near-instant transitions.
 * 4. 5-Band Hardware DSP (Equalizer + BassBoost + Clarity) bound to ExoPlayer's audioSessionId.
 * 5. Silky 180ms Play/Pause micro-fades, smooth Crossfade boundary transitions & Sleep Fade-Out.
 */
@OptIn(UnstableApi::class)
class NessPlayerEngine private constructor(context: Context) {
    private val appContext = context.applicationContext
    private val engineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val innerTube = InnerTubeClient()
    val offlineManager = OfflineDownloadManager(appContext, innerTube)
    val dspManager = NessAudioDspManager()

    private var exoPlayer: ExoPlayer? = null
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var pendingOnPlayerReady: (() -> Unit)? = null

    private var resolveJob: Job? = null
    private var preResolveJob: Job? = null
    private var radioFetchJob: Job? = null
    private var fadeJob: Job? = null
    private val preResolvedCache = ConcurrentHashMap<String, CachedResolvedStream>()

    private var userVolume: Float = 1.0f
    private var fadeMultiplier: Float = 1.0f
    private var audioStudio: AudioStudioSettings = AudioStudioSettings()
    private var crossfadeTriggeredForKey: String? = null

    @Volatile
    var sleepStopAtEndOfTrack: Boolean = false

    private val _state = MutableStateFlow(EnginePlaybackState())
    val state: StateFlow<EnginePlaybackState> = _state.asStateFlow()

    var onTrackStartedCallback: ((CanonicalTrack) -> Unit)? = null
    var onStateChangedForCloudCallback: ((Boolean) -> Unit)? = null
    var onSleepEndedCallback: (() -> Unit)? = null

    private val exoListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            syncExoPosition()
            onStateChangedForCloudCallback?.invoke(true)
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            syncExoPosition()
            if (playbackState == Player.STATE_ENDED) {
                handleTrackEnded()
            }
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            if (audioSessionId > 0 && audioSessionId != C.AUDIO_SESSION_ID_UNSET) {
                dspManager.attachSession(audioSessionId, audioStudio)
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            val cur = _state.value.currentTrack
            if (cur != null && preResolvedCache.remove(cur.stableKey) != null) {
                playAtIndex(_state.value.queueIndex, startPositionMs = _state.value.positionMs, fetchRadio = false)
                return
            }
            _state.update {
                it.copy(
                    isPlaying = false,
                    isBuffering = false,
                    error = error.message ?: "Gagal memutar stream audio"
                )
            }
        }
    }

    internal fun attachExoPlayer(exo: ExoPlayer) {
        if (exoPlayer === exo) return
        exoPlayer?.removeListener(exoListener)
        exoPlayer = exo
        exo.addListener(exoListener)
        val fx = _state.value.audioFx
        exo.playbackParameters = PlaybackParameters(fx.speed, fx.pitch)
        applyEffectiveVolume()
        if (exo.audioSessionId > 0 && exo.audioSessionId != C.AUDIO_SESSION_ID_UNSET) {
            dspManager.attachSession(exo.audioSessionId, audioStudio)
        }
        val pending = pendingOnPlayerReady
        pendingOnPlayerReady = null
        pending?.invoke()
    }

    internal fun detachExoPlayer(exo: ExoPlayer) {
        if (exoPlayer === exo) {
            fadeJob?.cancel()
            exo.removeListener(exoListener)
            dspManager.release()
            exoPlayer = null
        }
    }

    private fun applyEffectiveVolume() {
        exoPlayer?.volume = (userVolume * fadeMultiplier).coerceIn(0f, 1f)
    }

    private fun ensureServiceStarted(onReady: () -> Unit) {
        if (exoPlayer != null) {
            onReady()
            return
        }
        pendingOnPlayerReady = onReady
        if (controllerFuture == null) {
            val token = SessionToken(appContext, ComponentName(appContext, NessPlaybackService::class.java))
            val future = MediaController.Builder(appContext, token).buildAsync()
            controllerFuture = future
            future.addListener({
                try {
                    controller = future.get()
                    if (exoPlayer != null) {
                        val p = pendingOnPlayerReady
                        pendingOnPlayerReady = null
                        p?.invoke()
                    }
                } catch (_: Throwable) {
                    controllerFuture = null
                }
            }, ContextCompat.getMainExecutor(appContext))
        }
    }

    fun applyAudioStudio(settings: AudioStudioSettings) {
        audioStudio = settings
        dspManager.applySettings(settings)
    }

    fun hasQueue(): Boolean = _state.value.queue.isNotEmpty()

    fun hasNextTrack(): Boolean {
        val s = _state.value
        if (s.queue.isEmpty()) return false
        return s.shuffle || s.repeatMode == "all" || s.queueIndex + 1 < s.queue.size
    }

    fun playQueue(
        tracks: List<CanonicalTrack>,
        startIndex: Int = 0,
        startPositionMs: Long = 0L,
        autoPlay: Boolean = true,
        fetchRadioIfSingle: Boolean = true
    ) {
        if (tracks.isEmpty()) return
        val idx = startIndex.coerceIn(0, tracks.lastIndex)
        _state.update {
            it.copy(
                queue = tracks,
                queueIndex = idx,
                currentTrack = tracks[idx],
                positionMs = startPositionMs,
                durationMs = (tracks[idx].durationSec * 1000.0).toLong().coerceAtLeast(0L),
                isBuffering = true,
                error = null
            )
        }
        playAtIndex(
            index = idx,
            startPositionMs = startPositionMs,
            autoPlay = autoPlay,
            fetchRadio = fetchRadioIfSingle && tracks.size <= 1
        )
    }

    private fun playAtIndex(
        index: Int,
        startPositionMs: Long = 0L,
        autoPlay: Boolean = true,
        fetchRadio: Boolean = false
    ) {
        val q = _state.value.queue
        if (index !in q.indices) return
        val track = q[index]
        resolveJob?.cancel()
        crossfadeTriggeredForKey = null

        _state.update {
            it.copy(
                queueIndex = index,
                currentTrack = track,
                positionMs = startPositionMs,
                durationMs = (track.durationSec * 1000.0).toLong().coerceAtLeast(0L),
                isBuffering = true,
                error = null
            )
        }
        onTrackStartedCallback?.invoke(track)

        resolveJob = engineScope.launch {
            val offlineUri = offlineManager.getOfflineUri(track)
            if (offlineUri != null) {
                startExoMediaItem(
                    track = track,
                    uri = offlineUri,
                    badge = "OFFLINE",
                    startPositionMs = startPositionMs,
                    autoPlay = autoPlay
                )
                schedulePreResolveNext()
                if (fetchRadio) fetchRadioContinuation(track)
                return@launch
            }

            val now = System.currentTimeMillis()
            val cached = preResolvedCache[track.stableKey]?.takeIf { now - it.cachedAtMs < STREAM_TTL_MS }
            val resolved = cached?.resolved ?: innerTube.resolveAudioStream(track)?.also {
                trimPreResolveCache()
                preResolvedCache[track.stableKey] = CachedResolvedStream(it, System.currentTimeMillis())
            }

            if (resolved == null) {
                _state.update { it.copy(isBuffering = false, isPlaying = false, error = "Stream tidak tersedia") }
                if (q.size > 1 && index + 1 < q.size) {
                    delay(600L)
                    skipNext()
                }
                return@launch
            }

            NessAudioCacheHolder.registerUserAgent(resolved.url, resolved.userAgent)
            val codecLabel = if (resolved.mimeType.contains("webm", true)) "OPUS" else "AAC"
            startExoMediaItem(
                track = track,
                uri = Uri.parse(resolved.url),
                badge = "$codecLabel · ${resolved.bitrateKbps} kbps",
                startPositionMs = startPositionMs,
                autoPlay = autoPlay
            )

            if (fetchRadio && resolved.videoId.length == 11) {
                fetchRadioContinuation(track, resolved.videoId)
            } else {
                schedulePreResolveNext()
            }
        }
    }

    private fun startExoMediaItem(
        track: CanonicalTrack,
        uri: Uri,
        badge: String,
        startPositionMs: Long,
        autoPlay: Boolean
    ) {
        ensureServiceStarted {
            val exo = exoPlayer ?: return@ensureServiceStarted
            val meta = MediaMetadata.Builder()
                .setTitle(track.title)
                .setArtist(track.artist)
                .setAlbumTitle(track.album.ifBlank { "NESS Music" })
                .apply {
                    if (track.thumbnail.startsWith("http", true)) {
                        setArtworkUri(Uri.parse(track.thumbnail))
                    }
                }
                .build()
            val item = MediaItem.Builder()
                .setUri(uri)
                .setMediaId(track.stableKey)
                .setCustomCacheKey("ness_${track.bestVideoId ?: track.stableKey.hashCode()}")
                .setMediaMetadata(meta)
                .build()

            fadeJob?.cancel()
            fadeMultiplier = if (autoPlay) 0.24f else 1f
            applyEffectiveVolume()

            val fx = _state.value.audioFx
            exo.playbackParameters = PlaybackParameters(fx.speed, fx.pitch)
            exo.setMediaItem(item, startPositionMs.coerceAtLeast(0L))
            exo.prepare()
            exo.playWhenReady = autoPlay
            if (exo.audioSessionId > 0 && exo.audioSessionId != C.AUDIO_SESSION_ID_UNSET) {
                dspManager.attachSession(exo.audioSessionId, audioStudio)
            }
            if (autoPlay) {
                fadeJob = engineScope.launch {
                    val steps = 6
                    for (step in 1..steps) {
                        delay(35L)
                        fadeMultiplier = 0.24f + (0.76f * (step.toFloat() / steps.toFloat()))
                        applyEffectiveVolume()
                    }
                    fadeMultiplier = 1f
                    applyEffectiveVolume()
                }
            }
            _state.update { it.copy(activeStreamBadge = badge, isBuffering = true, error = null) }
            onStateChangedForCloudCallback?.invoke(true)
        }
    }

    private fun fetchRadioContinuation(seedTrack: CanonicalTrack, explicitVid: String? = null) {
        val vid = explicitVid ?: seedTrack.bestVideoId ?: return
        radioFetchJob?.cancel()
        radioFetchJob = engineScope.launch {
            val radio = innerTube.fetchUpNextRadio(vid, limit = 35)
            if (radio.isNotEmpty() && _state.value.currentTrack?.stableKey == seedTrack.stableKey) {
                val existingKeys = _state.value.queue.map { it.stableKey }.toHashSet()
                val appended = _state.value.queue + radio.filterNot { it.stableKey in existingKeys }
                _state.update { it.copy(queue = appended) }
                schedulePreResolveNext()
                onStateChangedForCloudCallback?.invoke(false)
            }
        }
    }

    private fun schedulePreResolveNext() {
        preResolveJob?.cancel()
        preResolveJob = engineScope.launch(Dispatchers.IO) {
            delay(2200L)
            val s = _state.value
            val nextIdx = s.queueIndex + 1
            val nextTrack = s.queue.getOrNull(nextIdx) ?: return@launch
            if (offlineManager.isDownloaded(nextTrack)) return@launch
            val now = System.currentTimeMillis()
            val existing = preResolvedCache[nextTrack.stableKey]
            if (existing != null && now - existing.cachedAtMs < STREAM_TTL_MS) return@launch
            val resolved = innerTube.resolveAudioStream(nextTrack) ?: return@launch
            trimPreResolveCache()
            preResolvedCache[nextTrack.stableKey] = CachedResolvedStream(resolved, System.currentTimeMillis())
        }
    }

    private fun trimPreResolveCache() {
        if (preResolvedCache.size > 20) {
            val oldest = preResolvedCache.entries.minByOrNull { it.value.cachedAtMs }?.key
            if (oldest != null) preResolvedCache.remove(oldest)
        }
    }

    private fun handleTrackEnded() {
        if (sleepStopAtEndOfTrack) {
            sleepStopAtEndOfTrack = false
            exoPlayer?.seekTo(0L)
            exoPlayer?.pause()
            fadeMultiplier = 1f
            applyEffectiveVolume()
            _state.update { it.copy(isPlaying = false, positionMs = 0L) }
            onSleepEndedCallback?.invoke()
            return
        }
        val s = _state.value
        if (s.repeatMode == "one" && s.currentTrack != null) {
            exoPlayer?.seekTo(0L)
            exoPlayer?.play()
            return
        }
        skipNext()
    }

    fun skipNext() {
        val s = _state.value
        val q = s.queue
        if (q.isEmpty()) return
        val nextIdx = if (s.shuffle && q.size > 1) {
            (q.indices - s.queueIndex).random()
        } else {
            val candidate = s.queueIndex + 1
            when {
                candidate < q.size -> candidate
                s.repeatMode == "all" -> 0
                else -> {
                    s.currentTrack?.let { fetchRadioContinuation(it) }
                    return
                }
            }
        }
        playAtIndex(nextIdx, startPositionMs = 0L, autoPlay = true, fetchRadio = nextIdx >= q.size - 2)
    }

    fun skipPrevious() {
        val pos = currentPositionMs()
        if (pos > 3800L) {
            seekToMs(0L)
            return
        }
        val s = _state.value
        if (s.queue.isEmpty()) return
        val prevIdx = if (s.queueIndex > 0) s.queueIndex - 1 else if (s.repeatMode == "all") s.queue.lastIndex else 0
        playAtIndex(prevIdx, startPositionMs = 0L, autoPlay = true)
    }

    fun skipToQueueIndex(index: Int) {
        if (index == _state.value.queueIndex) return
        if (index in _state.value.queue.indices) {
            playAtIndex(index, startPositionMs = 0L, autoPlay = true)
        }
    }

    fun playNextInQueue(track: CanonicalTrack) {
        val s = _state.value
        if (s.queue.isEmpty()) {
            playQueue(listOf(track), 0)
            return
        }
        val insertAt = (s.queueIndex + 1).coerceAtMost(s.queue.size)
        val mutable = s.queue.toMutableList().apply { add(insertAt, track) }
        _state.update { it.copy(queue = mutable) }
        schedulePreResolveNext()
    }

    fun enqueueEnd(track: CanonicalTrack) {
        val s = _state.value
        if (s.queue.isEmpty()) {
            playQueue(listOf(track), 0)
            return
        }
        _state.update { it.copy(queue = it.queue + track) }
    }

    fun removeQueueItemAt(index: Int) {
        val s = _state.value
        if (index !in s.queue.indices || index == s.queueIndex) return
        val updated = s.queue.toMutableList().apply { removeAt(index) }
        val adjustedIdx = if (index < s.queueIndex) (s.queueIndex - 1).coerceAtLeast(0) else s.queueIndex
        _state.update { it.copy(queue = updated, queueIndex = adjustedIdx) }
        schedulePreResolveNext()
    }

    fun clearUpcomingQueue() {
        val s = _state.value
        if (s.queue.isEmpty() || s.queueIndex !in s.queue.indices) return
        val upToCurrent = s.queue.take(s.queueIndex + 1)
        _state.update { it.copy(queue = upToCurrent) }
    }

    fun togglePlayPause() {
        val exo = exoPlayer
        if (exo != null) {
            setPlaying(!exo.isPlaying)
        } else if (_state.value.currentTrack != null) {
            playAtIndex(_state.value.queueIndex, startPositionMs = _state.value.positionMs, autoPlay = true)
        }
    }

    fun setPlaying(play: Boolean) {
        val exo = exoPlayer ?: return
        fadeJob?.cancel()
        if (play) {
            fadeMultiplier = 0.18f
            applyEffectiveVolume()
            exo.play()
            fadeJob = engineScope.launch {
                val steps = 6
                for (i in 1..steps) {
                    delay(30L)
                    fadeMultiplier = 0.18f + (0.82f * (i.toFloat() / steps.toFloat()))
                    applyEffectiveVolume()
                }
                fadeMultiplier = 1f
                applyEffectiveVolume()
            }
        } else {
            fadeJob = engineScope.launch {
                val steps = 5
                for (i in (steps - 1) downTo 0) {
                    fadeMultiplier = i.toFloat() / steps.toFloat()
                    applyEffectiveVolume()
                    delay(30L)
                }
                exo.pause()
                fadeMultiplier = 1f
                applyEffectiveVolume()
                syncExoPosition()
            }
        }
    }

    fun fadeOutAndPause(durationMs: Long = 2400L) {
        val exo = exoPlayer ?: return
        fadeJob?.cancel()
        fadeJob = engineScope.launch {
            val steps = 16
            val stepDelay = (durationMs / steps).coerceAtLeast(30L)
            for (i in (steps - 1) downTo 0) {
                if (!exo.isPlaying) break
                fadeMultiplier = i.toFloat() / steps.toFloat()
                applyEffectiveVolume()
                delay(stepDelay)
            }
            exo.pause()
            fadeMultiplier = 1f
            applyEffectiveVolume()
            syncExoPosition()
        }
    }

    fun seekToMs(positionMs: Long) {
        val safe = positionMs.coerceAtLeast(0L)
        exoPlayer?.seekTo(safe)
        _state.update { it.copy(positionMs = safe) }
        onStateChangedForCloudCallback?.invoke(false)
    }

    fun setVolume(volume: Float) {
        userVolume = volume.coerceIn(0f, 1f)
        applyEffectiveVolume()
        _state.update { it.copy(volume = userVolume) }
    }

    fun toggleShuffle() {
        _state.update { it.copy(shuffle = !it.shuffle) }
    }

    fun cycleRepeat() {
        val next = when (_state.value.repeatMode) {
            "off" -> "all"
            "all" -> "one"
            else -> "off"
        }
        _state.update { it.copy(repeatMode = next) }
    }

    fun applyAudioFx(preset: AudioFxPreset) {
        _state.update { it.copy(audioFx = preset) }
        exoPlayer?.playbackParameters = PlaybackParameters(preset.speed, preset.pitch)
    }

    fun currentPositionMs(): Long = exoPlayer?.currentPosition?.coerceAtLeast(0L) ?: _state.value.positionMs

    fun currentDurationMs(): Long {
        val d = exoPlayer?.duration ?: 0L
        return if (d > 0L) d else _state.value.durationMs
    }

    fun syncExoPosition() {
        val exo = exoPlayer ?: return
        val pos = exo.currentPosition.coerceAtLeast(0L)
        val dur = exo.duration.takeIf { it > 0L } ?: _state.value.durationMs
        _state.update {
            it.copy(
                isPlaying = exo.isPlaying,
                isBuffering = exo.playbackState == Player.STATE_BUFFERING,
                positionMs = pos,
                durationMs = dur,
                volume = userVolume
            )
        }

        // Smooth Crossfade / Track Transition before track ends
        val cfSec = audioStudio.crossfadeSec
        val cur = _state.value.currentTrack
        if (cfSec > 0 &&
            exo.isPlaying &&
            cur != null &&
            dur > 15_000L &&
            _state.value.repeatMode != "one" &&
            !sleepStopAtEndOfTrack &&
            hasNextTrack() &&
            crossfadeTriggeredForKey != cur.stableKey
        ) {
            val remaining = dur - pos
            val cfMs = (cfSec * 1000L).coerceIn(1000L, 6000L)
            if (remaining in 250L..cfMs) {
                crossfadeTriggeredForKey = cur.stableKey
                val rampMs = remaining.coerceIn(350L, 1600L)
                fadeJob?.cancel()
                fadeJob = engineScope.launch {
                    val steps = 8
                    val stepDelay = (rampMs / steps).coerceAtLeast(30L)
                    for (i in (steps - 1) downTo 1) {
                        fadeMultiplier = (i.toFloat() / steps.toFloat()).coerceAtLeast(0.15f)
                        applyEffectiveVolume()
                        delay(stepDelay)
                    }
                    skipNext()
                }
            }
        }
    }

    companion object {
        private const val STREAM_TTL_MS = 35L * 60L * 1000L

        @Volatile
        private var instance: NessPlayerEngine? = null

        fun getInstance(context: Context): NessPlayerEngine {
            return instance ?: synchronized(this) {
                instance ?: NessPlayerEngine(context.applicationContext).also { instance = it }
            }
        }
    }
}
