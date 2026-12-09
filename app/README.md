# Husada Mart — Sistem Kasir & Manajemen Stok

Aplikasi kasir (POS), stok, harga, laporan laba, dan voucher anggota untuk Minimarket Koperasi Makmur Husada.
Spesifikasi lengkap ada di `../PRD-Sistem-Kasir-Makmur-Husada.md`.

**Teknologi:** Node.js 20+ (Express 5, EJS, Alpine.js), MySQL 8. Semua aset (font, ikon, grafik) disimpan lokal, jadi aplikasi tetap jalan tanpa internet.

---

## 1. Instalasi pertama (sekali saja)

```bash
cd app
npm install
copy .env.example .env      # lalu sesuaikan DB_*, SESSION_SECRET, MYSQLDUMP_PATH
npm run migrate             # membuat database kasir_mh + tabel
npm run import:initial      # import 211 barang, 162 anggota, 3 akun awal
npm start                   # buka http://localhost:3000
```

### Akun awal (WAJIB ganti password saat login pertama)

| Peran | Username | Password awal |
|---|---|---|
| Admin | `admin` | `husada2026` |
| Kasir (contoh) | `kasir1` | `kasir2026` |
| Kasir (contoh) | `kasir2` | `kasir2026` |

Akun kasir asli ditambahkan di menu **Sistem → Pengguna**. Akun contoh bisa dinonaktifkan dari menu yang sama.

## 2. Memasang di PC minimarket

**Yang perlu dipasang dulu di PC minimarket:**

| Program | Keterangan |
|---|---|
| **Laragon** (boleh di drive mana saja, mis. `C:\laragon` atau `D:\laragon` — dicari otomatis) | Dipakai MySQL-nya. **Wajib MySQL 8.x** — klik kanan ikon Laragon > MySQL > Version > pilih `mysql-8.x`. Jika belum ada, copy folder `bin\mysql\mysql-8.0.30-winx64` dari PC lain ke folder yang sama. |
| ~~Node.js~~ | **Tidak perlu diinstal.** Node.js portable sudah ikut di `app/runtime/node/node.exe` dan otomatis dipakai. |
| **Google Chrome** (disarankan) | Untuk jendela aplikasi & PDF. Tanpa Chrome otomatis memakai Microsoft Edge. |

Internet tidak diperlukan (library aplikasi ikut ter-copy). Scanner barcode USB tanpa driver; printer thermal cukup pasang drivernya.

1. Copy **seluruh folder** `kasir makmur husada` (berisi folder `app` dan 2 file Excel data awal) ke PC minimarket, misalnya ke `D:\Husada Mart`.
   Folder `app/logs` dan `app/backups` tidak perlu ikut.
2. **Khusus pertama kali setelah instal Laragon:** buka Laragon, klik **Start All** sekali (Laragon menyiapkan MySQL), lalu centang *Preferences > Start All automatically*. Setelah itu Laragon tidak perlu dibuka manual lagi.
3. Buka folder `app`, klik dua kali **`PASANG-HUSADA-MART.bat`**. Pemasangan otomatis:
   - menyalakan Laragon & MySQL,
   - membuat file pengaturan `.env` baru (kunci rahasia acak khusus PC itu),
   - membuat database `kasir_mh` dan mengimpor 211 barang + 162 anggota + akun awal (hanya jika database masih kosong — aman dijalankan ulang),
   - membuat ikon **Husada Mart** dan **Matikan Husada Mart** di Desktop PC minimarket.
4. Setiap hari cukup klik ikon **Husada Mart**: Laragon/MySQL menyala, server berjalan di latar belakang (tanpa jendela hitam), aplikasi terbuka di jendela khusus.
5. Selesai bekerja: klik **Matikan Husada Mart** (opsional).

- Data di PC minimarket **terpisah** dari PC lain: database tidak ikut ter-copy, PC minimarket mulai dari data awal Excel.
- Pengaturan ikon ada di bagian atas `launcher/start-husada.ps1` (port, cetak struk tanpa dialog `$SilentPrint`, dan lokasi Laragon manual `$LaragonDir` bila tidak terdeteksi otomatis).
- Catatan kejadian/error ada di folder `logs\`.

### Update aplikasi lewat git

Repository: `https://github.com/tuluswahyuno/posmakmurhusadafix` (berisi kode aplikasi + Node.js portable + library; **tanpa** `.env`, logs, backup, dan file Excel).

