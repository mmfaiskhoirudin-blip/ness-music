package io.github.ness.mobile.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.github.ness.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

data class AppUpdateInfo(
    val latestVersion: String,
    val apkDownloadUrl: String,
    val releasePageUrl: String,
    val sizeBytes: Long,
    val sizeMb: Double,
    val sha256Hex: String = "",
    val releaseNotes: String = ""
)

sealed class UpdateCheckOutcome {
    data class UpToDate(val currentVersion: String) : UpdateCheckOutcome()
    data class UpdateAvailable(val info: AppUpdateInfo) : UpdateCheckOutcome()
    data class Error(val message: String) : UpdateCheckOutcome()
}

enum class InstallTriggerResult {
    LAUNCHED_INSTALLER,
    NEEDS_UNKNOWN_SOURCES_PERMISSION,
    FAILED
}

/**
 * Full Native In-App Auto-Updater for NESS Mobile:
 * - Parses GitHub Releases and selects the strictly highest SemVer APK asset.
 * - Streams APK directly into app cache with live progress, ZIP magic-header & SHA-256 verification.
 * - Cleans up stale cached APKs automatically once installed.
 * - Installs in-place over existing NESS Mobile installs via FileProvider + Android PackageInstaller.
 */
object AppUpdater {
    private val apiHttp = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()

    private val downloadHttp = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val APK_VER_REGEX = Regex("NESS-Mobile-v(\\d+\\.\\d+\\.\\d+)\\.apk", RegexOption.IGNORE_CASE)
    private val HEX64_REGEX = Regex("^[0-9a-f]{64}$")

    suspend fun checkForUpdate(currentVersion: String = BuildConfig.VERSION_NAME): AppUpdateInfo? =
        (checkForUpdateOutcome(currentVersion) as? UpdateCheckOutcome.UpdateAvailable)?.info

