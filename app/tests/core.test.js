'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const sales = require('../src/services/saleService');
const vouchers = require('../src/services/voucherService');
const purchases = require('../src/services/purchaseService');
const stock = require('../src/services/stockService');
const products = require('../src/services/productService');
const reports = require('../src/services/reportService');
const { ym, ymd } = require('../src/lib/format');

let U;
before(async () => { U = await h.resetDb(); });
after(async () => { await h.db.close(); });

const rejects = (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });

// ---------------- Unit: perhitungan voucher ----------------
test('applyVouchers default (tanpa hangus): voucher hanya jika belanja >= nilai voucher', () => {
  const V = 50000;
  assert.throws(() => vouchers.applyVouchers(35000, [V]), /minimal 50\.000/);
  assert.deepEqual(vouchers.applyVouchers(50000, [V]), { face: 50000, applied: 50000, forfeited: 0, due: 0 });
  assert.deepEqual(vouchers.applyVouchers(80000, [V]), { face: 50000, applied: 50000, forfeited: 0, due: 30000 });
  assert.throws(() => vouchers.applyVouchers(80000, [V, V]), /Maksimal 1 voucher/);
  assert.deepEqual(vouchers.applyVouchers(100000, [V, V]), { face: 100000, applied: 100000, forfeited: 0, due: 0 });
  assert.deepEqual(vouchers.applyVouchers(130000, [V, V]), { face: 100000, applied: 100000, forfeited: 0, due: 30000 });
  assert.throws(() => vouchers.applyVouchers(149999, [V, V, V]), /Maksimal 2 voucher/);
  assert.deepEqual(vouchers.applyVouchers(12000, []), { face: 0, applied: 0, forfeited: 0, due: 12000 });
});

test('applyVouchers mode boleh hangus (opsi pengaturan)', () => {
  const V = 50000;
  assert.deepEqual(vouchers.applyVouchers(35000, [V], true), { face: 50000, applied: 35000, forfeited: 15000, due: 0 });
  assert.deepEqual(vouchers.applyVouchers(80000, [V, V], true), { face: 100000, applied: 80000, forfeited: 20000, due: 0 });
  assert.throws(() => vouchers.applyVouchers(80000, [V, V, V], true), /Maksimal 2 voucher/);
  assert.deepEqual(vouchers.applyVouchers(150000, [V, V, V], true), { face: 150000, applied: 150000, forfeited: 0, due: 0 });
});

test('masa berlaku voucher 1 tahun', () => {
  assert.deepEqual(vouchers.validity('2026-12'), { issued: '2026-12-01 00:00:00', expires: '2027-11-30 23:59:59' });
  assert.deepEqual(vouchers.validity('2027-01'), { issued: '2027-01-01 00:00:00', expires: '2027-12-31 23:59:59' });
  assert.deepEqual(vouchers.validity('2027-03'), { issued: '2027-03-01 00:00:00', expires: '2028-02-29 23:59:59' });
  assert.equal(vouchers.nextPeriod('2026-12'), '2027-01');
});

test('HPP rata-rata tertimbang (T-11)', () => {
  assert.equal(purchases.movingAverage(10, 2000, 10, 3000), 2500);
  assert.equal(purchases.movingAverage(0, 2000, 5, 3100), 3100);
  assert.equal(purchases.movingAverage(-2, 2000, 5, 3100), 3100);
  assert.equal(purchases.movingAverage(3, 1000, 1, 2000), 1250);
});