- **Di PC pengembang:** ubah aplikasi → `git commit` → `git push`.
- **Di PC koperasi, sekali saja:** instal *Git for Windows*, lalu klik dua kali `app/SAMBUNG-KE-GIT.bat` dan tempel alamat repository. Folder hasil copy disambungkan ke git; `.env`, database, logs, backup tetap utuh.
- **Setiap ada versi baru:** klik dua kali `app/UPDATE-HUSADA-MART.bat` → server dimatikan, `git pull`, struktur database diperbarui, aplikasi dinyalakan lagi.
- Atau dari awal (PC baru): `git clone` repository, copy 2 file Excel ke folder utama, lalu jalankan `PASANG-HUSADA-MART.bat`.

## 3. Pemakaian harian

- **Kasir:** buka `/pos`. Scan barcode atau ketik nama barang lalu tekan Enter. Tombol pintas:
  - `F3` tampilkan/sembunyikan Pilihan Cepat (kartu barang terlaris / per kategori)
  - `F4` pilih anggota (untuk memakai voucher)
  - `F8` bayar dan cetak struk
  - `F9` tunda transaksi
  - `Esc` batal mencari
- **Buka & tutup shift:** sebelum berjualan kasir wajib *Buka shift* dengan menghitung uang laci awal per pecahan (100rb … 100). Saat pulang buka menu **Shift Saya** → hitung uang laci → sistem menampilkan *seharusnya*, *dihitung*, dan *selisih* (catatan wajib bila selisih). Setelah ditutup, struk tutup shift tercetak dan **Laporan Tutup Shift (PDF A4)** siap ditandatangani. Admin melihat semua shift di **Riwayat Shift** dan dapat menutup shift kasir yang lupa ditutup.
- **Rekap per tanggal:** menampilkan uang **tunai** yang wajib disetor kasir (QRIS & voucher tidak ada di laci) beserta daftar transaksinya. Tombol *Cetak bukti setoran* menghasilkan lembar yang ditandatangani kasir & penerima.
- **Admin:** dashboard, pembelian, harga, stok opname, anggota, voucher, dan laporan (bisa dicetak atau diekspor ke Excel).

## 4. Voucher anggota

- Voucher diterbitkan **manual oleh admin** di menu **Voucher** → tombol *Terbitkan … voucher* (dashboard memberi pengingat jika bulan berjalan belum diterbitkan). Aman diklik berulang: tidak ada voucher ganda.
- Voucher bulan depan **boleh diterbitkan lebih awal** mulai H-3 (atur di Pengaturan, 0–10 hari), mis. voucher Desember sejak 28 November. Voucher tetap **baru bisa dipakai mulai tanggal 1** (sebelumnya berstatus *Belum berlaku*).
- Masa berlaku 1 tahun: voucher yang terbit 1 Des 2026 berlaku sampai 30 Nov 2027.
- Satu voucher hanya untuk satu transaksi dan tidak bisa dicicil. Beberapa voucher boleh dipakai sekaligus, dan yang paling cepat kedaluwarsa dipakai lebih dulu.
- **Voucher tidak hangus:** voucher hanya bisa dipakai jika belanja ≥ nilai voucher. Kelebihan belanja dibayar tunai/QRIS (mis. belanja Rp80.000 = 1 voucher + Rp30.000). Jika belanja kurang, kasir melihat "tambah belanja Rp X lagi".
- Opsi *Izinkan sisa hangus* tersedia di Pengaturan (default mati).
- Nominal dan periode mulai voucher bisa diubah di menu **Pengaturan**.

### Voucher belum digunakan

- Menu **Voucher Belum Digunakan** menampilkan tiap anggota × tiap bulan dalam satu tahun: kotak merah **Belum** = voucher bulan itu belum digunakan, **✓** = sudah, **–** = tidak mendapat voucher bulan itu. Pilih tahun di bagian atas (2026, 2027, ...); tiap tahun menampilkan jumlah voucher yang masih tersisa.
- Isinya gabungan dua sumber:
  - **Voucher lama** (sebelum sistem kasir, Februari–November 2026) dari Excel `DATA VOUCHER.xlsx`. Dimuat otomatis saat aplikasi menyala bila file ada di folder data (di sebelah folder `app`) dan daftar masih kosong, atau lewat tombol **Muat Excel voucher lama**. Voucher lama yang **Belum** otomatis menjadi voucher aktif di kasir (nominal sesuai pengaturan, berlaku 1 tahun sejak bulannya) dan berubah menjadi ✓ saat dipakai berbelanja. Hanya nama yang tidak ada di Data Anggota yang dicatat manual (klik kotaknya).
  - **Voucher sistem** (Desember 2026 dan seterusnya) yang diterbitkan di menu Voucher. Berubah otomatis menjadi ✓ saat dipakai di kasir.
