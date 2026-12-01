# PRD — Sistem Kasir & Manajemen Stok Minimarket Koperasi Makmur Husada

| Item | Keterangan |
|---|---|
| Versi dokumen | 1.3 |
| Tanggal | 30 November 2026 |
| Status | Disetujui — dalam pengembangan |
| Pemilik produk | Pengurus Koperasi Makmur Husada |
| Nama toko | **Husada Mart** — Jl. R. Ngt. Tjitrosantjoko No. 10, Gemolong, Sragen |
| Stack | Node.js (Express) + MySQL 8, aplikasi web lokal (LAN) |

---

## 1. Latar Belakang

Minimarket Koperasi Makmur Husada saat ini mencatat barang dan stok di Excel (`JUMLAH BARANG DITOKO new lagi.xlsx`) dan data anggota beserta potongan bulanan (termasuk voucher Rp50.000) di Excel terpisah (`DAFTAR ANGGOTA - JUMLAH RP HAPUS SAJA.xlsx`). Akibatnya:

- Stok tidak berkurang otomatis saat terjual, sehingga sering tidak sesuai.
- Keuntungan tidak bisa dihitung cepat karena harga beli dan penjualan terpisah.
- Pemakaian voucher anggota sulit dilacak (sudah dipakai atau belum, kapan kedaluwarsa).

## 2. Tujuan

1. Mencatat setiap transaksi penjualan (POS) dengan cepat: scan barcode, bayar, cetak struk.
2. Stok berubah otomatis dari penjualan, pembelian, dan penyesuaian, dengan riwayat lengkap (kartu stok).
3. Harga beli dan harga jual dikelola dengan riwayat perubahan.
4. Laporan penjualan dan keuntungan (laba kotor) yang akurat per periode.
5. Voucher anggota Rp50.000 per bulan terbit otomatis, berlaku 1 tahun, dan pemakaiannya tercatat.

**Prinsip:** sederhana dipakai, ringan dijalankan, dan data harus benar. Setiap perubahan stok dan uang harus bisa ditelusuri.

## 3. Ruang Lingkup

### Termasuk (v1.0)
- Login & peran pengguna (Admin, Kasir)
- Master data: Barang, Kategori, Satuan, Supplier, Anggota
- POS / penjualan (tunai, QRIS/transfer, voucher)
- Voucher anggota (terbit otomatis, pemakaian, kedaluwarsa)
- Pembelian barang (stok masuk)
- Cek stok, kartu stok, penyesuaian & stok opname
- Pengaturan harga beli & harga jual
- Laporan penjualan, laba, voucher, stok, rekap kasir
- Cetak struk printer thermal, scanner barcode
- Import data awal dari 2 file Excel yang ada
- Backup database

### Tidak termasuk (v1.0)
- Simpan pinjam, simpanan wajib/pokok, SHU (tetap di sistem atau Excel koperasi yang ada)
- Kasbon / potong gaji
- Integrasi payment gateway QRIS (QRIS hanya **dicatat manual**)
- Diskon/promo barang, poin member
- Multi-cabang, aplikasi mobile, akses dari internet
- Akuntansi lengkap (jurnal, neraca)

## 4. Pengguna & Hak Akses

| Fitur | Admin | Kasir |
|---|:-:|:-:|
| POS / transaksi penjualan | ✅ | ✅ |
| Lihat riwayat transaksi sendiri | ✅ | ✅ |
| Lihat semua transaksi | ✅ | ❌ |
| Batalkan (void) transaksi | ✅ | ❌ |
| Cek stok (lihat saja) | ✅ | ✅ |
| Cek sisa voucher anggota | ✅ | ✅ |
| Kelola barang, kategori, satuan, supplier | ✅ | ❌ |
| Ubah harga beli / harga jual | ✅ | ❌ |
| Pembelian barang | ✅ | ❌ |
| Penyesuaian stok & stok opname | ✅ | ❌ |
| Kelola anggota | ✅ | ❌ |
| Terbitkan voucher manual / atur voucher | ✅ | ❌ |
| Laporan penjualan & laba | ✅ | ❌ |
| Rekap kasir miliknya sendiri (hari ini) | ✅ | ✅ |
| Kelola user, pengaturan, backup | ✅ | ❌ |

- Akun kasir dibuat oleh Admin di aplikasi (nama, username, password).
- Saat instalasi dibuat 1 akun Admin awal, dan password wajib diganti pada login pertama.
- Kasir **tidak boleh melihat harga beli dan laba**.

## 5. Kebutuhan Fungsional

