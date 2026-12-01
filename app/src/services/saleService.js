'use strict';
const db = require('../db');
const { fail } = require('../lib/errors');
const { nextNumber } = require('../lib/sequence');
const { audit } = require('../lib/audit');
const { nowSql } = require('../lib/format');
const v = require('../lib/validate');
const settings = require('../lib/settings');
const stock = require('./stockService');
const voucherService = require('./voucherService');

const MAX_QTY = 9999;

/**
 * Simpan transaksi penjualan (atomik).
 * input: { items:[{productId, qty}], memberId?, voucherCount?, payMethod:'TUNAI'|'QRIS', amountPaid?, paymentRef?, confirmForfeit? }
 */
async function checkout(input, user) {
  // ---- validasi input ----
  const merged = new Map();
  for (const it of input.items || []) {
    const id = Number(it.productId);
    const qty = v.int(it.qty, 'Jumlah barang', { min: 1, max: MAX_QTY });
    if (!Number.isInteger(id) || id <= 0) fail('Barang tidak valid.');
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  if (!merged.size) fail('Keranjang masih kosong.');
  for (const [, q] of merged) if (q > MAX_QTY) fail(`Jumlah per barang maksimal ${MAX_QTY}.`);

  const voucherCount = v.int(input.voucherCount ?? 0, 'Jumlah voucher', { min: 0, max: 100 });
  const memberId = input.memberId ? Number(input.memberId) : null;
  if (voucherCount > 0 && !memberId) fail('Pilih anggota terlebih dahulu untuk memakai voucher.');

  return db.tx(async (t) => {
    // ---- shift kasir harus terbuka (dikunci bersama agar tidak bentrok dengan tutup shift) ----
    const shift = await t.one("SELECT id FROM shifts WHERE user_id = ? AND status = 'BUKA' FOR SHARE", [user.id]);
    if (!shift) fail('Buka shift terlebih dahulu (isi modal awal laci) sebelum mencatat penjualan.', 409, 'SHIFT_REQUIRED');

    // ---- anggota ----
    let member = null;
    if (memberId) {
      member = await t.one('SELECT id, member_no, name, is_active FROM members WHERE id = ?', [memberId]);
      if (!member) fail('Anggota tidak ditemukan.', 404);
      if (!member.is_active && voucherCount > 0) fail('Anggota nonaktif tidak dapat memakai voucher.');
    }

    // ---- barang (dikunci) ----
    const products = await stock.lockProducts(t, [...merged.keys()]);
    let subtotal = 0;
    let costCents = 0;
    const lines = [];
    for (const [id, qty] of merged) {
      const p = products.get(id);
      if (!p) fail('Ada barang yang tidak ditemukan.', 404);
      if (!p.is_active) fail(`Barang "${p.name}" sudah nonaktif.`);
      const lineTotal = Number(p.sell_price) * qty;
      subtotal += lineTotal;
      costCents += Math.round(Number(p.cost_price) * 100) * qty;
      lines.push({ p, qty, lineTotal });
    }
    if (subtotal <= 0) fail('Total belanja tidak valid.');

    // ---- voucher (dikunci, FIFO kedaluwarsa) ----
    let vouchers = [];
    if (voucherCount > 0) {
      vouchers = await t.query(
        `SELECT id, code, face_value, expires_at FROM vouchers
         WHERE member_id = ? AND status = 'AKTIF' AND issued_at <= ? AND expires_at >= ?
         ORDER BY expires_at, id LIMIT ? FOR UPDATE`,
        [member.id, nowSql(), nowSql(), voucherCount]
      );
      if (vouchers.length < voucherCount) {
        fail(`Voucher aktif anggota hanya ${vouchers.length} lembar.`, 409, 'VOUCHER_UNAVAILABLE', { available: vouchers.length });
      }
    }
    const allowForfeit = (await settings.get('voucher_allow_forfeit')) === '1';
    const calc = voucherService.applyVouchers(subtotal, vouchers.map((x) => Number(x.face_value)), allowForfeit);
    if (calc.forfeited > 0 && !input.confirmForfeit) {
      fail(`Sisa voucher ${calc.forfeited.toLocaleString('id-ID')} akan hangus. Konfirmasi diperlukan.`, 409, 'FORFEIT_CONFIRM', { forfeited: calc.forfeited });
    }

    // ---- pembayaran ----
    let payMethod = 'NONE';
    let amountPaid = 0;
    let change = 0;
    let paymentRef = null;
    if (calc.due > 0) {
      payMethod = v.oneOf(input.payMethod, 'Metode pembayaran', ['TUNAI', 'QRIS']);
      if (payMethod === 'TUNAI') {
        amountPaid = v.int(input.amountPaid, 'Uang diterima', { min: 0, max: 1000000000 });
        if (amountPaid < calc.due) fail(`Uang diterima kurang ${(calc.due - amountPaid).toLocaleString('id-ID')}.`);
        change = amountPaid - calc.due;
      } else {
        amountPaid = calc.due;
        paymentRef = v.str(input.paymentRef, 'No. referensi', { required: false, max: 100 });
      }
    }

    // ---- simpan ----
    const invoiceNo = await nextNumber(t, 'INV');
    const res = await t.query(
      `INSERT INTO sales (invoice_no, member_id, user_id, shift_id, subtotal, cost_total, voucher_count, voucher_face_value,
         voucher_applied, voucher_forfeited, pay_method, amount_due, amount_paid, change_amount, payment_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [invoiceNo, member ? member.id : null, user.id, shift.id, subtotal, (costCents / 100).toFixed(2), vouchers.length, calc.face,
        calc.applied, calc.forfeited, payMethod, calc.due, amountPaid, change, paymentRef]
    );
    const saleId = res.insertId;
    for (const { p, qty, lineTotal } of lines) {
      await t.query(
        'INSERT INTO sale_items (sale_id, product_id, product_name, qty, sell_price, cost_price, subtotal) VALUES (?,?,?,?,?,?,?)',
        [saleId, p.id, p.name, qty, p.sell_price, p.cost_price, lineTotal]
      );
      await stock.move(t, p, { type: 'JUAL', qtyChange: -qty, refNo: invoiceNo, userId: user.id });
    }
    if (vouchers.length) {
      const upd = await t.query(
        "UPDATE vouchers SET status = 'TERPAKAI', sale_id = ?, used_at = ? WHERE id IN (?) AND status = 'AKTIF'",
        [saleId, nowSql(), vouchers.map((x) => x.id)]
      );
      if (upd.affectedRows !== vouchers.length) fail('Voucher sedang dipakai di transaksi lain. Silakan ulangi.', 409);
    }
    return { id: saleId, invoiceNo, subtotal, ...calc, payMethod, amountPaid, change };
  });
}

/** Batalkan transaksi (khusus admin). */
async function voidSale(saleId, reason, user, ip = null) {
  const why = v.str(reason, 'Alasan pembatalan', { min: 3, max: 255 });
  return db.tx(async (t) => {
    const sale = await t.one('SELECT * FROM sales WHERE id = ? FOR UPDATE', [saleId]);
    if (!sale) fail('Transaksi tidak ditemukan.', 404);
    if (sale.status === 'VOID') fail('Transaksi sudah dibatalkan sebelumnya.');
    const items = await t.query('SELECT product_id, qty FROM sale_items WHERE sale_id = ?', [saleId]);
    const products = await stock.lockProducts(t, items.map((i) => i.product_id));
    for (const it of items) {
      await stock.move(t, products.get(it.product_id), { type: 'VOID', qtyChange: it.qty, refNo: sale.invoice_no, note: `Void: ${why}`, userId: user.id });
    }
    const now = nowSql();
    await t.query(
      `UPDATE vouchers SET status = IF(expires_at >= ?, 'AKTIF', 'KEDALUWARSA'), sale_id = NULL, used_at = NULL
       WHERE sale_id = ?`,
      [now, saleId]
    );
    await t.query("UPDATE sales SET status = 'VOID', void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?", [why, user.id, now, saleId]);
    await audit({ userId: user.id, action: 'SALE_VOID', entity: 'sale', entityId: sale.invoice_no, before: { status: 'SELESAI' }, after: { status: 'VOID', reason: why }, ip }, t);
    return { invoiceNo: sale.invoice_no };
  });
}

async function getSale(id) {
  const sale = await db.one(
    `SELECT s.*, u.name AS cashier_name, m.name AS member_name, m.member_no, vu.name AS voided_by_name
     FROM sales s JOIN users u ON u.id = s.user_id
     LEFT JOIN members m ON m.id = s.member_id
     LEFT JOIN users vu ON vu.id = s.voided_by
     WHERE s.id = ?`, [id]);
  if (!sale) return null;
  sale.items = await db.query('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', [id]);
  sale.vouchers = await db.query('SELECT code, face_value, period FROM vouchers WHERE sale_id = ? ORDER BY expires_at, id', [id]);
  return sale;
}

module.exports = { checkout, voidSale, getSale, MAX_QTY };
