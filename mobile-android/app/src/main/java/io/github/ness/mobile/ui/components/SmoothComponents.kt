package io.github.ness.mobile.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Cast
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.SubcomposeAsyncImage
import coil.request.ImageRequest
import io.github.ness.mobile.ui.theme.NessColors
import io.github.ness.mobile.ui.theme.NessMotion

fun formatTimeMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val min = totalSec / 60L
    val sec = totalSec % 60L
    return "$min:${sec.toString().padStart(2, '0')}"
}

fun formatTimeSec(sec: Double): String = formatTimeMs((sec * 1000.0).toLong())

/**
 * OriginOS 7 Tactile Gel-Cushion Press modifier:
 * smoothly squishes to [scaleDown] under finger press and rebounds with soft spring physics.
 */
fun Modifier.softGelClickable(
    scaleDown: Float = 0.965f,
    haptic: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit
): Modifier = composed {
    val haptics = LocalHapticFeedback.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed && enabled) scaleDown else 1f,
        animationSpec = NessMotion.GelPressSpring,
        label = "soft_gel_scale"
    )
    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clickable(
            interactionSource = interactionSource,
            indication = null,
            enabled = enabled
        ) {
            if (haptic) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            onClick()
        }
}

/**
 * OriginOS 7 Sliding Refractive Glass Segmented Control.
 * Glides a luminous glass pill smoothly behind the selected segment.
 */
@Composable
fun <T> SlidingGlassSegmentedControl(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 36.dp,
    accentRim: Color = Color.White
) {
    if (options.isEmpty()) return
    val selectedIdx = options.indexOfFirst { it.first == selected }.coerceAtLeast(0)

    BoxWithConstraints(
        modifier = modifier
            .height(height)
            .originGlassSurface(
                shape = CircleShape,
                tintColor = Color(0xFF141622),
                tintAlpha = 0.56f,
                accentColor = accentRim,
                borderWidth = 0.85.dp
            )
            .padding(3.dp)
    ) {
        val segWidth = maxWidth / options.size
        val pillOffset by animateDpAsState(
            targetValue = segWidth * selectedIdx,
            animationSpec = NessMotion.PillGlideSpring,
            label = "seg_pill_offset"
        )

        Box(
            modifier = Modifier
                .offset(x = pillOffset)
                .width(segWidth)
                .fillMaxHeight()
                .originGlassSurface(
                    shape = CircleShape,
                    tintColor = Color.White.copy(alpha = 0.24f),
                    tintAlpha = 0.24f,
                    accentColor = accentRim,
                    borderWidth = 0.75.dp,
                    pressGlow = 0.14f
                )
        )

        Row(
            modifier = Modifier.fillMaxSize(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            options.forEach { (value, label) ->
                val isSelected = value == selected
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(CircleShape)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null
                        ) { onSelect(value) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label,
                        color = if (isSelected) Color.White else NessColors.TextSecondary.copy(alpha = 0.78f),
                        fontSize = 12.sp,
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 6.dp)
                    )
                }
            }
        }
    }
}

/**
 * 3-bar soft animated equalizer indicator shown on active tracks across Home, Search, Library, and Queue.
 */
