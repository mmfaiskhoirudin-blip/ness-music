package com.metrolist.music.nessconnect

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.metrolist.music.R
import com.metrolist.music.ui.component.originOpticalRim

@Composable
fun NessConnectDevicePill(
    coordinator: NessConnectCoordinator?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val cloudConnected by coordinator?.cloudConnected?.collectAsStateWithLifecycle()
        ?: remember { mutableStateOf(false) }
    val onlineDevices by coordinator?.onlineCloudDevices?.collectAsStateWithLifecycle()
        ?: remember { mutableStateOf(emptyList()) }
    val lanStatus by coordinator?.lanStatus?.collectAsStateWithLifecycle()
        ?: remember { mutableStateOf(LanConnectionStatus.DISCONNECTED) }
    val lanSnapshot by coordinator?.lanSnapshot?.collectAsStateWithLifecycle()
        ?: remember { mutableStateOf(null) }

    val otherCloudDevices = onlineDevices.count { !it.isSelf }
    val isLive = cloudConnected || lanStatus == LanConnectionStatus.LIVE
    val label = when {
        lanStatus == LanConnectionStatus.LIVE -> "LAN · ${lanSnapshot?.desktopName ?: "Desktop"}"
        cloudConnected && otherCloudDevices > 0 -> "NESS Connect · ${otherCloudDevices + 1} Perangkat"
        cloudConnected -> "NESS Cloud Aktif"
        else -> "HP Ini · NESS Connect"
    }

    NessConnectDevicePillView(
        label = label,
        isLive = isLive,
        onClick = onClick,
        modifier = modifier,
    )
}