### 5.1 Autentikasi
- **F-AUTH-01** Login dengan username & password (di-hash dengan bcrypt).
- **F-AUTH-02** Sesi berakhir otomatis setelah 12 jam atau saat logout.
- **F-AUTH-03** Akun bisa dinonaktifkan tanpa menghapus riwayat transaksinya.
- **F-AUTH-04** Akun dikunci 5 menit setelah 5 kali salah password berturut-turut.

### 5.2 Master Barang
Field barang:

| Field | Aturan |
|---|---|
| Kode barang (SKU) | Otomatis `BRG00001`, unik, tidak bisa diubah |
| Barcode | Opsional, unik jika diisi, bisa lebih dari 1 barcode per barang (tabel terpisah) |
| Nama barang | Wajib, maks. 100 karakter, unik (tidak sensitif huruf besar/kecil) |
| Kategori | Wajib, default "Umum" |
| Satuan | Wajib, default "PCS" |
| Harga beli (HPP) | ≥ 0, dihitung otomatis dari pembelian (lihat 5.6), bisa diubah manual oleh Admin |
| Harga jual | > 0, bilangan bulat Rupiah |
| Stok | Hanya berubah lewat transaksi (penjualan, pembelian, penyesuaian, opname, void). **Tidak bisa diedit langsung.** |
| Stok minimum | Default 0; dipakai untuk peringatan stok menipis |
| Status | Aktif / Nonaktif (barang nonaktif tidak muncul di POS) |

- **F-BRG-01** CRUD barang. Barang yang sudah pernah bertransaksi tidak bisa dihapus, hanya dinonaktifkan.
- **F-BRG-02** Pencarian berdasarkan nama, SKU, atau barcode.
- **F-BRG-03** Peringatan jika harga jual ≤ harga beli (boleh disimpan setelah konfirmasi).
- **F-BRG-04** Barcode bisa diisi dengan scan langsung di form barang (untuk mengisi barcode bertahap, karena data awal belum punya barcode).
- **F-BRG-05** Cetak label harga/barcode (opsional, prioritas rendah).

### 5.3 Pengaturan Harga
- **F-HRG-01** Admin mengubah harga jual per barang, atau secara massal (tabel yang bisa diedit + simpan).
- **F-HRG-02** Setiap perubahan harga beli/jual dicatat di **riwayat harga**: barang, harga lama, harga baru, user, waktu, alasan (opsional).
- **F-HRG-03** Tampilkan margin (Rp dan %) = harga jual − harga beli.
- **F-HRG-04** Perubahan harga **tidak mengubah** transaksi yang sudah terjadi (harga disimpan sebagai *snapshot* di setiap item transaksi).

### 5.4 POS / Penjualan

**Alur:**
1. Kasir scan barcode atau ketik nama/SKU, lalu barang masuk keranjang (qty +1 jika di-scan ulang).
2. Ubah qty atau hapus item di keranjang.
3. (Opsional) Pilih **anggota** (cari nama / no. anggota), lalu tampil sisa voucher aktif.
4. (Opsional) Pilih **jumlah voucher** yang dipakai.
5. Pilih metode untuk sisa tagihan: **Tunai** atau **QRIS/Transfer**.
6. Tunai: input uang diterima, sistem menghitung kembalian. QRIS/Transfer: input no. referensi (opsional), nominal = sisa tagihan.
7. Simpan, lalu cetak struk otomatis.

**Aturan:**
- **F-POS-01** Nomor transaksi otomatis `INV-YYYYMMDD-NNNN`, reset tiap hari, unik.
- **F-POS-02** Harga di keranjang diambil dari harga jual saat itu; **kasir tidak bisa mengubah harga**.
- **F-POS-03** Qty bilangan bulat ≥ 1.
- **F-POS-04** Stok tidak boleh minus: jika qty melebihi stok, transaksi ditolak dengan pesan jelas. (Ada pengaturan Admin "izinkan stok minus" yang default-nya **OFF**.)
- **F-POS-05** Tunai: uang diterima harus ≥ sisa tagihan.
- **F-POS-06** Penyimpanan transaksi bersifat **atomik** (DB transaction): item, pengurangan stok, pemakaian voucher, dan pembayaran tersimpan semua atau gagal semua. Baris stok & voucher dikunci (`SELECT ... FOR UPDATE`) agar 2 kasir tidak bisa memakai voucher/stok yang sama bersamaan.
- **F-POS-07** Setiap item menyimpan snapshot: nama barang, harga jual, **HPP saat transaksi**, qty, subtotal.
- **F-POS-08** Transaksi bisa ditunda (*hold*) dan dilanjutkan, maks. 5 per kasir (prioritas sedang).
- **F-POS-09** Cetak ulang struk dari riwayat transaksi (tercetak tanda "COPY").
- **F-POS-10** Shortcut keyboard: `F2` cari barang, `F4` pilih anggota, `F8` bayar, `Esc` batal.
- **F-POS-11** Fokus kursor selalu kembali ke kolom scan setelah setiap aksi.

