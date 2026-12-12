package com.metrolist.music

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.metrolist.music.constants.OriginGlassStyle
import com.metrolist.music.nessconnect.CanonicalTrack
import com.metrolist.music.nessconnect.CloudPlaybackState
import com.metrolist.music.nessconnect.CloudPresenceDevice
import com.metrolist.music.nessconnect.CloudUserSession
import com.metrolist.music.nessconnect.DiscoveredDesktop
import com.metrolist.music.nessconnect.LanConnectionStatus
import com.metrolist.music.nessconnect.NessConnectDevicePillView
import com.metrolist.music.nessconnect.NessConnectSheetContent
import com.metrolist.music.nessconnect.NessProtocolParser
import com.metrolist.music.nessconnect.PlaybackSnapshot
import com.metrolist.music.nessconnect.RemotePlaylistDetail
import com.metrolist.music.ui.component.AppNavigationBar
import com.metrolist.music.ui.component.LocalOriginGlassEnabled
import com.metrolist.music.ui.component.LocalOriginGlassStyle
import com.metrolist.music.ui.component.LocalRootHazeState
import com.metrolist.music.ui.component.OriginGlassStyleSelectorCard
import com.metrolist.music.ui.component.originLiquidGlass
import com.metrolist.music.ui.component.originOpticalRim
import com.metrolist.music.ui.screens.Screens
import com.metrolist.music.ui.screens.settings.NessAutoUpdateCardView
import com.metrolist.music.ui.theme.DefaultThemeColor
import com.metrolist.music.ui.theme.MetrolistTheme
import com.metrolist.music.utils.MobileReleaseUpdate
import com.metrolist.music.utils.NessInAppUpdater
import com.metrolist.music.utils.NessUpdateUiState
import com.metrolist.music.utils.Updater
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "w390dp-h844dp-xxhdpi")
class NessMobileV3VisualAndUnitTest {

    @get:Rule
    val composeRule = createComposeRule()

    private val auditOutDir = File("build/ness-visual-audit").apply { mkdirs() }

