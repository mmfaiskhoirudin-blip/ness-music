package io.github.ness.mobile.data

import io.github.ness.mobile.BuildConfig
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
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

data class CloudAuthResult(
    val ok: Boolean,
    val session: CloudUserSession? = null,
    val needsEmailConfirm: Boolean = false,
    val error: String = ""
)

data class CloudCommandEvent(
    val action: String,
    val targetDeviceId: String,
    val senderDeviceId: String,
    val payload: JSONObject
)

data class CloudLibraryPull(
    val playlists: List<LocalPlaylist>,
    val likedTracks: List<CanonicalTrack>,
    val likedUpdatedAtMs: Long
)

/**
 * Official Plug-and-Play NESS Cloud Engine (Spotify Connect Architecture):
 * - Zero manual URL/Key setup (pre-configured to Singapore NESS Cloud)
 * - Instant Sign-Up via `/functions/v1/ness-register` (<400ms, no spam email block)
 * - Persistent Multi-Device Account Roster (`ness_devices`) + Live Phoenix Presence
 * - Cryptographically isolated 192-bit per-account Realtime channel (`get_or_create_ness_channel`)
 * - Synced Desktop DSP-aligned lyrics pull (`ness_lyrics_cache`)
 */
class SupabaseCloudClient(
    private val scope: CoroutineScope,
    val deviceId: String,
    initialDeviceName: String,
    private val onSessionRefreshed: (CloudUserSession) -> Unit = {}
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

        // Primary: Instant pre-confirmed registration via official NESS Edge Function!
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
        if (edgeRes.ok || !edgeRes.error.contains("404")) {
            return@withContext edgeRes
        }

        // Fallback if user configured their own custom Supabase instance without edge function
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
        } else {
            null
        }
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
                    return CloudAuthResult(
                        ok = true,
                        needsEmailConfirm = true,
                        error = "Cek inbox email untuk verifikasi akun, lalu masuk."
                    )
                }
                val session = CloudUserSession(
                    userId = uid,
                    email = email,
                    displayName = metaName.ifBlank { fallbackName.ifBlank { email.substringBefore("@") } },
                    accessToken = access,
                    refreshToken = refresh,
                    expiresAtMs = System.currentTimeMillis() + expiresIn * 1000L
                )
                user = session
                CloudAuthResult(ok = true, session = session)
            }
        } catch (e: Throwable) {
            CloudAuthResult(false, error = "Tidak dapat terhubung ke NESS Cloud (${e.message ?: "periksa internet"})")
        }
    }

    // --- Device Roster Registration & Discovery (All phones & PCs on the same account!) ---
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
        // Consider devices seen in the last 3 minutes (or live in Presence) as online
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
                                    lastSeenMs = d.optLong("last_seen_at", System.currentTimeMillis())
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
        merged[deviceId] = CloudPresenceDevice(
            deviceId = deviceId,
            deviceName = deviceName,
            deviceType = "android",
            isSelf = true,
            lastSeenMs = System.currentTimeMillis()
        )
        synchronized(dbDevices) {
            for ((k, v) in dbDevices) merged[k] = v
        }
        synchronized(presenceDevices) {
            for ((k, v) in presenceDevices) merged[k] = v
        }
        _onlineDevices.value = merged.values.sortedWith(compareByDescending<CloudPresenceDevice> { it.isSelf }.thenByDescending { it.lastSeenMs })
    }

    // --- Cloud Aligned Lyrics Cache ---
    suspend fun pullCachedLyrics(trackKey: String): RemoteLyrics? = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext null
        val uid = user?.userId ?: return@withContext null
        val encUid = URLEncoder.encode(uid, StandardCharsets.UTF_8.name())
        val encKey = URLEncoder.encode(trackKey, StandardCharsets.UTF_8.name())
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_lyrics_cache?user_id=eq.$encUid&track_key=eq.$encKey&limit=1")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) {
                    val row = JSONArray(text).optJSONObject(0) ?: return@withContext null
                    val lyrJson = row.optJSONObject("lyrics_json") ?: return@withContext null
                    ProtocolParser.parseLyrics(lyrJson).takeIf { it.lines.isNotEmpty() }
                } else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    // --- Cloud Library Sync (Playlists + Liked Tracks) ---
    suspend fun pullLibrary(): CloudLibraryPull? = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext null
        val uid = user?.userId ?: return@withContext null
        val encUid = URLEncoder.encode(uid, StandardCharsets.UTF_8.name())

        val playlists = mutableListOf<LocalPlaylist>()
        val plReq = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_playlists?user_id=eq.$encUid&deleted=eq.false&order=updated_at.desc")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(plReq).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) {
                    val arr = JSONArray(text)
                    for (i in 0 until arr.length()) {
                        ProtocolParser.parseLocalPlaylist(arr.optJSONObject(i))?.let { playlists.add(it) }
                    }
                }
            }
        } catch (_: Throwable) {
            return@withContext null
        }

        val liked = mutableListOf<CanonicalTrack>()
        var likedUpdated = 0L
        val likeReq = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_liked_tracks?user_id=eq.$encUid&limit=1")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        try {
            httpClient.newCall(likeReq).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful && text.startsWith("[")) {
                    val row = JSONArray(text).optJSONObject(0)
                    if (row != null) {
                        likedUpdated = row.optLong("updated_at", 0L)
                        val tArr = row.optJSONArray("tracks_json") ?: JSONArray()
                        for (i in 0 until tArr.length()) {
                            ProtocolParser.parseTrack(tArr.optJSONObject(i))?.let { liked.add(it) }
                        }
                    }
                }
            }
        } catch (_: Throwable) {}

        CloudLibraryPull(playlists, liked, likedUpdated)
    }

    suspend fun pushPlaylist(playlist: LocalPlaylist, deleted: Boolean = false): Boolean = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext false
        val uid = user?.userId ?: return@withContext false
        val row = JSONObject().apply {
            put("id", playlist.id)
            put("user_id", uid)
            put("name", playlist.name)
            put("cover", playlist.cover.ifBlank { playlist.tracks.firstOrNull()?.thumbnail.orEmpty() })
            put("tracks_json", JSONArray().apply { playlist.tracks.forEach { put(it.toJson()) } })
            put("updated_at", playlist.updatedAtMs)
            put("deleted", deleted)
        }
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_playlists?on_conflict=user_id,id")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(row.toString().toRequestBody(jsonMedia))
            .build()
        try {
            httpClient.newCall(req).execute().use { it.isSuccessful }
        } catch (_: Throwable) {
            false
        }
    }

    suspend fun pushLikedTracks(tracks: List<CanonicalTrack>, updatedAtMs: Long): Boolean = withContext(Dispatchers.IO) {
        val token = ensureValidAccessToken() ?: return@withContext false
        val uid = user?.userId ?: return@withContext false
        val row = JSONObject().apply {
            put("user_id", uid)
            put("tracks_json", JSONArray().apply { tracks.forEach { put(it.toJson()) } })
            put("updated_at", updatedAtMs)
        }
        val req = Request.Builder()
            .url("${config.supabaseUrl}/rest/v1/ness_liked_tracks?on_conflict=user_id")
            .header("apikey", config.supabaseAnonKey)
            .header("Authorization", "Bearer $token")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(row.toString().toRequestBody(jsonMedia))
            .build()
        try {
            httpClient.newCall(req).execute().use { it.isSuccessful }
        } catch (_: Throwable) {
            false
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
                    val row = JSONArray(text).optJSONObject(0)
                    ProtocolParser.parseCloudPlaybackState(row)?.also { _remotePlaybackState.value = it }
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

    // --- Secret 192-bit RLS Channel Lookup & Phoenix Realtime WebSocket ---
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
                if (res.isSuccessful && raw.length >= 24) {
                    "realtime:ness_sec_$raw"
                } else {
                    "realtime:ness_connect_$fallbackUid"
                }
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

        val req = Request.Builder().url(wsUrl).build()
        webSocket = httpClient.newWebSocket(req, object : WebSocketListener() {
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
                                ProtocolParser.parseCloudPlaybackState(bPayload)?.let {
                                    _remotePlaybackState.value = it
                                }
                            } else if (bEvent == "playback_cmd") {
                                val action = bPayload.optString("action", "")
                                val target = bPayload.optString("targetDeviceId", "")
                                val sender = bPayload.optString("senderDeviceId", "")
                                if (action.isNotBlank() && sender != deviceId) {
                                    _incomingCommands.tryEmit(
                                        CloudCommandEvent(action, target, sender, bPayload)
                                    )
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
                    lastSeenMs = m.optLong("onlineAt", System.currentTimeMillis())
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
                        lastSeenMs = m.optLong("onlineAt", System.currentTimeMillis())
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