@Composable
fun AnimatedMiniEqualizerBars(
    isPlaying: Boolean,
    modifier: Modifier = Modifier,
    color: Color = NessColors.Emerald
) {
    val heights = if (isPlaying) {
        val transition = rememberInfiniteTransition(label = "mini_eq")
        val h1 by transition.animateFloat(
            initialValue = 0.30f,
            targetValue = 0.96f,
            animationSpec = infiniteRepeatable(tween(420, easing = LinearEasing), RepeatMode.Reverse),
            label = "eq1"
        )
        val h2 by transition.animateFloat(
            initialValue = 0.92f,
            targetValue = 0.28f,
            animationSpec = infiniteRepeatable(tween(520, easing = LinearEasing), RepeatMode.Reverse),
            label = "eq2"
        )
        val h3 by transition.animateFloat(
            initialValue = 0.44f,
            targetValue = 0.88f,
            animationSpec = infiniteRepeatable(tween(360, easing = LinearEasing), RepeatMode.Reverse),
            label = "eq3"
        )
        listOf(h1, h2, h3)
    } else {
        listOf(0.45f, 0.70f, 0.38f)
    }

    Row(
        modifier = modifier.height(14.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        heights.forEach { frac ->
            Box(
                modifier = Modifier
                    .width(2.6.dp)
                    .fillMaxHeight(frac.coerceIn(0.25f, 1f))
                    .clip(CircleShape)
                    .background(color)
            )
        }
    }
}

@Composable
fun CrossfadeCoverArt(
    url: String?,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(14.dp),
    iconSize: Dp = 28.dp
) {
    Box(
        modifier = modifier
            .clip(shape)
            .background(NessColors.SurfaceRaised),
        contentAlignment = Alignment.Center
    ) {
        Crossfade(
            targetState = url.orEmpty(),
            animationSpec = tween(durationMillis = 320),
            label = "cover_crossfade"
        ) { targetUrl ->
            if (targetUrl.isNotBlank()) {
                SubcomposeAsyncImage(
                    model = ImageRequest.Builder(LocalContext.current)
                        .data(targetUrl)
                        .crossfade(280)
                        .build(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                    loading = {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.MusicNote,
                                contentDescription = null,
                                tint = NessColors.TextMuted.copy(alpha = 0.5f),
                                modifier = Modifier.size(iconSize)
                            )
                        }
                    },
                    error = {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.MusicNote,
                                contentDescription = null,
                                tint = NessColors.TextMuted.copy(alpha = 0.5f),
                                modifier = Modifier.size(iconSize)
                            )
                        }
                    }
                )
            } else {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Rounded.MusicNote,
                        contentDescription = null,
                        tint = NessColors.TextMuted.copy(alpha = 0.55f),
                        modifier = Modifier.size(iconSize)
                    )
                }
            }
        }
    }
}

@Composable
fun BouncyIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = NessColors.TextPrimary,
    containerColor: Color = Color.Transparent,
    size: Dp = 48.dp,
    iconSize: Dp = 24.dp,
    haptic: Boolean = false
) {
    val haptics = LocalHapticFeedback.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.90f else 1f,
        animationSpec = NessMotion.GelPressSpring,
        label = "btn_scale"
    )

    Box(
        modifier = modifier
            .size(size)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(CircleShape)
            .background(containerColor)
            .clickable(
                interactionSource = interactionSource,
                indication = null
            ) {
                if (haptic) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size(iconSize)
        )
    }
}

@Composable
fun DeviceStatusPill(
    activeTarget: String,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val borderColor by animateColorAsState(
        targetValue = when (activeTarget) {
            "cast" -> NessColors.Emerald.copy(alpha = 0.55f)
            "phone" -> NessColors.Blue.copy(alpha = 0.60f)
            else -> NessColors.BorderStrong
        },
        animationSpec = tween(260),
        label = "pill_border"
    )
    val contentColor by animateColorAsState(
        targetValue = when (activeTarget) {
            "cast" -> NessColors.Emerald
            "phone" -> NessColors.Blue
            else -> NessColors.TextPrimary
        },
        animationSpec = tween(260),
        label = "pill_color"
    )
    val icon = when (activeTarget) {
        "cast" -> Icons.Rounded.Cast
        "phone" -> Icons.Rounded.Smartphone
        else -> Icons.Rounded.Computer
    }

    Surface(
        onClick = onClick,
        modifier = modifier
            .height(36.dp)
            .widthIn(max = 220.dp),
        shape = CircleShape,
        color = NessColors.SurfaceRaised.copy(alpha = 0.78f),
        border = BorderStroke(0.9.dp, borderColor)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = contentColor,
                modifier = Modifier.size(16.dp)
            )
            AnimatedContent(
                targetState = label,
                transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(140)) },
                label = "device_label_anim"
            ) { txt ->
                Text(
                    text = txt,
                    color = contentColor,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}
