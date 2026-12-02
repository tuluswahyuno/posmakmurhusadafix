'use strict';
const config = require('./config');
const cron = require('node-cron');
const db = require('./db');
const { createApp } = require('./app');
const voucherService = require('./services/voucherService');
const { runBackup } = require('../scripts/backup');
const { nowSql } = require('./lib/format');
const settings = require('./lib/settings');
const printer = require('./lib/printer');

const log = (...a) => console.log(`[${nowSql()}]`, ...a);

async function main() {
  // perbarui struktur database dulu (sebelumnya proses terpisah di peluncur -> lebih lambat)
  await require('../scripts/migrate').migrate(config.db, { log: (m) => (/menjalankan|selesai \(/i.test(m) ? log(m.trim()) : null) });
  await db.query('SELECT 1');
  if (!process.env.SESSION_SECRET || config.sessionSecret.length < 32) {
    log('PERINGATAN: SESSION_SECRET di file .env kosong/terlalu pendek. Isi dengan teks acak minimal 32 karakter.');
  }
  // Daftar voucher lama (Excel) dimuat sekali bila tabelnya masih kosong.
  await require('./services/legacyVoucherService').autoImport({ log }).catch((e) => log('Muat voucher lama gagal:', e.message));
  await require('./services/legacyVoucherService').activate({ log }).catch((e) => log('Aktivasi voucher lama gagal:', e.message));
  const app = createApp();
  app.listen(config.port, '0.0.0.0', () => {
    log(`Husada Mart berjalan di http://localhost:${config.port}`);
  });
  // Nyalakan layanan cetak struk lebih awal agar struk pertama setelah Bayar juga langsung keluar.
  if (printer.isWindows) settings.get('receipt_printer').then((p) => p && printer.warmup()).catch(() => {});

  // Voucher diterbitkan MANUAL oleh admin (menu Voucher). Server hanya menandai voucher yang lewat masa berlaku.
  const expireJob = () => voucherService.expireOld().then((n) => n && log(`${n} voucher ditandai kedaluwarsa.`)).catch((e) => log('Cek kedaluwarsa gagal:', e.message));
  await expireJob();
  cron.schedule('0 * * * *', expireJob, { timezone: 'Asia/Jakarta' });
  // Backup harian pukul 22:00
  cron.schedule('0 22 * * *', () => runBackup().then((f) => log('Backup:', f)).catch((e) => log('Backup gagal:', e.message)), { timezone: 'Asia/Jakarta' });
}

main().catch((e) => {
  console.error('Gagal menjalankan server:', e.message);
  if (e.code === 'ER_BAD_DB_ERROR' || e.code === 'ER_NO_SUCH_TABLE') console.error('Jalankan dulu: npm run migrate');
  process.exit(1);
});
