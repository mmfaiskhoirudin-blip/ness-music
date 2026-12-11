package io.github.ness.mobile.ui.components

import android.graphics.RuntimeShader
import android.graphics.drawable.BitmapDrawable
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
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
import io.github.ness.mobile.ui.theme.LocalOriginGlassPreset
import io.github.ness.mobile.ui.theme.NessColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.cos
import kotlin.math.sin

data class AuraPaletteColors(
    val primary: Color = NessColors.DefaultAuraA,
    val secondary: Color = NessColors.DefaultAuraB,
    val vibrantAccent: Color = Color(0xFF4F6FA8),
    val rimTint: Color = Color(0xFF8AB4F8)
)

/**
 * Extracts 4 harmonic swatches (primary, secondary, vibrantAccent, rimTint) from cover art via
 * AndroidX Palette and animates smoothly over 850ms for OriginOS 7 "Liquid Light & Shadow".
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
                    val pal = Palette.from(bmp).maximumColorCount(16).generate()
                    val c1 = pal.getDarkVibrantColor(
                        pal.getVibrantColor(pal.getDominantColor(0xFF2E3A59.toInt()))
                    )
                    val c2 = pal.getDarkMutedColor(
                        pal.getMutedColor(pal.getDominantColor(0xFF1C2738.toInt()))
                    )
                    val c3 = pal.getVibrantColor(pal.getLightVibrantColor(c1))
                    val c4 = pal.getLightVibrantColor(pal.getLightMutedColor(c3))
                    AuraPaletteColors(
                        primary = darkenForReadability(Color(c1), 0.74f),
                        secondary = darkenForReadability(Color(c2), 0.56f),
                        vibrantAccent = darkenForReadability(Color(c3), 0.85f),
                        rimTint = brightenForRim(Color(c4))
                    )
                } else null
            } catch (_: Throwable) {
                null
            }
        }
        if (extracted != null) target = extracted
    }

    val animPrimary by animateColorAsState(target.primary, tween(850), label = "aura_p")
    val animSecondary by animateColorAsState(target.secondary, tween(850), label = "aura_s")
    val animVibrant by animateColorAsState(target.vibrantAccent, tween(850), label = "aura_v")
    val animRim by animateColorAsState(target.rimTint, tween(850), label = "aura_r")
    return AuraPaletteColors(animPrimary, animSecondary, animVibrant, animRim)
}

private fun darkenForReadability(color: Color, factor: Float): Color {
    return Color(
        red = (color.red * factor).coerceIn(0.05f, 0.76f),
        green = (color.green * factor).coerceIn(0.05f, 0.76f),
        blue = (color.blue * factor).coerceIn(0.08f, 0.80f),
        alpha = 1f
    )
}

private fun brightenForRim(color: Color): Color {
    return Color(
        red = (color.red * 0.65f + 0.35f).coerceIn(0.45f, 1f),
        green = (color.green * 0.65f + 0.35f).coerceIn(0.45f, 1f),
        blue = (color.blue * 0.65f + 0.35f).coerceIn(0.45f, 1f),
        alpha = 1f
    )
}

/**
 * OriginOS 7 Optical Glass Renderer:
 * Combines Haze real backdrop blur (for floating chrome) with:
 * - Top inner curved-bevel sheen
 * - Bottom internal thickness shadow
 * - Size-exact diagonal Color-Tracking Dual Specular Rim
 */
fun Modifier.liquidGlass(
    hazeState: HazeState?,
    shape: Shape = RoundedCornerShape(22.dp),
    tintColor: Color = Color(0xFF12141E),
    tintAlpha: Float? = null,
    blurRadius: Dp? = null,
    borderWidth: Dp = 1.dp,
    accentColor: Color = Color.White,
    pressGlow: Float = 0f
): Modifier = composed {
    val preset = LocalOriginGlassPreset.current
    val resolvedTintAlpha = tintAlpha ?: preset.tintAlpha
    val resolvedBlur = blurRadius ?: preset.blurDp.dp
    val style = remember(tintColor, resolvedTintAlpha, resolvedBlur) {
        HazeStyle(
            backgroundColor = tintColor,
            tints = listOf(
                HazeTint(tintColor.copy(alpha = resolvedTintAlpha)),
                HazeTint(Color.White.copy(alpha = 0.055f))
            ),
            blurRadius = resolvedBlur,
            noiseFactor = 0.05f
        )
    }
    val clipped = this.clip(shape)
    val glassLayer = if (hazeState != null) {
        clipped.hazeEffect(state = hazeState, style = style)
    } else {
        clipped.background(tintColor.copy(alpha = (resolvedTintAlpha + 0.36f).coerceIn(0.84f, 0.94f)))
    }
    glassLayer.drawOpticalRimAndBevel(
        shape = shape,
        borderWidth = borderWidth,
        specularPeak = (preset.specularPeak + pressGlow).coerceIn(0.25f, 0.92f),
        bevelAlpha = preset.bevelAlpha,
        accentColor = accentColor
    )
}

