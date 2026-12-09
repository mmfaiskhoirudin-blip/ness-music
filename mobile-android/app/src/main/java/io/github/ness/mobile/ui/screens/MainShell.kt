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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Cast
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.LibraryMusic
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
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
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.ConnectionStatus
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.formatTimeSec
import io.github.ness.mobile.ui.theme.NessColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainShell(
    uiState: NessUiState,
    vm: NessViewModel
) {
    val snap = uiState.snapshot
    val isPhoneOwner = snap?.isOwnedByThisPhone(uiState.selfClientId) == true
    val deviceLabel = when {
        snap?.activeTarget == "cast" && snap.castDevice != null -> "TV: ${snap.castDevice.name}"
        isPhoneOwner -> "HP Ini (Audio)"
        snap?.activeTarget == "phone" -> "HP: ${snap.audioOwnerClientName.ifBlank { "Remote" }}"
        else -> snap?.desktopName ?: "NESS Desktop"
    }

    Box(modifier = Modifier.fillMaxSize().background(NessColors.Background)) {
        Scaffold(
            containerColor = NessColors.Background,
            topBar = {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        val dotColor = when (uiState.connectionStatus) {
                            ConnectionStatus.LIVE -> NessColors.Emerald
                            ConnectionStatus.CONNECTING, ConnectionStatus.RECONNECTING -> Color(0xFFFBBF24)
                            else -> NessColors.Danger
                        }
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(dotColor)
                        )
                        Text(
                            text = "NESS",
                            color = NessColors.TextPrimary,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.2).sp
                        )
                    }
                    DeviceStatusPill(
                        activeTarget = snap?.activeTarget ?: "desktop",
                        label = deviceLabel,
                        onClick = { vm.openDeviceSheet(true) }
                    )
                }
            },
            bottomBar = {
                Column(modifier = Modifier.background(NessColors.Background)) {
                    // Floating translucent Mini-Player (tap or swipe up to smoothly open Full Player!)
                    if (snap?.track != null) {
                        MiniPlayerBar(
                            uiState = uiState,
                            artUrl = vm.artUrl(snap.track.thumbnail),
                            onExpand = { vm.setPlayerExpanded(true) },
                            onTogglePlay = { vm.togglePlay() }
                        )
                    }
                    HorizontalDivider(color = NessColors.Border, thickness = 0.5.dp)
                    NavigationBar(
                        containerColor = NessColors.Background.copy(alpha = 0.96f),
                        tonalElevation = 0.dp
                    ) {
                        val navItems = listOf(
                            Triple(MainTab.QUEUE, "Antrean", Icons.AutoMirrored.Rounded.QueueMusic),
                            Triple(MainTab.LIBRARY, "Pustaka", Icons.Rounded.LibraryMusic),
                            Triple(MainTab.SEARCH, "Cari", Icons.Rounded.Search)
                        )
                        navItems.forEach { (tab, title, icon) ->
                            val selected = uiState.activeTab == tab
                            NavigationBarItem(
                                selected = selected,
                                onClick = { vm.selectTab(tab) },
                                icon = { Icon(icon, contentDescription = title) },
                                label = { Text(title, fontSize = 11.sp, fontWeight = FontWeight.SemiBold) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = NessColors.AccentWhite,
                                    selectedTextColor = NessColors.AccentWhite,
                                    unselectedIconColor = NessColors.TextMuted,
                                    unselectedTextColor = NessColors.TextMuted,
                                    indicatorColor = NessColors.SurfaceRaised
                                )
                            )
                        }
                    }
                }
            }
        ) { innerPadding ->
            // Smooth directional slide + fade between primary tabs
            AnimatedContent(
                targetState = uiState.activeTab,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                transitionSpec = {
                    val dir = if (targetState.ordinal >= initialState.ordinal) 1 else -1
                    (fadeIn(tween(240, easing = FastOutSlowInEasing)) +
                        slideInHorizontally(tween(240, easing = FastOutSlowInEasing)) { dir * 32 })
                        .togetherWith(
                            fadeOut(tween(160)) +
                                slideOutHorizontally(tween(160)) { -dir * 24 }
                        )
                },
                label = "main_tab_transition"
            ) { tab ->
                when (tab) {
                    MainTab.QUEUE -> QueueTabScreen(uiState, vm)
                    MainTab.LIBRARY -> LibraryTabScreen(uiState, vm)
                    MainTab.SEARCH -> SearchTabScreen(uiState, vm)
                }
            }
        }

        // Smooth Spring-Animated Full-Screen Now Playing & Lyrics Overlay
        AnimatedVisibility(
            visible = uiState.playerExpanded,
            enter = slideInVertically(
                initialOffsetY = { it },
                animationSpec = spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow)
            ) + fadeIn(tween(200)),
            exit = slideOutVertically(
                targetOffsetY = { it },
                animationSpec = tween(240, easing = FastOutSlowInEasing)
            ) + fadeOut(tween(180))
        ) {
            FullPlayerOverlay(
                uiState = uiState,
                artUrl = vm.artUrl(snap?.track?.thumbnail),
                deviceLabel = deviceLabel,
                onCollapse = { vm.setPlayerExpanded(false) },
                onOpenDevices = { vm.openDeviceSheet(true) },
                onToggleLyrics = { vm.setPlayerShowLyrics(it) },
                onTogglePlay = { vm.togglePlay() },
                onPrev = { vm.prevTrack() },
                onNext = { vm.nextTrack() },
                onToggleShuffle = { vm.toggleShuffle() },
                onCycleRepeat = { vm.cycleRepeat() },
                onToggleLike = { vm.toggleLike() },
                onSeekSec = { vm.seekToSec(it) },
                onVolumeChange = { vm.setVolume(it) },
                onToggleMute = { vm.toggleMute() }
            )
        }

        // Exclusive Device Switcher ModalBottomSheet (PC | HP Ini Media3 | Smart TV)
        if (uiState.deviceSheetOpen) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openDeviceSheet(false) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                DeviceSwitcherSheetContent(uiState, vm)
            }
        }

        // Subtle floating top Toast (never overlaps bottom sheet or mini-player!)
        AnimatedVisibility(
            visible = !uiState.toastMessage.isNullOrBlank(),
            enter = fadeIn(tween(180)) + slideInVertically { -24 },
            exit = fadeOut(tween(160)) + slideOutVertically { -24 },
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(top = 56.dp, start = 20.dp, end = 20.dp)
        ) {
            Surface(
                shape = CircleShape,
                color = NessColors.SurfaceRaised.copy(alpha = 0.96f),
                border = BorderStroke(1.dp, NessColors.BorderStrong)
            ) {
                Text(
                    text = uiState.toastMessage.orEmpty(),
                    color = NessColors.TextPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                )
            }
        }
    }
}

