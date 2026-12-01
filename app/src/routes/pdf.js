'use strict';
/** Semua dokumen cetak A4 dalam bentuk PDF (dibuat server dengan pdfmake). */
const express = require('express');
const db = require('../db');
const fmt = require('../lib/format');
const pdf = require('../lib/pdf');
const { requireAdmin } = require('../middleware/auth');
const { REPORTS, resolvePeriod, cashierRecap } = require('../services/reportService');
const sales = require('../services/saleService');
const purchases = require('../services/purchaseService');
const shifts = require('../services/shiftService');

const router = express.Router();
const PAY = { TUNAI: 'Tunai', QRIS: 'QRIS/Transfer', NONE: 'Voucher' };
const { C } = pdf;
const notFound = (res) => res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Dokumen tidak ditemukan.' });

// ================= LAPORAN =================
router.get('/pdf/report/:key', requireAdmin, async (req, res) => {
  const def = REPORTS[req.params.key];
  if (!def) return notFound(res);
  const period = resolvePeriod(req.query);
  const rep = await def.fn(req.query, period);
  const store = res.locals.store;
  const content = [];
  const t = rep.totals;
  if (t && ['penjualan', 'laba-bulanan'].includes(req.params.key)) {
    content.push(pdf.summaryBoxes([
      ['Penjualan', fmt.rupiah(t.omzet)], ['HPP', fmt.rupiah(t.hpp)],
      ['Laba kotor', fmt.rupiah(t.laba), C.green], ['Margin', fmt.num2(t.margin) + '%'], ['Transaksi', fmt.num(t.trx)],
    ]));
  }
  const cols = rep.columns.map((c) => ({ ...c, width: ['name', 'keterangan', 'supplier', 'void_reason', 'metode'].includes(c.key) ? '*' : 'auto',
    color: ['laba', 'nilai', 'selisih'].includes(c.key) ? (r) => (Number(r[c.key]) < 0 ? C.red : null) : undefined }));
  if (!cols.some((c) => c.width === '*')) cols[Math.min(1, cols.length - 1)].width = '*';
  content.push(pdf.dataTable(cols, rep.rows, { totals: rep.rows.length ? t : null, fontSize: cols.length >= 8 ? 7.8 : 8.5 }));
  const sub = rep.noPeriod ? `Per ${fmt.longDate(fmt.ymd())}` : `Periode ${fmt.longDate(period.from)}${period.from !== period.to ? ' s.d. ' + fmt.longDate(period.to) : ''}`;
  const doc = pdf.buildDoc({
    store, user: req.user, title: rep.title, subtitle: sub, landscape: cols.length >= 8,
    meta: [['Jumlah baris', fmt.num(rep.rows.length)], ['Sumber data', rep.noPeriod ? 'Kondisi stok saat ini' : 'Transaksi berstatus selesai'], ['Dicetak', fmt.datetime(new Date())]],
    content, note: rep.note || null,
    signs: req.params.key === 'rekap-kasir' ? [['Kasir', ''], ['Diterima oleh', '']] : [['Dibuat oleh', req.user.name], ['Mengetahui', 'Pengurus Koperasi']],
  });
  await pdf.send(res, doc, `${req.params.key}_${rep.noPeriod ? fmt.ymd() : period.from + '_' + period.to}`);
});

