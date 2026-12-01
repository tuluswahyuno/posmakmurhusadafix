'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const escpos = require('../src/lib/escpos');
const printer = require('../src/lib/printer');

const store = (w) => ({ store_name: 'Husada Mart', store_address: 'Jl. R. Ngt. Tjitrosantjoko No. 10, Gemolong, Sragen', store_phone: '', receipt_footer: 'Terima kasih telah berbelanja di Husada Mart', paper_width: w });
const sale = {
  invoice_no: 'INV-20261201-0001', created_at: '2026-12-01 10:15:00', cashier_name: 'Kasir Satu', member_id: 12, member_no: 12, member_name: 'SRI SULASTRI, SKM',
  status: 'SELESAI', subtotal: 53700, voucher_count: 1, voucher_face_value: 50000, voucher_applied: 50000, voucher_forfeited: 0,
  amount_due: 3700, pay_method: 'TUNAI', amount_paid: 5000, change_amount: 1300, payment_ref: null,
  items: [
    { product_name: 'LE MINERALE 600 ML', qty: 2, sell_price: 4200, subtotal: 8400 },
    { product_name: 'KOPI KAPAL API SPECIAL MIX 25G ISI 10 SACHET EXTRA PANJANG SEKALI', qty: 3, sell_price: 1500, subtotal: 4500 },
    { product_name: 'AQUA AIR MIN 600 ML', qty: 10, sell_price: 3000, subtotal: 30000 },
    { product_name: 'BANGO KECAP MANIS135', qty: 1, sell_price: 10800, subtotal: 10800 },
  ],
};
/** ambil baris teks (tanpa perintah ESC/GS) */
const textLines = (buf) => buf.toString('latin1').replace(/\x1b[@]|\x1bt.|\x1ba.|\x1bE.|\x1d!.|\x1bd.|\x1dVB./gs, '').split('\n');

test('ascii & wrap', () => {
  assert.equal(escpos.ascii('Café – “Ok”'), 'Cafe - "Ok"');
  assert.deepEqual(escpos.wrap('KOPI KAPAL API SPECIAL MIX', 10), ['KOPI KAPAL', 'API', 'SPECIAL', 'MIX']);
  assert.deepEqual(escpos.wrap('ABCDEFGHIJKLMN', 5), ['ABCDE', 'FGHIJ', 'KLMN']);
});

for (const [w, cols] of [['80', 48], ['58', 32]]) {
  test(`struk ${w} mm: ${cols} kolom, rata kanan, tidak ada baris kepanjangan`, () => {
    const buf = escpos.saleReceipt(sale, store(w), { remaining: { count: 2, nearestExpiry: '2027-10-31 23:59:59' } });
    const raw = buf.toString('latin1');
    assert.ok(raw.startsWith('\x1b@'), 'diawali reset printer');
    assert.ok(raw.includes('\x1dVB\x03'), 'diakhiri potong kertas');
    const lines = textLines(buf);
    for (const l of lines) assert.ok(l.length <= cols, `baris terlalu panjang (${l.length}): "${l}"`);
    const total = lines.find((l) => l.startsWith('TOTAL'));
    assert.equal(total.length, cols, 'baris TOTAL rata kanan selebar kertas');
    assert.ok(total.endsWith('3.700'));
    assert.ok(lines.some((l) => l.startsWith('Kembali') && l.endsWith('1.300')));
    assert.ok(lines.some((l) => l === '-'.repeat(cols)), 'garis pemisah selebar kertas');
    assert.ok(lines.some((l) => l.includes('SRI SULASTRI')));
    assert.ok(lines.some((l) => l.startsWith('Voucher 1 lbr') && l.endsWith('-50.000')));
  });
}

test('struk salinan & void diberi tanda', () => {
  const raw = escpos.saleReceipt({ ...sale, status: 'VOID', member_id: null }, store('80'), { copy: true }).toString('latin1');
  assert.ok(raw.includes('*** SALINAN ***'));
  assert.ok(raw.includes('DIBATALKAN'));
  assert.ok(!raw.includes('Sisa voucher aktif'));
});

