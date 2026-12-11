package io.github.ness.mobile.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import io.github.ness.mobile.MainActivity
import io.github.ness.mobile.data.InnerTubeClient
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

@UnstableApi
internal object NessAudioCacheHolder {
    @Volatile
    private var cache: SimpleCache? = null

    private val urlUserAgents = ConcurrentHashMap<String, String>()

    fun registerUserAgent(streamUrl: String, userAgent: String) {
        if (urlUserAgents.size > 32) urlUserAgents.clear()
        urlUserAgents[streamUrl] = userAgent
    }

    fun lookupUserAgent(url: String): String {
        return urlUserAgents[url] ?: InnerTubeClient.IOS_UA
    }

    @Synchronized
    fun getCache(context: Context): SimpleCache {
        val existing = cache
        if (existing != null) return existing
        val dir = File(context.applicationContext.cacheDir, "ness_audio_cache_v2")
        val evictor = LeastRecentlyUsedCacheEvictor(256L * 1024L * 1024L)
        val db = StandaloneDatabaseProvider(context.applicationContext)
        return SimpleCache(dir, evictor, db).also { cache = it }
    }
}

/**
 * Wraps ExoPlayer so Android System Media Notification, Lockscreen, Bluetooth TWS headsets,
 * Car Bluetooth, and Smartwatches ALWAYS show enabled Next & Previous skip buttons routed directly
 * into NessPlayerEngine's queue!
 */
@UnstableApi
private class NessQueueForwardingPlayer(
    exoPlayer: ExoPlayer,
    private val engine: NessPlayerEngine
) : ForwardingPlayer(exoPlayer) {

    override fun getAvailableCommands(): Player.Commands {
        return super.getAvailableCommands().buildUpon()
            .add(Player.COMMAND_SEEK_TO_NEXT)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .build()
    }

    override fun isCommandAvailable(command: Int): Boolean {
        return when (command) {
            Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> engine.hasQueue()
            else -> super.isCommandAvailable(command)
        }
    }

    override fun hasNextMediaItem(): Boolean = engine.hasNextTrack()

    override fun hasPreviousMediaItem(): Boolean = engine.hasQueue()

    override fun seekToNext() {
        engine.skipNext()
    }

    override fun seekToNextMediaItem() {
        engine.skipNext()
    }

    override fun seekToPrevious() {
        engine.skipPrevious()
    }

    override fun seekToPreviousMediaItem() {
        engine.skipPrevious()
    }
}

/**
 * Foreground Media3 MediaSessionService.
 * Supports both local `file://` permanent offline tracks AND cached `https://` streams via DefaultDataSource + CacheDataSource.
 */
class NessPlaybackService : MediaSessionService() {
    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        val engine = NessPlayerEngine.getInstance(this)

        val okHttp = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .addInterceptor { chain ->
                val original = chain.request()
                val ua = NessAudioCacheHolder.lookupUserAgent(original.url.toString())
                chain.proceed(original.newBuilder().header("User-Agent", ua).build())
            }
            .build()

        val httpFactory = OkHttpDataSource.Factory(okHttp)
        val cacheHttpFactory = CacheDataSource.Factory()
            .setCache(NessAudioCacheHolder.getCache(this))
            .setUpstreamDataSourceFactory(httpFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

        // DefaultDataSource seamlessly routes `file://` (offline downloads) to FileDataSource
        // and `http(s)://` to our 256MB LRU CacheDataSource!
        val hybridFactory = DefaultDataSource.Factory(this, cacheHttpFactory)

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(hybridFactory))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build()
        player = exo
        engine.attachExoPlayer(exo)

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingActivity = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val forwarding = NessQueueForwardingPlayer(exo, engine)
        mediaSession = MediaSession.Builder(this, forwarding)
            .setSessionActivity(pendingActivity)
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = player
        // Keep playing if music is actively playing in background! Only stop if paused/idle.
        if (p == null || !p.playWhenReady || !p.isPlaying) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        val engine = NessPlayerEngine.getInstance(this)
        engine.dspManager.release()
        player?.let { engine.detachExoPlayer(it) }
        mediaSession?.run {
            player?.release()
            release()
        }
        mediaSession = null
        player = null
        super.onDestroy()
    }
}