@Composable
fun NessConnectDevicePillView(
    label: String,
    isLive: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val pillShape = RoundedCornerShape(50)
    val accent = if (isLive) Color(0xFF22C55E) else Color(0xFF38BDF8)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        modifier = modifier
            .height(34.dp)
            .clip(pillShape)
            .background(Color(0xFF0E1525).copy(alpha = 0.72f))
            .originOpticalRim(
                shape = pillShape,
                borderWidth = 1.dp,
                specularPeak = 0.36f,
                bevelAlpha = 0.08f,
                accentColor = accent,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
    ) {
        Box(
            modifier = Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(accent),
        )
        Icon(
            painter = painterResource(if (isLive) R.drawable.cast_connected else R.drawable.cast),
            contentDescription = null,
            tint = Color.White.copy(alpha = 0.90f),
            modifier = Modifier.size(14.dp),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = Color.White.copy(alpha = 0.94f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NessConnectBottomSheet(
    coordinator: NessConnectCoordinator,
    onDismiss: () -> Unit,
) {
    DisposableEffect(coordinator) {
        coordinator.setDiscoveryActive(true)
        onDispose { coordinator.setDiscoveryActive(false) }
    }

    val cloudUser by coordinator.cloudUser.collectAsStateWithLifecycle()
    val cloudConnected by coordinator.cloudConnected.collectAsStateWithLifecycle()
    val onlineDevices by coordinator.onlineCloudDevices.collectAsStateWithLifecycle()
    val remoteCloudState by coordinator.remoteCloudState.collectAsStateWithLifecycle()
    val cloudPlaylists by coordinator.cloudPlaylists.collectAsStateWithLifecycle()
    val lanStatus by coordinator.lanStatus.collectAsStateWithLifecycle()
    val lanSnapshot by coordinator.lanSnapshot.collectAsStateWithLifecycle()
    val discoveredDesktops by coordinator.discoveredDesktops.collectAsStateWithLifecycle()
    val lanPlaylists by coordinator.lanPlaylists.collectAsStateWithLifecycle()
    val selectedDetail by coordinator.selectedPlaylistDetail.collectAsStateWithLifecycle()
    val busyMessage by coordinator.busyMessage.collectAsStateWithLifecycle()
    val statusBanner by coordinator.statusBanner.collectAsStateWithLifecycle()

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
    ) {
        NessConnectSheetContent(
            selfDeviceId = coordinator.cloudClient.deviceId,
            selfDeviceName = coordinator.cloudClient.deviceName,
            cloudUser = cloudUser,
            cloudConnected = cloudConnected,
            onlineDevices = onlineDevices,
            remoteCloudState = remoteCloudState,
            cloudPlaylists = cloudPlaylists,
            lanStatus = lanStatus,
            lanSnapshot = lanSnapshot,
            discoveredDesktops = discoveredDesktops,
            lanPlaylists = lanPlaylists,
            selectedDetail = selectedDetail,
            busyMessage = busyMessage,
            statusBanner = statusBanner,
            onDismissBanner = coordinator::dismissBanner,
            onSignInCloud = coordinator::signInCloud,
            onSignUpCloud = coordinator::signUpCloud,
            onSignOutCloud = coordinator::signOutCloud,
            onRefreshCloudPlaylists = coordinator::refreshCloudPlaylists,
            onTransferToCloudDevice = coordinator::transferCurrentToCloudDevice,
            onPullCloudToPhone = {
                coordinator.pullCloudPlaybackToPhone()
                onDismiss()
            },
            onSendRemoteCloudCommand = coordinator::sendRemoteCloudCommand,
            onPairDiscoveredDesktop = coordinator::pairDiscoveredDesktop,
            onPairLanManual = coordinator::pairLanManual,
            onDisconnectLan = coordinator::disconnectLan,
            onPullLanToPhone = {
                coordinator.pullLanPlaybackToPhone()
                onDismiss()
            },
            onTransferToLanDesktop = coordinator::transferCurrentToLanDesktop,
            onSendLanCommand = coordinator::sendLanCommand,
            onOpenLanPlaylist = coordinator::openLanPlaylistDetail,
            onOpenCloudPlaylist = coordinator::openCloudPlaylistDetail,
            onClosePlaylistDetail = coordinator::clearSelectedPlaylistDetail,
            onPlayPlaylist = { detail, idx ->
                coordinator.playPlaylistOnPhone(detail, idx)
                onDismiss()
            },
        )
    }
}

@Composable
fun NessConnectSheetContent(
    selfDeviceId: String,
    selfDeviceName: String,
    cloudUser: CloudUserSession?,
    cloudConnected: Boolean,
    onlineDevices: List<CloudPresenceDevice>,
    remoteCloudState: CloudPlaybackState?,
    cloudPlaylists: List<RemotePlaylistDetail>,
    lanStatus: LanConnectionStatus,
    lanSnapshot: PlaybackSnapshot?,
    discoveredDesktops: List<DiscoveredDesktop>,
    lanPlaylists: List<RemotePlaylistSummary>,
    selectedDetail: RemotePlaylistDetail?,
    busyMessage: String?,
    statusBanner: String?,
    onDismissBanner: () -> Unit,
    onSignInCloud: (String, String) -> Unit,
    onSignUpCloud: (String, String, String) -> Unit,
    onSignOutCloud: () -> Unit,
    onRefreshCloudPlaylists: () -> Unit,
    onTransferToCloudDevice: (CloudPresenceDevice) -> Unit,
    onPullCloudToPhone: () -> Unit,
    onSendRemoteCloudCommand: (String, String) -> Unit,
    onPairDiscoveredDesktop: (DiscoveredDesktop, String) -> Unit,
    onPairLanManual: (String, String) -> Unit,
    onDisconnectLan: () -> Unit,
    onPullLanToPhone: () -> Unit,
    onTransferToLanDesktop: () -> Unit,
    onSendLanCommand: (String, Map<String, Any?>) -> Unit,
    onOpenLanPlaylist: (String) -> Unit,
    onOpenCloudPlaylist: (RemotePlaylistDetail) -> Unit,
    onClosePlaylistDetail: () -> Unit,
    onPlayPlaylist: (RemotePlaylistDetail, Int) -> Unit,
    initialTab: Int = 0,
    modifier: Modifier = Modifier,
) {
    var selectedTab by rememberSaveable { mutableIntStateOf(initialTab.coerceIn(0, 2)) }
    val tabs = listOf("Perangkat", "Akun Cloud", "Wi-Fi Lokal")

    if (selectedDetail != null) {
        PlaylistDetailSheetView(
            detail = selectedDetail,
            onBack = onClosePlaylistDetail,
            onPlayTrack = { idx -> onPlayPlaylist(selectedDetail, idx) },
            modifier = modifier,
        )
        return
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "NESS Connect",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    text = "1 akun lintas perangkat & kontrol pemutaran instan",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            val anyLive = cloudConnected || lanStatus == LanConnectionStatus.LIVE
            Surface(
                shape = RoundedCornerShape(50),
                color = if (anyLive) Color(0xFF16A34A).copy(alpha = 0.16f) else MaterialTheme.colorScheme.surfaceContainerHigh,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(if (anyLive) Color(0xFF22C55E) else Color(0xFF38BDF8)),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = when {
                            cloudConnected && lanStatus == LanConnectionStatus.LIVE -> "Cloud + Wi-Fi"
                            cloudConnected -> "Cloud Online"
                            lanStatus == LanConnectionStatus.LIVE -> "Wi-Fi Live"
                            else -> "Siap"
                        },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = if (anyLive) Color(0xFF4ADE80) else MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }

        Spacer(Modifier.height(14.dp))

        // Segmented Origin Glass tab switcher
        val segShape = RoundedCornerShape(16.dp)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(segShape)
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .originOpticalRim(segShape, borderWidth = 1.dp, specularPeak = 0.25f, bevelAlpha = 0.06f)
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            tabs.forEachIndexed { index, title ->
                val isSelected = selectedTab == index
                val bg by animateColorAsState(
                    targetValue = if (isSelected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                    animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                    label = "connectTabBg",
                )
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .weight(1f)
                        .height(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(bg)
                        .clickable { selectedTab = index },
                ) {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        color = if (isSelected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        if (busyMessage != null) {
            Spacer(Modifier.height(12.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(10.dp))
                Text(
                    text = busyMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }

        if (statusBanner != null) {
            Spacer(Modifier.height(12.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.72f))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Text(
                    text = statusBanner,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onDismissBanner) {
                    Text("Tutup")
                }
            }
        }

        Spacer(Modifier.height(16.dp))

        when (selectedTab) {
            0 -> DevicesTabContent(
                selfDeviceId = selfDeviceId,
                selfDeviceName = selfDeviceName,
                cloudUser = cloudUser,
                onlineDevices = onlineDevices,
                remoteCloudState = remoteCloudState,
                lanStatus = lanStatus,
                lanSnapshot = lanSnapshot,
                onOpenCloudTab = { selectedTab = 1 },
                onOpenLanTab = { selectedTab = 2 },
                onTransferToCloudDevice = onTransferToCloudDevice,
                onPullCloudToPhone = onPullCloudToPhone,
                onSendRemoteCloudCommand = onSendRemoteCloudCommand,
                onPullLanToPhone = onPullLanToPhone,
                onTransferToLanDesktop = onTransferToLanDesktop,
                onSendLanCommand = onSendLanCommand,
            )
            1 -> CloudAccountTabContent(
                cloudUser = cloudUser,
                cloudConnected = cloudConnected,
                cloudPlaylists = cloudPlaylists,
                onSignInCloud = onSignInCloud,
                onSignUpCloud = onSignUpCloud,
                onSignOutCloud = onSignOutCloud,
                onRefreshPlaylists = onRefreshCloudPlaylists,
                onOpenPlaylist = onOpenCloudPlaylist,
                onPlayPlaylist = { pl -> onPlayPlaylist(pl, 0) },
            )
            else -> LocalLanTabContent(
                lanStatus = lanStatus,
                lanSnapshot = lanSnapshot,
                discoveredDesktops = discoveredDesktops,
                lanPlaylists = lanPlaylists,
                onPairDiscoveredDesktop = onPairDiscoveredDesktop,
                onPairLanManual = onPairLanManual,
                onDisconnectLan = onDisconnectLan,
                onOpenLanPlaylist = onOpenLanPlaylist,
            )
        }

        Spacer(Modifier.height(20.dp))
    }
}

@Composable
private fun DevicesTabContent(
    selfDeviceId: String,
    selfDeviceName: String,
    cloudUser: CloudUserSession?,
    onlineDevices: List<CloudPresenceDevice>,
    remoteCloudState: CloudPlaybackState?,
    lanStatus: LanConnectionStatus,
    lanSnapshot: PlaybackSnapshot?,
    onOpenCloudTab: () -> Unit,
    onOpenLanTab: () -> Unit,
    onTransferToCloudDevice: (CloudPresenceDevice) -> Unit,
    onPullCloudToPhone: () -> Unit,
    onSendRemoteCloudCommand: (String, String) -> Unit,
    onPullLanToPhone: () -> Unit,
    onTransferToLanDesktop: () -> Unit,
    onSendLanCommand: (String, Map<String, Any?>) -> Unit,
) {
    val activeRemoteCloud = remoteCloudState?.takeIf {
        it.track != null && it.activeDeviceId.isNotBlank() && it.activeDeviceId != selfDeviceId
    }
    val activeLanTrack = lanSnapshot?.takeIf { lanStatus == LanConnectionStatus.LIVE && it.track != null }

    if (activeRemoteCloud != null && activeRemoteCloud.track != null) {
        RemoteNowPlayingCard(
            badgeLabel = "Sedang diputar di ${activeRemoteCloud.activeDeviceName.ifBlank { "Perangkat Cloud" }}",
            track = activeRemoteCloud.track,
            isPlaying = activeRemoteCloud.isPlaying,
            onPrev = { onSendRemoteCloudCommand(activeRemoteCloud.activeDeviceId, "prev") },
            onTogglePlay = { onSendRemoteCloudCommand(activeRemoteCloud.activeDeviceId, "toggle") },
            onNext = { onSendRemoteCloudCommand(activeRemoteCloud.activeDeviceId, "next") },
            onPullToPhone = onPullCloudToPhone,
        )
        Spacer(Modifier.height(14.dp))
    } else if (activeLanTrack != null && activeLanTrack.track != null) {
        RemoteNowPlayingCard(
            badgeLabel = "Wi-Fi Lokal · ${activeLanTrack.desktopName}",
            track = activeLanTrack.track,
            isPlaying = activeLanTrack.isPlaying,
            onPrev = { onSendLanCommand("prev", emptyMap()) },
            onTogglePlay = { onSendLanCommand("toggle", emptyMap()) },
            onNext = { onSendLanCommand("next", emptyMap()) },
            onPullToPhone = onPullLanToPhone,
        )
        Spacer(Modifier.height(14.dp))
    }

    val cardShape = RoundedCornerShape(22.dp)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(cardShape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.28f, bevelAlpha = 0.06f)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Pilih Perangkat Pemutar",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )

        // This Phone row
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.42f))
                .padding(horizontal = 14.dp, vertical = 12.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(9.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF22C55E)),
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "HP Ini ($selfDeviceName)",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = "Pemutar aktif utama di tangan lo",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = "Aktif",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
            )
        }

        // Other Cloud devices
        val otherDevices = onlineDevices.filter { !it.isSelf }
        otherDevices.forEach { dev ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(Color(0xFF38BDF8)),
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                    Text(
                        text = dev.deviceName,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "${dev.deviceType.uppercase()} · NESS Cloud",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                FilledTonalButton(
                    onClick = { onTransferToCloudDevice(dev) },
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Text("Putar", maxLines = 1)
                }
            }
        }

        // LAN Desktop target row
        if (lanStatus == LanConnectionStatus.LIVE && lanSnapshot != null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Icon(
                    painter = painterResource(R.drawable.wifi_proxy),
                    contentDescription = null,
                    tint = Color(0xFF22C55E),
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                    Text(
                        text = lanSnapshot.desktopName,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "Wi-Fi Lokal · ${lanSnapshot.activeTarget.uppercase()}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                FilledTonalButton(
                    onClick = onTransferToLanDesktop,
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Text("Kirim", maxLines = 1)
                }
            }
        }

        if (cloudUser == null || otherDevices.isEmpty()) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f))
            Text(
                text = if (cloudUser == null) {
                    "Masuk 1 akun NESS Cloud atau hubungkan Wi-Fi Lokal untuk mengontrol NESS Desktop / Smart TV."
                } else {
                    "Belum ada perangkat lain online pada akun ${cloudUser.email}. Buka NESS Desktop lalu login dengan akun yang sama."
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (cloudUser == null) {
                    Button(
                        onClick = onOpenCloudTab,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Masuk Akun")
                    }
                }
                OutlinedButton(
                    onClick = onOpenLanTab,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Wi-Fi Lokal")
                }
            }
        }
    }
}

@Composable
private fun RemoteNowPlayingCard(
    badgeLabel: String,
    track: CanonicalTrack,
    isPlaying: Boolean,
    onPrev: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onPullToPhone: () -> Unit,
) {
    val cardShape = RoundedCornerShape(22.dp)
    val accent = Color(0xFF38BDF8)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(cardShape)
            .background(Color(0xFF10192B))
            .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.42f, bevelAlpha = 0.10f, accentColor = accent)
            .padding(16.dp),
    ) {
        Text(
            text = badgeLabel,
            style = MaterialTheme.typography.labelMedium,
            color = accent,
            fontWeight = FontWeight.SemiBold,
        )
        Spacer(Modifier.height(10.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color(0xFF17253B))
                    .originOpticalRim(RoundedCornerShape(10.dp), borderWidth = 1.dp, specularPeak = 0.28f),
            ) {
                Icon(
                    painter = painterResource(R.drawable.music_note),
                    contentDescription = null,
                    tint = accent.copy(alpha = 0.65f),
                    modifier = Modifier.size(24.dp),
                )
                if (track.thumbnail.isNotBlank()) {
                    AsyncImage(
                        model = track.thumbnail,
                        contentDescription = track.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(10.dp)),
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = track.title,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = Color.White,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = track.artist.ifBlank { "NESS Music" },
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.72f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onPrev, modifier = Modifier.size(40.dp)) {
                    Icon(
                        painter = painterResource(R.drawable.skip_previous),
                        contentDescription = "Sebelumnya",
                        tint = Color.White,
                    )
                }
                IconButton(
                    onClick = onTogglePlay,
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(accent),
                ) {
                    Icon(
                        painter = painterResource(if (isPlaying) R.drawable.pause else R.drawable.play),
                        contentDescription = if (isPlaying) "Jeda" else "Putar",
                        tint = Color(0xFF06121E),
                    )
                }
                IconButton(onClick = onNext, modifier = Modifier.size(40.dp)) {
                    Icon(
                        painter = painterResource(R.drawable.skip_next),
                        contentDescription = "Berikutnya",
                        tint = Color.White,
                    )
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        Button(
            onClick = onPullToPhone,
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(containerColor = accent, contentColor = Color(0xFF06121E)),
            modifier = Modifier
                .fillMaxWidth()
                .height(44.dp),
        ) {
            Text(
                text = "Tarik Musik ke HP Ini",
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun CloudAccountTabContent(
    cloudUser: CloudUserSession?,
    cloudConnected: Boolean,
    cloudPlaylists: List<RemotePlaylistDetail>,
    onSignInCloud: (String, String) -> Unit,
    onSignUpCloud: (String, String, String) -> Unit,
    onSignOutCloud: () -> Unit,
    onRefreshPlaylists: () -> Unit,
    onOpenPlaylist: (RemotePlaylistDetail) -> Unit,
    onPlayPlaylist: (RemotePlaylistDetail) -> Unit,
) {
    var isRegisterMode by rememberSaveable { mutableStateOf(false) }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var displayName by rememberSaveable { mutableStateOf("") }

    val cardShape = RoundedCornerShape(22.dp)
    if (cloudUser == null) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(cardShape)
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.28f, bevelAlpha = 0.06f)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = if (isRegisterMode) "Buat Akun NESS Cloud" else "Masuk ke NESS Cloud",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "Login dengan 1 akun yang sama di Laptop & HP untuk sinkronisasi playlist serta kontrol pemutaran dari mana saja.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (isRegisterMode) {
                OutlinedTextField(
                    value = displayName,
                    onValueChange = { displayName = it },
                    label = { Text("Nama Tampilan") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("Email") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Kata Sandi") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = {
                    if (isRegisterMode) onSignUpCloud(email, password, displayName)
                    else onSignInCloud(email, password)
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text(if (isRegisterMode) "Daftar & Hubungkan" else "Masuk")
            }
            TextButton(
                onClick = { isRegisterMode = !isRegisterMode },
                modifier = Modifier.align(Alignment.CenterHorizontally),
            ) {
                Text(if (isRegisterMode) "Sudah punya akun? Masuk" else "Belum punya akun? Daftar gratis")
            }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(cardShape)
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.28f, bevelAlpha = 0.06f)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        painter = painterResource(R.drawable.cloud),
                        contentDescription = null,
                        tint = if (cloudConnected) Color(0xFF22C55E) else MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(22.dp),
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = cloudUser.displayName.ifBlank { cloudUser.email },
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = "${cloudUser.email} · ${if (cloudConnected) "Realtime Aktif" else "Menyambungkan..."}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(
                        onClick = onRefreshPlaylists,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Sinkronkan")
                    }
                    OutlinedButton(
                        onClick = onSignOutCloud,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Keluar")
                    }
                }
            }

            if (cloudPlaylists.isNotEmpty()) {
                Text(
                    text = "Playlist NESS Cloud",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                cloudPlaylists.forEach { pl ->
                    RemotePlaylistRow(
                        name = pl.name,
                        trackCount = pl.tracks.size,
                        cover = pl.cover,
                        onOpen = { onOpenPlaylist(pl) },
                        onPlayNow = { onPlayPlaylist(pl) },
                    )
                }
            }
        }
    }
}