/**
 * Lightweight 120fps scrolling Origin Glass Surface for cards/tiles inside LazyColumn
 * (preserves exact Origin 7 dual specular rim & curved bevel without Haze RenderNode thrashing).
 */
fun Modifier.originGlassSurface(
    shape: Shape = RoundedCornerShape(16.dp),
    tintColor: Color = NessColors.SurfaceRaised,
    tintAlpha: Float? = null,
    accentColor: Color = Color.White,
    borderWidth: Dp = 0.9.dp,
    pressGlow: Float = 0f
): Modifier = composed {
    val preset = LocalOriginGlassPreset.current
    val alpha = tintAlpha ?: (preset.tintAlpha + 0.24f).coerceIn(0.54f, 0.88f)
    this
        .clip(shape)
        .background(
            Brush.verticalGradient(
                colors = listOf(
                    tintColor.copy(alpha = (alpha + 0.06f).coerceAtMost(0.92f)),
                    tintColor.copy(alpha = alpha)
                )
            )
        )
        .drawOpticalRimAndBevel(
            shape = shape,
            borderWidth = borderWidth,
            specularPeak = (preset.specularPeak * 0.86f + pressGlow).coerceIn(0.22f, 0.88f),
            bevelAlpha = preset.bevelAlpha * 0.82f,
            accentColor = accentColor
        )
}

private fun Modifier.drawOpticalRimAndBevel(
    shape: Shape,
    borderWidth: Dp,
    specularPeak: Float,
    bevelAlpha: Float,
    accentColor: Color
): Modifier = drawWithContent {
    drawContent()
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return@drawWithContent

    // 1. Top curved-glass inner bevel sheen
    drawRect(
        brush = Brush.verticalGradient(
            colors = listOf(
                Color.White.copy(alpha = bevelAlpha),
                Color.White.copy(alpha = bevelAlpha * 0.22f),
                Color.Transparent
            ),
            startY = 0f,
            endY = (h * 0.28f).coerceAtLeast(18f)
        )
    )

    // 2. Bottom glass thickness shadow
    drawRect(
        brush = Brush.verticalGradient(
            colors = listOf(
                Color.Transparent,
                Color.Black.copy(alpha = 0.16f)
            ),
            startY = (h * 0.78f).coerceAtMost(h - 1f),
            endY = h
        )
    )

    // 3. Size-exact Color-Tracking Dual Specular Rim (overhead crystal + bottom-right aura bounce)
    val rimBrush = Brush.linearGradient(
        0.0f to Color.White.copy(alpha = specularPeak),
        0.38f to Color.White.copy(alpha = 0.08f),
        0.66f to accentColor.copy(alpha = 0.06f),
        1.0f to accentColor.copy(alpha = (specularPeak * 0.44f).coerceIn(0.10f, 0.42f)),
        start = Offset.Zero,
        end = Offset(w, h)
    )
    drawRimOutline(shape, rimBrush, borderWidth.toPx())
}

private fun DrawScope.drawRimOutline(shape: Shape, brush: Brush, strokePx: Float) {
    when (val outline = shape.createOutline(size, layoutDirection, this)) {
        is Outline.Rounded -> {
            val rr = outline.roundRect
            drawRoundRect(
                brush = brush,
                cornerRadius = CornerRadius(rr.topLeftCornerRadius.x, rr.topLeftCornerRadius.y),
                style = Stroke(width = strokePx)
            )
        }
        else -> {
            drawOutline(outline = outline, brush = brush, style = Stroke(width = strokePx))
        }
    }
}

private object OriginAgslShaders {
    private const val LIVING_AURA_AGSL = """
        uniform float2 uRes;
        uniform float uTime;
        uniform float4 uColorA;
        uniform float4 uColorB;
        uniform float4 uColorC;
        uniform float uIntensity;

        half4 main(float2 fragCoord) {
            float2 uv = fragCoord / max(uRes, float2(1.0, 1.0));
            float t = uTime * 0.35;

            float2 p1 = float2(0.26 + 0.14 * sin(t), 0.24 + 0.10 * cos(t * 0.8));
            float2 p2 = float2(0.76 + 0.12 * cos(t * 0.7), 0.68 + 0.14 * sin(t * 0.9));
            float2 p3 = float2(0.45 + 0.18 * sin(t * 0.6 + 1.4), 0.46 + 0.12 * cos(t * 1.1));

            float w1 = smoothstep(0.95, 0.0, length((uv - p1) * float2(1.0, 0.78)));
            float w2 = smoothstep(0.98, 0.0, length((uv - p2) * float2(1.0, 0.75)));
            float w3 = smoothstep(0.82, 0.0, length((uv - p3) * float2(1.1, 0.82)));

            half3 base = half3(0.024, 0.027, 0.043);
            half3 col = base;
            col = mix(col, uColorA.rgb, half(w1 * 0.82 * uIntensity));
            col = mix(col, uColorB.rgb, half(w2 * 0.68 * uIntensity));
            col += uColorC.rgb * half(w3 * 0.26 * uIntensity);

            // Soft upper-to-lower readability vignette
            float vig = smoothstep(1.02, 0.25, uv.y);
            col *= half(0.48 + 0.52 * vig);
            return half4(col, 1.0);
        }
    """

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    fun createAuraShader(): RuntimeShader? {
        return runCatching { RuntimeShader(LIVING_AURA_AGSL) }.getOrNull()
    }
}

