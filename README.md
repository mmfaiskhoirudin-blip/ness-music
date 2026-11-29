<div align="center">
  <img src="./assets/icon-512x512.png" alt="NESS Music Logo" width="128" height="128" />
  <h1>NESS Music</h1>
  <p><strong>Aplikasi Pemutar Musik Desktop Modern dengan Antarmuka Liquid Glass Bento, Studio Audio Engine, Lirik Tersinkronisasi Real-Time, &amp; Dynamic Island</strong></p>

  <p>
    <a href="https://github.com/mmfaiskhoirudin-blip/ness-music/releases"><img src="https://img.shields.io/badge/Version-1.0.0-111111?style=flat-square" alt="Version 1.0.0" /></a>
    <img src="https://img.shields.io/badge/Electron-41-111111?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/Node.js-20%2B-111111?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-111111?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/License-MIT-111111?style=flat-square" alt="MIT License" />
  </p>
</div>

<p align="center">
  <img src="./docs/screenshots/ness-dashboard.png" alt="NESS Music Liquid Glass Bento Dashboard" width="100%" />
</p>

---

## Tentang NESS Music

**NESS Music** adalah aplikasi pemutar musik desktop lintas platform (berbasis Electron & Node.js) yang dirancang untuk menghadirkan pengalaman mendengarkan musik setara layanan streaming modern dengan tampilan **Liquid Glass Bento**, kontrol media native, sinkronisasi lirik presisi tinggi, dan audio bersih tanpa distorsi.

Seluruh pemutaran online berjalan langsung tanpa keharusan login akun, sementara rekomendasi musik akan terbentuk secara bertahap menyesuaikan kebiasaan dengar setiap pengguna di perangkatnya masing-masing.

---

## Fitur Utama

### 1. Antarmuka Liquid Glass Bento & Crystal Glass Player
- **Latar Adaptif & Kaca Optik**: Shader warna mesh bergerak lembut mengikuti palet warna sampul album yang sedang diputar, dipadukan dengan panel kaca semi-tebal (*Optical Crystal Glass*) pada kartu dashboard, antrean, dan *Bottom Player Bar*.
- **Jendela Frameless Native**: Dilengkapi kontrol jendela terintegrasi (*Minimize*, *Maximize/Restore*, *Close*) bergaya kaca di sudut kanan atas serta area *drag* mulus.
- **Mode Gelap, Mode Terang, & Blurred Cover**: Pilihan tema gelap maupun terang dengan kontras teks terjaga, ditambah opsi latar *Blurred Cover Background* yang menampilkan sampul album secara halus.

### 2. Dynamic Island (In-App & OS Floating Overlay)
- **Pill Interaktif**: Menampilkan judul lagu, spektrum mini, dan kontrol cepat (*Prev*, *Play/Pause*, *Next*) langsung di atas aplikasi maupun mengambang (*Always on Top*) di atas jendela aplikasi lain.
- **Mode Anti-Sentuh (*Ghost Mode*) dengan Pulihkan 1-Klik**: Memungkinkan kursor menembus pill agar tidak mengganggu aktivitas kerja/gaming, sekaligus tetap menyediakan tombol **Pulihkan** 1-klik langsung di sudut Island untuk mengembalikan mode interaktif tanpa harus membuka ulang aplikasi utama.

### 3. Sinkronisasi Lirik Real-Time & Deteksi Instrumental
- **Multi-Provider Cerdas**: Mengambil lirik tersinkronisasi dari Apple Music, LRCLIB, Musixmatch, NetEase, hingga Kugou dengan pencocokan judul/artis akurat.
- **Indikator Jeda Instrumental**: Menampilkan jeda musik (`••• Instrumental`) saat lagu berada pada bagian instrumen penuh sehingga baris vokal tidak meloncat terlalu cepat.
- **Adaptif & Presisi**: Dilengkapi *spring scroll* 60fps di kolom Lirik Dashboard, penyesuaian offset cepat (`-` / `+`), pemilih sumber lirik alternatif (`Ganti`), serta penskalaan tempo otomatis khusus untuk audio versi *slowed* atau *sped-up*.

### 4. Pencarian Instan & Mesin Selera Adaptif (*Cold-Start*)
- **Live Search Autocomplete**: Saran lagu dan artis muncul langsung saat mengetik tanpa perlu menekan Enter.
- **Cold-Start Discovery**: Saat pertama kali dibuka di perangkat baru (tanpa riwayat), NESS otomatis menyajikan eksplorasi musik global & lagu yang sedang ramai, lalu secara bertahap membentuk profil selera pengguna dari lagu yang sering diputar dan disukai.

### 5. Streaming Multi-Sumber & Guard Akurasi Audio
- **Lintas Platform & File Lokal**: Mendukung streaming YouTube Music, YouTube, SoundCloud, metadata & pencarian Spotify (berjalan langsung tanpa *Client Secret*), Deezer, serta pemutaran file lokal lossless (`FLAC`, `WAV`, `MP3`, `M4A`, `OGG`).
- **Validasi Anti-Remix & Anti-Karaoke**: Memverifikasi metadata sumber sebelum memutar maupun menyimpan cache lokal agar versi remix acak, karaoke, atau judul tiruan tidak menggantikan lagu asli.