@Composable
private fun LocalLanTabContent(
    lanStatus: LanConnectionStatus,
    lanSnapshot: PlaybackSnapshot?,
    discoveredDesktops: List<DiscoveredDesktop>,
    lanPlaylists: List<RemotePlaylistSummary>,
    onPairDiscoveredDesktop: (DiscoveredDesktop, String) -> Unit,
    onPairLanManual: (String, String) -> Unit,
    onDisconnectLan: () -> Unit,
    onOpenLanPlaylist: (String) -> Unit,
) {
    var hostInput by rememberSaveable { mutableStateOf("") }
    var pinInput by rememberSaveable { mutableStateOf("") }
    val cardShape = RoundedCornerShape(22.dp)

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (lanStatus == LanConnectionStatus.LIVE && lanSnapshot != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(cardShape)
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.28f, bevelAlpha = 0.06f)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = lanSnapshot.desktopName,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = "Terhubung lewat Wi-Fi Lokal",
                            style = MaterialTheme.typography.bodySmall,
                            color = Color(0xFF4ADE80),
                        )
                    }
                    OutlinedButton(onClick = onDisconnectLan, shape = RoundedCornerShape(12.dp)) {
                        Text("Putuskan")
                    }
                }
            }

            if (lanPlaylists.isNotEmpty()) {
                Text(
                    text = "Playlist NESS Desktop",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                lanPlaylists.forEach { pl ->
                    RemotePlaylistRow(
                        name = pl.name,
                        trackCount = pl.trackCount,
                        cover = pl.cover,
                        onOpen = { onOpenLanPlaylist(pl.id) },
                        onPlayNow = { onOpenLanPlaylist(pl.id) },
                    )
                }
            }
        } else {
            if (discoveredDesktops.isNotEmpty()) {
                Text(
                    text = "Ditemukan Otomatis di Wi-Fi",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                discoveredDesktops.forEach { host ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainer)
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(host.name, fontWeight = FontWeight.SemiBold)
                            Text(
                                text = "${host.host}:${host.port}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Button(
                            onClick = { onPairDiscoveredDesktop(host, pinInput) },
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Text("Sambung")
                        }
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(cardShape)
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .originOpticalRim(cardShape, borderWidth = 1.dp, specularPeak = 0.28f, bevelAlpha = 0.06f)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "Sambungkan Manual ke NESS Desktop",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                )
                OutlinedTextField(
                    value = hostInput,
                    onValueChange = { hostInput = it },
                    label = { Text("IP / Link Pair (mis. 192.168.1.10:38480)") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = pinInput,
                    onValueChange = { pinInput = it },
                    label = { Text("PIN Desktop (opsional jika link pair)") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onPairLanManual(hostInput, pinInput) },
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                ) {
                    Text("Hubungkan lewat Wi-Fi")
                }
            }
        }
    }
}

