# Spesifikasi desain NESS Home

Referensi: docs/reference/home.jpeg.
Sasaran: kembar visual referensi, isinya milik NESS.
Karakter: gelap, hangat, berkaca, cair. Latar bergerak pelan, kartu transparan, teks putih, aksen lilac.

## Token
```css
:root {
  --bg-base: #140b24;
  --mesh-1: #ff8a3d;
  --mesh-2: #ff3d9a;
  --mesh-3: #8b3dff;
  --mesh-4: #2a1252;
  --glass-fill: rgba(255,255,255,0.10);
  --glass-fill-strong: rgba(255,255,255,0.16);
  --glass-border: rgba(255,255,255,0.16);
  --glass-blur: 24px;
  --radius-card: 24px;
  --radius-cover: 10px;
  --text-1: #fff;
  --text-2: rgba(255,255,255,0.72);
  --text-3: rgba(255,255,255,0.48);
  --accent: #b794ff;
  --accent-grad: linear-gradient(90deg,#c084fc 0%,#f472b6 50%,#fb923c 100%);
  --gap: 12px;
  --font-display: 'Outfit', sans-serif; /* judul dan jam */
  --font-body: 'Plus Jakarta Sans', sans-serif;
}
```
Warna mesh diganti dinamis dari cover lewat adaptMeshFromCover. Jika terlalu terang, kalikan 0.7.

## Layout Home, lebar konten sekitar 1100px
- Rel kiri 56px: ikon Home, Cari, Library, Statistik, Sparkle. Ikon aktif punya pil 40px --glass-fill-strong radius 12px.
- Header: sapaan 28px bobot 800 --font-display, nama pengguna memakai --accent. Subjudul 14px --text-2. Chip Personnaliser di kanan atas: pil 36px, 13px bobot 600.
- Baris 1, tinggi 245px, kolom 5fr 4fr 3fr:
  - Kartu pemutar: cover 224px radius 14px; judul 17px bobot 700; artis 14px --text-2; progres tinggi 4px berisi --accent; waktu 11px --text-3; tombol play lingkaran putih 40px dengan ikon gelap.
  - Kolom tengah: kartu jam di atas, kartu spektrum di bawah.
  - Kartu statistik minggu ini.
- Baris 2, tinggi 175px, kolom 2fr 1fr:
  - Kartu mosaik: 3 baris cover persegi 54px, jarak 6px, radius 8px.
  - Gambar hero artis: radius 24px.
- Bagian Mix harian: judul 20px bobot 700 dengan ikon sparkle --accent; kartu cover penuh 4:3 radius 14px, judul di atas gradien bawah.
- Bar bawah 64px, --glass-fill-strong: kiri cover 40px dengan judul dan hati, tengah acak, sebelumnya, play 40px, berikutnya, ulang, kanan lirik, antrean, volume, layar penuh.

## Komponen
- Jam: clamp(72px, 8vw, 112px), bobot 800, teks --accent-grad, tabular-nums, letter-spacing -0.02em. Tanggal 14px --text-2.
- Spektrum: 64 batang, lebar 6px, jarak 3px, gradien vertikal --mesh-2 ke --mesh-1, ujung atas membulat.
- Statistik: label huruf besar 11px letter-spacing .12em --text-2; angka besar 40px bobot 700 --accent; nama artis 18px bobot 700; cover kecil 32px; tautan 12px --accent.
- Hero: foto hitam putih, filter grayscale(1) contrast(1.25), lapisan halftone radial-gradient titik 3px dengan mix-blend-mode multiply.
- Semua kartu: --glass-fill, border 1px --glass-border, backdrop-filter blur(var(--glass-blur)) saturate(140%), radius --radius-card, padding 20px.

## Gerak
- Hover kartu: naik 2px dalam 180ms. Muat halaman: kartu muncul bertahap, jeda 40ms.
- Pergantian palet warna: transisi 1200ms. Progres lagu pakai transform scaleX, bukan width.