// ================= NOTA PENJUALAN A4 =================
router.get('/pdf/sale/:id', async (req, res) => {
  const s = await sales.getSale(Number(req.params.id));
  if (!s || (req.user.role !== 'ADMIN' && s.user_id !== req.user.id)) return notFound(res);
  const store = res.locals.store;
  const content = [
    pdf.sectionTitle('Rincian barang', `${s.items.length} jenis`),
    pdf.dataTable([
      { label: 'No', value: (r) => s.items.indexOf(r) + 1, width: 20 },
      { label: 'Barang', key: 'product_name', width: '*' },
      { label: 'Harga', key: 'sell_price', type: 'money' },
      { label: 'Qty', key: 'qty', type: 'int' },
      { label: 'Subtotal', key: 'subtotal', type: 'money', bold: true },
    ], s.items, { totals: { subtotal: s.subtotal, qty: s.items.reduce((a, i) => a + i.qty, 0) }, totalLabel: '' }),
  ];
  const payRows = [['Subtotal', fmt.rupiah(s.subtotal)]];
  if (s.voucher_count) {
    payRows.push([`Voucher ${s.voucher_count} lembar (${fmt.rupiah(s.voucher_face_value)})`, '− ' + fmt.rupiah(s.voucher_applied)]);
    if (s.voucher_forfeited) payRows.push(['Sisa voucher hangus', fmt.rupiah(s.voucher_forfeited)]);
  }
  payRows.push(['TOTAL BAYAR', fmt.rupiah(s.amount_due)]);
  if (s.pay_method === 'TUNAI') { payRows.push(['Tunai diterima', fmt.rupiah(s.amount_paid)]); payRows.push(['Kembalian', fmt.rupiah(s.change_amount)]); }
  if (s.pay_method === 'QRIS') payRows.push([`QRIS/Transfer${s.payment_ref ? ' (ref ' + s.payment_ref + ')' : ''}`, fmt.rupiah(s.amount_paid)]);
  if (s.pay_method === 'NONE') payRows.push(['Lunas dengan voucher', '']);
  content.push({
    columns: [
      { width: '*', stack: s.vouchers.length ? [{ text: 'Kode voucher', fontSize: 8, color: C.ink3, margin: [0, 12, 0, 3] }, { text: s.vouchers.map((v) => v.code).join(', '), fontSize: 8.5 }] : [{ text: '' }] },
      {
        width: 230,
        margin: [0, 10, 0, 0],
        table: { widths: ['*', 'auto'], body: payRows.map(([l, v]) => [{ text: l, bold: l === 'TOTAL BAYAR', fontSize: l === 'TOTAL BAYAR' ? 10.5 : 9 }, { text: v, alignment: 'right', bold: l === 'TOTAL BAYAR', fontSize: l === 'TOTAL BAYAR' ? 10.5 : 9, noWrap: true }]) },
        layout: { hLineWidth: (i, n) => (payRows[i] && payRows[i][0] === 'TOTAL BAYAR' ? 1 : (i === n.table.body.length ? 0 : 0)), vLineWidth: () => 0, hLineColor: () => C.ink, paddingTop: () => 3, paddingBottom: () => 3, fillColor: (i) => (payRows[i] && payRows[i][0] === 'TOTAL BAYAR' ? C.head : null) },
      },
    ],
  });
  if (s.status === 'VOID') content.unshift({ text: `DIBATALKAN — ${s.void_reason} (${s.voided_by_name}, ${fmt.datetime(s.voided_at)})`, color: C.red, bold: true, margin: [0, 0, 0, 8] });
  const doc = pdf.buildDoc({
    store, user: req.user, title: 'Nota Penjualan', subtitle: s.invoice_no,
    meta: [['Tanggal', fmt.datetime(s.created_at)], ['Kasir', s.cashier_name], ['Pelanggan', s.member_name ? `${s.member_name} (No. ${s.member_no})` : 'Umum'], ['Pembayaran', PAY[s.pay_method] + (s.voucher_count && s.pay_method !== 'NONE' ? ' + voucher' : '')]],
    content, signs: [['Kasir', s.cashier_name], ['Pembeli', s.member_name || '']],
  });
  await pdf.send(res, doc, s.invoice_no);
});

