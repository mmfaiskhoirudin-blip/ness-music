package io.github.ness.mobile.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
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
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.AudioFxPreset
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.PlayerStage
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.LivingAuraBackdrop
import io.github.ness.mobile.ui.components.formatTimeMs
import io.github.ness.mobile.ui.theme.NessColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Flagship Full-Screen Player (Spotify + Metrolist + Apple Liquid Glass):
 * - 1:1 Vertical Swipe-Down to collapse
 * - Horizontal Swipe Left/Right on Album Cover to skip Next/Previous with spring snap
 * - Stream Quality / Offline Badge (`OPUS · 160 kbps` / `OFFLINE`) + 1-Tap Offline Download + `⋮` Menu
 * - Tappable Artist name -> opens artist songs
 */
@Composable
fun FullPlayerOverlay(
    uiState: NessUiState,
    aura: AuraPaletteColors,
    artUrl: String?,
    vm: NessViewModel,
    onCollapse: () -> Unit
) {
    val track = uiState.currentTrack
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val dragOffsetY = remember { Animatable(0f) }
    val coverDragX = remember { Animatable(0f) }

    val artScale by animateFloatAsState(
        targetValue = if (uiState.isPlaying) 1f else 0.92f,
        animationSpec = spring(dampingRatio = 0.76f, stiffness = Spring.StiffnessMediumLow),
        label = "player_art_scale"
    )
    val targetTag = when (uiState.outputMode) {
        ActiveOutputMode.LAN_CAST -> "cast"
        ActiveOutputMode.CLOUD_REMOTE, ActiveOutputMode.LAN_DESKTOP -> "desktop"
        ActiveOutputMode.LOCAL_PHONE -> "phone"
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .offset { IntOffset(0, dragOffsetY.value.roundToInt().coerceAtLeast(0)) }
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragEnd = {
                        scope.launch {
                            if (dragOffsetY.value > 210f) {
                                dragOffsetY.animateTo(1400f, tween(210, easing = FastOutSlowInEasing))
                                onCollapse()
                                dragOffsetY.snapTo(0f)
                            } else {
                                dragOffsetY.animateTo(0f, spring(dampingRatio = 0.84f, stiffness = Spring.StiffnessMediumLow))
                            }
                        }
                    },
                    onDragCancel = {
                        scope.launch { dragOffsetY.animateTo(0f, spring(dampingRatio = 0.84f, stiffness = Spring.StiffnessMediumLow)) }
                    },
                    onVerticalDrag = { _, dragAmount ->
                        val next = (dragOffsetY.value + dragAmount).coerceAtLeast(0f)
                        scope.launch { dragOffsetY.snapTo(next) }
                    }
                )
            }
    ) {
        LivingAuraBackdrop(aura = aura)

        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 22.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            // Top Bar + Glass Stage Switcher
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .width(40.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.32f))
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
                        onClick = { vm.openDeviceSheet(true) }
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        BouncyIconButton(
                            icon = Icons.Rounded.Tune,
                            contentDescription = "Efek audio & timer",
                            onClick = { vm.openFxSheet(true) },
                            tint = if (uiState.audioFx != AudioFxPreset.NORMAL || uiState.sleepTimerRemainingMin != null) NessColors.Emerald else NessColors.TextPrimary,
                            size = 40.dp,
                            iconSize = 21.dp,
                            haptic = true
                        )
                        if (track != null) {
                            BouncyIconButton(
                                icon = Icons.Rounded.MoreVert,
                                contentDescription = "Menu lagu",
                                onClick = { vm.openTrackContextMenu(track) },
                                size = 40.dp,
                                iconSize = 21.dp
                            )
                        }
                    }
                }

                // Segmented Switcher: Sampul | Lirik | Antrean
                Row(
                    modifier = Modifier
                        .fillMaxWidth(0.78f)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.09f))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    listOf(
                        PlayerStage.COVER to "Sampul",
                        PlayerStage.LYRICS to "Lirik",
                        PlayerStage.QUEUE to "Antrean (${uiState.queue.size})"
                    ).forEach { (stage, label) ->
                        val active = uiState.playerStage == stage
                        Surface(
                            onClick = { vm.setPlayerStage(stage) },
                            modifier = Modifier.weight(1f).height(32.dp),
                            shape = CircleShape,
                            color = if (active) Color.White.copy(alpha = 0.22f) else Color.Transparent,
                            border = if (active) BorderStroke(0.6.dp, Color.White.copy(alpha = 0.35f)) else null
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = label,
                                    color = if (active) Color.White else Color.White.copy(alpha = 0.62f),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
            }

            // Middle Stage
            AnimatedContent(
                targetState = uiState.playerStage,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(vertical = 10.dp),
                transitionSpec = {
                    val dir = if (targetState.ordinal >= initialState.ordinal) 1 else -1
                    (fadeIn(tween(230, easing = FastOutSlowInEasing)) +
                        slideInHorizontally(tween(230, easing = FastOutSlowInEasing)) { dir * 36 })
                        .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(150)) { -dir * 28 })
                },
                label = "player_stage_content"
            ) { stage ->
                when (stage) {
                    PlayerStage.COVER -> {
                        Box(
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
                                                        vm.nextTrack()
                                                        coverDragX.snapTo(0f)
                                                    }
                                                    coverDragX.value > 150f -> {
                                                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                        coverDragX.animateTo(420f, tween(130))
                                                        vm.prevTrack()
                                                        coverDragX.snapTo(0f)
                                                    }
                                                    else -> {
                                                        coverDragX.animateTo(0f, spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMedium))
                                                    }
                                                }
                                            }
                                        },
                                        onDragCancel = {
                                            scope.launch { coverDragX.animateTo(0f, spring()) }
                                        },
                                        onHorizontalDrag = { _, delta ->
                                            scope.launch { coverDragX.snapTo((coverDragX.value + delta).coerceIn(-380f, 380f)) }
                                        }
                                    )
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            CrossfadeCoverArt(
                                url = artUrl,
                                modifier = Modifier
                                    .fillMaxWidth(0.86f)
                                    .aspectRatio(1f)
                                    .offset { IntOffset(coverDragX.value.roundToInt(), 0) }
                                    .graphicsLayer {
                                        scaleX = artScale
                                        scaleY = artScale
                                        rotationZ = (coverDragX.value / 45f).coerceIn(-7f, 7f)
                                    }
                                    .shadow(24.dp, RoundedCornerShape(24.dp), ambientColor = aura.primary, spotColor = aura.primary),
                                shape = RoundedCornerShape(24.dp),
                                iconSize = 60.dp
                            )
                            if (uiState.isBuffering) {
                                Box(
                                    modifier = Modifier
                                        .size(56.dp)
                                        .clip(CircleShape)
                                        .background(Color.Black.copy(alpha = 0.56f)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    CircularProgressIndicator(color = Color.White, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
                                }
                            }
                        }
                    }
                    PlayerStage.LYRICS -> {
                        SyncedLyricsStage(
                            uiState = uiState,
                            onSeekSec = { targetSec ->
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                vm.seekToMs((targetSec * 1000.0).toLong())
                            }
                        )
                    }
                    PlayerStage.QUEUE -> {
                        PlayerQueueStage(uiState = uiState, vm = vm)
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
                                color = Color.White.copy(alpha = 0.74f),
                                fontSize = 15.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier
                                    .weight(1f, fill = false)
                                    .clip(RoundedCornerShape(6.dp))
                                    .clickable(enabled = !track?.artist.isNullOrBlank()) {
                                        onCollapse()
                                        vm.runSearch(track?.artist)
                                    }
                            )
                            val badge = when {
                                uiState.isTrackDownloaded(track) -> "OFFLINE"
                                uiState.activeStreamBadge.isNotBlank() -> uiState.activeStreamBadge
                                else -> ""
                            }
                            if (badge.isNotBlank()) {
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = if (badge == "OFFLINE") NessColors.EmeraldSoft else Color.White.copy(alpha = 0.12f)
                                ) {
                                    Text(
                                        text = badge,
                                        color = if (badge == "OFFLINE") NessColors.Emerald else Color.White.copy(alpha = 0.82f),
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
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
                                    onClick = { vm.toggleDownloadTrack(track) },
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
                            onClick = { vm.toggleLikeCurrent() },
                            tint = if (liked) NessColors.HeartPink else Color.White.copy(alpha = 0.78f),
                            size = 42.dp,
                            iconSize = 22.dp,
                            haptic = true
                        )
                    }
                }

                // Scrubber
                val durMs = uiState.durationMs.coerceAtLeast(0L)
                var scrubbing by remember { mutableStateOf(false) }
                var scrubRatio by remember { mutableFloatStateOf(0f) }
                val liveRatio = if (durMs > 0L) (uiState.positionMs.toFloat() / durMs.toFloat()).coerceIn(0f, 1f) else 0f
                val sliderVal = if (scrubbing) scrubRatio else liveRatio

                Column {
                    Slider(
                        value = sliderVal,
                        onValueChange = {
                            scrubbing = true
                            scrubRatio = it
                        },
                        onValueChangeFinished = {
                            if (durMs > 0L) vm.seekToMs((scrubRatio * durMs).toLong())
                            scrubbing = false
                        },
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White,
                            activeTrackColor = Color.White,
                            inactiveTrackColor = Color.White.copy(alpha = 0.20f)
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        val shownMs = if (scrubbing) (scrubRatio * durMs).toLong() else uiState.positionMs
                        Text(formatTimeMs(shownMs), color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp)
                        Text(formatTimeMs(durMs), color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp)
                    }
                }

                // Transport Controls
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    BouncyIconButton(
                        icon = Icons.Rounded.Shuffle,
                        contentDescription = "Acak",
                        onClick = { vm.toggleShuffle() },
                        tint = if (uiState.shuffle) NessColors.Emerald else Color.White.copy(alpha = 0.68f),
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipPrevious,
                        contentDescription = "Sebelumnya",
                        onClick = { vm.prevTrack() },
                        size = 52.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (uiState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Putar atau jeda",
                        onClick = { vm.togglePlay() },
                        tint = NessColors.AccentInk,
                        containerColor = Color.White,
                        size = 68.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipNext,
                        contentDescription = "Berikutnya",
                        onClick = { vm.nextTrack() },
                        size = 52.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (uiState.repeatMode == "one") Icons.Rounded.RepeatOne else Icons.Rounded.Repeat,
                        contentDescription = "Ulangi",
                        onClick = { vm.cycleRepeat() },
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
                        onClick = { vm.setVolume(if (uiState.volume <= 0.01f) 0.85f else 0f) },
                        tint = Color.White.copy(alpha = 0.72f),
                        size = 38.dp,
                        iconSize = 20.dp
                    )
                    Slider(
                        value = uiState.volume,
                        onValueChange = { vm.setVolume(it) },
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
    vm: NessViewModel
) {
    if (uiState.queue.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("Antrean kosong.", color = Color.White.copy(alpha = 0.65f), fontSize = 15.sp)
        }
        return
    }
    LazyColumn(
        contentPadding = PaddingValues(vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        itemsIndexed(uiState.queue, key = { i, t -> "pq_${t.stableKey}_$i" }) { idx, tr ->
            val isCur = idx == uiState.queueIndex
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(if (isCur) Color.White.copy(alpha = 0.14f) else Color.Transparent)
                    .clickable { vm.playQueueIndex(idx) }
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CrossfadeCoverArt(
                    url = vm.resolveArtworkUrl(tr.thumbnail),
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
                        color = Color.White.copy(alpha = 0.66f),
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun SyncedLyricsStage(
    uiState: NessUiState,
    onSeekSec: (Double) -> Unit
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

    LaunchedEffect(listState.isScrollInProgress) {
        if (listState.isScrollInProgress && lyr.hasSync) {
            manualScrollUntilMs = System.currentTimeMillis() + 4500L
            showReturnPill = true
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

    LaunchedEffect(activeIdx) {
        if (activeIdx >= 0 && System.currentTimeMillis() >= manualScrollUntilMs) {
            val targetIdx = (activeIdx - 2).coerceAtLeast(0)
            listState.animateScrollToItem(targetIdx)
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(top = 24.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            itemsIndexed(lines) { idx, line ->
                val isActive = idx == activeIdx
                val isNear = activeIdx >= 0 && abs(idx - activeIdx) == 1
                val color by animateColorAsState(
                    targetValue = when {
                        isActive -> Color.White
                        isNear -> Color.White.copy(alpha = 0.56f)
                        else -> Color.White.copy(alpha = 0.26f)
                    },
                    animationSpec = tween(220),
                    label = "lyric_color"
                )
                val scale by animateFloatAsState(
                    targetValue = if (isActive) 1.045f else 1f,
                    animationSpec = spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow),
                    label = "lyric_scale"
                )
                val displayText = if (line.isInstrumental) {
                    if (line.kind == "intro") "··· INTRO ···" else "···"
                } else line.text
                Text(
                    text = displayText,
                    color = color,
                    fontSize = if (line.isInstrumental) 14.sp else 23.sp,
                    fontWeight = FontWeight.Bold,
                    lineHeight = if (line.isInstrumental) 20.sp else 31.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = lyr.hasSync) {
                            manualScrollUntilMs = 0L
                            showReturnPill = false
                            val sc = lyr.timeScale.takeIf { it > 0.0 } ?: 1.0
                            val seekTarget = ((line.timeSec - lyr.offsetSec) / sc).coerceAtLeast(0.0)
                            onSeekSec(seekTarget)
                        }
                        .padding(vertical = 4.dp, horizontal = 4.dp)
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            transformOrigin = TransformOrigin(0f, 0.5f)
                        }
                )
            }
        }

        val scope = rememberCoroutineScope()
        AnimatedVisibility(
            visible = showReturnPill && activeIdx >= 0,
            enter = fadeIn(tween(180)) + slideInVertically { 20 },
            exit = fadeOut(tween(160)) + slideOutVertically { 20 },
            modifier = Modifier.align(Alignment.BottomEnd).padding(bottom = 8.dp)
        ) {
            Surface(
                onClick = {
                    manualScrollUntilMs = 0L
                    showReturnPill = false
                    scope.launch { listState.animateScrollToItem((activeIdx - 2).coerceAtLeast(0)) }
                },
                shape = CircleShape,
                color = Color.Black.copy(alpha = 0.62f),
                border = BorderStroke(0.8.dp, Color.White.copy(alpha = 0.34f))
            ) {
                Text(
                    text = "Kembali ke Live",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                )
            }
        }
    }
}
