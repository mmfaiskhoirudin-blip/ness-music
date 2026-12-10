# NESS Music Mobile v2.0: PRD

## 1. Summary
NESS Music Mobile v2.0 adalah aplikasi pemutar musik Android native mandiri (*standalone*, seperti Spotify / Metrolist / Apple Music) dengan estetika **Apple Liquid Glass + Dynamic Living Aura**, pemutaran audio YouTube Music langsung di HP (tanpa perlu PC menyala), lirik sinkron real-time, cache offline, efek audio (Slowed/Nightcore & Sleep Timer), serta **Akun NESS Cloud (Supabase)** yang menyinkronkan playlist (`InterMood`, Lagu Disukai, Riwayat) dan menyediakan **Spotify-Connect multi-perangkat lintas internet (4G HP ↔ Wi-Fi PC ↔ Smart TV)** berdasarkan akun yang login.

## 2. Problem and Users
- **Primary user**: Pengguna Android (dan pengguna NESS Desktop di Windows) yang mendengarkan musik di HP saat di luar rumah/4G maupun di rumah bersama Laptop & Smart TV.
- **Problem today**: Versi v1.0 hanya berupa remote LAN yang mengunci layar depan ke pairing Wi-Fi PC. Aplikasi tidak bisa memutar musik sendiri saat PC mati atau saat pengguna berada di luar rumah, dan belum punya sistem akun untuk menyinkronkan playlist & perangkat seperti Spotify.
- **Jobs to be done**:
  1. Saat di perjalanan dengan 4G/Wi-Fi apa pun, buka NESS Mobile dan langsung putar lagu dari Beranda atau Pencarian dalam <5 detik tanpa bergantung pada PC.
  2. Saat mendengarkan lagu, nikmati tampilan Liquid Glass yang mulus 60–120fps, warna latar hidup mengikuti sampul lagu, dan lirik sinkron karaoke real-time.
  3. Saat login akun NESS yang sama di HP dan Laptop, playlist (`InterMood` 188 lagu) dan Lagu Disukai otomatis sinkron, dan pengguna dapat mengontrol atau memindahkan pemutaran antar perangkat (HP ↔ Laptop ↔ Smart TV) dengan satu ketukan.

## 3. Goals and Non-Goals
- **Goals**:
  - Zero-wall entry: membuka aplikasi langsung menampilkan **Beranda** musik siap putar (tidak pernah dikunci layar pairing).
  - Direct audio playback di HP (<1.5s start) via InnerTube `IOS` + `NewPipeExtractor v0.27.1` fallback + Media3 ExoPlayer `SimpleCache` (256 MB).
  - Real backdrop frosted glass (`Haze 1.6.10`) + Dynamic Cover Palette (`AndroidX Palette`) + 1:1 continuous finger-tracked Morphing Mini-Player -> Full Player.
  - Sinkronisasi akun (Auth + Playlist + Liked + Spotify-Connect Realtime Presence & Broadcast) via Supabase di Android (`v2.0`) dan Desktop (`v1.4`).
- **Non-Goals (this version)**:
  - Upload file MP3 pribadi ke cloud storage.
  - Android Auto / Wear OS companion.
  - Public social feed / follow teman.

## 4. Platform and Stack
- **Platform**: Android 8.0+ (`minSdk = 26`, `compileSdk/targetSdk = 35`), arm64/universal APK.
- **Stack**: Kotlin `2.1.20` + Jetpack Compose (BOM `2025.05.00`) + Material 3 + `Haze 1.6.10` (Liquid Glass) + `AndroidX Palette` + `Media3 1.5.0` (ExoPlayer + MediaSessionService + SimpleCache) + `NewPipeExtractor v0.27.1` + `OkHttp 4.12` + `Coil 2.7`.
- **Cloud Sync & Connect**: Supabase (Auth REST + PostgREST Postgres + Phoenix Realtime WebSocket Presence/Broadcast) + LAN NESS Connect fast-path (`38480`) untuk Smart TV.

## 5. Core User Flows
1. **Putar Mandiri dari Beranda / Cari**:
   Buka app -> langsung masuk Beranda (Quick Picks & Trending Indonesia live dari YouTube Music) -> tap lagu -> Media3 ExoPlayer memutar stream langsung, auto-mengisi antrean Radio 50 lagu, warna latar & lirik LRCLIB sinkron otomatis.
2. **Morphing Player & Lirik Karaoke**:
   Tap atau seret ke atas 1:1 dari Floating Liquid Glass Mini-Player -> morph halus menjadi Full Player dengan Dynamic Cover Aura -> pindah ke tab Lirik untuk karaoke sinkron atau Antrean untuk melompat lagu -> seret ke bawah 1:1 untuk kembali ke Mini-Player.
3. **Pustaka & Playlist Mandiri**:
   Buka tab Pustaka -> lihat Lagu Disukai, Playlist Lokal/Tersinkron (`InterMood`), Riwayat Putar -> buat playlist baru, tambah/hapus lagu, atau putar langsung.
