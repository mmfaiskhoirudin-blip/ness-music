package io.github.ness.mobile.data

import android.content.Context
import android.os.Build
import io.github.ness.mobile.BuildConfig
import java.util.UUID

data class SavedSession(
    val baseUrl: String,
    val sessionToken: String,
    val selfClientId: String,
    val desktopName: String
)

class SessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("ness_connect_prefs", Context.MODE_PRIVATE)

    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString(KEY_DEVICE_ID, "") ?: ""
        if (existing.isNotBlank()) return existing
        val created = "and_${UUID.randomUUID().toString().replace("-", "").take(12)}"
        prefs.edit().putString(KEY_DEVICE_ID, created).apply()
        return created
    }

    fun getCustomDeviceName(): String {
        val custom = prefs.getString(KEY_DEVICE_LABEL, "")?.trim().orEmpty()
        if (custom.isNotBlank()) return custom
        return "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".trim().take(36).ifBlank { "HP Android" }
    }

    fun saveCustomDeviceName(name: String) {
        prefs.edit().putString(KEY_DEVICE_LABEL, name.trim().take(36)).apply()
    }

    // --- Optional LAN Desktop session ---
    fun load(): SavedSession? {
        val url = prefs.getString(KEY_BASE_URL, "") ?: ""
        val tok = prefs.getString(KEY_TOKEN, "") ?: ""
        if (url.isBlank() || tok.isBlank()) return null
        return SavedSession(
            baseUrl = url,
            sessionToken = tok,
            selfClientId = prefs.getString(KEY_CLIENT_ID, "") ?: "",
            desktopName = prefs.getString(KEY_DESKTOP_NAME, "NESS Desktop") ?: "NESS Desktop"
        )
    }

    fun save(session: SavedSession) {
        prefs.edit()
            .putString(KEY_BASE_URL, session.baseUrl)
            .putString(KEY_TOKEN, session.sessionToken)
            .putString(KEY_CLIENT_ID, session.selfClientId)
            .putString(KEY_DESKTOP_NAME, session.desktopName)
            .apply()
    }

    fun updateClientId(clientId: String) {
        if (clientId.isBlank()) return
        prefs.edit().putString(KEY_CLIENT_ID, clientId).apply()
    }

    fun clear() {
        prefs.edit()
            .remove(KEY_BASE_URL)
            .remove(KEY_TOKEN)
            .remove(KEY_CLIENT_ID)
            .remove(KEY_DESKTOP_NAME)
            .apply()
    }

    // --- Official Built-In NESS Cloud Config (Zero manual setup!) ---
    fun loadCloudConfig(): CloudConfig {
        val customUrl = (prefs.getString(KEY_SB_URL, "") ?: "").trim().removeSuffix("/")
        val customKey = (prefs.getString(KEY_SB_KEY, "") ?: "").trim()
        return if (customUrl.startsWith("https://", true) && customKey.length >= 20) {
            CloudConfig(customUrl, customKey)
        } else {
            CloudConfig(
                supabaseUrl = BuildConfig.DEFAULT_SUPABASE_URL,
                supabaseAnonKey = BuildConfig.DEFAULT_SUPABASE_ANON_KEY
            )
        }
    }

    fun saveCloudConfig(config: CloudConfig) {
        prefs.edit()
            .putString(KEY_SB_URL, config.supabaseUrl.trim().removeSuffix("/"))
            .putString(KEY_SB_KEY, config.supabaseAnonKey.trim())
            .apply()
    }

    fun resetToOfficialCloud() {
        prefs.edit().remove(KEY_SB_URL).remove(KEY_SB_KEY).apply()
    }

    fun loadCloudUser(): CloudUserSession? {
        val uid = prefs.getString(KEY_USER_ID, "") ?: ""
        val token = prefs.getString(KEY_USER_ACCESS, "") ?: ""
        val refresh = prefs.getString(KEY_USER_REFRESH, "") ?: ""
        if (uid.isBlank() || (token.isBlank() && refresh.isBlank())) return null
        return CloudUserSession(
            userId = uid,
            email = prefs.getString(KEY_USER_EMAIL, "") ?: "",
            displayName = prefs.getString(KEY_USER_NAME, "") ?: "",
            accessToken = token,
            refreshToken = refresh,
            expiresAtMs = prefs.getLong(KEY_USER_EXPIRES, 0L)
        )
    }

    fun saveCloudUser(session: CloudUserSession) {
        prefs.edit()
            .putString(KEY_USER_ID, session.userId)
            .putString(KEY_USER_EMAIL, session.email)
            .putString(KEY_USER_NAME, session.displayName)
            .putString(KEY_USER_ACCESS, session.accessToken)
            .putString(KEY_USER_REFRESH, session.refreshToken)
            .putLong(KEY_USER_EXPIRES, session.expiresAtMs)
            .apply()
    }

    fun clearCloudUser() {
        prefs.edit()
            .remove(KEY_USER_ID)
            .remove(KEY_USER_EMAIL)
            .remove(KEY_USER_NAME)
            .remove(KEY_USER_ACCESS)
            .remove(KEY_USER_REFRESH)
            .remove(KEY_USER_EXPIRES)
            .apply()
    }

    fun loadAudioFx(): AudioFxPreset = AudioFxPreset.fromId(prefs.getString(KEY_AUDIO_FX, null))

    fun saveAudioFx(preset: AudioFxPreset) {
        prefs.edit().putString(KEY_AUDIO_FX, preset.id).apply()
    }

    fun loadOriginGlassPreset(): OriginGlassPreset =
        OriginGlassPreset.fromId(prefs.getString(KEY_GLASS_PRESET, null))

    fun saveOriginGlassPreset(preset: OriginGlassPreset) {
        prefs.edit().putString(KEY_GLASS_PRESET, preset.id).apply()
    }

    fun loadAudioStudio(): AudioStudioSettings {
        val eq = EqPreset.fromId(prefs.getString(KEY_EQ_PRESET, null))
        val rawBands = (prefs.getString(KEY_EQ_CUSTOM_BANDS, "") ?: "")
            .split(",")
            .mapNotNull { it.trim().toFloatOrNull() }
        val bands = List(5) { i -> rawBands.getOrElse(i) { 0f }.coerceIn(-10f, 10f) }
        val bass = prefs.getInt(KEY_BASS_BOOST, 0).coerceIn(0, 100)
        val clarity = prefs.getInt(KEY_CLARITY_BOOST, 0).coerceIn(0, 100)
        val crossfade = prefs.getInt(KEY_CROSSFADE_SEC, 0).coerceIn(0, 8)
        return AudioStudioSettings(
            eqPreset = eq,
            customBandsDb = bands,
            bassBoostPct = bass,
            clarityPct = clarity,
            crossfadeSec = crossfade
        )
    }

    fun saveAudioStudio(settings: AudioStudioSettings) {
        val bandsCsv = List(5) { i ->
            settings.customBandsDb.getOrElse(i) { 0f }.coerceIn(-10f, 10f)
        }.joinToString(",") { String.format(java.util.Locale.US, "%.1f", it) }
        prefs.edit()
            .putString(KEY_EQ_PRESET, settings.eqPreset.id)
            .putString(KEY_EQ_CUSTOM_BANDS, bandsCsv)
            .putInt(KEY_BASS_BOOST, settings.bassBoostPct.coerceIn(0, 100))
            .putInt(KEY_CLARITY_BOOST, settings.clarityPct.coerceIn(0, 100))
            .putInt(KEY_CROSSFADE_SEC, settings.crossfadeSec.coerceIn(0, 8))
            .apply()
    }

    companion object {
        private const val KEY_DEVICE_ID = "device_uuid"
        private const val KEY_DEVICE_LABEL = "device_custom_label"
        private const val KEY_BASE_URL = "base_url"
        private const val KEY_TOKEN = "session_token"
        private const val KEY_CLIENT_ID = "self_client_id"
        private const val KEY_DESKTOP_NAME = "desktop_name"
        private const val KEY_SB_URL = "supabase_url"
        private const val KEY_SB_KEY = "supabase_anon_key"
        private const val KEY_USER_ID = "cloud_user_id"
        private const val KEY_USER_EMAIL = "cloud_user_email"
        private const val KEY_USER_NAME = "cloud_user_name"
        private const val KEY_USER_ACCESS = "cloud_user_access"
        private const val KEY_USER_REFRESH = "cloud_user_refresh"
        private const val KEY_USER_EXPIRES = "cloud_user_expires"
        private const val KEY_AUDIO_FX = "audio_fx_preset"
        private const val KEY_GLASS_PRESET = "origin_glass_preset"
        private const val KEY_EQ_PRESET = "audio_eq_preset"
        private const val KEY_EQ_CUSTOM_BANDS = "audio_eq_custom_bands"
        private const val KEY_BASS_BOOST = "audio_bass_boost_pct"
        private const val KEY_CLARITY_BOOST = "audio_clarity_pct"
        private const val KEY_CROSSFADE_SEC = "audio_crossfade_sec"
    }
}
