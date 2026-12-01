'use strict';
/**
 * Backup database TANPA program luar (mysqldump): file .sql dibuat langsung
 * oleh aplikasi lewat koneksi MySQL yang sama dengan kasir.
 * Hasilnya bisa dipulihkan dengan HeidiSQL / phpMyAdmin / `mysql nama_db < file.sql`.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const { AppError } = require('../src/lib/errors');

// Tabel yang hanya disimpan strukturnya (isinya data sementara: sesi login)
const SKIP_DATA = new Set(['sessions']);
const CHUNK = 1000;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Waktu backup dari nama file (nama_db-YYYYMMDD-HHMMSS.sql); cadangan: waktu file. */
function timeOf(name, mtime) {
  const m = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.sql$/.exec(name);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : mtime;
}

function listBackups() {
  if (!fs.existsSync(config.backup.dir)) return [];
  return fs.readdirSync(config.backup.dir)
    // hanya backup database ini (folder dipakai bersama aplikasi asli & demo)
    .filter((f) => f.endsWith('.sql') && f.startsWith(config.db.database + '-') && /^\d{8}-\d{6}\.sql$/.test(f.slice(config.db.database.length + 1)))
    .map((f) => {
      const st = fs.statSync(path.join(config.backup.dir, f));
      return { name: f, size: st.size, time: timeOf(f, st.mtime) };
    })
    .sort((a, b) => b.time - a.time);
}

/** Path aman ke file backup (hanya nama file .sql di folder backup). */
function backupPath(name) {
  if (!/^[\w.-]+\.sql$/.test(String(name))) return null;
  const full = path.join(config.backup.dir, name);
  return fs.existsSync(full) ? full : null;
}

const ident = (s) => '`' + String(s).replace(/`/g, '``') + '`';

/** Tulis dump database ke file. Mengembalikan jumlah tabel & baris. */
async function dumpTo(file) {
  const conn = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password,
    database: config.db.database, charset: 'utf8mb4', dateStrings: true,
    // semua nilai diambil sebagai teks apa adanya (angka, desimal, JSON, tanggal) -> tidak ada pembulatan
    typeCast: (field) => field.string('utf8'),
  });
  const out = fs.createWriteStream(file, { encoding: 'utf8' });
  let writeErr = null;
  out.on('error', (e) => { writeErr = e; });
  const write = (s) => {
    if (writeErr) return Promise.reject(writeErr);
    return out.write(s) ? Promise.resolve() : new Promise((res) => out.once('drain', res));
  };
  let tables = 0; let rows = 0;
  try {
    await conn.query("SET SESSION time_zone = '+07:00'");
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');   // data konsisten walau kasir sedang transaksi
    const [[ver]] = await conn.query('SELECT VERSION() AS v');
    await write(`-- Backup Husada Mart\n-- Database : ${config.db.database}\n-- Waktu    : ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB\n-- MySQL    : ${ver.v}\n\n`);
    await write("SET NAMES utf8mb4;\nSET time_zone = '+07:00';\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\nSET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n");

    const [list] = await conn.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
    for (const { t } of list) {
      tables++;
      const [[create]] = await conn.query(`SHOW CREATE TABLE ${ident(t)}`);
      await write(`-- ----------------------------------------\n-- Tabel ${t}\n-- ----------------------------------------\nDROP TABLE IF EXISTS ${ident(t)};\n${create['Create Table']};\n\n`);
      if (SKIP_DATA.has(t)) continue;

      // kolom hasil hitungan (GENERATED) tidak boleh diisi saat dipulihkan
      const [cols] = await conn.query(
        "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND EXTRA NOT LIKE '%VIRTUAL GENERATED%' AND EXTRA NOT LIKE '%STORED GENERATED%' ORDER BY ORDINAL_POSITION", [t]);
      const [pk] = await conn.query(
        "SELECT COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION", [t]);
      const colList = cols.map((x) => ident(x.c)).join(', ');
      const order = pk.length ? ` ORDER BY ${pk.map((x) => ident(x.c)).join(', ')}` : '';
      for (let off = 0; ; off += CHUNK) {
        const [data] = await conn.query({ sql: `SELECT ${colList} FROM ${ident(t)}${order} LIMIT ${CHUNK} OFFSET ${off}`, rowsAsArray: true });
        if (!data.length) break;
        rows += data.length;
        const values = data.map((r) => '(' + r.map((v) => (v === null ? 'NULL' : conn.escape(v))).join(',') + ')');
        await write(`INSERT INTO ${ident(t)} (${colList}) VALUES\n${values.join(',\n')};\n`);
        if (data.length < CHUNK) break;
      }
      await write('\n');
    }
    await write('SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n-- Selesai\n');
    await conn.query('COMMIT');
  } finally {
    await conn.end().catch(() => {});
    await new Promise((res) => out.end(res));
  }
  if (writeErr) throw writeErr;
  return { tables, rows };
}

/** Backup database; simpan N file terakhir. Mengembalikan nama file. */
async function runBackup() {
  const dir = config.backup.dir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {
    throw new AppError(`Folder backup tidak bisa dibuat (${dir}): ${e.message}`, 500);
  }
  const file = `${config.db.database}-${stamp()}.sql`;
  const full = path.join(dir, file);
  const tmp = full + '.tmp';
  try {
    const r = await dumpTo(tmp);
    if (!r.tables) throw new Error('database kosong (tidak ada tabel)');
    fs.renameSync(tmp, full);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) { /* abaikan */ }
    throw new AppError(`Backup gagal: ${e.code === 'EACCES' || e.code === 'EPERM' ? `tidak punya izin menulis ke folder ${dir}` : e.message}`, 500);
  }
  for (const old of listBackups().slice(config.backup.keep)) {
    try { fs.unlinkSync(path.join(dir, old.name)); } catch (_) { /* abaikan */ }
  }
  return file;
}

if (require.main === module) {
  runBackup().then((f) => console.log('Backup tersimpan:', path.join(config.backup.dir, f)))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
module.exports = { runBackup, listBackups, backupPath, dumpTo };
