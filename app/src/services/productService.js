'use strict';
const db = require('../db');
const { fail } = require('../lib/errors');
const { audit } = require('../lib/audit');
const v = require('../lib/validate');

const MAX_PRICE = 100000000;

async function nextSku(t) {
  const row = await t.one("SELECT MAX(CAST(SUBSTRING(sku, 4) AS UNSIGNED)) AS n FROM products WHERE sku LIKE 'BRG%' FOR UPDATE");
  return 'BRG' + String((row.n || 0) + 1).padStart(5, '0');
}

function cleanBarcodes(raw) {
  const list = (Array.isArray(raw) ? raw : String(raw || '').split(/[\n,;]+/))
    .map((b) => String(b).trim()).filter(Boolean);
  for (const b of list) {
    if (b.length > 64) fail('Barcode maksimal 64 karakter.');
    if (!/^[\x21-\x7E]+$/.test(b)) fail(`Barcode "${b}" mengandung karakter tidak valid.`);
  }
  if (new Set(list).size !== list.length) fail('Ada barcode yang ditulis dua kali.');
  return list;
}

async function assertBarcodesFree(t, codes, productId = null) {
  if (!codes.length) return;
  const rows = await t.query(
    'SELECT b.barcode, p.name FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.barcode IN (?) AND b.product_id <> ?',
    [codes, productId || 0]
  );
  if (rows.length) fail(`Barcode ${rows[0].barcode} sudah dipakai oleh "${rows[0].name}".`, 409);
}

async function assertNameFree(t, name, productId = null) {
  const row = await t.one('SELECT id FROM products WHERE name = ? AND id <> ?', [name, productId || 0]);
  if (row) fail(`Nama barang "${name}" sudah ada.`, 409);
}

function parseCommon(input) {
  return {
    name: v.str(input.name, 'Nama barang', { max: 100 }).toUpperCase().replace(/\s+/g, ' '),
    categoryId: v.int(input.categoryId, 'Kategori', { min: 1 }),
    unitId: v.int(input.unitId, 'Satuan', { min: 1 }),
    sellPrice: v.int(input.sellPrice, 'Harga jual', { min: 1, max: MAX_PRICE }),
    minStock: input.minStock === undefined || input.minStock === null || String(input.minStock).trim() === '' ? 0 : v.int(input.minStock, 'Stok minimum', { min: 0, max: 1000000 }),
    barcodes: cleanBarcodes(input.barcodes),
  };
}

/**
 * Barang baru. initialStock & costPrice opsional (stok awal dicatat sebagai AWAL).
 */
async function create(input, user, t0 = null) {
  const d = parseCommon(input);
  const blank = (x) => x === undefined || x === null || String(x).trim() === '';
  const cost = blank(input.costPrice) ? 0 : v.int(input.costPrice, 'Harga beli', { min: 0, max: MAX_PRICE });
  const initialStock = blank(input.initialStock) ? 0 : v.int(input.initialStock, 'Stok awal', { min: 0, max: 1000000 });
  const run = async (t) => {
    await assertNameFree(t, d.name);
    await assertBarcodesFree(t, d.barcodes);
    const sku = await nextSku(t);
    const res = await t.query(
      'INSERT INTO products (sku, name, category_id, unit_id, cost_price, sell_price, stock, min_stock) VALUES (?,?,?,?,?,?,?,?)',
      [sku, d.name, d.categoryId, d.unitId, cost, d.sellPrice, initialStock, d.minStock]
    );
    const id = res.insertId;
    for (const b of d.barcodes) await t.query('INSERT INTO product_barcodes (product_id, barcode) VALUES (?,?)', [id, b]);
    if (initialStock > 0) {
      await t.query(
        "INSERT INTO stock_movements (product_id, type, ref_no, qty_in, qty_out, balance_after, cost_price, note, user_id) VALUES (?, 'AWAL', ?, ?, 0, ?, ?, 'Stok awal', ?)",
        [id, sku, initialStock, initialStock, cost, user ? user.id : null]
      );
    }
    await audit({ userId: user ? user.id : null, action: 'PRODUCT_CREATE', entity: 'product', entityId: id, after: { sku, ...d, cost, initialStock } }, t);
    return { id, sku };
  };
  return t0 ? run(t0) : db.tx(run);
}

/** Ubah data barang (tanpa stok; harga jual & beli lewat setPrices). */
async function update(id, input, user) {
  const d = parseCommon(input);
  const isActive = v.bool(input.isActive) ? 1 : 0;
  return db.tx(async (t) => {
    const before = await t.one('SELECT * FROM products WHERE id = ? FOR UPDATE', [id]);
    if (!before) fail('Barang tidak ditemukan.', 404);
    await assertNameFree(t, d.name, id);
    await assertBarcodesFree(t, d.barcodes, id);
    await t.query('UPDATE products SET name=?, category_id=?, unit_id=?, min_stock=?, is_active=? WHERE id=?',
      [d.name, d.categoryId, d.unitId, d.minStock, isActive, id]);
    await t.query('DELETE FROM product_barcodes WHERE product_id = ?', [id]);
    for (const b of d.barcodes) await t.query('INSERT INTO product_barcodes (product_id, barcode) VALUES (?,?)', [id, b]);
    if (Number(before.sell_price) !== d.sellPrice) {
      await setPriceTx(t, before, { sell: d.sellPrice }, user, 'Ubah data barang');
    }
    await audit({ userId: user.id, action: 'PRODUCT_UPDATE', entity: 'product', entityId: id,
      before: { name: before.name, category_id: before.category_id, unit_id: before.unit_id, min_stock: before.min_stock, is_active: before.is_active },
      after: { name: d.name, category_id: d.categoryId, unit_id: d.unitId, min_stock: d.minStock, is_active: isActive, barcodes: d.barcodes } }, t);
  });
}

