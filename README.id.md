<div align="center">

<img src="public/favicon.svg" width="88" alt="Logo CVEgram">

# CVEgram

**CVE baru, langsung ke grup Telegram kamu.**

Notifikasi kerentanan dari NVD yang di-host sendiri, difilter per tim, dan dikelola dari panel web bergaya neobrutalism.
Tanpa dependency, cukup Node.js dan SQLite.

[![License: MIT](https://img.shields.io/badge/license-MIT-d8f65a?style=flat-square&labelColor=141414)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2022.13-d8f65a?style=flat-square&labelColor=141414&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/dependencies-0-f8a9c9?style=flat-square&labelColor=141414)](package.json)
[![Docker](https://img.shields.io/badge/docker-ready-a9dcf5?style=flat-square&labelColor=141414&logo=docker&logoColor=white)](docker-compose.yml)

[Fitur](#-fitur) · [Mulai cepat](#-mulai-cepat) · [Deploy](#-deploy-ke-server) · [Konfigurasi](#%EF%B8%8F-konfigurasi) · [🇬🇧 English](README.md)

<br>

<img src="docs/screenshots/dashboard.png" alt="Dashboard CVEgram" width="900">

</div>

---

## ✳ Kenapa CVEgram?

Setiap bulan ada ribuan CVE baru, tapi timmu cuma peduli sebagian kecil saja. Dan mereka ingin tahu **di tempat mereka sudah ada**, yaitu Telegram.

CVEgram mengambil data dari [NVD CVE API](https://nvd.nist.gov/developers/vulnerabilities) resmi, menyaring **per penerima**
(minimal skor CVSS, kata kunci seperti `nginx` atau `wordpress`), lalu mengirim alert yang rapi ke tiap group, topic, channel, atau orang.
Tanpa SaaS, tanpa akun, tanpa tracking, karena semuanya jalan di server sendiri.

## ✨ Fitur

- 📡 **Cek otomatis** ke NVD tiap *N* menit, lengkap dengan pagination, retry, dan penanganan rate limit
- 🎯 **Filter per penerima**: minimal CVSS, kata kunci, CVE tanpa skor
- 💬 **Semua jenis chat**: group, **topic** di supergroup, channel, chat pribadi
- 🔍 **Deteksi chat otomatis**: kirim `/start@namabot`, lalu klik **+ Tambahkan**, tanpa perlu cari chat ID manual
- 🖥️ **Panel admin**: CRUD penerima, tes kirim, cek sekarang, riwayat pengiriman, panduan langkah demi langkah
- ⚙️ **Pengaturan live**: token, NVD key, interval, filter default, branding, dan PIN admin, semuanya tanpa edit `.env` dan tanpa restart
- 🛡️ **Aman**: PIN di-hash scrypt, kunci otomatis setelah salah login berkali-kali, CSRF, cookie HttpOnly/SameSite, CSP ketat
- 🧠 **Pengiriman cerdas**: tanpa duplikat, round-robin antar penerima, patuh batas flood Telegram, otomatis mengikuti migrasi group ke supergroup
- 📦 **Tanpa dependency**: tanpa `npm install`, tanpa `node_modules`
- 🐳 **Siap Docker**: image Alpine, user non-root, health check

## 📸 Tampilan

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/edit-recipient.png" alt="Edit penerima"><p align="center"><sub><b>Filter per penerima</b></sub></p></td>
    <td width="50%"><img src="docs/screenshots/settings.png" alt="Pengaturan"><p align="center"><sub><b>Pengaturan live</b></sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/guide.png" alt="Panduan"><p align="center"><sub><b>Panduan bawaan</b></sub></p></td>
    <td width="50%"><img src="docs/screenshots/login.png" alt="Login"><p align="center"><sub><b>Login satu PIN admin</b></sub></p></td>
  </tr>
</table>

## 🚀 Mulai cepat

**Kebutuhan:** Node.js ≥ 22.13, atau Docker.

```bash
git clone https://github.com/mazkama/cvegram.git
cd cvegram
cp .env.example .env        # isi ADMIN_PASSWORD (token bot bisa diisi nanti dari panel)
npm start                   # → http://127.0.0.1:8088
```

### Hubungkan Telegram dalam 4 langkah

1. Buat bot di **[@BotFather](https://t.me/BotFather)** dengan `/newbot`, lalu tempel token-nya di **Pengaturan → Telegram bot**.
2. Masukkan bot ke group. Jadikan admin kalau hanya admin yang boleh kirim pesan.
3. Di group (atau di dalam topic tertentu), kirim `/start@NamaBotKamu`.
4. Di panel: **🔍 Deteksi chat** → **+ Tambahkan** → atur filter → **Simpan** → **Tes**. Selesai ✅

## 🖥 Deploy ke server

### Opsi A: Docker (disarankan)

Bisa jalan di distro apa pun, termasuk yang lama, karena gak bergantung pada versi Node atau glibc di server.

```bash
git clone https://github.com/mazkama/cvegram.git && cd cvegram
cp .env.example .env && nano .env            # minimal ADMIN_PASSWORD
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d --build
```

Untuk update: `git pull && docker compose up -d --build`. Data tetap aman di `./data`.

### Opsi B: systemd

```bash
sudo useradd -r -s /usr/sbin/nologin cvegram
sudo mkdir -p /opt/cvegram/data
sudo cp -r server.js package.json lib public .env /opt/cvegram/
sudo chown -R cvegram:cvegram /opt/cvegram && sudo chmod 600 /opt/cvegram/.env
sudo cp deploy/cvegram.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cvegram
```

### Akses panel

Panel hanya listen di `127.0.0.1`. Ada dua cara mengaksesnya:
- **SSH tunnel**: `ssh -L 8088:127.0.0.1:8088 kamu@server`, lalu buka `http://localhost:8088`
- **Nginx + HTTPS**: pakai [`deploy/nginx.conf.example`](deploy/nginx.conf.example), lalu set `ADMIN_COOKIE_SECURE=true` dan `ADMIN_TRUST_PROXY=true`

## 🛠️ Konfigurasi

Semua ada di `.env` (lihat [`.env.example`](.env.example)), dan sebagian besar bisa diubah live dari halaman **Pengaturan**.
Nilai dari panel disimpan di SQLite dan menimpa `.env`. Tombol **Reset ke .env** mengembalikannya.

Daftar lengkap variabel, CLI, dan API ada di [README bahasa Inggris](README.md#%EF%B8%8F-configuration).

## 🤝 Kontribusi

Issue dan pull request sangat diterima. Jaga tetap tanpa dependency, dan cek dulu dengan `npm run dry-run` sebelum kirim PR.

## 📄 Lisensi

[MIT](LICENSE) © [mazkama](https://github.com/mazkama)

Produk ini menggunakan data dari NVD API, tetapi tidak didukung atau disertifikasi oleh NVD.
