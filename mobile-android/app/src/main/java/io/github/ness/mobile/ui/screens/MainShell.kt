package io.github.ness.mobile.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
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
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.EqPreset
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.liquidGlass
import io.github.ness.mobile.ui.components.originGlassSurface
import io.github.ness.mobile.ui.components.rememberDynamicAuraColors
import io.github.ness.mobile.ui.components.softGelClickable
import io.github.ness.mobile.ui.theme.NessColors
import io.github.ness.mobile.ui.theme.NessMotion
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private val EQ_BAND_LABELS = listOf("60Hz", "230Hz", "910Hz", "3.6k", "14k")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainShell(
    uiState: NessUiState,
    vm: NessViewModel
) {
    val hazeState = remember { HazeState() }
    val scope = rememberCoroutineScope()
    val activeArtUrl = vm.resolveArtworkUrl(uiState.currentTrack?.thumbnail)
    val aura = rememberDynamicAuraColors(activeArtUrl)
    val bottomInsetDp = if (uiState.currentTrack != null) 186 else 102

    val morphProgress = remember { Animatable(if (uiState.playerExpanded) 1f else 0f) }
    LaunchedEffect(uiState.playerExpanded) {
        morphProgress.animateTo(
            targetValue = if (uiState.playerExpanded) 1f else 0f,
            animationSpec = NessMotion.SoftMorphSpring
        )
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(NessColors.Background)
    ) {
        val screenHeightPx = constraints.maxHeight.toFloat().coerceAtLeast(800f)
        val p = morphProgress.value.coerceIn(0f, 1f)

        // Spatial Background Depth Layer (Recedes gently 1.0 -> 0.962 as Full Player rises)
        val bgScale = 1f - (0.038f * p)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = bgScale
                    scaleY = bgScale
                    if (p > 0.01f) {
                        clip = true
                        shape = RoundedCornerShape((24f * p).dp)
                    }
                }
                .hazeSource(state = hazeState)
        ) {
            AnimatedContent(
                targetState = uiState.activeTab,
                transitionSpec = {
                    val dir = if (targetState.ordinal >= initialState.ordinal) 1 else -1
                    (fadeIn(tween(220, easing = FastOutSlowInEasing)) +
                        slideInHorizontally(tween(220, easing = FastOutSlowInEasing)) { dir * 24 })
                        .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -dir * 18 })
                },
                label = "main_tab_switch"
            ) { tab ->
                when (tab) {
                    MainTab.HOME -> HomeTabScreen(uiState, vm, bottomInsetDp, aura = aura)
                    MainTab.SEARCH -> SearchTabScreen(uiState, vm, bottomInsetDp, aura = aura)
                    MainTab.LIBRARY -> LibraryTabScreen(uiState, vm, bottomInsetDp, aura = aura)
                    MainTab.ACCOUNT -> AccountTabScreen(uiState, vm, bottomInsetDp, aura = aura)
                }
            }

            if (p > 0.01f) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.54f * p))
                )
            }
        }

        // Floating Origin Glass Chrome Stack (Mini-Player + Gliding Nav Pill Dock)
        val chromeAlpha = (1f - p * 2.1f).coerceIn(0f, 1f)
        if (chromeAlpha > 0.01f) {
            Column(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 14.dp, vertical = 10.dp)
                    .graphicsLayer {
                        translationY = p * 165.dp.toPx()
                        alpha = chromeAlpha
                    },
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (uiState.currentTrack != null) {
                    LiquidGlassMiniPlayer(
                        uiState = uiState,
                        aura = aura,
                        artUrl = activeArtUrl,
                        hazeState = hazeState,
                        onExpand = { vm.setPlayerExpanded(true) },
                        onDragExpandDelta = { deltaY ->
                            scope.launch {
                                val next = (morphProgress.value - deltaY / (screenHeightPx * 0.55f)).coerceIn(0f, 1f)
                                morphProgress.snapTo(next)
                            }
                        },
                        onDragExpandEnd = { totalDeltaY ->
                            scope.launch {
                                if (morphProgress.value > 0.20f || totalDeltaY < -140f) {
                                    vm.setPlayerExpanded(true)
                                    morphProgress.animateTo(1f, NessMotion.SoftMorphSpring)
                                } else {
                                    morphProgress.animateTo(0f, NessMotion.SoftMorphSpring)
                                }
                            }
                        },
                        onOpenDevices = { vm.openDeviceSheet(true) },
                        onTogglePlay = { vm.togglePlay() },
                        onNext = { vm.nextTrack() },
                        onPrev = { vm.prevTrack() }
                    )
                }

                LiquidGlassBottomNavBar(
                    activeTab = uiState.activeTab,
                    cloudOnline = uiState.cloudRealtimeConnected,
                    hasUpdate = uiState.availableUpdate != null,
                    accentRim = aura.rimTint,
                    hazeState = hazeState,
                    onSelect = { vm.selectTab(it) }
                )
            }
        }

        // Continuous 1:1 Morphing Full-Screen Player Layer
        if (uiState.currentTrack != null && (p > 0.005f || uiState.playerExpanded)) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        translationY = (1f - p) * screenHeightPx
                        alpha = (p * 1.45f).coerceIn(0f, 1f)
                        if (p < 0.995f) {
                            clip = true
                            shape = RoundedCornerShape(((1f - p) * 28f).dp)
                        }
                    }
            ) {
                FullPlayerOverlay(
                    uiState = uiState,
                    aura = aura,
                    artUrl = activeArtUrl,
                    vm = vm,
                    onCollapse = { vm.setPlayerExpanded(false) },
                    onDragMorphDelta = { deltaY ->
                        if (deltaY > 0f || morphProgress.value < 1f) {
                            scope.launch {
                                val next = (morphProgress.value - deltaY / (screenHeightPx * 0.72f)).coerceIn(0f, 1f)
                                morphProgress.snapTo(next)
                            }
                        }
                    },
                    onDragMorphEnd = { totalDeltaY ->
                        scope.launch {
                            if (morphProgress.value < 0.78f || totalDeltaY > 180f) {
                                vm.setPlayerExpanded(false)
                                morphProgress.animateTo(0f, NessMotion.SoftMorphSpring)
                            } else {
                                morphProgress.animateTo(1f, NessMotion.SoftMorphSpring)
                            }
                        }
                    }
                )
            }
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

        // Origin Audio Studio Sheet (5-Band EQ + Bass Boost + Clarity + Tempo + Crossfade + Sleep Timer)
        if (uiState.fxSheetOpen) {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { vm.openFxSheet(false) },
                sheetState = sheetState,
                containerColor = NessColors.Surface,
                contentColor = NessColors.TextPrimary
            ) {
                OriginAudioStudioSheetContent(
                    uiState = uiState,
                    accentRim = aura.rimTint,
                    onSelectEqPreset = { vm.setEqPreset(it) },
                    onChangeEqBand = { idx, db -> vm.setCustomEqBand(idx, db) },
                    onChangeBassBoost = { vm.setBassBoost(it) },
                    onChangeClarity = { vm.setClarityBoost(it) },
                    onSelectAudioFx = { vm.setAudioFx(it) },
                    onSelectCrossfade = { vm.setCrossfadeSec(it) },
                    onSelectSleepMinutes = { vm.setSleepTimer(it) },
                    onToggleSleepEndOfTrack = { vm.setSleepStopAtEndOfTrack(true) }
                )
            }
        }

        // Rich Track Context Menu Sheet (`⋮`)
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

        // Top Floating Origin Glass Toast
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
                    .liquidGlass(
                        hazeState = hazeState,
                        shape = CircleShape,
                        tintAlpha = 0.74f,
                        blurRadius = 18.dp,
                        accentColor = aura.rimTint
                    )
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
fun LiquidGlassMiniPlayer(
    uiState: NessUiState,
    aura: AuraPaletteColors,
    artUrl: String?,
    hazeState: HazeState?,
    onExpand: () -> Unit,
    onDragExpandDelta: (Float) -> Unit = {},
    onDragExpandEnd: (Float) -> Unit = {},
    onOpenDevices: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onPrev: () -> Unit
) {
    val track = uiState.currentTrack ?: return
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val progress = if (uiState.durationMs > 0L) {
        (uiState.positionMs.toFloat() / uiState.durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f

    val isRemotePlaying = uiState.outputMode != ActiveOutputMode.LOCAL_PHONE
    val swipeOffsetX = remember(track.stableKey) { Animatable(0f) }
    var verticalAccum by remember { mutableFloatStateOf(0f) }
    val curOnDragExpandDelta by rememberUpdatedState(onDragExpandDelta)
    val curOnDragExpandEnd by rememberUpdatedState(onDragExpandEnd)
    val curOnNext by rememberUpdatedState(onNext)
    val curOnPrev by rememberUpdatedState(onPrev)

    // Live Synced Lyric Peek when playing!
    val liveLyricPeek by remember(uiState.lyrics, uiState.positionMs, uiState.isPlaying) {
        derivedStateOf {
            val lyr = uiState.lyrics
            if (!uiState.isPlaying || !lyr.hasSync || lyr.lines.isEmpty()) return@derivedStateOf ""
            val eff = (uiState.positionMs / 1000.0) * lyr.timeScale + lyr.offsetSec
            var activeText = ""
            for (line in lyr.lines) {
                if (eff >= line.timeSec) {
                    activeText = if (line.isInstrumental) "" else line.text
                } else break
            }
            activeText
        }
    }
    val subtitleText = if (liveLyricPeek.isNotBlank()) "♪ $liveLyricPeek" else track.artist

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .liquidGlass(
                hazeState = hazeState,
                shape = RoundedCornerShape(22.dp),
                tintColor = aura.secondary,
                accentColor = aura.rimTint
            )
            .pointerInput(track.stableKey) {
                detectVerticalDragGestures(
                    onDragStart = { verticalAccum = 0f },
                    onDragEnd = { curOnDragExpandEnd(verticalAccum) },
                    onDragCancel = { curOnDragExpandEnd(0f) },
                    onVerticalDrag = { _, delta ->
                        verticalAccum += delta
                        curOnDragExpandDelta(delta)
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
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                CrossfadeCoverArt(
                    url = artUrl,
                    modifier = Modifier.size(46.dp),
                    shape = RoundedCornerShape(12.dp),
                    iconSize = 20.dp
                )
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .offset { IntOffset(swipeOffsetX.value.roundToInt(), 0) }
                        .pointerInput(track.stableKey) {
                            detectHorizontalDragGestures(
                                onDragEnd = {
                                    scope.launch {
                                        when {
                                            swipeOffsetX.value < -110f -> {
                                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                curOnNext()
                                            }
                                            swipeOffsetX.value > 110f -> {
                                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                curOnPrev()
                                            }
                                        }
                                        swipeOffsetX.animateTo(0f, NessMotion.CoverSwipeSpring)
                                    }
                                },
                                onDragCancel = {
                                    scope.launch { swipeOffsetX.animateTo(0f, NessMotion.CoverSwipeSpring) }
                                },
                                onHorizontalDrag = { _, delta ->
                                    scope.launch {
                                        swipeOffsetX.snapTo((swipeOffsetX.value + delta).coerceIn(-160f, 160f))
                                    }
                                }
                            )
                        }
                ) {
                    Text(
                        text = track.title,
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Crossfade(
                        targetState = subtitleText,
                        animationSpec = tween(220),
                        label = "mini_lyric_peek"
                    ) { sub ->
                        Text(
                            text = sub,
                            color = if (liveLyricPeek.isNotBlank()) NessColors.Emerald.copy(alpha = 0.92f) else Color.White.copy(alpha = 0.76f),
                            fontSize = 12.sp,
                            fontWeight = if (liveLyricPeek.isNotBlank()) FontWeight.Medium else FontWeight.Normal,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                BouncyIconButton(
                    icon = Icons.Rounded.SpeakerGroup,
                    contentDescription = "Perangkat Connect",
                    onClick = onOpenDevices,
                    tint = if (isRemotePlaying) NessColors.Emerald else Color.White.copy(alpha = 0.82f),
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

/**
 * OriginOS 7 Gliding Refractive Glass Dock Navigation Bar.
 */
@Composable
fun LiquidGlassBottomNavBar(
    activeTab: MainTab,
    cloudOnline: Boolean,
    accentRim: Color,
    hazeState: HazeState?,
    onSelect: (MainTab) -> Unit,
    hasUpdate: Boolean = false
) {
    val items = listOf(
        Triple(MainTab.HOME, "Beranda", Icons.Rounded.Home),
        Triple(MainTab.SEARCH, "Cari", Icons.Rounded.Search),
        Triple(MainTab.LIBRARY, "Pustaka", Icons.Rounded.LibraryMusic),
        Triple(MainTab.ACCOUNT, "Akun", Icons.Rounded.Person)
    )
    val selectedIdx = items.indexOfFirst { it.first == activeTab }.coerceAtLeast(0)

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .liquidGlass(
                hazeState = hazeState,
                shape = CircleShape,
                tintColor = Color(0xFF10121C),
                accentColor = accentRim
            )
            .padding(horizontal = 8.dp, vertical = 6.dp)
    ) {
        val tabWidth = maxWidth / items.size
        val pillOffset by animateDpAsState(
            targetValue = tabWidth * selectedIdx,
            animationSpec = NessMotion.PillGlideSpring,
            label = "nav_pill_glide"
        )

        // Gliding Refractive Glass Capsule
        Box(
            modifier = Modifier
                .offset(x = pillOffset)
                .width(tabWidth)
                .fillMaxHeight()
                .originGlassSurface(
                    shape = CircleShape,
                    tintColor = Color.White.copy(alpha = 0.19f),
                    tintAlpha = 0.19f,
                    accentColor = accentRim,
                    borderWidth = 0.8.dp,
                    pressGlow = 0.16f
                )
        )

        Row(
            modifier = Modifier.fillMaxSize(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            items.forEach { (tab, label, icon) ->
                val selected = activeTab == tab
                val liftDp by animateDpAsState(
                    targetValue = if (selected) (-1.5).dp else 0.dp,
                    animationSpec = NessMotion.PillGlideSpring,
                    label = "nav_icon_lift"
                )
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(CircleShape)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null
                        ) { onSelect(tab) },
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.offset(y = liftDp)
                    ) {
                        Box {
                            Icon(
                                imageVector = icon,
                                contentDescription = label,
                                tint = if (selected) Color.White else NessColors.TextMuted,
                                modifier = Modifier.size(21.dp)
                            )
                            if (tab == MainTab.ACCOUNT && (hasUpdate || cloudOnline)) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(if (hasUpdate) NessColors.Amber else NessColors.Emerald)
                                )
                            }
                        }
                        Text(
                            text = label,
                            color = if (selected) Color.White else NessColors.TextMuted,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

/**
 * Origin Audio Studio Sheet Content (Stateless & directly auditable in visual tests):
 * 5-Band Hardware Equalizer + 7 Presets + Bass Boost + Clarity + Tempo FX + Crossfade + Sleep Timer
 */
@Composable
fun OriginAudioStudioSheetContent(
    uiState: NessUiState,
    accentRim: Color = NessColors.Emerald,
    onSelectEqPreset: (EqPreset) -> Unit = {},
    onChangeEqBand: (Int, Float) -> Unit = { _, _ -> },
    onChangeBassBoost: (Int) -> Unit = {},
    onChangeClarity: (Int) -> Unit = {},
    onSelectAudioFx: (AudioFxPreset) -> Unit = {},
    onSelectCrossfade: (Int) -> Unit = {},
    onSelectSleepMinutes: (Int?) -> Unit = {},
    onToggleSleepEndOfTrack: () -> Unit = {}
) {
    val studio = uiState.audioStudio
    val bandsDb = studio.effectiveBandsDb()

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text("Studio Audio Origin", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = NessColors.TextPrimary)
                Text("Equalizer 5-Band · Bass Boost · Crossfade", fontSize = 12.sp, color = NessColors.TextMuted)
            }
            if (studio.isDspActive) {
                Box(
                    modifier = Modifier
                        .originGlassSurface(
                            shape = CircleShape,
                            tintColor = Color(0xFF064E3B),
                            tintAlpha = 0.72f,
                            accentColor = NessColors.Emerald
                        )
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Text("DSP Aktif", color = NessColors.Emerald, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }
        }

        // 1. EQ Preset Chips
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(EqPreset.entries) { preset ->
                val selected = studio.eqPreset == preset
                Surface(
                    onClick = { onSelectEqPreset(preset) },
                    shape = CircleShape,
                    color = if (selected) NessColors.AccentWhite else NessColors.SurfaceRaised,
                    border = BorderStroke(0.8.dp, if (selected) NessColors.AccentWhite else NessColors.Border)
                ) {
                    Text(
                        text = preset.label,
                        color = if (selected) NessColors.AccentInk else NessColors.TextPrimary,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                    )
                }
            }
        }

        // 2. 5-Band Touch-Drag Vertical Glass Faders
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .originGlassSurface(
                    shape = RoundedCornerShape(18.dp),
                    tintColor = NessColors.SurfaceRaised,
                    accentColor = accentRim
                )
                .padding(horizontal = 12.dp, vertical = 14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                bandsDb.forEachIndexed { idx, gainDb ->
                    VerticalEqBandFader(
                        freqLabel = EQ_BAND_LABELS.getOrElse(idx) { "" },
                        gainDb = gainDb,
                        accentColor = NessColors.Emerald,
                        onGainChange = { nextDb -> onChangeEqBand(idx, nextDb) },
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }

        // 3. Bass Boost & Clarity Boost Sliders
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .originGlassSurface(
                    shape = RoundedCornerShape(16.dp),
                    tintColor = NessColors.SurfaceRaised,
                    accentColor = accentRim
                )
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Bass Boost", color = NessColors.TextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                Text("${studio.bassBoostPct}%", color = NessColors.Emerald, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
            Slider(
                value = studio.bassBoostPct / 100f,
                onValueChange = { onChangeBassBoost((it * 100f).roundToInt()) },
                colors = SliderDefaults.colors(
                    thumbColor = NessColors.Emerald,
                    activeTrackColor = NessColors.Emerald,
                    inactiveTrackColor = Color.White.copy(alpha = 0.16f)
                )
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Kejernihan Vokal", color = NessColors.TextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                Text("${studio.clarityPct}%", color = NessColors.Blue, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
            Slider(
                value = studio.clarityPct / 100f,
                onValueChange = { onChangeClarity((it * 100f).roundToInt()) },
                colors = SliderDefaults.colors(
                    thumbColor = NessColors.Blue,
                    activeTrackColor = NessColors.Blue,
                    inactiveTrackColor = Color.White.copy(alpha = 0.16f)
                )
            )
        }

        // 4. Tempo & Crossfade
        Text("Efek Tempo", color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AudioFxPreset.entries.forEach { preset ->
                val selected = uiState.audioFx == preset
                Surface(
                    onClick = { onSelectAudioFx(preset) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    color = if (selected) NessColors.AccentWhite else NessColors.SurfaceRaised,
                    border = BorderStroke(0.8.dp, if (selected) NessColors.AccentWhite else NessColors.Border)
                ) {
                    Box(Modifier.padding(vertical = 9.dp), contentAlignment = Alignment.Center) {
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

        Text("Crossfade Transisi", color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(0 to "Mati", 2 to "2 detik", 4 to "4 detik", 6 to "6 detik").forEach { (sec, label) ->
                val selected = studio.crossfadeSec == sec
                Surface(
                    onClick = { onSelectCrossfade(sec) },
                    modifier = Modifier.weight(1f),
                    shape = CircleShape,
                    color = if (selected) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                    border = BorderStroke(0.8.dp, if (selected) NessColors.Emerald else NessColors.Border)
                ) {
                    Box(Modifier.padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Text(
                            text = label,
                            color = if (selected) NessColors.Emerald else NessColors.TextPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }

        Text("Sleep Timer (Fade-Out Lembut)", color = NessColors.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                val activeOff = uiState.sleepTimerRemainingMin == null && !uiState.sleepStopAtEndOfTrack
                SleepChipPill(label = "Mati", active = activeOff, onClick = { onSelectSleepMinutes(null) })
            }
            item {
                SleepChipPill(
                    label = "Akhir Lagu",
                    active = uiState.sleepStopAtEndOfTrack,
                    onClick = onToggleSleepEndOfTrack
                )
            }
            items(listOf(15, 30, 45, 60)) { mins ->
                SleepChipPill(
                    label = "${mins}m",
                    active = uiState.sleepTimerRemainingMin == mins && !uiState.sleepStopAtEndOfTrack,
                    onClick = { onSelectSleepMinutes(mins) }
                )
            }
        }
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
private fun SleepChipPill(label: String, active: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = if (active) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
        border = BorderStroke(0.8.dp, if (active) NessColors.Emerald else NessColors.Border)
    ) {
        Text(
            text = label,
            color = if (active) NessColors.Emerald else NessColors.TextPrimary,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
        )
    }
}

@Composable
private fun VerticalEqBandFader(
    freqLabel: String,
    gainDb: Float,
    accentColor: Color,
    onGainChange: (Float) -> Unit,
    modifier: Modifier = Modifier
) {
    val norm = ((gainDb + 10f) / 20f).coerceIn(0f, 1f)
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text(
            text = if (gainDb >= 0f) "+${gainDb.roundToInt()}" else "${gainDb.roundToInt()}",
            color = if (kotlin.math.abs(gainDb) >= 0.5f) accentColor else NessColors.TextMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold
        )
        Box(
            modifier = Modifier
                .width(34.dp)
                .height(108.dp)
                .clip(CircleShape)
                .background(Color.White.copy(alpha = 0.08f))
                .pointerInput(Unit) {
                    detectTapGestures { offset ->
                        val frac = 1f - (offset.y / size.height.toFloat().coerceAtLeast(1f)).coerceIn(0f, 1f)
                        onGainChange((frac * 20f - 10f).coerceIn(-10f, 10f))
                    }
                }
                .pointerInput(Unit) {
                    detectVerticalDragGestures { change, _ ->
                        change.consume()
                        val frac = 1f - (change.position.y / size.height.toFloat().coerceAtLeast(1f)).coerceIn(0f, 1f)
                        onGainChange((frac * 20f - 10f).coerceIn(-10f, 10f))
                    }
                },
            contentAlignment = Alignment.BottomCenter
        ) {
            // Center 0 dB hairline
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(Color.White.copy(alpha = 0.22f))
            )
            // Filled amplitude bar
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .fillMaxHeight(norm.coerceAtLeast(0.06f))
                    .clip(CircleShape)
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(accentColor, accentColor.copy(alpha = 0.45f))
                        )
                    )
            )
        }
        Text(
            text = freqLabel,
            color = NessColors.TextSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold
        )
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
            .softGelClickable(scaleDown = 0.98f, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
        Text(label, color = tint, fontSize = 15.sp, fontWeight = FontWeight.Medium)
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
