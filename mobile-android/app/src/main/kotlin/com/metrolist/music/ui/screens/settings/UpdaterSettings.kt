/**
 * Metrolist Project (C) 2026
 * Licensed under GPL-3.0 | See git history for contributors
 */

package com.metrolist.music.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.NavController
import com.metrolist.music.BuildConfig
import com.metrolist.music.LocalPlayerAwareWindowInsets
import com.metrolist.music.R
import com.metrolist.music.constants.CheckForUpdatesKey
import com.metrolist.music.constants.UpdateNotificationsEnabledKey
import com.metrolist.music.ui.component.IconButton
import com.metrolist.music.ui.component.Material3SettingsGroup
import com.metrolist.music.ui.component.Material3SettingsItem
import com.metrolist.music.ui.component.originOpticalRim
import com.metrolist.music.ui.utils.backToMain
import com.metrolist.music.utils.NessInAppUpdater
import com.metrolist.music.utils.NessUpdateUiState
import com.metrolist.music.utils.rememberPreference
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UpdaterScreen(
    navController: NavController,
) {
    val (checkForUpdates, onCheckForUpdatesChange) = rememberPreference(CheckForUpdatesKey, true)
    val (updateNotifications, onUpdateNotificationsChange) = rememberPreference(UpdateNotificationsEnabledKey, true)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .windowInsetsPadding(
                LocalPlayerAwareWindowInsets.current.only(
                    WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom,
                ),
            )
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(
            Modifier.windowInsetsPadding(
                LocalPlayerAwareWindowInsets.current.only(
                    WindowInsetsSides.Top,
                ),
            ),
        )

        Spacer(Modifier.height(6.dp))

        NessAutoUpdateCard(autoCheckOnMount = true)

        Spacer(Modifier.height(16.dp))

        Material3SettingsGroup(
            title = stringResource(R.string.current_version),
            items = listOf(
                Material3SettingsItem(
                    title = {
                        Text(stringResource(R.string.version_format, BuildConfig.VERSION_NAME))
                    },
                    description = {
                        val arch = BuildConfig.ARCHITECTURE
                        val variant = if (BuildConfig.CAST_AVAILABLE) "GMS + Cast" else "FOSS"
                        Text("$arch · $variant · In-Place Signed")
                    },
                ),
            ),
        )

        Spacer(Modifier.height(16.dp))

        Material3SettingsGroup(
            title = stringResource(R.string.update_settings),
            items = buildList {
                add(
                    Material3SettingsItem(
                        title = { Text(stringResource(R.string.check_for_updates)) },
                        icon = painterResource(R.drawable.update),
                        trailingContent = {
                            Switch(
                                checked = checkForUpdates,
                                onCheckedChange = onCheckForUpdatesChange,
                            )
                        },
                        onClick = { onCheckForUpdatesChange(!checkForUpdates) },
                    ),
                )

                if (checkForUpdates) {
                    add(
                        Material3SettingsItem(
                            title = { Text(stringResource(R.string.update_notifications)) },
                            icon = painterResource(R.drawable.notification),
                            trailingContent = {
                                Switch(
                                    checked = updateNotifications,
                                    onCheckedChange = onUpdateNotificationsChange,
                                )
                            },
                            onClick = { onUpdateNotificationsChange(!updateNotifications) },
                        ),
                    )
                }
            },
        )

        Spacer(Modifier.height(32.dp))
    }

    TopAppBar(
        title = { Text(stringResource(R.string.updater)) },
        navigationIcon = {
            IconButton(
                onClick = navController::navigateUp,
                onLongClick = navController::backToMain,
            ) {
                Icon(
                    painter = painterResource(R.drawable.arrow_back),
                    contentDescription = null,
                )
            }
        },
    )
}

