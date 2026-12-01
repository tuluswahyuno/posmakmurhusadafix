'use strict';
const db = require('../db');

const DEFAULTS = {
  store_name: 'Husada Mart',
  store_address: '',
  store_phone: '',
  receipt_footer: 'Terima kasih',
  paper_width: '80',
  voucher_value: '50000',
  voucher_start_period: '2026-12',
  allow_negative_stock: '0',
  voucher_allow_forfeit: '0',
  voucher_early_days: '3',
  receipt_printer: '',
};
let cache = null;

async function all() {
  if (!cache) {
    const rows = await db.query('SELECT `key`, `value` FROM settings');
    cache = { ...DEFAULTS };
    for (const r of rows) cache[r.key] = r.value;
  }
  return cache;
}
async function get(key) { return (await all())[key]; }
async function set(values) {
  for (const [k, v] of Object.entries(values)) {
    await db.query('INSERT INTO settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)', [k, String(v)]);
  }
  cache = null;
}
function clearCache() { cache = null; }
module.exports = { all, get, set, clearCache, DEFAULTS };