**Void (pembatalan) transaksi — khusus Admin:**
- **F-VOID-01** Wajib isi alasan. Transaksi tidak dihapus; status berubah menjadi `VOID`.
- **F-VOID-02** Stok dikembalikan (dicatat di kartu stok sebagai `VOID`).
- **F-VOID-03** Voucher yang dipakai dikembalikan ke status `AKTIF` **jika belum kedaluwarsa**. Jika sudah kedaluwarsa, voucher berstatus `KEDALUWARSA`.
- **F-VOID-04** Transaksi void tidak dihitung di laporan penjualan/laba, tapi tampil di laporan void.

### 5.5 Voucher Anggota ⭐

**Aturan bisnis:**

| No | Aturan |
|---|---|
| V-01 | Setiap anggota **aktif** mendapat **1 voucher senilai Rp50.000 per bulan**. |
| V-02 | Voucher terbit otomatis tanggal **1 setiap bulan** pukul 00:05 WIB. |
| V-03 | Masa berlaku **1 tahun**: terbit 1 Des 2026, berlaku s.d. **30 Nov 2027 pukul 23:59:59**. |
| V-04 | 1 voucher hanya untuk **1 kali transaksi**, **tidak bisa dicicil/dipecah**. |
| V-05 | Voucher yang ditabung boleh dipakai **sekaligus** dalam 1 transaksi (2 voucher = Rp100.000, dst). |
| V-06 | **Voucher tidak hangus (default, v1.2).** Voucher hanya bisa dipakai jika total nilai voucher ≤ total belanja; kelebihan belanja dibayar Tunai/QRIS. Opsi Pengaturan "izinkan sisa hangus" (default mati) mengembalikan aturan lama: sisa hangus dengan konfirmasi kasir. |
| V-07 | Jumlah voucher maksimal per transaksi = `floor(total belanja / 50.000)`. Contoh: belanja Rp120.000 → maks. 2 voucher (Rp100.000) + Rp20.000 tunai/QRIS. Belanja < Rp50.000 → voucher belum bisa dipakai; kasir melihat "tambah belanja Rp X lagi". |
| V-08 | Voucher yang dipakai otomatis diambil yang **paling cepat kedaluwarsa** lebih dulu (FIFO). |
| V-09 | Jika total voucher < total belanja, kekurangannya dibayar Tunai atau QRIS/Transfer. |
| V-10 | Voucher hanya bisa dipakai oleh anggota pemiliknya (pilih anggota di POS). Voucher tidak bisa dipindahkan ke anggota lain dan tidak bisa diuangkan. |
| V-11 | Terbit voucher bersifat **idempoten**: 1 anggota hanya punya 1 voucher per periode (`UNIQUE(member_id, periode)`). Jika server mati pada tanggal 1, voucher diterbitkan saat server menyala berikutnya (cek saat startup + setiap jam). |
| V-12 | Voucher melewati masa berlaku berstatus `KEDALUWARSA` (dicek setiap hari dan saat dipakai). |
| V-13 | Anggota **nonaktif** tidak mendapat voucher baru, dan voucher lamanya **tidak bisa dipakai** selama nonaktif (berlaku lagi jika diaktifkan kembali dan belum kedaluwarsa). |
| V-14 | Nominal voucher (default Rp50.000) dan periode mulai (default **Desember 2026**) bisa diatur Admin. Perubahan nominal hanya berlaku untuk voucher yang terbit **setelah** perubahan. |
| V-15 | Anggota baru yang didaftarkan di tengah bulan mendapat voucher **mulai bulan berikutnya**. Admin bisa menerbitkan voucher bulan berjalan secara manual. |

**Status voucher:** `AKTIF` → `TERPAKAI` (dipakai transaksi) / `KEDALUWARSA` (lewat masa berlaku). `TERPAKAI` → `AKTIF` hanya lewat void transaksi (lihat F-VOID-03).

**Contoh perhitungan (aturan default tanpa hangus):**

