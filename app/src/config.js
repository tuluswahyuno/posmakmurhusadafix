'use strict';
process.env.TZ = 'Asia/Jakarta';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);

module.exports = {
  port: Number(env('PORT', 3000)),
  // nama cookie dibedakan per port agar aplikasi asli (3000) & demo (3001) tidak saling menimpa login
  get sessionCookie() { return `hm.sid.${this.port}`; },
  sessionSecret: env('SESSION_SECRET', 'dev-secret-ganti'),
  isProduction: env('NODE_ENV', 'development') === 'production',
  db: {
    host: env('DB_HOST', '127.0.0.1'),
    port: Number(env('DB_PORT', 3306)),
    user: env('DB_USER', 'root'),
    password: env('DB_PASSWORD', ''),
    database: env('DB_NAME', 'kasir_mh'),
  },
  backup: {
    mysqldump: env('MYSQLDUMP_PATH', 'mysqldump'),
    dir: path.resolve(path.join(__dirname, '..'), env('BACKUP_DIR', './backups')),
    keep: Number(env('BACKUP_KEEP', 30)),
  },
  root: path.join(__dirname, '..'),
};
