'use strict';
const express = require('express');
const db = require('../db');
const sales = require('../services/saleService');
const products = require('../services/productService');
const vouchers = require('../services/voucherService');
const { requireAdmin } = require('../middleware/auth');
const { resolvePeriod } = require('../services/reportService');
const { ymd } = require('../lib/format');
const router = express.Router();

router.get('/pos', async (req, res) => {
  const categories = await db.query(
    'SELECT c.name FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.is_active = 1) ORDER BY c.name');
  res.page('pos/index', { title: 'Kasir', fullscreen: true, categories: categories.map((c) => c.name), shiftDenoms: require('../services/shiftService').DENOMS });
});

/**
 * Katalog pilihan cepat kasir.
 * cat = ''  -> terlaris 30 hari terakhir (sisanya diisi barang yang ada stok)
 * cat = '*' -> semua barang
 * cat = nama kategori
 */
router.get('/api/pos/catalog', async (req, res) => {
  const cat = String(req.query.cat || '');
  const since = new Date(); since.setDate(since.getDate() - 30);
  const params = [`${ymd(since)} 00:00:00`];
  let where = 'p.is_active = 1';
  if (cat && cat !== '*') { where += ' AND c.name = ?'; params.push(cat); }
  const limit = cat ? 300 : 36;
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.sell_price AS price, p.stock, u.name AS unit, c.name AS category, COALESCE(t.sold, 0) AS sold
     FROM products p JOIN units u ON u.id = p.unit_id JOIN categories c ON c.id = p.category_id
     LEFT JOIN (SELECT si.product_id, SUM(si.qty) AS sold FROM sale_items si JOIN sales s ON s.id = si.sale_id
                WHERE s.status = 'SELESAI' AND s.created_at >= ? GROUP BY si.product_id) t ON t.product_id = p.id
     WHERE ${where}
     ORDER BY ${cat ? 'p.name' : 'sold DESC, (p.stock > 0) DESC, p.name'} LIMIT ${limit}`, params);
  res.json(rows.map((r) => ({ ...r, price: Number(r.price), sold: Number(r.sold) })));
});

router.get('/api/products/search', async (req, res) => {
  const rows = await products.search(req.query.q, { limit: 15, activeOnly: req.query.all !== '1' });
  const isAdmin = req.user.role === 'ADMIN';
  res.json(rows.map((r) => ({ id: r.id, sku: r.sku, name: r.name, price: Number(r.sell_price), stock: r.stock, unit: r.unit,
    exact: !!r.exact, ...(isAdmin ? { cost: Number(r.cost_price) } : {}) })));
});

router.get('/api/members/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const like = `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
  const rows = await db.query(
    `SELECT m.id, m.member_no, m.name, m.employment_status, m.is_active,
       (SELECT COUNT(*) FROM vouchers v WHERE v.member_id = m.id AND v.status='AKTIF' AND v.issued_at <= NOW() AND v.expires_at >= NOW()) AS vouchers
     FROM members m WHERE m.name LIKE ? OR m.member_no = ? ORDER BY (m.member_no = ?) DESC, m.name LIMIT 10`,
    [like, /^\d+$/.test(q) ? Number(q) : -1, /^\d+$/.test(q) ? Number(q) : -1]);
  res.json(rows);
});

router.get('/api/members/:id/vouchers', async (req, res) => {
  const m = await db.one('SELECT id, member_no, name, is_active FROM members WHERE id = ?', [req.params.id]);
  if (!m) return res.status(404).json({ error: 'Anggota tidak ditemukan.' });
  const s = await vouchers.summaryForMember(m.id);
  res.json({ member: m, ...s, vouchers: s.vouchers.map((x) => ({ code: x.code, value: Number(x.face_value), expires_at: x.expires_at })) });
});

router.post('/api/sales', async (req, res) => {
  const result = await sales.checkout(req.body, req.user);
  res.status(201).json(result);
});

router.get('/sales', async (req, res) => {
  const period = resolvePeriod(req.query);
  const params = [`${period.from} 00:00:00`, `${period.to} 23:59:59`];
  let where = 's.created_at BETWEEN ? AND ?';
  if (req.user.role !== 'ADMIN') { where += ' AND s.user_id = ?'; params.push(req.user.id); }
  const q = String(req.query.q || '').trim();
  if (q) { where += ' AND (s.invoice_no LIKE ? OR m.name LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
  const rows = await db.query(
    `SELECT s.id, s.invoice_no, s.created_at, s.subtotal, s.voucher_applied, s.pay_method, s.status, s.voucher_count,
            u.name AS cashier, m.name AS member_name,
            (SELECT SUM(qty) FROM sale_items si WHERE si.sale_id = s.id) AS items
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN members m ON m.id = s.member_id
     WHERE ${where} ORDER BY s.id DESC LIMIT 500`, params);
  res.page('pos/sales', { title: 'Riwayat Transaksi', rows, period, q });
});

async function loadSale(req, res) {
  const sale = await sales.getSale(req.params.id);
  if (!sale || (req.user.role !== 'ADMIN' && sale.user_id !== req.user.id)) {
    res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Transaksi tidak ditemukan.' });
    return null;
  }
  return sale;
}

router.get('/sales/:id', async (req, res) => {
  const sale = await loadSale(req, res);
  if (sale) res.page('pos/sale', { title: sale.invoice_no, sale });
});

router.get('/sales/:id/receipt', async (req, res) => {
  const sale = await loadSale(req, res);
  if (!sale) return;
  let remaining = null;
  if (sale.member_id) remaining = (await vouchers.summaryForMember(sale.member_id));
  res.render('pos/receipt', { sale, remaining, copy: req.query.copy === '1', autoprint: req.query.print !== '0' });
});

router.post('/sales/:id/void', requireAdmin, async (req, res) => {
  const r = await sales.voidSale(Number(req.params.id), req.body.reason, req.user, req.ip);
  req.flash('success', `Transaksi ${r.invoiceNo} berhasil dibatalkan.`);
  res.redirect(`/sales/${req.params.id}`);
});

module.exports = router;