| Total belanja | Voucher dipakai | Nilai voucher | Dibayar tunai/QRIS | Keterangan |
|---|---|---|---|---|
| Rp35.000 | 1 | — | — | **Ditolak**: belanja minimal Rp50.000 (kasir diberi info kurang Rp15.000) |
| Rp50.000 | 1 | Rp50.000 | Rp0 | Lunas dengan voucher |
| Rp80.000 | 1 | Rp50.000 | Rp30.000 | Voucher + tunai/QRIS |
| Rp80.000 | 2 | — | — | **Ditolak** (maks. 1, aturan V-07) |
| Rp130.000 | 2 | Rp100.000 | Rp30.000 | Voucher + tunai/QRIS |
| Rp150.000 | 3 | Rp150.000 | Rp0 | Lunas dengan voucher |

**Fitur:**
- **F-VCR-01** Halaman voucher per anggota: daftar voucher, status, tanggal terbit, kedaluwarsa, dan nomor transaksi pemakaian.
- **F-VCR-02** Di POS, setelah anggota dipilih, tampilkan: jumlah voucher aktif, total nilai, dan tanggal kedaluwarsa terdekat.
- **F-VCR-03** Tombol Admin "Terbitkan voucher periode X" (manual, aman diklik berulang karena idempoten).
- **F-VCR-04** Kode voucher unik `VC-YYYYMM-<no anggota>`, contoh `VC-202612-0012`.
- **F-VCR-05** Peringatan di dashboard: jumlah voucher yang akan kedaluwarsa dalam 30 hari.

### 5.6 Pembelian Barang (Stok Masuk)
- **F-PB-01** Input pembelian: tanggal, supplier (opsional), no. faktur supplier (opsional), daftar item (barang, qty, harga beli per satuan), total.
- **F-PB-02** Nomor otomatis `PB-YYYYMMDD-NNNN`.
- **F-PB-03** Saat disimpan: stok bertambah, kartu stok tercatat, dan **HPP diperbarui dengan metode rata-rata tertimbang (moving average)**:
  ```
  HPP baru = ((stok lama × HPP lama) + (qty beli × harga beli)) / (stok lama + qty beli)
  ```
  Jika stok lama ≤ 0, HPP baru = harga beli terakhir.
- **F-PB-04** Di form pembelian, Admin bisa sekaligus memperbarui harga jual (tampilkan margin baru).
- **F-PB-05** Pembelian bisa dibatalkan Admin (dengan alasan) hanya jika stok mencukupi untuk dikurangi kembali; HPP dihitung ulang mundur.
- **F-PB-06** Barang baru bisa ditambahkan langsung dari form pembelian.

### 5.7 Stok
- **F-STK-01** Halaman cek stok: daftar barang, stok, stok minimum, status (Habis / Menipis / Aman), filter & cari. Kasir bisa melihat stok tanpa harga beli.
- **F-STK-02** **Kartu stok** per barang: tanggal, jenis (`AWAL`, `JUAL`, `BELI`, `PENYESUAIAN`, `OPNAME`, `VOID`, `BATAL_BELI`), referensi dokumen, qty masuk, qty keluar, saldo, user.
- **F-STK-03** **Penyesuaian stok** (barang rusak, hilang, kedaluwarsa, dipakai sendiri): pilih barang, qty ±, alasan wajib.
- **F-STK-04** **Stok opname**: Admin input stok fisik untuk banyak barang, sistem menghitung selisih, lalu Admin konfirmasi dan stok disesuaikan sesuai hasil hitung fisik. Nilai selisih (qty × HPP) tampil di laporan.
- **F-STK-05** Invarian: `stok barang = jumlah semua mutasi di kartu stok`. Disediakan perintah pengecekan konsistensi (`npm run check:stock`).

### 5.8 Master Anggota
- **F-AGT-01** Field: no. anggota (unik), nama, status kepegawaian (opsional, contoh: ASN, P3K, Paruh Waktu), no. HP (opsional), status aktif/nonaktif, tanggal bergabung.
- **F-AGT-02** CRUD anggota; anggota yang punya riwayat voucher/transaksi tidak bisa dihapus, hanya dinonaktifkan.
- **F-AGT-03** Cari anggota berdasarkan nama atau no. anggota (di POS: autocomplete).

### 5.9 Supplier, Kategori, Satuan
- CRUD sederhana (nama, kontak opsional). Tidak bisa dihapus jika sudah dipakai.

### 5.10 Laporan
Semua laporan punya filter periode (hari ini, kemarin, minggu ini, bulan ini, custom), bisa **dicetak** dan **diekspor ke Excel (.xlsx)**.