// ---------------- Integrasi: penjualan ----------------
test('T-01 jual tunai: stok berkurang, kembalian benar, kartu stok tercatat', async () => {
  const a = await h.product({ sell: 4200, cost: 2343, stock: 20 });
  const b = await h.product({ sell: 6800, cost: 4562, stock: 5 });
  const r = await sales.checkout({ items: [{ productId: a, qty: 3 }, { productId: b, qty: 1 }, { productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 50000 }, U.kasir);
  assert.equal(r.subtotal, 4 * 4200 + 6800);
  assert.equal(r.change, 50000 - (4 * 4200 + 6800));
  assert.match(r.invoiceNo, /^INV-\d{8}-\d{4}$/);
  assert.equal(await h.stockOf(a), 16);
  assert.equal(await h.stockOf(b), 4);
  const sale = await sales.getSale(r.id);
  assert.equal(sale.items.length, 2, 'baris barang yang sama digabung');
  assert.equal(Number(sale.cost_total), 4 * 2343 + 4562);
  assert.equal((await stock.checkConsistency()).length, 0);
});

test('T-02 qty melebihi stok ditolak tanpa data tersimpan', async () => {
  const a = await h.product({ stock: 2 });
  const before = (await h.db.one('SELECT COUNT(*) AS n FROM sales')).n;
  await rejects(sales.checkout({ items: [{ productId: a, qty: 3 }], payMethod: 'TUNAI', amountPaid: 100000 }, U.kasir), /tidak cukup/);
  assert.equal(await h.stockOf(a), 2);
  assert.equal((await h.db.one('SELECT COUNT(*) AS n FROM sales')).n, before);
});

test('validasi pembayaran: tunai kurang, keranjang kosong, qty 0, QRIS', async () => {
  const a = await h.product({ sell: 10000, stock: 10 });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 9999 }, U.kasir), /kurang/);
  await rejects(sales.checkout({ items: [], payMethod: 'TUNAI', amountPaid: 0 }, U.kasir), /kosong/);
  await rejects(sales.checkout({ items: [{ productId: a, qty: 0 }], payMethod: 'TUNAI', amountPaid: 0 }, U.kasir), /minimal 1/);
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'BON', amountPaid: 0 }, U.kasir), /Metode pembayaran/);
  const r = await sales.checkout({ items: [{ productId: a, qty: 2 }], payMethod: 'QRIS', amountPaid: 1, paymentRef: 'REF123' }, U.kasir);
  const s = await sales.getSale(r.id);
  assert.equal(s.pay_method, 'QRIS');
  assert.equal(s.amount_paid, 20000, 'QRIS selalu sebesar tagihan');
  assert.equal(s.change_amount, 0);
});

test('T-03 voucher > belanja: wajib konfirmasi, sisa hangus, FIFO kedaluwarsa', async () => {
  const m = await h.member();
  const vLate = await h.voucher(m, { expires: '2099-01-01 00:00:00' });
  const vEarly = await h.voucher(m, { expires: '2098-01-01 00:00:00' });
  await h.voucher(m, { expires: '2099-06-01 00:00:00' });
  const a = await h.product({ sell: 35000, cost: 30000, stock: 5 });
  // default: tidak boleh (belanja < nilai voucher)
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1, confirmForfeit: true }, U.kasir), /minimal/);
  await h.settings.set({ voucher_allow_forfeit: '1' });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1 }, U.kasir), /hangus/);
  const r = await sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1, confirmForfeit: true }, U.kasir);
  assert.equal(r.applied, 35000);
  assert.equal(r.forfeited, 15000);
  assert.equal(r.payMethod, 'NONE');
  const used = await h.db.one('SELECT status, sale_id FROM vouchers WHERE id = ?', [vEarly]);
  assert.equal(used.status, 'TERPAKAI', 'yang paling cepat kedaluwarsa dipakai dulu');
  assert.equal(used.sale_id, r.id);
  assert.equal((await h.db.one('SELECT status FROM vouchers WHERE id = ?', [vLate])).status, 'AKTIF');
  await h.settings.set({ voucher_allow_forfeit: '0' });
});

test('T-04 voucher melebihi belanja ditolak, kelebihan belanja dibayar QRIS', async () => {
  const m = await h.member();
  for (let i = 0; i < 3; i++) await h.voucher(m);
  const a = await h.product({ sell: 80000, stock: 5 });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 2, payMethod: 'TUNAI', amountPaid: 0 }, U.kasir), /Maksimal 1 voucher/);
  const r = await sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1, payMethod: 'QRIS' }, U.kasir);
  assert.equal(r.applied, 50000); assert.equal(r.due, 30000); assert.equal(r.forfeited, 0);
  assert.equal((await h.db.one("SELECT COUNT(*) AS n FROM vouchers WHERE member_id = ? AND status = 'AKTIF'", [m])).n, 2);
});

