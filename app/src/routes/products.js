'use strict';
const express = require('express');
const db = require('../db');
const productService = require('../services/productService');
const { requireAdmin } = require('../middleware/auth');
const router = express.Router();

const lookups = async () => ({
  categories: await db.query('SELECT id, name FROM categories ORDER BY name'),
  units: await db.query('SELECT id, name FROM units ORDER BY name'),
});
const notFound = (res) => res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Barang tidak ditemukan.' });

router.get('/products', requireAdmin, async (req, res) => {
  const rows = await db.query(
    `SELECT p.*, c.name AS category, u.name AS unit,
       (SELECT GROUP_CONCAT(barcode SEPARATOR ', ') FROM product_barcodes b WHERE b.product_id = p.id) AS barcodes
     FROM products p JOIN categories c ON c.id = p.category_id JOIN units u ON u.id = p.unit_id ORDER BY p.name`);
  res.page('products/index', { title: 'Data Barang', rows, ...(await lookups()) });
});

router.get('/products/new', requireAdmin, async (req, res) => {
  res.page('products/form', { title: 'Tambah Barang', product: null, barcodes: '', ...(await lookups()) });
});

router.post('/products', requireAdmin, async (req, res) => {
  const r = await productService.create(req.body, req.user);
  req.flash('success', `Barang ${r.sku} berhasil ditambahkan.`);
  res.redirect(req.body.again ? '/products/new' : `/products/${r.id}`);
});

// Tambah barang cepat dari form pembelian
router.post('/api/products', requireAdmin, async (req, res) => {
  const r = await productService.create(req.body, req.user);
  const p = await db.one('SELECT id, sku, name, sell_price, cost_price, stock FROM products WHERE id = ?', [r.id]);
  res.status(201).json({ id: p.id, sku: p.sku, name: p.name, price: Number(p.sell_price), cost: Number(p.cost_price), stock: p.stock });
});

async function findProduct(id) {
  return db.one(`SELECT p.*, c.name AS category, u.name AS unit FROM products p
    JOIN categories c ON c.id = p.category_id JOIN units u ON u.id = p.unit_id WHERE p.id = ?`, [id]);
}

router.get('/products/:id', requireAdmin, async (req, res) => {
  const product = await findProduct(req.params.id);
  if (!product) return notFound(res);
  const barcodes = await db.query('SELECT barcode FROM product_barcodes WHERE product_id = ? ORDER BY id', [product.id]);
  const movements = await db.query(
    `SELECT m.*, u.name AS user_name FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.product_id = ? ORDER BY m.id DESC LIMIT 300`, [product.id]);
  const prices = await db.query(
    `SELECT h.*, u.name AS user_name FROM price_histories h LEFT JOIN users u ON u.id = h.user_id
     WHERE h.product_id = ? ORDER BY h.id DESC LIMIT 100`, [product.id]);
  res.page('products/show', { title: product.name, product, barcodes, movements, prices });
});

router.get('/products/:id/edit', requireAdmin, async (req, res) => {
  const product = await findProduct(req.params.id);
  if (!product) return notFound(res);
  const barcodes = (await db.query('SELECT barcode FROM product_barcodes WHERE product_id = ? ORDER BY id', [product.id])).map((b) => b.barcode).join('\n');
  res.page('products/form', { title: 'Ubah Barang', product, barcodes, ...(await lookups()) });
});

router.post('/products/:id', requireAdmin, async (req, res) => {
  await productService.update(Number(req.params.id), req.body, req.user);
  req.flash('success', 'Data barang berhasil disimpan.');
  res.redirect(`/products/${req.params.id}`);
});

router.post('/products/:id/delete', requireAdmin, async (req, res) => {
  await productService.remove(Number(req.params.id), req.user);
  req.flash('success', 'Barang berhasil dihapus.');
  res.redirect('/products');
});

// ---- Pengaturan harga ----
router.get('/prices', requireAdmin, async (req, res) => {
  const rows = await db.query(
    `SELECT p.id, p.sku, p.name, p.cost_price, p.sell_price, p.stock, c.name AS category
     FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 ORDER BY p.name`);
  const history = await db.query(
    `SELECT h.*, p.name, u.name AS user_name FROM price_histories h JOIN products p ON p.id = h.product_id
     LEFT JOIN users u ON u.id = h.user_id ORDER BY h.id DESC LIMIT 50`);
  res.page('products/prices', { title: 'Atur Harga', rows, history });
});

router.post('/api/prices', requireAdmin, async (req, res) => {
  const changed = await productService.setPrices(req.body.rows || [], req.user, req.body.reason);
  res.json({ changed });
});

module.exports = router;
