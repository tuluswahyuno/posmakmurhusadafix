'use strict';
const db = require('../db');
const { fail } = require('../lib/errors');
const { nextNumber } = require('../lib/sequence');
const { audit } = require('../lib/audit');
const { nowSql } = require('../lib/format');
const v = require('../lib/validate');

/** Pecahan uang Rupiah yang dihitung di laci (kertas lalu koin). */
const DENOMS = [
  { value: 100000, label: '100.000', kind: 'kertas' },
  { value: 50000, label: '50.000', kind: 'kertas' },
  { value: 20000, label: '20.000', kind: 'kertas' },
  { value: 10000, label: '10.000', kind: 'kertas' },
  { value: 5000, label: '5.000', kind: 'kertas' },
  { value: 2000, label: '2.000', kind: 'kertas' },
  { value: 1000, label: '1.000', kind: 'kertas/koin' },
  { value: 500, label: '500', kind: 'koin' },
  { value: 200, label: '200', kind: 'koin' },
  { value: 100, label: '100', kind: 'koin' },
];

/**
 * Normalisasi hitungan pecahan: { counts: { "100000": 2, ... }, other: 1500 } -> { detail, total }.
 * Jika counts kosong & total diisi langsung, pakai total tsb.
 */
function parseCount(input = {}, label = 'Jumlah uang') {
  const counts = {};
  let total = 0;
  let any = false;
  const src = input.counts || {};
  for (const d of DENOMS) {
    const raw = src[d.value] ?? src[String(d.value)];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = v.int(raw, `Jumlah lembar ${d.label}`, { min: 0, max: 100000 });
    if (n > 0) { counts[d.value] = n; total += n * d.value; any = true; }
  }
  const other = input.other === undefined || input.other === null || String(input.other).trim() === ''
    ? 0 : v.int(input.other, 'Uang lainnya', { min: 0, max: 1000000000 });
  total += other;
  if (!any && !other && input.total !== undefined && String(input.total).trim() !== '') {
    total = v.int(input.total, label, { min: 0, max: 1000000000 });
    return { total, detail: { counts: {}, other: 0, manual: total } };
  }
  return { total, detail: { counts, other } };
}

async function current(userId, q = db.one) {
  return q('SELECT * FROM shifts WHERE user_id = ? AND status = ? ORDER BY id DESC LIMIT 1', [userId, 'BUKA']);
}

async function open(user, input) {
  const { total, detail } = parseCount(input, 'Modal awal');
  const note = v.str(input.note, 'Catatan', { required: false, max: 255 });
  return db.tx(async (t) => {
    const existing = await t.one("SELECT shift_no FROM shifts WHERE user_id = ? AND status = 'BUKA' FOR UPDATE", [user.id]);
    if (existing) fail(`Anda masih punya shift terbuka (${existing.shift_no}). Tutup dulu sebelum membuka shift baru.`, 409, 'SHIFT_ALREADY_OPEN');
    const no = await nextNumber(t, 'SH');
    const res = await t.query(
      'INSERT INTO shifts (shift_no, user_id, opening_cash, opening_detail, opening_note) VALUES (?,?,?,?,?)',
      [no, user.id, total, JSON.stringify(detail), note]);
    await audit({ userId: user.id, action: 'SHIFT_OPEN', entity: 'shift', entityId: no, after: { modal: total } }, t);
    return { id: res.insertId, shiftNo: no, openingCash: total };
  });
}

/** Ringkasan transaksi sebuah shift (dihitung langsung dari penjualan). */
async function summarize(shiftId, q = db.one) {
  const r = await q(
    `SELECT COUNT(*) AS trx_all,
            COALESCE(SUM(status = 'SELESAI'), 0) AS trx,
            COALESCE(SUM(status = 'VOID'), 0) AS voids,
            COALESCE(SUM(IF(status = 'SELESAI' AND pay_method = 'TUNAI', amount_due, 0)), 0) AS cash,
            COALESCE(SUM(IF(status = 'SELESAI' AND pay_method = 'QRIS', amount_due, 0)), 0) AS qris,
            COALESCE(SUM(IF(status = 'SELESAI', voucher_applied, 0)), 0) AS voucher,
            COALESCE(SUM(IF(status = 'SELESAI', voucher_count, 0)), 0) AS voucher_count,
            COALESCE(SUM(IF(status = 'SELESAI', subtotal, 0)), 0) AS total
     FROM sales WHERE shift_id = ?`, [shiftId]);
  return {
    trx: Number(r.trx), voids: Number(r.voids), cash: Number(r.cash), qris: Number(r.qris),
    voucher: Number(r.voucher), voucherCount: Number(r.voucher_count), total: Number(r.total),
  };
}