    private fun savePng(filename: String) {
        composeRule.waitForIdle()
        val bmp = composeRule.onRoot().captureToImage().asAndroidBitmap()
        val outFile = File(auditOutDir, filename)
        FileOutputStream(outFile).use { out ->
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
        assertTrue("Screenshot missing or empty: ${outFile.absolutePath}", outFile.exists() && outFile.length() > 1024L)
    }

    @Test
    fun unit_updaterSelectsHighestMobileApkAcrossDesktopTaggedReleases() {
        val githubReleasesJson = """
            [
              {
                "tag_name": "v1.5.1",
                "draft": false,
                "published_at": "2026-12-12T10:00:00Z",
                "body": "Desktop + Mobile release",
                "assets": [
                  {
                    "name": "NESS-Setup-1.5.1.exe",
                    "browser_download_url": "https://example.com/NESS-Setup-1.5.1.exe",
                    "size": 95000000
                  },
                  {
                    "name": "latest.yml",
                    "browser_download_url": "https://example.com/latest.yml",
                    "size": 400
                  },
                  {
                    "name": "NESS-Mobile-v2.3.0.apk",
                    "browser_download_url": "https://example.com/NESS-Mobile-v2.3.0.apk",
                    "size": 12000000
                  },
                  {
                    "name": "NESS-Mobile-v3.0.0.apk",
                    "browser_download_url": "https://example.com/NESS-Mobile-v3.0.0.apk",
                    "size": 45000000,
                    "digest": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
                  }
                ]
              }
            ]
        """.trimIndent()

        val best = NessInAppUpdater.parseLatestMobileRelease(githubReleasesJson)
        assertNotNull(best)
        assertEquals("3.0.0", best!!.version)
        assertEquals("NESS-Mobile-v3.0.0.apk", best.apkName)
        assertEquals(45_000_000L, best.sizeBytes)
        assertEquals(64, best.sha256.length)
        assertTrue(Updater.isUpdateAvailable("2.3.0", best.version))
        assertFalse(Updater.isUpdateAvailable("3.0.0", best.version))
    }

    @Test
    fun unit_nessProtocolParserAndCanonicalVideoIdsWork() {
        val parsed = NessProtocolParser.parsePairUrl("http://192.168.1.42:38480/?pair=tok_abc99")
        assertNotNull(parsed)
        assertEquals("http://192.168.1.42:38480", parsed!!.baseUrl)
        assertEquals("tok_abc99", parsed.pairToken)

        val track = CanonicalTrack(
            canonicalId = "yt:dQw4w9WgXcQ",
            id = "custom_1",
            title = "After Dark",
            artist = "Mr.Kitty",
            url = "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
        )
        assertEquals("dQw4w9WgXcQ", track.bestVideoId)
    }

    @Test
    fun visual_shellOriginGlassAndNavigationDock_390() {
        composeRule.setContent {
            RenderOriginGlassShellSample()
        }
        savePng("v300-shell-origin-glass-390.png")
    }

    @Test
    fun visual_nessConnectSheet_390() {
        composeRule.setContent {
            RenderNessConnectSheetSample()
        }
        savePng("v300-ness-connect-sheet-390.png")
    }

    @Test
    fun visual_updaterAndOriginGlassSettings_390() {
        composeRule.setContent {
            RenderUpdaterAndGlassSettingsSample()
        }
        savePng("v300-updater-and-glass-390.png")
    }

    @Test
    @Config(sdk = [34], application = Application::class, qualifiers = "w360dp-h640dp-xhdpi")
    fun visual_compactPhoneResponsive_360() {
        composeRule.setContent {
            RenderNessConnectSheetSample()
        }
        savePng("v300-compact-360.png")
    }
}

@Composable
private fun RenderOriginGlassShellSample() {
    MetrolistTheme(darkTheme = true, pureBlack = false, themeColor = Color(0xFF1D4ED8)) {
        val hazeState = remember { HazeState() }
        CompositionLocalProvider(
            LocalRootHazeState provides hazeState,
            LocalOriginGlassEnabled provides true,
            LocalOriginGlassStyle provides OriginGlassStyle.NATURAL,
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xFF090D16)),
            ) {
                // Colorful atmospheric backdrop to test real-time optical glass refraction
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .hazeSource(hazeState)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color(0xFF0F172A), Color(0xFF1E1B4B), Color(0xFF090D16)),
                            ),
                        )
                        .padding(horizontal = 18.dp, vertical = 22.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "NESS",
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                            color = Color.White,
                        )
                        NessConnectDevicePillView(
                            label = "NESS Connect · 2 Perangkat",
                            isLive = true,
                            onClick = {},
                        )
                    }

                    // Simulated Home Bento / Quick Picks cards behind floating glass bar
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                        repeat(2) { idx ->
                            val c = if (idx == 0) Color(0xFF0284C7) else Color(0xFF7C3AED)
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(172.dp)
                                    .clip(RoundedCornerShape(20.dp))
                                    .background(Brush.linearGradient(listOf(c, Color(0xFF0F172A))))
                                    .originOpticalRim(RoundedCornerShape(20.dp), specularPeak = 0.36f),
                            ) {
                                Column(
                                    modifier = Modifier
                                        .align(Alignment.BottomStart)
                                        .padding(14.dp),
                                ) {
                                    Text(
                                        text = if (idx == 0) "InterMood" else "After Dark",
                                        style = MaterialTheme.typography.titleMedium,
                                        fontWeight = FontWeight.Bold,
                                        color = Color.White,
                                    )
                                    Text(
                                        text = if (idx == 0) "188 lagu · Synced" else "Mr.Kitty",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = Color.White.copy(alpha = 0.78f),
                                    )
                                }
                            }
                        }
                    }

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(220.dp)
                            .clip(RoundedCornerShape(22.dp))
                            .background(Brush.horizontalGradient(listOf(Color(0xFF0EA5E9), Color(0xFF6366F1))))
                            .originOpticalRim(RoundedCornerShape(22.dp)),
                    ) {
                        Column(
                            modifier = Modifier
                                .align(Alignment.BottomStart)
                                .padding(18.dp),
                        ) {
                            Text(
                                text = "Mix Utama Hari Ini",
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold,
                                color = Color.White,
                            )
                            Text(
                                text = "Hi-Res Audio Stream · OriginOS 7 Liquid Glass",
                                style = MaterialTheme.typography.bodySmall,
                                color = Color.White.copy(alpha = 0.85f),
                            )
                        }
                    }
                }

                // Floating Origin Glass MiniPlayer + Floating Origin Glass Navigation Dock
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(bottom = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val miniShape = RoundedCornerShape(26.dp)
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp)
                            .height(64.dp)
                            .originLiquidGlass(
                                hazeState = hazeState,
                                shape = miniShape,
                                baseColor = Color(0xFF101522),
                                accentColor = DefaultThemeColor,
                            )
                            .padding(horizontal = 12.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(Brush.linearGradient(listOf(Color(0xFF38BDF8), Color(0xFF6366F1)))),
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "After Dark",
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = Color.White,
                            )
                            Text(
                                text = "Mr.Kitty · NESS Connect",
                                style = MaterialTheme.typography.bodySmall,
                                color = Color.White.copy(alpha = 0.72f),
                            )
                        }
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .background(Color.White.copy(alpha = 0.14f)),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.pause),
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }

                    AppNavigationBar(
                        navigationItems = listOf(Screens.Home, Screens.Search, Screens.Library),
                        currentRoute = Screens.Home.route,
                        onItemClick = { _, _ -> },
                        pureBlack = false,
                        slimNav = false,
                    )
                }
            }
        }
    }
}