| Kode | Laporan | Isi |
|---|---|---|
| L-01 | Ringkasan penjualan | Jumlah transaksi, penjualan kotor, rata-rata per transaksi, per hari (grafik) |
| L-02 | Laba kotor | Penjualan − HPP = laba kotor, margin %; per hari / per bulan |
| L-03 | Penjualan per barang | Qty terjual, omzet, HPP, laba per barang; urutan terlaris/paling untung |
| L-04 | Penjualan per kategori | Omzet & laba per kategori |
| L-05 | Per metode pembayaran | Total Tunai, QRIS/Transfer, Voucher (efektif) |
| L-06 | Voucher | Voucher terbit, terpakai (nilai efektif), **hangus karena sisa (V-06)**, kedaluwarsa, aktif; per anggota & per periode. Dipakai untuk **rekonsiliasi dengan koperasi** (koperasi membayar nilai voucher ke toko). |
| L-07 | Rekap kasir | Per kasir per hari: jumlah transaksi, tunai yang harus disetor, QRIS, voucher |
| L-08 | Pembelian | Per periode & per supplier |
| L-09 | Stok & nilai persediaan | Stok × HPP per barang dan total |
| L-10 | Stok menipis / habis | Barang dengan stok ≤ stok minimum |
| L-11 | Mutasi & selisih opname | Penyesuaian dan hasil opname beserta nilainya |
| L-12 | Transaksi void | Daftar void, alasan, user |

**Definisi angka (wajib konsisten di semua laporan):**
- **Penjualan (omzet)** = Σ (harga jual × qty) dari transaksi berstatus `SELESAI`.
- **HPP terjual** = Σ (HPP snapshot × qty).
- **Laba kotor** = Penjualan − HPP terjual.
- **Voucher efektif** = min(nilai voucher, total belanja). Bagian ini termasuk penjualan (dibayar koperasi).
- **Voucher hangus (sisa)** = nilai voucher − voucher efektif. **Tidak** dihitung sebagai penjualan; ditampilkan terpisah di L-06.
- Penjualan = Tunai bersih (setelah kembalian) + QRIS/Transfer + Voucher efektif. Persamaan ini harus selalu seimbang.

### 5.11 Dashboard
- Hari ini: omzet, jumlah transaksi, laba kotor (Admin saja), voucher terpakai.
- Grafik penjualan 30 hari terakhir.
- 10 barang terlaris bulan ini.
- Peringatan: stok menipis/habis, voucher akan kedaluwarsa dalam 30 hari.

### 5.12 Struk & Perangkat
- **Printer thermal** 58 mm atau 80 mm (pilihan di pengaturan), dicetak lewat dialog print browser dengan CSS khusus. Untuk cetak tanpa dialog, Chrome dijalankan dengan `--kiosk-printing`.
- **Isi struk:** nama toko, alamat, no. transaksi, tanggal-jam, kasir, nama anggota (jika ada), daftar item (nama, qty × harga, subtotal), total, voucher dipakai (jumlah lembar & nilai), voucher hangus (jika ada), bayar tunai/QRIS, kembalian, sisa voucher aktif anggota, footer ucapan (bisa diatur).
- **Scanner barcode** mode keyboard (USB HID): input berakhiran Enter langsung menambahkan barang. Jika barcode tidak ditemukan, muncul pesan dan bunyi peringatan.

### 5.13 Pengaturan
Nama & alamat toko, footer struk, lebar kertas, nominal voucher, periode mulai voucher, izinkan stok minus (default OFF), manajemen user.

### 5.14 Audit Log
Catat aksi penting: login, ubah harga, void, batal pembelian, penyesuaian/opname stok, terbit voucher manual, ubah anggota, ubah pengaturan. Isi log: user, waktu, aksi, data sebelum/sesudah (JSON).

### 5.15 Backup
- Backup otomatis harian (`mysqldump`) ke folder lokal, simpan 30 file terakhir.
- Tombol "Backup sekarang" dan petunjuk restore di README.

## 6. Kebutuhan Non-Fungsional

| Aspek | Target |
|---|---|
| Performa | Scan barcode sampai item tampil < 300 ms; simpan transaksi < 1 detik |
| Ringan | Jalan di PC kasir RAM 4 GB, Windows 10/11; tanpa build frontend yang berat |
| Ketersediaan | Berjalan di jaringan lokal (LAN) tanpa internet |
| Akurasi | Semua nilai uang disimpan sebagai bilangan bulat Rupiah (`BIGINT`); HPP `DECIMAL(15,2)`; tidak memakai float |
| Zona waktu | `Asia/Jakarta` (WIB) di aplikasi & MySQL |
| Keamanan | Password bcrypt, session httpOnly cookie, proteksi CSRF, query parameterized (anti SQL injection), validasi input di server |
| Integritas | Foreign key, constraint UNIQUE, DB transaction untuk semua operasi stok/uang |
| Browser | Google Chrome / Microsoft Edge terbaru |
| Bahasa | Antarmuka Bahasa Indonesia, format `Rp 12.500`, tanggal `30/11/2026` |

