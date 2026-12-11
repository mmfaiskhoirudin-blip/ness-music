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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.DownloadDone
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.BuildConfig
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.OriginGlassPreset
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.LibraryFilter
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.AnimatedMiniEqualizerBars
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.SlidingGlassSegmentedControl
import io.github.ness.mobile.ui.components.originGlassSurface
import io.github.ness.mobile.ui.components.softGelClickable
import io.github.ness.mobile.ui.theme.NessColors

@Composable
fun LibraryTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int,
    aura: AuraPaletteColors = AuraPaletteColors()
) {
    var showCreateDialog by remember { mutableStateOf(false) }
    var newPlaylistName by remember { mutableStateOf("") }

    val detailKey = when {
        uiState.openLikedView -> "liked"
        uiState.openOfflineView -> "offline"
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
            key == "offline" -> {
                val offlineTracks = uiState.offlineEntries.values.sortedByDescending { it.downloadedAtMs }.map { it.track }
                val totalMb = uiState.offlineEntries.values.sumOf { it.sizeBytes } / (1024.0 * 1024.0)
                TrackCollectionDetailScreen(
                    title = "Unduhan Offline",
                    subtitle = "${offlineTracks.size} lagu · ${String.format("%.1f", totalMb)} MB (jalan tanpa internet)",
                    tracks = offlineTracks,
                    uiState = uiState,
                    vm = vm,
                    bottomInsetDp = bottomInsetDp,
                    onBack = { vm.openOfflineSongs(false) },
                    onRemoveTrack = { vm.toggleDownloadTrack(it) }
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
                    onDeleteCollection = { vm.deletePlaylist(pl.id) },
                    onRemoveTrack = { vm.removeTrackFromPlaylist(pl.id, it.stableKey) }
                )
            }
            else -> {
                LazyColumn(
                    modifier = Modifier.fillMaxSize().statusBarsPadding(),
                    contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 12.dp, bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Pustaka", color = NessColors.TextPrimary, fontSize = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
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

                    // Filter Pills: Semua | Playlist | Offline | Riwayat
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val filters = listOf(
                                LibraryFilter.ALL to "Semua",
                                LibraryFilter.PLAYLISTS to "Playlist (${uiState.playlists.size})",
                                LibraryFilter.OFFLINE to "Offline (${uiState.offlineEntries.size})",
                                LibraryFilter.HISTORY to "Riwayat"
                            )
                            items(filters) { (flt, label) ->
                                val active = uiState.libraryFilter == flt
                                Surface(
                                    onClick = { vm.setLibraryFilter(flt) },
                                    shape = CircleShape,
                                    color = if (active) NessColors.AccentWhite else NessColors.SurfaceRaised,
                                    border = BorderStroke(0.8.dp, if (active) NessColors.AccentWhite else NessColors.Border)
                                ) {
                                    Text(
                                        text = label,
                                        color = if (active) NessColors.AccentInk else NessColors.TextPrimary,
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                                    )
                                }
                            }
                        }
                    }

                    if (uiState.libraryFilter == LibraryFilter.ALL || uiState.libraryFilter == LibraryFilter.OFFLINE) {
                        // Offline Downloads Pinned Origin Glass Card
                        item {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .originGlassSurface(
                                        shape = RoundedCornerShape(18.dp),
                                        tintColor = NessColors.Surface,
                                        accentColor = NessColors.Emerald
                                    )
                                    .softGelClickable { vm.openOfflineSongs(true) }
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(54.dp)
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(Brush.linearGradient(listOf(Color(0xFF059669), Color(0xFF064E3B)))),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(Icons.Rounded.DownloadDone, contentDescription = null, tint = Color.White, modifier = Modifier.size(26.dp))
                                    }
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("Unduhan Offline", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                                        Text("${uiState.offlineEntries.size} lagu siap putar tanpa kuota", color = NessColors.TextMuted, fontSize = 12.5.sp)
                                    }
                                }
                            }
                        }
                    }

                    if (uiState.libraryFilter == LibraryFilter.ALL || uiState.libraryFilter == LibraryFilter.PLAYLISTS) {
                        // Liked Songs Pinned Origin Glass Card
                        item {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .originGlassSurface(
                                        shape = RoundedCornerShape(18.dp),
                                        tintColor = NessColors.Surface,
                                        accentColor = NessColors.HeartPink
                                    )
                                    .softGelClickable { vm.openLikedSongs(true) }
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(54.dp)
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(Brush.linearGradient(listOf(Color(0xFFBE185D), Color(0xFF4C1D95)))),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(Icons.Rounded.Favorite, contentDescription = null, tint = Color.White, modifier = Modifier.size(25.dp))
                                    }
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("Lagu Disukai", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                                        Text("${uiState.likedTracks.size} lagu", color = NessColors.TextMuted, fontSize = 12.5.sp)
                                    }
                                }
                            }
                        }

                        items(uiState.playlists, key = { it.id }) { pl ->
                            val downloadedInPl = pl.tracks.count { uiState.isTrackDownloaded(it) }
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .originGlassSurface(
                                        shape = RoundedCornerShape(16.dp),
                                        tintColor = NessColors.Surface,
                                        accentColor = aura.rimTint
                                    )
                                    .softGelClickable { vm.openPlaylist(pl.id) }
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                                ) {
                                    CrossfadeCoverArt(
                                        url = vm.resolveArtworkUrl(pl.cover.ifBlank { pl.tracks.firstOrNull()?.thumbnail }),
                                        modifier = Modifier.size(54.dp),
                                        shape = RoundedCornerShape(12.dp),
                                        iconSize = 22.dp
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(pl.name, color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        val sub = if (downloadedInPl > 0) "${pl.tracks.size} lagu · $downloadedInPl offline" else "${pl.tracks.size} lagu"
                                        Text(sub, color = NessColors.TextMuted, fontSize = 12.5.sp)
                                    }
                                }
                            }
                        }
                    }

                    if (uiState.libraryFilter == LibraryFilter.HISTORY) {
                        itemsIndexed(uiState.recentHistory, key = { i, t -> "hist_${t.stableKey}_$i" }) { idx, tr ->
                            TrackListItemRow(
                                track = tr,
                                artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                                isActive = uiState.currentTrack?.stableKey == tr.stableKey,
                                isPlaying = uiState.isPlaying,
                                isOffline = uiState.isTrackDownloaded(tr),
                                downloadProgress = uiState.downloadProgressOf(tr),
                                horizontalPadding = 0,
                                onPlay = { vm.playTrackStandalone(tr, uiState.recentHistory, idx) },
                                onMoreMenu = { vm.openTrackContextMenu(tr) }
                            )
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
    onDeleteCollection: (() -> Unit)? = null,
    onRemoveTrack: (CanonicalTrack) -> Unit
) {
    val q = uiState.collectionSearchQuery.trim()
    val filtered = remember(tracks, q) {
        if (q.isEmpty()) tracks
        else tracks.filter { it.title.contains(q, true) || it.artist.contains(q, true) }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        // Subtle ambient aura header wash behind collection detail
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(170.dp)
                .background(
                    Brush.verticalGradient(
                        colors = listOf(Color(0xFF1F2B46).copy(alpha = 0.55f), Color.Transparent)
                    )
                )
        )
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
                Text(subtitle, color = NessColors.TextMuted, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (tracks.isNotEmpty()) {
                BouncyIconButton(
                    icon = Icons.Rounded.Download,
                    contentDescription = "Unduh semua offline",
                    onClick = { vm.downloadEntireCollection(tracks, title) },
                    tint = NessColors.Emerald,
                    size = 40.dp,
                    iconSize = 21.dp
                )
            }
            if (onDeleteCollection != null) {
                BouncyIconButton(
                    icon = Icons.Rounded.DeleteOutline,
                    contentDescription = "Hapus playlist",
                    onClick = onDeleteCollection,
                    tint = NessColors.Danger,
                    size = 40.dp,
                    iconSize = 20.dp
                )
            }
        }

        if (tracks.size > 6) {
            OutlinedTextField(
                value = uiState.collectionSearchQuery,
                onValueChange = { vm.updateCollectionSearch(it) },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 4.dp),
                placeholder = { Text("Cari di $title (${tracks.size} lagu)...", color = NessColors.TextMuted, fontSize = 13.sp) },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = NessColors.TextMuted, modifier = Modifier.size(18.dp)) },
                trailingIcon = {
                    if (uiState.collectionSearchQuery.isNotEmpty()) {
                        IconButton(onClick = { vm.updateCollectionSearch("") }) {
                            Icon(Icons.Rounded.Close, contentDescription = "Hapus", tint = NessColors.TextMuted, modifier = Modifier.size(18.dp))
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = NessColors.SurfaceRaised,
                    unfocusedContainerColor = NessColors.Surface,
                    focusedBorderColor = NessColors.BorderStrong,
                    unfocusedBorderColor = NessColors.Border
                )
            )
        }

        if (filtered.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = { vm.playTrackStandalone(filtered.first(), filtered, 0) },
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Putar Semua", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                }
                OutlinedButton(
                    onClick = {
                        val shuffled = filtered.shuffled()
                        vm.playTrackStandalone(shuffled.first(), shuffled, 0)
                    },
                    modifier = Modifier.weight(1f).height(44.dp),
                    shape = CircleShape,
                    border = BorderStroke(1.dp, NessColors.BorderStrong)
                ) {
                    Icon(Icons.Rounded.Shuffle, contentDescription = null, tint = NessColors.TextPrimary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Acak", color = NessColors.TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp)
                }
            }
        }

        if (filtered.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(bottom = bottomInsetDp.dp), contentAlignment = Alignment.Center) {
                Text(if (q.isNotEmpty()) "Tidak ditemukan \"$q\"." else "Belum ada lagu di koleksi ini.", color = NessColors.TextMuted, fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(top = 4.dp, bottom = bottomInsetDp.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                itemsIndexed(filtered, key = { i, t -> "col_${t.stableKey}_$i" }) { idx, tr ->
                    val isActive = uiState.currentTrack?.stableKey == tr.stableKey
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .then(
                                if (isActive) {
                                    Modifier.originGlassSurface(
                                        shape = RoundedCornerShape(14.dp),
                                        tintColor = NessColors.SurfaceRaised,
                                        accentColor = NessColors.Emerald
                                    )
                                } else {
                                    Modifier.clip(RoundedCornerShape(14.dp))
                                }
                            )
                            .softGelClickable(scaleDown = 0.985f) { vm.playTrackStandalone(tr, filtered, idx) }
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
                            Text(
                                text = tr.title,
                                color = if (isActive) NessColors.Emerald else NessColors.TextPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                if (uiState.isTrackDownloaded(tr)) {
                                    Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = NessColors.Emerald, modifier = Modifier.size(13.dp))
                                }
                                Text(tr.artist, color = NessColors.TextMuted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        if (isActive) {
                            AnimatedMiniEqualizerBars(isPlaying = uiState.isPlaying, color = NessColors.Emerald)
                        }
                        BouncyIconButton(
                            icon = Icons.Rounded.MoreVert,
                            contentDescription = "Opsi",
                            onClick = { vm.openTrackContextMenu(tr) },
                            tint = NessColors.TextMuted,
                            size = 36.dp,
                            iconSize = 19.dp
                        )
                        BouncyIconButton(
                            icon = Icons.Rounded.DeleteOutline,
                            contentDescription = "Hapus",
                            onClick = { onRemoveTrack(tr) },
                            tint = NessColors.TextMuted,
                            size = 36.dp,
                            iconSize = 18.dp
                        )
                    }
                }
            }
        }
    }
    }
}

