package io.github.ness.mobile.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class LocalPlayerStatus(
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val volume: Float = 1.0f,
    val error: String? = null
)

/**
 * Controls the local Media3 ExoPlayer running inside NessPlaybackService
 * for 100% standalone Android playback AND cloud/LAN device handoff.
 */
class StandalonePlayerController(
    private val context: Context,
    private val onTrackEnded: () -> Unit
) {
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var pendingAction: ((MediaController) -> Unit)? = null

    private val _status = MutableStateFlow(LocalPlayerStatus())
    val status: StateFlow<LocalPlayerStatus> = _status.asStateFlow()

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            refreshStatus()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            refreshStatus()
            if (playbackState == Player.STATE_ENDED) {
                onTrackEnded()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            _status.value = _status.value.copy(
                isPlaying = false,
                isBuffering = false,
                error = error.message ?: "Gagal memutar stream audio"
            )
        }
    }

    private fun withController(action: (MediaController) -> Unit) {
        val existing = controller
        if (existing != null) {
            action(existing)
            return
        }
        pendingAction = action
        if (controllerFuture == null) {
            val token = SessionToken(context, ComponentName(context, NessPlaybackService::class.java))
            val future = MediaController.Builder(context, token).buildAsync()
            controllerFuture = future
            future.addListener({
                try {
                    val ctrl = future.get()
                    controller = ctrl
                    ctrl.addListener(playerListener)
                    val pending = pendingAction
                    pendingAction = null
                    pending?.invoke(ctrl)
                    refreshStatus()
                } catch (_: Throwable) {
                    controllerFuture = null
                }
            }, ContextCompat.getMainExecutor(context))
        }
    }

    @OptIn(UnstableApi::class)
    fun playStream(
        track: CanonicalTrack,
        streamUrl: String,
        userAgent: String,
        startPositionMs: Long = 0L,
        autoPlay: Boolean = true,
        fxPreset: AudioFxPreset = AudioFxPreset.NORMAL
    ) {
        NessAudioCacheHolder.registerUserAgent(streamUrl, userAgent)
        withController { ctrl ->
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
                .setUri(streamUrl)
                .setMediaId(track.stableKey)
                .setCustomCacheKey("ness_${track.bestVideoId ?: track.stableKey.hashCode()}")
                .setMediaMetadata(meta)
                .build()

            ctrl.setPlaybackParameters(PlaybackParameters(fxPreset.speed, fxPreset.pitch))
            ctrl.setMediaItem(item, startPositionMs.coerceAtLeast(0L))
            ctrl.prepare()
            ctrl.playWhenReady = autoPlay
            _status.value = _status.value.copy(isBuffering = true, error = null)
        }
    }

    fun togglePlayPause() {
        withController { ctrl ->
            if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
            refreshStatus()
        }
    }

    fun setPlaying(play: Boolean) {
        withController { ctrl ->
            if (play) ctrl.play() else ctrl.pause()
            refreshStatus()
        }
    }

    fun seekToMs(positionMs: Long) {
        withController { ctrl ->
            val safePos = positionMs.coerceAtLeast(0L)
            ctrl.seekTo(safePos)
            _status.value = _status.value.copy(positionMs = safePos)
        }
    }

    fun setVolume(volume: Float) {
        withController { ctrl ->
            val v = volume.coerceIn(0f, 1f)
            ctrl.volume = v
            _status.value = _status.value.copy(volume = v)
        }
    }

    fun applyAudioFx(preset: AudioFxPreset) {
        withController { ctrl ->
            ctrl.setPlaybackParameters(PlaybackParameters(preset.speed, preset.pitch))
        }
    }

    fun currentPositionMs(): Long = controller?.currentPosition?.coerceAtLeast(0L) ?: _status.value.positionMs

    fun currentDurationMs(): Long {
        val d = controller?.duration ?: 0L
        return if (d > 0L) d else _status.value.durationMs
    }

    fun pollPosition() {
        refreshStatus()
    }

    fun stopAndClear() {
        val ctrl = controller ?: return
        try {
            if (ctrl.isPlaying) ctrl.pause()
            ctrl.stop()
            ctrl.clearMediaItems()
            _status.value = LocalPlayerStatus()
        } catch (_: Throwable) {}
    }

    private fun refreshStatus() {
        val ctrl = controller ?: return
        val dur = ctrl.duration.takeIf { it > 0L } ?: _status.value.durationMs
        _status.value = LocalPlayerStatus(
            isPlaying = ctrl.isPlaying,
            isBuffering = ctrl.playbackState == Player.STATE_BUFFERING,
            positionMs = ctrl.currentPosition.coerceAtLeast(0L),
            durationMs = dur,
            volume = ctrl.volume,
            error = _status.value.error
        )
    }

    fun release() {
        controller?.removeListener(playerListener)
        stopAndClear()
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        controller = null
    }
}
