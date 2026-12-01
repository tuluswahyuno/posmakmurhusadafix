'use strict';
/**
 * MODE DEMO — untuk mencoba aplikasi (termasuk voucher) tanpa menyentuh data asli.
 *   npm run demo            -> buat ulang database demo lalu jalankan di http://localhost:3001
 *   npm run demo -- --keep  -> jalankan demo tanpa mereset datanya
 *
 * Database demo: <DB_NAME>_demo (terpisah dari database asli).
 * - Berisi barang & anggota yang sama dengan data awal.
 * - Voucher bulan berjalan langsung terbit untuk semua anggota.
 * - Login: admin / husada2026, kasir1 / kasir2026 (tanpa wajib ganti password).
 */
const base = process.env.DB_NAME || require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true }).parsed?.DB_NAME || 'kasir_mh';
process.env.DB_NAME = `${base}_demo`;
process.env.PORT = process.env.DEMO_PORT || '3001';
process.env.IMPORT_JOINED_AT = '2025-01-01'; // agar bisa simulasi voucher bulan-bulan sebelumnya

const mysql = require('mysql2/promise');
const config = require('../src/config');
const db = require('../src/db');
const settings = require('../src/lib/settings');
const { migrate } = require('./migrate');
const { ym } = require('../src/lib/format');

async function setup() {
  const c = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password });
  await c.query(`DROP DATABASE IF EXISTS \`${config.db.database}\``);
  await c.end();
  await migrate(config.db, { log: () => {} });
  await require('./import-initial').main();
  await db.query('UPDATE users SET must_change_password = 0');
  await settings.set({ store_name: 'Husada Mart (DEMO)', voucher_start_period: ym() });
  const n = await require('../src/services/voucherService').issueForPeriod(ym());
  console.log(`\nVoucher periode ${ym()} diterbitkan untuk ${n} anggota (demo).`);
}

(async () => {
  let keep = process.argv.includes('--keep');
  if (keep) {
    // --keep tetapi database demo belum ada (mis. PC baru) -> siapkan dulu
    const c = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password });
    const [rows] = await c.query('SHOW DATABASES LIKE ?', [config.db.database]);
    await c.end();
    if (!rows.length) keep = false;
  }
  if (!keep) {
    console.log(`Menyiapkan database demo "${config.db.database}" ...`);
    await setup();
  } else {
    await migrate(config.db, { log: () => {} }); // ikuti versi aplikasi terbaru
  }
  console.log('\n================ MODE DEMO ================');
  console.log(`Buka  : http://localhost:${config.port}`);
  console.log('Login : admin / husada2026   atau   kasir1 / kasir2026');
  console.log(`Data  : database "${config.db.database}" (data asli TIDAK tersentuh)`);
  console.log('===========================================\n');
  require('../src/server');
})().catch((e) => { console.error('Demo gagal:', e.message); process.exit(1); });
