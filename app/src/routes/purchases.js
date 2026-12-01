'use strict';
const express = require('express');
const db = require('../db');
const purchaseService = require('../services/purchaseService');
const { requireAdmin } = require('../middleware/auth');
const { resolvePeriod } = require('../services/reportService');
const { ymd } = require('../lib/format');
const router = express.Router();
router.use(['/purchases', '/api/purchases'], requireAdmin);

router.get('/purchases', async (req, res) => {
  const period = resolvePeriod({ preset: 'month', ...req.query });
  const rows = await db.query(
    `SELECT p.*, s.name AS supplier_name, u.name AS user_name,
       (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS items
     FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.user_id
     WHERE p.purchase_date BETWEEN ? AND ? ORDER BY p.purchase_date DESC, p.id DESC`, [period.from, period.to]);
  res.page('purchases/index', { title: 'Pembelian Barang', rows, period });
});

router.get('/purchases/new', async (req, res) => {
  const suppliers = await db.query('SELECT id, name FROM suppliers ORDER BY name');
  const categories = await db.query('SELECT id, name FROM categories ORDER BY name');
  const units = await db.query('SELECT id, name FROM units ORDER BY name');
  res.page('purchases/form', { title: 'Input Pembelian', suppliers, categories, units, today: ymd() });
});

router.post('/api/purchases', async (req, res) => {
  const r = await purchaseService.create(req.body, req.user);
  req.flash('success', `Pembelian ${r.purchaseNo} tersimpan. Stok & HPP sudah diperbarui.`);
  res.status(201).json(r);
});

router.get('/purchases/:id', async (req, res) => {
  const pur = await purchaseService.get(req.params.id);
  if (!pur) return res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Pembelian tidak ditemukan.' });
  res.page('purchases/show', { title: pur.purchase_no, pur });
});

router.post('/purchases/:id/cancel', async (req, res) => {
  const r = await purchaseService.cancel(Number(req.params.id), req.body.reason, req.user);
  req.flash('success', `Pembelian ${r.purchaseNo} dibatalkan.`);
  res.redirect(`/purchases/${req.params.id}`);
});

module.exports = router;
