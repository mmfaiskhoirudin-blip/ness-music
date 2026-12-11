package io.github.ness.mobile.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sin
import kotlin.random.Random

/**
 * Deterministic musical waveform generator per track key.
 * Produces smooth, balanced acoustic capsule amplitudes in `[0.16f, 1.0f]`.
 */
object WaveformGenerator {
    fun generateBars(seedKey: String, count: Int = 48): List<Float> {
        val safeCount = count.coerceIn(12, 96)
        val seed = seedKey.hashCode().toLong() * 0x5DEECE66DL + 0xBL
        val rng = Random(seed)
        val raw = FloatArray(safeCount) { idx ->
            val t = idx.toFloat() / (safeCount - 1).coerceAtLeast(1).toFloat()
            // Intro/outro musical taper + two gentle chorus swells
            val envelope = (0.34f + 0.56f * sin(t * Math.PI).toFloat() + 0.14f * sin(t * Math.PI * 3.0).toFloat())
                .coerceIn(0.24f, 1.0f)
            val jitter = 0.42f + rng.nextFloat() * 0.68f
            (envelope * jitter).coerceIn(0.16f, 1.0f)
        }
        // Smooth 3-point weighted moving average for crisp acoustic continuity
        return List(safeCount) { i ->
            val prev = raw.getOrElse(i - 1) { raw[i] }
            val next = raw.getOrElse(i + 1) { raw[i] }
            (prev * 0.24f + raw[i] * 0.52f + next * 0.24f).coerceIn(0.16f, 1.0f)
        }
    }
}

/**
 * Interactive Namida-inspired Waveform Scrubber:
 * - Tap or drag smoothly across 48 acoustic bars
 * - Gaussian wave swell distortion around the user's thumb while scrubbing
 * - Floating Origin Glass timestamp pill during scrub + gentle haptic ticks
 */
@Composable
fun WaveformScrubber(
    seedKey: String,
    progress: Float,
    durationMs: Long,
    onSeekToRatio: (Float) -> Unit,
    modifier: Modifier = Modifier,
    activeColor: Color = Color.White,
    accentRim: Color = Color.White
) {
    val bars = remember(seedKey) { WaveformGenerator.generateBars(seedKey, 48) }
    val haptics = LocalHapticFeedback.current
    var scrubbing by remember(seedKey) { mutableStateOf(false) }
    var scrubRatio by remember(seedKey) { mutableFloatStateOf(progress.coerceIn(0f, 1f)) }
    var lastHapticBar by remember(seedKey) { mutableIntStateOf(-1) }

    val shownRatio = (if (scrubbing) scrubRatio else progress).coerceIn(0f, 1f)
    val durMs = durationMs.coerceAtLeast(0L)
    val shownMs = (shownRatio * durMs).toLong()

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.Center
        ) {
            androidx.compose.animation.AnimatedVisibility(
                visible = scrubbing,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.align(Alignment.TopCenter)
            ) {
                Box(
                    modifier = Modifier
                        .originGlassSurface(
                            shape = CircleShape,
                            tintColor = Color(0xFF151824),
                            tintAlpha = 0.86f,
                            accentColor = accentRim
                        )
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = "${formatTimeMs(shownMs)} / ${formatTimeMs(durMs)}",
                        color = Color.White,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 18.dp)
                    .height(42.dp)
                    .pointerInput(seedKey, durMs) {
                        detectTapGestures { offset ->
                            val r = (offset.x / size.width.toFloat().coerceAtLeast(1f)).coerceIn(0f, 1f)
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onSeekToRatio(r)
                        }
                    }
                    .pointerInput(seedKey, durMs) {
                        detectHorizontalDragGestures(
                            onDragStart = { startOffset ->
                                scrubbing = true
                                val r = (startOffset.x / size.width.toFloat().coerceAtLeast(1f)).coerceIn(0f, 1f)
                                scrubRatio = r
                                lastHapticBar = (r * bars.size).toInt()
                            },
                            onDragEnd = {
                                onSeekToRatio(scrubRatio)
                                scrubbing = false
                                lastHapticBar = -1
                            },
                            onDragCancel = {
                                scrubbing = false
                                lastHapticBar = -1
                            },
                            onHorizontalDrag = { change, _ ->
                                change.consume()
                                val r = (change.position.x / size.width.toFloat().coerceAtLeast(1f)).coerceIn(0f, 1f)
                                scrubRatio = r
                                val barIdx = (r * bars.size).toInt()
                                if (abs(barIdx - lastHapticBar) >= 4) {
                                    lastHapticBar = barIdx
                                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                }
                            }
                        )
                    }
            ) {
                val w = size.width
                val h = size.height
                if (w <= 2f || h <= 2f || bars.isEmpty()) return@Canvas

                val step = w / bars.size.toFloat()
                val barWidth = (step * 0.56f).coerceIn(2.5f, 8f)
                val centerY = h / 2f
                val playX = shownRatio * w

                bars.forEachIndexed { idx, amp ->
                    val barCenterX = idx * step + step * 0.5f
                    val distRatio = abs(barCenterX - playX) / w.coerceAtLeast(1f)
                    val swell = if (scrubbing) {
                        1f + 0.26f * exp(-distRatio * distRatio * 220f)
                    } else 1f
                    val barHeight = (h * amp * swell).coerceIn(4.dp.toPx(), h)
                    val topY = centerY - barHeight / 2f
                    val isPlayed = barCenterX <= playX

                    drawRoundRect(
                        color = if (isPlayed) activeColor else Color.White.copy(alpha = 0.21f),
                        topLeft = Offset(barCenterX - barWidth / 2f, topY),
                        size = Size(barWidth, barHeight),
                        cornerRadius = CornerRadius(barWidth / 2f, barWidth / 2f)
                    )
                }

                // Crisp luminous playhead needle
                val needleWidth = if (scrubbing) 3.5.dp.toPx() else 2.5.dp.toPx()
                val needleX = playX.coerceIn(needleWidth, w - needleWidth)
                drawRoundRect(
                    color = accentRim.copy(alpha = 0.45f),
                    topLeft = Offset(needleX - needleWidth * 1.4f, 0f),
                    size = Size(needleWidth * 2.8f, h),
                    cornerRadius = CornerRadius(needleWidth, needleWidth)
                )
                drawRoundRect(
                    color = Color.White,
                    topLeft = Offset(needleX - needleWidth / 2f, 2.dp.toPx()),
                    size = Size(needleWidth, h - 4.dp.toPx()),
                    cornerRadius = CornerRadius(needleWidth / 2f, needleWidth / 2f)
                )
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = formatTimeMs(shownMs),
                color = Color.White.copy(alpha = 0.72f),
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
            Text(
                text = formatTimeMs(durMs),
                color = Color.White.copy(alpha = 0.72f),
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
        }
    }
}
