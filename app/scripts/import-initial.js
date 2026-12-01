'use strict';
/**
 * Import data awal dari Excel:
 *   - Barang : "JUMLAH BARANG DITOKO new lagi.xlsx" (kolom: Nama, Harga Beli, Harga Jual, Stok)
 *   - Anggota: "DAFTAR ANGGOTA - JUMLAH RP HAPUS SAJA.xlsx" (kolom A: No, B: Nama)
 *   - Akun   : 1 admin + 2 contoh kasir
 * Pemakaian: npm run import:initial [-- --barang <file> --anggota <file>]
 * Hanya berjalan bila tabel barang & anggota masih kosong.
 */
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const db = require('../src/db');
const productService = require('../src/services/productService');

const DATA_DIR = path.join(config.root, '..');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const PRODUCT_FILE = arg('barang', path.join(DATA_DIR, 'JUMLAH BARANG DITOKO new lagi.xlsx'));
const MEMBER_FILE = arg('anggota', path.join(DATA_DIR, 'DAFTAR ANGGOTA - JUMLAH RP HAPUS SAJA.xlsx'));
const JOINED_AT = process.env.IMPORT_JOINED_AT || '2026-11-01'; // agar voucher Desember 2026 terbit untuk semua anggota awal

// Koreksi yang sudah dikonfirmasi (PRD 9.3 / 12)
const MEMBER_NO_FIX = { 865: 136 };      // D-2
const COST_FIX = { 'WALLS PL CHVNL 90 ML': 3987 }; // D-1

const DEFAULT_USERS = [
  { name: 'Administrator', username: 'admin', role: 'ADMIN', password: 'husada2026' },
  { name: 'Kasir Satu', username: 'kasir1', role: 'KASIR', password: 'kasir2026' },
  { name: 'Kasir Dua', username: 'kasir2', role: 'KASIR', password: 'kasir2026' },
];

const val = (cell) => {
  let x = cell && cell.value;
  if (x && typeof x === 'object') {
    if ('result' in x) x = x.result;
    else if ('richText' in x) x = x.richText.map((t) => t.text).join('');
    else if ('text' in x) x = x.text;
  }
  return x;
};
const warnings = [];
const warn = (m) => { warnings.push(m); };

async function readProducts() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(PRODUCT_FILE);
  const ws = wb.worksheets[0];
  const out = [];
  ws.eachRow((row, i) => {
    const name = val(row.getCell(1));
    if (name == null || String(name).trim() === '') return;
    const n = String(name).trim().toUpperCase().replace(/\s+/g, ' ');
    let cost = Number(val(row.getCell(2)));
    const sell = Number(val(row.getCell(3)));
    const stock = Number(val(row.getCell(4)) || 0);
    if (!Number.isFinite(sell) || sell <= 0) { warn(`Baris ${i} "${n}": harga jual tidak valid, DILEWATI.`); return; }
    if (COST_FIX[n] != null) { warn(`"${n}": harga beli ${cost} dikoreksi menjadi ${COST_FIX[n]} (D-1).`); cost = COST_FIX[n]; }
    if (!Number.isFinite(cost) || cost < 0) { warn(`Baris ${i} "${n}": harga beli kosong, diisi 0.`); cost = 0; }
    if (!Number.isInteger(stock) || stock < 0) { warn(`Baris ${i} "${n}": stok tidak valid (${stock}), diisi 0.`); }
    if (cost >= sell) warn(`"${n}": harga jual (${sell}) tidak di atas harga beli (${cost}).`);
    out.push({ name: n, cost: Math.round(cost), sell: Math.round(sell), stock: Number.isInteger(stock) && stock > 0 ? stock : 0 });
  });
  return out;
}

function splitStatus(raw) {
  let name = String(raw).replace(/\s+/g, ' ').trim();
  let status = null;
  const m = name.match(/^(.*?)\s*\/\s*([^/]+)$/);
  if (m) {
    name = m[1].trim();
    const s = m[2].trim().toLowerCase();
    status = s === 'asn' ? 'ASN' : s === 'p3k' ? 'P3K' : s === 'paruh waktu' ? 'Paruh Waktu' : m[2].trim();
  }
  if (name === name.toLowerCase()) name = name.toUpperCase();
  return { name, status };
}

