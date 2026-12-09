# NESS Mobile (Android Native): PRD

## 1. Summary
**NESS Mobile** adalah aplikasi pemutar & kendali musik Android native berbasis **Kotlin + Jetpack Compose + Material 3 + Media3 (ExoPlayer)** yang terhubung langsung dengan **NESS Desktop (`v1.2.0+` / `v1.3.0`)** lewat protokol lokal **NESS Connect** (mDNS `_ness-connect._tcp` + WebSocket RFC 6455). Pengguna dapat menemukan PC NESS otomatis di Wi-Fi rumah, memutar playlist PC (`InterMood` 188+ lagu) dan mencari lagu (YT Music, Spotify, SoundCloud), melihat lirik sinkron *tap-to-seek*, serta berpindah output audio secara **eksklusif 1 perangkat** (**HP Ini**, **Laptop PC**, atau **Smart TV**) dengan transisi layar & gesture sehalus Metrolist / Apple Music.

## 2. Problem and Users
- **Primary user**: Pengguna NESS Desktop Windows yang ingin pengalaman musik layaknya Spotify Connect di HP Android — bukan tab browser biasa, melainkan aplikasi native yang ringan, *smooth* 60–120fps, mendukung *background playback* & kontrol layar kunci / Bluetooth.
- **Problem today**: Remote PWA di browser terbatas oleh kebijakan audio browser saat layar mati dan transisi antar-tab terasa kurang menyatu dibanding aplikasi Android native.
- **Jobs to be done**:
  1. Saat membuka NESS Mobile di Wi-Fi rumah, aplikasi otomatis menemukan PC NESS tanpa mengetik IP manual dan langsung sinkron dalam < 2 detik.
  2. Saat ingin mendengarkan di headset HP (atau pindah ke TV / Laptop), cukup 1 ketukan di lembar perangkat — hanya 1 perangkat yang bersuara (eksklusif), posisi lagu tetap nyambung tanpa putus.
  3. Saat berpindah layar (Beranda ↔ Cari ↔ Pustaka ↔ Detail Playlist ↔ Mini-Player ↔ Layar Putar Penuh ↔ Lirik), semua animasi terasa lembut, responsif terhadap geseran jari, tanpa kedip atau patah.

## 3. Goals and Non-Goals
- **Goals (terukur)**:
  - Cold start < 1.5 detik, 60/120fps scroll & transisi gesture dengan spring physics (`dampingRatio = 0.85f`).
  - Auto-discovery mDNS `_ness-connect._tcp` + Pairing 6-digit PIN / Link QR `pairUrl` dalam < 5 detik.
  - Exclusive Single-Output playback: mode **HP Ini** memutar audio native via **Media3 ExoPlayer** + `MediaSessionService` (jalan di background, lockscreen, & headset Bluetooth).
  - Sinkronisasi real-time WebSocket (< 150ms latency) untuk play/pause, seek, volume, antrean, lirik sinkron, dan playlist PC (`InterMood`).
  - Terkompilasi penuh menjadi **APK Android nyata (`NESS-Mobile-v1.0.0.apk`)** dan lolos unit test JVM.
- **Non-goals (v1.0.0)**:
  - Cloud account sync jarak jauh di luar jaringan Wi-Fi lokal (disimpan untuk versi selanjutnya).
  - Ekstraksi stream YouTube mandiri tanpa NESS Desktop host (v1.0.0 berfokus sebagai companion native penuh dengan Media3 stream engine via NESS Connect Hub).

## 4. Platform and Stack
- **Platform**: Android (`minSdk = 26` / Android 8.0+, `compileSdk = 35`, `targetSdk = 35`).
- **Stack**:
  - **Language & UI**: Kotlin 2.0 + Jetpack Compose (BOM 2024.10.01) + Material 3 (`enableEdgeToEdge()`).
  - **Audio Engine**: AndroidX **Media3 (`media3-exoplayer`, `media3-session`, `media3-datasource-okhttp`)** — mesin audio native yang sama seperti Metrolist/OuterTune.
  - **Networking**: OkHttp 4 (WebSocket + HTTP client + Bearer/Header session auth) + Kotlinx Serialization / Org JSON.
  - **LAN Discovery**: Android native `NsdManager` (`_ness-connect._tcp.`).
  - **Images**: Coil Compose (caching disk + memori + crossfade lembut).
  - **Persistence**: SharedPreferences / Preferences DataStore (host, port, sessionToken, clientId, cache playlist terakhir).

## 5. Core User Flows
1. **Flow 1 — Auto-Discover & Pair**:
   - Buka app → jika belum terhubung, tampil **Connect Screen** yang otomatis memindai mDNS `_ness-connect._tcp.` dan menampilkan kartu PC NESS yang ditemukan (atau input manual IP/Link QR + PIN 6 digit).
   - Ketuk PC → masukkan 6 digit PIN (atau tempel Link QR) → `POST /connect/pair` → simpan `sessionToken` + `clientId` → animasi crossfade mulus masuk ke Main Shell + WebSocket live.
   - Failure branch: tampilkan pesan inline jelas (PIN salah / rate limit / PC belum mengaktifkan NESS Connect) tanpa menghapus input.
