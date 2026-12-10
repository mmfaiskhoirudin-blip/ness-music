package io.github.ness.mobile.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.theme.NessColors

@Composable
fun LibraryTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int
) {
    var showCreateDialog by remember { mutableStateOf(false) }
    var newPlaylistName by remember { mutableStateOf("") }

    val detailKey = when {
        uiState.openLikedView -> "liked"
        uiState.activePlaylist != null -> "pl_${uiState.activePlaylist!!.id}"
        else -> "root"
    }

    AnimatedContent(
        targetState = detailKey,
        transitionSpec = {
            if (targetState != "root") {
                (fadeIn(tween(220, easing = FastOutSlowInEasing)) + slideInHorizontally(tween(220)) { it / 5 })
                    .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -it / 8 })
            } else {
                (fadeIn(tween(220, easing = FastOutSlowInEasing)) + slideInHorizontally(tween(220)) { -it / 5 })
                    .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { it / 8 })
            }
        },
        label = "library_drill"
    ) { key ->
        when {
            key == "liked" -> {
                TrackCollectionDetailScreen(
                    title = "Lagu Disukai",
                    subtitle = "${uiState.likedTracks.size} lagu tersimpan",
                    tracks = uiState.likedTracks,
                    uiState = uiState,
                    vm = vm,
                    bottomInsetDp = bottomInsetDp,
                    onBack = { vm.openLikedSongs(false) },
                    onRemoveTrack = { vm.toggleLikeTrack(it) }
                )
            }
            key.startsWith("pl_") && uiState.activePlaylist != null -> {
                val pl = uiState.activePlaylist!!
                TrackCollectionDetailScreen(
                    title = pl.name,
                    subtitle = "${pl.tracks.size} lagu",
                    tracks = pl.tracks,
                    uiState = uiState,
                    vm = vm,
                    bottomInsetDp = bottomInsetDp,
                    onBack = { vm.openPlaylist(null) },
                    onRemoveTrack = { vm.removeTrackFromPlaylist(pl.id, it.stableKey) }
                )
            }
            else -> {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxSize()
                        .statusBarsPadding(),
                    contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 12.dp, bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Pustaka",
                                color = NessColors.TextPrimary,
                                fontSize = 28.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = (-0.5).sp
                            )
                            Surface(
                                onClick = { showCreateDialog = true },
                                shape = CircleShape,
                                color = NessColors.SurfaceRaised,
                                border = BorderStroke(0.8.dp, NessColors.BorderStrong)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                                ) {
                                    Icon(Icons.Rounded.Add, contentDescription = null, tint = NessColors.TextPrimary, modifier = Modifier.size(18.dp))
                                    Text("Playlist", color = NessColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }

                    // Featured Liked Songs row
                    item {
                        Surface(
                            onClick = { vm.openLikedSongs(true) },
                            shape = RoundedCornerShape(18.dp),
                            color = NessColors.Surface,
                            border = BorderStroke(0.8.dp, NessColors.Border)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(14.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(56.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(
                                            Brush.linearGradient(
                                                listOf(Color(0xFFBE185D), Color(0xFF4C1D95))
                                            )
                                        ),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(Icons.Rounded.Favorite, contentDescription = null, tint = Color.White, modifier = Modifier.size(26.dp))
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("Lagu Disukai", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                                    Text("${uiState.likedTracks.size} lagu", color = NessColors.TextMuted, fontSize = 13.sp)
                                }
                            }
                        }
                    }

                    if (uiState.playlists.isEmpty()) {
                        item {
                            Surface(
                                shape = RoundedCornerShape(18.dp),
                                color = NessColors.Surface.copy(alpha = 0.7f),
                                border = BorderStroke(0.8.dp, NessColors.Border)
                            ) {
                                Column(
                                    modifier = Modifier.fillMaxWidth().padding(18.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Text("Belum ada playlist", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        text = "Buat playlist baru langsung di HP, atau masuk Akun NESS Cloud di tab Akun untuk menyinkronkan playlist PC (seperti InterMood).",
                                        color = NessColors.TextMuted,
                                        fontSize = 13.sp,
                                        lineHeight = 19.sp
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(
                                            onClick = { showCreateDialog = true },
                                            shape = CircleShape,
                                            colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                                        ) {
                                            Text("Buat Playlist", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                        }
                                        if (uiState.lanPaired) {
                                            OutlinedButton(
                                                onClick = { vm.importPlaylistsFromLanDesktop() },
                                                shape = CircleShape
                                            ) {
                                                Text("Impor dari PC", color = NessColors.TextPrimary, fontSize = 13.sp)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        items(uiState.playlists, key = { it.id }) { pl ->
                            Surface(
                                onClick = { vm.openPlaylist(pl.id) },
                                shape = RoundedCornerShape(16.dp),
                                color = NessColors.Surface,
                                border = BorderStroke(0.8.dp, NessColors.Border)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                                ) {
                                    CrossfadeCoverArt(
                                        url = vm.resolveArtworkUrl(pl.cover.ifBlank { pl.tracks.firstOrNull()?.thumbnail }),
                                        modifier = Modifier.size(56.dp),
                                        shape = RoundedCornerShape(12.dp),
                                        iconSize = 22.dp
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = pl.name,
                                            color = NessColors.TextPrimary,
                                            fontSize = 16.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text("${pl.tracks.size} lagu", color = NessColors.TextMuted, fontSize = 13.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showCreateDialog) {
        AlertDialog(
            onDismissRequest = { showCreateDialog = false },
            containerColor = NessColors.SurfaceRaised,
            title = { Text("Playlist Baru", color = NessColors.TextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                OutlinedTextField(
                    value = newPlaylistName,
                    onValueChange = { newPlaylistName = it },
                    singleLine = true,
                    placeholder = { Text("Nama playlist...", color = NessColors.TextMuted) },
                    shape = RoundedCornerShape(12.dp)
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        vm.createPlaylist(newPlaylistName)
                        newPlaylistName = ""
                        showCreateDialog = false
                    },
                    enabled = newPlaylistName.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                ) {
                    Text("Buat")
                }
            },
            dismissButton = {
                TextButton(onClick = { showCreateDialog = false }) {
                    Text("Batal", color = NessColors.TextMuted)
                }
            }
        )
    }
}

@Composable
private fun TrackCollectionDetailScreen(
    title: String,
    subtitle: String,
    tracks: List<CanonicalTrack>,
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int,
    onBack: () -> Unit,
    onRemoveTrack: (CanonicalTrack) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            BouncyIconButton(
                icon = Icons.AutoMirrored.Rounded.ArrowBack,
                contentDescription = "Kembali",
                onClick = onBack,
                size = 42.dp,
                iconSize = 22.dp
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(title, color = NessColors.TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, color = NessColors.TextMuted, fontSize = 13.sp)
            }
        }

        if (tracks.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = { vm.playTrackStandalone(tracks.first(), tracks, 0) },
                    modifier = Modifier.weight(1f).height(46.dp),
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Putar Semua", fontWeight = FontWeight.Bold)
                }
                OutlinedButton(
                    onClick = {
                        val shuffled = tracks.shuffled()
                        vm.playTrackStandalone(shuffled.first(), shuffled, 0)
                    },
                    modifier = Modifier.weight(1f).height(46.dp),
                    shape = CircleShape,
                    border = BorderStroke(1.dp, NessColors.BorderStrong)
                ) {
                    Icon(Icons.Rounded.Shuffle, contentDescription = null, tint = NessColors.TextPrimary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Acak", color = NessColors.TextPrimary, fontWeight = FontWeight.SemiBold)
                }
            }
        }

        if (tracks.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(bottom = bottomInsetDp.dp), contentAlignment = Alignment.Center) {
                Text("Belum ada lagu di sini.", color = NessColors.TextMuted, fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(top = 6.dp, bottom = bottomInsetDp.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                itemsIndexed(tracks, key = { i, t -> "col_${t.stableKey}_$i" }) { idx, tr ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable { vm.playTrackStandalone(tr, tracks, idx) }
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        CrossfadeCoverArt(
                            url = vm.resolveArtworkUrl(tr.thumbnail),
                            modifier = Modifier.size(48.dp),
                            shape = RoundedCornerShape(10.dp),
                            iconSize = 18.dp
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            val isActive = uiState.currentTrack?.stableKey == tr.stableKey
                            Text(
                                text = tr.title,
                                color = if (isActive) NessColors.Emerald else NessColors.TextPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(tr.artist, color = NessColors.TextMuted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        BouncyIconButton(
                            icon = Icons.Rounded.DeleteOutline,
                            contentDescription = "Hapus",
                            onClick = { onRemoveTrack(tr) },
                            tint = NessColors.TextMuted,
                            size = 38.dp,
                            iconSize = 19.dp
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun AccountTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int
) {
    var sbUrlInput by remember(uiState.cloudConfig.supabaseUrl) { mutableStateOf(uiState.cloudConfig.supabaseUrl) }
    var sbKeyInput by remember(uiState.cloudConfig.supabaseAnonKey) { mutableStateOf(uiState.cloudConfig.supabaseAnonKey) }
    var cloudLinkInput by remember { mutableStateOf("") }
    var showCloudConfigForm by remember(uiState.cloudConfig.isConfigured) { mutableStateOf(!uiState.cloudConfig.isConfigured) }

    var isSignUpMode by remember { mutableStateOf(false) }
    var emailInput by remember { mutableStateOf("") }
    var passInput by remember { mutableStateOf("") }
    var nameInput by remember { mutableStateOf("") }

    var lanHostInput by remember { mutableStateOf("") }
    var lanPinInput by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 12.dp, bottom = bottomInsetDp.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Text(
                text = "Akun & Connect",
                color = NessColors.TextPrimary,
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp
            )
        }

        // ==================== 1. NESS CLOUD ACCOUNT (SUPABASE) ====================
        item {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                imageVector = if (uiState.cloudRealtimeConnected) Icons.Rounded.CloudDone else Icons.Rounded.CloudOff,
                                contentDescription = null,
                                tint = if (uiState.cloudRealtimeConnected) NessColors.Emerald else NessColors.TextMuted
                            )
                            Column {
                                Text("NESS Cloud Account", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    text = when {
                                        uiState.cloudUser != null && uiState.cloudRealtimeConnected -> "Spotify-Connect Aktif Lintas Internet"
                                        uiState.cloudUser != null -> "Tersimpan · Menghubungkan Realtime..."
                                        uiState.cloudConfig.isConfigured -> "Cloud siap — masuk atau daftar"
                                        else -> "Sinkron Playlist & Connect HP ↔ PC via 4G/Wi-Fi"
                                    },
                                    color = if (uiState.cloudRealtimeConnected) NessColors.Emerald else NessColors.TextMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                        TextButton(onClick = { showCloudConfigForm = !showCloudConfigForm }) {
                            Text(if (showCloudConfigForm) "Tutup" else "Server", color = NessColors.TextMuted, fontSize = 12.sp)
                        }
                    }

                    // Optional Supabase Config Panel
                    AnimatedVisibility(visible = showCloudConfigForm) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = cloudLinkInput,
                                onValueChange = { cloudLinkInput = it },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Tempel Link Cloud dari Desktop (1-tap)", fontSize = 12.sp) },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                            if (cloudLinkInput.isNotBlank()) {
                                OutlinedButton(
                                    onClick = {
                                        vm.applyCloudConfigLink(cloudLinkInput)
                                        cloudLinkInput = ""
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = CircleShape
                                ) {
                                    Text("Terapkan Link Cloud", color = NessColors.TextPrimary)
                                }
                            }
                            OutlinedTextField(
                                value = sbUrlInput,
                                onValueChange = { sbUrlInput = it },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Supabase Project URL (https://...supabase.co)", fontSize = 12.sp) },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                            OutlinedTextField(
                                value = sbKeyInput,
                                onValueChange = { sbKeyInput = it },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Supabase Anon Public Key", fontSize = 12.sp) },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                            Button(
                                onClick = {
                                    vm.saveCloudConfig(sbUrlInput, sbKeyInput)
                                    showCloudConfigForm = false
                                },
                                modifier = Modifier.fillMaxWidth(),
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(containerColor = NessColors.SurfaceRaised, contentColor = NessColors.TextPrimary)
                            ) {
                                Text("Simpan Konfigurasi Supabase")
                            }
                        }
                    }

                    if (uiState.cloudUser != null) {
                        // Signed-in Profile & Sync controls
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(NessColors.SurfaceRaised)
                                .padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(uiState.cloudUser.displayName, color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                Text(uiState.cloudUser.email, color = NessColors.TextMuted, fontSize = 12.sp)
                                if (uiState.lastSyncLabel.isNotBlank()) {
                                    Text(uiState.lastSyncLabel, color = NessColors.Emerald, fontSize = 11.sp)
                                }
                            }
                            TextButton(onClick = { vm.signOutCloud() }) {
                                Text("Keluar", color = NessColors.Danger, fontSize = 13.sp)
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { vm.syncWithCloud(silent = false) },
                                enabled = !uiState.cloudSyncBusy,
                                modifier = Modifier.weight(1f),
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                            ) {
                                if (uiState.cloudSyncBusy) {
                                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = NessColors.AccentInk)
                                } else {
                                    Icon(Icons.Rounded.Sync, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text("Sinkron Pustaka", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            OutlinedButton(
                                onClick = { vm.openDeviceSheet(true) },
                                modifier = Modifier.weight(1f),
                                shape = CircleShape
                            ) {
                                Text("Perangkat (${uiState.onlineCloudDevices.size.coerceAtLeast(1)})", color = NessColors.TextPrimary, fontSize = 13.sp)
                            }
                        }
                    } else if (uiState.cloudConfig.isConfigured) {
                        // Sign-in / Sign-up Form
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(NessColors.SurfaceRaised)
                                .padding(3.dp)
                        ) {
                            listOf(false to "Masuk", true to "Daftar Baru").forEach { (signup, label) ->
                                val active = isSignUpMode == signup
                                Surface(
                                    onClick = { isSignUpMode = signup },
                                    modifier = Modifier.weight(1f).height(36.dp),
                                    shape = RoundedCornerShape(9.dp),
                                    color = if (active) NessColors.AccentWhite else Color.Transparent
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            text = label,
                                            color = if (active) NessColors.AccentInk else NessColors.TextMuted,
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                        }

                        if (isSignUpMode) {
                            OutlinedTextField(
                                value = nameInput,
                                onValueChange = { nameInput = it },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Nama Tampilan") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                        }
                        OutlinedTextField(
                            value = emailInput,
                            onValueChange = { emailInput = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Email") },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp)
                        )
                        OutlinedTextField(
                            value = passInput,
                            onValueChange = { passInput = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Kata Sandi (min. 6 karakter)") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp)
                        )
                        Button(
                            onClick = {
                                if (isSignUpMode) vm.signUpCloud(emailInput, passInput, nameInput)
                                else vm.signInCloud(emailInput, passInput)
                            },
                            enabled = !uiState.cloudAuthBusy && emailInput.contains("@") && passInput.length >= 6,
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                        ) {
                            if (uiState.cloudAuthBusy) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = NessColors.AccentInk)
                            } else {
                                Text(if (isSignUpMode) "Buat Akun NESS" else "Masuk Akun NESS", fontWeight = FontWeight.Bold)
                            }
                        }
                    }

                    if (uiState.cloudAuthError.isNotBlank()) {
                        Text(uiState.cloudAuthError, color = NessColors.Danger, fontSize = 12.sp)
                    }
                }
            }
        }

        // ==================== 2. AUDIO FX & SLEEP TIMER ====================
        item {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Efek Audio Native", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        AudioFxPreset.entries.forEach { preset ->
                            val selected = uiState.audioFx == preset
                            Surface(
                                onClick = { vm.setAudioFx(preset) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                color = if (selected) NessColors.AccentWhite else NessColors.SurfaceRaised,
                                border = BorderStroke(0.8.dp, if (selected) NessColors.AccentWhite else NessColors.Border)
                            ) {
                                Box(
                                    modifier = Modifier.padding(vertical = 10.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = preset.label,
                                        color = if (selected) NessColors.AccentInk else NessColors.TextPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Sleep Timer", color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = uiState.sleepTimerRemainingMin?.let { "$it menit lagi" } ?: "Mati",
                            color = if (uiState.sleepTimerRemainingMin != null) NessColors.Emerald else NessColors.TextMuted,
                            fontSize = 12.sp
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(null to "Mati", 15 to "15m", 30 to "30m", 45 to "45m", 60 to "60m").forEach { (mins, label) ->
                            val active = (mins == null && uiState.sleepTimerRemainingMin == null) ||
                                (mins != null && uiState.sleepTimerRemainingMin == mins)
                            Surface(
                                onClick = { vm.setSleepTimer(mins) },
                                modifier = Modifier.weight(1f),
                                shape = CircleShape,
                                color = if (active) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                                border = BorderStroke(0.8.dp, if (active) NessColors.Emerald else NessColors.Border)
                            ) {
                                Box(Modifier.padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                                    Text(
                                        text = label,
                                        color = if (active) NessColors.Emerald else NessColors.TextPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // ==================== 3. OPTIONAL WI-FI LAN & SMART TV BRIDGE ====================
        item {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Rounded.Wifi, contentDescription = null, tint = if (uiState.lanPaired) NessColors.Emerald else NessColors.TextMuted)
                            Column {
                                Text("Wi-Fi LAN & Smart TV", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    text = if (uiState.lanPaired) "Terhubung ke ${uiState.lanDesktopName}" else "Opsional — untuk Cast TV & impor InterMood lokal",
                                    color = NessColors.TextMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                        if (!uiState.lanPaired) {
                            BouncyIconButton(
                                icon = Icons.Rounded.Refresh,
                                contentDescription = "Pindai LAN",
                                onClick = { vm.refreshLanDiscovery() },
                                size = 36.dp,
                                iconSize = 18.dp
                            )
                        }
                    }

                    if (uiState.lanPaired) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = { vm.importPlaylistsFromLanDesktop() },
                                modifier = Modifier.weight(1f),
                                shape = CircleShape
                            ) {
                                Text("Impor Playlist PC", color = NessColors.TextPrimary, fontSize = 12.sp)
                            }
                            OutlinedButton(
                                onClick = { vm.disconnectLan() },
                                shape = CircleShape,
                                border = BorderStroke(1.dp, NessColors.Danger.copy(alpha = 0.5f))
                            ) {
                                Text("Putus", color = NessColors.Danger, fontSize = 12.sp)
                            }
                        }
                    } else {
                        if (uiState.discoveredHosts.isNotEmpty()) {
                            uiState.discoveredHosts.forEach { host ->
                                Surface(
                                    onClick = { lanHostInput = "${host.host}:${host.port}" },
                                    shape = RoundedCornerShape(12.dp),
                                    color = NessColors.SurfaceRaised
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        Icon(Icons.Rounded.Computer, contentDescription = null, tint = NessColors.Emerald, modifier = Modifier.size(18.dp))
                                        Column(Modifier.weight(1f)) {
                                            Text(host.name, color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                            Text("${host.host}:${host.port}", color = NessColors.TextMuted, fontSize = 11.sp)
                                        }
                                        Text("Pilih", color = NessColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = lanHostInput,
                                onValueChange = { lanHostInput = it },
                                modifier = Modifier.weight(1.3f),
                                label = { Text("IP PC", fontSize = 12.sp) },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                            OutlinedTextField(
                                value = lanPinInput,
                                onValueChange = { raw -> lanPinInput = raw.filter { it.isDigit() }.take(6) },
                                modifier = Modifier.weight(1f),
                                label = { Text("PIN 6 Digit", fontSize = 12.sp) },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp)
                            )
                        }
                        Button(
                            onClick = { vm.pairLanPin(lanHostInput, lanPinInput) },
                            enabled = !uiState.lanPairBusy && lanHostInput.isNotBlank() && lanPinInput.length == 6,
                            modifier = Modifier.fillMaxWidth(),
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(containerColor = NessColors.SurfaceRaised, contentColor = NessColors.TextPrimary)
                        ) {
                            Text(if (uiState.lanPairBusy) "Menghubungkan..." else "Sambungkan Wi-Fi PC")
                        }
                        if (uiState.lanPairError.isNotBlank()) {
                            Text(uiState.lanPairError, color = NessColors.Danger, fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        // Device identity footer
        item {
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Rounded.Smartphone, contentDescription = null, tint = NessColors.TextDim, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(6.dp))
                Text("NESS Music Mobile v2.0 · ID ${vm.deviceId}", color = NessColors.TextDim, fontSize = 12.sp)
            }
        }
    }
}
