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
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DownloadDone
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.MusicNote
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.ness.mobile.data.CanonicalTrack
import io.github.ness.mobile.ui.ActiveOutputMode
import io.github.ness.mobile.ui.MainTab
import io.github.ness.mobile.ui.NessUiState
import io.github.ness.mobile.ui.NessViewModel
import io.github.ness.mobile.ui.components.AnimatedMiniEqualizerBars
import io.github.ness.mobile.ui.components.AuraPaletteColors
import io.github.ness.mobile.ui.components.BouncyIconButton
import io.github.ness.mobile.ui.components.CrossfadeCoverArt
import io.github.ness.mobile.ui.components.DeviceStatusPill
import io.github.ness.mobile.ui.components.ShimmerBox
import io.github.ness.mobile.ui.components.SlidingGlassSegmentedControl
import io.github.ness.mobile.ui.components.formatTimeSec
import io.github.ness.mobile.ui.components.originGlassSurface
import io.github.ness.mobile.ui.components.softGelClickable
import io.github.ness.mobile.ui.theme.NessColors
import java.util.Calendar

private val MOOD_CHIPS = listOf(
    null to "Semua",
    "Chill Santai Lo-Fi" to "Santai",
    "Deep Focus Instrumental" to "Fokus",
    "Pop Energik Workout" to "Energik",
    "Lagu Galau Indonesia" to "Galau",
    "Indie Indonesia Terbaik" to "Indie ID",
    "Slowed Reverb Aesthetic" to "Slowed",
    "K-Pop Top Hits" to "K-Pop"
)

private data class GenreBrowseTile(
    val title: String,
    val query: String,
    val colorA: Color,
    val colorB: Color
)

private val GENRE_TILES = listOf(
    GenreBrowseTile("Pop Indonesia", "Top Hits Pop Indonesia Terbaru", Color(0xFF0F766E), Color(0xFF115E59)),
    GenreBrowseTile("Indie Lokal", "Indie Folk Alternatif Indonesia Terbaik", Color(0xFF4338CA), Color(0xFF312E81)),
    GenreBrowseTile("Global Top 50", "Global Top 50 Viral Hits", Color(0xFFB45309), Color(0xFF78350F)),
    GenreBrowseTile("Lagu Galau", "Lagu Sedih Galau Malam Indonesia", Color(0xFF6D28D9), Color(0xFF4C1D95)),
    GenreBrowseTile("Hip-Hop & R&B", "R&B Hip Hop Chill Vibes", Color(0xFFBE123C), Color(0xFF881337)),
    GenreBrowseTile("Slowed + Reverb", "Best Slowed and Reverb Songs", Color(0xFF1D4ED8), Color(0xFF1E3A8A)),
    GenreBrowseTile("Lo-Fi Fokus", "Lofi Beats Study Chill", Color(0xFF047857), Color(0xFF064E3B)),
    GenreBrowseTile("Anime & J-Pop", "Best Anime Opening J-Pop Hits", Color(0xFFC2410C), Color(0xFF7C2D12)),
    GenreBrowseTile("K-Pop Hits", "K-Pop Chart Hits", Color(0xFFA21CAF), Color(0xFF701A75)),
    GenreBrowseTile("Rock & Alternatif", "Alternative Rock Classics & Modern", Color(0xFF374151), Color(0xFF1F2937))
)

private data class QuickPinItem(
    val title: String,
    val subtitle: String,
    val artUrl: String? = null,
    val icon: ImageVector? = null,
    val gradient: List<Color>? = null,
    val onClick: () -> Unit
)