test('T-05 voucher + tunai: laporan seimbang', async () => {
  const m = await h.member();
  await h.voucher(m); await h.voucher(m);
  const a = await h.product({ sell: 130000, cost: 100000, stock: 5 });
  const r = await sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 2, payMethod: 'TUNAI', amountPaid: 50000 }, U.kasir);
  assert.equal(r.applied, 100000);
  assert.equal(r.due, 30000);
  assert.equal(r.change, 20000);
  const s = await sales.getSale(r.id);
  assert.equal(s.voucher_applied + s.amount_due, s.subtotal);
});

test('voucher tidak cukup / tanpa anggota / anggota nonaktif ditolak', async () => {
  const a = await h.product({ sell: 100000, stock: 5 });
  const m = await h.member();
  await h.voucher(m);
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 2, payMethod: 'TUNAI', amountPaid: 100000 }, U.kasir), /hanya 1 lembar/);
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], voucherCount: 1, payMethod: 'TUNAI', amountPaid: 100000 }, U.kasir), /Pilih anggota/);
  const off = await h.member({ active: 0 });
  await h.voucher(off);
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: off, voucherCount: 1, payMethod: 'TUNAI', amountPaid: 100000 }, U.kasir), /nonaktif/);
  // voucher milik anggota lain tidak bisa dipakai: anggota tanpa voucher
  const other = await h.member();
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: other, voucherCount: 1, payMethod: 'TUNAI', amountPaid: 100000 }, U.kasir), /hanya 0 lembar/);
});

test('T-06 voucher kedaluwarsa tidak bisa dipakai & ditandai', async () => {
  const m = await h.member();
  const v = await h.voucher(m, { expires: '2020-01-01 00:00:00' });
  const a = await h.product({ sell: 60000, stock: 5 });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1, payMethod: 'TUNAI', amountPaid: 60000 }, U.kasir), /hanya 0 lembar/);
  await vouchers.expireOld();
  assert.equal((await h.db.one('SELECT status FROM vouchers WHERE id = ?', [v])).status, 'KEDALUWARSA');
});

test('T-07 dua kasir memakai voucher & stok bersamaan: hanya satu berhasil', async () => {
  const m = await h.member();
  await h.voucher(m);
  const a = await h.product({ sell: 50000, stock: 10 });
  const req = () => sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1 }, U.kasir);
  const res = await Promise.allSettled([req(), req(), req()]);
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await h.db.one("SELECT COUNT(*) AS n FROM vouchers WHERE member_id = ? AND status = 'TERPAKAI'", [m])).n, 1);
  assert.equal(await h.stockOf(a), 9);

  const b = await h.product({ sell: 1000, stock: 1 });
  const buy = () => sales.checkout({ items: [{ productId: b, qty: 1 }], payMethod: 'TUNAI', amountPaid: 1000 }, U.kasir);
  const res2 = await Promise.allSettled([buy(), buy(), buy()]);
  assert.equal(res2.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(await h.stockOf(b), 0);
});

test('T-08/T-09 terbit voucher idempoten, anggota baru & nonaktif dilewati', async () => {
  await h.settings.set({ voucher_start_period: '2026-01' });
  const period = ym();
  const mOld = await h.member({ joined: '2025-05-01' });
  const mNew = await h.member({ joined: ymd(new Date(Date.now() + 86400000 * 40)) }); // bergabung di masa depan
  const mOff = await h.member({ active: 0, joined: '2025-01-01' });
  const n1 = await vouchers.issueForPeriod(period);
  const n2 = await vouchers.issueForPeriod(period);
  assert.ok(n1 >= 1);
  assert.equal(n2, 0, 'tidak ada voucher ganda');
  const count = async (m) => (await h.db.one('SELECT COUNT(*) AS n FROM vouchers WHERE member_id = ? AND period = ?', [m, period])).n;
  assert.equal(await count(mOld), 1);
  assert.equal(await count(mNew), 0);
  assert.equal(await count(mOff), 0);
  const v = await h.db.one('SELECT * FROM vouchers WHERE member_id = ? AND period = ?', [mOld, period]);
  assert.equal(v.face_value, 50000);
  assert.equal(v.expires_at, vouchers.validity(period).expires);
  // job terjadwal: periode yang sudah dijalankan tidak diulang, periode yang terlewat dijalankan
  const r = await vouchers.runScheduled();
  assert.ok(r.issued >= 0);
  const runs = await h.db.query('SELECT period FROM voucher_runs ORDER BY period');
  assert.equal(runs[0].period, '2026-01');
  assert.equal(runs[runs.length - 1].period, period);
  await rejects(vouchers.issueForPeriod('2099-01'), /baru bisa diterbitkan mulai/);
  await rejects(vouchers.issueForPeriod('2025-12'), /mulai periode/);
  // manual per anggota (V-15) untuk anggota baru
  assert.equal(await vouchers.issueForPeriod(period, { memberId: mNew, userId: U.admin.id }), 1);
  assert.equal(await vouchers.issueForPeriod(period, { memberId: mNew, userId: U.admin.id }), 0);
  await h.settings.set({ voucher_start_period: '2026-12' });
});

