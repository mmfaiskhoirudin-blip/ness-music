package io.github.ness.mobile.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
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
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.DownloadDone
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.RepeatOne
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.PlayerStage
import io.github.ness.mobile.ui.components.AnimatedMiniEqualizerBars
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.LivingAuraBackdrop
import io.github.ness.mobile.ui.components.SlidingGlassSegmentedControl
import io.github.ness.mobile.ui.components.WaveformScrubber
import io.github.ness.mobile.ui.components.originGlassSurface
import io.github.ness.mobile.ui.theme.NessColors
import io.github.ness.mobile.ui.theme.NessMotion
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * OriginOS 7 Flagship Full-Screen Player Overlay:
 * - Continuous 1:1 Vertical Morph Gesture driving parent morphProgress
 * - Horizontal Swipe Left/Right on Album Cover to skip Next/Prev with soft spring cushion
 * - Interactive 48-Bar Acoustic Waveform Scrubber
 * - 3D Spatial Depth Karaoke Lyrics + Breathing Interlude Orbs + Origin Glass Lyric Share Card
 * - Queue Management (Save as Playlist, Clear Upcoming, Remove Single Track)
 */
@Composable
fun FullPlayerOverlay(
    uiState: NessUiState,
    aura: AuraPaletteColors,
    artUrl: String?,
    vm: NessViewModel,
    onCollapse: () -> Unit,
    onDragMorphDelta: (Float) -> Unit = {},
    onDragMorphEnd: (Float) -> Unit = {}
) {
    FullPlayerOverlayContent(
        uiState = uiState,
        aura = aura,
        artUrl = artUrl,
        animateAura = true,
        onCollapse = onCollapse,
        onDragMorphDelta = onDragMorphDelta,
        onDragMorphEnd = onDragMorphEnd,
        onOpenDevices = { vm.openDeviceSheet(true) },
        onOpenFx = { vm.openFxSheet(true) },
        onOpenTrackMenu = { tr -> vm.openTrackContextMenu(tr) },
        onSelectStage = { vm.setPlayerStage(it) },
        onNext = { vm.nextTrack() },
        onPrev = { vm.prevTrack() },
        onTogglePlay = { vm.togglePlay() },
        onSeekMs = { vm.seekToMs(it) },
        onVolume = { vm.setVolume(it) },
        onToggleShuffle = { vm.toggleShuffle() },
        onCycleRepeat = { vm.cycleRepeat() },
        onToggleDownload = { tr -> vm.toggleDownloadTrack(tr) },
        onToggleLikeCurrent = { vm.toggleLikeCurrent() },
        onArtistClick = { artist ->
            onCollapse()
            vm.runSearch(artist)
        },
        onPlayQueueIndex = { vm.playQueueIndex(it) },
        onRemoveQueueIndex = { vm.removeQueueItemAt(it) },
        onClearUpcomingQueue = { vm.clearUpcomingQueue() },
        onSaveQueueAsPlaylist = { vm.saveQueueAsPlaylist() },
        onResolveArt = { vm.resolveArtworkUrl(it) },
        onNotify = { vm.showToast(it) }
    )
}

/**
 * Pure stateless Full Player view — also rendered directly in Robolectric Native Visual Audits!
 */