/** Ubah harga pada baris yang sudah dikunci; catat riwayat. */
async function setPriceTx(t, product, { sell, cost }, user, reason = null) {
  const changes = [];
  if (sell != null && Number(product.sell_price) !== sell) {
    if (!(sell >= 1 && sell <= MAX_PRICE)) fail('Harga jual tidak valid.');
    changes.push(['SELL', Number(product.sell_price), sell]);
    product.sell_price = sell;
  }
  if (cost != null && Math.abs(Number(product.cost_price) - cost) >= 0.005) {
    if (!(cost >= 0 && cost <= MAX_PRICE)) fail('Harga beli tidak valid.');
    changes.push(['COST', Number(product.cost_price), cost]);
    product.cost_price = cost;
  }
  if (!changes.length) return false;
  await t.query('UPDATE products SET sell_price = ?, cost_price = ? WHERE id = ?', [product.sell_price, product.cost_price, product.id]);
  for (const [field, oldV, newV] of changes) {
    await t.query('INSERT INTO price_histories (product_id, field, old_value, new_value, reason, user_id) VALUES (?,?,?,?,?,?)',
      [product.id, field, oldV, newV, reason, user ? user.id : null]);
  }
  return true;
}

/** Ubah harga massal: rows [{id, sellPrice, costPrice}] */
async function setPrices(rows, user, reason) {
  const why = v.str(reason, 'Alasan', { required: false });
  const parsed = rows.map((r) => ({
    id: v.int(r.id, 'ID barang', { min: 1 }),
    sell: r.sellPrice === undefined ? null : v.int(r.sellPrice, 'Harga jual', { min: 1, max: MAX_PRICE }),
    cost: r.costPrice === undefined ? null : v.int(r.costPrice, 'Harga beli', { min: 0, max: MAX_PRICE }),
  }));
  if (!parsed.length) fail('Tidak ada perubahan harga.');
  return db.tx(async (t) => {
    const ids = [...new Set(parsed.map((p) => p.id))].sort((a, b) => a - b);
    const locked = await t.query('SELECT * FROM products WHERE id IN (?) ORDER BY id FOR UPDATE', [ids]);
    const map = new Map(locked.map((p) => [p.id, p]));
    let changed = 0;
    for (const r of parsed) {
      const p = map.get(r.id);
      if (!p) fail('Ada barang yang tidak ditemukan.', 404);
      if (await setPriceTx(t, p, r, user, why || 'Ubah harga')) changed++;
    }
    if (changed) await audit({ userId: user.id, action: 'PRICE_UPDATE', entity: 'product', entityId: ids.join(',').slice(0, 50), after: { changed, reason: why } }, t);
    return changed;
  });
}

async function remove(id, user) {
  return db.tx(async (t) => {
    const p = await t.one('SELECT * FROM products WHERE id = ? FOR UPDATE', [id]);
    if (!p) fail('Barang tidak ditemukan.', 404);
    const used = await t.one(`SELECT
      (SELECT COUNT(*) FROM sale_items WHERE product_id = ?) + (SELECT COUNT(*) FROM purchase_items WHERE product_id = ?)
      + (SELECT COUNT(*) FROM stock_movements WHERE product_id = ? AND type <> 'AWAL') AS n`, [id, id, id]);
    if (used.n > 0) fail('Barang sudah pernah bertransaksi sehingga tidak bisa dihapus. Nonaktifkan saja.', 409);
    await t.query('DELETE FROM stock_movements WHERE product_id = ?', [id]);
    await t.query('DELETE FROM price_histories WHERE product_id = ?', [id]);
    await t.query('DELETE FROM products WHERE id = ?', [id]);
    await audit({ userId: user.id, action: 'PRODUCT_DELETE', entity: 'product', entityId: id, before: { sku: p.sku, name: p.name } }, t);
  });
}

/** Cari barang untuk POS / pembelian. */
async function search(q, { limit = 20, activeOnly = true } = {}) {
  const term = String(q || '').trim();
  if (!term) return [];
  const exact = await db.query(
    `SELECT p.id, p.sku, p.name, p.sell_price, p.cost_price, p.stock, u.name AS unit
     FROM product_barcodes b JOIN products p ON p.id = b.product_id JOIN units u ON u.id = p.unit_id
     WHERE b.barcode = ? ${activeOnly ? 'AND p.is_active = 1' : ''}`, [term]);
  if (exact.length) return exact.map((r) => ({ ...r, exact: true }));
  const like = `%${term.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
  return db.query(
    `SELECT p.id, p.sku, p.name, p.sell_price, p.cost_price, p.stock, u.name AS unit, (p.sku = ?) AS exact
     FROM products p JOIN units u ON u.id = p.unit_id
     WHERE (p.name LIKE ? OR p.sku = ?) ${activeOnly ? 'AND p.is_active = 1' : ''}
     ORDER BY (p.sku = ?) DESC, (p.name LIKE ?) DESC, p.name LIMIT ?`,
    [term, like, term, term, `${term}%`, limit]
  );
}

module.exports = { create, update, setPrices, setPriceTx, remove, search, cleanBarcodes, MAX_PRICE };
