'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../src/config');
const { AppError } = require('../src/lib/errors');

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function listBackups() {
  if (!fs.existsSync(config.backup.dir)) return [];
  return fs.readdirSync(config.backup.dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => ({ name: f, size: fs.statSync(path.join(config.backup.dir, f)).size }))
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

/**
 * Cari mysqldump.exe yang cocok dengan MySQL yang sedang berjalan:
 * 1) folder MySQL aktif (SELECT @@basedir) -> versi pasti sama
 * 2) MYSQLDUMP_PATH di .env (jika file-nya ada)
 * 3) folder Laragon (laragon/bin/mysql/<versi>/bin/mysqldump.exe) di drive mana pun
 * 4) 'mysqldump' dari PATH
 */
async function findMysqldump() {
  const exe = process.platform === 'win32' ? 'mysqldump.exe' : 'mysqldump';
  const tried = [];
  try {
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password });
    const [[row]] = await conn.query('SELECT @@basedir AS d');
    await conn.end();
    if (row && row.d) { const f = path.join(row.d, 'bin', exe); tried.push(f); if (fs.existsSync(f)) return { file: f, tried }; }
  } catch (_) { /* lanjut ke cara lain */ }
  const cfg = config.backup.mysqldump;
  if (cfg && /[\\/]/.test(cfg)) { tried.push(cfg); if (fs.existsSync(cfg)) return { file: cfg, tried }; }
  if (process.platform === 'win32') {
    for (const drive of 'CDEFGH') {
      const base = path.join(`${drive}:/`, 'laragon', 'bin', 'mysql');
      if (!fs.existsSync(base)) continue;
      const dirs = fs.readdirSync(base).sort().reverse();
      for (const d of dirs) { const f = path.join(base, d, 'bin', exe); if (fs.existsSync(f)) { tried.push(f); return { file: f, tried }; } }
    }
  }
  return { file: 'mysqldump', tried };
}

/** Backup database dengan mysqldump; simpan N file terakhir. */
async function runBackup() {
  fs.mkdirSync(config.backup.dir, { recursive: true });
  const dump = await findMysqldump();
  const file = `${config.db.database}-${stamp()}.sql`;
  const full = path.join(config.backup.dir, file);
  const args = ['-h', config.db.host, '-P', String(config.db.port), '-u', config.db.user,
    '--single-transaction', '--routines', '--default-character-set=utf8mb4', '--result-file=' + full, config.db.database];
  const env = { ...process.env };
  if (config.db.password) env.MYSQL_PWD = config.db.password;
  return new Promise((resolve, reject) => {
    const child = spawn(dump.file, args, { env, windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => reject(new AppError(`Program mysqldump tidak ditemukan (${e.message}). Dicari di: ${dump.tried.join('; ') || '-'}. Isi MYSQLDUMP_PATH di file app/.env dengan lokasi mysqldump.exe di folder Laragon.`, 500)));
    child.on('close', (code) => {
      if (code !== 0) {
        try { fs.unlinkSync(full); } catch (_) { /* abaikan */ }
        return reject(new AppError(`Backup gagal: ${err.trim() || 'kode ' + code}`, 500));
      }
      const all = listBackups();
      for (const old of all.slice(config.backup.keep)) fs.unlinkSync(path.join(config.backup.dir, old.name));
      resolve(file);
    });
  });
}

if (require.main === module) {
  runBackup().then((f) => console.log('Backup tersimpan:', path.join(config.backup.dir, f)))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
module.exports = { runBackup, listBackups, findMysqldump };
