package io.github.ness.mobile.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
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
        if (urlUserAgents.size > 24) urlUserAgents.clear()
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
        val evictor = LeastRecentlyUsedCacheEvictor(256L * 1024L * 1024L) // 256 MB LRU offline cache
        val db = StandaloneDatabaseProvider(context.applicationContext)
        return SimpleCache(dir, evictor, db).also { cache = it }
    }
}

/**
 * Native Media3 MediaSessionService backing standalone & handoff Android playback.
 * Features:
 * - 256 MB LRU SimpleCache for instant replays & smooth buffering
 * - Dynamic per-stream User-Agent header injection (prevents YouTube 403)
 * - Lockscreen controls, Media Notification artwork, Bluetooth buttons, and audio focus/noisy handling
 */
class NessPlaybackService : MediaSessionService() {
    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        val okHttp = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .addInterceptor { chain ->
                val original = chain.request()
                val urlStr = original.url.toString()
                val ua = NessAudioCacheHolder.lookupUserAgent(urlStr)
                val updated = original.newBuilder()
                    .header("User-Agent", ua)
                    .build()
                chain.proceed(updated)
            }
            .build()

        val upstreamFactory = OkHttpDataSource.Factory(okHttp)
        val cacheFactory = CacheDataSource.Factory()
            .setCache(NessAudioCacheHolder.getCache(this))
            .setUpstreamDataSourceFactory(upstreamFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(cacheFactory))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build()
        player = exo

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingActivity = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSession.Builder(this, exo)
            .setSessionActivity(pendingActivity)
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        player = null
        super.onDestroy()
    }
}
