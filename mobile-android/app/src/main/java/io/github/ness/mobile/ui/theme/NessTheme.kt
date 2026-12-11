package io.github.ness.mobile.ui.theme

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.spring
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.OriginGlassPreset

object NessColors {
    val Background = Color(0xFF06070B)
    val Surface = Color(0xFF10121A)
    val SurfaceRaised = Color(0xFF181B26)
    val GlassFill = Color(0x99141620)
    val GlassFillLight = Color(0x22FFFFFF)
    val Border = Color(0x22FFFFFF)
    val BorderStrong = Color(0x3DFFFFFF)
    val SpecularTop = Color(0x52FFFFFF)
    val SpecularBottom = Color(0x14FFFFFF)
    val TextPrimary = Color(0xFFF5F6FA)
    val TextSecondary = Color(0xFFB8BCCB)
    val TextMuted = Color(0xFF9095A8)
    val TextDim = Color(0x6AF5F6FA)
    val AccentWhite = Color(0xFFFFFFFF)
    val AccentInk = Color(0xFF06070B)
    val Emerald = Color(0xFF34D399)
    val EmeraldSoft = Color(0x2634D399)
    val Blue = Color(0xFF60A5FA)
    val BlueSoft = Color(0x2660A5FA)
    val HeartPink = Color(0xFFFB7185)
    val Danger = Color(0xFFF87171)
    val Amber = Color(0xFFFBBF24)
    val DefaultAuraA = Color(0xFF2E3A59)
    val DefaultAuraB = Color(0xFF1C2738)
}

/**
 * OriginOS 7 "Blue River Smooth Engine" Soft Spring Constants.
 */
object NessMotion {
    val SoftMorphSpring: SpringSpec<Float> = spring(
        dampingRatio = 0.86f,
        stiffness = 280f
    )
    val PillGlideSpring: SpringSpec<Dp> = spring(
        dampingRatio = 0.82f,
        stiffness = 380f
    )
    val GelPressSpring: SpringSpec<Float> = spring(
        dampingRatio = 0.78f,
        stiffness = 350f
    )
    val CoverSwipeSpring: SpringSpec<Float> = spring(
        dampingRatio = 0.76f,
        stiffness = 320f
    )
}

val LocalOriginGlassPreset = compositionLocalOf { OriginGlassPreset.NATURAL }

private val NessDarkScheme = darkColorScheme(
    primary = NessColors.AccentWhite,
    onPrimary = NessColors.AccentInk,
    secondary = NessColors.Emerald,
    onSecondary = NessColors.AccentInk,
    background = NessColors.Background,
    onBackground = NessColors.TextPrimary,
    surface = NessColors.Surface,
    onSurface = NessColors.TextPrimary,
    surfaceVariant = NessColors.SurfaceRaised,
    onSurfaceVariant = NessColors.TextMuted,
    outline = NessColors.BorderStrong,
    error = NessColors.Danger
)

private val NessTypography = Typography(
    headlineLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 30.sp,
        lineHeight = 36.sp,
        letterSpacing = (-0.6).sp
    ),
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.4).sp
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.3).sp
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 16.sp
    )
)

@Composable
fun NessMobileTheme(
    glassPreset: OriginGlassPreset = OriginGlassPreset.NATURAL,
    content: @Composable () -> Unit
) {
    CompositionLocalProvider(LocalOriginGlassPreset provides glassPreset) {
        MaterialTheme(
            colorScheme = NessDarkScheme,
            typography = NessTypography,
            content = content
        )
    }
}
