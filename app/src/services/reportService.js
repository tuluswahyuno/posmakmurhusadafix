'use strict';
const db = require('../db');
const { ymd } = require('../lib/format');
const { ADJ_REASONS } = require('./stockService');

/**
 * Setiap laporan mengembalikan { title, columns:[{key,label,type}], rows, totals? , note? }
 * type: text | money | int | pct | date | datetime
 */
const range = (from, to) => [`${from} 00:00:00`, `${to} 23:59:59`];

function resolvePeriod(q = {}) {
  const today = new Date();
  const t = ymd(today);
  const d = (offset) => { const x = new Date(today); x.setDate(x.getDate() + offset); return ymd(x); };
  const preset = q.preset || (q.from || q.to ? 'custom' : 'today');
  let from = t; let to = t;
  switch (preset) {
    case 'yesterday': from = to = d(-1); break;
    case 'week': { const dow = (today.getDay() + 6) % 7; from = d(-dow); to = t; break; }
    case 'month': from = `${t.slice(0, 7)}-01`; to = t; break;
    case 'lastmonth': {
      const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const last = new Date(today.getFullYear(), today.getMonth(), 0);
      from = ymd(first); to = ymd(last); break;
    }
    case 'year': from = `${t.slice(0, 4)}-01-01`; to = t; break;
    case 'custom': {
      const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
      from = ok(q.from) ? q.from : t; to = ok(q.to) ? q.to : from;
      if (from > to) [from, to] = [to, from];
      break;
    }
    default: break;
  }
  return { preset, from, to };
}

const sumCols = (rows, keys) => Object.fromEntries(keys.map((k) => [k, rows.reduce((s, r) => s + Number(r[k] || 0), 0)]));
const pct = (laba, omzet) => (omzet ? (laba / omzet) * 100 : 0);

async function salesSummary(from, to) {
  const rows = await db.query(
    `SELECT DATE(created_at) AS tanggal, COUNT(*) AS trx, SUM(subtotal) AS omzet, SUM(cost_total) AS hpp,
            SUM(subtotal) - SUM(cost_total) AS laba
     FROM sales WHERE status = 'SELESAI' AND created_at BETWEEN ? AND ?
     GROUP BY DATE(created_at) ORDER BY tanggal`, range(from, to));
  rows.forEach((r) => { r.rata = r.trx ? r.omzet / r.trx : 0; r.margin = pct(r.laba, r.omzet); });
  const totals = sumCols(rows, ['trx', 'omzet', 'hpp', 'laba']);
  totals.rata = totals.trx ? totals.omzet / totals.trx : 0;
  totals.margin = pct(totals.laba, totals.omzet);
  return {
    title: 'Ringkasan Penjualan & Laba Kotor',
    columns: [
      { key: 'tanggal', label: 'Tanggal', type: 'date' },
      { key: 'trx', label: 'Transaksi', type: 'int' },
      { key: 'omzet', label: 'Penjualan', type: 'money' },
      { key: 'rata', label: 'Rata-rata/Trx', type: 'money' },
      { key: 'hpp', label: 'HPP', type: 'money' },
      { key: 'laba', label: 'Laba Kotor', type: 'money' },
      { key: 'margin', label: 'Margin', type: 'pct' },
    ],
    rows, totals, chart: { label: 'tanggal', value: 'omzet', value2: 'laba' },
  };
}

