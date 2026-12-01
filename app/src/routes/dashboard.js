'use strict';
const express = require('express');
const db = require('../db');
const reports = require('../services/reportService');
const { ymd } = require('../lib/format');
const router = express.Router();

router.get('/', async (req, res) => {
  if (req.user.role !== 'ADMIN') return res.redirect('/pos');
  const data = await reports.dashboard();
  res.page('dashboard', { title: 'Dashboard', data });
});

/**
 * Rekap Saya — ringkasan setoran kasir yang sedang login untuk satu tanggal:
 * berapa transaksi dilayani dan berapa uang TUNAI yang harus disetor.
 */
router.get('/rekap-saya', async (req, res) => {
  const today = ymd();
  let date = String(req.query.date || today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date > today) date = today;
  const range = [`${date} 00:00:00`, `${date} 23:59:59`];
  const r = await reports.cashierRecap(date, date, req.user.id);
  const rows = await db.query(
    `SELECT s.id, s.invoice_no, s.created_at, s.subtotal, s.pay_method, s.amount_due, s.voucher_applied, s.voucher_count,
            s.amount_paid, s.change_amount, s.status, m.name AS member_name,
            (SELECT SUM(qty) FROM sale_items WHERE sale_id = s.id) AS items
     FROM sales s LEFT JOIN members m ON m.id = s.member_id
     WHERE s.user_id = ? AND s.created_at BETWEEN ? AND ? ORDER BY s.id`, [req.user.id, ...range]);
  const totals = r.totals || {};
  const voids = rows.filter((x) => x.status === 'VOID');
  res.page('recap', { title: 'Rekap Saya', totals, rows, voids, date, today });
});

module.exports = router;