@Composable
private fun RemotePlaylistRow(
    name: String,
    trackCount: Int,
    cover: String,
    onOpen: () -> Unit,
    onPlayNow: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .clickable(onClick = onOpen)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        AsyncImage(
            model = cover.ifBlank { null },
            contentDescription = name,
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHighest),
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = name,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = "$trackCount lagu",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        FilledTonalButton(
            onClick = onPlayNow,
            shape = RoundedCornerShape(12.dp),
        ) {
            Text("Putar")
        }
    }
}

@Composable
private fun PlaylistDetailSheetView(
    detail: RemotePlaylistDetail,
    onBack: () -> Unit,
    onPlayTrack: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            IconButton(onClick = onBack) {
                Icon(painterResource(R.drawable.arrow_back), contentDescription = "Kembali")
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = detail.name,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = "${detail.tracks.size} lagu tersinkron",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Button(
                onClick = { onPlayTrack(0) },
                shape = RoundedCornerShape(14.dp),
            ) {
                Text("Putar Semua")
            }
        }
        Spacer(Modifier.height(10.dp))
        LazyColumn(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 440.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            itemsIndexed(detail.tracks) { index, track ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainer)
                        .clickable { onPlayTrack(index) }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    AsyncImage(
                        model = track.thumbnail.ifBlank { null },
                        contentDescription = track.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainerHighest),
                    )
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = track.title,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = track.artist.ifBlank { "NESS Music" },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}
