package io.github.ness.mobile.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import io.github.ness.mobile.data.NessConnectClient
import io.github.ness.mobile.data.PlaybackSnapshot
import kotlin.math.abs

/**
 * Enforces Exclusive Single-Output playback on the Android device:
 * - Only plays audio through Media3 ExoPlayer when snapshot.isOwnedByThisPhone(selfClientId) == true.
 * - Immediately stops & clears ExoPlayer the instant output moves to Laptop PC or Smart TV.
 */
class PhoneAudioCoordinator(
    private val context: Context,
    private val client: NessConnectClient
) {
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var lastStreamRev = -1
    private var pendingSnapshot: PlaybackSnapshot? = null

    private fun ensureControllerConnected(onReady: (MediaController) -> Unit) {
        val existing = controller
        if (existing != null) {
            onReady(existing)
            return
        }
        if (controllerFuture == null) {
            val token = SessionToken(context, ComponentName(context, NessPlaybackService::class.java))
            val future = MediaController.Builder(context, token).buildAsync()
            controllerFuture = future
            future.addListener({
                try {
                    val ctrl = future.get()
                    controller = ctrl
                    sync(pendingSnapshot)
                } catch (_: Throwable) {
                    controllerFuture = null
                }
            }, ContextCompat.getMainExecutor(context))
        }
    }

    fun sync(snapshot: PlaybackSnapshot?) {
        pendingSnapshot = snapshot
        val selfId = client.selfClientId
        val owned = snapshot != null && snapshot.isOwnedByThisPhone(selfId)
        if (!owned) {
            stopAndClear()
            return
        }
        val snap = snapshot ?: return
        ensureControllerConnected { ctrl ->
            applyOwnedSnapshot(ctrl, snap)
        }
    }

    private fun applyOwnedSnapshot(ctrl: MediaController, snap: PlaybackSnapshot) {
        ctrl.volume = if (snap.muted) 0f else snap.volume.coerceIn(0f, 1f)

        if (!snap.hasAudioStream) {
            if (ctrl.isPlaying) ctrl.pause()
            return
        }
        val streamUrl = client.audioStreamUrl(snap.streamRev) ?: return
        val targetMs = snap.livePositionMs()

        if (lastStreamRev != snap.streamRev || ctrl.mediaItemCount == 0) {
            lastStreamRev = snap.streamRev
            val tr = snap.track
            val artUrl = client.artProxyUrl(tr?.thumbnail)
            val meta = MediaMetadata.Builder()
                .setTitle(tr?.title ?: "NESS Music")
                .setArtist(tr?.artist ?: "")
                .setAlbumTitle(tr?.album?.ifEmpty { "NESS Music" } ?: "NESS Music")
                .apply {
                    if (!artUrl.isNullOrBlank()) setArtworkUri(Uri.parse(artUrl))
                }
                .build()
            val item = MediaItem.Builder()
                .setUri(streamUrl)
                .setMediaId("${tr?.canonicalId ?: "track"}_${snap.streamRev}")
                .setMediaMetadata(meta)
                .build()

            ctrl.setMediaItem(item, targetMs.coerceAtLeast(0L))
            ctrl.prepare()
            ctrl.playWhenReady = snap.isPlaying
            return
        }

        if (snap.isPlaying && !ctrl.isPlaying) {
            ctrl.play()
        } else if (!snap.isPlaying && ctrl.isPlaying) {
            ctrl.pause()
        }

        val currentPos = ctrl.currentPosition
        if (currentPos >= 0 && abs(currentPos - targetMs) > 2200L) {
            ctrl.seekTo(targetMs.coerceAtLeast(0L))
        }
    }

    fun stopAndClear() {
        lastStreamRev = -1
        val ctrl = controller ?: return
        try {
            if (ctrl.isPlaying) ctrl.pause()
            ctrl.stop()
            ctrl.clearMediaItems()
        } catch (_: Throwable) {}
    }

    fun release() {
        stopAndClear()
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        controller = null
    }
}
