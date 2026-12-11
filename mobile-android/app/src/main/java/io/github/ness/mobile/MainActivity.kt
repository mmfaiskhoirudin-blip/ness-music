package io.github.ness.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.screens.MainShell
import io.github.ness.mobile.ui.theme.NessMobileTheme

class MainActivity : ComponentActivity() {
    private val vm: NessViewModel by viewModels()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional notification permission for Media3 lockscreen playback controls */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        setContent {
            val uiState by vm.uiState.collectAsStateWithLifecycle()
            NessMobileTheme(glassPreset = uiState.glassPreset) {
                val lifecycleOwner = LocalLifecycleOwner.current
                DisposableEffect(lifecycleOwner) {
                    val observer = LifecycleEventObserver { _, event ->
                        when (event) {
                            Lifecycle.Event.ON_START -> vm.setUiVisible(true)
                            Lifecycle.Event.ON_RESUME -> vm.onAppResumed()
                            Lifecycle.Event.ON_STOP -> vm.setUiVisible(false)
                            else -> {}
                        }
                    }
                    lifecycleOwner.lifecycle.addObserver(observer)
                    onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
                }

                BackHandler(
                    enabled = uiState.playerExpanded ||
                        uiState.openPlaylistId != null ||
                        uiState.openLikedView ||
                        uiState.openOfflineView ||
                        uiState.activeTab != MainTab.HOME
                ) {
                    when {
                        uiState.playerExpanded -> vm.setPlayerExpanded(false)
                        uiState.openPlaylistId != null -> vm.openPlaylist(null)
                        uiState.openLikedView -> vm.openLikedSongs(false)
                        uiState.openOfflineView -> vm.openOfflineSongs(false)
                        uiState.activeTab != MainTab.HOME -> vm.selectTab(MainTab.HOME)
                    }
                }

                MainShell(uiState = uiState, vm = vm)
            }
        }
    }
}