## 7. Arsitektur & Teknologi

```
[PC Kasir - Chrome] ──LAN──┐
[PC Admin - Chrome] ──LAN──┼──> [Server Node.js (Express)] ──> [MySQL 8]
[Printer thermal, Scanner] ┘         └ node-cron (voucher, kedaluwarsa, backup)
```

| Komponen | Pilihan |
|---|---|
| Runtime | Node.js 20 LTS |
| Web framework | Express 4 |
| View | EJS (server-rendered) + Alpine.js untuk interaksi POS (tanpa proses build) |
| CSS | Design system sendiri (font Inter, ikon Lucide) — semua aset lokal, tanpa CDN |
| Database | MySQL 8, driver `mysql2/promise` |
| Migrasi | File SQL berurutan + runner sederhana (`npm run migrate`) |
| Auth | `express-session` + `express-mysql-session`, `bcrypt` |
| Validasi | Validator internal di server |
| Scheduler | `node-cron` |
| Excel | `exceljs` (import data awal & export laporan) |
| Proses | `pm2` agar server menyala otomatis saat PC hidup |

**Struktur folder (rencana):**
```
src/
  config/  db/migrations/  db/seeds/  middleware/
  modules/{auth,products,prices,pos,vouchers,purchases,stock,members,reports,settings}/
  jobs/  views/  public/
scripts/ (import-excel, backup, check-stock)
```

## 8. Desain Database (Ringkas)

| Tabel | Kolom utama |
|---|---|
| `users` | id, name, username (UQ), password_hash, role (ADMIN/KASIR), is_active, must_change_password |
| `members` | id, member_no (UQ), name, employment_status, phone, is_active, joined_at |
| `categories`, `units`, `suppliers` | id, name (UQ), … |
| `products` | id, sku (UQ), name (UQ), category_id, unit_id, cost_price DECIMAL(15,2), sell_price BIGINT, stock INT, min_stock INT, is_active |
| `product_barcodes` | id, product_id, barcode (UQ) |
| `price_histories` | id, product_id, field (COST/SELL), old_value, new_value, user_id, reason, created_at |
| `sales` | id, invoice_no (UQ), member_id NULL, user_id, status (SELESAI/VOID), subtotal, voucher_count, voucher_face_value, voucher_applied, voucher_forfeited, pay_method (TUNAI/QRIS/NONE), amount_due, amount_paid, change_amount, payment_ref, void_reason, voided_by, voided_at, created_at |
| `sale_items` | id, sale_id, product_id, product_name, qty, sell_price, cost_price, subtotal |
| `vouchers` | id, code (UQ), member_id, period CHAR(7) 'YYYY-MM', face_value, issued_at, expires_at, status (AKTIF/TERPAKAI/KEDALUWARSA), sale_id NULL, used_at; **UQ(member_id, period)** |
| `purchases` | id, purchase_no (UQ), supplier_id NULL, supplier_invoice, purchase_date, total, status (SELESAI/BATAL), user_id, cancel_reason |
| `purchase_items` | id, purchase_id, product_id, qty, cost_price, subtotal |
| `stock_movements` | id, product_id, type, ref_table, ref_id, qty_in, qty_out, balance_after, cost_price, note, user_id, created_at |
| `stock_opnames` / `stock_opname_items` | header & detail: system_qty, physical_qty, diff_qty, cost_price |
| `settings` | key (PK), value |
| `audit_logs` | id, user_id, action, entity, entity_id, before_json, after_json, created_at |

Constraint penting: `CHECK (stock >= 0)` (dilonggarkan jika setting stok minus ON), `CHECK (sell_price > 0)`, `CHECK (qty > 0)` di item.

## 9. Migrasi Data Awal

### 9.1 Barang — `JUMLAH BARANG DITOKO new lagi.xlsx`
- Isi: **211 barang**, kolom (tanpa header): Nama, Harga Beli, Harga Jual, Stok.
- Total stok 867 unit, **50 barang stok 0**, nilai persediaan ± Rp4,96 juta.
- Pemetaan: Nama → `name`, kol. 2 → `cost_price`, kol. 3 → `sell_price`, kol. 4 → stok awal (dicatat di kartu stok sebagai `AWAL`). SKU dibuat otomatis, kategori "Umum", satuan "PCS", barcode kosong (diisi bertahap lewat F-BRG-04).
- Hasil pengecekan: tidak ada nama ganda, tidak ada harga jual ≤ harga beli; markup 5,8%–170% dari harga beli.