async function salesMonthly(from, to) {
  const rows = await db.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m') AS bulan, COUNT(*) AS trx, SUM(subtotal) AS omzet, SUM(cost_total) AS hpp,
            SUM(subtotal) - SUM(cost_total) AS laba
     FROM sales WHERE status = 'SELESAI' AND created_at BETWEEN ? AND ?
     GROUP BY bulan ORDER BY bulan`, range(from, to));
  rows.forEach((r) => { r.margin = pct(r.laba, r.omzet); });
  const totals = sumCols(rows, ['trx', 'omzet', 'hpp', 'laba']);
  totals.margin = pct(totals.laba, totals.omzet);
  return {
    title: 'Laba Kotor per Bulan',
    columns: [
      { key: 'bulan', label: 'Bulan', type: 'period' },
      { key: 'trx', label: 'Transaksi', type: 'int' },
      { key: 'omzet', label: 'Penjualan', type: 'money' },
      { key: 'hpp', label: 'HPP', type: 'money' },
      { key: 'laba', label: 'Laba Kotor', type: 'money' },
      { key: 'margin', label: 'Margin', type: 'pct' },
    ],
    rows, totals, chart: { label: 'bulan', value: 'omzet', value2: 'laba' },
  };
}

async function byProduct(from, to, sort = 'qty') {
  const order = { qty: 'qty DESC', omzet: 'omzet DESC', laba: 'laba DESC' }[sort] || 'qty DESC';
  const rows = await db.query(
    `SELECT p.sku, p.name, c.name AS kategori, SUM(si.qty) AS qty, SUM(si.subtotal) AS omzet,
            SUM(si.cost_price * si.qty) AS hpp, SUM(si.subtotal) - SUM(si.cost_price * si.qty) AS laba
     FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
     JOIN categories c ON c.id = p.category_id
     WHERE s.status = 'SELESAI' AND s.created_at BETWEEN ? AND ?
     GROUP BY p.id ORDER BY ${order}, p.name`, range(from, to));
  rows.forEach((r) => { r.margin = pct(r.laba, r.omzet); });
  const totals = sumCols(rows, ['qty', 'omzet', 'hpp', 'laba']);
  totals.margin = pct(totals.laba, totals.omzet);
  return {
    title: 'Penjualan per Barang',
    columns: [
      { key: 'sku', label: 'Kode', type: 'text' }, { key: 'name', label: 'Barang', type: 'text' },
      { key: 'kategori', label: 'Kategori', type: 'text' }, { key: 'qty', label: 'Qty', type: 'int' },
      { key: 'omzet', label: 'Penjualan', type: 'money' }, { key: 'hpp', label: 'HPP', type: 'money' },
      { key: 'laba', label: 'Laba', type: 'money' }, { key: 'margin', label: 'Margin', type: 'pct' },
    ],
    rows, totals, sortable: true,
  };
}

async function byCategory(from, to) {
  const rows = await db.query(
    `SELECT c.name AS kategori, SUM(si.qty) AS qty, SUM(si.subtotal) AS omzet,
            SUM(si.cost_price * si.qty) AS hpp, SUM(si.subtotal) - SUM(si.cost_price * si.qty) AS laba
     FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
     JOIN categories c ON c.id = p.category_id
     WHERE s.status = 'SELESAI' AND s.created_at BETWEEN ? AND ?
     GROUP BY c.id ORDER BY omzet DESC`, range(from, to));
  rows.forEach((r) => { r.margin = pct(r.laba, r.omzet); });
  const totals = sumCols(rows, ['qty', 'omzet', 'hpp', 'laba']);
  totals.margin = pct(totals.laba, totals.omzet);
  return {
    title: 'Penjualan per Kategori',
    columns: [
      { key: 'kategori', label: 'Kategori', type: 'text' }, { key: 'qty', label: 'Qty', type: 'int' },
      { key: 'omzet', label: 'Penjualan', type: 'money' }, { key: 'hpp', label: 'HPP', type: 'money' },
      { key: 'laba', label: 'Laba', type: 'money' }, { key: 'margin', label: 'Margin', type: 'pct' },
    ],
    rows, totals,
  };
}

async function byPayment(from, to) {
  const r = await db.one(
    `SELECT COUNT(*) AS trx,
            COALESCE(SUM(IF(pay_method='TUNAI', amount_due, 0)),0) AS tunai,
            COALESCE(SUM(IF(pay_method='QRIS', amount_due, 0)),0) AS qris,
            COALESCE(SUM(voucher_applied),0) AS voucher,
            COALESCE(SUM(subtotal),0) AS omzet,
            COALESCE(SUM(pay_method='TUNAI'),0) AS n_tunai, COALESCE(SUM(pay_method='QRIS'),0) AS n_qris,
            COALESCE(SUM(voucher_count > 0),0) AS n_voucher
     FROM sales WHERE status='SELESAI' AND created_at BETWEEN ? AND ?`, range(from, to));
  const rows = [
    { metode: 'Tunai', trx: r.n_tunai, nilai: r.tunai },
    { metode: 'QRIS / Transfer', trx: r.n_qris, nilai: r.qris },
    { metode: 'Voucher anggota (efektif)', trx: r.n_voucher, nilai: r.voucher },
  ];
  rows.forEach((x) => { x.porsi = r.omzet ? (x.nilai / r.omzet) * 100 : 0; });
  return {
    title: 'Penjualan per Metode Pembayaran',
    columns: [
      { key: 'metode', label: 'Metode', type: 'text' }, { key: 'trx', label: 'Jumlah Trx', type: 'int' },
      { key: 'nilai', label: 'Nilai', type: 'money' }, { key: 'porsi', label: 'Porsi', type: 'pct' },
    ],
    rows, totals: { nilai: r.omzet, porsi: r.omzet ? 100 : 0 },
    note: 'Satu transaksi bisa memakai voucher sekaligus tunai/QRIS, sehingga jumlah transaksi per metode bisa lebih besar dari total transaksi. Tunai = nilai bersih setelah kembalian.',
  };
}

async function vouchersReport(from, to) {
  const [f, t] = range(from, to);
  const rows = await db.query(
    `SELECT m.member_no, m.name,
       (SELECT COUNT(*) FROM vouchers v WHERE v.member_id = m.id AND v.issued_at BETWEEN ? AND ?) AS terbit,
       (SELECT COUNT(*) FROM vouchers v JOIN sales s ON s.id = v.sale_id WHERE v.member_id = m.id AND s.status='SELESAI' AND s.created_at BETWEEN ? AND ?) AS terpakai,
       (SELECT COALESCE(SUM(s.voucher_applied),0) FROM sales s WHERE s.member_id = m.id AND s.status='SELESAI' AND s.created_at BETWEEN ? AND ?) AS efektif,
       (SELECT COALESCE(SUM(s.voucher_forfeited),0) FROM sales s WHERE s.member_id = m.id AND s.status='SELESAI' AND s.created_at BETWEEN ? AND ?) AS hangus,
       (SELECT COUNT(*) FROM vouchers v WHERE v.member_id = m.id AND v.status <> 'TERPAKAI' AND v.expires_at BETWEEN ? AND ? AND v.expires_at < NOW()) AS kedaluwarsa,
       (SELECT COUNT(*) FROM vouchers v WHERE v.member_id = m.id AND v.status = 'AKTIF' AND v.issued_at <= NOW() AND v.expires_at >= NOW()) AS aktif
     FROM members m ORDER BY m.member_no`, [f, t, f, t, f, t, f, t, f, t]);
  const filtered = rows.filter((r) => r.terbit || r.terpakai || r.efektif || r.kedaluwarsa || r.aktif);
  return {
    title: 'Laporan Voucher Anggota',
    columns: [
      { key: 'member_no', label: 'No', type: 'text' }, { key: 'name', label: 'Anggota', type: 'text' },
      { key: 'terbit', label: 'Terbit', type: 'int' }, { key: 'terpakai', label: 'Terpakai', type: 'int' },
      { key: 'efektif', label: 'Nilai Efektif', type: 'money' }, { key: 'hangus', label: 'Sisa Hangus', type: 'money' },
      { key: 'kedaluwarsa', label: 'Hangus Waktu', type: 'int' }, { key: 'aktif', label: 'Aktif Kini', type: 'int' },
    ],
    rows: filtered, totals: sumCols(filtered, ['terbit', 'terpakai', 'efektif', 'hangus', 'kedaluwarsa', 'aktif']),
    note: 'Nilai efektif = bagian voucher yang dipakai membayar belanja (ditagihkan ke koperasi). Sisa hangus tidak termasuk penjualan. Kolom "Aktif Saat Ini" tidak tergantung periode.',
  };
}

/** Total belanja per anggota (dasar perhitungan jasa anggota / SHU). */
async function memberSpending(from, to) {
  const rows = await db.query(
    `SELECT m.id, m.member_no, m.name, m.is_active,
            COUNT(s.id) AS trx, COALESCE(SUM(s.subtotal), 0) AS belanja,
            COALESCE(SUM(s.voucher_applied), 0) AS voucher, COALESCE(SUM(s.amount_due), 0) AS bayar,
            MAX(s.created_at) AS terakhir
     FROM members m
     LEFT JOIN sales s ON s.member_id = m.id AND s.status = 'SELESAI' AND s.created_at BETWEEN ? AND ?
     GROUP BY m.id, m.member_no, m.name, m.is_active
     HAVING trx > 0 OR m.is_active = 1
     ORDER BY belanja DESC, m.member_no`, range(from, to));
  const totals = sumCols(rows, ['trx', 'belanja', 'voucher', 'bayar']);
  const [umum] = await db.query(
    "SELECT COUNT(*) AS trx, COALESCE(SUM(subtotal), 0) AS belanja FROM sales WHERE member_id IS NULL AND status = 'SELESAI' AND created_at BETWEEN ? AND ?", range(from, to));
  const belanjaAktif = rows.filter((r) => r.trx > 0).length;
  return {
    title: 'Total Belanja per Anggota',
    columns: [
      { key: 'member_no', label: 'No', type: 'text' }, { key: 'name', label: 'Anggota', type: 'text' },
      { key: 'trx', label: 'Transaksi', type: 'int' }, { key: 'belanja', label: 'Total Belanja', type: 'money' },
      { key: 'voucher', label: 'Dibayar Voucher', type: 'money' }, { key: 'bayar', label: 'Tunai/QRIS', type: 'money' },
      { key: 'terakhir', label: 'Belanja Terakhir', type: 'datetime' },
    ],
    rows, totals,
    note: `${belanjaAktif} dari ${rows.length} anggota berbelanja pada periode ini. Total belanja = nilai barang yang dibeli (voucher + tunai/QRIS). ` +
      `Hanya transaksi yang dicatat atas nama anggota di kasir; penjualan umum tanpa anggota (${umum.trx} transaksi, Rp ${Math.round(Number(umum.belanja)).toLocaleString('id-ID')}) tidak termasuk.`,
  };
}

async function cashierRecap(from, to, userId = null) {
  const params = range(from, to);
  let extra = '';
  if (userId) { extra = 'AND s.user_id = ?'; params.push(userId); }
  const rows = await db.query(
    `SELECT DATE(s.created_at) AS tanggal, u.name AS kasir, COUNT(*) AS trx,
            SUM(IF(s.pay_method='TUNAI', s.amount_due, 0)) AS tunai,
            SUM(IF(s.pay_method='QRIS', s.amount_due, 0)) AS qris,
            SUM(s.voucher_applied) AS voucher, SUM(s.subtotal) AS total
     FROM sales s JOIN users u ON u.id = s.user_id
     WHERE s.status='SELESAI' AND s.created_at BETWEEN ? AND ? ${extra}
     GROUP BY DATE(s.created_at), u.id ORDER BY tanggal, kasir`, params);
  return {
    title: 'Rekap Kasir',
    columns: [
      { key: 'tanggal', label: 'Tanggal', type: 'date' }, { key: 'kasir', label: 'Kasir', type: 'text' },
      { key: 'trx', label: 'Transaksi', type: 'int' }, { key: 'tunai', label: 'Tunai (Setor)', type: 'money' },
      { key: 'qris', label: 'QRIS/Transfer', type: 'money' }, { key: 'voucher', label: 'Voucher', type: 'money' },
      { key: 'total', label: 'Total', type: 'money' },
    ],
    rows, totals: sumCols(rows, ['trx', 'tunai', 'qris', 'voucher', 'total']),
  };
}

async function purchasesReport(from, to) {
  const rows = await db.query(
    `SELECT p.purchase_date AS tanggal, p.purchase_no, COALESCE(s.name, '-') AS supplier, p.supplier_invoice AS faktur,
            (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS item, p.total
     FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.status = 'SELESAI' AND p.purchase_date BETWEEN ? AND ?
     ORDER BY p.purchase_date, p.id`, [from, to]);
  return {
    title: 'Laporan Pembelian',
    columns: [
      { key: 'tanggal', label: 'Tanggal', type: 'date' }, { key: 'purchase_no', label: 'No. Pembelian', type: 'text' },
      { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'faktur', label: 'No. Faktur', type: 'text' },
      { key: 'item', label: 'Item', type: 'int' }, { key: 'total', label: 'Total', type: 'money' },
    ],
    rows, totals: sumCols(rows, ['item', 'total']),
  };
}

async function stockValue() {
  const rows = await db.query(
    `SELECT p.sku, p.name, c.name AS kategori, p.stock, p.cost_price, p.sell_price,
            GREATEST(p.stock,0) * p.cost_price AS nilai_hpp, GREATEST(p.stock,0) * p.sell_price AS nilai_jual
     FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 ORDER BY p.name`);
  return {
    title: 'Stok & Nilai Persediaan',
    columns: [
      { key: 'sku', label: 'Kode', type: 'text' }, { key: 'name', label: 'Barang', type: 'text' },
      { key: 'kategori', label: 'Kategori', type: 'text' }, { key: 'stock', label: 'Stok', type: 'int' },
      { key: 'cost_price', label: 'HPP', type: 'money' }, { key: 'sell_price', label: 'Harga Jual', type: 'money' },
      { key: 'nilai_hpp', label: 'Nilai (HPP)', type: 'money' }, { key: 'nilai_jual', label: 'Nilai (Jual)', type: 'money' },
    ],
    rows, totals: sumCols(rows, ['stock', 'nilai_hpp', 'nilai_jual']), noPeriod: true,
  };
}

async function lowStock() {
  const rows = await db.query(
    `SELECT p.sku, p.name, c.name AS kategori, p.stock, p.min_stock,
            IF(p.stock <= 0, 'Habis', 'Menipis') AS status
     FROM products p JOIN categories c ON c.id = p.category_id
     WHERE p.is_active = 1 AND (p.stock <= 0 OR p.stock <= p.min_stock) ORDER BY p.stock, p.name`);
  return {
    title: 'Stok Menipis & Habis',
    columns: [
      { key: 'sku', label: 'Kode', type: 'text' }, { key: 'name', label: 'Barang', type: 'text' },
      { key: 'kategori', label: 'Kategori', type: 'text' }, { key: 'stock', label: 'Stok', type: 'int' },
      { key: 'min_stock', label: 'Minimum', type: 'int' }, { key: 'status', label: 'Status', type: 'text' },
    ],
    rows, noPeriod: true,
  };
}

async function adjustmentsReport(from, to) {
  const [f, t] = range(from, to);
  const adj = await db.query(
    `SELECT a.created_at AS waktu, a.adj_no AS no, 'Penyesuaian' AS jenis, p.name, a.qty_change AS selisih,
            a.qty_change * a.cost_price AS nilai, a.reason, a.note, u.name AS user
     FROM stock_adjustments a JOIN products p ON p.id = a.product_id JOIN users u ON u.id = a.user_id
     WHERE a.created_at BETWEEN ? AND ?`, [f, t]);
  const op = await db.query(
    `SELECT o.created_at AS waktu, o.opname_no AS no, 'Stok opname' AS jenis, p.name, i.diff_qty AS selisih,
            i.diff_qty * i.cost_price AS nilai, NULL AS reason, o.notes AS note, u.name AS user
     FROM stock_opname_items i JOIN stock_opnames o ON o.id = i.opname_id JOIN products p ON p.id = i.product_id
     JOIN users u ON u.id = o.user_id WHERE o.created_at BETWEEN ? AND ? AND i.diff_qty <> 0`, [f, t]);
  const rows = [...adj, ...op].sort((a, b) => (a.waktu < b.waktu ? -1 : 1));
  rows.forEach((r) => { r.keterangan = [r.reason ? ADJ_REASONS[r.reason] : null, r.note].filter(Boolean).join(' — '); });
  return {
    title: 'Mutasi Penyesuaian & Selisih Opname',
    columns: [
      { key: 'waktu', label: 'Waktu', type: 'datetime' }, { key: 'no', label: 'No. Dokumen', type: 'text' },
      { key: 'jenis', label: 'Jenis', type: 'text' }, { key: 'name', label: 'Barang', type: 'text' },
      { key: 'selisih', label: 'Selisih Qty', type: 'int' }, { key: 'nilai', label: 'Nilai (HPP)', type: 'money' },
      { key: 'keterangan', label: 'Keterangan', type: 'text' }, { key: 'user', label: 'Oleh', type: 'text' },
    ],
    rows, totals: sumCols(rows, ['selisih', 'nilai']),
  };
}

async function voidsReport(from, to) {
  const rows = await db.query(
    `SELECT s.created_at AS waktu, s.invoice_no, u.name AS kasir, s.subtotal, s.voided_at, vu.name AS oleh, s.void_reason
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN users vu ON vu.id = s.voided_by
     WHERE s.status = 'VOID' AND s.created_at BETWEEN ? AND ? ORDER BY s.created_at`, range(from, to));
  return {
    title: 'Transaksi Dibatalkan (Void)',
    columns: [
      { key: 'waktu', label: 'Waktu Transaksi', type: 'datetime' }, { key: 'invoice_no', label: 'No. Transaksi', type: 'text' },
      { key: 'kasir', label: 'Kasir', type: 'text' }, { key: 'subtotal', label: 'Total', type: 'money' },
      { key: 'voided_at', label: 'Dibatalkan', type: 'datetime' }, { key: 'oleh', label: 'Oleh', type: 'text' },
      { key: 'void_reason', label: 'Alasan', type: 'text' },
    ],
    rows, totals: sumCols(rows, ['subtotal']),
  };
}

const REPORTS = {
  penjualan: { label: 'Ringkasan Penjualan & Laba', group: 'Penjualan', fn: (q, p) => salesSummary(p.from, p.to) },
  'laba-bulanan': { label: 'Laba per Bulan', group: 'Penjualan', fn: (q, p) => salesMonthly(p.from, p.to) },
  barang: { label: 'Penjualan per Barang', group: 'Penjualan', fn: (q, p) => byProduct(p.from, p.to, q.sort) },
  kategori: { label: 'Penjualan per Kategori', group: 'Penjualan', fn: (q, p) => byCategory(p.from, p.to) },
  pembayaran: { label: 'Metode Pembayaran', group: 'Penjualan', fn: (q, p) => byPayment(p.from, p.to) },
  'rekap-kasir': { label: 'Rekap Kasir', group: 'Penjualan', fn: (q, p) => cashierRecap(p.from, p.to) },
  void: { label: 'Transaksi Void', group: 'Penjualan', fn: (q, p) => voidsReport(p.from, p.to) },
  'belanja-anggota': { label: 'Total Belanja per Anggota', group: 'Anggota', fn: (q, p) => memberSpending(p.from, p.to) },
  voucher: { label: 'Voucher Anggota', group: 'Anggota', fn: (q, p) => vouchersReport(p.from, p.to) },
  pembelian: { label: 'Pembelian', group: 'Persediaan', fn: (q, p) => purchasesReport(p.from, p.to) },
  persediaan: { label: 'Nilai Persediaan', group: 'Persediaan', fn: () => stockValue() },
  'stok-menipis': { label: 'Stok Menipis & Habis', group: 'Persediaan', fn: () => lowStock() },
  penyesuaian: { label: 'Penyesuaian & Opname', group: 'Persediaan', fn: (q, p) => adjustmentsReport(p.from, p.to) },
};

async function dashboard() {
  const now = new Date();
  const t = ymd(now);
  const yd = new Date(now); yd.setDate(yd.getDate() - 1);
  const y = ymd(yd);
  const monthStart = `${t.slice(0, 7)}-01`;
  // periode pembanding: bulan lalu tanggal 1 s.d. tanggal yang sama (dibatasi akhir bulan lalu)
  const lmFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lmLast = new Date(now.getFullYear(), now.getMonth(), 0);
  const lmTo = new Date(lmFirst.getFullYear(), lmFirst.getMonth(), Math.min(now.getDate(), lmLast.getDate()));

  const agg = async (from, to) => {
    const [r] = await db.query(
      `SELECT COUNT(*) AS trx, COALESCE(SUM(subtotal),0) AS omzet, COALESCE(SUM(subtotal - cost_total),0) AS laba,
              COALESCE(SUM(voucher_applied),0) AS voucher, COALESCE(SUM(voucher_count),0) AS voucher_lembar,
              COUNT(DISTINCT member_id) AS members
       FROM sales WHERE status='SELESAI' AND created_at BETWEEN ? AND ?`, range(from, to));
    const [it] = await db.query(
      `SELECT COALESCE(SUM(si.qty),0) AS items FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.status='SELESAI' AND s.created_at BETWEEN ? AND ?`, range(from, to));
    const o = { trx: Number(r.trx), omzet: Number(r.omzet), laba: Number(r.laba), voucher: Number(r.voucher),
      voucherLembar: Number(r.voucher_lembar), members: Number(r.members), items: Number(it.items) };
    o.basket = o.trx ? o.omzet / o.trx : 0;
    o.margin = o.omzet ? (o.laba / o.omzet) * 100 : 0;
    return o;
  };
  const today = await agg(t, t);
  const yesterday = await agg(y, y);
  const month = await agg(monthStart, t);
  const lastMonth = await agg(ymd(lmFirst), ymd(lmTo));

  // 30 hari
  const start = new Date(now); start.setDate(start.getDate() - 29);
  const daily = await db.query(
    `SELECT DATE(created_at) AS d, COUNT(*) AS trx, SUM(subtotal) AS omzet, SUM(subtotal - cost_total) AS laba
     FROM sales WHERE status='SELESAI' AND created_at >= ? GROUP BY DATE(created_at)`, [`${ymd(start)} 00:00:00`]);
  const dmap = new Map(daily.map((r) => [r.d, r]));
  const series = [];
  for (let i = 0; i < 30; i++) {
    const x = new Date(start); x.setDate(start.getDate() + i);
    const k = ymd(x); const r = dmap.get(k);
    series.push({ d: k, omzet: Number(r?.omzet || 0), laba: Number(r?.laba || 0), trx: Number(r?.trx || 0) });
  }

  // Per jam: hari ini vs rata-rata 7 hari sebelumnya
  const hourToday = await db.query(
    `SELECT HOUR(created_at) AS h, SUM(subtotal) AS omzet, COUNT(*) AS trx FROM sales
     WHERE status='SELESAI' AND created_at BETWEEN ? AND ? GROUP BY HOUR(created_at)`, range(t, t));
  const w7 = new Date(now); w7.setDate(w7.getDate() - 7);
  const hourAvg = await db.query(
    `SELECT HOUR(created_at) AS h, SUM(subtotal) / 7 AS omzet FROM sales
     WHERE status='SELESAI' AND created_at BETWEEN ? AND ? GROUP BY HOUR(created_at)`, [`${ymd(w7)} 00:00:00`, `${y} 23:59:59`]);
  const hours = Array.from({ length: 24 }, (_, h) => ({
    h,
    today: Number(hourToday.find((r) => r.h === h)?.omzet || 0),
    avg: Number(hourAvg.find((r) => r.h === h)?.omzet || 0),
  }));
  const peak = hours.reduce((a, b) => (b.avg > a.avg ? b : a), hours[0]);

  // Metode bayar bulan ini
  const [pay] = await db.query(
    `SELECT COALESCE(SUM(IF(pay_method='TUNAI', amount_due, 0)),0) AS tunai,
            COALESCE(SUM(IF(pay_method='QRIS', amount_due, 0)),0) AS qris,
            COALESCE(SUM(voucher_applied),0) AS voucher
     FROM sales WHERE status='SELESAI' AND created_at BETWEEN ? AND ?`, range(monthStart, t));
  const payment = { tunai: Number(pay.tunai), qris: Number(pay.qris), voucher: Number(pay.voucher) };

  // Barang terlaris bulan ini (+ laba)
  const top = await db.query(
    `SELECT si.product_id AS id, MAX(si.product_name) AS name, SUM(si.qty) AS qty, SUM(si.subtotal) AS omzet,
            SUM(si.subtotal) - SUM(si.cost_price * si.qty) AS laba
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.status='SELESAI' AND s.created_at BETWEEN ? AND ?
     GROUP BY si.product_id ORDER BY qty DESC, omzet DESC LIMIT 8`, range(monthStart, t));

  // Persediaan
  const [inv] = await db.query(
    `SELECT COUNT(*) AS sku, COALESCE(SUM(stock > 0),0) AS tersedia, COALESCE(SUM(stock <= 0),0) AS habis,
            COALESCE(SUM(stock > 0 AND stock <= min_stock),0) AS menipis,
            COALESCE(SUM(GREATEST(stock,0) * cost_price),0) AS nilai_hpp, COALESCE(SUM(GREATEST(stock,0) * sell_price),0) AS nilai_jual
     FROM products WHERE is_active = 1`);
  const low = await db.query(
    `SELECT id, sku, name, stock, min_stock FROM products
     WHERE is_active = 1 AND (stock <= 0 OR stock <= min_stock)
     ORDER BY (stock <= 0) DESC, stock, name LIMIT 6`);

  // Voucher
  const [vact] = await db.query("SELECT COUNT(*) AS n, COALESCE(SUM(face_value),0) AS total, COUNT(DISTINCT member_id) AS members FROM vouchers WHERE status='AKTIF' AND issued_at <= NOW() AND expires_at >= NOW()");
  const [vexp] = await db.query(
    `SELECT COUNT(*) AS n, COUNT(DISTINCT member_id) AS members FROM vouchers
     WHERE status='AKTIF' AND issued_at <= NOW() AND expires_at >= NOW() AND expires_at < DATE_ADD(NOW(), INTERVAL 30 DAY)`);
  const [vmon] = await db.query('SELECT COUNT(*) AS issued FROM vouchers WHERE period = ?', [t.slice(0, 7)]);
  const [vforf] = await db.query(
    "SELECT COALESCE(SUM(voucher_forfeited),0) AS hangus FROM sales WHERE status='SELESAI' AND created_at BETWEEN ? AND ?", range(monthStart, t));
  const [mem] = await db.query('SELECT COUNT(*) AS n FROM members WHERE is_active = 1');
  const voucher = {
    active: Number(vact.n), activeValue: Number(vact.total), holders: Number(vact.members),
    expiring: Number(vexp.n), expiringMembers: Number(vexp.members),
    issuedThisMonth: Number(vmon.issued), usedThisMonth: month.voucherLembar, valueThisMonth: month.voucher,
    forfeitThisMonth: Number(vforf.hangus), activeMembers: Number(mem.n), shoppersThisMonth: month.members,
  };

  // Transaksi terakhir & kasir hari ini
  const recent = await db.query(
    `SELECT s.id, s.invoice_no, s.created_at, s.subtotal, s.pay_method, s.voucher_count, s.status,
            m.name AS member_name, u.name AS cashier,
            (SELECT SUM(qty) FROM sale_items WHERE sale_id = s.id) AS items
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN members m ON m.id = s.member_id
     ORDER BY s.id DESC LIMIT 7`);
  const cashiers = await db.query(
    `SELECT u.name, COUNT(*) AS trx, SUM(s.subtotal) AS omzet FROM sales s JOIN users u ON u.id = s.user_id
     WHERE s.status='SELESAI' AND s.created_at BETWEEN ? AND ? GROUP BY u.id, u.name ORDER BY omzet DESC`, range(t, t));

  // Pengingat penerbitan voucher manual (bulan berjalan, atau bulan depan bila sudah H-N)
  const vsvc = require('./voucherService');
  const cfgAll = await require('../lib/settings').all();
  const curPeriod = t.slice(0, 7);
  const nxt = vsvc.nextPeriod(curPeriod);
  let voucherDue = null;
  for (const p of [curPeriod, nxt]) {
    const w = vsvc.issueWindow(p, new Date(), cfgAll.voucher_start_period, Number(cfgAll.voucher_early_days ?? 3));
    if (w.ok && !(await db.one('SELECT period FROM voucher_runs WHERE period = ?', [p]))) { voucherDue = { period: p, early: p > curPeriod }; break; }
  }

  return { today, yesterday, month, lastMonth, series, hours, peak, payment, top, inv, low, voucher, recent, cashiers, voucherDue };
}

module.exports = { REPORTS, resolvePeriod, dashboard, cashierRecap };
