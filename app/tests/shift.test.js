'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const sales = require('../src/services/saleService');
const shifts = require('../src/services/shiftService');

let U; let kasir2;
before(async () => {
  U = await h.resetDb();
  const r = await h.db.query("INSERT INTO users (name, username, password_hash, role, must_change_password) VALUES ('Kasir Dua','kasir2','x','KASIR',0)");
  kasir2 = { id: r.insertId, role: 'KASIR' };
});
after(async () => { await h.db.close(); });
const rejects = (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });

test('hitung pecahan uang', () => {
  const r = shifts.parseCount({ counts: { 100000: 2, 50000: '1', 2000: '3', 500: 4 }, other: '1.500' });
  assert.equal(r.total, 200000 + 50000 + 6000 + 2000 + 1500);
  assert.deepEqual(r.detail.counts, { 100000: 2, 50000: 1, 2000: 3, 500: 4 });
  assert.equal(shifts.parseCount({}).total, 0);
  assert.equal(shifts.parseCount({ total: '250.000' }).total, 250000);
  assert.throws(() => shifts.parseCount({ counts: { 1000: -1 } }), /minimal 0/);
});

test('tanpa shift tidak bisa berjualan; buka shift; tidak bisa buka dua kali', async () => {
  const a = await h.product({ sell: 10000, cost: 7000, stock: 50 });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 10000 }, kasir2), /Buka shift/);
  const s = await shifts.open(kasir2, { counts: { 50000: 4, 10000: 5 } });
  assert.equal(s.openingCash, 250000);
  await rejects(shifts.open(kasir2, {}), /masih punya shift terbuka/);
  const cur = await shifts.current(kasir2.id);
  assert.equal(cur.id, s.id);
});

test('ringkasan shift, tutup dengan selisih wajib catatan, angka dibekukan', async () => {
  const cur = await shifts.current(kasir2.id);
  const a = await h.product({ sell: 10000, cost: 7000, stock: 50 });
  const m = await h.member();
  await h.voucher(m);
  await sales.checkout({ items: [{ productId: a, qty: 3 }], payMethod: 'TUNAI', amountPaid: 50000 }, kasir2);       // tunai 30.000
  await sales.checkout({ items: [{ productId: a, qty: 2 }], payMethod: 'QRIS' }, kasir2);                           // qris 20.000
  await sales.checkout({ items: [{ productId: a, qty: 7 }], memberId: m, voucherCount: 1, payMethod: 'TUNAI', amountPaid: 20000 }, kasir2); // voucher 50.000 + tunai 20.000
  const v = await sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 10000 }, kasir2);
  await sales.voidSale(v.id, 'salah input', U.admin);
  const sum = await shifts.summarize(cur.id);
  assert.deepEqual({ trx: sum.trx, voids: sum.voids, cash: sum.cash, qris: sum.qris, voucher: sum.voucher, total: sum.total },
    { trx: 3, voids: 1, cash: 50000, qris: 20000, voucher: 50000, total: 120000 });
  // seharusnya di laci = 250.000 + 50.000 = 300.000; hitung 299.500 -> kurang 500
  await rejects(shifts.close(cur.id, kasir2, { counts: { 100000: 2, 50000: 1, 20000: 2, 5000: 1, 2000: 2, 500: 1 } }), /Isi catatan/);
  await rejects(shifts.close(cur.id, U.kasir, { total: 300000 }), /kasir lain/);
  const r = await shifts.close(cur.id, kasir2, { counts: { 100000: 2, 50000: 1, 20000: 2, 5000: 1, 2000: 2, 500: 1 }, note: 'kurang receh' });
  assert.equal(r.expected, 300000);
  assert.equal(r.counted, 299500);
  assert.equal(r.difference, -500);
  const d = await shifts.get(cur.id);
  assert.equal(d.status, 'TUTUP');
  assert.equal(d.view.total, 120000);
  assert.equal(d.closing_detail.counts[500], 1);
  await rejects(shifts.close(cur.id, kasir2, { total: 1 }), /sudah ditutup/);
  // setelah tutup tidak bisa berjualan
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 10000 }, kasir2), /Buka shift/);
});

test('shift baru setelah tutup & admin bisa menutup shift kasir', async () => {
  const s2 = await shifts.open(kasir2, { total: '100000' });
  assert.equal(s2.openingCash, 100000);
  const r = await shifts.close(s2.id, U.admin, { total: 100000 });
  assert.equal(r.difference, 0);
  const d = await shifts.get(s2.id);
  assert.equal(d.closed_by, U.admin.id);
});

test('void setelah shift ditutup tidak mengubah angka beku, tapi ditandai', async () => {
  const s3 = await shifts.open(kasir2, { total: 0 });
  const a = await h.product({ sell: 5000, stock: 10 });
  const x = await sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 5000 }, kasir2);
  await shifts.close(s3.id, kasir2, { total: 5000 });
  await sales.voidSale(x.id, 'retur', U.admin);
  const d = await shifts.get(s3.id);
  assert.equal(d.view.cash, 5000);
  assert.equal(d.changedAfterClose, true);
});