/**
 * OriginOS 7 Organic Fluid Living Backdrop:
 * - API 33+ hardware: GPU AGSL RuntimeShader slowly breathing with 3 cover palette colors
 * - API 26-32 & Robolectric fallback: smooth multi-orb radial Canvas
 */
@Composable
fun LivingAuraBackdrop(
    aura: AuraPaletteColors,
    modifier: Modifier = Modifier,
    intensity: Float = 1f,
    animate: Boolean = true
) {
    val phase = if (animate) {
        val transition = rememberInfiniteTransition(label = "origin_aura_flow")
        transition.animateFloat(
            initialValue = 0f,
            targetValue = (Math.PI * 2.0).toFloat(),
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 16_000, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "aura_phase"
        ).value
    } else {
        0.8f
    }

    val agslShader = remember {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            OriginAgslShaders.createAuraShader()
        } else null
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && agslShader != null) {
        Canvas(
            modifier = modifier
                .fillMaxSize()
                .background(NessColors.Background)
        ) {
            val ok = runCatching {
                agslShader.setFloatUniform("uRes", size.width, size.height)
                agslShader.setFloatUniform("uTime", phase * 2.5f)
                agslShader.setFloatUniform("uColorA", aura.primary.red, aura.primary.green, aura.primary.blue, 1f)
                agslShader.setFloatUniform("uColorB", aura.secondary.red, aura.secondary.green, aura.secondary.blue, 1f)
                agslShader.setFloatUniform("uColorC", aura.vibrantAccent.red, aura.vibrantAccent.green, aura.vibrantAccent.blue, 1f)
                agslShader.setFloatUniform("uIntensity", intensity.coerceIn(0f, 1.2f))
                drawRect(brush = ShaderBrush(agslShader))
            }.isSuccess
            if (!ok) {
                drawFallbackAuraOrbs(aura, phase, intensity)
            }
        }
    } else {
        Canvas(
            modifier = modifier
                .fillMaxSize()
                .background(NessColors.Background)
        ) {
            drawFallbackAuraOrbs(aura, phase, intensity)
        }
    }
}

private fun DrawScope.drawFallbackAuraOrbs(
    aura: AuraPaletteColors,
    phase: Float,
    intensity: Float
) {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return
    val clamped = intensity.coerceIn(0f, 1.2f)

    val c1 = Offset(
        x = w * (0.26f + 0.12f * sin(phase)),
        y = h * (0.22f + 0.08f * cos(phase * 0.8f))
    )
    drawRect(
        brush = Brush.radialGradient(
            colors = listOf(
                aura.primary.copy(alpha = (0.82f * clamped).coerceAtMost(1f)),
                aura.secondary.copy(alpha = (0.34f * clamped).coerceAtMost(1f)),
                Color.Transparent
            ),
            center = c1,
            radius = maxOf(w, h) * 0.78f
        )
    )

    val c2 = Offset(
        x = w * (0.78f + 0.10f * cos(phase * 0.7f)),
        y = h * (0.68f + 0.10f * sin(phase * 0.9f))
    )
    drawRect(
        brush = Brush.radialGradient(
            colors = listOf(
                aura.secondary.copy(alpha = (0.66f * clamped).coerceAtMost(1f)),
                Color.Transparent
            ),
            center = c2,
            radius = maxOf(w, h) * 0.72f
        )
    )

    val c3 = Offset(
        x = w * (0.48f + 0.14f * sin(phase + 1.4f)),
        y = h * (0.44f + 0.09f * cos(phase * 1.1f))
    )
    drawRect(
        brush = Brush.radialGradient(
            colors = listOf(
                aura.vibrantAccent.copy(alpha = (0.28f * clamped).coerceAtMost(1f)),
                Color.Transparent
            ),
            center = c3,
            radius = maxOf(w, h) * 0.56f
        )
    )

    drawRect(
        brush = Brush.verticalGradient(
            colors = listOf(
                Color.Black.copy(alpha = 0.12f),
                Color.Black.copy(alpha = 0.32f),
                NessColors.Background.copy(alpha = 0.92f)
            )
        )
    )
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
        initialValue = 0.24f,
        targetValue = 0.52f,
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