// ================= BUKTI PENERIMAAN BARANG =================
router.get('/pdf/purchase/:id', requireAdmin, async (req, res) => {
  const p = await purchases.get(Number(req.params.id));
  if (!p) return notFound(res);
  const content = [
    pdf.dataTable([
      { label: 'No', value: (r) => p.items.indexOf(r) + 1, width: 20 },
      { label: 'Kode', key: 'sku' },
      { label: 'Nama barang', key: 'name', width: '*' },
      { label: 'Jumlah', value: (r) => `${fmt.num(r.qty)} ${r.unit}`, align: 'right' },
      { label: 'Harga beli', key: 'cost_price', type: 'money' },
      { label: 'Subtotal', key: 'subtotal', type: 'money', bold: true },
    ], p.items, { totals: { subtotal: p.total } }),
  ];
  if (p.status === 'BATAL') content.unshift({ text: `DIBATALKAN — ${p.cancel_reason} (${p.cancelled_by_name}, ${fmt.datetime(p.cancelled_at)})`, color: C.red, bold: true, margin: [0, 0, 0, 8] });
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: 'Bukti Penerimaan Barang', subtitle: p.purchase_no,
    meta: [['Tanggal', fmt.longDate(p.purchase_date)], ['Supplier', p.supplier_name || '-'], ['No. faktur', p.supplier_invoice || '-'], ['Jumlah item', String(p.items.length)], ['Total', fmt.rupiah(p.total)]],
    content, note: p.notes ? 'Catatan: ' + p.notes : null,
    signs: [['Diserahkan (supplier)', ''], ['Diterima oleh', ''], ['Dicatat oleh', p.user_name]],
  });
  await pdf.send(res, doc, p.purchase_no);
});

// ================= BERITA ACARA STOK OPNAME =================
router.get('/pdf/opname/:id', requireAdmin, async (req, res) => {
  const op = await db.one('SELECT o.*, u.name AS user_name FROM stock_opnames o JOIN users u ON u.id = o.user_id WHERE o.id = ?', [req.params.id]);
  if (!op) return notFound(res);
  const items = await db.query(
    `SELECT i.*, p.sku, p.name FROM stock_opname_items i JOIN products p ON p.id = i.product_id
     WHERE i.opname_id = ? ORDER BY (i.diff_qty = 0), p.name`, [op.id]);
  const changed = items.filter((i) => i.diff_qty !== 0).length;
  const value = items.reduce((s, i) => s + i.diff_qty * Number(i.cost_price), 0);
  const content = [
    pdf.summaryBoxes([['Barang dihitung', fmt.num(items.length)], ['Disesuaikan', fmt.num(changed)], ['Nilai selisih (HPP)', fmt.rupiah(value), value < 0 ? C.red : C.ink]]),
    pdf.dataTable([
      { label: 'Kode', key: 'sku' },
      { label: 'Nama barang', key: 'name', width: '*' },
      { label: 'Stok sistem', key: 'system_qty', type: 'int' },
      { label: 'Stok fisik', key: 'physical_qty', type: 'int', bold: true },
      { label: 'Selisih', value: (r) => (r.diff_qty > 0 ? '+' : '') + r.diff_qty, align: 'right', bold: true, color: (r) => (r.diff_qty < 0 ? C.red : r.diff_qty > 0 ? C.green : null) },
      { label: 'Nilai (HPP)', value: (r) => (r.diff_qty ? fmt.rupiah(r.diff_qty * r.cost_price) : '—'), align: 'right' },
    ], items),
  ];
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: 'Berita Acara Stok Opname', subtitle: op.opname_no,
    meta: [['Waktu', fmt.datetime(op.created_at)], ['Petugas', op.user_name], ['Catatan', op.notes || '-']],
    content, note: 'Stok sistem telah disesuaikan dengan hasil hitung fisik di atas.',
    signs: [['Petugas hitung', op.user_name], ['Saksi', ''], ['Mengetahui', 'Pengurus Koperasi']],
  });
  await pdf.send(res, doc, op.opname_no);
});

