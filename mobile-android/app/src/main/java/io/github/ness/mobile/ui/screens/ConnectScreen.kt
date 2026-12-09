package io.github.ness.mobile.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.DiscoveredDesktop
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.theme.NessColors

@Composable
fun ConnectScreen(
    uiState: NessUiState,
    onRefreshLan: () -> Unit,
    onPairPin: (host: String, pin: String) -> Unit,
    onPairLink: (link: String) -> Unit
) {
    var selectedHost by remember { mutableStateOf<DiscoveredDesktop?>(null) }
    var manualHost by remember { mutableStateOf("") }
    var pinInput by remember { mutableStateOf("") }
    var qrLinkInput by remember { mutableStateOf("") }
    var useQrLinkMode by remember { mutableStateOf(false) }

    val scroll = rememberScrollState()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(NessColors.Background)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .verticalScroll(scroll)
            .padding(horizontal = 20.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Spacer(Modifier.height(12.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "NESS Connect",
                    color = NessColors.TextPrimary,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.5).sp
                )
                Text(
                    text = "Hubungkan ke PC di Wi-Fi yang sama",
                    color = NessColors.TextMuted,
                    fontSize = 14.sp
                )
            }
            IconButton(onClick = onRefreshLan) {
                Icon(
                    imageVector = Icons.Rounded.Refresh,
                    contentDescription = "Pindai ulang Wi-Fi",
                    tint = NessColors.TextPrimary
                )
            }
        }

        // Mode toggle: PIN / Auto Wi-Fi vs Paste QR Link
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(NessColors.Surface)
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf(false to "Wi-Fi & PIN", true to "Tempel Link HP").forEach { (isLinkMode, title) ->
                val active = useQrLinkMode == isLinkMode
                Surface(
                    onClick = { useQrLinkMode = isLinkMode },
                    modifier = Modifier
                        .weight(1f)
                        .height(40.dp),
                    shape = RoundedCornerShape(10.dp),
                    color = if (active) NessColors.AccentWhite else NessColors.Surface
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(
                            text = title,
                            color = if (active) NessColors.AccentInk else NessColors.TextMuted,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }

        if (!useQrLinkMode) {
            // Auto-discovered NESS Desktop PCs via mDNS
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .animateContentSize(spring(stiffness = Spring.StiffnessMediumLow)),
                shape = RoundedCornerShape(18.dp),
                color = NessColors.Surface,
                border = BorderStroke(1.dp, NessColors.Border)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Wifi,
                            contentDescription = null,
                            tint = NessColors.Emerald,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(
                            text = if (uiState.discoveredHosts.isEmpty()) "Mencari NESS Desktop di Wi-Fi..." else "PC Ditemukan di Wi-Fi",
                            color = NessColors.TextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    if (uiState.discoveredHosts.isEmpty()) {
                        Text(
                            text = "Buka NESS Desktop → Perangkat → Remote → Aktifkan. Atau isi IP LAN secara manual di bawah.",
                            color = NessColors.TextMuted,
                            fontSize = 13.sp,
                            lineHeight = 19.sp
                        )
                    } else {
                        uiState.discoveredHosts.forEach { host ->
                            val isSelected = selectedHost?.id == host.id
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable {
                                        selectedHost = host
                                        manualHost = "${host.host}:${host.port}"
                                    },
                                shape = RoundedCornerShape(12.dp),
                                color = if (isSelected) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                                border = BorderStroke(
                                    1.dp,
                                    if (isSelected) NessColors.Emerald.copy(alpha = 0.6f) else NessColors.Border
                                )
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(38.dp)
                                            .clip(CircleShape)
                                            .background(NessColors.Background),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Computer,
                                            contentDescription = null,
                                            tint = if (isSelected) NessColors.Emerald else NessColors.TextPrimary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = host.name,
                                            color = NessColors.TextPrimary,
                                            fontSize = 15.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                        Text(
                                            text = "${host.host}:${host.port}",
                                            color = NessColors.TextMuted,
                                            fontSize = 12.sp
                                        )
                                    }
                                    Text(
                                        text = if (isSelected) "Dipilih" else "Pilih",
                                        color = if (isSelected) NessColors.Emerald else NessColors.TextMuted,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Host IP + 6-digit PIN form
            val activeTargetHost = manualHost.ifBlank { selectedHost?.let { "${it.host}:${it.port}" }.orEmpty() }
            OutlinedTextField(
                value = manualHost,
                onValueChange = { manualHost = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Alamat IP PC (contoh: 192.168.1.10)") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = NessColors.AccentWhite,
                    unfocusedBorderColor = NessColors.BorderStrong,
                    focusedTextColor = NessColors.TextPrimary,
                    unfocusedTextColor = NessColors.TextPrimary,
                    focusedLabelColor = NessColors.TextPrimary,
                    unfocusedLabelColor = NessColors.TextMuted
                ),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
            )

            OutlinedTextField(
                value = pinInput,
                onValueChange = { raw -> pinInput = raw.filter { it.isDigit() }.take(6) },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("PIN 6 Digit dari NESS Desktop") },
                placeholder = { Text("000000", modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                textStyle = androidx.compose.ui.text.TextStyle(
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 6.sp,
                    textAlign = TextAlign.Center
                ),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = NessColors.AccentWhite,
                    unfocusedBorderColor = NessColors.BorderStrong,
                    focusedTextColor = NessColors.TextPrimary,
                    unfocusedTextColor = NessColors.TextPrimary,
                    focusedLabelColor = NessColors.TextPrimary,
                    unfocusedLabelColor = NessColors.TextMuted
                ),
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.NumberPassword,
                    imeAction = ImeAction.Done
                ),
                keyboardActions = KeyboardActions(
                    onDone = {
                        if (!uiState.pairBusy) onPairPin(activeTargetHost, pinInput)
                    }
                )
            )

            Button(
                onClick = { onPairPin(activeTargetHost, pinInput) },
                enabled = !uiState.pairBusy && activeTargetHost.isNotBlank() && pinInput.length == 6,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = NessColors.AccentWhite,
                    contentColor = NessColors.AccentInk
                )
            ) {
                if (uiState.pairBusy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        strokeWidth = 2.dp,
                        color = NessColors.AccentInk
                    )
                } else {
                    Text("Hubungkan ke PC", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }
            }
        } else {
            // Paste QR link mode (1-tap from "Link HP" button on Desktop!)
            OutlinedTextField(
                value = qrLinkInput,
                onValueChange = { qrLinkInput = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Tempel Link HP dari NESS Desktop") },
                placeholder = { Text("http://192.168.1.10:38480/remote?pair=...") },
                leadingIcon = {
                    Icon(Icons.Rounded.Link, contentDescription = null, tint = NessColors.TextMuted)
                },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = NessColors.AccentWhite,
                    unfocusedBorderColor = NessColors.BorderStrong,
                    focusedTextColor = NessColors.TextPrimary,
                    unfocusedTextColor = NessColors.TextPrimary,
                    focusedLabelColor = NessColors.TextPrimary,
                    unfocusedLabelColor = NessColors.TextMuted
                )
            )

            Button(
                onClick = { onPairLink(qrLinkInput) },
                enabled = !uiState.pairBusy && qrLinkInput.isNotBlank(),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = NessColors.AccentWhite,
                    contentColor = NessColors.AccentInk
                )
            ) {
                if (uiState.pairBusy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        strokeWidth = 2.dp,
                        color = NessColors.AccentInk
                    )
                } else {
                    Text("Sambungkan Lewat Link", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }
            }
        }

        AnimatedVisibility(
            visible = uiState.pairError.isNotBlank(),
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically()
        ) {
            Text(
                text = uiState.pairError,
                color = NessColors.Danger,
                fontSize = 13.sp,
                modifier = Modifier.padding(top = 2.dp)
            )
        }
    }
}