- Tombol **Unduh Excel** mengunduh daftar tahun yang sedang dibuka.

### Total belanja per anggota

- **Laporan → Total Belanja per Anggota**: jumlah transaksi dan total belanja tiap anggota pada periode terpilih (bisa PDF/Excel). Total belanja sepanjang waktu juga tampil di **Data Anggota** dan halaman detail anggota.
- Yang dihitung hanya transaksi yang dicatat atas nama anggota di kasir (pilih anggota saat transaksi).

## 5. Cetak & dokumen PDF

- Semua dokumen A4 berupa **PDF** yang dibuat server (pdfmake): laporan (13 jenis), nota penjualan, bukti penerimaan barang, berita acara stok opname, kartu stok, lembar stok (untuk hitung fisik), laporan tutup shift, rekap harian kasir. Lengkap dengan kop toko, tabel, tanda tangan, dan nomor halaman.
- Klik tombol PDF → dokumen terbuka di tab baru → tombol cetak/unduh di pojok kanan atas. Jika Chrome langsung mengunduh, ubah di Chrome: *Setelan → Privasi dan keamanan → Setelan situs → Dokumen PDF → Buka PDF di Chrome*.
- Struk penjualan & struk tutup shift memakai format thermal 58/80 mm (pilih di Pengaturan). Panjang kertas otomatis mengikuti isi struk, lebar memakai area cetak penuh (72 mm untuk 80 mm, 48 mm untuk 58 mm).
- **Cetak struk otomatis (tanpa klik Print):** struk dicetak langsung oleh server ke printer thermal (perintah ESC/POS), dari jendela mana pun — akun kasir maupun admin.
  1. Pasang driver printer thermal seperti biasa sampai printernya muncul di Windows.
  2. Login admin > **Pengaturan** > **Printer struk** > pilih printer thermal **atau "Printer default Windows"** (jika printer thermal sudah dijadikan default) > klik **Cetak tes** (harus keluar kertas "TES PRINTER STRUK"). Pilihan langsung tersimpan.
  - **Wajib diatur sekali.** Selama belum diatur, struk dicetak lewat dialog Print browser dan kertas bisa keluar panjang (mengikuti ukuran kertas driver). Halaman Kasir menampilkan peringatan kuning selama printer struk belum diatur.
  3. Selesai: setelah *Bayar*, struk langsung keluar. Struk tutup shift & *Cetak ulang struk* juga langsung keluar.
  - Laporan / PDF A4 tetap memakai dialog Print biasa (bisa pilih printer A4).
  - Jika printer struk mati/terputus, aplikasi memberi pesan dan otomatis mencetak lewat browser (dialog Print) agar kasir tidak terhambat.
  - Printer harus mendukung ESC/POS (hampir semua printer struk thermal: Epson TM, Xprinter, dll.). Printer label (mis. mode TSPL) tidak cocok untuk struk.

## 6. Printer & scanner

- **Scanner barcode** USB (mode keyboard) langsung bisa dipakai di kolom scan.
- Untuk mengisi barcode barang, buka *Data Barang → Ubah*, klik kolom Barcode, lalu scan.
- **Printer thermal:** set sebagai printer default Windows, lalu pilih lebar kertas 58/80 mm di Pengaturan.
- Agar struk langsung tercetak tanpa dialog, buat shortcut Chrome khusus kasir:
  ```
  "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --app=http://localhost:3000/pos
  ```

## 7. Menjalankan otomatis saat PC menyala (disarankan)

```bash
npm install -g pm2 pm2-windows-startup
pm2 start src/server.js --name husada-mart
pm2 save
pm2-startup install
```

Komputer kasir lain di jaringan yang sama bisa membuka `http://<IP-PC-server>:3000`. Izinkan port 3000 di Windows Firewall.

## 8. Backup & pemulihan

