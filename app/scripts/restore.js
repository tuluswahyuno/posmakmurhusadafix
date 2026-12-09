'use strict';
/**
 * Pulihkan database dari file backup .sql buatan aplikasi (scripts/backup.js).
 *   node scripts/restore.js                -> pakai backup terbaru di folder backups
 *   node scripts/restore.js <file.sql>     -> pakai file tertentu (nama di folder backups atau path lengkap)
 *   node scripts/restore.js --list         -> tampilkan daftar backup (dipakai launcher)
 * Isi database saat ini disimpan dulu ke backups/<db>-sebelum-pulih-<waktu>.sql (bila ada tabelnya),
 * lalu setelah dipulihkan struktur database diperbarui (migrasi) agar cocok dengan versi aplikasi.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const { listBackups, dumpTo } = require('./backup');
const { migrate } = require('./migrate');

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Pecah isi file backup menjadi perintah SQL. Backup aplikasi menulis setiap perintah diakhiri ';'
 * di ujung baris, dan baris baru di dalam teks selalu di-escape (\n), jadi aman dipecah per baris.
 */
function statements(sql) {
  const out = []; let cur = [];
  for (const line of sql.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!cur.length && (line.trim() === '' || line.startsWith('--'))) continue;
    cur.push(line);
    if (line.trimEnd().endsWith(';')) { out.push(cur.join('\n')); cur = []; }
  }
  if (cur.join('').trim()) out.push(cur.join('\n'));
  return out;
}

function resolveFile(arg) {
  if (!arg) {
    const latest = listBackups()[0];
    if (!latest) throw new Error(`Tidak ada file backup ${config.db.database}-*.sql di folder ${config.backup.dir}`);
    return path.join(config.backup.dir, latest.name);
  }
  const inDir = path.join(config.backup.dir, arg);
  if (fs.existsSync(inDir)) return inDir;
  if (fs.existsSync(arg)) return path.resolve(arg);
  throw new Error(`File backup tidak ditemukan: ${arg}`);
}

async function restore(file, { log = console.log } = {}) {
  const sql = fs.readFileSync(file, 'utf8');
  if (!/^-- Backup Husada Mart/m.test(sql.slice(0, 500)) && !/CREATE TABLE/i.test(sql)) {
    throw new Error('File ini bukan backup database Husada Mart.');
  }
  const list = statements(sql);
  if (!list.some((s) => /^CREATE TABLE/i.test(s))) throw new Error('File backup tidak berisi tabel apa pun.');

  // database dibuat bila belum ada (mis. setelah Laragon dipasang ulang)
  const admin = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password });
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  const [[{ n }]] = await admin.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [config.db.database]);
  await admin.end();

  // simpan dulu isi database sekarang, supaya pemulihan bisa dibatalkan
  if (n > 0) {
    fs.mkdirSync(config.backup.dir, { recursive: true });
    const safety = path.join(config.backup.dir, `${config.db.database}-sebelum-pulih-${stamp()}.sql`);
    await dumpTo(safety);
    log(`Isi database sebelumnya disimpan ke: ${safety}`);
  }

  const conn = await mysql.createConnection({ ...config.db, charset: 'utf8mb4' });
  try {
    let done = 0;
    for (const s of list) {
      await conn.query(s);
      if (++done % 50 === 0) log(`  ${done}/${list.length} perintah...`);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    await conn.end().catch(() => {});
  }
  log(`Data dipulihkan dari ${path.basename(file)} (${list.length} perintah).`);
  await migrate(config.db, { log });
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--list') {
    for (const b of listBackups()) console.log(`${b.name}|${b.size}`);
    process.exit(0);
  }
  let file;
  try { file = resolveFile(arg); } catch (e) { console.error(e.message); process.exit(1); }
  restore(file).then(() => console.log('Pemulihan selesai.'))
    .catch((e) => { console.error('Pemulihan gagal:', e.message); process.exit(1); });
}
module.exports = { restore, statements };
