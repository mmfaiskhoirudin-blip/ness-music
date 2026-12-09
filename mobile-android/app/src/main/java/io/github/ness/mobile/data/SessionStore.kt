package io.github.ness.mobile.data

import android.content.Context

data class SavedSession(
    val baseUrl: String,
    val sessionToken: String,
    val selfClientId: String,
    val desktopName: String
)

class SessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("ness_connect_prefs", Context.MODE_PRIVATE)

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
        prefs.edit().clear().apply()
    }

    companion object {
        private const val KEY_BASE_URL = "base_url"
        private const val KEY_TOKEN = "session_token"
        private const val KEY_CLIENT_ID = "self_client_id"
        private const val KEY_DESKTOP_NAME = "desktop_name"
    }
}