2. **Flow 2 — Smooth Expandable Player & Synced Lyrics**:
   - Mini-player mengambang di atas NavigationBar (menampilkan cover, judul, artis, progress tipis, tombol Play/Pause & ikon Perangkat).
   - Ketuk atau tarik ke atas → animasi spring mulus membuka **Full-Screen Now Playing Sheet** dengan latar ambient adaptif, sampul besar, scrubber halus, kontrol transport, volume, dan toggle **Lirik Sinkron**.
   - Di mode Lirik, baris aktif menyorot & menggulir halus ke fokus 35%; ketuk baris mana pun langsung *seek* + feedback haptik.
3. **Flow 3 — Exclusive Device Switcher (HP Ini ↔ Laptop PC ↔ Smart TV)**:
   - Ketuk pill perangkat di header atau di Now Playing Sheet → `ModalBottomSheet` terbuka halus menampilkan **Laptop PC**, **HP Ini (Audio Native Media3)**, dan daftar **Smart TV** (dengan tombol *Pindai TV*).
   - Pilih **HP Ini** → kirim `setOutputTarget(target="phone")` → PC & TV diam seketika → `NessPlaybackService` (Media3 ExoPlayer foreground service) memutar `/connect/audio-stream` dari posisi saat ini dengan notifikasi media Android penuh.
   - Pilih **Laptop PC** atau **Smart TV** → ExoPlayer HP berhenti & diam seketika, audio pindah mulus ke perangkat tujuan.
4. **Flow 4 — Pustaka Playlist PC (`InterMood`) & Pencarian Online**:
   - Tab **Pustaka**: memuat daftar playlist PC (`GET /connect/playlists`), ketuk `InterMood` → transisi slide halus ke detail playlist → ketuk lagu untuk memutar di perangkat aktif.
   - Tab **Cari**: chip provider (**YT Music**, **Spotify**, **SoundCloud**) + kolom pencarian cepat → hasil tampil dengan tombol `+` (antrean) atau ketuk baris untuk langsung putar.

## 6. Screens Inventory
| Screen | Purpose | Key elements | Primary action | States |
|--------|---------|--------------|----------------|--------|
| Connect / Pair | Temukan & sambungkan ke NESS Desktop | Kartu PC mDNS otomatis, input PIN 6 digit, opsi input IP manual / tempel link QR | Hubungkan | scanning, discovered, manual, connecting, error |
| Beranda / Antrean | Ringkasan lagu aktif & antrean berikutnya | Status koneksi + pill perangkat, kartu Now Playing, daftar antrean live | Putar / lompat antrean | connected, empty-queue, reconnecting |
| Pustaka (Playlist PC) | Akses `InterMood` & semua playlist PC | Daftar playlist ber-cover, detail playlist dengan tombol Putar Semua | Buka & putar playlist | loading, list, detail, empty, error |
| Cari | Cari lagu YT Music / Spotify / SoundCloud | Search bar sticky, chip platform, daftar hasil + tombol `+` | Putar / tambah antrean | idle, searching, results, empty, error |
| Expandable Now Playing & Lirik | Pemutar layar penuh + lirik karaoke sinkron | Ambient gradient, cover art, scrubber, transport, volume, tab Lirik & Antrean | Play/Pause & tap-to-seek | collapsed (mini-player), expanded-art, expanded-lyrics |
| Device Switcher Sheet | Pilih 1 perangkat output eksklusif | Daftar PC, HP Ini (Media3), Smart TV + tombol Pindai TV & Putuskan Sesi | Pindah output audio | scanning-tv, ready, switching |

## 7. Functional Requirements
- **F1 mDNS & Pairing**: Auto-discover `_ness-connect._tcp.` via `NsdManager`, pair via PIN 6 digit atau `?pair=` URL, simpan sesi lokal, dukung `POST /connect/unpair`.
- **F2 WebSocket Real-Time Sync**: Koneksi persisten `/ws/connect?token=...` dengan auto-reconnect eksponensial, sinkron `STATE_SNAPSHOT` & `STATE_PATCH`, interpolasi posisi 60fps.
- **F3 Native Media3 Background Player**: `NessPlaybackService` (`MediaSessionService`) hanya memutar audio ketika `activeTarget == "phone" && audioOwnerClientId == selfClientId`; berhenti total saat target pindah ke `desktop` atau `cast`.
- **F4 Exclusive Device Switcher**: Kirim `setOutputTarget` (`desktop` / `phone` / `cast`), `castDiscover`, dan tampilkan indikator perangkat aktif di semua layar.
- **F5 Synced Lyrics & Tap-to-Seek**: Render lirik sinkron real-time dengan smooth scroll & animasi skala/warna, jeda auto-scroll saat user scroll manual + tombol *Kembali ke Live*.
- **F6 LAN Playlists & Online Search**: Ambil `GET /connect/playlists`, `GET /connect/playlists/{id}`, `GET /connect/search`, jalankan `playPlaylistTrack`, `playTrack`, `enqueue`.
- **F7 Smooth Motion Architecture**: Draggable spring Now-Playing sheet, animated tab/detail transitions (`FastOutSlowInEasing`), crossfade cover art, haptik terukur pada aksi penting.