@Composable
private fun MiniPlayerBar(
    uiState: NessUiState,
    artUrl: String?,
    onExpand: () -> Unit,
    onTogglePlay: () -> Unit
) {
    val snap = uiState.snapshot ?: return
    val track = snap.track ?: return
    val progress = if (snap.durationMs > 0L) {
        (uiState.livePositionMs.toFloat() / snap.durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f
    var dragAccum by remember { mutableFloatStateOf(0f) }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(16.dp))
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragStart = { dragAccum = 0f },
                    onVerticalDrag = { _, delta ->
                        dragAccum += delta
                        if (dragAccum < -42f) {
                            dragAccum = 0f
                            onExpand()
                        }
                    }
                )
            }
            .clickable { onExpand() },
        shape = RoundedCornerShape(16.dp),
        color = NessColors.SurfaceRaised,
        border = BorderStroke(1.dp, NessColors.Border)
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CrossfadeCoverArt(
                    url = artUrl,
                    modifier = Modifier.size(46.dp),
                    shape = RoundedCornerShape(10.dp),
                    iconSize = 20.dp
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = track.title,
                        color = NessColors.TextPrimary,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = track.artist,
                        color = NessColors.TextMuted,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                BouncyIconButton(
                    icon = if (snap.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                    contentDescription = "Putar atau jeda",
                    onClick = onTogglePlay,
                    size = 44.dp,
                    iconSize = 28.dp,
                    haptic = true
                )
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.5.dp),
                color = NessColors.AccentWhite,
                trackColor = Color.White.copy(alpha = 0.12f)
            )
        }
    }
}

