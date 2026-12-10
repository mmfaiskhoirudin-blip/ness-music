package io.github.ness.mobile.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.ShimmerBox
import io.github.ness.mobile.ui.components.formatTimeSec
import io.github.ness.mobile.ui.theme.NessColors
import java.util.Calendar

private val MOOD_CHIPS = listOf(
    null to "Semua",
    "Chill Santai Lo-Fi" to "Santai",
    "Deep Focus Instrumental" to "Fokus",
    "Pop Energik Workout" to "Energik",
    "Lagu Galau Indonesia" to "Galau",
    "Indie Indonesia Terbaik" to "Indie ID",
    "Slowed Reverb Aesthetic" to "Slowed"
)

@Composable
fun HomeTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int
) {
    val greeting = remember {
        when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
            in 4..10 -> "Selamat Pagi"
            in 11..14 -> "Selamat Siang"
            in 15..18 -> "Selamat Sore"
            else -> "Selamat Malam"
        }
    }
    val targetTag = when (uiState.outputMode) {
        ActiveOutputMode.LAN_CAST -> "cast"
        ActiveOutputMode.CLOUD_REMOTE, ActiveOutputMode.LAN_DESKTOP -> "desktop"
        ActiveOutputMode.LOCAL_PHONE -> "phone"
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = bottomInsetDp.dp)
    ) {
        // Clean Apple-style Top Header
        item(key = "home_header") {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = greeting,
                        color = NessColors.TextPrimary,
                        fontSize = 26.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.5).sp
                    )
                    if (uiState.cloudUser != null) {
                        Text(
                            text = uiState.cloudUser.displayName,
                            color = NessColors.TextMuted,
                            fontSize = 13.sp
                        )
                    }
                }
                DeviceStatusPill(
                    activeTarget = targetTag,
                    label = uiState.activeDeviceLabel,
                    onClick = { vm.openDeviceSheet(true) }
                )
            }
        }

        // Mood Filter Pills
        item(key = "mood_chips") {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 20.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(MOOD_CHIPS) { (moodQuery, label) ->
                    val selected = uiState.selectedMood == moodQuery
                    Surface(
                        onClick = { vm.loadHomeFeed(moodQuery) },
                        shape = CircleShape,
                        color = if (selected) NessColors.AccentWhite else NessColors.SurfaceRaised.copy(alpha = 0.72f),
                        border = BorderStroke(
                            0.8.dp,
                            if (selected) NessColors.AccentWhite else NessColors.Border
                        )
                    ) {
                        Text(
                            text = label,
                            color = if (selected) NessColors.AccentInk else NessColors.TextPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
                        )
                    }
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        // Recently Played Strip (instant offline resume!)
        if (uiState.recentHistory.isNotEmpty() && uiState.selectedMood == null) {
            item(key = "recent_header") {
                SectionTitleRow(title = "Baru Diputar", subtitle = "Lanjutkan yang terakhir didengar")
            }
            item(key = "recent_row") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    itemsIndexed(uiState.recentHistory.take(12), key = { idx, t -> "rec_${t.stableKey}_$idx" }) { _, tr ->
                        SquareAlbumCard(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            sizeDp = 124,
                            onClick = { vm.playTrackStandalone(tr) }
                        )
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }

        // Loading Skeletons
        if (uiState.loadingHome && uiState.homeShelves.isEmpty()) {
            item(key = "loading_skeletons") {
                Column(
                    modifier = Modifier.padding(horizontal = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    ShimmerBox(Modifier.width(160.dp).height(22.dp), RoundedCornerShape(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        repeat(3) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                ShimmerBox(Modifier.size(138.dp), RoundedCornerShape(16.dp))
                                ShimmerBox(Modifier.width(110.dp).height(14.dp), RoundedCornerShape(6.dp))
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    repeat(5) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            ShimmerBox(Modifier.size(52.dp), RoundedCornerShape(10.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                ShimmerBox(Modifier.width(190.dp).height(14.dp), RoundedCornerShape(6.dp))
                                ShimmerBox(Modifier.width(120.dp).height(12.dp), RoundedCornerShape(6.dp))
                            }
                        }
                    }
                }
            }
        } else if (uiState.homeError != null && uiState.homeShelves.isEmpty()) {
            item(key = "home_error") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 24.dp, vertical = 48.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = uiState.homeError,
                        color = NessColors.TextMuted,
                        fontSize = 14.sp
                    )
                    Button(
                        onClick = { vm.loadHomeFeed() },
                        shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NessColors.AccentWhite,
                            contentColor = NessColors.AccentInk
                        )
                    ) {
                        Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Coba Lagi", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        } else {
            // Live YouTube Music Shelves (varied layout: Carousel for shelf 0 & 2, crisp Track Rows for shelf 1+)
            uiState.homeShelves.forEachIndexed { shelfIdx, shelf ->
                item(key = "shelf_hdr_${shelf.id}") {
                    SectionTitleRow(title = shelf.title, subtitle = shelf.subtitle)
                }
                if (shelfIdx % 2 == 0) {
                    item(key = "shelf_carousel_${shelf.id}") {
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(14.dp)
                        ) {
                            itemsIndexed(shelf.tracks.take(14), key = { i, t -> "${shelf.id}_${t.stableKey}_$i" }) { idx, tr ->
                                SquareAlbumCard(
                                    track = tr,
                                    artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                                    sizeDp = 148,
                                    onClick = { vm.playTrackStandalone(tr, shelf.tracks, idx) }
                                )
                            }
                        }
                        Spacer(Modifier.height(18.dp))
                    }
                } else {
                    itemsIndexed(
                        shelf.tracks.take(8),
                        key = { i, t -> "${shelf.id}_row_${t.stableKey}_$i" }
                    ) { idx, tr ->
                        TrackListItemRow(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            isActive = uiState.currentTrack?.stableKey == tr.stableKey,
                            onPlay = { vm.playTrackStandalone(tr, shelf.tracks, idx) },
                            onAddToPlaylist = { vm.openAddToPlaylistSheet(tr) }
                        )
                    }
                    item(key = "shelf_sp_${shelf.id}") { Spacer(Modifier.height(18.dp)) }
                }
            }
        }
    }
}

@Composable
fun SearchTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int
) {
    val keyboard = LocalSoftwareKeyboardController.current
    val quickSuggestions = remember {
        listOf("Tulus", "Hindia", "Nadin Amizah", "Joji", "The Weeknd", "Bernadya", "Billie Eilish", "Mr.Kitty")
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .padding(horizontal = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            text = "Cari",
            color = NessColors.TextPrimary,
            fontSize = 28.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.5).sp,
            modifier = Modifier.padding(top = 12.dp)
        )

        OutlinedTextField(
            value = uiState.searchQuery,
            onValueChange = { vm.updateSearchQuery(it) },
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("Judul lagu, artis, atau lirik...", color = NessColors.TextMuted) },
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = NessColors.TextMuted) },
            trailingIcon = {
                if (uiState.searchQuery.isNotEmpty()) {
                    IconButton(onClick = { vm.updateSearchQuery("") }) {
                        Icon(Icons.Rounded.Close, contentDescription = "Hapus", tint = NessColors.TextMuted)
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(16.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = NessColors.SurfaceRaised.copy(alpha = 0.7f),
                unfocusedContainerColor = NessColors.Surface.copy(alpha = 0.85f),
                focusedBorderColor = NessColors.BorderStrong,
                unfocusedBorderColor = NessColors.Border,
                focusedTextColor = NessColors.TextPrimary,
                unfocusedTextColor = NessColors.TextPrimary
            ),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(
                onSearch = {
                    keyboard?.hide()
                    vm.runSearch()
                }
            )
        )

        // Filter Chips: Lagu vs Semua (Video/Remix/Live)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(true to "Lagu", false to "Semua (Video & Remix)").forEach { (songsOnly, label) ->
                val active = uiState.searchSongsOnly == songsOnly
                Surface(
                    onClick = { vm.setSearchSongsOnly(songsOnly) },
                    shape = CircleShape,
                    color = if (active) NessColors.AccentWhite else NessColors.SurfaceRaised.copy(alpha = 0.65f),
                    border = BorderStroke(0.8.dp, if (active) NessColors.AccentWhite else NessColors.Border)
                ) {
                    Text(
                        text = label,
                        color = if (active) NessColors.AccentInk else NessColors.TextPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                    )
                }
            }
        }

        when {
            uiState.searching -> {
                Box(Modifier.fillMaxSize().padding(bottom = bottomInsetDp.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = NessColors.AccentWhite, strokeWidth = 2.dp)
                }
            }
            uiState.searchResults.isNotEmpty() -> {
                LazyColumn(
                    contentPadding = PaddingValues(bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    itemsIndexed(uiState.searchResults, key = { i, t -> "sr_${t.stableKey}_$i" }) { _, tr ->
                        TrackListItemRow(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            isActive = uiState.currentTrack?.stableKey == tr.stableKey,
                            horizontalPadding = 0,
                            onPlay = { vm.playTrackStandalone(tr) },
                            onAddToPlaylist = { vm.openAddToPlaylistSheet(tr) }
                        )
                    }
                }
            }
            else -> {
                LazyColumn(
                    contentPadding = PaddingValues(bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    if (uiState.searchHistory.isNotEmpty()) {
                        item {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Pencarian Terakhir", color = NessColors.TextPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                                Text(
                                    text = "Hapus",
                                    color = NessColors.TextMuted,
                                    fontSize = 13.sp,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable { vm.clearSearchHistory() }
                                        .padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                        }
                        items(uiState.searchHistory) { hist ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable {
                                        keyboard?.hide()
                                        vm.runSearch(hist)
                                    }
                                    .padding(vertical = 10.dp, horizontal = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Icon(Icons.Rounded.History, contentDescription = null, tint = NessColors.TextMuted, modifier = Modifier.size(20.dp))
                                Text(hist, color = NessColors.TextPrimary, fontSize = 15.sp, modifier = Modifier.weight(1f))
                            }
                        }
                    }

                    item {
                        Text(
                            text = "Jelajahi Artis Populer",
                            color = NessColors.TextPrimary,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(quickSuggestions) { artist ->
                                Surface(
                                    onClick = {
                                        keyboard?.hide()
                                        vm.runSearch(artist)
                                    },
                                    shape = CircleShape,
                                    color = NessColors.Surface,
                                    border = BorderStroke(0.8.dp, NessColors.Border)
                                ) {
                                    Text(
                                        text = artist,
                                        color = NessColors.TextPrimary,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Medium,
                                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionTitleRow(title: String, subtitle: String = "") {
    Column(modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp)) {
        Text(
            text = title,
            color = NessColors.TextPrimary,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.3).sp
        )
        if (subtitle.isNotBlank()) {
            Text(
                text = subtitle,
                color = NessColors.TextMuted,
                fontSize = 13.sp
            )
        }
    }
}

@Composable
private fun SquareAlbumCard(
    track: CanonicalTrack,
    artUrl: String?,
    sizeDp: Int,
    onClick: () -> Unit
) {
    Column(
        modifier = Modifier
            .width(sizeDp.dp)
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(7.dp)
    ) {
        Box(modifier = Modifier.size(sizeDp.dp)) {
            CrossfadeCoverArt(
                url = artUrl,
                modifier = Modifier.fillMaxSize(),
                shape = RoundedCornerShape(16.dp),
                iconSize = 36.dp
            )
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(8.dp)
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.56f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.PlayArrow,
                    contentDescription = "Putar",
                    tint = Color.White,
                    modifier = Modifier.size(20.dp)
                )
            }
        }
        Text(
            text = track.title,
            color = NessColors.TextPrimary,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = track.artist,
            color = NessColors.TextMuted,
            fontSize = 12.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun TrackListItemRow(
    track: CanonicalTrack,
    artUrl: String?,
    isActive: Boolean,
    horizontalPadding: Int = 20,
    onPlay: () -> Unit,
    onAddToPlaylist: (() -> Unit)? = null
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = horizontalPadding.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (isActive) Color.White.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(onClick = onPlay)
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        CrossfadeCoverArt(
            url = artUrl,
            modifier = Modifier.size(50.dp),
            shape = RoundedCornerShape(10.dp),
            iconSize = 20.dp
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = track.title,
                color = if (isActive) NessColors.Emerald else NessColors.TextPrimary,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            val meta = if (track.durationSec > 0.0) {
                "${track.artist} · ${formatTimeSec(track.durationSec)}"
            } else track.artist
            Text(
                text = meta,
                color = NessColors.TextMuted,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (onAddToPlaylist != null) {
            BouncyIconButton(
                icon = Icons.AutoMirrored.Rounded.PlaylistAdd,
                contentDescription = "Simpan ke playlist",
                onClick = onAddToPlaylist,
                tint = NessColors.TextMuted,
                size = 40.dp,
                iconSize = 21.dp
            )
        }
    }
}