// ================= KARTU STOK =================
router.get('/pdf/product/:id', requireAdmin, async (req, res) => {
  const p = await db.one(`SELECT p.*, c.name AS category, u.name AS unit FROM products p JOIN categories c ON c.id = p.category_id
    JOIN units u ON u.id = p.unit_id WHERE p.id = ?`, [req.params.id]);
  if (!p) return notFound(res);
  const mv = await db.query(`SELECT m.*, us.name AS user_name FROM stock_movements m LEFT JOIN users us ON us.id = m.user_id
    WHERE m.product_id = ? ORDER BY m.id DESC LIMIT 500`, [p.id]);
  const TYPE = { AWAL: 'Stok awal', JUAL: 'Penjualan', BELI: 'Pembelian', PENYESUAIAN: 'Penyesuaian', OPNAME: 'Stok opname', VOID: 'Void jual', BATAL_BELI: 'Batal beli' };
  const content = [pdf.dataTable([
    { label: 'Waktu', key: 'created_at', type: 'datetime' },
    { label: 'Jenis', value: (r) => TYPE[r.type] + (r.note && r.type !== 'AWAL' ? `\n${r.note}` : '') },
    { label: 'Referensi', key: 'ref_no', width: '*' },
    { label: 'Masuk', value: (r) => (r.qty_in ? '+' + fmt.num(r.qty_in) : ''), align: 'right', color: () => C.green },
    { label: 'Keluar', value: (r) => (r.qty_out ? '−' + fmt.num(r.qty_out) : ''), align: 'right', color: () => C.red },
    { label: 'Saldo', key: 'balance_after', type: 'int', bold: true },
    { label: 'Oleh', value: (r) => r.user_name || 'Sistem' },
  ], mv, { emptyText: 'Belum ada mutasi stok.' })];
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: 'Kartu Stok', subtitle: `${p.sku} · ${p.name}`,
    meta: [['Kategori / satuan', `${p.category} / ${p.unit}`], ['Stok saat ini', fmt.num(p.stock)], ['Harga jual', fmt.rupiah(p.sell_price)], ['HPP rata-rata', fmt.rupiah(p.cost_price)]],
    content, note: mv.length >= 500 ? 'Menampilkan 500 mutasi terakhir.' : null,
  });
  await pdf.send(res, doc, `kartu-stok_${p.sku}`);
});

// ================= LEMBAR STOK / HITUNG FISIK =================
router.get('/pdf/stock', async (req, res) => {
  const cat = String(req.query.cat || '');
  const params = [];
  let where = 'p.is_active = 1';
  if (cat) { where += ' AND c.name = ?'; params.push(cat); }
  if (req.query.st === 'habis') where += ' AND p.stock <= 0';
  if (req.query.st === 'tipis') where += ' AND p.stock > 0 AND p.stock <= p.min_stock';
  const rows = await db.query(`SELECT p.sku, p.name, p.stock, p.min_stock, p.sell_price, p.cost_price, c.name AS category, u.name AS unit
    FROM products p JOIN categories c ON c.id = p.category_id JOIN units u ON u.id = p.unit_id WHERE ${where} ORDER BY p.name`, params);
  const cols = [
    { label: 'No', value: (r) => rows.indexOf(r) + 1, width: 20 },
    { label: 'Kode', key: 'sku' },
    { label: 'Nama barang', key: 'name', width: '*' },
    { label: 'Satuan', key: 'unit' },
    { label: 'Harga jual', key: 'sell_price', type: 'money' },
    { label: 'Stok sistem', key: 'stock', type: 'int', bold: true },
    { label: 'Stok fisik', value: () => '', width: 60 },
    { label: 'Selisih', value: () => '', width: 45 },
  ];
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: 'Lembar Stok Barang', subtitle: `Per ${fmt.datetime(new Date())}`,
    meta: [['Jumlah barang', fmt.num(rows.length)], ['Filter', [cat || 'Semua kategori', req.query.st === 'habis' ? 'habis' : req.query.st === 'tipis' ? 'menipis' : ''].filter(Boolean).join(' · ')], ['Kegunaan', 'Cek stok & hitung fisik (opname)']],
    content: [pdf.dataTable(cols, rows, { fontSize: 8 })],
    signs: [['Petugas hitung', ''], ['Mengetahui', '']],
  });
  await pdf.send(res, doc, `lembar-stok_${fmt.ymd()}`);
});