## 8. Data Model
- `ConnectHost(name: String, host: String, port: Int, desktopId: String)`
- `CanonicalTrack(canonicalId: String, title: String, artist: String, album: String, durationSec: Double, platform: String, thumbnail: String, queueIndex: Int)`
- `LyricLine(timeSec: Double, text: String, isInstrumental: Boolean, kind: String)`
- `RemoteLyrics(trackKey: String, hasSync: Boolean, provider: String, offsetSec: Double, timeScale: Double, lines: List<LyricLine>)`
- `PlaylistSummary(id: String, name: String, cover: String, trackCount: Int)`
- `TvDevice(id: String, name: String, protocol: String)`
- `PlaybackSnapshot(rev: Long, activeTarget: String, audioOwnerClientId: String?, audioOwnerClientName: String, hasAudioStream: Boolean, streamRev: Int, desktopName: String, castDevice: TvDevice?, track: CanonicalTrack?, isPlaying: Boolean, positionMs: Long, durationMs: Long, playbackRate: Double, volume: Float, muted: Boolean, shuffle: Boolean, repeat: String, liked: Boolean, queue: List<CanonicalTrack>, queueIndex: Int, lyrics: RemoteLyrics)`

## 9. Design Direction
- **Recipe**: Recipe A (*Apple Clean Dark*) dipadu Material 3 native Android (`enableEdgeToEdge()`, `NavigationBar`, `ModalBottomSheet`).
- **Tokens**: Background `#0B0B0F`, Surface `#15151C`, Surface Raised `#1E1E28`, Hairline Border `rgba(255,255,255,0.10)`, Primary Text `#F5F5F7`, Muted Text `#A1A1A6`, Accent Primary `#FFFFFF` (tombol utama) + Semantic Active `#34D399` (Emerald) + Danger `#F87171`.
- **3 Adjectives + Reference**: *Fluid, Restraint, Tactile* — terinspirasi **Metrolist × Apple Music**.
- **Language**: Bahasa Indonesia natural & ringkas.

## 10. Non-Functional Requirements
- Touch target minimal `48dp × 48dp` pada seluruh tombol kontrol, font minimal `14sp–16sp` untuk isi utama, kontras >= 4.5:1.
- Semua animasi hanya mengandalkan properti GPU-friendly (`translationY`, `scale`, `alpha`, `color`) agar stabil di 60–120Hz tanpa *frame drop*.
- Keamanan: token sesi dikirim via header `x-ness-connect-token` (dan query pada stream/cover terautentikasi), mendukung cleartext LAN lokal secara terarah (`network_security_config.xml` untuk IP privat LAN saja).

## 11. Acceptance Demo Script
1. Install `NESS-Mobile-v1.0.0.apk` di HP Android yang satu Wi-Fi dengan PC NESS `v1.3.0`.
2. Buka NESS Mobile → PC otomatis terdeteksi di daftar Wi-Fi → ketuk & masukkan PIN 6 digit.
3. Geser mini-player ke atas → layar penuh terbuka lembut dengan cover + latar ambient → geser/ketuk tab Lirik → ketuk baris lirik untuk *seek*.
4. Ketuk pill perangkat → pilih **HP Ini** → Laptop langsung diam, audio bunyi native di HP (tetap jalan saat layar dikunci!).
5. Ketuk pill perangkat → pilih **Smart TV** atau **Laptop** → HP langsung diam, audio pindah eksklusif ke perangkat terpilih.
6. Buka tab **Pustaka** → ketuk `InterMood` → putar lagu langsung dari playlist PC.

## 12. Assumptions
- Menggunakan protokol NESS Connect v1.2+ (`0.0.0.0:38480`) yang sudah aktif di NESS Desktop `v1.2.0`/`v1.3.0`.
- `network_security_config.xml` mengizinkan cleartext HTTP khusus untuk jaringan lokal LAN (karena NESS Connect berjalan lokal di Wi-Fi rumah tanpa sertifikat CA publik).
- APK debug/release awal ditandatangani dengan debug keystore standar Android agar langsung bisa di-sideload di HP pengguna.

## 13. Milestones
- **M1**: Setup JDK 17 + Android SDK build-tools + Gradle Kotlin DSL skeleton + Material 3 Theme & Tokens.
- **M2**: Protokol NESS Connect (`NsdManager` mDNS + OkHttp REST/WebSocket + JSON parser + unit tests).
- **M3**: Native Media3 `NessPlaybackService` (`MediaSessionService`) + Exclusive Single-Output coordinator.
- **M4**: UI Jetpack Compose lengkap dengan transisi spring-physics super smooth (Connect, Beranda/Antrean, Pustaka/Playlist, Cari, Draggable Expandable Player + Synced Lyrics, Device Switcher BottomSheet).
- **M5**: Compile REAL `.apk` (`./gradlew testDebugUnitTest assembleDebug`), verifikasi 0 error, dan publikasikan APK!