@Composable
private fun RenderNessConnectSheetSample() {
    MetrolistTheme(darkTheme = true, pureBlack = false, themeColor = Color(0xFF1D4ED8)) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
        ) {
            NessConnectSheetContent(
                selfDeviceId = "and_self01",
                selfDeviceName = "Vivo X200 Pro",
                cloudUser = CloudUserSession(
                    userId = "u1",
                    email = "fais@nessmusic.app",
                    displayName = "Fais",
                    accessToken = "tok",
                    refreshToken = "ref",
                    expiresAtMs = System.currentTimeMillis() + 3600_000L,
                ),
                cloudConnected = true,
                onlineDevices = listOf(
                    CloudPresenceDevice("and_self01", "Vivo X200 Pro", "android", isSelf = true),
                    CloudPresenceDevice("win_desk01", "NESS Desktop Windows", "desktop", isSelf = false),
                    CloudPresenceDevice("tv_room01", "Smart TV Ruang Tamu", "tv", isSelf = false),
                ),
                remoteCloudState = CloudPlaybackState(
                    activeDeviceId = "win_desk01",
                    activeDeviceName = "NESS Desktop Windows",
                    activeDeviceType = "desktop",
                    track = CanonicalTrack(
                        canonicalId = "yt:dQw4w9WgXcQ",
                        id = "dQw4w9WgXcQ",
                        title = "Sweater Weather (Slowed)",
                        artist = "The Neighbourhood",
                        durationSec = 240.0,
                    ),
                    isPlaying = true,
                    positionMs = 64_000L,
                    durationMs = 240_000L,
                ),
                cloudPlaylists = listOf(
                    RemotePlaylistDetail("intermood", "InterMood", "", emptyList()),
                ),
                lanStatus = LanConnectionStatus.LIVE,
                lanSnapshot = PlaybackSnapshot(desktopName = "NESS Desktop Windows", activeTarget = "desktop"),
                discoveredDesktops = listOf(DiscoveredDesktop("pc1", "NESS Desktop Windows", "192.168.1.12", 38480)),
                lanPlaylists = emptyList(),
                selectedDetail = null,
                busyMessage = null,
                statusBanner = null,
                onDismissBanner = {},
                onSignInCloud = { _, _ -> },
                onSignUpCloud = { _, _, _ -> },
                onSignOutCloud = {},
                onRefreshCloudPlaylists = {},
                onTransferToCloudDevice = {},
                onPullCloudToPhone = {},
                onSendRemoteCloudCommand = { _, _ -> },
                onPairDiscoveredDesktop = { _, _ -> },
                onPairLanManual = { _, _ -> },
                onDisconnectLan = {},
                onPullLanToPhone = {},
                onTransferToLanDesktop = {},
                onSendLanCommand = { _, _ -> },
                onOpenLanPlaylist = {},
                onOpenCloudPlaylist = {},
                onClosePlaylistDetail = {},
                onPlayPlaylist = { _, _ -> },
            )
        }
    }
}

@Composable
private fun RenderUpdaterAndGlassSettingsSample() {
    MetrolistTheme(darkTheme = true, pureBlack = false, themeColor = Color(0xFF1D4ED8)) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = Color(0xFF0A0F1A),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(
                    text = "Tampilan & Pembaruan NESS",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = Color.White,
                )
                OriginGlassStyleSelectorCard(
                    enabled = true,
                    onEnabledChange = {},
                    selectedStyle = OriginGlassStyle.NATURAL,
                    onStyleChange = {},
                )
                NessAutoUpdateCardView(
                    state = NessUpdateUiState.Downloading(
                        release = MobileReleaseUpdate(
                            version = "3.0.1",
                            tagName = "v1.5.2",
                            apkName = "NESS-Mobile-v3.0.1.apk",
                            downloadUrl = "https://example.com/NESS-Mobile-v3.0.1.apk",
                            sizeBytes = 46_000_000L,
                            sha256 = "",
                            releaseNotes = "- OriginOS 7 Glass refinement",
                            publishedAt = "2026-12-12",
                        ),
                        progressPercent = 68,
                        downloadedBytes = 31_280_000L,
                        totalBytes = 46_000_000L,
                    ),
                    currentVersion = "3.0.0",
                    onCheckNow = {},
                    onDownloadAndInstall = {},
                    onInstallReady = {},
                )
            }
        }
    }
}