test('voucher bulan depan boleh diterbitkan H-3, tapi baru berlaku tanggal 1', async () => {
  const W = (p, d, early = 3) => vouchers.issueWindow(p, new Date(d), '2026-12', early);
  assert.equal(W('2026-12', '2026-11-27T10:00:00').ok, false);           // H-4: belum
  assert.equal(W('2026-12', '2026-11-27T10:00:00').opensAt, '2026-11-28');
  assert.equal(W('2026-12', '2026-11-28T00:00:00').ok, true);            // H-3: boleh
  assert.equal(W('2026-12', '2026-11-30T14:00:00').ok, true);            // H-1: boleh
  assert.equal(W('2026-12', '2026-11-30T14:00:00', 0).ok, false);        // pengaturan 0 hari
  assert.equal(W('2027-01', '2026-11-30T14:00:00').ok, false);           // 2 bulan ke depan: tidak
  assert.equal(W('2026-11', '2026-11-30T14:00:00').ok, false);           // sebelum periode mulai
  assert.equal(W('2026-12', '2026-12-15T09:00:00').ok, true);            // bulan berjalan
  assert.equal(W('2027-01', '2026-12-29T09:00:00').ok, true);            // Januari dari 29 Des
  assert.equal(W('2027-03', '2027-02-26T09:00:00').ok, true);            // akhir Februari (28 hari)

  // voucher terbit lebih awal (berlaku besok) tidak bisa dipakai hari ini & tidak dihitung aktif
  const m = await h.member();
  const tomorrow = new Date(Date.now() + 86400000);
  const pad = (n) => String(n).padStart(2, '0');
  const issued = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())} 00:00:00`;
  await h.db.query("INSERT INTO vouchers (code, member_id, period, face_value, issued_at, expires_at) VALUES ('VT-EARLY', ?, '2099-01', 50000, ?, '2099-12-31 23:59:59')", [m, issued]);
  const a = await h.product({ sell: 60000, stock: 5 });
  await rejects(sales.checkout({ items: [{ productId: a, qty: 1 }], memberId: m, voucherCount: 1, payMethod: 'TUNAI', amountPaid: 60000 }, U.kasir), /hanya 0 lembar/);
  assert.equal((await vouchers.summaryForMember(m)).count, 0);
});

test('T-10 void: stok kembali, voucher aktif lagi / kedaluwarsa, tidak masuk laporan', async () => {
  const m = await h.member();
  const v1 = await h.voucher(m);
  const v2 = await h.voucher(m, { expires: '2098-01-01 00:00:00' });
  const a = await h.product({ sell: 70000, cost: 50000, stock: 4 });
  const today = ymd();
  const before = (await reports.REPORTS.penjualan.fn({}, { from: today, to: today })).totals.omzet;
  const r = await sales.checkout({ items: [{ productId: a, qty: 2 }], memberId: m, voucherCount: 2, payMethod: 'TUNAI', amountPaid: 40000 }, U.kasir);
  assert.equal(await h.stockOf(a), 2);
  const mid = (await reports.REPORTS.penjualan.fn({}, { from: today, to: today })).totals.omzet;
  assert.equal(mid - before, 140000);
  // jadikan salah satu voucher sudah lewat masa berlaku sebelum void
  await h.db.query("UPDATE vouchers SET expires_at = '2020-01-01 00:00:00' WHERE id = ?", [v2]);
  await rejects(sales.voidSale(r.id, '', U.admin), /wajib diisi/);
  await sales.voidSale(r.id, 'Salah input', U.admin);
  assert.equal(await h.stockOf(a), 4);
  assert.equal((await h.db.one('SELECT status, sale_id FROM vouchers WHERE id = ?', [v1])).status, 'AKTIF');
  assert.equal((await h.db.one('SELECT status FROM vouchers WHERE id = ?', [v2])).status, 'KEDALUWARSA');
  const after2 = (await reports.REPORTS.penjualan.fn({}, { from: today, to: today })).totals.omzet;
  assert.equal(after2, before);
  await rejects(sales.voidSale(r.id, 'lagi', U.admin), /sudah dibatalkan/);
  assert.equal((await stock.checkConsistency()).length, 0);
});

// ---------------- Pembelian, harga, stok ----------------
test('T-11 pembelian: stok & HPP rata-rata, harga jual baru, batal pembelian', async () => {
  const a = await h.product({ sell: 3000, cost: 2000, stock: 10 });
  const r = await purchases.create({ purchaseDate: ymd(), items: [{ productId: a, qty: 10, costPrice: 3000, newSellPrice: 4000 }] }, U.admin);
  const p = await h.db.one('SELECT * FROM products WHERE id = ?', [a]);
  assert.equal(p.stock, 20);
  assert.equal(Number(p.cost_price), 2500);
  assert.equal(p.sell_price, 4000);
  assert.equal(r.total, 30000);
  const hist = await h.db.query('SELECT field FROM price_histories WHERE product_id = ? ORDER BY id', [a]);
  assert.deepEqual(hist.map((x) => x.field).sort(), ['COST', 'SELL']);
  await rejects(purchases.create({ purchaseDate: ymd(), items: [{ productId: a, qty: 1, costPrice: 1 }, { productId: a, qty: 1, costPrice: 1 }] }, U.admin), /lebih dari sekali/);
  await purchases.cancel(r.id, 'Salah input', U.admin);
  const p2 = await h.db.one('SELECT * FROM products WHERE id = ?', [a]);
  assert.equal(p2.stock, 10);
  assert.equal(Number(p2.cost_price), 2000);
  await rejects(purchases.cancel(r.id, 'lagi', U.admin), /sudah dibatalkan/);
  // tidak bisa batal jika stok sudah terjual
  const r2 = await purchases.create({ purchaseDate: ymd(), items: [{ productId: a, qty: 5, costPrice: 2000 }] }, U.admin);
  await sales.checkout({ items: [{ productId: a, qty: 12 }], payMethod: 'TUNAI', amountPaid: 1000000 }, U.kasir);
  await rejects(purchases.cancel(r2.id, 'coba', U.admin), /tidak cukup/);
  assert.equal((await stock.checkConsistency()).length, 0);
});

test('T-12 ubah harga tidak mengubah transaksi lama', async () => {
  const a = await h.product({ sell: 5000, cost: 3000, stock: 10 });
  const r = await sales.checkout({ items: [{ productId: a, qty: 1 }], payMethod: 'TUNAI', amountPaid: 5000 }, U.kasir);
  const changed = await products.setPrices([{ id: a, sellPrice: 6000, costPrice: 3500 }], U.admin, 'Naik');
  assert.equal(changed, 1);
  const s = await sales.getSale(r.id);
  assert.equal(s.items[0].sell_price, 5000);
  assert.equal(Number(s.items[0].cost_price), 3000);
  assert.equal(s.subtotal, 5000);
  assert.equal(await products.setPrices([{ id: a, sellPrice: 6000 }], U.admin), 0, 'tanpa perubahan');
  await rejects(products.setPrices([{ id: a, sellPrice: 0 }], U.admin), /minimal 1/);
});

test('penyesuaian & opname stok', async () => {
  const a = await h.product({ stock: 5 });
  await rejects(stock.adjust({ productId: a, qtyChange: -6, reason: 'RUSAK' }, U.admin), /tidak cukup/);
  await rejects(stock.adjust({ productId: a, qtyChange: -1, reason: 'LAINNYA' }, U.admin), /Catatan wajib/);
  const r = await stock.adjust({ productId: a, qtyChange: -2, reason: 'RUSAK', note: 'Kemasan sobek' }, U.admin);
  assert.equal(r.stock, 3);
  const b = await h.product({ stock: 8 });
  const o = await stock.opname({ entries: [{ productId: a, physicalQty: 3 }, { productId: b, physicalQty: '6' }, { productId: b, physicalQty: 1 }, { productId: a, physicalQty: '' }] }, U.admin);
  assert.equal(o.items, 2);
  assert.equal(o.changed, 1);
  assert.equal(await h.stockOf(b), 6);
  await rejects(stock.opname({ entries: [{ productId: a, physicalQty: -1 }] }, U.admin), /minimal 0/);
  assert.equal((await stock.checkConsistency()).length, 0);
});

test('barang: nama & barcode unik, pencarian barcode, hapus hanya jika belum bertransaksi', async () => {
  const r = await products.create({ name: 'teh  botol  sosro', categoryId: 1, unitId: 1, sellPrice: '4.800', costPrice: 3411, initialStock: 3, barcodes: '8991234567890\n8991234567891' }, U.admin);
  const p = await h.db.one('SELECT * FROM products WHERE id = ?', [r.id]);
  assert.equal(p.name, 'TEH BOTOL SOSRO');
  assert.equal(p.sell_price, 4800);
  await rejects(products.create({ name: 'Teh Botol Sosro', categoryId: 1, unitId: 1, sellPrice: 1 }, U.admin), /sudah ada/);
  await rejects(products.create({ name: 'LAIN', categoryId: 1, unitId: 1, sellPrice: 1, barcodes: '8991234567890' }, U.admin), /sudah dipakai/);
  const found = await products.search('8991234567891');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, r.id);
  assert.ok(found[0].exact);
  const bySku = await products.search(p.sku);
  assert.equal(bySku[0].id, r.id);
  assert.ok((await products.search('botol')).some((x) => x.id === r.id));
  assert.equal((await products.search('50%_')).length, 0, 'wildcard SQL di-escape');
  await sales.checkout({ items: [{ productId: r.id, qty: 1 }], payMethod: 'TUNAI', amountPaid: 5000 }, U.kasir);
  await rejects(products.remove(r.id, U.admin), /Nonaktifkan/);
  const r2 = await products.create({ name: 'HAPUS SAYA', categoryId: 1, unitId: 1, sellPrice: 1000, initialStock: 2 }, U.admin);
  await products.remove(r2.id, U.admin);
  assert.equal(await h.db.one('SELECT id FROM products WHERE id = ?', [r2.id]), null);
});

test('T-14 laporan: tunai + QRIS + voucher = omzet; omzet − HPP = laba', async () => {
  const today = ymd();
  const P = { from: today, to: today };
  const pay = await reports.REPORTS.pembayaran.fn({}, P);
  const sum = await reports.REPORTS.penjualan.fn({}, P);
  const parts = pay.rows.reduce((s, r) => s + Number(r.nilai), 0);
  assert.equal(parts, Number(sum.totals.omzet));
  assert.equal(Number(pay.totals.nilai), Number(sum.totals.omzet));
  assert.equal(Math.round(sum.totals.omzet - sum.totals.hpp), Math.round(sum.totals.laba));
  const byProd = await reports.REPORTS.barang.fn({}, P);
  assert.equal(Number(byProd.totals.omzet), Number(sum.totals.omzet));
  const recap = await reports.REPORTS['rekap-kasir'].fn({}, P);
  assert.equal(Number(recap.totals.total), Number(sum.totals.omzet));
  const v = await reports.REPORTS.voucher.fn({}, P);
  const dbv = await h.db.one("SELECT SUM(voucher_applied) a, SUM(voucher_forfeited) f FROM sales WHERE status='SELESAI'");
  assert.equal(Number(v.totals.efektif), Number(dbv.a));
  assert.equal(Number(v.totals.hangus), Number(dbv.f));
  for (const [key, def] of Object.entries(reports.REPORTS)) {
    const r = await def.fn({}, P);
    assert.ok(Array.isArray(r.rows) && r.columns.length, `laporan ${key}`);
  }
  const d = await reports.dashboard();
  assert.equal(d.series.length, 30);
  assert.equal(Number(d.today.omzet), Number(sum.totals.omzet));
});

test('T-15 konsistensi stok akhir', async () => {
  assert.deepEqual(await stock.checkConsistency(), []);
});