- Backup otomatis berjalan setiap hari pukul 22.00 ke folder `app/backups`. Yang disimpan adalah 30 file terakhir.
- Backup manual bisa lewat menu Pengaturan → *Backup sekarang*, atau perintah `npm run backup`.
- Untuk memulihkan dari backup, klik dua kali **`PULIHKAN-BACKUP.bat`**, pilih nomor backup (Enter = paling baru), lalu konfirmasi. Aplikasi dimatikan dulu, MySQL dinyalakan, lalu data dipulihkan. Isi database sebelumnya tetap disimpan ke `backups/kasir_mh-sebelum-pulih-*.sql`, jadi pemulihan bisa dibatalkan dengan `npm run restore -- kasir_mh-sebelum-pulih-....sql`.
- Setelah Laragon dipasang ulang (database kosong), **`PASANG-HUSADA-MART.bat`** otomatis menawarkan pemulihan dari backup terbaru sebelum mengimpor data awal Excel.
- Backup dari PC lain atau flashdisk: copy file `kasir_mh-YYYYMMDD-HHMMSS.sql` (nama jangan diubah) ke folder `app/backups`, lalu jalankan `PULIHKAN-BACKUP.bat`.
- Lewat perintah: `npm run restore` (backup terbaru) atau `npm run restore -- <nama-file.sql>`.
- Simpan salinan backup di flashdisk atau cloud secara berkala.

## 9. Mode demo (mencoba tanpa menyentuh data asli)

Di PC kasir, buka folder `app` lalu klik dua kali:

| File | Fungsi |
|---|---|
| **`DEMO-HUSADA-MART.bat`** | Jalankan demo & buka jendela demo. Data demo sebelumnya dilanjutkan (pertama kali: dibuat otomatis). |
| **`DEMO-RESET.bat`** | Hapus data demo lalu mulai dari awal (data asli toko tidak tersentuh). |

- Alamat demo **http://localhost:3001** — login `admin` / `husada2026`, `kasir1` / `kasir2026` (tanpa wajib ganti password). Nama toko tampil **"Husada Mart (DEMO)"**.
- Database demo terpisah (`kasir_mh_demo`). Voucher bulan berjalan langsung terbit untuk semua anggota.
- Selama mencoba, **biarkan jendela hitam "DEMO Husada Mart" terbuka**; tutup jendela itu untuk mematikan demo.
- Aplikasi asli (port 3000) dan demo (port 3001) boleh terbuka bersamaan — login masing-masing tidak saling mengganggu.
- Lewat perintah: `npm run demo -- --keep` (lanjutkan) atau `npm run demo` (reset).

## 10. Keamanan

- Password di-hash (bcrypt). Akun baru & hasil reset wajib ganti password saat login.
- Akun terkunci 5 menit setelah 5 kali salah password. Satu perangkat (IP) dibatasi 20 percobaan gagal per 10 menit.
- Semua form & API dilindungi token CSRF. Hak akses kasir/admin dicek di server.
- Header keamanan aktif (CSP, anti-clickjacking, no-sniff). Semua aset lokal, tanpa CDN.
- Query database selalu memakai parameter (anti SQL injection), output halaman di-escape (anti XSS).
- `npm audit`: 0 kerentanan yang diketahui (per 30 Nov 2026).
- Yang perlu Anda lakukan:
  - isi `SESSION_SECRET` di `.env` dengan teks acak panjang;
  - beri password MySQL (jangan `root` tanpa password);
  - buka port 3000 hanya untuk jaringan lokal toko (jangan diteruskan ke internet);
  - simpan backup di tempat terpisah.
- Aplikasi berjalan lewat HTTP di jaringan lokal. Jika jaringan dipakai bersama pihak lain, pasang HTTPS (mis. reverse proxy) agar password tidak terbaca di jaringan.

## 11. Perintah lain

| Perintah | Fungsi |
|---|---|
| `npm test` | Menjalankan 26 tes otomatis (memakai database terpisah `kasir_mh_test`) |
| `npm run check:stock` | Mencocokkan stok barang dengan kartu stok |
| `npm run dev` | Mode pengembangan (server restart otomatis saat file berubah) |

## 12. Struktur folder

```
app/
  db/migrations/      skema database (SQL)
  scripts/            migrate, import data awal, backup, cek stok
  src/services/       logika bisnis: penjualan, voucher, pembelian, stok, laporan
  src/routes/         halaman & API
  src/views/          tampilan (EJS)
  src/public/         CSS & JS
  tests/              tes otomatis
```