4. **Akun NESS & Spotify Connect Lintas Perangkat**:
   Buka tab Akun -> konfigurasi Supabase Cloud (atau tempel Link Cloud dari Desktop) -> Daftar / Masuk dengan akun yang sama di PC & HP -> Playlist & Liked otomatis sinkron -> tap pill **Perangkat** di Player -> lihat semua perangkat online milik akun itu (*HP Ini*, *Laptop PC*, *Smart TV*) -> tap untuk mengontrol atau memindahkan pemutaran tepat di detik yang sama.

## 6. Screens Inventory
| Screen | Purpose | Key Elements | Primary Action | States |
|--------|---------|--------------|----------------|--------|
| Beranda (`Home`) | Temukan & putar musik instan | Sapaan + Mood chips, Baru Diputar, Quick Picks, Trending ID | Putar lagu | loading skeleton, content, offline/error + retry |
| Cari (`Search`) | Cari lagu/artis di YT Music | Search bar kaca, riwayat cari, hasil lagu + tombol antrean/playlist | Putar hasil | idle history, searching, results, empty |
| Pustaka (`Library`) | Kelola Lagu Disukai & Playlist | Kartu Disukai, daftar Playlist (`InterMood`), tombol Buat Playlist, detail playlist | Putar / buat playlist | empty, list, detail, syncing |
| Akun (`Account`) | Akun NESS Cloud, Connect & Audio FX | Login/Profil Supabase, status sinkron, daftar perangkat online, LAN/TV bridge, Efek Audio (Slowed/Nightcore), Sleep Timer | Login / Sinkron / Atur audio | guest, signed-in, cloud-unconfigured, error |
| Morphing Player (`Overlay`) | Pemutar layar penuh, Lirik & Antrean | Dynamic Aura cover, 1:1 morph, switcher Sampul/Lirik/Antrean, kontrol transport, Connect Device Sheet | Play/Pause / Seek / Pindah Perangkat | mini glass pill, dragging, full cover, lyrics, queue |

## 7. Functional Requirements
- **F1**: Standalone Home Feed (`FEmusic_home`), Search (`WEB_REMIX`), and 50-track Radio Up-Next (`RDAMVM`) without PC.
- **F2**: Multi-layer Audio Stream Resolver (`IOS` direct Opus/AAC -> `NewPipeExtractor v0.27.1` cipher fallback -> LAN Desktop fallback if paired) with Media3 `SimpleCache` (256 MB) & `MediaSessionService` lockscreen/background playback.
- **F3**: Direct LRCLIB Synced Lyrics on phone with title cleanup, instrumental markers, speed scaling, tap-to-seek, and "Kembali ke Live".
- **F4**: Local Library persistence (Liked Songs, Custom Playlists, Play History, Search History) saved atomically on device.
- **F5**: Audio Effects (Normal / Slowed 0.85x / Sped-Up 1.18x / Nightcore 1.24x via Media3 `PlaybackParameters`) & Sleep Timer.
- **F6**: Liquid Glass UI (`Haze 1.6.10` real backdrop blur) on Floating Bottom Bar, Mini-Player, and control pills + Dynamic Cover Mesh Gradient (`Palette`) + 1:1 continuous morphing player gesture.
- **F7**: NESS Cloud Account (Supabase Auth + Postgres sync for `playlists` & `liked_tracks` + Realtime Presence & Broadcast for Spotify-Connect across 4G/Wi-Fi) mirrored in BOTH Mobile `v2.0` and Desktop `v1.4`.
- **F8**: Seamless hybrid Smart TV & LAN Wi-Fi Connect inside the same Device Switcher sheet (never blocking app entry).

## 8. Design Direction
- **Recipe**: Apple Clean Dark + Liquid Glass (`#07070A` OLED base, translucent frosted glass surfaces with `Haze 1.6.10` blur & specular hairline borders, `#F5F5F7` primary ink, `#A1A1A6` secondary, dynamic cover aura accents + `#34D399` emerald live indicator).
- **3 Adjectives + Reference**: *Fluid, Glassy, Effortless* — Apple Music iOS 26 meets Metrolist.
- **Language**: Bahasa Indonesia natural, ringkas, konsisten.

## 9. Assumptions & Notes
- Supabase Free Tier (`$0/bulan`) dipakai sebagai backend Cloud Account agar sinkronisasi lintas jaringan (4G <-> PC) benar-benar nyata; user cukup memasukkan Project URL + Anon Key sekali di Desktop atau HP (atau menempelkan Link Cloud 1-tap dari Desktop ke HP) setelah menjalankan `supabase/ness_cloud_schema.sql`.
- Tanpa konfigurasi Supabase sekalipun, seluruh fitur Pemutar Musik Standalone + Lirik + Playlist Lokal + Wi-Fi LAN Connect tetap berjalan 100% langsung saat APK dibuka.
