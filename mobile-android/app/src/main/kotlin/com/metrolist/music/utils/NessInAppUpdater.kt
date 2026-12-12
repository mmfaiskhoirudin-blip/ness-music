package com.metrolist.music.utils

import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import com.metrolist.music.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.TimeUnit

data class MobileReleaseUpdate(
    val version: String,
    val tagName: String,
    val apkName: String,
    val downloadUrl: String,
    val sizeBytes: Long,
    val sha256: String,
    val releaseNotes: String,
    val publishedAt: String,
)

sealed interface NessUpdateUiState {
    data object Idle : NessUpdateUiState
    data object Checking : NessUpdateUiState
    data class UpToDate(val currentVersion: String) : NessUpdateUiState
    data class Available(val release: MobileReleaseUpdate) : NessUpdateUiState
    data class Downloading(
        val release: MobileReleaseUpdate,
        val progressPercent: Int,
        val downloadedBytes: Long,
        val totalBytes: Long,
    ) : NessUpdateUiState

    data class ReadyToInstall(
        val release: MobileReleaseUpdate,
        val apkFile: File,
        val waitingPermission: Boolean = false,
    ) : NessUpdateUiState

    data class Error(
        val message: String,
        val release: MobileReleaseUpdate? = null,
    ) : NessUpdateUiState
}

object NessInAppUpdater {
    const val RELEASES_API_URL =
        "https://api.github.com/repos/mmfaiskhoirudin-blip/ness-music/releases?per_page=10"

    private val MOBILE_APK_REGEX = Regex(
        """^NESS-Mobile-v(\d+\.\d+\.\d+)\.apk$""",
        RegexOption.IGNORE_CASE,
    )

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    fun parseLatestMobileRelease(releasesJsonArrayText: String): MobileReleaseUpdate? {
        val releases = try {
            JSONArray(releasesJsonArrayText)
        } catch (_: Throwable) {
            return null
        }

        var best: MobileReleaseUpdate? = null
        for (i in 0 until releases.length()) {
            val rel = releases.optJSONObject(i) ?: continue
            if (rel.optBoolean("draft", false)) continue
            val tagName = rel.optString("tag_name", "")
            val notes = rel.optString("body", "")
            val publishedAt = rel.optString("published_at", "")
            val assets = rel.optJSONArray("assets") ?: continue

            for (j in 0 until assets.length()) {
                val asset = assets.optJSONObject(j) ?: continue
                val name = asset.optString("name", "")
                val match = MOBILE_APK_REGEX.matchEntire(name) ?: continue
                val mobileVersion = match.groupValues[1]
                val downloadUrl = asset.optString("browser_download_url", "")
                if (downloadUrl.isBlank()) continue
                val sizeBytes = asset.optLong("size", 0L)
                val rawDigest = asset.optString("digest", "")
                val sha256 = rawDigest
                    .removePrefix("sha256:")
                    .trim()
                    .takeIf { it.length == 64 }
                    .orEmpty()

                val candidate = MobileReleaseUpdate(
                    version = mobileVersion,
                    tagName = tagName,
                    apkName = name,
                    downloadUrl = downloadUrl,
                    sizeBytes = sizeBytes,
                    sha256 = sha256,
                    releaseNotes = notes,
                    publishedAt = publishedAt,
                )
                if (best == null || Updater.compareVersions(candidate.version, best.version) > 0) {
                    best = candidate
                }
            }
        }
        return best
    }