// ================= LAPORAN TUTUP SHIFT =================
router.get('/pdf/shift/:id', async (req, res) => {
  const sh = await shifts.get(Number(req.params.id));
  if (!sh || (req.user.role !== 'ADMIN' && sh.user_id !== req.user.id)) return notFound(res);
  const V = sh.view;
  const open = sh.status === 'BUKA';
  const det = (d) => (d && d.counts ? d : { counts: {}, other: 0 });
  const od = det(sh.opening_detail); const cd = det(sh.closing_detail);
  const diffColor = V.difference < 0 ? C.red : V.difference > 0 ? C.blue : C.green;
  const recon = [
    ['Modal awal laci', fmt.rupiah(sh.opening_cash)],
    ['+ Penjualan tunai', fmt.rupiah(V.cash)],
    ['= Seharusnya di laci', fmt.rupiah(V.expected)],
  ];
  if (!open) {
    recon.push(['Uang dihitung saat tutup', fmt.rupiah(V.counted)]);
    recon.push([V.difference === 0 ? 'SELISIH (cocok)' : V.difference > 0 ? 'SELISIH (lebih)' : 'SELISIH (kurang)', (V.difference > 0 ? '+' : V.difference < 0 ? '−' : '') + fmt.rupiah(Math.abs(V.difference))]);
  }
  const denomRows = shifts.DENOMS.filter((d) => od.counts[d.value] || cd.counts[d.value]).map((d) => ({
    label: `Rp ${d.label}`, a: od.counts[d.value] || 0, b: cd.counts[d.value] || 0, av: (od.counts[d.value] || 0) * d.value, bv: (cd.counts[d.value] || 0) * d.value,
  }));
  if (od.other || cd.other) denomRows.push({ label: 'Lainnya', a: '', b: '', av: od.other || 0, bv: cd.other || 0 });
  const content = [
    pdf.summaryBoxes([
      ['Total penjualan', fmt.rupiah(V.total)], ['Tunai', fmt.rupiah(V.cash)], ['QRIS / Transfer', fmt.rupiah(V.qris)], ['Voucher', fmt.rupiah(V.voucher)],
      ['Transaksi', `${V.trx}${V.voids ? ' (+' + V.voids + ' void)' : ''}`],
    ]),
    {
      columns: [
        {
          width: '*',
          stack: [
            pdf.sectionTitle('Rekonsiliasi uang laci'),
            {
              table: { widths: ['*', 'auto'], body: recon.map(([l, v], i) => {
                const isRes = l.startsWith('SELISIH'); const isEq = l.startsWith('=');
                return [{ text: l, bold: isRes || isEq, color: isRes ? diffColor : C.ink, fontSize: isRes ? 10.5 : 9.5 },
                  { text: v, alignment: 'right', bold: isRes || isEq, color: isRes ? diffColor : C.ink, fontSize: isRes ? 10.5 : 9.5, noWrap: true }];
              }) },
              layout: {
                hLineWidth: (i) => (recon[i] && (recon[i][0].startsWith('=') || recon[i][0].startsWith('SELISIH')) ? 1 : 0), vLineWidth: () => 0, hLineColor: () => C.ink,
                fillColor: (i) => (recon[i] && recon[i][0].startsWith('SELISIH') ? '#f3f5fa' : null), paddingTop: () => 5, paddingBottom: () => 5,
              },
            },
            sh.closing_note ? { text: `Catatan: ${sh.closing_note}`, italics: true, fontSize: 8.5, margin: [0, 8, 0, 0] } : '',
          ],
        },
        {
          width: 230,
          stack: [
            pdf.sectionTitle('Rincian pecahan'),
            denomRows.length ? pdf.dataTable([
              { label: 'Pecahan', key: 'label' },
              { label: 'Awal', key: 'a', value: (r) => (r.a === '' ? fmt.rupiah(r.av) : r.a || '—'), align: 'right' },
              { label: 'Akhir', key: 'b', value: (r) => (r.b === '' ? fmt.rupiah(r.bv) : r.b || '—'), align: 'right' },
            ], denomRows, { totals: { label: '', a: fmt.rupiah(sh.opening_cash), b: open ? '—' : fmt.rupiah(V.counted) }, fontSize: 8.5 })
              : { text: 'Uang dihitung tanpa rincian pecahan.', fontSize: 8.5, color: C.ink3 },
          ],
        },
      ],
      columnGap: 20,
      margin: [0, 0, 0, 14],
    },
    pdf.sectionTitle('Daftar transaksi', `${sh.sales.length} transaksi`),
    pdf.dataTable([
      { label: 'No', value: (r) => sh.sales.indexOf(r) + 1, width: 20 },
      { label: 'Jam', value: (r) => fmt.time(r.created_at) },
      { label: 'No. transaksi', key: 'invoice_no', strike: (r) => r.status === 'VOID' },
      { label: 'Pelanggan', value: (r) => (r.member_name || 'Umum') + (r.status === 'VOID' ? ' (VOID)' : ''), width: '*' },
      { label: 'Metode', value: (r) => PAY[r.pay_method] + (r.voucher_count && r.pay_method !== 'NONE' ? ' + voucher' : '') },
      { label: 'Voucher', value: (r) => (r.voucher_applied ? fmt.rupiah(r.voucher_applied) : '—'), align: 'right' },
      { label: 'Tunai/QRIS', value: (r) => (r.amount_due ? fmt.rupiah(r.amount_due) : '—'), align: 'right' },
      { label: 'Total', key: 'subtotal', type: 'money', bold: true, strike: (r) => r.status === 'VOID' },
    ], sh.sales, { fontSize: 8, emptyText: 'Tidak ada transaksi pada shift ini.' }),
  ];
  if (sh.changedAfterClose) content.unshift({ text: 'Catatan: ada transaksi yang dibatalkan setelah shift ditutup. Angka di laporan ini adalah angka saat tutup shift.', color: C.gold, fontSize: 8.5, margin: [0, 0, 0, 8] });
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: open ? 'Laporan Shift (Berjalan)' : 'Laporan Tutup Shift', subtitle: sh.shift_no,
    meta: [['Kasir', sh.cashier_name], ['Dibuka', fmt.datetime(sh.opened_at)], ['Ditutup', sh.closed_at ? fmt.datetime(sh.closed_at) : 'Masih buka'], ['Ditutup oleh', sh.closed_by_name || '-']],
    content, signs: [['Kasir', sh.cashier_name], ['Penerima / Admin', '']],
  });
  await pdf.send(res, doc, sh.shift_no);
});

