'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const h = require('./helpers');
const legacy = require('../src/services/legacyVoucherService');
const sales = require('../src/services/saleService');
const { REPORTS } = require('../src/services/reportService');
const { ymd } = require('../src/lib/format');

let U;
before(async () => { U = await h.resetDb(); });
after(async () => { await h.db.close(); });

async function sheet(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const addMember = async (no, name) => (await h.db.query('INSERT INTO members (member_no, name, joined_at) VALUES (?, ?, ?)', [no, name, '2026-01-01'])).insertId;

test('voucher lama: judul bulan & isi sel dikenali (termasuk salah ketik)', () => {
  assert.equal(legacy.headerToPeriod('FEBRUARI'), '2026-02');
  assert.equal(legacy.headerToPeriod('NOVEMBERT'), '2026-11');
  assert.equal(legacy.headerToPeriod('Agustus 2025'), '2025-08');
  assert.equal(legacy.headerToPeriod('NAMA'), null);
  assert.equal(legacy.parseStatus('SDH').status, 'SUDAH');
  assert.equal(legacy.parseStatus('SFH').status, 'SUDAH');
  assert.equal(legacy.parseStatus('blm').status, 'BELUM');
  assert.equal(legacy.parseStatus('B').status, 'BELUM');
  assert.equal(legacy.parseStatus('X').status, 'TIDAK');
  assert.deepEqual(legacy.parseStatus('KELUAR'), { status: 'TIDAK', note: 'KELUAR' });
});

test('voucher lama: pencocokan nama Excel dengan anggota', () => {
  const members = [
    { id: 1, name: 'Drs. B. HARJO WINATADI, Apt' }, { id: 2, name: 'R.A.DEWI KARTIKA SARI PURNAMAWATI, A.Md.Keb.' },
    { id: 3, name: 'KETUT SUDARMA' }, { id: 4, name: 'WAGINEM' }, { id: 5, name: 'ENI SUMARNI, SKM' }, { id: 6, name: 'ENI SUMARYATI, S.Kep' },
  ];
  const m = legacy.matchMembers(['Drs. B. HARJO WINATANI, Apt', 'R.A.DEWI KARTIKA SARI, A.Md.Keb', 'KETUT SUDANA', 'waginem', 'ENIYONO, SE', 'ENI SUMARNI, SKM'], members);
  assert.equal(m.get('Drs. B. HARJO WINATANI, Apt').member.id, 1);
  assert.equal(m.get('R.A.DEWI KARTIKA SARI, A.Md.Keb').member.id, 2);
  assert.equal(m.get('KETUT SUDANA').member.id, 3);
  assert.equal(m.get('KETUT SUDANA').fuzzy, true);
  assert.equal(m.get('waginem').member.id, 4);
  assert.equal(m.get('waginem').fuzzy, false);
  assert.equal(m.get('ENI SUMARNI, SKM').member.id, 5);
  assert.equal(m.has('ENIYONO, SE'), false, 'nama pendek yang berbeda tidak boleh dipaksa cocok');
});

test('voucher lama: import Excel menjadi voucher kasir, import ulang aman, bisa dipakai di kasir', async () => {
  const a = await addMember(1, 'BUDI SANTOSO, S.Kep');
  const b = await addMember(2, 'SITI AMINAH');
  const buf = await sheet([
    ['NAMA', 'FEBRUARI', 'MARET', 'APRIL'],
    ['BUDI SANTOSO, S.Kep', 'SDH', 'BLM', 'BLM'],
    ['SITI AMINAH', 'X', 'SDH', 'B'],
    ['ORANG LUAR', 'SDH', 'BLM', 'KELUAR'],
  ]);
  const r = await legacy.importFile(buf, { userId: U.admin.id });
  assert.deepEqual(r.periods, ['2026-02', '2026-03', '2026-04']);
  assert.equal(r.names, 3);
  assert.equal(r.pending, 4);
  assert.deepEqual(r.unmatched, ['ORANG LUAR']);

  // voucher BELUM milik anggota = voucher aktif di kasir, berlaku 1 tahun sejak bulannya
  const real = () => h.db.query("SELECT member_id, period, status, DATE_FORMAT(expires_at, '%Y-%m-%d') AS exp FROM vouchers WHERE member_id IN (?) ORDER BY member_id, period", [[a, b]]);
  let vs = await real();
  assert.deepEqual(vs.map((x) => [x.member_id, x.period, x.status]), [[a, '2026-03', 'AKTIF'], [a, '2026-04', 'AKTIF'], [b, '2026-04', 'AKTIF']]);
  assert.equal(vs[0].exp, '2027-02-28');
  assert.deepEqual(await legacy.pendingForMember(b), [], 'tidak lagi dihitung sebagai catatan manual');

  let m = await legacy.unusedMatrix('2026');
  const budi = m.rows.find((x) => x.memberId === a);
  const siti = m.rows.find((x) => x.memberId === b);
  const luar = m.rows.find((x) => x.name === 'ORANG LUAR');
  assert.deepEqual([budi.cells['2026-02'].src, budi.cells['2026-03'].src], ['L', 'V']);
  assert.equal(budi.pending, 2);
  assert.equal(luar.left, true);
  assert.deepEqual(m.manualPeriods, ['2026-03']);
  assert.equal(m.totals.pending, 4);
  assert.equal(m.years.find((x) => x.year === '2026').pending, 4);

  // voucher kasir tidak ditandai manual; sel "tidak dapat voucher" juga tidak
  const row = (member, period) => h.db.one('SELECT id FROM legacy_vouchers WHERE member_id = ? AND period = ?', [member, period]);
  await assert.rejects(legacy.setTaken((await row(a, '2026-03')).id, true, U.admin.id), /aktif di kasir/);
  await assert.rejects(legacy.setTaken((await row(b, '2026-02')).id, true, U.admin.id), /tidak mendapat voucher/);
  // nama di luar Data Anggota: ditandai manual
  const t = await legacy.setTaken(luar.cells['2026-03'].id, true, U.admin.id);
  assert.equal(t.status, 'SUDAH');
  assert.equal(t.pending, 0);

  // import ulang file yang sama: tidak ada voucher ganda, tanda SUDAH tetap
  await legacy.importFile(buf, { userId: U.admin.id });
  assert.equal((await real()).length, 3);
  m = await legacy.unusedMatrix('2026');
  assert.equal(m.rows.length, 3);
  assert.equal(m.rows.find((x) => x.name === 'ORANG LUAR').cells['2026-03'].state, 'SUDAH');

  // batalkan tanda SUDAH milik anggota -> vouchernya aktif di kasir
  const u = await legacy.setTaken(budi.cells['2026-02'].id, false, U.admin.id);
  assert.equal(u.system, true);
  assert.equal((await real()).length, 4);

  // dipakai belanja: voucher tertua (Februari) terpakai, tabel berubah otomatis
  const face = Number((await h.db.one("SELECT face_value FROM vouchers WHERE member_id = ? AND period = '2026-02'", [a])).face_value);
  const p = await h.product({ sell: face, cost: 1000, stock: 10 });
  const sale = await sales.checkout({ items: [{ productId: p, qty: 1 }], memberId: a, voucherCount: 1 }, U.kasir);
  m = await legacy.unusedMatrix('2026');
  const after = m.rows.find((x) => x.memberId === a);
  assert.deepEqual([after.cells['2026-02'].state, after.cells['2026-02'].src, after.pending], ['SUDAH', 'V', 2]);
  // transaksi dibatalkan -> voucher kembali belum digunakan
  await sales.voidSale(sale.id, 'uji', U.admin);
  m = await legacy.unusedMatrix('2026');
  assert.equal(m.rows.find((x) => x.memberId === a).pending, 3);
});

test('laporan total belanja per anggota: hanya transaksi selesai atas nama anggota', async () => {
  const a = await h.member();
  const b = await h.member();
  const p = await h.product({ sell: 10000, cost: 7000, stock: 100 });
  await h.voucher(a, { value: 20000 });
  const sell = (memberId, qty, extra = {}) => sales.checkout({ items: [{ productId: p, qty }], memberId, payMethod: 'TUNAI', amountPaid: 1000000, ...extra }, U.kasir);
  await sell(a, 3, { voucherCount: 1 });         // 30.000 (voucher 20.000 + tunai 10.000)
  await sell(a, 2);                          // 20.000
  const voided = await sell(b, 5);           // 50.000 lalu dibatalkan
  await sales.voidSale(voided.id, 'salah input', U.admin);
  await sell(b, 1);                          // 10.000
  await sell(null, 4);                       // umum, tidak masuk

  const today = ymd();
  const rep = await REPORTS['belanja-anggota'].fn({}, { from: today, to: today });
  const ra = rep.rows.find((x) => x.id === a);
  const rb = rep.rows.find((x) => x.id === b);
  assert.deepEqual([ra.trx, ra.belanja, ra.voucher, ra.bayar], [2, 50000, 20000, 30000]);
  assert.deepEqual([rb.trx, rb.belanja], [1, 10000]);
  assert.equal(rep.totals.belanja, 60000);
  assert.equal(rep.rows[0].id, a, 'urut dari belanja terbesar');
  assert.match(rep.note, /1 transaksi, Rp 40\.000/);
  // periode lain: anggota aktif tetap tampil dengan belanja 0
  const old = await REPORTS['belanja-anggota'].fn({}, { from: '2020-01-01', to: '2020-01-31' });
  assert.equal(old.rows.find((x) => x.id === a).belanja, 0);
  assert.equal(old.totals.belanja, 0);
});

test('voucher belum digunakan: gabungan voucher lama + voucher sistem per tahun', async () => {
  const budi = (await h.db.one('SELECT id FROM members WHERE member_no = 1')).id;
  const siti = (await h.db.one('SELECT id FROM members WHERE member_no = 2')).id;
  await h.voucher(budi, { period: '2026-12' });                                   // belum dipakai
  await h.voucher(siti, { period: '2026-12', status: 'TERPAKAI' });               // sudah dipakai
  await h.voucher(siti, { period: '2027-01' });                                   // tahun berikutnya
  await h.voucher(budi, { period: '2027-01', expires: '2020-01-01 00:00:00' });   // hangus

  const m = await legacy.unusedMatrix('2026');
  assert.deepEqual(m.periods, ['2026-02', '2026-03', '2026-04', '2026-12']);
  assert.deepEqual(m.manualPeriods, []);
  const rb = m.rows.find((x) => x.memberId === budi);
  const rs = m.rows.find((x) => x.memberId === siti);
  assert.equal(rb.cells['2026-12'].state, 'BELUM');
  assert.equal(rb.cells['2026-12'].src, 'V');
  assert.equal(rb.cells['2026-03'].src, 'V');
  assert.equal(rb.pending, 4);                       // Februari, Maret, April (voucher lama) + Desember
  assert.equal(rs.cells['2026-12'].state, 'SUDAH');
  assert.equal(rs.cells['2026-02'], undefined);      // X di Excel = tidak mendapat voucher
  assert.equal(rs.pending, 1);
  assert.equal(m.perPeriod['2026-12'], 1);
  assert.equal(m.rows[m.rows.length - 1].name, 'ORANG LUAR', 'nama di luar Data Anggota di bagian akhir');
  assert.equal(m.years.find((x) => x.year === '2026').pending, m.totals.pending);

  const n = await legacy.unusedMatrix('2027');
  assert.deepEqual(n.periods, ['2027-01']);
  assert.equal(n.rows.find((x) => x.memberId === budi).cells['2027-01'].state, 'HANGUS');
  assert.equal(n.totals.pending, 1);
  assert.equal(n.years.find((x) => x.year === '2027').pending, 1);
  // tahun tanpa data tetap bisa dibuka
  const z = await legacy.unusedMatrix('2030');
  assert.equal(z.rows.length, 0);
  assert.ok(z.years.some((x) => x.year === '2030'));
});
