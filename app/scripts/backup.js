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

/** Backup database dengan mysqldump; simpan N file terakhir. */
function runBackup() {
  fs.mkdirSync(config.backup.dir, { recursive: true });
  const file = `${config.db.database}-${stamp()}.sql`;
  const full = path.join(config.backup.dir, file);
  const args = ['-h', config.db.host, '-P', String(config.db.port), '-u', config.db.user,
    '--single-transaction', '--routines', '--default-character-set=utf8mb4', '--result-file=' + full, config.db.database];
  const env = { ...process.env };
  if (config.db.password) env.MYSQL_PWD = config.db.password;
  return new Promise((resolve, reject) => {
    const child = spawn(config.backup.mysqldump, args, { env, windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => reject(new AppError(`mysqldump tidak ditemukan (${e.message}). Atur MYSQLDUMP_PATH di file .env.`, 500)));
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
module.exports = { runBackup, listBackups };