// ================= REKAP KASIR PER TANGGAL =================
router.get('/pdf/rekap', async (req, res) => {
  const today = fmt.ymd();
  let date = String(req.query.date || today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) date = today;
  const r = await cashierRecap(date, date, req.user.id);
  const t = { trx: 0, tunai: 0, qris: 0, voucher: 0, total: 0, ...(r.totals || {}) };
  const rows = await db.query(
    `SELECT s.invoice_no, s.created_at, s.subtotal, s.pay_method, s.amount_due, s.voucher_applied, s.voucher_count, s.status, m.name AS member_name
     FROM sales s LEFT JOIN members m ON m.id = s.member_id WHERE s.user_id = ? AND s.created_at BETWEEN ? AND ? ORDER BY s.id`,
    [req.user.id, `${date} 00:00:00`, `${date} 23:59:59`]);
  const doc = pdf.buildDoc({
    store: res.locals.store, user: req.user, title: 'Rekap Harian Kasir', subtitle: fmt.longDate(date),
    meta: [['Kasir', req.user.name], ['Tanggal', fmt.date(date)], ['Transaksi', fmt.num(t.trx)]],
    content: [
      pdf.summaryBoxes([['Tunai', fmt.rupiah(t.tunai)], ['QRIS / Transfer', fmt.rupiah(t.qris)], ['Voucher', fmt.rupiah(t.voucher)], ['Total penjualan', fmt.rupiah(t.total)]]),
      pdf.dataTable([
        { label: 'No', value: (x) => rows.indexOf(x) + 1, width: 20 },
        { label: 'Jam', value: (x) => fmt.time(x.created_at) },
        { label: 'No. transaksi', key: 'invoice_no', strike: (x) => x.status === 'VOID' },
        { label: 'Pelanggan', value: (x) => (x.member_name || 'Umum') + (x.status === 'VOID' ? ' (VOID)' : ''), width: '*' },
        { label: 'Metode', value: (x) => PAY[x.pay_method] },
        { label: 'Total', key: 'subtotal', type: 'money', bold: true, strike: (x) => x.status === 'VOID' },
      ], rows, { fontSize: 8 }),
    ],
    note: 'Transaksi void tidak dihitung. Untuk setoran uang laci gunakan Laporan Tutup Shift.',
    signs: [['Kasir', req.user.name], ['Diterima oleh', '']],
  });
  await pdf.send(res, doc, `rekap_${date}`);
});

module.exports = router;
