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
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.screens.ConnectScreen
import io.github.ness.mobile.ui.screens.MainShell
import io.github.ness.mobile.ui.theme.NessMobileTheme

class MainActivity : ComponentActivity() {
    private val vm: NessViewModel by viewModels()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional notification permission for foreground media controls */ }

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
            NessMobileTheme {
                val uiState by vm.uiState.collectAsStateWithLifecycle()

                // Smooth hierarchical system Back handling
                BackHandler(enabled = uiState.playerExpanded || uiState.openPlaylist != null) {
                    when {
                        uiState.playerExpanded -> vm.setPlayerExpanded(false)
                        uiState.openPlaylist != null -> vm.closePlaylistDetail()
                    }
                }

                AnimatedContent(
                    targetState = uiState.isPaired,
                    transitionSpec = {
                        (fadeIn(tween(300, easing = FastOutSlowInEasing)) +
                            scaleIn(initialScale = 0.97f, animationSpec = tween(300, easing = FastOutSlowInEasing)))
                            .togetherWith(fadeOut(tween(200)))
                    },
                    label = "root_pair_transition"
                ) { paired ->
                    if (!paired) {
                        ConnectScreen(
                            uiState = uiState,
                            onRefreshLan = { vm.refreshLanDiscovery() },
                            onPairPin = { host, pin -> vm.pairWithPin(host, pin) },
                            onPairLink = { link -> vm.pairWithLink(link) }
                        )
                    } else {
                        MainShell(uiState = uiState, vm = vm)
                    }
                }
            }
        }
    }
}
