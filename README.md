# Glints Company Blocker (Brave / Chrome Extension)

Ekstensi browser untuk **Brave** (dan browser berbasis Chromium lainnya) yang menyembunyikan atau meredupkan lowongan dari perusahaan tertentu di website **Glints** (`glints.com` / `glints.id`).

## Fitur

- **Blokir Otomatis di Halaman Glints**: Menyembunyikan kartu lowongan dari perusahaan yang ada di daftar blokir (mendukung halaman pencarian/eksplorasi, infinite scroll, dan navigasi SPA).
- **Tombol Blokir Cepat**: Muncul saat kursor diarahkan ke kartu lowongan (`✕ Blokir`) untuk memblokir perusahaan dalam 1 klik, lengkap dengan tombol **Urungkan** jika salah klik.
- **Mode Pencocokan**:
  - **Sebagian (Contains)**: Misal `Tokopedia` otomatis memblokir `PT Tokopedia`.
  - **Persis (Exact)**: Hanya memblokir jika nama perusahaan sama persis (tetap mengabaikan huruf besar/kecil).
- **Tindakan Kartu**: Pilih antara **Sembunyikan** sepenuhnya atau **Redupkan** kartu.
- **Import / Export Daftar**: Simpan atau pindahkan daftar perusahaan dalam format JSON atau teks.

## Cara Memasang di Brave Browser

1. Buka Brave Browser dan masuk ke halaman ekstensi:
   `brave://extensions`
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik tombol **Load unpacked** (Muat yang belum dibuka kemasannya).
4. Pilih folder proyek ini (`glints-blocked-companies`).
5. Buka atau refresh tab `glints.com` / `glints.id`.
6. Klik ikon ekstensi **Glints Blocker** di toolbar Brave (bisa di-pin agar selalu terlihat) untuk menambah atau mengelola daftar perusahaan.