### 9.2 Anggota — `DAFTAR ANGGOTA - JUMLAH RP HAPUS SAJA.xlsx`
- Isi: **162 anggota** (sheet "Sheet1", data berupa blok-blok berulang dengan header "No | Nama | … | voucer …"). Yang diimpor hanya **No** dan **Nama**. Kolom simpanan/pinjaman **tidak diimpor** (di luar lingkup).
- Akhiran nama seperti `/ASN`, `/p3k`, `/paruh waktu` dipisahkan ke kolom `employment_status`, dan nama dirapikan (trim).
- Hasil pengecekan: tidak ada nama ganda; no. anggota unik.

### 9.3 Temuan Data yang Perlu Dikonfirmasi ⚠️
| No | Temuan | Usulan |
|---|---|---|
| D-1 | **WALLS PL CHVNL 90 ML** harga beli tercatat **3,987** (hampir pasti maksudnya Rp3.987; harga jual Rp5.000) | Impor sebagai **Rp3.987** |
| D-2 | Anggota **SUTARTI, GIZI** bernomor **865**, sedangkan nomor **136 tidak ada** (kemungkinan salah ketik) | Impor sebagai **no. 136** |
| D-3 | Data barang belum punya barcode, kategori, dan satuan | Diisi bertahap setelah sistem jalan |
| D-4 | Stok di Excel mungkin berbeda dengan fisik | Lakukan **stok opname** di hari pertama sistem dipakai |

Script import menampilkan laporan (jumlah berhasil, dilewati, peringatan) dan bisa dijalankan ulang di database kosong (`npm run import:initial`).

## 10. Kriteria Penerimaan & Skenario Uji Utama

| ID | Skenario | Hasil yang diharapkan |
|---|---|---|
| T-01 | Jual 2 barang tunai, bayar lebih | Stok berkurang, kembalian benar, struk tercetak, kartu stok tercatat |
| T-02 | Jual qty > stok | Ditolak, tidak ada data tersimpan |
| T-03 | Anggota punya 3 voucher, belanja Rp35.000, pakai 1 | Default: ditolak (minimal Rp50.000). Jika opsi hangus aktif: konfirmasi hangus Rp15.000, voucher terlama → TERPAKAI |
| T-04 | Belanja Rp80.000, pilih 2 voucher | Ditolak (maks. 1); 1 voucher + Rp30.000 QRIS berhasil |
| T-05 | Belanja Rp130.000, pakai 2 voucher + tunai Rp50.000 | Kembalian Rp20.000; laporan: voucher Rp100.000 + tunai Rp30.000 = Rp130.000 |
| T-06 | Voucher kedaluwarsa kemarin | Tidak bisa dipilih di POS, status KEDALUWARSA |
| T-07 | 2 kasir memakai voucher yang sama bersamaan | Hanya 1 transaksi berhasil; yang lain gagal dengan pesan jelas |
| T-08 | Job voucher dijalankan 2× di bulan yang sama | Tidak ada voucher ganda |
| T-09 | Server mati tanggal 1, hidup tanggal 3 | Voucher bulan itu terbit saat startup |
| T-10 | Void transaksi bervoucher | Stok kembali, voucher kembali AKTIF (jika belum kedaluwarsa), hilang dari laporan penjualan |
| T-11 | Pembelian 10 pcs @Rp3.000, stok lama 10 HPP Rp2.000 | HPP baru Rp2.500, stok 20 |
| T-12 | Ubah harga jual setelah ada transaksi | Transaksi lama tetap dengan harga lama |
| T-13 | Kasir membuka URL laporan laba | Ditolak (403) |
| T-14 | Laporan bulanan | Tunai + QRIS + voucher efektif = omzet; omzet − HPP = laba |
| T-15 | `npm run check:stock` | 0 selisih antara stok barang dan kartu stok |
| T-16 | Import data awal | 211 barang & 162 anggota masuk, peringatan D-1 & D-2 tampil |

Pengujian otomatis: unit test untuk kalkulasi voucher, HPP, dan pembayaran; integration test untuk alur POS, void, dan job voucher (menggunakan database test).

## 11. Rencana Rilis

| Tahap | Isi | Estimasi |
|---|---|---|
| M1 | Setup proyek, DB, migrasi, auth & user, master barang/anggota, import Excel | 1 minggu |
| M2 | POS (tunai/QRIS), struk thermal, scanner, kartu stok | 1 minggu |
| M3 | Voucher (job terbit/kedaluwarsa, pemakaian di POS, void) | 1 minggu |
| M4 | Pembelian, HPP rata-rata, harga, penyesuaian & opname | 1 minggu |
| M5 | Laporan, dashboard, export Excel, backup, audit log, pengujian & UAT | 1 minggu |
| Go-live | Stok opname awal, pelatihan kasir (± 1 jam), berjalan paralel dengan cara lama 1 minggu | — |

