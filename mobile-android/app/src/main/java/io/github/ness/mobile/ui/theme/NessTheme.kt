package io.github.ness.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object NessColors {
    val Background = Color(0xFF0B0B0F)
    val Surface = Color(0xFF15151C)
    val SurfaceRaised = Color(0xFF1E1E28)
    val Border = Color(0x1AFFFFFF)
    val BorderStrong = Color(0x2EFFFFFF)
    val TextPrimary = Color(0xFFF5F5F7)
    val TextMuted = Color(0xFFA1A1A6)
    val TextDim = Color(0x57F5F5F7)
    val AccentWhite = Color(0xFFFFFFFF)
    val AccentInk = Color(0xFF0B0B0F)
    val Emerald = Color(0xFF34D399)
    val EmeraldSoft = Color(0x2034D399)
    val Blue = Color(0xFF60A5FA)
    val BlueSoft = Color(0x2460A5FA)
    val HeartPink = Color(0xFFFB7185)
    val Danger = Color(0xFFF87171)
}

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
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.4).sp
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 21.sp,
        lineHeight = 27.sp,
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
fun NessMobileTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = NessDarkScheme,
        typography = NessTypography,
        content = content
    )
}