@Composable
fun NessAutoUpdateCard(
    modifier: Modifier = Modifier,
    autoCheckOnMount: Boolean = false,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<NessUpdateUiState>(NessUpdateUiState.Idle) }

    fun checkNow() {
        if (state is NessUpdateUiState.Checking || state is NessUpdateUiState.Downloading) return
        scope.launch {
            state = NessUpdateUiState.Checking
            state = NessInAppUpdater.checkForMobileUpdate()
        }
    }

    fun downloadAndInstall(release: com.metrolist.music.utils.MobileReleaseUpdate) {
        if (state is NessUpdateUiState.Downloading) return
        scope.launch {
            val res = NessInAppUpdater.downloadUpdateApk(
                context = context,
                release = release,
                onProgress = { prog -> state = prog },
            )
            res.onSuccess { file ->
                val launched = NessInAppUpdater.installDownloadedApk(context, file)
                state = NessUpdateUiState.ReadyToInstall(
                    release = release,
                    apkFile = file,
                    waitingPermission = !launched,
                )
            }.onFailure { err ->
                state = NessUpdateUiState.Error(
                    message = err.message ?: "Gagal mengunduh pembaruan.",
                    release = release,
                )
            }
        }
    }

    LaunchedEffect(autoCheckOnMount) {
        if (autoCheckOnMount) checkNow()
    }

    DisposableEffect(lifecycleOwner, state) {
        val observer = LifecycleEventObserver { _, event ->
            val current = state
            if (event == Lifecycle.Event.ON_RESUME &&
                current is NessUpdateUiState.ReadyToInstall &&
                current.waitingPermission &&
                current.apkFile.exists()
            ) {
                val launched = NessInAppUpdater.installDownloadedApk(context, current.apkFile)
                state = current.copy(waitingPermission = !launched)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    NessAutoUpdateCardView(
        state = state,
        currentVersion = BuildConfig.VERSION_NAME,
        onCheckNow = ::checkNow,
        onDownloadAndInstall = ::downloadAndInstall,
        onInstallReady = { ready ->
            val launched = NessInAppUpdater.installDownloadedApk(context, ready.apkFile)
            state = ready.copy(waitingPermission = !launched)
        },
        modifier = modifier,
    )
}

@Composable
fun NessAutoUpdateCardView(
    state: NessUpdateUiState,
    currentVersion: String,
    onCheckNow: () -> Unit,
    onDownloadAndInstall: (com.metrolist.music.utils.MobileReleaseUpdate) -> Unit,
    onInstallReady: (NessUpdateUiState.ReadyToInstall) -> Unit,
    modifier: Modifier = Modifier,
) {
    val cardShape = RoundedCornerShape(24.dp)
    val accent = MaterialTheme.colorScheme.primary
    var showNotes by remember { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(cardShape)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .originOpticalRim(
                shape = cardShape,
                borderWidth = 1.dp,
                specularPeak = 0.36f,
                bevelAlpha = 0.09f,
                accentColor = accent,
            )
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(end = 12.dp),
            ) {
                Text(
                    text = "Pembaruan In-App NESS",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = "Versi terpasang v$currentVersion · Tanpa uninstall",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Icon(
                painter = painterResource(R.drawable.update),
                contentDescription = null,
                tint = accent,
                modifier = Modifier.size(22.dp),
            )
        }

        when (state) {
            is NessUpdateUiState.Idle -> {
                Button(
                    onClick = onCheckNow,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                ) {
                    Text("Cek Pembaruan")
                }
            }

            is NessUpdateUiState.Checking -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(
                        text = "Memeriksa rilis terbaru di GitHub...",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            is NessUpdateUiState.UpToDate -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0xFF16A34A).copy(alpha = 0.14f))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    Icon(
                        painter = painterResource(R.drawable.check),
                        contentDescription = null,
                        tint = Color(0xFF4ADE80),
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.size(10.dp))
                    Text(
                        text = "Versi terbaru (v${state.currentVersion}) sudah terpasang.",
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF4ADE80),
                    )
                }
                OutlinedButton(
                    onClick = onCheckNow,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(44.dp),
                ) {
                    Text("Periksa Ulang")
                }
            }

            is NessUpdateUiState.Available -> {
                val rel = state.release
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Versi baru v${rel.version} tersedia (${NessInAppUpdater.formatBytesMb(rel.sizeBytes)})",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = accent,
                    )
                    if (rel.releaseNotes.isNotBlank()) {
                        TextButton(onClick = { showNotes = !showNotes }) {
                            Text(if (showNotes) "Sembunyikan catatan rilis" else "Lihat catatan rilis")
                        }
                        if (showNotes) {
                            Text(
                                text = rel.releaseNotes.take(700),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    Button(
                        onClick = { onDownloadAndInstall(rel) },
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                    ) {
                        Text("Update Otomatis Sekarang", fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            is NessUpdateUiState.Downloading -> {
                val totalLabel = if (state.totalBytes > 0L) {
                    "${NessInAppUpdater.formatBytesMb(state.downloadedBytes)} / ${NessInAppUpdater.formatBytesMb(state.totalBytes)}"
                } else {
                    NessInAppUpdater.formatBytesMb(state.downloadedBytes)
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Mengunduh v${state.release.version}...",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = "${state.progressPercent}%",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Bold,
                            color = accent,
                        )
                    }
                    LinearProgressIndicator(
                        progress = { (state.progressPercent / 100f).coerceIn(0f, 1f) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(50)),
                    )
                    Text(
                        text = totalLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            is NessUpdateUiState.ReadyToInstall -> {
                Text(
                    text = if (state.waitingPermission) {
                        "Izinkan pemasangan aplikasi dari NESS di Setelan Android, lalu kembali ke layar ini untuk memasang v${state.release.version}."
                    } else {
                        "Paket v${state.release.version} siap dipasang langsung di atas aplikasi saat ini."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FilledTonalButton(
                    onClick = { onInstallReady(state) },
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                ) {
                    Text(
                        text = if (state.waitingPermission) "Buka Setelan Izin & Pasang" else "Pasang Pembaruan Sekarang",
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            is NessUpdateUiState.Error -> {
                Text(
                    text = state.message,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
                Button(
                    onClick = {
                        if (state.release != null) onDownloadAndInstall(state.release) else onCheckNow()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                ) {
                    Text("Coba Lagi")
                }
            }
        }
    }
}
