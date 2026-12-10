package io.github.ness.mobile.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.PlaylistPlay
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Cast
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.DownloadDone
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.LibraryMusic
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.PersonSearch
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material.icons.rounded.SpeakerGroup
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.liquidGlass
import io.github.ness.mobile.ui.components.rememberDynamicAuraColors
import io.github.ness.mobile.ui.theme.NessColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainShell(
    uiState: NessUiState,
    vm: NessViewModel
) {
    val hazeState = remember { HazeState() }
    val activeArtUrl = vm.resolveArtworkUrl(uiState.currentTrack?.thumbnail)
    val aura = rememberDynamicAuraColors(activeArtUrl)
    val bottomInsetDp = if (uiState.currentTrack != null) 184 else 98

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(NessColors.Background)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .hazeSource(state = hazeState)
        ) {
            AnimatedContent(
                targetState = uiState.activeTab,
                transitionSpec = {
                    val dir = if (targetState.ordinal >= initialState.ordinal) 1 else -1
                    (fadeIn(tween(220, easing = FastOutSlowInEasing)) +
                        slideInHorizontally(tween(220, easing = FastOutSlowInEasing)) { dir * 28 })
                        .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -dir * 20 })
                },
                label = "main_tab_switch"
            ) { tab ->
                when (tab) {
                    MainTab.HOME -> HomeTabScreen(uiState, vm, bottomInsetDp)
                    MainTab.SEARCH -> SearchTabScreen(uiState, vm, bottomInsetDp)
                    MainTab.LIBRARY -> LibraryTabScreen(uiState, vm, bottomInsetDp)
                    MainTab.ACCOUNT -> AccountTabScreen(uiState, vm, bottomInsetDp)
                }
            }
        }

        // Floating Liquid Glass Chrome Stack (Mini-Player + Spotify-Connect Green Bar + Floating Nav Bar)
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            AnimatedVisibility(
                visible = uiState.currentTrack != null,
                enter = slideInVertically(spring(dampingRatio = 0.82f, stiffness = Spring.StiffnessMediumLow)) { it } + fadeIn(tween(200)),
                exit = slideOutVertically { it } + fadeOut(tween(160))
            ) {
                LiquidGlassMiniPlayer(
                    uiState = uiState,
                    aura = aura,
                    artUrl = activeArtUrl,
                    hazeState = hazeState,
                    onExpand = { vm.setPlayerExpanded(true) },
                    onOpenDevices = { vm.openDeviceSheet(true) },
                    onTogglePlay = { vm.togglePlay() },
                    onNext = { vm.nextTrack() }
                )
            }

            LiquidGlassBottomNavBar(
                activeTab = uiState.activeTab,
                cloudOnline = uiState.cloudRealtimeConnected,
                hazeState = hazeState,
                onSelect = { vm.selectTab(it) }
            )
        }

        // Full-Screen Dynamic Aura Morphing Player Overlay
        AnimatedVisibility(
            visible = uiState.playerExpanded,
            enter = slideInVertically(
                initialOffsetY = { it },
                animationSpec = spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow)
            ) + fadeIn(tween(200)),
            exit = slideOutVertically(
                targetOffsetY = { it },
                animationSpec = tween(230, easing = FastOutSlowInEasing)
            ) + fadeOut(tween(170))
        ) {
            FullPlayerOverlay(
                uiState = uiState,
                aura = aura,
                artUrl = activeArtUrl,
                vm = vm,
                onCollapse = { vm.setPlayerExpanded(false) }
            )
        }

        // Spotify-Connect Multi-Device Switcher Bottom Sheet
        if (uiState.deviceSheetOpen) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openDeviceSheet(false) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                SpotifyConnectDeviceSheet(uiState, vm)
            }
        }

        // Quick Audio FX & Sleep Timer Sheet
        if (uiState.fxSheetOpen) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openFxSheet(false) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                QuickAudioFxSheet(uiState, vm)
            }
        }

        // Rich Track Context Menu Sheet (`⋮` on any song!)
        val ctxTrack = uiState.contextMenuTrack
        if (ctxTrack != null) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openTrackContextMenu(null) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                TrackContextMenuSheet(track = ctxTrack, uiState = uiState, vm = vm)
            }
        }

        // Add-to-Playlist Picker Sheet
        val pendingTrack = uiState.addToPlaylistTrack
        if (pendingTrack != null) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openAddToPlaylistSheet(null) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text("Simpan ke Playlist", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = NessColors.TextPrimary)
                    Text("${pendingTrack.title} · ${pendingTrack.artist}", fontSize = 13.sp, color = NessColors.TextMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)

                    if (uiState.playlists.isEmpty()) {
                        OutlinedButton(
                            onClick = { vm.createPlaylist("Favorit Saya", pendingTrack) },
                            modifier = Modifier.fillMaxWidth(),
                            shape = CircleShape
                        ) {
                            Text("Buat Playlist \"Favorit Saya\" & Simpan", color = NessColors.TextPrimary)
                        }
                    } else {
                        uiState.playlists.forEach { pl ->
                            Surface(
                                onClick = { vm.addTrackToPlaylist(pl.id, pendingTrack) },
                                shape = RoundedCornerShape(14.dp),
                                color = NessColors.SurfaceRaised,
                                border = BorderStroke(0.6.dp, NessColors.Border)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                ) {
                                    CrossfadeCoverArt(
                                        url = vm.resolveArtworkUrl(pl.cover.ifBlank { pl.tracks.firstOrNull()?.thumbnail }),
                                        modifier = Modifier.size(40.dp),
                                        shape = RoundedCornerShape(8.dp),
                                        iconSize = 16.dp
                                    )
                                    Column(Modifier.weight(1f)) {
                                        Text(pl.name, color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                                        Text("${pl.tracks.size} lagu", color = NessColors.TextMuted, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                }
            }
        }

        // Top Floating Glass Toast
        AnimatedVisibility(
            visible = !uiState.toastMessage.isNullOrBlank(),
            enter = fadeIn(tween(180)) + slideInVertically { -24 },
            exit = fadeOut(tween(160)) + slideOutVertically { -24 },
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(top = 56.dp, start = 20.dp, end = 20.dp)
        ) {
            Box(
                modifier = Modifier
                    .liquidGlass(hazeState, shape = CircleShape, tintAlpha = 0.78f, blurRadius = 18.dp)
                    .padding(horizontal = 18.dp, vertical = 10.dp)
            ) {
                Text(
                    text = uiState.toastMessage.orEmpty(),
                    color = NessColors.TextPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun TrackContextMenuSheet(
    track: CanonicalTrack,
    uiState: NessUiState,
    vm: NessViewModel
) {
    val isLiked = uiState.isTrackLiked(track)
    val isDownloaded = uiState.isTrackDownloaded(track)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            CrossfadeCoverArt(
                url = vm.resolveArtworkUrl(track.thumbnail),
                modifier = Modifier.size(52.dp),
                shape = RoundedCornerShape(12.dp),
                iconSize = 20.dp
            )
            Column(Modifier.weight(1f)) {
                Text(track.title, color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(track.artist, color = NessColors.TextMuted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        HorizontalDivider(color = NessColors.Border)

        ContextMenuRow(
            icon = Icons.AutoMirrored.Rounded.PlaylistPlay,
            label = "Putar Berikutnya",
            onClick = { vm.playNextInQueue(track) }
        )
        ContextMenuRow(
            icon = Icons.Rounded.Add,
            label = "Tambahkan ke Antrean",
            onClick = { vm.enqueueTrack(track) }
        )
        ContextMenuRow(
            icon = if (isLiked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
            label = if (isLiked) "Hapus dari Lagu Disukai" else "Simpan ke Lagu Disukai",
            tint = if (isLiked) NessColors.HeartPink else NessColors.TextPrimary,
            onClick = { vm.toggleLikeTrack(track) }
        )
        ContextMenuRow(
            icon = Icons.AutoMirrored.Rounded.PlaylistAdd,
            label = "Simpan ke Playlist...",
            onClick = { vm.openAddToPlaylistSheet(track) }
        )
        ContextMenuRow(
            icon = if (isDownloaded) Icons.Rounded.DownloadDone else Icons.Rounded.Download,
            label = if (isDownloaded) "Hapus Unduhan Offline" else "Unduh untuk Mode Offline",
            tint = if (isDownloaded) NessColors.Emerald else NessColors.TextPrimary,
            onClick = { vm.toggleDownloadTrack(track) }
        )
        ContextMenuRow(
            icon = Icons.Rounded.Radio,
            label = "Mulai Radio Lagu Ini",
            onClick = { vm.startTrackRadio(track) }
        )
        if (track.artist.isNotBlank()) {
            ContextMenuRow(
                icon = Icons.Rounded.PersonSearch,
                label = "Lihat Lagu ${track.artist}",
                onClick = {
                    vm.openTrackContextMenu(null)
                    vm.setPlayerExpanded(false)
                    vm.runSearch(track.artist)
                }
            )
        }
        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun ContextMenuRow(
    icon: ImageVector,
    label: String,
    tint: Color = NessColors.TextPrimary,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
        Text(label, color = tint, fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun LiquidGlassMiniPlayer(
    uiState: NessUiState,
    aura: AuraPaletteColors,
    artUrl: String?,
    hazeState: HazeState,
    onExpand: () -> Unit,
    onOpenDevices: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit
) {
    val track = uiState.currentTrack ?: return
    val progress = if (uiState.durationMs > 0L) {
        (uiState.positionMs.toFloat() / uiState.durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f
    var dragAccum by remember { mutableFloatStateOf(0f) }
    val isRemotePlaying = uiState.outputMode != ActiveOutputMode.LOCAL_PHONE

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .liquidGlass(
                hazeState = hazeState,
                shape = RoundedCornerShape(20.dp),
                tintColor = aura.secondary,
                tintAlpha = 0.58f,
                blurRadius = 26.dp
            )
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragStart = { dragAccum = 0f },
                    onVerticalDrag = { _, delta ->
                        dragAccum += delta
                        if (dragAccum < -38f) {
                            dragAccum = 0f
                            onExpand()
                        }
                    }
                )
            }
            .clickable { onExpand() }
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(11.dp)
            ) {
                CrossfadeCoverArt(
                    url = artUrl,
                    modifier = Modifier.size(46.dp),
                    shape = RoundedCornerShape(11.dp),
                    iconSize = 20.dp
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = track.title,
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = track.artist,
                        color = Color.White.copy(alpha = 0.74f),
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                BouncyIconButton(
                    icon = Icons.Rounded.SpeakerGroup,
                    contentDescription = "Perangkat Connect",
                    onClick = onOpenDevices,
                    tint = if (isRemotePlaying) NessColors.Emerald else Color.White.copy(alpha = 0.80f),
                    size = 36.dp,
                    iconSize = 19.dp
                )
                if (uiState.isBuffering) {
                    CircularProgressIndicator(
                        color = Color.White,
                        strokeWidth = 2.dp,
                        modifier = Modifier.padding(horizontal = 6.dp).size(22.dp)
                    )
                } else {
                    BouncyIconButton(
                        icon = if (uiState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Putar atau jeda",
                        onClick = onTogglePlay,
                        tint = Color.White,
                        size = 40.dp,
                        iconSize = 28.dp,
                        haptic = true
                    )
                }
                BouncyIconButton(
                    icon = Icons.Rounded.SkipNext,
                    contentDescription = "Lagu berikutnya",
                    onClick = onNext,
                    tint = Color.White.copy(alpha = 0.88f),
                    size = 36.dp,
                    iconSize = 24.dp,
                    haptic = true
                )
            }

            // Iconic Spotify-Connect Emerald Banner when controlling another device!
            if (isRemotePlaying) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(NessColors.Emerald.copy(alpha = 0.22f))
                        .clickable { onOpenDevices() }
                        .padding(horizontal = 12.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(Icons.Rounded.SpeakerGroup, contentDescription = null, tint = NessColors.Emerald, modifier = Modifier.size(13.dp))
                    Text(
                        text = "Memutar di ${uiState.activeDeviceLabel} · Ketuk untuk ganti perangkat",
                        color = NessColors.Emerald,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier.fillMaxWidth().height(2.2.dp),
                color = if (isRemotePlaying) NessColors.Emerald else Color.White,
                trackColor = Color.White.copy(alpha = 0.16f)
            )
        }
    }
}

@Composable
private fun LiquidGlassBottomNavBar(
    activeTab: MainTab,
    cloudOnline: Boolean,
    hazeState: HazeState,
    onSelect: (MainTab) -> Unit
) {
    val items = listOf(
        Triple(MainTab.HOME, "Beranda", Icons.Rounded.Home),
        Triple(MainTab.SEARCH, "Cari", Icons.Rounded.Search),
        Triple(MainTab.LIBRARY, "Pustaka", Icons.Rounded.LibraryMusic),
        Triple(MainTab.ACCOUNT, "Akun", Icons.Rounded.Person)
    )
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .liquidGlass(
                hazeState = hazeState,
                shape = CircleShape,
                tintColor = Color(0xFF101016),
                tintAlpha = 0.68f,
                blurRadius = 28.dp
            )
            .padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically
    ) {
        items.forEach { (tab, label, icon) ->
            val selected = activeTab == tab
            Box(
                modifier = Modifier
                    .weight(1f)
                    .clip(CircleShape)
                    .background(if (selected) Color.White.copy(alpha = 0.16f) else Color.Transparent)
                    .clickable { onSelect(tab) }
                    .padding(vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    Box {
                        Icon(
                            imageVector = icon,
                            contentDescription = label,
                            tint = if (selected) Color.White else NessColors.TextMuted,
                            modifier = Modifier.size(22.dp)
                        )
                        if (tab == MainTab.ACCOUNT && cloudOnline) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(NessColors.Emerald)
                            )
                        }
                    }
                    Text(
                        text = label,
                        color = if (selected) Color.White else NessColors.TextMuted,
                        fontSize = 11.sp,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium
                    )
                }
            }
        }
    }
}

@Composable
private fun SpotifyConnectDeviceSheet(uiState: NessUiState, vm: NessViewModel) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Hubungkan ke Perangkat", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = NessColors.TextPrimary)
            if (uiState.lanPaired) {
                OutlinedButton(
                    onClick = { vm.scanSmartTvs() },
                    enabled = !uiState.scanningTvs,
                    shape = CircleShape,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                ) {
                    Text(if (uiState.scanningTvs) "Memindai..." else "Pindai TV", fontSize = 12.sp, color = NessColors.TextPrimary)
                }
            }
        }
        Text(
            text = "Hanya 1 perangkat yang mengeluarkan suara — perangkat lain di akun yang sama otomatis menjadi pengendali.",
            color = NessColors.TextMuted,
            fontSize = 12.sp
        )

        ConnectDeviceRow(
            icon = Icons.Rounded.Smartphone,
            title = "${uiState.thisDeviceName} (HP Ini)",
            subtitle = "Speaker / Headset Bluetooth HP ini",
            active = uiState.outputMode == ActiveOutputMode.LOCAL_PHONE,
            badge = "Putar di Sini",
            onClick = { vm.switchToThisPhone() }
        )

        val otherCloudDevices = uiState.onlineCloudDevices.filterNot { it.isSelf }
        if (otherCloudDevices.isNotEmpty()) {
            Text("Perangkat Akun ${uiState.cloudUser?.displayName.orEmpty()} (Online)", color = NessColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 4.dp))
            otherCloudDevices.forEach { dev ->
                val isActive = uiState.outputMode == ActiveOutputMode.CLOUD_REMOTE && uiState.cloudActiveDeviceId == dev.deviceId
                ConnectDeviceRow(
                    icon = if (dev.deviceType == "desktop") Icons.Rounded.Computer else Icons.Rounded.Smartphone,
                    title = dev.deviceName,
                    subtitle = "Terhubung lewat Akun NESS (4G / Wi-Fi)",
                    active = isActive,
                    badge = "Pindahkan",
                    onClick = { vm.transferToCloudDevice(dev) }
                )
            }
        } else if (uiState.cloudUser == null) {
            Surface(
                onClick = {
                    vm.openDeviceSheet(false)
                    vm.selectTab(MainTab.ACCOUNT)
                },
                shape = RoundedCornerShape(14.dp),
                color = NessColors.SurfaceRaised,
                border = BorderStroke(0.8.dp, NessColors.Border)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.Rounded.CloudDone, contentDescription = null, tint = NessColors.Emerald)
                    Column(Modifier.weight(1f)) {
                        Text("Masuk Akun NESS", color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                        Text("Pakai 1 akun di semua HP & PC untuk mengendalikan pemutaran antar perangkat", color = NessColors.TextMuted, fontSize = 12.sp)
                    }
                }
            }
        } else {
            Text(
                text = "Buka NESS di HP lain atau Laptop PC dengan akun ${uiState.cloudUser.email} agar langsung muncul di daftar ini.",
                color = NessColors.TextMuted,
                fontSize = 12.sp
            )
        }

        if (uiState.lanPaired) {
            HorizontalDivider(color = NessColors.Border, modifier = Modifier.padding(vertical = 2.dp))
            ConnectDeviceRow(
                icon = Icons.Rounded.Computer,
                title = "${uiState.lanDesktopName} (LAN)",
                subtitle = "Speaker / Bluetooth PC lokal",
                active = uiState.outputMode == ActiveOutputMode.LAN_DESKTOP,
                badge = "Kontrol",
                onClick = { vm.switchToLanDesktopOrTv("desktop") }
            )
            uiState.discoveredTvs.forEach { tv ->
                val activeTv = uiState.outputMode == ActiveOutputMode.LAN_CAST && uiState.lanSnapshot?.castDevice?.id == tv.id
                ConnectDeviceRow(
                    icon = Icons.Rounded.Cast,
                    title = tv.name,
                    subtitle = "Smart TV · ${tv.protocol.uppercase()}",
                    active = activeTv,
                    badge = "Cast",
                    onClick = { vm.switchToLanDesktopOrTv("cast", tv) }
                )
            }
        }
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
private fun QuickAudioFxSheet(uiState: NessUiState, vm: NessViewModel) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Efek Audio & Sleep Timer", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = NessColors.TextPrimary)
        AudioFxPreset.entries.forEach { preset ->
            val selected = uiState.audioFx == preset
            Surface(
                onClick = { vm.setAudioFx(preset) },
                shape = RoundedCornerShape(14.dp),
                color = if (selected) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                border = BorderStroke(0.8.dp, if (selected) NessColors.Emerald else NessColors.Border)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(preset.label, color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Text(preset.subtitle, color = NessColors.TextMuted, fontSize = 12.sp)
                    }
                    if (selected) Text("Aktif", color = NessColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
        HorizontalDivider(color = NessColors.Border)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(null to "Timer Mati", 15 to "15m", 30 to "30m", 60 to "60m").forEach { (m, label) ->
                val active = (m == null && uiState.sleepTimerRemainingMin == null) || (m != null && uiState.sleepTimerRemainingMin == m)
                Surface(
                    onClick = { vm.setSleepTimer(m) },
                    modifier = Modifier.weight(1f),
                    shape = CircleShape,
                    color = if (active) NessColors.AccentWhite else NessColors.SurfaceRaised
                ) {
                    Box(Modifier.padding(vertical = 10.dp), contentAlignment = Alignment.Center) {
                        Text(label, color = if (active) NessColors.AccentInk else NessColors.TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
private fun ConnectDeviceRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    active: Boolean,
    badge: String,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(16.dp),
        color = if (active) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
        border = BorderStroke(0.9.dp, if (active) NessColors.Emerald.copy(alpha = 0.6f) else NessColors.Border)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(if (active) NessColors.Emerald.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.08f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = null, tint = if (active) NessColors.Emerald else Color.White, modifier = Modifier.size(21.dp))
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(title, color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, color = NessColors.TextMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(4.dp))
            Text(
                text = if (active) "Aktif" else badge,
                color = if (active) NessColors.Emerald else NessColors.TextMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}
