'use strict';
// Semua test memakai database terpisah: <DB_NAME>_test
process.env.DB_NAME = (process.env.DB_NAME || 'kasir_mh') + '_test';
const mysql = require('mysql2/promise');
const config = require('../src/config');
const db = require('../src/db');
const settings = require('../src/lib/settings');
const { migrate } = require('../scripts/migrate');

async function resetDb() {
  const c = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password });
  await c.query(`DROP DATABASE IF EXISTS \`${config.db.database}\``);
  await c.end();
  await migrate(config.db, { log: () => {} });
  settings.clearCache();
  const admin = await db.query("INSERT INTO users (name, username, password_hash, role, must_change_password) VALUES ('Admin','admin','x','ADMIN',0)");
  const kasir = await db.query("INSERT INTO users (name, username, password_hash, role, must_change_password) VALUES ('Kasir','kasir','x','KASIR',0)");
  // kasir utama langsung buka shift agar bisa berjualan di tes
  await db.query("INSERT INTO shifts (shift_no, user_id, opening_cash) VALUES ('SH-TEST-0001', ?, 0)", [kasir.insertId]);
  return { admin: { id: admin.insertId, role: 'ADMIN' }, kasir: { id: kasir.insertId, role: 'KASIR' } };
}

let seq = 0;
async function product({ sell = 10000, cost = 7000, stock = 10, name } = {}) {
  seq += 1;
  const r = await db.query(
    "INSERT INTO products (sku, name, category_id, unit_id, cost_price, sell_price, stock) VALUES (?, ?, 1, 1, ?, ?, ?)",
    [`T${String(seq).padStart(5, '0')}`, name || `BARANG TES ${seq}`, cost, sell, stock]);
  if (stock > 0) {
    await db.query("INSERT INTO stock_movements (product_id, type, qty_in, balance_after, cost_price) VALUES (?, 'AWAL', ?, ?, ?)", [r.insertId, stock, stock, cost]);
  }
  return r.insertId;
}

async function member({ active = 1, joined = '2026-01-01' } = {}) {
  seq += 1;
  const r = await db.query('INSERT INTO members (member_no, name, is_active, joined_at) VALUES (?, ?, ?, ?)', [1000 + seq, `ANGGOTA ${seq}`, active, joined]);
  return r.insertId;
}

/** Tambah voucher langsung (untuk skenario). */
async function voucher(memberId, { period, value = 50000, expires = '2099-12-31 23:59:59', status = 'AKTIF' } = {}) {
  seq += 1;
  const p = period || `20${String(10 + (seq % 80)).padStart(2, '0')}-${String((seq % 12) + 1).padStart(2, '0')}`;
  const r = await db.query(
    "INSERT INTO vouchers (code, member_id, period, face_value, issued_at, expires_at, status) VALUES (?, ?, ?, ?, '2026-01-01 00:00:00', ?, ?)",
    [`VT-${seq}`, memberId, p, value, expires, status]);
  return r.insertId;
}

const stockOf = async (id) => (await db.one('SELECT stock FROM products WHERE id = ?', [id])).stock;

module.exports = { resetDb, product, member, voucher, stockOf, db, settings };
