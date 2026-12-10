package io.github.ness.mobile.data

import io.github.ness.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.util.concurrent.TimeUnit

data class AppUpdateInfo(
    val latestVersion: String,
    val apkDownloadUrl: String,
    val releasePageUrl: String,
    val sizeMb: Double
)

/**
 * Checks GitHub Releases (`mmfaiskhoirudin-blip/ness-music`) for a newer `NESS-Mobile-vX.Y.Z.apk`
 * so users get a 1-tap update banner inside the app just like NESS Desktop.
 */
object AppUpdater {
    private val http = OkHttpClient.Builder()
        .connectTimeout(7, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    private val APK_VER_REGEX = Regex("NESS-Mobile-v(\\d+\\.\\d+\\.\\d+)\\.apk", RegexOption.IGNORE_CASE)

    suspend fun checkForUpdate(currentVersion: String = BuildConfig.VERSION_NAME): AppUpdateInfo? = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("https://api.github.com/repos/mmfaiskhoirudin-blip/ness-music/releases?per_page=5")
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "NESSMusicMobile/$currentVersion")
            .get()
            .build()
        try {
            http.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (!res.isSuccessful || !text.startsWith("[")) return@withContext null
                val releases = JSONArray(text)
                for (rIdx in 0 until releases.length()) {
                    val rel = releases.optJSONObject(rIdx) ?: continue
                    if (rel.optBoolean("draft", false)) continue
                    val pageUrl = rel.optString("html_url", "https://github.com/mmfaiskhoirudin-blip/ness-music/releases")
                    val assets = rel.optJSONArray("assets") ?: continue
                    for (aIdx in 0 until assets.length()) {
                        val asset = assets.optJSONObject(aIdx) ?: continue
                        val name = asset.optString("name", "")
                        val match = APK_VER_REGEX.find(name) ?: continue
                        val remoteVer = match.groupValues[1]
                        if (isNewerSemver(remoteVer, currentVersion)) {
                            val dlUrl = asset.optString("browser_download_url", "")
                            val sizeMb = asset.optLong("size", 0L) / (1024.0 * 1024.0)
                            if (dlUrl.isNotBlank()) {
                                return@withContext AppUpdateInfo(
                                    latestVersion = remoteVer,
                                    apkDownloadUrl = dlUrl,
                                    releasePageUrl = pageUrl,
                                    sizeMb = sizeMb
                                )
                            }
                        }
                    }
                }
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun isNewerSemver(candidate: String, current: String): Boolean {
        val cParts = candidate.trim().removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        val curParts = current.trim().removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        for (i in 0 until 3) {
            val a = cParts.getOrElse(i) { 0 }
            val b = curParts.getOrElse(i) { 0 }
            if (a > b) return true
            if (a < b) return false
        }
        return false
    }
}
