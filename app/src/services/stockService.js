'use strict';
const db = require('../db');
const settings = require('../lib/settings');
const { fail } = require('../lib/errors');
const { nextNumber } = require('../lib/sequence');
const { audit } = require('../lib/audit');
const v = require('../lib/validate');

const ADJ_REASONS = {
  RUSAK: 'Rusak',
  HILANG: 'Hilang',
  KEDALUWARSA: 'Kedaluwarsa',
  PEMAKAIAN_SENDIRI: 'Pemakaian sendiri',
  KOREKSI: 'Koreksi data',
  LAINNYA: 'Lainnya',
};

/** Kunci baris produk (urut id agar tidak deadlock). */
async function lockProducts(t, ids) {
  const unique = [...new Set(ids)].sort((a, b) => a - b);
  if (!unique.length) return new Map();
  const rows = await t.query(`SELECT * FROM products WHERE id IN (?) ORDER BY id FOR UPDATE`, [unique]);
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Ubah stok + catat kartu stok. product = baris yang sudah dikunci (akan dimutasi in-place).
 * qtyChange positif = masuk, negatif = keluar.
 */
async function move(t, product, { type, qtyChange, refNo = null, note = null, userId = null, allowNegative = null }) {
  if (!Number.isInteger(qtyChange) || qtyChange === 0) fail('Jumlah mutasi stok tidak valid.');
  const after = product.stock + qtyChange;
  if (after < 0) {
    const allow = allowNegative ?? (await settings.get('allow_negative_stock')) === '1';
    if (!allow) fail(`Stok "${product.name}" tidak cukup (tersedia ${product.stock}).`, 409, 'STOCK_INSUFFICIENT', { productId: product.id });
  }
  await t.query('UPDATE products SET stock = ? WHERE id = ?', [after, product.id]);
  await t.query(
    `INSERT INTO stock_movements (product_id, type, ref_no, qty_in, qty_out, balance_after, cost_price, note, user_id)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [product.id, type, refNo, Math.max(qtyChange, 0), Math.max(-qtyChange, 0), after, product.cost_price, note, userId]
  );
  product.stock = after;
  return after;
}

async function adjust({ productId, qtyChange, reason, note }, user) {
  const qty = v.int(qtyChange, 'Jumlah penyesuaian', { min: -1000000, max: 1000000 });
  if (qty === 0) fail('Jumlah penyesuaian tidak boleh 0.');
  v.oneOf(reason, 'Alasan', Object.keys(ADJ_REASONS));
  const cleanNote = v.str(note, 'Catatan', { required: reason === 'LAINNYA', max: 255 });
  return db.tx(async (t) => {
    const map = await lockProducts(t, [Number(productId)]);
    const p = map.get(Number(productId));
    if (!p) fail('Barang tidak ditemukan.', 404);
    const adjNo = await nextNumber(t, 'ADJ');
    const before = p.stock;
    await move(t, p, { type: 'PENYESUAIAN', qtyChange: qty, refNo: adjNo, note: `${ADJ_REASONS[reason]}${cleanNote ? ': ' + cleanNote : ''}`, userId: user.id });
    await t.query(
      'INSERT INTO stock_adjustments (adj_no, product_id, qty_change, cost_price, reason, note, user_id) VALUES (?,?,?,?,?,?,?)',
      [adjNo, p.id, qty, p.cost_price, reason, cleanNote, user.id]
    );
    await audit({ userId: user.id, action: 'STOCK_ADJUST', entity: 'product', entityId: p.id, before: { stock: before }, after: { stock: p.stock, reason, note: cleanNote } }, t);
    return { adjNo, stock: p.stock };
  });
}

/** Stok opname: entries [{productId, physicalQty}] — hanya baris yang diisi. */
async function opname({ entries, notes }, user) {
  const clean = [];
  const seen = new Set();
  for (const e of entries || []) {
    if (e.physicalQty === '' || e.physicalQty == null) continue;
    const id = Number(e.productId);
    if (!Number.isInteger(id) || seen.has(id)) continue;
    seen.add(id);
    clean.push({ id, physical: v.int(e.physicalQty, 'Stok fisik', { min: 0, max: 1000000 }) });
  }
  if (!clean.length) fail('Isi minimal satu stok fisik.');
  const cleanNotes = v.str(notes, 'Catatan', { required: false });
  return db.tx(async (t) => {
    const map = await lockProducts(t, clean.map((c) => c.id));
    const no = await nextNumber(t, 'SO');
    const res = await t.query('INSERT INTO stock_opnames (opname_no, notes, user_id) VALUES (?,?,?)', [no, cleanNotes, user.id]);
    let changed = 0;
    for (const c of clean) {
      const p = map.get(c.id);
      if (!p) fail('Ada barang yang tidak ditemukan.', 404);
      const diff = c.physical - p.stock;
      await t.query(
        'INSERT INTO stock_opname_items (opname_id, product_id, system_qty, physical_qty, diff_qty, cost_price) VALUES (?,?,?,?,?,?)',
        [res.insertId, p.id, p.stock, c.physical, diff, p.cost_price]
      );
      if (diff !== 0) {
        await move(t, p, { type: 'OPNAME', qtyChange: diff, refNo: no, note: 'Stok opname', userId: user.id, allowNegative: true });
        changed++;
      }
    }
    await audit({ userId: user.id, action: 'STOCK_OPNAME', entity: 'opname', entityId: no, after: { items: clean.length, changed } }, t);
    return { id: res.insertId, opnameNo: no, items: clean.length, changed };
  });
}

/** Cek konsistensi stok vs kartu stok. */
async function checkConsistency() {
  return db.query(
    `SELECT p.id, p.sku, p.name, p.stock,
            COALESCE(SUM(m.qty_in - m.qty_out), 0) AS ledger
     FROM products p LEFT JOIN stock_movements m ON m.product_id = p.id
     GROUP BY p.id HAVING p.stock <> ledger`
  );
}

module.exports = { ADJ_REASONS, lockProducts, move, adjust, opname, checkConsistency };
