package com.metrolist.music.nessconnect

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import com.metrolist.music.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

data class CloudAuthResult(
    val ok: Boolean,
    val session: CloudUserSession? = null,
    val needsEmailConfirm: Boolean = false,
    val error: String = "",
)

data class CloudCommandEvent(
    val action: String,
    val targetDeviceId: String,
    val senderDeviceId: String,
    val payload: JSONObject,
)

class SupabaseCloudClient(
    private val scope: CoroutineScope,
    val deviceId: String,
    initialDeviceName: String,
    private val onSessionRefreshed: (CloudUserSession) -> Unit = {},
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(18, TimeUnit.SECONDS)
        .writeTimeout(12, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val wsEpoch = AtomicInteger(0)
    private val refSeq = AtomicInteger(1)

    @Volatile var deviceName: String = initialDeviceName
    @Volatile var config: CloudConfig = CloudConfig(BuildConfig.DEFAULT_SUPABASE_URL, BuildConfig.DEFAULT_SUPABASE_ANON_KEY)
        private set
    @Volatile var user: CloudUserSession? = null
        private set
    @Volatile private var activeTopic: String = ""

    private var webSocket: WebSocket? = null
    private var heartbeatJob: Job? = null
    private var rosterHeartbeatJob: Job? = null
    private var reconnectJob: Job? = null
    private var reconnectDelayMs = 1500L

    private val presenceDevices = HashMap<String, CloudPresenceDevice>()
    private val dbDevices = HashMap<String, CloudPresenceDevice>()

    private val _connected = MutableStateFlow(false)
    val connected: StateFlow<Boolean> = _connected.asStateFlow()

    private val _onlineDevices = MutableStateFlow<List<CloudPresenceDevice>>(emptyList())
    val onlineDevices: StateFlow<List<CloudPresenceDevice>> = _onlineDevices.asStateFlow()

    private val _remotePlaybackState = MutableStateFlow<CloudPlaybackState?>(null)
    val remotePlaybackState: StateFlow<CloudPlaybackState?> = _remotePlaybackState.asStateFlow()

    private val _incomingCommands = MutableSharedFlow<CloudCommandEvent>(extraBufferCapacity = 32)
    val incomingCommands: SharedFlow<CloudCommandEvent> = _incomingCommands.asSharedFlow()

    fun configure(cloudConfig: CloudConfig, session: CloudUserSession?) {
        config = cloudConfig
        user = session
    }

    suspend fun signUp(email: String, password: String, displayName: String): CloudAuthResult = withContext(Dispatchers.IO) {
        if (!config.isConfigured) return@withContext CloudAuthResult(false, error = "Server Cloud belum terkonfigurasi.")
        val cleanName = displayName.trim().ifBlank { email.substringBefore("@") }

        val edgeBody = JSONObject().apply {
            put("email", email.trim())
            put("password", password)
            put("display_name", cleanName)
        }
        val edgeReq = Request.Builder()
            .url("${config.supabaseUrl}/functions/v1/ness-register")
            .header("apikey", config.supabaseAnonKey)
            .header("Content-Type", "application/json")
            .post(edgeBody.toString().toRequestBody(jsonMedia))
            .build()
        val edgeRes = executeAuthRequest(edgeReq, fallbackName = cleanName)
        if (edgeRes.ok || !edgeRes.error.contains("404")) return@withContext edgeRes

        val body = JSONObject().apply {
            put("email", email.trim())
            put("password", password)
            put("data", JSONObject().put("display_name", cleanName))
        }
        val req = Request.Builder()
            .url("${config.supabaseUrl}/auth/v1/signup")
            .header("apikey", config.supabaseAnonKey)
            .header("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        executeAuthRequest(req, fallbackName = cleanName)
    }

    suspend fun signIn(email: String, password: String): CloudAuthResult = withContext(Dispatchers.IO) {
        if (!config.isConfigured) return@withContext CloudAuthResult(false, error = "Server Cloud belum terkonfigurasi.")
        val body = JSONObject().apply {
            put("email", email.trim())
            put("password", password)
        }
        val req = Request.Builder()
            .url("${config.supabaseUrl}/auth/v1/token?grant_type=password")
            .header("apikey", config.supabaseAnonKey)
            .header("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        executeAuthRequest(req, fallbackName = email.substringBefore("@"))
    }

    suspend fun ensureValidAccessToken(): String? = withContext(Dispatchers.IO) {
        val current = user ?: return@withContext null
        if (!config.isConfigured) return@withContext null
        if (current.accessToken.isNotBlank() && System.currentTimeMillis() < current.expiresAtMs - 60_000L) {
            return@withContext current.accessToken
        }
        if (current.refreshToken.isBlank()) return@withContext current.accessToken.takeIf { it.isNotBlank() }

        val body = JSONObject().put("refresh_token", current.refreshToken)
        val req = Request.Builder()
            .url("${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token")
            .header("apikey", config.supabaseAnonKey)
            .header("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        val refreshed = executeAuthRequest(req, fallbackName = current.displayName)
        if (refreshed.ok && refreshed.session != null) {
            user = refreshed.session
            onSessionRefreshed(refreshed.session)
            refreshed.session.accessToken
        } else null
    }

    private fun executeAuthRequest(req: Request, fallbackName: String): CloudAuthResult {
        return try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                val json = try { JSONObject(text) } catch (_: Throwable) { JSONObject() }
                if (!res.isSuccessful) {
                    val msg = json.optString("error", "")
                        .ifBlank { json.optString("error_description", "") }
                        .ifBlank { json.optString("msg", "") }
                        .ifBlank { json.optString("message", "Email atau kata sandi salah (HTTP ${res.code})") }
                    return CloudAuthResult(false, error = msg)
                }
                val access = json.optString("access_token", "")
                val refresh = json.optString("refresh_token", "")
                val expiresIn = json.optLong("expires_in", 3600L)
                val userObj = json.optJSONObject("user") ?: json
                val uid = userObj.optString("id", "")
                val email = userObj.optString("email", "")
                val metaName = userObj.optJSONObject("user_metadata")?.optString("display_name", "").orEmpty()
                if (access.isBlank()) {
                    return CloudAuthResult(ok = true, needsEmailConfirm = true, error = "Cek inbox email untuk verifikasi akun, lalu masuk.")
                }
                val session = CloudUserSession(
                    userId = uid,
                    email = email,
                    displayName = metaName.ifBlank { fallbackName.ifBlank { email.substringBefore("@") } },
                    accessToken = access,
                    refreshToken = refresh,
                    expiresAtMs = System.currentTimeMillis() + expiresIn * 1000L,
                )
                user = session
                CloudAuthResult(ok = true, session = session)
            }
        } catch (e: Throwable) {
            CloudAuthResult(false, error = "Tidak dapat terhubung ke NESS Cloud (${e.message ?: "periksa internet"})")
        }
    }

    suspend fun heartbeatDeviceRoster(isActivePlayer: Boolean) = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext
        val uid = user?.userId ?: return@withContext
        val row = JSONObject().apply {
            put("user_id", uid)
            put("device_id", deviceId)
            put("device_name", deviceName)
            put("device_type", "android")
            put("platform", "android")
            put("app_version", BuildConfig.VERSION_NAME)
            put("is_active_player", isActivePlayer)
            put("last_seen_at", System.currentTimeMillis())
        }
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_devices?on_conflict=user_id,device_id")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(row.toString().toRequestBody(jsonMedia))
            .build()
        try { httpClient.newCall(req).execute().close() } catch (_: Throwable) {}
        refreshDeviceRoster()
    }

    suspend fun refreshDeviceRoster() = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext
        val uid = user?.userId ?: return@withContext
        val encUid = URLEncoder.encode(uid, StandardCharsets.UTF_8.name())
        val cutoff = System.currentTimeMillis() - 180_000L
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_devices?user_id=eq.$encUid&last_seen_at=gte.$cutoff&order=last_seen_at.desc")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) {
                    val arr = JSONArray(text)
                    synchronized(dbDevices) {
                        dbDevices.clear()
                        for (i in 0 until arr.length()) {
                            val d = arr.optJSONObject(i) ?: continue
                            val id = d.optString("device_id", "")
                            if (id.isNotBlank()) {
                                dbDevices[id] = CloudPresenceDevice(
                                    deviceId = id,
                                    deviceName = d.optString("device_name", "Perangkat NESS"),
                                    deviceType = d.optString("device_type", "android"),
                                    isSelf = id == deviceId,
                                    lastSeenMs = d.optLong("last_seen_at", System.currentTimeMillis()),
                                )
                            }
                        }
                    }
                    emitMergedDevices()
                }
            }
        } catch (_: Throwable) {}
    }

    private fun emitMergedDevices() {
        val merged = LinkedHashMap<String, CloudPresenceDevice>()
        merged[deviceId] = CloudPresenceDevice(deviceId, deviceName, "android", isSelf = true, lastSeenMs = System.currentTimeMillis())
        synchronized(dbDevices) { for ((k, v) in dbDevices) merged[k] = v }
        synchronized(presenceDevices) { for ((k, v) in presenceDevices) merged[k] = v }
        _onlineDevices.value = merged.values.sortedWith(compareByDescending<CloudPresenceDevice> { it.isSelf }.thenByDescending { it.lastSeenMs })
    }

    suspend fun fetchCloudPlaylists(): List<RemotePlaylistDetail> = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext emptyList()
        val uid = user?.userId ?: return@withContext emptyList()
        val encUid = URLEncoder.encode(uid, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_playlists?user_id=eq.$encUid&deleted=eq.false&order=updated_at.desc")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (!res.isSuccessful || !text.startsWith("[")) return@withContext emptyList()
                val arr = JSONArray(text)
                buildList(arr.length()) {
                    for (i in 0 until arr.length()) {
                        val row = arr.optJSONObject(i) ?: continue
                        val id = row.optString("id", "").trim()
                        val name = row.optString("name", "").trim()
                        if (id.isEmpty() || name.isEmpty()) continue
                        val tArr = row.optJSONArray("tracks_json") ?: row.optJSONArray("tracks") ?: JSONArray()
                        val tracks = buildList(tArr.length()) {
                            for (j in 0 until tArr.length()) NessProtocolParser.parseTrack(tArr.optJSONObject(j))?.let { add(it) }
                        }
                        add(RemotePlaylistDetail(id, name, row.optString("cover", ""), tracks))
                    }
                }
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    suspend fun fetchPlaybackSession(): CloudPlaybackState? = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext null
        val uid = user?.userId ?: return@withContext null
        val encUid = URLEncoder.encode(uid, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_playback_sessions?user_id=eq.$encUid&limit=1")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) {
                    NessProtocolParser.parseCloudPlaybackState(JSONArray(text).optJSONObject(0))?.also {
                        _remotePlaybackState.value = it
                    }
                } else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun publishPlaybackSession(state: CloudPlaybackState) = withContext(Dispatchers.IO) {
        val uid = user?.userId ?: return@withContext
        val payloadJson = state.toJson(uid)
        sendRealtimeBroadcast("playback_state", payloadJson)
        val token = ensureValidAccessToken() ?: return@withContext
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_playback_sessions?on_conflict=user_id")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(payloadJson.toString().toRequestBody(jsonMedia))
            .build()
        try { httpClient.newCall(req).execute().close() } catch (_: Throwable) {}
    }

    fun sendConnectCommand(action: String, targetDeviceId: String, extra: JSONObject = JSONObject()) {
        val msg = JSONObject().apply {
            put("action", action)
            put("targetDeviceId", targetDeviceId)
            put("senderDeviceId", deviceId)
            put("senderDeviceName", deviceName)
            put("sentAt", System.currentTimeMillis())
            val keys = extra.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                put(k, extra.opt(k))
            }
        }
        sendRealtimeBroadcast("playback_cmd", msg)
    }

    private suspend fun fetchSecretChannelTopic(accessToken: String, fallbackUid: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/rpc/get_or_create_ness_channel")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $accessToken")
            .header("Content-Type", "application/json")
            .post("{}".toRequestBody(jsonMedia))
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty().trim().removeSurrounding("\"")
                if (res.isSuccessful && raw.length >= 24) "realtime:ness_sec_$raw" else "realtime:ness_connect_$fallbackUid"
            }
        } catch (_: Throwable) {
            "realtime:ness_connect_$fallbackUid"
        }
    }

    fun connectRealtime() {
        val cfg = config
        val usr = user
        if (!cfg.isConfigured || usr == null) {
            disconnectRealtime()
            return
        }
        scope.launch(Dispatchers.IO) {
            val token = ensureValidAccessToken() ?: return@launch
            val secretTopic = fetchSecretChannelTopic(token, usr.userId)
            activeTopic = secretTopic
            heartbeatDeviceRoster(isActivePlayer = false)
            fetchPlaybackSession()
            openRealtimeSocket(cfg, secretTopic, token)
        }
    }

    private fun openRealtimeSocket(cfg: CloudConfig, topic: String, accessToken: String) {
        reconnectJob?.cancel()
        heartbeatJob?.cancel()
        rosterHeartbeatJob?.cancel()
        val myEpoch = wsEpoch.incrementAndGet()
        try { webSocket?.close(1000, "reconnecting") } catch (_: Throwable) {}

        val wsHost = cfg.supabaseUrl
            .replaceFirst("^https://".toRegex(RegexOption.IGNORE_CASE), "wss://")
            .replaceFirst("^http://".toRegex(RegexOption.IGNORE_CASE), "ws://")
        val encKey = URLEncoder.encode(cfg.supabaseAnonKey, StandardCharsets.UTF_8.name())
        val wsUrl = "$wsHost/realtime/v1/websocket?apikey=$encKey&vsn=1.0.0"

        webSocket = httpClient.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (wsEpoch.get() != myEpoch) {
                    ws.close(1000, "stale")
                    return
                }
                reconnectDelayMs = 1500L
                val joinMsg = JSONObject().apply {
                    put("topic", topic)
                    put("event", "phx_join")
                    put("ref", refSeq.getAndIncrement().toString())
                    put("payload", JSONObject().apply {
                        put("access_token", accessToken)
                        put("config", JSONObject().apply {
                            put("broadcast", JSONObject().put("self", false).put("ack", false))
                            put("presence", JSONObject().put("key", deviceId))
                        })
                    })
                }
                ws.send(joinMsg.toString())
                _connected.value = true

                val trackMsg = JSONObject().apply {
                    put("topic", topic)
                    put("event", "presence")
                    put("ref", refSeq.getAndIncrement().toString())
                    put("payload", JSONObject().apply {
                        put("type", "presence")
                        put("event", "track")
                        put("payload", JSONObject().apply {
                            put("deviceId", deviceId)
                            put("deviceName", deviceName)
                            put("deviceType", "android")
                            put("onlineAt", System.currentTimeMillis())
                        })
                    })
                }
                ws.send(trackMsg.toString())

                heartbeatJob = scope.launch(Dispatchers.IO) {
                    while (isActive && wsEpoch.get() == myEpoch) {
                        delay(25_000L)
                        val hb = JSONObject()
                            .put("topic", "phoenix")
                            .put("event", "heartbeat")
                            .put("payload", JSONObject())
                            .put("ref", refSeq.getAndIncrement().toString())
                        ws.send(hb.toString())
                    }
                }
                rosterHeartbeatJob = scope.launch(Dispatchers.IO) {
                    while (isActive && wsEpoch.get() == myEpoch) {
                        delay(45_000L)
                        heartbeatDeviceRoster(isActivePlayer = false)
                    }
                }
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (wsEpoch.get() != myEpoch) return
                try {
                    val frame = JSONObject(text)
                    val event = frame.optString("event", "")
                    val payload = frame.optJSONObject("payload") ?: return
                    when (event) {
                        "presence_state" -> parsePresenceState(payload)
                        "presence_diff" -> applyPresenceDiff(payload)
                        "broadcast" -> {
                            val bEvent = payload.optString("event", "")
                            val bPayload = payload.optJSONObject("payload") ?: return
                            if (bEvent == "playback_state") {
                                NessProtocolParser.parseCloudPlaybackState(bPayload)?.let {
                                    _remotePlaybackState.value = it
                                }
                            } else if (bEvent == "playback_cmd") {
                                val action = bPayload.optString("action", "")
                                val target = bPayload.optString("targetDeviceId", "")
                                val sender = bPayload.optString("senderDeviceId", "")
                                if (action.isNotBlank() && sender != deviceId) {
                                    _incomingCommands.tryEmit(CloudCommandEvent(action, target, sender, bPayload))
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {}
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (wsEpoch.get() != myEpoch) return
                _connected.value = false
                scheduleReconnect(myEpoch)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (wsEpoch.get() != myEpoch) return
                _connected.value = false
                scheduleReconnect(myEpoch)
            }
        })
    }

    private fun parsePresenceState(payload: JSONObject) {
        synchronized(presenceDevices) {
            presenceDevices.clear()
            val keys = payload.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val m = payload.optJSONObject(k)?.optJSONArray("metas")?.optJSONObject(0) ?: continue
                val dId = m.optString("deviceId", k)
                presenceDevices[dId] = CloudPresenceDevice(
                    deviceId = dId,
                    deviceName = m.optString("deviceName", "Perangkat NESS"),
                    deviceType = m.optString("deviceType", "desktop"),
                    isSelf = dId == deviceId,
                    lastSeenMs = m.optLong("onlineAt", System.currentTimeMillis()),
                )
            }
        }
        emitMergedDevices()
    }

    private fun applyPresenceDiff(payload: JSONObject) {
        synchronized(presenceDevices) {
            payload.optJSONObject("leaves")?.let { leaves ->
                val keys = leaves.keys()
                while (keys.hasNext()) presenceDevices.remove(keys.next())
            }
            payload.optJSONObject("joins")?.let { joins ->
                val keys = joins.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val m = joins.optJSONObject(k)?.optJSONArray("metas")?.optJSONObject(0) ?: continue
                    val dId = m.optString("deviceId", k)
                    presenceDevices[dId] = CloudPresenceDevice(
                        deviceId = dId,
                        deviceName = m.optString("deviceName", "Perangkat NESS"),
                        deviceType = m.optString("deviceType", "desktop"),
                        isSelf = dId == deviceId,
                        lastSeenMs = m.optLong("onlineAt", System.currentTimeMillis()),
                    )
                }
            }
        }
        emitMergedDevices()
    }

    private fun sendRealtimeBroadcast(event: String, data: JSONObject) {
        val ws = webSocket ?: return
        val topic = activeTopic.ifBlank { return }
        if (!_connected.value) return
        val frame = JSONObject().apply {
            put("topic", topic)
            put("event", "broadcast")
            put("ref", refSeq.getAndIncrement().toString())
            put("payload", JSONObject().apply {
                put("type", "broadcast")
                put("event", event)
                put("payload", data)
            })
        }
        try { ws.send(frame.toString()) } catch (_: Throwable) {}
    }

    private fun scheduleReconnect(epoch: Int) {
        if (wsEpoch.get() != epoch || user == null || !config.isConfigured) return
        reconnectJob?.cancel()
        reconnectJob = scope.launch(Dispatchers.IO) {
            delay(reconnectDelayMs)
            reconnectDelayMs = (reconnectDelayMs * 1.5).toLong().coerceAtMost(10_000L)
            if (wsEpoch.get() == epoch && user != null && config.isConfigured) {
                val token = ensureValidAccessToken() ?: return@launch
                val topic = activeTopic.ifBlank { fetchSecretChannelTopic(token, user!!.userId).also { activeTopic = it } }
                openRealtimeSocket(config, topic, token)
            }
        }
    }

    fun disconnectRealtime() {
        wsEpoch.incrementAndGet()
        heartbeatJob?.cancel()
        rosterHeartbeatJob?.cancel()
        reconnectJob?.cancel()
        try { webSocket?.close(1000, "disconnect") } catch (_: Throwable) {}
        webSocket = null
        _connected.value = false
        synchronized(presenceDevices) { presenceDevices.clear() }
        synchronized(dbDevices) { dbDevices.clear() }
        _onlineDevices.value = emptyList()
    }

    fun signOut() {
        disconnectRealtime()
        user = null
        activeTopic = ""
        _remotePlaybackState.value = null
    }
}

