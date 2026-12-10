package io.github.ness.mobile.ui.components

import android.graphics.drawable.BitmapDrawable
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.palette.graphics.Palette
import coil.ImageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import io.github.ness.mobile.ui.theme.NessColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class AuraPaletteColors(
    val primary: Color = NessColors.DefaultAuraA,
    val secondary: Color = NessColors.DefaultAuraB
)

/**
 * Extracts dominant + vibrant tones from the currently playing cover art using AndroidX Palette
 * and animates smoothly (700ms) so the Full Player & subtle chrome glow feel alive like Apple Music.
 */
@Composable
fun rememberDynamicAuraColors(imageUrl: String?): AuraPaletteColors {
    val context = LocalContext.current
    var target by remember { mutableStateOf(AuraPaletteColors()) }

    LaunchedEffect(imageUrl) {
        if (imageUrl.isNullOrBlank()) {
            target = AuraPaletteColors()
            return@LaunchedEffect
        }
        val extracted = withContext(Dispatchers.IO) {
            try {
                val loader = ImageLoader(context)
                val req = ImageRequest.Builder(context)
                    .data(imageUrl)
                    .allowHardware(false)
                    .size(96, 96)
                    .build()
                val res = loader.execute(req)
                val bmp = ((res as? SuccessResult)?.drawable as? BitmapDrawable)?.bitmap
                if (bmp != null) {
                    val pal = Palette.from(bmp).maximumColorCount(12).generate()
                    val c1 = pal.getDarkVibrantColor(
                        pal.getVibrantColor(
                            pal.getDominantColor(0xFF2E3A59.toInt())
                        )
                    )
                    val c2 = pal.getDarkMutedColor(
                        pal.getMutedColor(
                            pal.getDominantColor(0xFF1C2738.toInt())
                        )
                    )
                    AuraPaletteColors(
                        primary = darkenForReadability(Color(c1), 0.72f),
                        secondary = darkenForReadability(Color(c2), 0.56f)
                    )
                } else null
            } catch (_: Throwable) {
                null
            }
        }
        if (extracted != null) target = extracted
    }

    val animPrimary by animateColorAsState(
        targetValue = target.primary,
        animationSpec = tween(durationMillis = 700),
        label = "aura_primary"
    )
    val animSecondary by animateColorAsState(
        targetValue = target.secondary,
        animationSpec = tween(durationMillis = 700),
        label = "aura_secondary"
    )
    return AuraPaletteColors(animPrimary, animSecondary)
}

private fun darkenForReadability(color: Color, factor: Float): Color {
    return Color(
        red = (color.red * factor).coerceIn(0.05f, 0.75f),
        green = (color.green * factor).coerceIn(0.05f, 0.75f),
        blue = (color.blue * factor).coerceIn(0.08f, 0.78f),
        alpha = 1f
    )
}

/**
 * True real-time backdrop Liquid Glass surface powered by Haze 1.6.10 + specular rim highlight.
 * Uses Haze blur over scrolling content on Android 12+ and graceful translucent frost on Android 8-11.
 */
fun Modifier.liquidGlass(
    hazeState: HazeState?,
    shape: Shape = RoundedCornerShape(22.dp),
    tintColor: Color = Color(0xFF12121A),
    tintAlpha: Float = 0.62f,
    blurRadius: Dp = 24.dp,
    borderWidth: Dp = 0.85.dp
): Modifier = composed {
    val style = remember(tintColor, tintAlpha, blurRadius) {
        HazeStyle(
            backgroundColor = tintColor,
            tints = listOf(
                HazeTint(tintColor.copy(alpha = tintAlpha)),
                HazeTint(Color.White.copy(alpha = 0.05f))
            ),
            blurRadius = blurRadius,
            noiseFactor = 0.06f
        )
    }
    val rimBrush = remember {
        Brush.linearGradient(
            colors = listOf(
                NessColors.SpecularTop,
                NessColors.Border,
                NessColors.SpecularBottom
            ),
            start = Offset(0f, 0f),
            end = Offset(420f, 420f)
        )
    }
    val base = this.clip(shape)
    val glassLayer = if (hazeState != null) {
        base.hazeEffect(state = hazeState, style = style)
    } else {
        base.background(tintColor.copy(alpha = (tintAlpha + 0.22f).coerceAtMost(0.92f)))
    }
    glassLayer.border(borderWidth, rimBrush, shape)
}

/**
 * Subtle, slow-breathing Apple Music Living Mesh Backdrop for Full Player & Home header glow.
 */
@Composable
fun LivingAuraBackdrop(
    aura: AuraPaletteColors,
    modifier: Modifier = Modifier,
    intensity: Float = 1f
) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(NessColors.Background)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = (0.88f * intensity).coerceIn(0f, 1f) }
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            aura.primary.copy(alpha = 0.78f),
                            aura.secondary.copy(alpha = 0.34f),
                            NessColors.Background.copy(alpha = 0.0f)
                        ),
                        center = Offset(240f, 340f),
                        radius = 1280f
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = (0.72f * intensity).coerceIn(0f, 1f) }
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            aura.secondary.copy(alpha = 0.62f),
                            NessColors.Background.copy(alpha = 0.0f)
                        ),
                        center = Offset(860f, 1420f),
                        radius = 1150f
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(
                            Color.Black.copy(alpha = 0.14f),
                            Color.Black.copy(alpha = 0.34f),
                            NessColors.Background.copy(alpha = 0.92f)
                        )
                    )
                )
        )
    }
}

/**
 * Clean shimmer placeholder while Home/Search feeds load.
 */
@Composable
fun ShimmerBox(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(14.dp)
) {
    val transition = rememberInfiniteTransition(label = "shimmer")
    val alpha by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 0.55f,
        animationSpec = infiniteRepeatable(
            animation = tween(850, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "shimmer_alpha"
    )
    Box(
        modifier = modifier
            .clip(shape)
            .background(NessColors.SurfaceRaised.copy(alpha = alpha))
    )
}