### 6. Antrean Sinkron, Shuffle/Repeat Deterministik, & Scroll Halus 60fps
- **Antrean & Riwayat Terpisah**: Daftar *Antrean* (*Up Next*) selalu sinkron 1:1 dengan urutan putar aktif, terpisah rapi dari *Riwayat* putar.
- **Shuffle 2-Arah & Repeat**: Tombol Acak di halaman Playlist, Album, dan Favorit tersinkronisasi penuh dengan tombol Acak di player bar bawah, dilengkapi mode *Repeat Off / All / One* (dengan badge `1`) dan transisi otomatis saat lagu berakhir (*auto-advance* + *auto-skip* jika stream bermasalah).
- **Gapless Playback & Crossfade**: Pra-pemuatan jalur standby agar perpindahan antarlagu lebih rapat tanpa jeda patah, plus opsi *Equal-Power Crossfade*.
- **Incremental Keyed Virtual Scrolling**: Daftar playlist panjang (ratusan hingga ribuan lagu) di-render secara inkremental sehingga gulir ke bawah tetap mulus tanpa glitch atau kedipan.

### 7. Studio Audio Engine
- **48 kHz Bit-Transparent Path**: Jalur audio bersih tanpa distorsi/kliping saat diputar dengan EQ default.
- **Equalizer 10-Band & Efek**: Preset EQ bawaan, kontrol 10 pita frekuensi, efek *Slowed + Reverb* / *Nightcore*, normalisasi kenyaringan, serta dukungan *Cast* ke perangkat Chromecast / DLNA Smart TV.

### 8. Integrasi Aktif & Native Windows Controls
- **Discord Rich Presence**: Menampilkan status lagu yang sedang diputar lengkap dengan indikator status koneksi *live* di Pengaturan.
- **Last.fm Scrobbling**: Pencatatan otomatis riwayat dengar ke akun Last.fm.
- **Impor Playlist Multi-Platform**: Mendukung impor tautan playlist dari Spotify, YouTube, YouTube Music, SoundCloud, Apple Music, Deezer, TikTok, dan file JSON.
- **Windows Taskbar Hover Controls**: Tombol kontrol media (*Previous*, *Play/Pause*, *Next*) muncul langsung saat kursor diarahkan ke ikon NESS di taskbar Windows.
- **GitHub Auto-Updater**: Pemeriksaan pembaruan aplikasi otomatis ke repositori rilis GitHub.

---

## Privasi & Jaminan Fresh Install

Repositori ini dirancang bersih untuk publik:
- **Zero Personal Data**: File penyimpanan lokal (`src/storage.json`), riwayat dengar, playlist pribadi, cache audio, dan file `.env` dikecualikan lewat `.gitignore` sehingga pengguna baru tidak akan melihat data atau selera musik pemilik repo.
- **Auto-Setup Dependensi Media**: Pada pemakaian pertama di komputer baru, NESS secara otomatis mengunduh biner `yt-dlp` dan `ffmpeg` ke direktori data aplikasi lokal pengguna agar pemutaran online langsung berjalan tanpa konfigurasi manual.

---

## Cara Menjalankan

### Prasyarat
- [Node.js](https://nodejs.org/) v20 atau lebih baru
- `npm` (terpasang otomatis bersama Node.js)

### Instalasi & Jalankan (Mode Desktop)
```bash
git clone https://github.com/mmfaiskhoirudin-blip/ness-music.git
cd ness-music
npm install
npm start
```

### Jalankan dalam Mode Browser (Web Server Lokal)
```bash
npm run start:web
```
Lalu buka `http://localhost:3000` di browser.

---

## Build Aplikasi Windows (`.exe` & Installer)

Untuk membangun aplikasi desktop standalone lengkap dengan ikon HD dan installer Windows (NSIS):

```bash
npm run dist:win
```

Hasil build tersedia di folder `dist/`:
- `dist/NESS-Setup-1.0.0.exe` — Installer Windows dengan opsi pembuatan shortcut Desktop & Start Menu.
- `dist/win-unpacked/NESS.exe` — Aplikasi portabel siap langsung dijalankan tanpa `npm start`.

---

## Pengujian & Pemeriksaan Kualitas

```bash
# Verifikasi bundling & sintaks semua modul
npm run build

# Jalankan seluruh unit test (audio matcher, lyrics aligner, taste engine, search suggest, bento logic, stats, web bridge)
npm test

# Jalankan uji penjaga stream anti-remix / homoglyph
node --test scripts/stream-guard.test.js
```

---

## Struktur Proyek

```text
ness-music/
├── assets/               # Ikon HD (.ico, .png, .svg), logo, dan aset UI
├── bin/                  # Direktori opsional override biner yt-dlp / ffmpeg
├── docs/                 # Spesifikasi desain & tangkapan layar aplikasi
├── scripts/              # Skrip build check & suite automated unit tests
├── src/
│   ├── main/             # Proses utama Electron, Tray, Dynamic Island OS, Thumbar, Discord RPC, Auto-Updater
│   ├── renderer/         # Antarmuka Liquid Glass Bento, Virtual Scroller, Audio Engine, Modul Library/Search/Settings
│   ├── server/           # Server API lokal, Multi-Provider Streamer, Lyrics Aligner, Search Autocomplete, Taste Engine
│   └── shared/           # Utilitas lintas platform, path penyimpanan, logger, dan deteksi output audio
├── web-server.js         # Entry point opsional untuk mode standalone web
└── package.json          # Konfigurasi aplikasi, skrip npm, & konfigurasi electron-builder
```

---

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](./LICENSE).
