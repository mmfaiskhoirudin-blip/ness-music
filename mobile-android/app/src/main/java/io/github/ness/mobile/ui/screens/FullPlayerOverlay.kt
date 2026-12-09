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
import androidx.compose.animation.slideInVertically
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
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Lyrics
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.RepeatOne
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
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
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.formatTimeMs
import io.github.ness.mobile.ui.theme.NessColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Full-Screen Expandable Now-Playing & Synced Lyrics Overlay.
 * Built with 1:1 finger swipe-down dismissal + spring physics snap + smooth artwork/lyrics transition.
 */
@Composable
fun FullPlayerOverlay(
    uiState: NessUiState,
    artUrl: String?,
    deviceLabel: String,
    onCollapse: () -> Unit,
    onOpenDevices: () -> Unit,
    onToggleLyrics: (Boolean) -> Unit,
    onTogglePlay: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onToggleShuffle: () -> Unit,
    onCycleRepeat: () -> Unit,
    onToggleLike: () -> Unit,
    onSeekSec: (Double) -> Unit,
    onVolumeChange: (Float) -> Unit,
    onToggleMute: () -> Unit
) {
    val snap = uiState.snapshot
    val track = snap?.track
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val dragOffsetY = remember { Animatable(0f) }

    val artScale by animateFloatAsState(
        targetValue = if (snap?.isPlaying == true) 1f else 0.94f,
        animationSpec = spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow),
        label = "player_art_scale"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .offset { IntOffset(0, dragOffsetY.value.roundToInt().coerceAtLeast(0)) }
            .background(NessColors.Background)
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragEnd = {
                        scope.launch {
                            if (dragOffsetY.value > 220f) {
                                dragOffsetY.animateTo(
                                    targetValue = 1200f,
                                    animationSpec = tween(220, easing = FastOutSlowInEasing)
                                )
                                onCollapse()
                                dragOffsetY.snapTo(0f)
                            } else {
                                dragOffsetY.animateTo(
                                    targetValue = 0f,
                                    animationSpec = spring(
                                        dampingRatio = 0.85f,
                                        stiffness = Spring.StiffnessMediumLow
                                    )
                                )
                            }
                        }
                    },
                    onDragCancel = {
                        scope.launch {
                            dragOffsetY.animateTo(
                                0f,
                                spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow)
                            )
                        }
                    },
                    onVerticalDrag = { _, dragAmount ->
                        val next = (dragOffsetY.value + dragAmount).coerceAtLeast(0f)
                        scope.launch { dragOffsetY.snapTo(next) }
                    }
                )
            }
    ) {
        // Soft blurred atmospheric cover backdrop
        if (!artUrl.isNullOrBlank()) {
            CrossfadeCoverArt(
                url = artUrl,
                modifier = Modifier
                    .fillMaxSize()
                    .blur(64.dp)
                    .alpha(0.36f),
                shape = RoundedCornerShape(0.dp)
            )
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(
                            NessColors.Background.copy(alpha = 0.56f),
                            NessColors.Background.copy(alpha = 0.86f),
                            NessColors.Background.copy(alpha = 0.98f)
                        )
                    )
                )
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 22.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            // Drag handle + Top Bar
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    modifier = Modifier
                        .width(38.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.28f))
                )
                Spacer(Modifier.height(10.dp))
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
                        activeTarget = snap?.activeTarget ?: "desktop",
                        label = deviceLabel,
                        onClick = onOpenDevices
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.Lyrics,
                        contentDescription = "Tampilkan lirik",
                        onClick = { onToggleLyrics(!uiState.playerShowLyrics) },
                        tint = if (uiState.playerShowLyrics) NessColors.Emerald else NessColors.TextMuted,
                        size = 44.dp,
                        iconSize = 22.dp,
                        haptic = true
                    )
                }
            }

            // Middle Stage: smooth animated switch between Cover Artwork and Synced Lyrics!
            AnimatedContent(
                targetState = uiState.playerShowLyrics,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(vertical = 12.dp),
                transitionSpec = {
                    (fadeIn(tween(260, easing = FastOutSlowInEasing)) +
                        slideInVertically(tween(260, easing = FastOutSlowInEasing)) { if (targetState) 28 else -28 })
                        .togetherWith(
                            fadeOut(tween(180)) +
                                slideOutVertically(tween(180)) { if (targetState) -24 else 24 }
                        )
                },
                label = "player_stage_switch"
            ) { showLyrics ->
                if (!showLyrics) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        CrossfadeCoverArt(
                            url = artUrl,
                            modifier = Modifier
                                .fillMaxWidth(0.86f)
                                .aspectRatio(1f)
                                .graphicsLayer {
                                    scaleX = artScale
                                    scaleY = artScale
                                },
                            shape = RoundedCornerShape(22.dp),
                            iconSize = 56.dp
                        )
                    }
                } else {
                    SyncedLyricsStage(
                        uiState = uiState,
                        onSeekSec = { target ->
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onSeekSec(target)
                        }
                    )
                }
            }

            // Bottom Controls Section
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                // Title + Artist + Like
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
                        Text(
                            text = track?.artist?.ifBlank { "Putar dari Playlist atau Cari" } ?: "Putar dari Playlist atau Cari",
                            color = NessColors.TextMuted,
                            fontSize = 15.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    BouncyIconButton(
                        icon = if (snap?.liked == true) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                        contentDescription = "Sukai lagu",
                        onClick = onToggleLike,
                        tint = if (snap?.liked == true) NessColors.HeartPink else NessColors.TextMuted,
                        haptic = true
                    )
                }

                // Smooth Scrubber
                val durMs = (snap?.durationMs ?: 0L).coerceAtLeast(0L)
                var scrubbing by remember { mutableStateOf(false) }
                var scrubRatio by remember { mutableFloatStateOf(0f) }
                val liveRatio = if (durMs > 0L) (uiState.livePositionMs.toFloat() / durMs.toFloat()).coerceIn(0f, 1f) else 0f
                val sliderVal = if (scrubbing) scrubRatio else liveRatio

                Column {
                    Slider(
                        value = sliderVal,
                        onValueChange = {
                            scrubbing = true
                            scrubRatio = it
                        },
                        onValueChangeFinished = {
                            if (durMs > 0L) onSeekSec((scrubRatio * durMs) / 1000.0)
                            scrubbing = false
                        },
                        colors = SliderDefaults.colors(
                            thumbColor = NessColors.AccentWhite,
                            activeTrackColor = NessColors.AccentWhite,
                            inactiveTrackColor = Color.White.copy(alpha = 0.18f)
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        val shownMs = if (scrubbing) (scrubRatio * durMs).toLong() else uiState.livePositionMs
                        Text(formatTimeMs(shownMs), color = NessColors.TextMuted, fontSize = 12.sp)
                        Text(formatTimeMs(durMs), color = NessColors.TextMuted, fontSize = 12.sp)
                    }
                }

                // Transport Row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    BouncyIconButton(
                        icon = Icons.Rounded.Shuffle,
                        contentDescription = "Acak",
                        onClick = onToggleShuffle,
                        tint = if (snap?.shuffle == true) NessColors.Emerald else NessColors.TextMuted,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipPrevious,
                        contentDescription = "Sebelumnya",
                        onClick = onPrev,
                        size = 52.dp,
                        iconSize = 34.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (snap?.isPlaying == true) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Putar atau jeda",
                        onClick = onTogglePlay,
                        tint = NessColors.AccentInk,
                        containerColor = NessColors.AccentWhite,
                        size = 68.dp,
                        iconSize = 36.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = Icons.Rounded.SkipNext,
                        contentDescription = "Berikutnya",
                        onClick = onNext,
                        size = 52.dp,
                        iconSize = 34.dp,
                        haptic = true
                    )
                    BouncyIconButton(
                        icon = if (snap?.repeat == "one") Icons.Rounded.RepeatOne else Icons.Rounded.Repeat,
                        contentDescription = "Ulangi",
                        onClick = onCycleRepeat,
                        tint = if (snap?.repeat != null && snap.repeat != "off") NessColors.Emerald else NessColors.TextMuted,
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
                        icon = if (snap?.muted == true || (snap?.volume ?: 0.85f) <= 0.01f) Icons.AutoMirrored.Rounded.VolumeOff else Icons.AutoMirrored.Rounded.VolumeUp,
                        contentDescription = "Bisukan",
                        onClick = onToggleMute,
                        tint = if (snap?.muted == true) NessColors.Emerald else NessColors.TextMuted,
                        size = 40.dp,
                        iconSize = 20.dp
                    )
                    Slider(
                        value = if (snap?.muted == true) 0f else (snap?.volume ?: 0.85f),
                        onValueChange = onVolumeChange,
                        modifier = Modifier.weight(1f),
                        colors = SliderDefaults.colors(
                            thumbColor = NessColors.AccentWhite,
                            activeTrackColor = NessColors.AccentWhite,
                            inactiveTrackColor = Color.White.copy(alpha = 0.16f)
                        )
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
    val lyr = uiState.snapshot?.lyrics
    val lines = lyr?.lines.orEmpty()
    if (lines.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(
                text = "Lirik sinkron belum tersedia untuk lagu ini.",
                color = NessColors.TextMuted,
                fontSize = 15.sp
            )
        }
        return
    }

    val liveSec = uiState.livePositionMs / 1000.0
    val effSec = (liveSec * (lyr?.timeScale ?: 1.0) + (lyr?.offsetSec ?: 0.0)).coerceAtLeast(0.0)
    val activeIdx by remember(effSec, lines, lyr?.hasSync) {
        derivedStateOf {
            if (lyr?.hasSync != true) -1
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
    var manualScrollUntilMs by remember(lyr?.trackKey) { mutableLongStateOf(0L) }
    var showReturnPill by remember(lyr?.trackKey) { mutableStateOf(false) }

    LaunchedEffect(listState.isScrollInProgress) {
        if (listState.isScrollInProgress && lyr?.hasSync == true) {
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
            contentPadding = PaddingValues(top = 24.dp, bottom = 92.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            itemsIndexed(lines) { idx, line ->
                val isActive = idx == activeIdx
                val isNear = activeIdx >= 0 && abs(idx - activeIdx) == 1
                val color by animateColorAsState(
                    targetValue = when {
                        isActive -> Color.White
                        isNear -> Color.White.copy(alpha = 0.56f)
                        else -> Color.White.copy(alpha = 0.30f)
                    },
                    animationSpec = tween(220),
                    label = "lyric_color"
                )
                val scale by animateFloatAsState(
                    targetValue = if (isActive) 1.035f else 1f,
                    animationSpec = spring(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow),
                    label = "lyric_scale"
                )
                val displayText = if (line.isInstrumental) {
                    if (line.kind == "intro") "INTRO · INSTRUMENTAL" else "INSTRUMENTAL"
                } else {
                    line.text
                }
                Text(
                    text = displayText,
                    color = color,
                    fontSize = if (line.isInstrumental) 13.sp else 22.sp,
                    fontWeight = FontWeight.Bold,
                    lineHeight = if (line.isInstrumental) 18.sp else 30.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = lyr?.hasSync == true) {
                            manualScrollUntilMs = 0L
                            showReturnPill = false
                            val sc = (lyr?.timeScale ?: 1.0).takeIf { it > 0.0 } ?: 1.0
                            val off = lyr?.offsetSec ?: 0.0
                            val seekTarget = ((line.timeSec - off) / sc).coerceAtLeast(0.0)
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
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(bottom = 8.dp)
        ) {
            Surface(
                onClick = {
                    manualScrollUntilMs = 0L
                    showReturnPill = false
                    scope.launch {
                        listState.animateScrollToItem((activeIdx - 2).coerceAtLeast(0))
                    }
                },
                shape = CircleShape,
                color = NessColors.SurfaceRaised.copy(alpha = 0.94f),
                border = BorderStroke(1.dp, NessColors.BorderStrong)
            ) {
                Text(
                    text = "Kembali ke Live",
                    color = NessColors.TextPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                )
            }
        }
    }
}