@Composable
fun HomeTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int,
    aura: AuraPaletteColors = AuraPaletteColors()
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

    // Build 6 Spotify-style 2-column quick-access tiles
    val quickItems = buildList {
        add(
            QuickPinItem(
                title = "Lagu Disukai",
                subtitle = "${uiState.likedTracks.size} lagu",
                icon = Icons.Rounded.Favorite,
                gradient = listOf(Color(0xFFDB2777), Color(0xFF5B21B6)),
                onClick = {
                    vm.selectTab(MainTab.LIBRARY)
                    vm.openLikedSongs(true)
                }
            )
        )
        add(
            QuickPinItem(
                title = "Tersimpan Offline",
                subtitle = "${uiState.offlineEntries.size} lagu",
                icon = Icons.Rounded.DownloadDone,
                gradient = listOf(Color(0xFF059669), Color(0xFF064E3B)),
                onClick = {
                    vm.selectTab(MainTab.LIBRARY)
                    vm.openOfflineSongs(true)
                }
            )
        )
        uiState.playlists.take(2).forEach { pl ->
            add(
                QuickPinItem(
                    title = pl.name,
                    subtitle = "${pl.tracks.size} lagu",
                    artUrl = vm.resolveArtworkUrl(pl.cover.ifBlank { pl.tracks.firstOrNull()?.thumbnail }),
                    icon = Icons.Rounded.MusicNote,
                    gradient = listOf(Color(0xFF2563EB), Color(0xFF1E3A8A)),
                    onClick = {
                        if (pl.tracks.isNotEmpty()) vm.playTrackStandalone(pl.tracks.first(), pl.tracks, 0)
                        else {
                            vm.selectTab(MainTab.LIBRARY)
                            vm.openPlaylist(pl.id)
                        }
                    }
                )
            )
        }
        uiState.recentHistory.take(4 - (size - 2).coerceAtLeast(0)).forEach { tr ->
            if (size < 6) {
                add(
                    QuickPinItem(
                        title = tr.title,
                        subtitle = tr.artist,
                        artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                        onClick = { vm.playTrackStandalone(tr) }
                    )
                )
            }
        }
        val fallbackMixes = listOf(
            "Top Hits ID" to "Top Hits Pop Indonesia",
            "Chill Malam" to "Chill Night Vibes Lo-Fi",
            "Indie Pilihan" to "Indie Indonesia Terbaik",
            "Global Viral" to "Global Viral Hits"
        )
        var fIdx = 0
        while (size < 6 && fIdx < fallbackMixes.size) {
            val (label, q) = fallbackMixes[fIdx++]
            add(
                QuickPinItem(
                    title = label,
                    subtitle = "Mix instan",
                    icon = Icons.Rounded.PlayArrow,
                    gradient = listOf(Color(0xFF334155), Color(0xFF0F172A)),
                    onClick = { vm.loadHomeFeed(q) }
                )
            )
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        // Subtle ambient Origin 7 header aura glow reacting to active song palette
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(240.dp)
                .background(
                    Brush.verticalGradient(
                        colors = listOf(
                            aura.primary.copy(alpha = 0.26f),
                            aura.secondary.copy(alpha = 0.08f),
                            Color.Transparent
                        )
                    )
                )
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = bottomInsetDp.dp)
        ) {
        // Top Header + Connect Pill
        item(key = "home_header") {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Surface(
                        onClick = { vm.selectTab(MainTab.ACCOUNT) },
                        shape = CircleShape,
                        color = if (uiState.cloudUser != null) NessColors.EmeraldSoft else NessColors.SurfaceRaised,
                        border = BorderStroke(1.dp, if (uiState.cloudUser != null) NessColors.Emerald else NessColors.Border)
                    ) {
                        Box(modifier = Modifier.size(36.dp), contentAlignment = Alignment.Center) {
                            val initial = (uiState.cloudUser?.displayName?.firstOrNull() ?: 'N').uppercaseChar()
                            Text(
                                text = initial.toString(),
                                color = if (uiState.cloudUser != null) NessColors.Emerald else NessColors.TextPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 15.sp
                            )
                        }
                    }
                    Column {
                        Text(
                            text = greeting,
                            color = NessColors.TextPrimary,
                            fontSize = 23.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.4).sp
                        )
                        Text(
                            text = uiState.cloudUser?.let { "Akun ${it.displayName} · Sinkron aktif" } ?: "Ketuk profil untuk login multi-perangkat",
                            color = if (uiState.cloudUser != null) NessColors.Emerald else NessColors.TextMuted,
                            fontSize = 11.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                DeviceStatusPill(
                    activeTarget = targetTag,
                    label = uiState.activeDeviceLabel,
                    onClick = { vm.openDeviceSheet(true) }
                )
            }
        }

        // Mood Filter Chips
        item(key = "mood_chips") {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 20.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(MOOD_CHIPS) { (moodQuery, label) ->
                    val selected = uiState.selectedMood == moodQuery
                    Box(
                        modifier = Modifier
                            .originGlassSurface(
                                shape = CircleShape,
                                tintColor = if (selected) Color.White else NessColors.SurfaceRaised,
                                tintAlpha = if (selected) 0.94f else null,
                                accentColor = aura.rimTint,
                                pressGlow = if (selected) 0.16f else 0f
                            )
                            .softGelClickable(scaleDown = 0.95f) { vm.loadHomeFeed(moodQuery) }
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
            Spacer(Modifier.height(12.dp))
        }

        // Signature Spotify 2-Column Compact Quick-Access Grid
        if (uiState.selectedMood == null) {
            item(key = "spotify_quick_grid") {
                Column(
                    modifier = Modifier.padding(horizontal = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    quickItems.chunked(2).forEach { rowPair ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            rowPair.forEach { tile ->
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(56.dp)
                                        .originGlassSurface(
                                            shape = RoundedCornerShape(13.dp),
                                            tintColor = NessColors.SurfaceRaised,
                                            accentColor = aura.rimTint
                                        )
                                        .softGelClickable(scaleDown = 0.96f, onClick = tile.onClick)
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (!tile.artUrl.isNullOrBlank()) {
                                            CrossfadeCoverArt(
                                                url = tile.artUrl,
                                                modifier = Modifier.size(56.dp),
                                                shape = RoundedCornerShape(topStart = 13.dp, bottomStart = 13.dp),
                                                iconSize = 20.dp
                                            )
                                        } else {
                                            Box(
                                                modifier = Modifier
                                                    .size(56.dp)
                                                    .background(
                                                        Brush.linearGradient(
                                                            tile.gradient ?: listOf(NessColors.DefaultAuraA, NessColors.DefaultAuraB)
                                                        )
                                                    ),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Icon(
                                                    imageVector = tile.icon ?: Icons.Rounded.MusicNote,
                                                    contentDescription = null,
                                                    tint = Color.White,
                                                    modifier = Modifier.size(22.dp)
                                                )
                                            }
                                        }
                                        Column(
                                            modifier = Modifier.padding(horizontal = 10.dp).weight(1f),
                                            verticalArrangement = Arrangement.Center
                                        ) {
                                            Text(
                                                text = tile.title,
                                                color = NessColors.TextPrimary,
                                                fontSize = 13.sp,
                                                fontWeight = FontWeight.Bold,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                text = tile.subtitle,
                                                color = NessColors.TextMuted,
                                                fontSize = 11.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                            if (rowPair.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
                Spacer(Modifier.height(18.dp))
            }
        }

        // Recently Played Horizontal Strip
        if (uiState.recentHistory.isNotEmpty() && uiState.selectedMood == null) {
            item(key = "recent_header") {
                SectionTitleRow(title = "Baru Diputar", subtitle = "Putar ulang instan")
            }
            item(key = "recent_row") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    itemsIndexed(uiState.recentHistory.take(14), key = { idx, t -> "rec_${t.stableKey}_$idx" }) { _, tr ->
                        SquareAlbumCard(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            isOffline = uiState.isTrackDownloaded(tr),
                            sizeDp = 128,
                            onClick = { vm.playTrackStandalone(tr) }
                        )
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }

        // Loading Skeletons or Live Shelves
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
                    repeat(4) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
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
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 36.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(uiState.homeError, color = NessColors.TextMuted, fontSize = 14.sp)
                    Button(
                        onClick = { vm.loadHomeFeed() },
                        shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(containerColor = NessColors.AccentWhite, contentColor = NessColors.AccentInk)
                    ) {
                        Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Muat Ulang", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        } else {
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
                                    isOffline = uiState.isTrackDownloaded(tr),
                                    sizeDp = 146,
                                    onClick = { vm.playTrackStandalone(tr, shelf.tracks, idx) }
                                )
                            }
                        }
                        Spacer(Modifier.height(18.dp))
                    }
                } else {
                    itemsIndexed(shelf.tracks.take(8), key = { i, t -> "${shelf.id}_row_${t.stableKey}_$i" }) { idx, tr ->
                        TrackListItemRow(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            isActive = uiState.currentTrack?.stableKey == tr.stableKey,
                            isPlaying = uiState.isPlaying,
                            isOffline = uiState.isTrackDownloaded(tr),
                            downloadProgress = uiState.downloadProgressOf(tr),
                            onPlay = { vm.playTrackStandalone(tr, shelf.tracks, idx) },
                            onMoreMenu = { vm.openTrackContextMenu(tr) }
                        )
                    }
                    item(key = "shelf_sp_${shelf.id}") { Spacer(Modifier.height(18.dp)) }
                }
            }
        }
    }
    }
}

@Composable
fun SearchTabScreen(
    uiState: NessUiState,
    vm: NessViewModel,
    bottomInsetDp: Int,
    aura: AuraPaletteColors = AuraPaletteColors()
) {
    val keyboard = LocalSoftwareKeyboardController.current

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

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .originGlassSurface(
                    shape = RoundedCornerShape(16.dp),
                    tintColor = NessColors.SurfaceRaised,
                    accentColor = aura.rimTint
                )
        ) {
            OutlinedTextField(
                value = uiState.searchQuery,
                onValueChange = { vm.updateSearchQuery(it) },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Lagu, artis, atau album...", color = NessColors.TextMuted) },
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
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedBorderColor = Color.Transparent,
                    unfocusedBorderColor = Color.Transparent,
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
        }

        SlidingGlassSegmentedControl(
            options = listOf(true to "Lagu Resmi", false to "Semua (Remix / MV)"),
            selected = uiState.searchSongsOnly,
            onSelect = { vm.setSearchSongsOnly(it) },
            modifier = Modifier.fillMaxWidth(),
            height = 38.dp,
            accentRim = aura.rimTint
        )

        when {
            uiState.searching && uiState.searchResults.isEmpty() -> {
                Box(Modifier.fillMaxSize().padding(bottom = bottomInsetDp.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = NessColors.AccentWhite, strokeWidth = 2.dp)
                }
            }
            uiState.searchQuery.isNotBlank() && uiState.searchResults.isNotEmpty() -> {
                LazyColumn(
                    contentPadding = PaddingValues(bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    itemsIndexed(uiState.searchResults, key = { i, t -> "sr_${t.stableKey}_$i" }) { idx, tr ->
                        TrackListItemRow(
                            track = tr,
                            artUrl = vm.resolveArtworkUrl(tr.thumbnail),
                            isActive = uiState.currentTrack?.stableKey == tr.stableKey,
                            isPlaying = uiState.isPlaying,
                            isOffline = uiState.isTrackDownloaded(tr),
                            downloadProgress = uiState.downloadProgressOf(tr),
                            horizontalPadding = 0,
                            onPlay = {
                                keyboard?.hide()
                                vm.playTrackStandalone(tr, uiState.searchResults, idx)
                            },
                            onMoreMenu = { vm.openTrackContextMenu(tr) }
                        )
                    }
                }
            }
            else -> {
                // Spotify-Style Browse Categories + Recent Searches
                LazyColumn(
                    contentPadding = PaddingValues(bottom = bottomInsetDp.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    if (uiState.searchHistory.isNotEmpty()) {
                        item {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Pencarian Terakhir", color = NessColors.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    text = "Bersihkan",
                                    color = NessColors.TextMuted,
                                    fontSize = 12.sp,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable { vm.clearSearchHistory() }
                                        .padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                        }
                        item {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(uiState.searchHistory) { hist ->
                                    Surface(
                                        onClick = {
                                            keyboard?.hide()
                                            vm.runSearch(hist)
                                        },
                                        shape = CircleShape,
                                        color = NessColors.Surface,
                                        border = BorderStroke(0.8.dp, NessColors.Border)
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(Icons.Rounded.History, contentDescription = null, tint = NessColors.TextMuted, modifier = Modifier.size(15.dp))
                                            Text(hist, color = NessColors.TextPrimary, fontSize = 13.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        Text(
                            text = "Jelajahi Genre & Tangga Lagu",
                            color = NessColors.TextPrimary,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }

                    items(GENRE_TILES.chunked(2)) { pair ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            pair.forEach { tile ->
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(86.dp)
                                        .originGlassSurface(
                                            shape = RoundedCornerShape(16.dp),
                                            tintColor = tile.colorB,
                                            tintAlpha = 0.9f,
                                            accentColor = Color.White
                                        )
                                        .softGelClickable(scaleDown = 0.96f) {
                                            keyboard?.hide()
                                            vm.runSearch(tile.query)
                                        }
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .background(Brush.linearGradient(listOf(tile.colorA.copy(alpha = 0.92f), tile.colorB.copy(alpha = 0.96f))))
                                            .padding(14.dp)
                                    ) {
                                        Text(
                                            text = tile.title,
                                            color = Color.White,
                                            fontSize = 16.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.align(Alignment.TopStart)
                                        )
                                    }
                                }
                            }
                            if (pair.size == 1) Spacer(Modifier.weight(1f))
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
            Text(text = subtitle, color = NessColors.TextMuted, fontSize = 12.5.sp)
        }
    }
}

@Composable
private fun SquareAlbumCard(
    track: CanonicalTrack,
    artUrl: String?,
    isOffline: Boolean,
    sizeDp: Int,
    onClick: () -> Unit
) {
    Column(
        modifier = Modifier
            .width(sizeDp.dp)
            .clip(RoundedCornerShape(16.dp))
            .softGelClickable(scaleDown = 0.96f, onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(modifier = Modifier.size(sizeDp.dp)) {
            CrossfadeCoverArt(
                url = artUrl,
                modifier = Modifier.fillMaxSize(),
                shape = RoundedCornerShape(16.dp),
                iconSize = 36.dp
            )
            if (isOffline) {
                Icon(
                    imageVector = Icons.Rounded.CheckCircle,
                    contentDescription = "Offline",
                    tint = NessColors.Emerald,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(18.dp)
                )
            }
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(8.dp)
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.58f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Rounded.PlayArrow, contentDescription = "Putar", tint = Color.White, modifier = Modifier.size(20.dp))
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
    isPlaying: Boolean = true,
    isOffline: Boolean = false,
    downloadProgress: Int? = null,
    horizontalPadding: Int = 20,
    onPlay: () -> Unit,
    onMoreMenu: (() -> Unit)? = null
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = horizontalPadding.dp)
            .then(
                if (isActive) {
                    Modifier.originGlassSurface(
                        shape = RoundedCornerShape(14.dp),
                        tintColor = NessColors.SurfaceRaised,
                        accentColor = NessColors.Emerald
                    )
                } else {
                    Modifier.clip(RoundedCornerShape(14.dp))
                }
            )
            .softGelClickable(scaleDown = 0.985f, onClick = onPlay)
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
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                if (isOffline) {
                    Icon(
                        imageVector = Icons.Rounded.CheckCircle,
                        contentDescription = "Tersimpan Offline",
                        tint = NessColors.Emerald,
                        modifier = Modifier.size(13.dp)
                    )
                } else if (downloadProgress != null) {
                    CircularProgressIndicator(
                        progress = { (downloadProgress / 100f).coerceIn(0.05f, 1f) },
                        color = NessColors.Emerald,
                        strokeWidth = 1.6.dp,
                        modifier = Modifier.size(12.dp)
                    )
                }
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
        }
        if (isActive) {
            AnimatedMiniEqualizerBars(isPlaying = isPlaying, color = NessColors.Emerald)
        }
        if (onMoreMenu != null) {
            BouncyIconButton(
                icon = Icons.Rounded.MoreVert,
                contentDescription = "Opsi lagu",
                onClick = onMoreMenu,
                tint = NessColors.TextMuted,
                size = 40.dp,
                iconSize = 20.dp
            )
        }
    }
}