    suspend fun checkForMobileUpdate(
        currentVersion: String = BuildConfig.BASE_VERSION_NAME,
    ): NessUpdateUiState = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url(RELEASES_API_URL)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "NESS-Mobile-Android/$currentVersion")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext NessUpdateUiState.Error(
                        "Gagal memeriksa pembaruan (HTTP ${res.code}).",
                    )
                }
                val body = res.body?.string().orEmpty()
                val latest = parseLatestMobileRelease(body)
                    ?: return@withContext NessUpdateUiState.UpToDate(currentVersion)

                if (Updater.isUpdateAvailable(currentVersion, latest.version)) {
                    NessUpdateUiState.Available(latest)
                } else {
                    NessUpdateUiState.UpToDate(currentVersion)
                }
            }
        } catch (e: Throwable) {
            NessUpdateUiState.Error(
                "Tidak dapat menjangkau GitHub Releases (${e.message ?: "periksa koneksi"}).",
            )
        }
    }

    suspend fun downloadUpdateApk(
        context: Context,
        release: MobileReleaseUpdate,
        onProgress: (NessUpdateUiState.Downloading) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            val partFile = File(updatesDir, "${release.apkName}.part")
            val finalFile = File(updatesDir, release.apkName)
            if (partFile.exists()) partFile.delete()

            val req = Request.Builder()
                .url(release.downloadUrl)
                .header("User-Agent", "NESS-Mobile-Android/${BuildConfig.BASE_VERSION_NAME}")
                .get()
                .build()

            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    error("Unduhan gagal dengan kode HTTP ${res.code}")
                }
                val body = res.body ?: error("Body unduhan kosong")
                val headerTotal = body.contentLength()
                val expectedTotal = when {
                    headerTotal > 0L -> headerTotal
                    release.sizeBytes > 0L -> release.sizeBytes
                    else -> -1L
                }

                val digest = MessageDigest.getInstance("SHA-256")
                val buf = ByteArray(32 * 1024)
                var downloaded = 0L
                var lastEmitTime = 0L

                onProgress(
                    NessUpdateUiState.Downloading(
                        release = release,
                        progressPercent = 0,
                        downloadedBytes = 0L,
                        totalBytes = expectedTotal.coerceAtLeast(0L),
                    ),
                )

                body.byteStream().use { input ->
                    FileOutputStream(partFile).use { output ->
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            digest.update(buf, 0, read)
                            downloaded += read

                            val now = System.currentTimeMillis()
                            if (now - lastEmitTime >= 120L || downloaded == expectedTotal) {
                                lastEmitTime = now
                                val pct = if (expectedTotal > 0L) {
                                    ((downloaded * 100L) / expectedTotal).toInt().coerceIn(0, 100)
                                } else {
                                    0
                                }
                                onProgress(
                                    NessUpdateUiState.Downloading(
                                        release = release,
                                        progressPercent = pct,
                                        downloadedBytes = downloaded,
                                        totalBytes = expectedTotal.coerceAtLeast(0L),
                                    ),
                                )
                            }
                        }
                        output.fd.sync()
                    }
                }

                if (downloaded < 1_000_000L) {
                    partFile.delete()
                    error("Ukuran file APK tidak valid ($downloaded byte)")
                }
                if (release.sizeBytes > 0L && downloaded != release.sizeBytes) {
                    partFile.delete()
                    error("Ukuran unduhan tidak lengkap ($downloaded / ${release.sizeBytes} byte)")
                }

                // Verify ZIP / APK magic header (PK\x03\x04)
                val magic = ByteArray(4)
                partFile.inputStream().use { it.read(magic) }
                if (magic[0] != 0x50.toByte() || magic[1] != 0x4B.toByte() ||
                    magic[2] != 0x03.toByte() || magic[3] != 0x04.toByte()
                ) {
                    partFile.delete()
                    error("File yang diunduh bukan paket APK yang valid")
                }

                if (release.sha256.length == 64) {
                    val actualHex = digest.digest().joinToString("") { "%02x".format(Locale.US, it) }
                    if (!actualHex.equals(release.sha256, ignoreCase = true)) {
                        partFile.delete()
                        error("Verifikasi integritas SHA-256 gagal")
                    }
                }
            }

            if (finalFile.exists()) finalFile.delete()
            if (!partFile.renameTo(finalFile)) {
                partFile.copyTo(finalFile, overwrite = true)
                partFile.delete()
            }
            onProgress(
                NessUpdateUiState.Downloading(
                    release = release,
                    progressPercent = 100,
                    downloadedBytes = finalFile.length(),
                    totalBytes = finalFile.length(),
                ),
            )
            finalFile
        }
    }

    fun cleanupOldUpdateApks(
        context: Context,
        currentVersion: String = BuildConfig.BASE_VERSION_NAME,
    ) {
        runCatching {
            val updatesDir = File(context.cacheDir, "updates")
            if (!updatesDir.exists()) return@runCatching
            updatesDir.listFiles()?.forEach { file ->
                if (file.name.endsWith(".part", ignoreCase = true)) {
                    file.delete()
                    return@forEach
                }
                val match = MOBILE_APK_REGEX.matchEntire(file.name)
                if (match != null) {
                    val cachedVer = match.groupValues[1]
                    if (Updater.compareVersions(cachedVer, currentVersion) <= 0) {
                        file.delete()
                    }
                }
            }
        }
    }

    /**
     * Triggers native Android PackageInstaller in-place over the existing NESS installation.
     * Returns true if the installer activity was launched, or false if the user was first
     * directed to Settings to grant unknown-app installation permission.
     */
    fun installDownloadedApk(context: Context, apkFile: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                "package:${context.packageName}".toUri(),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(permIntent)
            return false
        }

        val apkUri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.FileProvider",
            apkFile,
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(installIntent)
        return true
    }

    fun formatBytesMb(bytes: Long): String {
        if (bytes <= 0L) return "0.0 MB"
        return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }
}