@Composable
fun FullPlayerOverlayContent(
    uiState: NessUiState,
    aura: AuraPaletteColors,
    artUrl: String?,
    animateAura: Boolean = true,
    onCollapse: () -> Unit = {},
    onDragMorphDelta: (Float) -> Unit = {},
    onDragMorphEnd: (Float) -> Unit = {},
    onOpenDevices: () -> Unit = {},
    onOpenFx: () -> Unit = {},
    onOpenTrackMenu: (CanonicalTrack) -> Unit = {},
    onSelectStage: (PlayerStage) -> Unit = {},
    onNext: () -> Unit = {},
    onPrev: () -> Unit = {},
    onTogglePlay: () -> Unit = {},
    onSeekMs: (Long) -> Unit = {},
    onVolume: (Float) -> Unit = {},
    onToggleShuffle: () -> Unit = {},
    onCycleRepeat: () -> Unit = {},
    onToggleDownload: (CanonicalTrack) -> Unit = {},
    onToggleLikeCurrent: () -> Unit = {},
    onArtistClick: (String) -> Unit = {},
    onPlayQueueIndex: (Int) -> Unit = {},
    onRemoveQueueIndex: (Int) -> Unit = {},
    onClearUpcomingQueue: () -> Unit = {},
    onSaveQueueAsPlaylist: () -> Unit = {},
    onResolveArt: (String?) -> String? = { it },
    onNotify: (String) -> Unit = {}
) {
    val track = uiState.currentTrack
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val coverDragX = remember { Animatable(0f) }

    val artScale by animateFloatAsState(
        targetValue = if (uiState.isPlaying) 1f else 0.92f,
        animationSpec = NessMotion.CoverSwipeSpring,
        label = "player_art_scale"
    )
    val targetTag = when (uiState.outputMode) {
        ActiveOutputMode.LAN_CAST -> "cast"
        ActiveOutputMode.CLOUD_REMOTE, ActiveOutputMode.LAN_DESKTOP -> "desktop"
        ActiveOutputMode.LOCAL_PHONE -> "phone"
    }
    val hasActiveStudioFx = uiState.audioFx != AudioFxPreset.NORMAL ||
        uiState.audioStudio.isDspActive ||
        uiState.audioStudio.crossfadeSec > 0 ||
        uiState.sleepTimerRemainingMin != null ||
        uiState.sleepStopAtEndOfTrack

    var totalVerticalDrag by remember { mutableLongStateOf(0L) }
    val curOnDragMorphDelta by rememberUpdatedState(onDragMorphDelta)
    val curOnDragMorphEnd by rememberUpdatedState(onDragMorphEnd)
    val curOnNext by rememberUpdatedState(onNext)
    val curOnPrev by rememberUpdatedState(onPrev)

    val verticalCollapseDrag = Modifier.pointerInput(Unit) {
        detectVerticalDragGestures(
            onDragStart = { totalVerticalDrag = 0L },
            onDragEnd = { curOnDragMorphEnd(totalVerticalDrag.toFloat()) },
            onDragCancel = { curOnDragMorphEnd(0f) },
            onVerticalDrag = { _, dragAmount ->
                totalVerticalDrag += dragAmount.roundToInt().toLong()
                curOnDragMorphDelta(dragAmount)
            }
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .then(if (uiState.playerStage == PlayerStage.COVER) verticalCollapseDrag else Modifier)
    ) {
        LivingAuraBackdrop(aura = aura, animate = animateAura)

        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 22.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            // Top Bar + Origin Sliding Stage Switcher (pull-down collapse works from ANY stage!)
            Column(
                modifier = verticalCollapseDrag,
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .width(42.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.36f))
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    BouncyIconButton(
                        icon = Icons.Rounded.KeyboardArrowDown,
                        contentDescription = "Tutup pemutar",
                        onClick = onCollapse,
                        size = 44.dp,
                        iconSize = 28.dp
                    )
                    DeviceStatusPill(
                        activeTarget = targetTag,
                        label = uiState.activeDeviceLabel,
                        onClick = onOpenDevices
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        BouncyIconButton(
                            icon = Icons.Rounded.Tune,
                            contentDescription = "Studio Audio & Equalizer",
                            onClick = onOpenFx,
                            tint = if (hasActiveStudioFx) NessColors.Emerald else NessColors.TextPrimary,
                            size = 40.dp,
                            iconSize = 21.dp,
                            haptic = true
                        )
                        if (track != null) {
                            BouncyIconButton(
                                icon = Icons.Rounded.MoreVert,
                                contentDescription = "Menu lagu",
                                onClick = { onOpenTrackMenu(track) },
                                size = 40.dp,
                                iconSize = 21.dp
                            )
                        }
                    }
                }

                SlidingGlassSegmentedControl(
                    options = listOf(
                        PlayerStage.COVER to "Sampul",
                        PlayerStage.LYRICS to "Lirik",
                        PlayerStage.QUEUE to "Antrean (${uiState.queue.size})"
                    ),
                    selected = uiState.playerStage,
                    onSelect = onSelectStage,
                    modifier = Modifier.fillMaxWidth(0.84f),
                    height = 36.dp,
                    accentRim = aura.rimTint
                )
            }

            // Middle Stage
            AnimatedContent(
                targetState = uiState.playerStage,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                transitionSpec = {
                    val dir = if (targetState.ordinal >= initialState.ordinal) 1 else -1
                    (fadeIn(tween(240, easing = androidx.compose.animation.core.FastOutSlowInEasing)) +
                        slideInHorizontally(tween(240, easing = androidx.compose.animation.core.FastOutSlowInEasing)) { dir * 36 })
                        .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -dir * 28 })
                },
                label = "player_stage_content"
            ) { stage ->
                when (stage) {
                    PlayerStage.COVER -> {
                        BoxWithConstraints(
                            modifier = Modifier
                                .fillMaxSize()
                                .pointerInput(track?.stableKey) {
                                    detectHorizontalDragGestures(
                                        onDragEnd = {
                                            scope.launch {
                                                when {
                                                    coverDragX.value < -150f -> {
                                                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                        coverDragX.animateTo(-420f, tween(130))
                                                        curOnNext()
                                                        coverDragX.snapTo(0f)
                                                    }
                                                    coverDragX.value > 150f -> {
                                                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                        coverDragX.animateTo(420f, tween(130))
                                                        curOnPrev()
                                                        coverDragX.snapTo(0f)
                                                    }
                                                    else -> {
                                                        coverDragX.animateTo(0f, NessMotion.CoverSwipeSpring)
                                                    }
                                                }
                                            }
                                        },
                                        onDragCancel = {
                                            scope.launch { coverDragX.animateTo(0f, NessMotion.CoverSwipeSpring) }
                                        },
                                        onHorizontalDrag = { _, delta ->
                                            scope.launch { coverDragX.snapTo((coverDragX.value + delta).coerceIn(-380f, 380f)) }
                                        }
                                    )
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            val coverSide = minOf(maxWidth * 0.84f, maxHeight * 0.90f).coerceAtLeast(140.dp)
                            CrossfadeCoverArt(
                                url = artUrl,
                                modifier = Modifier
                                    .size(coverSide)
                                    .offset { IntOffset(coverDragX.value.roundToInt(), 0) }
                                    .graphicsLayer {
                                        scaleX = artScale
                                        scaleY = artScale
                                        rotationZ = (coverDragX.value / 45f).coerceIn(-7f, 7f)
                                    }
                                    .shadow(26.dp, RoundedCornerShape(26.dp), ambientColor = aura.primary, spotColor = aura.vibrantAccent),
                                shape = RoundedCornerShape(26.dp),
                                iconSize = 60.dp
                            )
                            if (uiState.isBuffering) {
                                Box(
                                    modifier = Modifier
                                        .size(56.dp)
                                        .originGlassSurface(shape = CircleShape, tintAlpha = 0.72f, accentColor = aura.rimTint),
                                    contentAlignment = Alignment.Center
                                ) {
                                    CircularProgressIndicator(color = Color.White, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                                }
                            }
                        }
                    }
                    PlayerStage.LYRICS -> {
                        SyncedLyricsStage(
                            uiState = uiState,
                            artUrl = artUrl,
                            aura = aura,
                            animateDots = animateAura,
                            onSeekSec = { targetSec ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onSeekMs((targetSec * 1000.0).toLong())
                            },
                            onNotify = onNotify
                        )
                    }
                    PlayerStage.QUEUE -> {
                        PlayerQueueStage(
                            uiState = uiState,
                            onResolveArt = onResolveArt,
                            onPlayQueueIndex = onPlayQueueIndex,
                            onRemoveQueueIndex = onRemoveQueueIndex,
                            onClearUpcomingQueue = onClearUpcomingQueue,
                            onSaveQueueAsPlaylist = onSaveQueueAsPlaylist
                        )
                    }
                }
            }

            // Bottom Controls Section
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = track?.title ?: "Belum Ada Lagu",
                            color = NessColors.TextPrimary,
                            fontSize = 21.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = track?.artist?.ifBlank { "Pilih lagu dari Beranda atau Cari" } ?: "Pilih lagu dari Beranda atau Cari",
                                color = Color.White.copy(alpha = 0.78f),
                                fontSize = 15.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier
                                    .weight(1f, fill = false)
                                    .clip(RoundedCornerShape(6.dp))
                                    .clickable(enabled = !track?.artist.isNullOrBlank()) {
                                        onArtistClick(track?.artist.orEmpty())
                                    }
                            )
                            val badge = when {
                                uiState.isTrackDownloaded(track) -> "OFFLINE"
                                uiState.activeStreamBadge.isNotBlank() -> uiState.activeStreamBadge
                                else -> ""
                            }
                            if (badge.isNotBlank()) {
                                Box(
                                    modifier = Modifier
                                        .originGlassSurface(
                                            shape = RoundedCornerShape(7.dp),
                                            tintColor = if (badge == "OFFLINE") Color(0xFF064E3B) else Color(0xFF1A1D29),
                                            tintAlpha = 0.78f,
                                            accentColor = if (badge == "OFFLINE") NessColors.Emerald else aura.rimTint,
                                            borderWidth = 0.7.dp
                                        )
                                        .padding(horizontal = 7.dp, vertical = 2.dp)
                                ) {
                                    Text(
                                        text = badge,
                                        color = if (badge == "OFFLINE") NessColors.Emerald else Color.White.copy(alpha = 0.88f),
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (track != null) {
                            val isDl = uiState.isTrackDownloaded(track)
                            val dlProg = uiState.downloadProgressOf(track)
                            if (dlProg != null) {
                                Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator(
                                        progress = { (dlProg / 100f).coerceIn(0.05f, 1f) },
                                        color = NessColors.Emerald,
                                        strokeWidth = 2.2.dp,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                            } else {
                                BouncyIconButton(
                                    icon = if (isDl) Icons.Rounded.DownloadDone else Icons.Rounded.Download,
                                    contentDescription = "Unduh offline",
                                    onClick = { onToggleDownload(track) },
                                    tint = if (isDl) NessColors.Emerald else Color.White.copy(alpha = 0.78f),
                                    size = 42.dp,
                                    iconSize = 22.dp,
                                    haptic = true
                                )
                            }
                        }
                        val liked = uiState.isTrackLiked(track)
                        BouncyIconButton(
                            icon = if (liked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                            contentDescription = "Sukai lagu",
                            onClick = onToggleLikeCurrent,
                            tint = if (liked) NessColors.HeartPink else Color.White.copy(alpha = 0.78f),
                            size = 42.dp,
                            iconSize = 22.dp,
                            haptic = true
                        )
                    }
                }

                // Interactive 48-Bar Acoustic Waveform Scrubber
                val durMs = uiState.durationMs.coerceAtLeast(0L)
                val liveRatio = if (durMs > 0L) (uiState.positionMs.toFloat() / durMs.toFloat()).coerceIn(0f, 1f) else 0f
                val activeWaveColor = if (uiState.outputMode == ActiveOutputMode.LOCAL_PHONE) Color.White else NessColors.Emerald

                WaveformScrubber(
                    seedKey = track?.stableKey ?: "ness_idle",
                    progress = liveRatio,
                    durationMs = durMs,
                    activeColor = activeWaveColor,
                    accentRim = aura.rimTint,
                    onSeekToRatio = { ratio ->
                        if (durMs > 0L) onSeekMs((ratio * durMs).toLong())
                    }
                )

                // Transport Controls
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    BouncyIconButton(
                        icon = Icons.Rounded.Shuffle,
                        contentDescription = "Acak",
                        onClick = onToggleShuffle,
                        tint = if (uiState.shuffle) NessColors.Emerald else Color.White.copy(alpha = 0.68f),
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipPrevious,
                        contentDescription = "Sebelumnya",
                        onClick = onPrev,
                        size = 52.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (uiState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Putar atau jeda",
                        onClick = onTogglePlay,
                        tint = NessColors.AccentInk,
                        containerColor = Color.White,
                        size = 68.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipNext,
                        contentDescription = "Berikutnya",
                        onClick = onNext,
                        size = 52.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (uiState.repeatMode == "one") Icons.Rounded.RepeatOne else Icons.Rounded.Repeat,
                        contentDescription = "Ulangi",
                        onClick = onCycleRepeat,
                        tint = if (uiState.repeatMode != "off") NessColors.Emerald else Color.White.copy(alpha = 0.68f),
                        haptic = true
                    )
                }

                // Volume Row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    BouncyIconButton(
                        icon = if (uiState.volume <= 0.01f) Icons.AutoMirrored.Rounded.VolumeOff else Icons.AutoMirrored.Rounded.VolumeUp,
                        contentDescription = "Volume",
                        onClick = { onVolume(if (uiState.volume <= 0.01f) 0.85f else 0f) },
                        tint = Color.White.copy(alpha = 0.72f),
                        size = 38.dp,
                        iconSize = 20.dp
                    )
                    Slider(
                        value = uiState.volume,
                        onValueChange = onVolume,
                        modifier = Modifier.weight(1f),
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White,
                            activeTrackColor = Color.White,
                            inactiveTrackColor = Color.White.copy(alpha = 0.18f)
                        )
                    )
                }
            }
        }
    }
}