## 12. Keputusan (dari pertanyaan terbuka v1.0)

| No | Keputusan |
|---|---|
| 1 | D-1: harga beli WALLS PL CHVNL 90 ML = **Rp3.987**. D-2: SUTARTI, GIZI = **no. anggota 136**. |
| 2 | Voucher pertama terbit **1 Desember 2026**. **Tidak ada** saldo voucher bulan sebelumnya. |
| 3 | Struk: **Husada Mart**, Jl. R. Ngt. Tjitrosantjoko No. 10, Gemolong, Sragen. |
| 4 | Lebar kertas default **58 mm** (bisa diubah ke 80 mm di Pengaturan). |
| 5 | Akun awal: 1 Admin + 2 contoh kasir (`kasir1`, `kasir2`); kasir asli ditambahkan sendiri oleh Admin. |
| 6 | Tampilan: elegan, profesional, ringan. Semua aset di-host lokal agar tetap jalan tanpa internet. |
| 7 | Database aplikasi: `kasir_mh` (terpisah dari database lain di server). |

## 13. Perubahan v1.2

| Area | Perubahan |
|---|---|
| Voucher | Default tanpa hangus (V-06, V-07). Opsi "izinkan sisa hangus" di Pengaturan. |
| Tampilan | Palet navy/indigo + emas; dashboard informatif (perbandingan kemarin/bulan lalu, jam ramai, komposisi pembayaran, persediaan, voucher, aktivitas). |
| Kasir | Panel **Pilihan Cepat** (Terlaris 30 hari / Semua / per kategori), tombol F3. |
| Dropdown | Semua dropdown bisa dicari (ketik untuk menyaring). |
| Cetak | Kop dokumen, info dokumen, tabel A4, tanda tangan, nomor halaman: laporan, bukti setoran kasir, nota A4, bukti penerimaan barang, berita acara opname, kartu stok, lembar stok. |
| Rekap Saya | Pilih tanggal, daftar transaksi, bukti setoran kasir untuk ditandatangani. |
| Demo | `npm run demo` — database terpisah untuk mencoba (termasuk voucher). |
| Keamanan | Header CSP & keamanan, pembatas login per IP, perbaikan open redirect, session store tanpa dependensi rentan (`npm audit`: 0). |

### Perubahan v1.3

| Area | Perubahan |
|---|---|
| Voucher | Penerbitan **manual** oleh admin (tombol di menu Voucher + pengingat di dashboard). Voucher bulan depan boleh diterbitkan mulai H-3 (diatur 0–10 hari); baru berlaku & bisa dipakai mulai tanggal 1. Tidak ada lagi penerbitan otomatis terjadwal. Menggantikan V-02 dan V-11 (bagian "otomatis"). |
| Shift kasir | **Buka shift** wajib sebelum berjualan (modal awal dihitung per pecahan). **Tutup shift**: seharusnya = modal + penjualan tunai; uang dihitung per pecahan; selisih ditampilkan, catatan wajib bila selisih; angka dibekukan. 1 shift terbuka per kasir; admin dapat menutup shift kasir. Struk tutup shift (thermal) + Laporan Tutup Shift (PDF). |
| Cetak | Semua dokumen A4 berupa **PDF dari server (pdfmake)**: 12 laporan, nota, bukti penerimaan, berita acara opname, kartu stok, lembar stok, laporan shift, rekap harian. |
| Dialog | Semua konfirmasi memakai dialog kustom (tanpa jendela bawaan browser). |
| Peluncur | Ikon Desktop "Husada Mart" (menyalakan Laragon/MySQL, migrasi, server, membuka aplikasi) dan "Matikan Husada Mart". |

## 14. Glosarium
- **HPP**: Harga Pokok Penjualan, yaitu harga beli rata-rata per unit.
- **Laba kotor**: penjualan dikurangi HPP (belum dikurangi biaya operasional).
- **Voucher efektif**: bagian nilai voucher yang benar-benar dipakai untuk membayar belanja.
- **Voucher hangus (sisa)**: selisih nilai voucher yang melebihi total belanja.
- **Stok opname**: penghitungan stok fisik untuk mencocokkan dengan stok sistem.
- **Void**: pembatalan transaksi yang sudah tersimpan, tanpa menghapus datanya.