async function readMembers() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(MEMBER_FILE);
  const ws = wb.worksheets[0];
  const out = [];
  ws.eachRow((row) => {
    const no = val(row.getCell(1));
    const name = val(row.getCell(2));
    if (typeof no !== 'number' || !Number.isInteger(no) || !name) return;
    out.push({ no, ...splitStatus(name) });
  });
  const nos = new Set(out.map((m) => m.no));
  for (const m of out) {
    const fix = MEMBER_NO_FIX[m.no];
    if (fix && !nos.has(fix)) { warn(`Anggota "${m.name}": no. ${m.no} dikoreksi menjadi ${fix} (D-2).`); m.no = fix; }
  }
  const seen = new Map();
  for (const m of out) {
    if (seen.has(m.no)) throw new Error(`No. anggota ganda: ${m.no} (${seen.get(m.no)} & ${m.name})`);
    seen.set(m.no, m.name);
  }
  return out;
}

async function main() {
  for (const f of [PRODUCT_FILE, MEMBER_FILE]) if (!fs.existsSync(f)) throw new Error(`File tidak ditemukan: ${f}`);
  const [{ p }] = await db.query('SELECT COUNT(*) AS p FROM products');
  const [{ m }] = await db.query('SELECT COUNT(*) AS m FROM members');
  if (p > 0 || m > 0) throw new Error(`Database sudah berisi ${p} barang dan ${m} anggota. Import awal hanya untuk database kosong.`);

  const products = await readProducts();
  const members = await readMembers();
  const cat = await db.one("SELECT id FROM categories WHERE name = 'Umum'");
  const unit = await db.one("SELECT id FROM units WHERE name = 'PCS'");

  const createdUsers = [];
  await db.tx(async (t) => {
    for (const u of DEFAULT_USERS) {
      if (await t.one('SELECT id FROM users WHERE username = ?', [u.username])) continue;
      await t.query('INSERT INTO users (name, username, password_hash, role, must_change_password) VALUES (?,?,?,?,1)',
        [u.name, u.username, await bcrypt.hash(u.password, 10), u.role]);
      createdUsers.push(u);
    }
    for (const x of products) {
      await productService.create({ name: x.name, categoryId: cat.id, unitId: unit.id, sellPrice: x.sell, costPrice: x.cost, initialStock: x.stock, minStock: 0 }, null, t);
    }
    for (const x of members) {
      await t.query('INSERT INTO members (member_no, name, employment_status, joined_at) VALUES (?,?,?,?)', [x.no, x.name, x.status, JOINED_AT]);
    }
  });

  const [agg] = await db.query('SELECT COUNT(*) AS n, SUM(stock) AS stok, SUM(stock * cost_price) AS nilai, SUM(stock = 0) AS kosong FROM products');
  console.log('\n=== IMPORT DATA AWAL SELESAI ===');
  console.log(`Barang  : ${agg.n} (total stok ${agg.stok}, ${agg.kosong} stok 0, nilai persediaan Rp ${Math.round(agg.nilai).toLocaleString('id-ID')})`);
  console.log(`Anggota : ${members.length}`);
  if (createdUsers.length) {
    console.log('Akun dibuat (WAJIB ganti password saat login pertama):');
    for (const u of createdUsers) console.log(`  ${u.role.padEnd(6)} ${u.username.padEnd(8)} password: ${u.password}`);
  }
  if (warnings.length) { console.log(`\nCatatan (${warnings.length}):`); warnings.forEach((w) => console.log('  - ' + w)); }
}

if (require.main === module) {
  main().then(() => db.close()).catch(async (e) => { console.error('\nImport gagal:', e.message); await db.close(); process.exit(1); });
}
module.exports = { main };