/** Tutup shift. Pemilik shift atau admin. */
async function close(shiftId, actor, input) {
  const { total: counted, detail } = parseCount(input, 'Uang di laci');
  const note = v.str(input.note, 'Catatan', { required: false, max: 255 });
  return db.tx(async (t) => {
    const sh = await t.one('SELECT * FROM shifts WHERE id = ? FOR UPDATE', [shiftId]);
    if (!sh) fail('Shift tidak ditemukan.', 404);
    if (sh.status !== 'BUKA') fail('Shift ini sudah ditutup.', 409);
    if (sh.user_id !== actor.id && actor.role !== 'ADMIN') fail('Anda tidak boleh menutup shift kasir lain.', 403);
    const s = await summarize(sh.id, t.one);
    const expected = Number(sh.opening_cash) + s.cash;
    const diff = counted - expected;
    if (diff !== 0 && !note && Math.abs(diff) >= 1) {
      // catatan wajib bila ada selisih, supaya bisa ditelusuri
      fail(`Ada selisih ${diff > 0 ? 'lebih' : 'kurang'} Rp ${Math.abs(diff).toLocaleString('id-ID')}. Isi catatan penyebab selisih sebelum menutup shift.`, 400, 'SHIFT_NOTE_REQUIRED', { difference: diff });
    }
    await t.query(
      `UPDATE shifts SET status = 'TUTUP', closed_at = ?, closed_by = ?, closing_detail = ?, closing_note = ?,
         trx_count = ?, void_count = ?, cash_sales = ?, qris_sales = ?, voucher_sales = ?, total_sales = ?,
         expected_cash = ?, counted_cash = ?, difference = ?
       WHERE id = ?`,
      [nowSql(), actor.id, JSON.stringify(detail), note, s.trx, s.voids, s.cash, s.qris, s.voucher, s.total, expected, counted, diff, sh.id]);
    await audit({ userId: actor.id, action: 'SHIFT_CLOSE', entity: 'shift', entityId: sh.shift_no,
      after: { harusnya: expected, dihitung: counted, selisih: diff, oleh_admin: actor.id !== sh.user_id } }, t);
    return { id: sh.id, shiftNo: sh.shift_no, expected, counted, difference: diff };
  });
}

/** Detail shift lengkap untuk halaman & cetak. */
async function get(id) {
  const sh = await db.one(
    `SELECT s.*, u.name AS cashier_name, u.username, cu.name AS closed_by_name
     FROM shifts s JOIN users u ON u.id = s.user_id LEFT JOIN users cu ON cu.id = s.closed_by WHERE s.id = ?`, [id]);
  if (!sh) return null;
  const parse = (x) => (x == null ? null : typeof x === 'string' ? JSON.parse(x) : x);
  sh.opening_detail = parse(sh.opening_detail);
  sh.closing_detail = parse(sh.closing_detail);
  sh.live = await summarize(sh.id);
  sh.sales = await db.query(
    `SELECT s.id, s.invoice_no, s.created_at, s.subtotal, s.pay_method, s.amount_due, s.voucher_applied, s.voucher_count,
            s.status, m.name AS member_name, (SELECT SUM(qty) FROM sale_items WHERE sale_id = s.id) AS items
     FROM sales s LEFT JOIN members m ON m.id = s.member_id WHERE s.shift_id = ? ORDER BY s.id`, [id]);
  // nilai yang ditampilkan: beku bila sudah ditutup, langsung bila masih buka
  const L = sh.live;
  sh.view = sh.status === 'TUTUP'
    ? { trx: sh.trx_count, voids: sh.void_count, cash: Number(sh.cash_sales), qris: Number(sh.qris_sales), voucher: Number(sh.voucher_sales),
        total: Number(sh.total_sales), expected: Number(sh.expected_cash), counted: Number(sh.counted_cash), difference: Number(sh.difference) }
    : { trx: L.trx, voids: L.voids, cash: L.cash, qris: L.qris, voucher: L.voucher, total: L.total,
        expected: Number(sh.opening_cash) + L.cash, counted: null, difference: null };
  // void yang terjadi setelah shift ditutup (angka beku vs sekarang)
  sh.changedAfterClose = sh.status === 'TUTUP' && (L.cash !== Number(sh.cash_sales) || L.total !== Number(sh.total_sales));
  return sh;
}

module.exports = { DENOMS, parseCount, current, open, close, summarize, get };
