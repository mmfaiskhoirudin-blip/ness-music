package io.github.ness.mobile.data

import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

data class PairResult(
    val ok: Boolean,
    val session: SavedSession? = null,
    val snapshot: PlaybackSnapshot? = null,
    val error: String = ""
)

class NessConnectClient(
    private val scope: CoroutineScope,
    private val onSelfClientId: (String) -> Unit = {}
) {
    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val wsEpoch = AtomicInteger(0)

    @Volatile var baseUrl: String = ""
        private set
    @Volatile var sessionToken: String = ""
        private set
    @Volatile var selfClientId: String = ""
        private set

    private var webSocket: WebSocket? = null
    private var reconnectJob: Job? = null
    private var reconnectDelayMs = 1000L

    private val _status = MutableStateFlow(ConnectionStatus.DISCONNECTED)
    val status: StateFlow<ConnectionStatus> = _status.asStateFlow()

    private val _snapshot = MutableStateFlow<PlaybackSnapshot?>(null)
    val snapshot: StateFlow<PlaybackSnapshot?> = _snapshot.asStateFlow()

    fun configure(session: SavedSession) {
        baseUrl = session.baseUrl.trimEnd('/')
        sessionToken = session.sessionToken
        selfClientId = session.selfClientId
    }

    fun artProxyUrl(rawThumb: String?): String? {
        val raw = rawThumb?.trim().orEmpty()
        if (raw.isEmpty() || baseUrl.isEmpty() || sessionToken.isEmpty()) return null
        if (!raw.startsWith("http://", true) && !raw.startsWith("https://", true)) return null
        val encTok = URLEncoder.encode(sessionToken, StandardCharsets.UTF_8.name())
        val encUrl = URLEncoder.encode(raw, StandardCharsets.UTF_8.name())
        return "$baseUrl/connect/art?token=$encTok&url=$encUrl"
    }

    fun audioStreamUrl(streamRev: Int): String? {
        if (baseUrl.isEmpty() || sessionToken.isEmpty()) return null
        val encTok = URLEncoder.encode(sessionToken, StandardCharsets.UTF_8.name())
        return "$baseUrl/connect/audio-stream?token=$encTok&srev=$streamRev"
    }

    suspend fun pair(targetBaseUrl: String, pin: String = "", pairToken: String = ""): PairResult = withContext(Dispatchers.IO) {
        val cleanBase = targetBaseUrl.trimEnd('/')
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(42).ifEmpty { "HP Android" }
        val payload = JSONObject().apply {
            if (pairToken.isNotBlank()) put("pairToken", pairToken.trim())
            if (pin.isNotBlank()) put("pin", pin.trim())
            put("deviceName", deviceName)
        }
        val req = Request.Builder()
            .url("$cleanBase/connect/pair")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val bodyStr = res.body?.string().orEmpty()
                val obj = try { JSONObject(bodyStr) } catch (_: Throwable) { JSONObject() }
                if (!res.isSuccessful || !obj.optBoolean("ok", false)) {
                    return@withContext PairResult(
                        ok = false,
                        error = obj.optString("error", "Gagal menghubungkan (HTTP ${res.code})")
                    )
                }
                val token = obj.optString("sessionToken", "")
                val cid = obj.optString("clientId", "")
                val dName = obj.optString("desktopName", "NESS Desktop")
                if (token.isEmpty()) {
                    return@withContext PairResult(ok = false, error = "Token sesi tidak diterima")
                }
                val saved = SavedSession(cleanBase, token, cid, dName)
                configure(saved)
                val snapObj = obj.optJSONObject("state")
                val snap = if (snapObj != null) ProtocolParser.parseSnapshot(snapObj, null, true) else null
                if (snap != null) _snapshot.value = snap
                PairResult(ok = true, session = saved, snapshot = snap)
            }
        } catch (e: Throwable) {
            PairResult(ok = false, error = "PC tidak terjangkau di Wi-Fi (${e.message ?: "timeout"})")
        }
    }

    fun connectWebSocket() {
        val url = baseUrl
        val tok = sessionToken
        if (url.isBlank() || tok.isBlank()) {
            _status.value = ConnectionStatus.DISCONNECTED
            return
        }
        reconnectJob?.cancel()
        val myEpoch = wsEpoch.incrementAndGet()
        try { webSocket?.close(1000, "reconnecting") } catch (_: Throwable) {}
        webSocket = null

        _status.value = if (_snapshot.value == null) ConnectionStatus.CONNECTING else ConnectionStatus.RECONNECTING
        val wsSchemeUrl = url.replaceFirst("^http://".toRegex(RegexOption.IGNORE_CASE), "ws://")
            .replaceFirst("^https://".toRegex(RegexOption.IGNORE_CASE), "wss://")
        val encTok = URLEncoder.encode(tok, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("$wsSchemeUrl/ws/connect?token=$encTok")
            .header("x-ness-connect-token", tok)
            .build()

        webSocket = httpClient.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (wsEpoch.get() != myEpoch) {
                    ws.close(1000, "stale")
                    return
                }
                reconnectDelayMs = 1000L
                _status.value = ConnectionStatus.LIVE
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (wsEpoch.get() != myEpoch) return
                try {
                    val msg = JSONObject(text)
                    val cid = msg.optString("selfClientId", "")
                    if (cid.isNotBlank() && cid != selfClientId) {
                        selfClientId = cid
                        onSelfClientId(cid)
                    }
                    val type = msg.optString("type", "")
                    val payload = msg.optJSONObject("payload") ?: return
                    when (type) {
                        "STATE_SNAPSHOT" -> _snapshot.value = ProtocolParser.parseSnapshot(payload, _snapshot.value, true)
                        "STATE_PATCH" -> _snapshot.value = ProtocolParser.parseSnapshot(payload, _snapshot.value, false)
                    }
                } catch (_: Throwable) {}
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (wsEpoch.get() != myEpoch) return
                if (code == 4001) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return
                }
                scheduleReconnect(myEpoch)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (wsEpoch.get() != myEpoch) return
                if (response?.code == 401) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return
                }
                scheduleReconnect(myEpoch)
            }
        })
    }

    private fun scheduleReconnect(epoch: Int) {
        if (wsEpoch.get() != epoch || sessionToken.isBlank()) return
        _status.value = ConnectionStatus.RECONNECTING
        reconnectJob?.cancel()
        reconnectJob = scope.launch(Dispatchers.IO) {
            delay(reconnectDelayMs)
            reconnectDelayMs = (reconnectDelayMs * 1.5).toLong().coerceAtMost(7000L)
            if (wsEpoch.get() != epoch || sessionToken.isBlank()) return@launch
            // Verify session validity before re-looping WS
            val valid = fetchStateSync()
            if (valid == 401) {
                _status.value = ConnectionStatus.UNAUTHORIZED
                return@launch
            }
            if (wsEpoch.get() == epoch && sessionToken.isNotBlank()) {
                connectWebSocket()
            }
        }
    }

    private fun fetchStateSync(): Int {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return 401
        val req = Request.Builder()
            .url("$baseUrl/connect/state")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                if (res.code == 401) return 401
                val bodyStr = res.body?.string().orEmpty()
                if (res.isSuccessful && bodyStr.isNotEmpty()) {
                    val obj = JSONObject(bodyStr)
                    val cid = obj.optString("selfClientId", "")
                    if (cid.isNotBlank() && cid != selfClientId) {
                        selfClientId = cid
                        onSelfClientId(cid)
                    }
                    obj.optJSONObject("state")?.let { st ->
                        _snapshot.value = ProtocolParser.parseSnapshot(st, _snapshot.value, true)
                    }
                }
                res.code
            }
        } catch (_: Throwable) {
            0
        }
    }

    fun sendCommand(action: String, extra: Map<String, Any?> = emptyMap()) {
        val payload = JSONObject().apply {
            put("action", action)
            for ((k, v) in extra) {
                if (v != null) put(k, v)
            }
        }
        val ws = webSocket
        if (ws != null && _status.value == ConnectionStatus.LIVE) {
            val envelope = JSONObject().apply {
                put("type", "CMD")
                put("reqId", System.currentTimeMillis().toString())
                put("payload", payload)
            }
            if (ws.send(envelope.toString())) return
        }
        scope.launch(Dispatchers.IO) {
            postCommand(payload)
        }
    }

    private fun postCommand(payload: JSONObject): JSONObject? {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return null
        val req = Request.Builder()
            .url("$baseUrl/connect/command")
            .header("x-ness-connect-token", sessionToken)
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()
        return try {
            httpClient.newCall(req).execute().use { res ->
                if (res.code == 401) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return null
                }
                val s = res.body?.string().orEmpty()
                if (s.isNotEmpty()) JSONObject(s) else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun discoverTvs(): List<TvDevice> = withContext(Dispatchers.IO) {
        val res = postCommand(JSONObject().put("action", "castDiscover"))
        if (res != null) ProtocolParser.parseTvDevices(res) else emptyList()
    }

    suspend fun fetchPlaylists(): List<PlaylistSummary> = withContext(Dispatchers.IO) {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return@withContext emptyList()
        val req = Request.Builder()
            .url("$baseUrl/connect/playlists")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                if (res.code == 401) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return@withContext emptyList()
                }
                val s = res.body?.string().orEmpty()
                if (res.isSuccessful && s.isNotEmpty()) ProtocolParser.parsePlaylists(JSONObject(s)) else emptyList()
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    suspend fun fetchPlaylistDetail(playlistId: String): PlaylistDetail? = withContext(Dispatchers.IO) {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return@withContext null
        val encId = URLEncoder.encode(playlistId, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("$baseUrl/connect/playlists/$encId")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                if (res.code == 401) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return@withContext null
                }
                val s = res.body?.string().orEmpty()
                if (res.isSuccessful && s.isNotEmpty()) ProtocolParser.parsePlaylistDetail(JSONObject(s)) else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun search(query: String, platform: String = "ytmusic"): List<CanonicalTrack> = withContext(Dispatchers.IO) {
        if (baseUrl.isBlank() || sessionToken.isBlank() || query.isBlank()) return@withContext emptyList()
        val encQ = URLEncoder.encode(query.trim(), StandardCharsets.UTF_8.name())
        val encP = URLEncoder.encode(platform, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("$baseUrl/connect/search?q=$encQ&platform=$encP")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                if (res.code == 401) {
                    _status.value = ConnectionStatus.UNAUTHORIZED
                    return@withContext emptyList()
                }
                val s = res.body?.string().orEmpty()
                if (res.isSuccessful && s.isNotEmpty()) ProtocolParser.parseSearchResults(JSONObject(s)) else emptyList()
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    suspend fun unpair() = withContext(Dispatchers.IO) {
        val url = baseUrl
        val tok = sessionToken
        disconnect()
        if (url.isNotBlank() && tok.isNotBlank()) {
            try {
                val req = Request.Builder()
                    .url("$url/connect/unpair")
                    .header("x-ness-connect-token", tok)
                    .post("{}".toRequestBody(jsonMedia))
                    .build()
                httpClient.newCall(req).execute().close()
            } catch (_: Throwable) {}
        }
    }

    fun disconnect() {
        wsEpoch.incrementAndGet()
        reconnectJob?.cancel()
        try { webSocket?.close(1000, "disconnect") } catch (_: Throwable) {}
        webSocket = null
        baseUrl = ""
        sessionToken = ""
        selfClientId = ""
        _snapshot.value = null
        _status.value = ConnectionStatus.DISCONNECTED
    }
}