data class LanPairResult(
    val ok: Boolean,
    val session: SavedLanSession? = null,
    val snapshot: PlaybackSnapshot? = null,
    val error: String = "",
)

class NessLanClient(
    private val scope: CoroutineScope,
    private val onSelfClientId: (String) -> Unit = {},
) {
    private val httpClient = OkHttpClient.Builder()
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

    private val _status = MutableStateFlow(LanConnectionStatus.DISCONNECTED)
    val status: StateFlow<LanConnectionStatus> = _status.asStateFlow()

    private val _snapshot = MutableStateFlow<PlaybackSnapshot?>(null)
    val snapshot: StateFlow<PlaybackSnapshot?> = _snapshot.asStateFlow()

    fun configure(session: SavedLanSession) {
        baseUrl = session.baseUrl.trimEnd('/')
        sessionToken = session.sessionToken
        selfClientId = session.selfClientId
    }

    suspend fun pair(targetBaseUrl: String, pin: String = "", pairToken: String = ""): LanPairResult = withContext(Dispatchers.IO) {
        val cleanBase = targetBaseUrl.trimEnd('/')
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(42).ifEmpty { "NESS Android" }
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
                    return@withContext LanPairResult(false, error = obj.optString("error", "Gagal menghubungkan (HTTP ${res.code})"))
                }
                val token = obj.optString("sessionToken", "")
                val cid = obj.optString("clientId", "")
                val dName = obj.optString("desktopName", "NESS Desktop")
                if (token.isEmpty()) return@withContext LanPairResult(false, error = "Token sesi tidak diterima")
                val saved = SavedLanSession(cleanBase, token, cid, dName)
                configure(saved)
                val snap = obj.optJSONObject("state")?.let { NessProtocolParser.parseSnapshot(it, null, true) }
                if (snap != null) _snapshot.value = snap
                LanPairResult(ok = true, session = saved, snapshot = snap)
            }
        } catch (e: Throwable) {
            LanPairResult(ok = false, error = "PC tidak terjangkau di Wi-Fi (${e.message ?: "timeout"})")
        }
    }

    fun connectWebSocket() {
        val url = baseUrl
        val tok = sessionToken
        if (url.isBlank() || tok.isBlank()) {
            _status.value = LanConnectionStatus.DISCONNECTED
            return
        }
        reconnectJob?.cancel()
        val myEpoch = wsEpoch.incrementAndGet()
        try { webSocket?.close(1000, "reconnecting") } catch (_: Throwable) {}
        _status.value = if (_snapshot.value == null) LanConnectionStatus.CONNECTING else LanConnectionStatus.RECONNECTING
        val wsUrl = url.replaceFirst("^http://".toRegex(RegexOption.IGNORE_CASE), "ws://")
            .replaceFirst("^https://".toRegex(RegexOption.IGNORE_CASE), "wss://")
        val encTok = URLEncoder.encode(tok, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("$wsUrl/ws/connect?token=$encTok")
            .header("x-ness-connect-token", tok)
            .build()

        webSocket = httpClient.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (wsEpoch.get() != myEpoch) {
                    ws.close(1000, "stale")
                    return
                }
                reconnectDelayMs = 1000L
                _status.value = LanConnectionStatus.LIVE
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
                        "STATE_SNAPSHOT" -> _snapshot.value = NessProtocolParser.parseSnapshot(payload, _snapshot.value, true)
                        "STATE_PATCH" -> _snapshot.value = NessProtocolParser.parseSnapshot(payload, _snapshot.value, false)
                    }
                } catch (_: Throwable) {}
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (wsEpoch.get() != myEpoch) return
                if (code == 4001) {
                    _status.value = LanConnectionStatus.UNAUTHORIZED
                    return
                }
                scheduleReconnect(myEpoch)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (wsEpoch.get() != myEpoch) return
                if (response?.code == 401) {
                    _status.value = LanConnectionStatus.UNAUTHORIZED
                    return
                }
                scheduleReconnect(myEpoch)
            }
        })
    }

    private fun scheduleReconnect(epoch: Int) {
        if (wsEpoch.get() != epoch || sessionToken.isBlank()) return
        _status.value = LanConnectionStatus.RECONNECTING
        reconnectJob?.cancel()
        reconnectJob = scope.launch(Dispatchers.IO) {
            delay(reconnectDelayMs)
            reconnectDelayMs = (reconnectDelayMs * 1.5).toLong().coerceAtMost(7000L)
            if (wsEpoch.get() == epoch && sessionToken.isNotBlank()) {
                connectWebSocket()
            }
        }
    }

    fun sendCommand(action: String, extra: Map<String, Any?> = emptyMap()) {
        val payload = JSONObject().apply {
            put("action", action)
            for ((k, v) in extra) if (v != null) put(k, v)
        }
        val ws = webSocket
        if (ws != null && _status.value == LanConnectionStatus.LIVE) {
            val env = JSONObject().put("type", "CMD").put("reqId", System.currentTimeMillis().toString()).put("payload", payload)
            if (ws.send(env.toString())) return
        }
        scope.launch(Dispatchers.IO) {
            if (baseUrl.isBlank() || sessionToken.isBlank()) return@launch
            val req = Request.Builder()
                .url("$baseUrl/connect/command")
                .header("x-ness-connect-token", sessionToken)
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            try { httpClient.newCall(req).execute().close() } catch (_: Throwable) {}
        }
    }

    suspend fun fetchPlaylists(): List<RemotePlaylistSummary> = withContext(Dispatchers.IO) {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return@withContext emptyList()
        val req = Request.Builder()
            .url("$baseUrl/connect/playlists")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val s = res.body?.string().orEmpty()
                if (res.isSuccessful && s.isNotEmpty()) NessProtocolParser.parsePlaylists(JSONObject(s)) else emptyList()
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    suspend fun fetchPlaylistDetail(playlistId: String): RemotePlaylistDetail? = withContext(Dispatchers.IO) {
        if (baseUrl.isBlank() || sessionToken.isBlank()) return@withContext null
        val encId = URLEncoder.encode(playlistId, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("$baseUrl/connect/playlists/$encId")
            .header("x-ness-connect-token", sessionToken)
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val s = res.body?.string().orEmpty()
                if (res.isSuccessful && s.isNotEmpty()) NessProtocolParser.parsePlaylistDetail(JSONObject(s)) else null
            }
        } catch (_: Throwable) {
            null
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
        _status.value = LanConnectionStatus.DISCONNECTED
    }
}

