'use strict';
const express = require('express');
const db = require('../db');
const stockService = require('../services/stockService');
const { requireAdmin } = require('../middleware/auth');
const router = express.Router();

// Cek stok — kasir & admin (harga beli hanya tampil untuk admin di view)
router.get('/stock', async (req, res) => {
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.stock, p.min_stock, p.sell_price, p.cost_price, c.name AS category, u.name AS unit,
       (SELECT GROUP_CONCAT(barcode SEPARATOR ' ') FROM product_barcodes b WHERE b.product_id = p.id) AS barcodes
     FROM products p JOIN categories c ON c.id = p.category_id JOIN units u ON u.id = p.unit_id
     WHERE p.is_active = 1 ORDER BY p.name`);
  if (req.user.role !== 'ADMIN') rows.forEach((r) => { delete r.cost_price; });
  const categories = await db.query('SELECT name FROM categories ORDER BY name');
  res.page('stock/index', { title: 'Cek Stok', rows, categories });
});

router.get('/stock/adjust', requireAdmin, async (req, res) => {
  const recent = await db.query(
    `SELECT a.*, p.name, p.sku, u.name AS user_name FROM stock_adjustments a JOIN products p ON p.id = a.product_id
     JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 30`);
  let product = null;
  if (req.query.product) product = await db.one('SELECT id, sku, name, stock FROM products WHERE id = ?', [req.query.product]);
  res.page('stock/adjust', { title: 'Penyesuaian Stok', recent, reasons: stockService.ADJ_REASONS, product });
});

router.post('/stock/adjust', requireAdmin, async (req, res) => {
  const sign = req.body.direction === 'out' ? -1 : 1;
  const qty = String(req.body.qty || '').trim();
  const r = await stockService.adjust({
    productId: req.body.productId,
    qtyChange: /^\d+$/.test(qty) ? sign * Number(qty) : qty,
    reason: req.body.reason,
    note: req.body.note,
  }, req.user);
  req.flash('success', `Penyesuaian ${r.adjNo} tersimpan. Stok sekarang ${r.stock}.`);
  res.redirect('/stock/adjust');
});

router.get('/stock/opname', requireAdmin, async (req, res) => {
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.stock, p.cost_price, c.name AS category FROM products p
     JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 ORDER BY p.name`);
  const history = await db.query(
    `SELECT o.id, o.opname_no, o.notes, o.created_at, u.name AS user_name, COUNT(i.id) AS items,
            COALESCE(SUM(i.diff_qty <> 0), 0) AS changed, COALESCE(SUM(i.diff_qty * i.cost_price), 0) AS value
     FROM stock_opnames o JOIN users u ON u.id = o.user_id LEFT JOIN stock_opname_items i ON i.opname_id = o.id
     GROUP BY o.id, u.name ORDER BY o.id DESC LIMIT 20`);
  res.page('stock/opname', { title: 'Stok Opname', rows, history });
});

router.post('/api/stock/opname', requireAdmin, async (req, res) => {
  const r = await stockService.opname(req.body, req.user);
  req.flash('success', `Stok opname ${r.opnameNo} selesai: ${r.items} barang dihitung, ${r.changed} disesuaikan.`);
  res.status(201).json(r);
});

router.get('/stock/opname/:id', requireAdmin, async (req, res) => {
  const op = await db.one('SELECT o.*, u.name AS user_name FROM stock_opnames o JOIN users u ON u.id = o.user_id WHERE o.id = ?', [req.params.id]);
  if (!op) return res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Data opname tidak ditemukan.' });
  const items = await db.query(
    `SELECT i.*, p.sku, p.name FROM stock_opname_items i JOIN products p ON p.id = i.product_id
     WHERE i.opname_id = ? ORDER BY (i.diff_qty = 0), p.name`, [op.id]);
  res.page('stock/opname-show', { title: op.opname_no, op, items });
});

module.exports = router;
