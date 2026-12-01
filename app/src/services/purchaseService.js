'use strict';
const db = require('../db');
const { fail } = require('../lib/errors');
const { nextNumber } = require('../lib/sequence');
const { audit } = require('../lib/audit');
const v = require('../lib/validate');
const stock = require('./stockService');
const { setPriceTx, MAX_PRICE } = require('./productService');

/** HPP rata-rata tertimbang (moving average), dibulatkan 2 desimal. */
function movingAverage(oldStock, oldCost, qty, price) {
  if (oldStock <= 0) return round2(price);
  return round2((oldStock * oldCost + qty * price) / (oldStock + qty));
}
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * input: { purchaseDate, supplierId?, supplierInvoice?, notes?, items:[{productId, qty, costPrice, newSellPrice?}] }
 */
async function create(input, user) {
  const purchaseDate = v.date(input.purchaseDate, 'Tanggal pembelian');
  const supplierId = input.supplierId ? v.int(input.supplierId, 'Supplier', { min: 1 }) : null;
  const supplierInvoice = v.str(input.supplierInvoice, 'No. faktur', { required: false, max: 60 });
  const notes = v.str(input.notes, 'Catatan', { required: false });
  const items = [];
  const seen = new Set();
  for (const it of input.items || []) {
    const productId = v.int(it.productId, 'Barang', { min: 1 });
    if (seen.has(productId)) fail('Ada barang yang diinput lebih dari sekali. Gabungkan jumlahnya dalam satu baris.');
    seen.add(productId);
    items.push({
      productId,
      qty: v.int(it.qty, 'Jumlah beli', { min: 1, max: 1000000 }),
      cost: v.int(it.costPrice, 'Harga beli', { min: 0, max: MAX_PRICE }),
      newSell: it.newSellPrice === '' || it.newSellPrice == null ? null : v.int(it.newSellPrice, 'Harga jual baru', { min: 1, max: MAX_PRICE }),
    });
  }
  if (!items.length) fail('Tambahkan minimal satu barang.');

  return db.tx(async (t) => {
    if (supplierId && !(await t.one('SELECT id FROM suppliers WHERE id = ?', [supplierId]))) fail('Supplier tidak ditemukan.');
    const products = await stock.lockProducts(t, items.map((i) => i.productId));
    const no = await nextNumber(t, 'PB');
    const total = items.reduce((s, i) => s + i.qty * i.cost, 0);
    const res = await t.query(
      'INSERT INTO purchases (purchase_no, supplier_id, supplier_invoice, purchase_date, total, notes, user_id) VALUES (?,?,?,?,?,?,?)',
      [no, supplierId, supplierInvoice, purchaseDate, total, notes, user.id]
    );
    for (const it of items) {
      const p = products.get(it.productId);
      if (!p) fail('Ada barang yang tidak ditemukan.', 404);
      await t.query('INSERT INTO purchase_items (purchase_id, product_id, qty, cost_price, subtotal) VALUES (?,?,?,?,?)',
        [res.insertId, p.id, it.qty, it.cost, it.qty * it.cost]);
      const newCost = movingAverage(p.stock, Number(p.cost_price), it.qty, it.cost);
      await setPriceTx(t, p, { cost: newCost, sell: it.newSell }, user, `Pembelian ${no}`);
      await stock.move(t, p, { type: 'BELI', qtyChange: it.qty, refNo: no, note: `@ ${it.cost.toLocaleString('id-ID')}`, userId: user.id });
    }
    await audit({ userId: user.id, action: 'PURCHASE_CREATE', entity: 'purchase', entityId: no, after: { total, items: items.length } }, t);
    return { id: res.insertId, purchaseNo: no, total };
  });
}

/** Batalkan pembelian: stok dikurangi, HPP dihitung mundur. */
async function cancel(id, reason, user) {
  const why = v.str(reason, 'Alasan pembatalan', { min: 3 });
  return db.tx(async (t) => {
    const pur = await t.one('SELECT * FROM purchases WHERE id = ? FOR UPDATE', [id]);
    if (!pur) fail('Pembelian tidak ditemukan.', 404);
    if (pur.status === 'BATAL') fail('Pembelian sudah dibatalkan.');
    const items = await t.query('SELECT * FROM purchase_items WHERE purchase_id = ?', [id]);
    const products = await stock.lockProducts(t, items.map((i) => i.product_id));
    for (const it of items) {
      const p = products.get(it.product_id);
      if (p.stock < it.qty) fail(`Stok "${p.name}" tinggal ${p.stock}, tidak cukup untuk membatalkan pembelian ${it.qty}.`, 409);
      const remain = p.stock - it.qty;
      let cost = Number(p.cost_price);
      if (remain > 0) {
        const back = round2((p.stock * cost - it.qty * Number(it.cost_price)) / remain);
        if (Number.isFinite(back) && back >= 0) cost = back;
      }
      await setPriceTx(t, p, { cost }, user, `Batal pembelian ${pur.purchase_no}`);
      await stock.move(t, p, { type: 'BATAL_BELI', qtyChange: -it.qty, refNo: pur.purchase_no, note: why, userId: user.id });
    }
    await t.query("UPDATE purchases SET status='BATAL', cancel_reason=?, cancelled_by=?, cancelled_at=NOW() WHERE id=?", [why, user.id, id]);
    await audit({ userId: user.id, action: 'PURCHASE_CANCEL', entity: 'purchase', entityId: pur.purchase_no, after: { reason: why } }, t);
    return { purchaseNo: pur.purchase_no };
  });
}

async function get(id) {
  const pur = await db.one(
    `SELECT p.*, s.name AS supplier_name, u.name AS user_name, cu.name AS cancelled_by_name
     FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.user_id
     LEFT JOIN users cu ON cu.id = p.cancelled_by WHERE p.id = ?`, [id]);
  if (!pur) return null;
  pur.items = await db.query(
    `SELECT pi.*, pr.sku, pr.name, un.name AS unit FROM purchase_items pi
     JOIN products pr ON pr.id = pi.product_id JOIN units un ON un.id = pr.unit_id WHERE pi.purchase_id = ? ORDER BY pi.id`, [id]);
  return pur;
}

module.exports = { create, cancel, get, movingAverage };
