package io.github.ness.mobile

import android.graphics.Bitmap
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import io.github.ness.mobile.data.AppUpdateInfo
import io.github.ness.mobile.data.AudioStudioSettings
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.data.EqPreset
import io.github.ness.mobile.data.LyricLine
import io.github.ness.mobile.data.OriginGlassPreset
import io.github.ness.mobile.data.RemoteLyrics
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.PlayerStage
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.LivingAuraBackdrop
import io.github.ness.mobile.ui.screens.FullPlayerOverlayContent
import io.github.ness.mobile.ui.screens.LiquidGlassBottomNavBar
import io.github.ness.mobile.ui.screens.LiquidGlassMiniPlayer
import io.github.ness.mobile.ui.screens.OriginAppUpdateCard
import io.github.ness.mobile.ui.screens.OriginAudioStudioSheetContent
import io.github.ness.mobile.ui.screens.OriginGlassAppearanceCard
import io.github.ness.mobile.ui.theme.NessColors
import io.github.ness.mobile.ui.theme.NessMobileTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.io.FileOutputStream

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-night-xxhdpi")
class ComposeVisualAuditTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val artifactDir = File(
        "C:\\Users\\V I C T U S\\.gemini\\antigravity\\brain\\3bc276ed-ba4e-41b5-b3c4-a98d6795b92a"
    )

    private val sampleAura = AuraPaletteColors(
        primary = Color(0xFF1F3B63),
        secondary = Color(0xFF182238),
        vibrantAccent = Color(0xFF3B6AB8),
        rimTint = Color(0xFF8AB4F8)
    )

    private val sampleTrack = CanonicalTrack(
        canonicalId = "yt:Cl5Vkd4N03Q",
        id = "Cl5Vkd4N03Q",
        title = "After Dark",
        artist = "Mr.Kitty",
        album = "Time",
        durationSec = 257.0
    )

    private val sampleLyrics = RemoteLyrics(
        trackKey = "Cl5Vkd4N03Q",
        hasSync = true,
        provider = "lrclib",
        lines = listOf(
            LyricLine(0.0, "", isInstrumental = true, kind = "intro"),
            LyricLine(24.0, "I see you, you see me"),
            LyricLine(30.0, "How pleasant this feeling"),
            LyricLine(36.0, "The moment you hold me"),
            LyricLine(42.0, "I missed you, I'm sorry"),
            LyricLine(48.0, "I've given what I have", isInstrumental = false),
            LyricLine(54.0, "I showed you I'm growing")
        )
    )

    private fun sampleState(stage: PlayerStage = PlayerStage.COVER) = NessUiState(
        activeTab = MainTab.HOME,
        playerExpanded = true,
        playerStage = stage,
        outputMode = ActiveOutputMode.LOCAL_PHONE,
        activeDeviceLabel = "HP Ini",
        currentTrack = sampleTrack,
        queue = listOf(
            sampleTrack,
            CanonicalTrack("yt:20zVdUxZdwg", "20zVdUxZdwg", "Glimpse of Us", "Joji", durationSec = 233.0),
            CanonicalTrack("yt:E7kHvjvU6JY", "E7kHvjvU6JY", "Hati-Hati di Jalan", "Tulus", durationSec = 242.0)
        ),
        queueIndex = 0,
        isPlaying = true,
        positionMs = 37_500L,
        durationMs = 257_000L,
        volume = 0.85f,
        activeStreamBadge = "OPUS · 160 kbps",
        lyrics = sampleLyrics,
        glassPreset = OriginGlassPreset.REAL,
        audioStudio = AudioStudioSettings(
            eqPreset = EqPreset.BASS_PUNCH,
            bassBoostPct = 55,
            clarityPct = 35,
            crossfadeSec = 4
        ),
        sleepTimerRemainingMin = 30
    )

    private fun saveRootScreenshot(fileName: String) {
        composeRule.waitForIdle()
        ShadowLooper.runUiThreadTasksIncludingDelayedTasks()
        val activity = composeRule.activity
        val rootView = activity.window.decorView.rootView
        val dm = activity.resources.displayMetrics
        val w = if (rootView.width > 0) rootView.width else dm.widthPixels
        val h = if (rootView.height > 0) rootView.height else dm.heightPixels
        if (rootView.width == 0 || rootView.height == 0) {
            rootView.measure(
                View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY)
            )
            rootView.layout(0, 0, w, h)
        }
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bmp)
        rootView.draw(canvas)
        artifactDir.mkdirs()
        val outFile = File(artifactDir, fileName)
        FileOutputStream(outFile).use { fos ->
            bmp.compress(Bitmap.CompressFormat.PNG, 95, fos)
        }
        assertTrue("Screenshot $fileName must be written cleanly", outFile.exists() && outFile.length() > 5_000L)
    }

    @Test
    fun captureFullPlayerCoverWithOriginGlassAndWaveform() {
        val state = sampleState(PlayerStage.COVER)
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.REAL) {
                FullPlayerOverlayContent(
                    uiState = state,
                    aura = sampleAura,
                    artUrl = null,
                    animateAura = false
                )
            }
        }
        saveRootScreenshot("v220-player-cover-390.png")
    }

    @Test
    fun captureFullPlayerSpatialLyrics() {
        val state = sampleState(PlayerStage.LYRICS)
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.NATURAL) {
                FullPlayerOverlayContent(
                    uiState = state,
                    aura = sampleAura,
                    artUrl = null,
                    animateAura = false
                )
            }
        }
        saveRootScreenshot("v220-player-lyrics-390.png")
    }

    @Test
    fun captureOriginAudioStudioSheet() {
        val state = sampleState(PlayerStage.COVER)
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.REAL) {
                Box(modifier = Modifier.fillMaxSize().background(NessColors.Background)) {
                    LivingAuraBackdrop(aura = sampleAura, intensity = 0.42f, animate = false)
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .background(NessColors.Surface)
                            .padding(top = 10.dp)
                    ) {
                        OriginAudioStudioSheetContent(
                            uiState = state,
                            accentRim = sampleAura.rimTint
                        )
                    }
                }
            }
        }
        saveRootScreenshot("v220-studio-390.png")
    }

    @Test
    fun captureOriginGlassAppearanceAndDock() {
        val state = sampleState(PlayerStage.COVER).copy(
            cloudRealtimeConnected = true,
            outputMode = ActiveOutputMode.CLOUD_REMOTE,
            activeDeviceLabel = "NESS Desktop PC"
        )
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.REAL) {
                Box(modifier = Modifier.fillMaxSize().background(NessColors.Background)) {
                    LivingAuraBackdrop(aura = sampleAura, intensity = 0.55f, animate = false)
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 16.dp, vertical = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        OriginGlassAppearanceCard(
                            glassPreset = OriginGlassPreset.REAL,
                            accentRim = sampleAura.rimTint,
                            audioStudioActive = true
                        )
                    }
                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .navigationBarsPadding()
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        LiquidGlassMiniPlayer(
                            uiState = state,
                            aura = sampleAura,
                            artUrl = null,
                            hazeState = null,
                            onExpand = {},
                            onOpenDevices = {},
                            onTogglePlay = {},
                            onNext = {},
                            onPrev = {}
                        )
                        LiquidGlassBottomNavBar(
                            activeTab = MainTab.ACCOUNT,
                            cloudOnline = true,
                            accentRim = sampleAura.rimTint,
                            hazeState = null,
                            onSelect = {}
                        )
                    }
                }
            }
        }
        saveRootScreenshot("v220-dock-and-appearance-390.png")
    }

    @Test
    fun captureOriginAppUpdateStates() {
        val mockUpdate = AppUpdateInfo(
            latestVersion = "2.4.0",
            apkDownloadUrl = "https://github.com/mmfaiskhoirudin-blip/ness-music/releases/download/v1.5.0/NESS-Mobile-v2.4.0.apk",
            releasePageUrl = "https://github.com/mmfaiskhoirudin-blip/ness-music/releases/tag/v1.5.0",
            sizeBytes = 4_550_000L,
            sizeMb = 4.34,
            releaseNotes = "Animasi kaca lebih halus · Auto-update native 1-klik"
        )
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.REAL) {
                Box(modifier = Modifier.fillMaxSize().background(NessColors.Background)) {
                    LivingAuraBackdrop(aura = sampleAura, intensity = 0.5f, animate = false)
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 16.dp, vertical = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        OriginAppUpdateCard(
                            currentVersion = "2.3.0",
                            availableUpdate = null,
                            checkingUpdate = false,
                            downloadingUpdate = false,
                            downloadPct = 0,
                            downloadedMb = 0.0,
                            readyApkExists = false,
                            statusText = "Sudah versi terbaru (v2.3.0)",
                            accentRim = sampleAura.rimTint
                        )
                        OriginAppUpdateCard(
                            currentVersion = "2.3.0",
                            availableUpdate = mockUpdate,
                            checkingUpdate = false,
                            downloadingUpdate = false,
                            downloadPct = 0,
                            downloadedMb = 0.0,
                            readyApkExists = false,
                            statusText = "Versi baru v2.4.0 tersedia (4.3 MB)",
                            accentRim = sampleAura.rimTint
                        )
                        OriginAppUpdateCard(
                            currentVersion = "2.3.0",
                            availableUpdate = mockUpdate,
                            checkingUpdate = false,
                            downloadingUpdate = true,
                            downloadPct = 68,
                            downloadedMb = 3.0,
                            readyApkExists = false,
                            statusText = "Mengunduh v2.4.0 · 68%",
                            accentRim = sampleAura.rimTint
                        )
                    }
                }
            }
        }
        saveRootScreenshot("v230-inapp-updater-390.png")
    }

    @Test
    @Config(sdk = [34], qualifiers = "w360dp-h640dp-night-xhdpi")
    fun captureCompactPhonePlayerFit() {
        val state = sampleState(PlayerStage.COVER)
        composeRule.setContent {
            NessMobileTheme(glassPreset = OriginGlassPreset.SOFT) {
                FullPlayerOverlayContent(
                    uiState = state,
                    aura = sampleAura,
                    artUrl = null,
                    animateAura = false
                )
            }
        }
        saveRootScreenshot("v220-player-compact-360.png")
    }
}