class LanDiscoveryManager(private val context: Context) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private var multicastLock: WifiManager.MulticastLock? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var discovering = false

    private val _hosts = MutableStateFlow<List<DiscoveredDesktop>>(emptyList())
    val hosts: StateFlow<List<DiscoveredDesktop>> = _hosts.asStateFlow()

    fun startDiscovery() {
        if (discovering || nsdManager == null) return
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wifi != null && multicastLock == null) {
                multicastLock = wifi.createMulticastLock("ness-connect-mdns").apply {
                    setReferenceCounted(true)
                    acquire()
                }
            }
        } catch (_: Throwable) {}

        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {
                discovering = true
            }

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (!serviceInfo.serviceType.contains("_ness-connect")) return
                try {
                    @Suppress("DEPRECATION")
                    nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(si: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(resolved: NsdServiceInfo) {
                            @Suppress("DEPRECATION")
                            val addr = resolved.host ?: return
                            val ip = (addr as? Inet4Address)?.hostAddress ?: addr.hostAddress ?: return
                            val port = resolved.port.takeIf { it > 0 } ?: 38480
                            val attrs = resolved.attributes ?: emptyMap()
                            val friendlyName = attrs["name"]?.let { String(it, Charsets.UTF_8) }
                                ?.takeIf { it.isNotBlank() }
                                ?: resolved.serviceName.substringBefore(".")
                            val id = attrs["id"]?.let { String(it, Charsets.UTF_8) }
                                ?.takeIf { it.isNotBlank() }
                                ?: "$ip:$port"
                            val item = DiscoveredDesktop(id = id, name = friendlyName, host = ip, port = port)
                            _hosts.update { current ->
                                (current.filterNot { it.id == item.id || (it.host == item.host && it.port == item.port) }) + item
                            }
                        }
                    })
                } catch (_: Throwable) {}
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                val name = serviceInfo.serviceName.substringBefore(".")
                _hosts.update { list -> list.filterNot { it.id == name || it.name == name } }
            }

            override fun onDiscoveryStopped(serviceType: String) {
                discovering = false
            }

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                discovering = false
                stopDiscovery()
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                discovering = false
            }
        }

        discoveryListener = listener
        try {
            nsdManager.discoverServices("_ness-connect._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Throwable) {
            discovering = false
        }
    }

    fun stopDiscovery() {
        val listener = discoveryListener
        discoveryListener = null
        if (discovering && listener != null) {
            try { nsdManager?.stopServiceDiscovery(listener) } catch (_: Throwable) {}
        }
        discovering = false
        try { multicastLock?.let { if (it.isHeld) it.release() } } catch (_: Throwable) {}
        multicastLock = null
    }
}
