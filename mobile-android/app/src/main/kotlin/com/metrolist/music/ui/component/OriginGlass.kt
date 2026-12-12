package com.metrolist.music.ui.component

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.metrolist.music.constants.OriginGlassStyle
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect

val LocalRootHazeState = compositionLocalOf<HazeState?> { null }
val LocalOriginGlassEnabled = compositionLocalOf { true }
val LocalOriginGlassStyle = compositionLocalOf { OriginGlassStyle.NATURAL }
val LocalOpenNessConnect = compositionLocalOf<() -> Unit> { {} }

/**
 * OriginOS 7 Realistic Optical Liquid Glass:
 * - Real-time Haze backdrop refraction over scrolling album art & shelves
 * - Curved upper inner refraction sheen + subtle lower glass thickness shadow
 * - Size-exact diagonal Color-Tracking Dual Specular Rim
 */
fun Modifier.originLiquidGlass(
    hazeState: HazeState?,
    shape: Shape = RoundedCornerShape(26.dp),
    baseColor: Color = Color(0xFF101522),
    accentColor: Color = Color(0xFF38BDF8),
    borderWidth: Dp = 1.dp,
    enabled: Boolean = true,
): Modifier = composed {
    val glassEnabled = enabled && LocalOriginGlassEnabled.current
    val preset = LocalOriginGlassStyle.current
    if (!glassEnabled) {
        return@composed this
            .clip(shape)
            .background(baseColor)
    }

    val hazeStyle = remember(baseColor, preset) {
        HazeStyle(
            backgroundColor = baseColor,
            tints = listOf(
                HazeTint(baseColor.copy(alpha = preset.tintAlpha)),
                HazeTint(Color.White.copy(alpha = 0.045f)),
            ),
            blurRadius = preset.blurDp.dp,
            noiseFactor = 0.035f,
        )
    }

    val clipped = this.clip(shape)
    val refracted = if (hazeState != null) {
        clipped.hazeEffect(state = hazeState, style = hazeStyle)
    } else {
        clipped.background(baseColor.copy(alpha = (preset.tintAlpha + 0.34f).coerceIn(0.84f, 0.95f)))
    }

    refracted.drawOriginOpticalBevel(
        shape = shape,
        borderWidth = borderWidth,
        specularPeak = preset.specularPeak,
        bevelAlpha = preset.bevelAlpha,
        accentColor = accentColor,
    )
}

/**
 * Lightweight 120Hz surface rim & bevel without backdrop RenderNode cost (ideal for cards & album covers).
 */
fun Modifier.originOpticalRim(
    shape: Shape,
    borderWidth: Dp = 1.dp,
    specularPeak: Float = 0.38f,
    bevelAlpha: Float = 0.08f,
    accentColor: Color = Color.White,
): Modifier = drawOriginOpticalBevel(
    shape = shape,
    borderWidth = borderWidth,
    specularPeak = specularPeak,
    bevelAlpha = bevelAlpha,
    accentColor = accentColor,
)

private fun Modifier.drawOriginOpticalBevel(
    shape: Shape,
    borderWidth: Dp,
    specularPeak: Float,
    bevelAlpha: Float,
    accentColor: Color,
): Modifier = drawWithContent {
    drawContent()
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return@drawWithContent

    if (bevelAlpha > 0.01f) {
        drawRect(
            brush = Brush.verticalGradient(
                colors = listOf(
                    Color.White.copy(alpha = bevelAlpha),
                    Color.White.copy(alpha = bevelAlpha * 0.18f),
                    Color.Transparent,
                ),
                startY = 0f,
                endY = (h * 0.28f).coerceAtLeast(16f),
            ),
        )
    }

    drawRect(
        brush = Brush.verticalGradient(
            colors = listOf(
                Color.Transparent,
                Color.Black.copy(alpha = 0.14f),
            ),
            startY = (h * 0.80f).coerceAtMost(h - 1f),
            endY = h,
        ),
    )

    val rimBrush = Brush.linearGradient(
        0.0f to Color.White.copy(alpha = specularPeak),
        0.36f to Color.White.copy(alpha = 0.08f),
        0.68f to accentColor.copy(alpha = 0.06f),
        1.0f to accentColor.copy(alpha = (specularPeak * 0.42f).coerceIn(0.10f, 0.38f)),
        start = Offset.Zero,
        end = Offset(w, h),
    )
    drawRimShape(shape, rimBrush, borderWidth.toPx())
}

private fun DrawScope.drawRimShape(shape: Shape, brush: Brush, strokePx: Float) {
    when (val outline = shape.createOutline(size, layoutDirection, this)) {
        is Outline.Rounded -> {
            val rr = outline.roundRect
            drawRoundRect(
                brush = brush,
                cornerRadius = CornerRadius(rr.topLeftCornerRadius.x, rr.topLeftCornerRadius.y),
                style = Stroke(width = strokePx),
            )
        }
        else -> {
            drawOutline(outline = outline, brush = brush, style = Stroke(width = strokePx))
        }
    }
}

@Composable
fun OriginGlassStyleSelectorCard(
    enabled: Boolean,
    onEnabledChange: (Boolean) -> Unit,
    selectedStyle: OriginGlassStyle,
    onStyleChange: (OriginGlassStyle) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(24.dp)
    val accent = MaterialTheme.colorScheme.primary
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .originOpticalRim(
                shape = shape,
                borderWidth = 1.dp,
                specularPeak = 0.36f,
                bevelAlpha = 0.10f,
                accentColor = accent,
            )
            .padding(18.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "OriginOS 7 Liquid Glass",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = if (enabled) selectedStyle.subtitle else "Mode permukaan solid standar",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Switch(
                checked = enabled,
                onCheckedChange = onEnabledChange,
            )
        }

        if (enabled) {
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHighest.copy(alpha = 0.65f))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                OriginGlassStyle.entries.forEach { preset ->
                    val isSelected = preset == selectedStyle
                    val pillColor by animateColorAsState(
                        targetValue = if (isSelected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "glassPresetPill",
                    )
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .height(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(pillColor)
                            .clickable { onStyleChange(preset) },
                    ) {
                        Text(
                            text = preset.label,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (isSelected) {
                                MaterialTheme.colorScheme.onPrimaryContainer
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                        )
                    }
                }
            }
        }
    }
}
