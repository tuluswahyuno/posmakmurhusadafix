'use strict';
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');

async function migrate(dbConfig = config.db, { log = console.log } = {}) {
  const admin = await mysql.createConnection({ host: dbConfig.host, port: dbConfig.port, user: dbConfig.user, password: dbConfig.password });
  const [[{ v }]] = await admin.query('SELECT VERSION() AS v');
  const major = parseInt(String(v), 10);
  if (!(major >= 8) || /mariadb/i.test(v)) {
    await admin.end();
    throw new Error(`Versi MySQL yang aktif ${v}. Aplikasi ini butuh MySQL 8.x. ` +
      'Di Laragon: klik kanan ikon Laragon > MySQL > Version > pilih mysql-8.x, lalu Stop & Start All, kemudian ulangi.');
  }
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${dbConfig.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await admin.end();

  const conn = await mysql.createConnection({ ...dbConfig, multipleStatements: true, timezone: '+07:00' });
  await conn.query("SET time_zone = '+07:00'");
  await conn.query(`CREATE TABLE IF NOT EXISTS _migrations (name VARCHAR(100) PRIMARY KEY, run_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  const [doneRows] = await conn.query('SELECT name FROM _migrations');
  const done = new Set(doneRows.map((r) => r.name));
  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    log(`  menjalankan ${f} ...`);
    await conn.query(sql);
    await conn.query('INSERT INTO _migrations (name) VALUES (?)', [f]);
    count++;
  }
  await conn.end();
  log(count ? `Migrasi selesai (${count} file).` : 'Database sudah versi terbaru.');
}

if (require.main === module) {
  migrate().catch((e) => { console.error('Migrasi gagal:', e.message); process.exit(1); });
}
module.exports = { migrate };