/**
 * Clean, Zero-Server-Clutter Spotify-Grade Account & Multi-Device Screen.
 * Users simply sign in with 1 Email & Password on all their phones & PCs — zero URL/Key setup needed!
 */
@Composable
fun AccountTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int,
    aura: AuraPaletteColors = AuraPaletteColors()
) {
    val context = LocalContext.current
    var isSignUpMode by remember { mutableStateOf(false) }
    var emailInput by remember { mutableStateOf("") }
    var passInput by remember { mutableStateOf("") }
    var nameInput by remember { mutableStateOf("") }

    var showRenameDeviceDialog by remember { mutableStateOf(false) }
    var deviceNameDraft by remember(uiState.thisDeviceName) { mutableStateOf(uiState.thisDeviceName) }

    var showLanSection by remember { mutableStateOf(uiState.lanPaired) }
    var lanHostInput by remember { mutableStateOf("") }
    var lanPinInput by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 12.dp, bottom = bottomInsetDp.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Text(
                text = "Akun & Perangkat",
                color = NessColors.TextPrimary,
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp
            )
        }

        // Always-Accessible 1-Click In-App Updater Card (Check + Direct Download + In-Place Install!)
        item {
            OriginAppUpdateCard(
                currentVersion = BuildConfig.VERSION_NAME,
                availableUpdate = uiState.availableUpdate,
                checkingUpdate = uiState.checkingUpdate,
                downloadingUpdate = uiState.downloadingUpdate,
                downloadPct = uiState.updateDownloadPct,
                downloadedMb = uiState.updateDownloadedMb,
                readyApkExists = !uiState.readyUpdateApkPath.isNullOrBlank(),
                statusText = uiState.updateStatusText,
                accentRim = aura.rimTint,
                onCheckUpdate = { vm.checkAppUpdate(manual = true) },
                onStartOrInstall = { vm.startOrInstallAppUpdate() },
                onCancelDownload = { vm.cancelAppUpdateDownload() }
            )
        }

        // ==================== 1. 1-ACCOUNT FOR ALL DEVICES (ZERO SERVER SETUP!) ====================
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (uiState.cloudUser != null) {
                        // Signed-in Spotify-style Profile Card
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(50.dp)
                                    .clip(CircleShape)
                                    .background(Brush.linearGradient(listOf(NessColors.Emerald, Color(0xFF0284C7)))),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = (uiState.cloudUser.displayName.firstOrNull() ?: 'N').uppercase(),
                                    color = Color.White,
                                    fontSize = 20.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(uiState.cloudUser.displayName, color = NessColors.TextPrimary, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                                Text(uiState.cloudUser.email, color = NessColors.TextMuted, fontSize = 12.5.sp)
                                Text(
                                    text = if (uiState.cloudRealtimeConnected) "● Terhubung ke NESS Cloud" else "Menghubungkan ke Cloud...",
                                    color = if (uiState.cloudRealtimeConnected) NessColors.Emerald else NessColors.Amber,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            TextButton(onClick = { vm.signOutCloud() }) {
                                Text("Keluar", color = NessColors.Danger, fontSize = 13.sp)
                            }
                        }

                        // This Device Identity Row (Renameable!)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(NessColors.SurfaceRaised)
                                .clickable { showRenameDeviceDialog = true }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Icon(Icons.Rounded.Smartphone, contentDescription = null, tint = NessColors.Emerald, modifier = Modifier.size(19.dp))
                                Column {
                                    Text("Perangkat Ini: ${uiState.thisDeviceName}", color = NessColors.TextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                                    Text("Muncul otomatis di perangkat lain yang login akun ini", color = NessColors.TextMuted, fontSize = 11.5.sp)
                                }
                            }
                            Icon(Icons.Rounded.Edit, contentDescription = "Ubah nama", tint = NessColors.TextMuted, modifier = Modifier.size(17.dp))
                        }

                        // Sync Action Row
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { vm.syncWithCloud(silent = false) },
                                enabled = !uiState.cloudSyncBusy,
                                modifier = Modifier.weight(1f).height(44.dp),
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
                        }

                        // Live Multi-Device Roster right inside Account Screen!
                        Text(
                            text = "Perangkat di Akun Ini (${uiState.onlineCloudDevices.size.coerceAtLeast(1)})",
                            color = NessColors.TextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                        val roster = uiState.onlineCloudDevices
                        if (roster.size <= 1) {
                            Text(
                                text = "Login akun ${uiState.cloudUser.email} di HP lain atau NESS Desktop PC — semua perangkat akan langsung muncul di sini dan bisa saling mengendalikan pemutaran.",
                                color = NessColors.TextMuted,
                                fontSize = 12.5.sp,
                                lineHeight = 18.sp
                            )
                        } else {
                            roster.forEach { dev ->
                                val isActive = (dev.isSelf && uiState.outputMode == ActiveOutputMode.LOCAL_PHONE) ||
                                    (!dev.isSelf && uiState.outputMode == ActiveOutputMode.CLOUD_REMOTE && uiState.cloudActiveDeviceId == dev.deviceId)
                                Surface(
                                    onClick = {
                                        if (dev.isSelf) vm.switchToThisPhone() else vm.transferToCloudDevice(dev)
                                    },
                                    shape = RoundedCornerShape(14.dp),
                                    color = if (isActive) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                                    border = BorderStroke(0.8.dp, if (isActive) NessColors.Emerald else NessColors.Border)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        Icon(
                                            imageVector = if (dev.deviceType == "desktop") Icons.Rounded.Computer else Icons.Rounded.Smartphone,
                                            contentDescription = null,
                                            tint = if (isActive) NessColors.Emerald else NessColors.TextPrimary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                        Column(Modifier.weight(1f)) {
                                            Text(
                                                text = if (dev.isSelf) "${dev.deviceName} (HP Ini)" else dev.deviceName,
                                                color = NessColors.TextPrimary,
                                                fontSize = 14.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                            Text(
                                                text = if (isActive) "Sedang aktif mengeluarkan suara" else "Online · Ketuk untuk pindahkan musik ke sini",
                                                color = if (isActive) NessColors.Emerald else NessColors.TextMuted,
                                                fontSize = 11.5.sp
                                            )
                                        }
                                        Text(
                                            text = if (isActive) "Aktif" else "Pilih",
                                            color = if (isActive) NessColors.Emerald else NessColors.TextMuted,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }
                                }
                            }
                        }
                    } else {
                        // Clean Zero-Setup Sign-In / Sign-Up Card (Just like Spotify!)
                        Text("Satu Akun untuk Semua Perangkat", color = NessColors.TextPrimary, fontSize = 19.sp, fontWeight = FontWeight.Bold)
                        Text(
                            text = "Masuk dengan akun yang sama di beberapa HP maupun NESS Desktop PC untuk menyinkronkan playlist dan mengendalikan pemutaran di salah satu perangkat.",
                            color = NessColors.TextMuted,
                            fontSize = 13.sp,
                            lineHeight = 19.sp
                        )

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(NessColors.SurfaceRaised)
                                .padding(3.dp)
                        ) {
                            listOf(false to "Masuk", true to "Daftar Akun Baru").forEach { (signup, label) ->
                                val active = isSignUpMode == signup
                                Surface(
                                    onClick = { isSignUpMode = signup },
                                    modifier = Modifier.weight(1f).height(38.dp),
                                    shape = RoundedCornerShape(9.dp),
                                    color = if (active) NessColors.AccentWhite else Color.Transparent
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            text = label,
                                            color = if (active) NessColors.AccentInk else NessColors.TextMuted,
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Bold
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
                                label = { Text("Nama Panggilan") },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp)
                            )
                        }
                        OutlinedTextField(
                            value = emailInput,
                            onValueChange = { emailInput = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Email") },
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp)
                        )
                        OutlinedTextField(
                            value = passInput,
                            onValueChange = { passInput = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Kata Sandi (min. 6 karakter)") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp)
                        )
                        Button(
                            onClick = {
                                if (isSignUpMode) vm.signUpCloud(emailInput, passInput, nameInput)
                                else vm.signInCloud(emailInput, passInput)
                            },
                            enabled = !uiState.cloudAuthBusy && emailInput.contains("@") && passInput.length >= 6,
                            modifier = Modifier.fillMaxWidth().height(50.dp),
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                        ) {
                            if (uiState.cloudAuthBusy) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = NessColors.AccentInk)
                            } else {
                                Text(if (isSignUpMode) "Daftar & Masuk Sekarang" else "Masuk", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            }
                        }
                    }

                    if (uiState.cloudAuthError.isNotBlank()) {
                        Text(uiState.cloudAuthError, color = NessColors.Danger, fontSize = 12.5.sp)
                    }
                }
            }
        }

        // ==================== 1.5 GAYA KACA ORIGINOS 7 & STUDIO AUDIO ====================
        item {
            OriginGlassAppearanceCard(
                glassPreset = uiState.glassPreset,
                accentRim = aura.rimTint,
                audioStudioActive = uiState.audioStudio.isDspActive || uiState.audioStudio.crossfadeSec > 0,
                onSelectGlassPreset = { vm.setOriginGlassPreset(it) },
                onOpenAudioStudio = { vm.openFxSheet(true) }
            )
        }

        // ==================== 2. AUDIO FX & SLEEP TIMER ====================
        item {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Efek Audio & Sleep Timer", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AudioFxPreset.entries.forEach { preset ->
                            val selected = uiState.audioFx == preset
                            Surface(
                                onClick = { vm.setAudioFx(preset) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                color = if (selected) NessColors.AccentWhite else NessColors.SurfaceRaised,
                                border = BorderStroke(0.8.dp, if (selected) NessColors.AccentWhite else NessColors.Border)
                            ) {
                                Box(Modifier.padding(vertical = 10.dp), contentAlignment = Alignment.Center) {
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

        // ==================== 3. COLLAPSIBLE SMART TV & WI-FI LAN BRIDGE ====================
        item {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = NessColors.Surface,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                showLanSection = !showLanSection
                                if (showLanSection) vm.refreshLanDiscovery()
                            },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon(Icons.Rounded.Wifi, contentDescription = null, tint = if (uiState.lanPaired) NessColors.Emerald else NessColors.TextMuted)
                            Column {
                                Text("Smart TV Cast & Wi-Fi LAN", color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    text = if (uiState.lanPaired) "Terhubung ke ${uiState.lanDesktopName}" else "Opsional — khusus Cast Chromecast/DLNA TV",
                                    color = NessColors.TextMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                        Text(if (showLanSection) "Tutup" else "Buka", color = NessColors.TextMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }

                    AnimatedVisibility(visible = showLanSection) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (uiState.lanPaired) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(onClick = { vm.importPlaylistsFromLanDesktop() }, modifier = Modifier.weight(1f), shape = CircleShape) {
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
                                            Text("Pilih", color = NessColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.Bold)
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
                            }
                        }
                    }
                }
            }
        }

        item {
            Box(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                Text("NESS Music Mobile v${BuildConfig.VERSION_NAME} · ${uiState.thisDeviceName}", color = NessColors.TextDim, fontSize = 12.sp)
            }
        }
    }

    if (showRenameDeviceDialog) {
        AlertDialog(
            onDismissRequest = { showRenameDeviceDialog = false },
            containerColor = NessColors.SurfaceRaised,
            title = { Text("Nama Perangkat Ini", color = NessColors.TextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                OutlinedTextField(
                    value = deviceNameDraft,
                    onValueChange = { deviceNameDraft = it },
                    singleLine = true,
                    placeholder = { Text("Contoh: HP Utama Fais") },
                    shape = RoundedCornerShape(12.dp)
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        vm.updateThisDeviceName(deviceNameDraft)
                        showRenameDeviceDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                ) {
                    Text("Simpan")
                }
            },
            dismissButton = {
                TextButton(onClick = { showRenameDeviceDialog = false }) {
                    Text("Batal", color = NessColors.TextMuted)
                }
            }
        )
    }
}