test('struk tutup shift berisi rekonsiliasi & pecahan', () => {
  const sh = {
    shift_no: 'SH-20261201-0001', cashier_name: 'Kasir Satu', opened_at: '2026-12-01 07:00:00', closed_at: '2026-12-01 15:00:00', status: 'TUTUP',
    opening_cash: 150000, closing_note: 'kembalian kurang', closing_detail: { counts: { 50000: 3, 10000: 2 }, other: 500 },
    view: { trx: 12, voids: 1, cash: 25000, qris: 13000, voucher: 50000, total: 88000, expected: 175000, counted: 170500, difference: -4500 },
  };
  const lines = textLines(escpos.shiftReceipt(sh, store('58'), [{ value: 50000, label: '50.000' }, { value: 10000, label: '10.000' }]));
  assert.ok(lines.some((l) => l.startsWith('KURANG') && l.endsWith('-4.500')));
  assert.ok(lines.some((l) => l.startsWith('50.000 x 3') && l.endsWith('150.000')));
  assert.ok(lines.some((l) => l.startsWith('Seharusnya') && l.endsWith('175.000')));
  for (const l of lines) assert.ok(l.length <= 32, `baris 58mm terlalu panjang: "${l}"`);
});

test('cetak ke printer yang tidak ada ditolak dengan pesan jelas', async () => {
  const r = await printer.printRaw('', Buffer.from('x'));
  assert.equal(r.ok, false);
  assert.match(r.message, /belum dipilih/);
  if (!printer.isWindows) return;
  const r2 = await printer.printRaw('Printer Yang Tidak Ada 123', Buffer.from('x'));
  assert.equal(r2.ok, false);
  assert.match(r2.message, /tidak ditemukan/);
  assert.ok(Array.isArray(await printer.listPrinters({ fresh: true })));
});

test('skrip rawprint.ps1: kompilasi & penanganan printer tidak ada', { skip: !printer.isWindows }, () => {
  const tmp = path.join(os.tmpdir(), `husada-test-${Date.now()}.bin`);
  fs.writeFileSync(tmp, Buffer.from('\x1b@tes\n', 'latin1'));
  let out = '';
  try {
    out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'scripts', 'rawprint.ps1'), '-Printer', 'Printer Yang Tidak Ada 123', '-DataFile', tmp], { encoding: 'utf8' });
  } catch (e) { out = String(e.stdout || ''); }
  fs.unlinkSync(tmp);
  assert.match(out, /Printer tidak ditemukan/);
});

test('skrip rawprint.ps1 -Worker: perintah lewat stdin (ping, info, print ke printer tidak ada)', { skip: !printer.isWindows }, () => {
  const b = (s) => Buffer.from(s, 'utf8').toString('base64');
  const input = ['1 ping', '2 info', `3 print ${b('Printer Yang Tidak Ada 123')} ${b('Tes')} ${Buffer.from('\x1b@tes\n', 'latin1').toString('base64')}`, '4 hapus semua', ''].join('\n');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'scripts', 'rawprint.ps1'), '-Worker'], { input, encoding: 'utf8', windowsHide: true });
  const lines = out.trim().split(/\r?\n/);
  assert.equal(lines[0], 'READY');
  const res = Object.fromEntries(lines.slice(1).map((l) => { const [id, st, p] = l.split(' '); return [id, { st, text: Buffer.from(p, 'base64').toString('utf8') }]; }));
  assert.deepEqual(res['1'], { st: 'OK', text: 'pong' });
  assert.equal(res['2'].st, 'OK');
  assert.equal(res['3'].st, 'ERR');
  assert.match(res['3'].text, /Printer tidak ditemukan/);
  assert.equal(res['4'].st, 'ERR');
});

test('layanan cetak (worker) cepat & hidup lagi setelah mati', { skip: !printer.isWindows }, async () => {
  await printer.warmup();
  let t = Date.now();
  const list = await printer.listPrinters({ fresh: true });
  assert.ok(Array.isArray(list));
  assert.ok(Date.now() - t < 500, `cek printer harus instan, butuh ${Date.now() - t} ms`);
  t = Date.now();
  const r = await printer.printRaw('Printer Yang Tidak Ada 123', Buffer.from('x'));
  assert.match(r.message, /tidak ditemukan/);
  assert.ok(Date.now() - t < 500, `cetak harus instan, butuh ${Date.now() - t} ms`);
  printer.shutdown(); // seolah worker mati -> permintaan berikutnya menyalakan ulang
  const r2 = await printer.printRaw('Printer Yang Tidak Ada 123', Buffer.from('x'));
  assert.match(r2.message, /tidak ditemukan/);
  assert.deepEqual(await printer.listPrinters({ fresh: true }), list);
  printer.shutdown();
});

test('pilihan "printer default Windows" diterjemahkan ke nama printer', { skip: !printer.isWindows }, async () => {
  assert.equal(await printer.resolvePrinter('Printer X'), 'Printer X');
  const def = await printer.resolvePrinter(printer.DEFAULT_PRINTER);
  assert.equal(typeof def, 'string');
  if (def) assert.ok((await printer.listPrinters({ fresh: true })).includes(def));
});