@Composable
private fun QueueTabScreen(uiState: NessUiState, vm: NessViewModel) {
    val snap = uiState.snapshot
    val queue = snap?.queue.orEmpty()
    val curIdx = snap?.queueIndex ?: 0

    Column(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Antrean", color = NessColors.TextPrimary, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text("${queue.size} lagu", color = NessColors.TextMuted, fontSize = 13.sp)
        }

        if (queue.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    text = "Antrean kosong. Putar lagu dari tab Pustaka atau Cari.",
                    color = NessColors.TextMuted,
                    fontSize = 14.sp
                )
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                itemsIndexed(queue, key = { idx, tr -> "${tr.queueIndex}_${tr.canonicalId}_$idx" }) { _, tr ->
                    val isCurrent = tr.queueIndex == curIdx
                    Surface(
                        onClick = { vm.playQueueIndex(tr.queueIndex, tr.title) },
                        shape = RoundedCornerShape(12.dp),
                        color = if (isCurrent) Color.White.copy(alpha = 0.08f) else Color.Transparent,
                        border = if (isCurrent) BorderStroke(1.dp, NessColors.Border) else null
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            CrossfadeCoverArt(
                                url = vm.artUrl(tr.thumbnail),
                                modifier = Modifier.size(46.dp),
                                shape = RoundedCornerShape(8.dp),
                                iconSize = 18.dp
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = tr.title,
                                    color = if (isCurrent) NessColors.Emerald else NessColors.TextPrimary,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = tr.artist,
                                    color = NessColors.TextMuted,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LibraryTabScreen(uiState: NessUiState, vm: NessViewModel) {
    AnimatedContent(
        targetState = uiState.openPlaylist,
        transitionSpec = {
            if (targetState != null) {
                (fadeIn(tween(240, easing = FastOutSlowInEasing)) + slideInHorizontally(tween(240)) { it / 5 })
                    .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -it / 8 })
            } else {
                (fadeIn(tween(240, easing = FastOutSlowInEasing)) + slideInHorizontally(tween(240)) { -it / 5 })
                    .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { it / 8 })
            }
        },
        label = "library_detail_slide"
    ) { openPl ->
        if (openPl == null) {
            Column(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Playlist PC", color = NessColors.TextPrimary, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                    Text("${uiState.playlists.size} playlist", color = NessColors.TextMuted, fontSize = 13.sp)
                }
                when {
                    uiState.loadingPlaylists -> {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = NessColors.AccentWhite, strokeWidth = 2.dp)
                        }
                    }
                    uiState.playlists.isEmpty() -> {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text("Belum ada playlist tersinkron dari PC.", color = NessColors.TextMuted, fontSize = 14.sp)
                                OutlinedButton(onClick = { vm.refreshPlaylists() }) {
                                    Text("Muat Ulang", color = NessColors.TextPrimary)
                                }
                            }
                        }
                    }
                    else -> {
                        LazyColumn(
                            contentPadding = PaddingValues(bottom = 16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            itemsIndexed(uiState.playlists, key = { _, p -> p.id }) { _, pl ->
                                Surface(
                                    onClick = { vm.openPlaylist(pl) },
                                    shape = RoundedCornerShape(14.dp),
                                    color = NessColors.Surface,
                                    border = BorderStroke(1.dp, NessColors.Border)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                                    ) {
                                        CrossfadeCoverArt(
                                            url = vm.artUrl(pl.cover),
                                            modifier = Modifier.size(54.dp),
                                            shape = RoundedCornerShape(10.dp),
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
                                            Text(
                                                text = "${pl.trackCount} lagu",
                                                color = NessColors.TextMuted,
                                                fontSize = 13.sp
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            Column(modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    BouncyIconButton(
                        icon = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "Kembali ke daftar playlist",
                        onClick = { vm.closePlaylistDetail() },
                        size = 42.dp,
                        iconSize = 22.dp
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = openPl.name,
                            color = NessColors.TextPrimary,
                            fontSize = 19.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text("${openPl.tracks.size} lagu", color = NessColors.TextMuted, fontSize = 12.sp)
                    }
                }
                LazyColumn(
                    contentPadding = PaddingValues(bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    itemsIndexed(openPl.tracks, key = { i, t -> "${t.canonicalId}_$i" }) { idx, tr ->
                        Surface(
                            onClick = { vm.playPlaylistTrack(openPl.id, idx, tr.title) },
                            shape = RoundedCornerShape(12.dp),
                            color = Color.Transparent
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                CrossfadeCoverArt(
                                    url = vm.artUrl(tr.thumbnail),
                                    modifier = Modifier.size(46.dp),
                                    shape = RoundedCornerShape(8.dp),
                                    iconSize = 18.dp
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = tr.title,
                                        color = NessColors.TextPrimary,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    val sub = if (tr.durationSec > 0) "${tr.artist} · ${formatTimeSec(tr.durationSec)}" else tr.artist
                                    Text(
                                        text = sub,
                                        color = NessColors.TextMuted,
                                        fontSize = 13.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchTabScreen(uiState: NessUiState, vm: NessViewModel) {
    val keyboard = LocalSoftwareKeyboardController.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            text = "Cari & Putar",
            color = NessColors.TextPrimary,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = 8.dp)
        )
        OutlinedTextField(
            value = uiState.searchQuery,
            onValueChange = { vm.updateSearchQuery(it) },
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("Judul lagu atau artis...") },
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = NessColors.TextMuted) },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = NessColors.AccentWhite,
                unfocusedBorderColor = NessColors.BorderStrong,
                focusedTextColor = NessColors.TextPrimary,
                unfocusedTextColor = NessColors.TextPrimary
            ),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(
                onSearch = {
                    keyboard?.hide()
                    vm.runSearch()
                }
            )
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("ytmusic" to "YT Music", "spotify" to "Spotify", "soundcloud" to "SoundCloud").forEach { (id, lbl) ->
                val active = uiState.searchPlatform == id
                Surface(
                    onClick = { vm.selectSearchPlatform(id) },
                    shape = CircleShape,
                    color = if (active) NessColors.AccentWhite else Color.Transparent,
                    border = BorderStroke(1.dp, if (active) NessColors.AccentWhite else NessColors.Border)
                ) {
                    Text(
                        text = lbl,
                        color = if (active) NessColors.AccentInk else NessColors.TextMuted,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                    )
                }
            }
        }

        when {
            uiState.searching -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = NessColors.AccentWhite, strokeWidth = 2.dp)
                }
            }
            uiState.searchResults.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = "Ketik judul lagu lalu tekan Cari untuk memutar di perangkat aktif.",
                        color = NessColors.TextMuted,
                        fontSize = 14.sp
                    )
                }
            }
            else -> {
                LazyColumn(
                    contentPadding = PaddingValues(bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    itemsIndexed(uiState.searchResults, key = { i, t -> "${t.canonicalId}_$i" }) { _, tr ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { vm.playRemoteTrack(tr) }
                                .padding(horizontal = 8.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            CrossfadeCoverArt(
                                url = vm.artUrl(tr.thumbnail),
                                modifier = Modifier.size(46.dp),
                                shape = RoundedCornerShape(8.dp),
                                iconSize = 18.dp
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = tr.title,
                                    color = NessColors.TextPrimary,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "${tr.artist} · ${formatTimeSec(tr.durationSec)}",
                                    color = NessColors.TextMuted,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            BouncyIconButton(
                                icon = Icons.Rounded.Add,
                                contentDescription = "Tambah ke antrean",
                                onClick = { vm.enqueueRemoteTrack(tr) },
                                size = 40.dp,
                                iconSize = 20.dp,
                                containerColor = NessColors.SurfaceRaised,
                                haptic = true
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DeviceSwitcherSheetContent(uiState: NessUiState, vm: NessViewModel) {
    val snap = uiState.snapshot
    val isCast = snap?.activeTarget == "cast" && snap.castDevice != null
    val isPhoneOwner = snap?.isOwnedByThisPhone(uiState.selfClientId) == true
    val isPcActive = !isCast && snap?.activeTarget != "phone"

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
            Text("Perangkat Pemutar", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = NessColors.TextPrimary)
            OutlinedButton(
                onClick = { vm.scanSmartTvs() },
                enabled = !uiState.scanningTvs,
                shape = CircleShape,
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
            ) {
                Text(if (uiState.scanningTvs) "Memindai..." else "Pindai TV", fontSize = 12.sp, color = NessColors.TextPrimary)
            }
        }
        Text(
            text = "Eksklusif: hanya 1 perangkat yang mengeluarkan suara pada satu waktu.",
            color = NessColors.TextMuted,
            fontSize = 12.sp
        )

        DeviceSheetRow(
            icon = Icons.Rounded.Computer,
            name = snap?.desktopName ?: "NESS Desktop",
            sub = "Speaker & Bluetooth PC (TV & HP diam)",
            active = isPcActive,
            actionLabel = "Pindah",
            onClick = { if (!isPcActive) vm.switchOutputTarget("desktop") else vm.openDeviceSheet(false) }
        )

        DeviceSheetRow(
            icon = Icons.Rounded.Smartphone,
            name = "HP Ini (Audio Native Media3)",
            sub = "Putar di speaker / headset HP · jalan saat layar mati",
            active = isPhoneOwner,
            actionLabel = "Putar di HP",
            onClick = { if (!isPhoneOwner) vm.switchOutputTarget("phone") else vm.openDeviceSheet(false) }
        )

        val tvs = remember(uiState.discoveredTvs, snap?.castDevice) {
            val list = uiState.discoveredTvs.toMutableList()
            val curTv = snap?.castDevice
            if (curTv != null && list.none { it.id == curTv.id }) list.add(0, curTv)
            list
        }
        tvs.forEach { tv ->
            val tvActive = isCast && snap?.castDevice?.id == tv.id
            DeviceSheetRow(
                icon = Icons.Rounded.Cast,
                name = tv.name,
                sub = "Smart TV · ${tv.protocol.uppercase()} (PC & HP diam)",
                active = tvActive,
                actionLabel = "Cast",
                onClick = {
                    if (!tvActive) vm.switchOutputTarget("cast", deviceId = tv.id, label = tv.name)
                    else vm.openDeviceSheet(false)
                }
            )
        }

        HorizontalDivider(color = NessColors.Border, modifier = Modifier.padding(top = 6.dp))
        Row(
            modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            OutlinedButton(
                onClick = { vm.unpair() },
                shape = CircleShape,
                border = BorderStroke(1.dp, NessColors.Danger.copy(alpha = 0.5f))
            ) {
                Text("Putuskan Sesi", color = NessColors.Danger, fontSize = 13.sp)
            }
            OutlinedButton(
                onClick = { vm.openDeviceSheet(false) },
                shape = CircleShape
            ) {
                Text("Tutup", color = NessColors.TextPrimary, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun DeviceSheetRow(
    icon: ImageVector,
    name: String,
    sub: String,
    active: Boolean,
    actionLabel: String,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(14.dp),
        color = if (active) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
        border = BorderStroke(1.dp, if (active) NessColors.Emerald.copy(alpha = 0.55f) else NessColors.Border)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active) NessColors.Emerald.copy(alpha = 0.2f) else Color.White.copy(alpha = 0.07f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = if (active) NessColors.Emerald else NessColors.TextPrimary,
                    modifier = Modifier.size(20.dp)
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(name, color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(sub, color = NessColors.TextMuted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(4.dp))
            Text(
                text = if (active) "Aktif" else actionLabel,
                color = if (active) NessColors.Emerald else NessColors.TextMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}