/**
 * OriginOS 7 Glass Texture & Audio Studio Shortcut Card (Stateless & visually audited).
 */
@Composable
fun OriginGlassAppearanceCard(
    glassPreset: OriginGlassPreset,
    accentRim: Color = NessColors.Emerald,
    audioStudioActive: Boolean = false,
    onSelectGlassPreset: (OriginGlassPreset) -> Unit = {},
    onOpenAudioStudio: () -> Unit = {}
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .originGlassSurface(
                shape = RoundedCornerShape(22.dp),
                tintColor = NessColors.Surface,
                accentColor = accentRim
            )
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = "Gaya Kaca OriginOS 7",
                color = NessColors.TextPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = "${glassPreset.label} · ${glassPreset.subtitle}",
                color = NessColors.TextMuted,
                fontSize = 12.5.sp
            )
        }

        SlidingGlassSegmentedControl(
            options = OriginGlassPreset.entries.map { it to it.label },
            selected = glassPreset,
            onSelect = onSelectGlassPreset,
            modifier = Modifier.fillMaxWidth(),
            height = 38.dp,
            accentRim = accentRim
        )

        OutlinedButton(
            onClick = onOpenAudioStudio,
            modifier = Modifier.fillMaxWidth(),
            shape = CircleShape,
            border = BorderStroke(0.9.dp, if (audioStudioActive) NessColors.Emerald else NessColors.BorderStrong)
        ) {
            Text(
                text = if (audioStudioActive) "Studio Audio & Equalizer 5-Band (Aktif)" else "Buka Studio Audio & Equalizer 5-Band",
                color = if (audioStudioActive) NessColors.Emerald else NessColors.TextPrimary,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

/**
 * OriginOS 7 1-Click In-App Auto-Updater Card (Stateless & visually audited):
 * Always displays current version + "Cek Pembaruan", live streaming download progress,
 * and automatic Android PackageInstaller trigger without browser redirects or uninstalling.
 */
@Composable
fun OriginAppUpdateCard(
    currentVersion: String,
    availableUpdate: io.github.ness.mobile.data.AppUpdateInfo?,
    checkingUpdate: Boolean,
    downloadingUpdate: Boolean,
    downloadPct: Int,
    downloadedMb: Double,
    readyApkExists: Boolean,
    statusText: String,
    accentRim: Color = NessColors.Emerald,
    onCheckUpdate: () -> Unit = {},
    onStartOrInstall: () -> Unit = {},
    onCancelDownload: () -> Unit = {}
) {
    val hasUpdate = availableUpdate != null
    val cardAccent = if (hasUpdate) NessColors.Emerald else accentRim

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .originGlassSurface(
                shape = RoundedCornerShape(22.dp),
                tintColor = if (hasUpdate) Color(0xFF0A241D) else NessColors.Surface,
                accentColor = cardAccent
            )
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (hasUpdate) NessColors.Emerald.copy(alpha = 0.20f) else Color.White.copy(alpha = 0.08f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.SystemUpdate,
                    contentDescription = null,
                    tint = if (hasUpdate) NessColors.Emerald else NessColors.TextPrimary,
                    modifier = Modifier.size(21.dp)
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Pembaruan Aplikasi",
                    color = NessColors.TextPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = statusText,
                    color = if (hasUpdate) NessColors.Emerald else NessColors.TextMuted,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Box(
                modifier = Modifier
                    .originGlassSurface(
                        shape = CircleShape,
                        tintColor = NessColors.SurfaceRaised,
                        accentColor = cardAccent
                    )
                    .padding(horizontal = 10.dp, vertical = 4.dp)
            ) {
                Text(
                    text = "v$currentVersion",
                    color = NessColors.TextPrimary,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        if (availableUpdate != null && availableUpdate.releaseNotes.isNotBlank() && !downloadingUpdate) {
            Text(
                text = availableUpdate.releaseNotes,
                color = NessColors.TextSecondary,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }

        when {
            downloadingUpdate && availableUpdate != null -> {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    LinearProgressIndicator(
                        progress = { (downloadPct / 100f).coerceIn(0.02f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
                        color = NessColors.Emerald,
                        trackColor = Color.White.copy(alpha = 0.14f)
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "${String.format("%.1f", downloadedMb)} / ${String.format("%.1f", availableUpdate.sizeMb)} MB ($downloadPct%)",
                            color = NessColors.TextSecondary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                        OutlinedButton(
                            onClick = onCancelDownload,
                            shape = CircleShape,
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                            border = BorderStroke(0.8.dp, NessColors.BorderStrong)
                        ) {
                            Text("Batal", color = NessColors.TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
            availableUpdate != null -> {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = onStartOrInstall,
                        modifier = Modifier.weight(1f).height(44.dp),
                        shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NessColors.Emerald,
                            contentColor = NessColors.AccentInk
                        )
                    ) {
                        Text(
                            text = if (readyApkExists) "Pasang v${availableUpdate.latestVersion} Sekarang" else "Update Otomatis (v${availableUpdate.latestVersion})",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    OutlinedButton(
                        onClick = onCheckUpdate,
                        enabled = !checkingUpdate,
                        modifier = Modifier.height(44.dp),
                        shape = CircleShape,
                        contentPadding = PaddingValues(horizontal = 14.dp),
                        border = BorderStroke(0.9.dp, NessColors.BorderStrong)
                    ) {
                        if (checkingUpdate) {
                            CircularProgressIndicator(modifier = Modifier.size(15.dp), strokeWidth = 2.dp, color = NessColors.TextPrimary)
                        } else {
                            Icon(Icons.Rounded.Refresh, contentDescription = "Cek Ulang", tint = NessColors.TextPrimary, modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
            else -> {
                OutlinedButton(
                    onClick = onCheckUpdate,
                    enabled = !checkingUpdate,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    shape = CircleShape,
                    border = BorderStroke(0.9.dp, NessColors.BorderStrong)
                ) {
                    if (checkingUpdate) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = NessColors.TextPrimary)
                        Spacer(Modifier.width(8.dp))
                        Text("Memeriksa GitHub...", color = NessColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    } else {
                        Icon(Icons.Rounded.Refresh, contentDescription = null, tint = NessColors.TextPrimary, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Cek Pembaruan", color = NessColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}