@Composable
private fun PlayerQueueStage(
    uiState: NessUiState,
    onResolveArt: (String?) -> String?,
    onPlayQueueIndex: (Int) -> Unit,
    onRemoveQueueIndex: (Int) -> Unit,
    onClearUpcomingQueue: () -> Unit,
    onSaveQueueAsPlaylist: () -> Unit
) {
    if (uiState.queue.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("Antrean kosong.", color = Color.White.copy(alpha = 0.65f), fontSize = 15.sp)
        }
        return
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Queue Action Bar: Save as Playlist + Clear Upcoming
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Surface(
                onClick = onSaveQueueAsPlaylist,
                modifier = Modifier.weight(1f).height(34.dp),
                shape = CircleShape,
                color = Color.White.copy(alpha = 0.12f),
                border = BorderStroke(0.7.dp, Color.White.copy(alpha = 0.24f))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Icon(Icons.AutoMirrored.Rounded.PlaylistAdd, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Simpan Playlist", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
            }
            if (uiState.queue.size > uiState.queueIndex + 1) {
                Surface(
                    onClick = onClearUpcomingQueue,
                    modifier = Modifier.height(34.dp),
                    shape = CircleShape,
                    color = Color.White.copy(alpha = 0.08f),
                    border = BorderStroke(0.7.dp, Color.White.copy(alpha = 0.18f))
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.DeleteSweep, contentDescription = null, tint = Color.White.copy(alpha = 0.85f), modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Bersihkan", color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }

        LazyColumn(
            contentPadding = PaddingValues(vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            itemsIndexed(uiState.queue, key = { i, t -> "pq_${t.stableKey}_$i" }) { idx, tr ->
                val isCur = idx == uiState.queueIndex
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .then(
                            if (isCur) {
                                Modifier.originGlassSurface(
                                    shape = RoundedCornerShape(14.dp),
                                    tintColor = Color.White.copy(alpha = 0.16f),
                                    tintAlpha = 0.16f,
                                    accentColor = NessColors.Emerald
                                )
                            } else {
                                Modifier.clip(RoundedCornerShape(14.dp))
                            }
                        )
                        .clickable { onPlayQueueIndex(idx) }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    CrossfadeCoverArt(
                        url = onResolveArt(tr.thumbnail),
                        modifier = Modifier.size(44.dp),
                        shape = RoundedCornerShape(9.dp),
                        iconSize = 18.dp
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = tr.title,
                            color = if (isCur) NessColors.Emerald else Color.White,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = tr.artist,
                            color = Color.White.copy(alpha = 0.68f),
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (isCur) {
                        AnimatedMiniEqualizerBars(isPlaying = uiState.isPlaying, color = NessColors.Emerald)
                    } else if (uiState.outputMode == ActiveOutputMode.LOCAL_PHONE) {
                        BouncyIconButton(
                            icon = Icons.Rounded.Close,
                            contentDescription = "Hapus dari antrean",
                            onClick = { onRemoveQueueIndex(idx) },
                            tint = Color.White.copy(alpha = 0.56f),
                            size = 32.dp,
                            iconSize = 17.dp
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SyncedLyricsStage(
    uiState: NessUiState,
    artUrl: String?,
    aura: AuraPaletteColors,
    animateDots: Boolean,
    onSeekSec: (Double) -> Unit,
    onNotify: (String) -> Unit
) {
    if (uiState.loadingLyrics) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp)
        }
        return
    }
    val lyr = uiState.lyrics
    val lines = lyr.lines
    if (lines.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("Lirik sinkron belum tersedia untuk lagu ini.", color = Color.White.copy(alpha = 0.65f), fontSize = 15.sp)
        }
        return
    }

    val liveSec = uiState.positionMs / 1000.0
    val effSec = (liveSec * lyr.timeScale + lyr.offsetSec).coerceAtLeast(0.0)
    val activeIdx by remember(effSec, lines, lyr.hasSync) {
        derivedStateOf {
            if (!lyr.hasSync) -1
            else {
                var idx = -1
                for (i in lines.indices) {
                    if (effSec >= lines[i].timeSec) idx = i else break
                }
                idx
            }
        }
    }

    val listState = rememberLazyListState()
    var manualScrollUntilMs by remember(lyr.trackKey) { mutableLongStateOf(0L) }
    var showReturnPill by remember(lyr.trackKey) { mutableStateOf(false) }
    var shareQuoteText by remember(lyr.trackKey) { mutableStateOf<String?>(null) }

    // Only treat real user finger drag (DragInteraction.Start) as manual scroll — never programmatic auto-centering!
    LaunchedEffect(listState, lyr.trackKey) {
        listState.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start && lyr.hasSync) {
                manualScrollUntilMs = System.currentTimeMillis() + 4500L
                showReturnPill = true
            }
        }
    }

    LaunchedEffect(manualScrollUntilMs) {
        if (manualScrollUntilMs > 0L) {
            val wait = (manualScrollUntilMs - System.currentTimeMillis()).coerceAtLeast(0L)
            delay(wait + 80L)
            if (System.currentTimeMillis() >= manualScrollUntilMs - 40L) {
                showReturnPill = false
            }
        }
    }

    suspend fun centerActiveLyric(targetIdx: Int) {
        if (targetIdx < 0) return
        val info = listState.layoutInfo
        val itemInfo = info.visibleItemsInfo.firstOrNull { it.index == targetIdx }
        if (itemInfo != null && info.viewportSize.height > 0) {
            val focalY = (info.viewportSize.height * 0.28f).roundToInt()
            val delta = (itemInfo.offset - focalY).toFloat()
            if (abs(delta) > 12f) {
                listState.animateScrollBy(
                    value = delta,
                    animationSpec = spring(dampingRatio = 0.88f, stiffness = 220f)
                )
            }
        } else {
            listState.animateScrollToItem((targetIdx - 1).coerceAtLeast(0))
        }
    }

    LaunchedEffect(activeIdx) {
        if (activeIdx >= 0 && System.currentTimeMillis() >= manualScrollUntilMs) {
            centerActiveLyric(activeIdx)
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(top = 28.dp, bottom = 104.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            itemsIndexed(lines) { idx, line ->
                val isActive = idx == activeIdx
                val dist = if (activeIdx >= 0) abs(idx - activeIdx) else 1
                val targetAlpha = when {
                    !lyr.hasSync -> 0.88f
                    showReturnPill -> if (isActive) 1f else 0.68f
                    isActive -> 1f
                    dist == 1 -> 0.56f
                    dist == 2 -> 0.34f
                    else -> 0.20f
                }
                val color by animateColorAsState(
                    targetValue = Color.White.copy(alpha = targetAlpha),
                    animationSpec = tween(260),
                    label = "lyric_color"
                )
                val scale by animateFloatAsState(
                    targetValue = if (isActive) 1.045f else 1f,
                    animationSpec = spring(dampingRatio = 0.80f, stiffness = 300f),
                    label = "lyric_scale"
                )
                val blurDp by animateDpAsState(
                    targetValue = when {
                        Build.VERSION.SDK_INT < Build.VERSION_CODES.S -> 0.dp
                        !lyr.hasSync || showReturnPill -> 0.dp
                        dist == 0 -> 0.dp
                        dist == 1 -> 0.7.dp
                        dist == 2 -> 1.6.dp
                        else -> 2.5.dp
                    },
                    animationSpec = tween(260),
                    label = "lyric_depth_blur"
                )

                val modifierLine = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .combinedClickable(
                        onClick = {
                            if (lyr.hasSync) {
                                manualScrollUntilMs = 0L
                                showReturnPill = false
                                val sc = lyr.timeScale.takeIf { it > 0.0 } ?: 1.0
                                val seekTarget = ((line.timeSec - lyr.offsetSec) / sc).coerceAtLeast(0.0)
                                onSeekSec(seekTarget)
                            }
                        },
                        onLongClick = {
                            if (!line.isInstrumental && line.text.isNotBlank()) {
                                shareQuoteText = line.text
                            }
                        }
                    )
                    .padding(vertical = 4.dp, horizontal = 4.dp)
                    .let { base -> if (blurDp > 0.1.dp) base.blur(blurDp) else base }
                    .graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                        transformOrigin = TransformOrigin(0f, 0.5f)
                    }

                if (line.isInstrumental) {
                    BreathingInterludeDots(
                        active = isActive,
                        animate = animateDots,
                        alpha = targetAlpha,
                        modifier = modifierLine.padding(vertical = 6.dp)
                    )
                } else {
                    Text(
                        text = line.text,
                        color = color,
                        fontSize = 23.sp,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 31.sp,
                        modifier = modifierLine
                    )
                }
            }
        }

        val scope = rememberCoroutineScope()
        AnimatedVisibility(
            visible = showReturnPill && activeIdx >= 0,
            enter = fadeIn(tween(180)) + slideInVertically { 20 },
            exit = fadeOut(tween(160)) + slideOutVertically { 20 },
            modifier = Modifier.align(Alignment.BottomEnd).padding(bottom = 8.dp)
        ) {
            Box(
                modifier = Modifier
                    .originGlassSurface(
                        shape = CircleShape,
                        tintColor = Color.Black,
                        tintAlpha = 0.72f,
                        accentColor = aura.rimTint
                    )
                    .clickable {
                        manualScrollUntilMs = 0L
                        showReturnPill = false
                        scope.launch { centerActiveLyric(activeIdx) }
                    }
                    .padding(horizontal = 15.dp, vertical = 9.dp)
            ) {
                Text(
                    text = "Kembali ke Live",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }

    val quote = shareQuoteText
    val track = uiState.currentTrack
    if (quote != null && track != null) {
        LyricShareOriginCardDialog(
            quote = quote,
            track = track,
            artUrl = artUrl,
            aura = aura,
            onNotify = onNotify,
            onDismiss = { shareQuoteText = null }
        )
    }
}

@Composable
private fun BreathingInterludeDots(
    active: Boolean,
    animate: Boolean,
    alpha: Float,
    modifier: Modifier = Modifier
) {
    val phase = if (active && animate) {
        rememberInfiniteTransition(label = "dots_breath").animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Reverse),
            label = "dot_p"
        ).value
    } else 0.5f

    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        for (i in 0..2) {
            val dotAlpha = if (active) {
                (0.45f + 0.55f * (1f - abs(phase - i * 0.35f)).coerceIn(0f, 1f))
            } else alpha * 0.75f
            val dotSize = if (active) 9.dp else 7.dp
            Box(
                modifier = Modifier
                    .size(dotSize)
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = dotAlpha.coerceIn(0.2f, 1f)))
            )
        }
    }
}

@Composable
private fun LyricShareOriginCardDialog(
    quote: String,
    track: CanonicalTrack,
    artUrl: String?,
    aura: AuraPaletteColors,
    onNotify: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val formatted = "“$quote”\n— ${track.title} · ${track.artist} (NESS Music)"

    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .originGlassSurface(
                    shape = RoundedCornerShape(24.dp),
                    tintColor = aura.primary,
                    tintAlpha = 0.86f,
                    accentColor = aura.rimTint,
                    borderWidth = 1.2.dp,
                    pressGlow = 0.14f
                )
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Kartu Lirik Origin", color = Color.White.copy(alpha = 0.76f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                BouncyIconButton(
                    icon = Icons.Rounded.Close,
                    contentDescription = "Tutup",
                    onClick = onDismiss,
                    size = 32.dp,
                    iconSize = 18.dp
                )
            }

            Text(
                text = "“$quote”",
                color = Color.White,
                fontSize = 21.sp,
                fontWeight = FontWeight.Bold,
                lineHeight = 29.sp
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CrossfadeCoverArt(
                    url = artUrl,
                    modifier = Modifier.size(44.dp),
                    shape = RoundedCornerShape(10.dp),
                    iconSize = 18.dp
                )
                Column(Modifier.weight(1f)) {
                    Text(track.title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(track.artist, color = Color.White.copy(alpha = 0.76f), fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        cm?.setPrimaryClip(ClipData.newPlainText("NESS Lirik", formatted))
                        onNotify("Lirik disalin ke clipboard")
                        onDismiss()
                    },
                    modifier = Modifier.weight(1f),
                    shape = CircleShape,
                    border = BorderStroke(0.9.dp, Color.White.copy(alpha = 0.32f))
                ) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Salin", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                }
                Button(
                    onClick = {
                        val send = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, formatted)
                        }
                        context.startActivity(Intent.createChooser(send, "Bagikan Lirik"))
                        onDismiss()
                    },
                    modifier = Modifier.weight(1f),
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = NessColors.AccentInk)
                ) {
                    Icon(Icons.Rounded.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Bagikan", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
            }
        }
    }
}