    suspend fun checkForUpdateOutcome(currentVersion: String = BuildConfig.VERSION_NAME): UpdateCheckOutcome =
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("https://api.github.com/repos/mmfaiskhoirudin-blip/ness-music/releases?per_page=8")
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "NESSMusicMobile/$currentVersion")
                .get()
                .build()
            try {
                apiHttp.newCall(req).execute().use { res ->
                    if (res.code == 403 || res.code == 429) {
                        return@withContext UpdateCheckOutcome.Error("Batas permintaan GitHub tercapai, coba lagi sebentar.")
                    }
                    val text = res.body?.string().orEmpty()
                    if (!res.isSuccessful || !text.startsWith("[")) {
                        return@withContext UpdateCheckOutcome.Error("Gagal memeriksa pembaruan (HTTP ${res.code}).")
                    }
                    parseLatestReleaseFromJson(text, currentVersion)
                }
            } catch (_: Throwable) {
                UpdateCheckOutcome.Error("Gagal memeriksa pembaruan — periksa koneksi internet.")
            }
        }

    fun parseLatestReleaseFromJson(jsonText: String, currentVersion: String): UpdateCheckOutcome {
        return try {
            val releases = JSONArray(jsonText)
            var bestInfo: AppUpdateInfo? = null
            for (rIdx in 0 until releases.length()) {
                val rel = releases.optJSONObject(rIdx) ?: continue
                if (rel.optBoolean("draft", false)) continue
                val pageUrl = rel.optString("html_url", "https://github.com/mmfaiskhoirudin-blip/ness-music/releases")
                val cleanedNotes = cleanReleaseNotes(rel.optString("body", ""))
                val assets = rel.optJSONArray("assets") ?: continue
                for (aIdx in 0 until assets.length()) {
                    val asset = assets.optJSONObject(aIdx) ?: continue
                    val name = asset.optString("name", "")
                    val match = APK_VER_REGEX.find(name) ?: continue
                    val remoteVer = match.groupValues[1]
                    if (!isNewerSemver(remoteVer, currentVersion)) continue
                    val dlUrl = asset.optString("browser_download_url", "")
                    if (dlUrl.isBlank()) continue

                    val currentBest = bestInfo
                    if (currentBest == null || compareSemver(remoteVer, currentBest.latestVersion) > 0) {
                        val sizeBytes = asset.optLong("size", 0L).coerceAtLeast(0L)
                        bestInfo = AppUpdateInfo(
                            latestVersion = remoteVer,
                            apkDownloadUrl = dlUrl,
                            releasePageUrl = pageUrl,
                            sizeBytes = sizeBytes,
                            sizeMb = sizeBytes / (1024.0 * 1024.0),
                            sha256Hex = parseSha256Digest(asset.optString("digest", "")),
                            releaseNotes = cleanedNotes
                        )
                    }
                }
            }
            if (bestInfo != null) {
                UpdateCheckOutcome.UpdateAvailable(bestInfo)
            } else {
                UpdateCheckOutcome.UpToDate(currentVersion)
            }
        } catch (_: Throwable) {
            UpdateCheckOutcome.Error("Format respons pembaruan tidak valid.")
        }
    }

    internal fun parseSha256Digest(raw: String): String {
        val clean = raw.trim().removePrefix("sha256:").lowercase(Locale.ROOT)
        return if (clean.matches(HEX64_REGEX)) clean else ""
    }

    private fun cleanReleaseNotes(rawBody: String): String {
        if (rawBody.isBlank()) return ""
        return rawBody.lineSequence()
            .map { line ->
                line.trim()
                    .removePrefix("#").removePrefix("#").removePrefix("#").removePrefix("#")
                    .trim()
                    .removePrefix("- ").removePrefix("* ")
                    .replace("**", "")
                    .replace("`", "")
                    .trim()
            }
            .filter { it.isNotBlank() && !it.startsWith(">") }
            .take(3)
            .joinToString(" · ")
            .take(160)
    }

    fun updateCacheDir(context: Context): File = File(context.cacheDir, "updates").apply { mkdirs() }

    fun targetApkFile(context: Context, version: String): File =
        File(updateCacheDir(context), "NESS-Mobile-v$version.apk")

    fun cleanupOldUpdateApks(context: Context, currentVersion: String = BuildConfig.VERSION_NAME) {
        runCatching {
            val dir = File(context.cacheDir, "updates")
            if (!dir.exists() || !dir.isDirectory) return
            dir.listFiles()?.forEach { f ->
                val name = f.name
                if (name.endsWith(".part", ignoreCase = true)) {
                    f.delete()
                } else {
                    val m = APK_VER_REGEX.find(name)
                    if (m != null) {
                        val fileVer = m.groupValues[1]
                        if (!isNewerSemver(fileVer, currentVersion)) {
                            f.delete()
                        }
                    }
                }
            }
        }
    }

    fun getVerifiedCachedApk(context: Context, info: AppUpdateInfo): File? {
        val file = targetApkFile(context, info.latestVersion)
        if (!file.exists() || !file.isFile) return null
        if (!verifyApkFile(file, info)) {
            file.delete()
            return null
        }
        return file
    }

    suspend fun downloadUpdateApk(
        context: Context,
        info: AppUpdateInfo,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        val existing = getVerifiedCachedApk(context, info)
        if (existing != null) {
            onProgress(100, existing.length(), existing.length())
            return@withContext Result.success(existing)
        }

        val dir = updateCacheDir(context)
        val finalFile = File(dir, "NESS-Mobile-v${info.latestVersion}.apk")
        val partFile = File(dir, "NESS-Mobile-v${info.latestVersion}.apk.part")
        if (partFile.exists()) partFile.delete()

        val req = Request.Builder()
            .url(info.apkDownloadUrl)
            .header("User-Agent", "NESSMusicMobile/${BuildConfig.VERSION_NAME}")
            .get()
            .build()

        try {
            downloadHttp.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext Result.failure(IllegalStateException("Unduhan gagal (HTTP ${res.code})"))
                }
                val body = res.body ?: return@withContext Result.failure(IllegalStateException("Body kosong"))
                val totalBytes = body.contentLength().takeIf { it > 0L } ?: info.sizeBytes
                val digest = MessageDigest.getInstance("SHA-256")
                val buffer = ByteArray(16 * 1024)
                var downloaded = 0L
                var lastEmitMs = 0L

                body.byteStream().use { input ->
                    FileOutputStream(partFile).use { output ->
                        while (true) {
                            coroutineContext.ensureActive()
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (now - lastEmitMs >= 80L) {
                                lastEmitMs = now
                                val pct = if (totalBytes > 0L) ((downloaded * 100L) / totalBytes).toInt().coerceIn(1, 99) else 0
                                onProgress(pct, downloaded, totalBytes)
                            }
                        }
                        output.flush()
                    }
                }

                if (downloaded < 1_000_000L) {
                    partFile.delete()
                    return@withContext Result.failure(IllegalStateException("File APK terlalu kecil atau rusak"))
                }
                if (info.sizeBytes > 0L && downloaded != info.sizeBytes) {
                    partFile.delete()
                    return@withContext Result.failure(IllegalStateException("Ukuran file tidak sesuai ($downloaded != ${info.sizeBytes})"))
                }
                if (!hasValidZipMagic(partFile)) {
                    partFile.delete()
                    return@withContext Result.failure(IllegalStateException("File yang diunduh bukan paket APK yang valid"))
                }
                val computedHex = digest.digest().joinToString("") { "%02x".format(it) }
                if (info.sha256Hex.isNotBlank() && !computedHex.equals(info.sha256Hex, ignoreCase = true)) {
                    partFile.delete()
                    return@withContext Result.failure(IllegalStateException("Verifikasi keamanan SHA-256 gagal"))
                }

                if (finalFile.exists()) finalFile.delete()
                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }
                onProgress(100, downloaded, totalBytes.coerceAtLeast(downloaded))
                Result.success(finalFile)
            }
        } catch (t: Throwable) {
            partFile.delete()
            Result.failure(t)
        }
    }

    private fun verifyApkFile(file: File, info: AppUpdateInfo): Boolean {
        val len = file.length()
        if (len < 1_000_000L) return false
        if (info.sizeBytes > 0L && len != info.sizeBytes) return false
        if (!hasValidZipMagic(file)) return false
        if (info.sha256Hex.isNotBlank()) {
            val computed = sha256OfFile(file) ?: return false
            if (!computed.equals(info.sha256Hex, ignoreCase = true)) return false
        }
        return true
    }

    private fun hasValidZipMagic(file: File): Boolean {
        return runCatching {
            FileInputStream(file).use { fis ->
                val magic = ByteArray(4)
                val n = fis.read(magic)
                n == 4 && magic[0] == 0x50.toByte() && magic[1] == 0x4B.toByte() &&
                    magic[2] == 0x03.toByte() && magic[3] == 0x04.toByte()
            }
        }.getOrDefault(false)
    }

    private fun sha256OfFile(file: File): String? = runCatching {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(16 * 1024)
        FileInputStream(file).use { fis ->
            while (true) {
                val r = fis.read(buf)
                if (r <= 0) break
                digest.update(buf, 0, r)
            }
        }
        digest.digest().joinToString("") { "%02x".format(it) }
    }.getOrNull()

    fun canInstallPackages(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun launchApkInstaller(context: Context, apkFile: File): InstallTriggerResult {
        if (!apkFile.exists() || !apkFile.isFile) return InstallTriggerResult.FAILED
        if (!canInstallPackages(context)) {
            return runCatching {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(permIntent)
                InstallTriggerResult.NEEDS_UNKNOWN_SOURCES_PERMISSION
            }.getOrDefault(InstallTriggerResult.FAILED)
        }

        return runCatching {
            val contentUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(installIntent)
            InstallTriggerResult.LAUNCHED_INSTALLER
        }.getOrDefault(InstallTriggerResult.FAILED)
    }

    fun isNewerSemver(candidate: String, current: String): Boolean =
        compareSemver(candidate, current) > 0

    fun compareSemver(a: String, b: String): Int {
        val aParts = a.trim().removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        val bParts = b.trim().removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        for (i in 0 until 3) {
            val x = aParts.getOrElse(i) { 0 }
            val y = bParts.getOrElse(i) { 0 }
            if (x != y) return x.compareTo(y)
        }
        return 0
    }
}
