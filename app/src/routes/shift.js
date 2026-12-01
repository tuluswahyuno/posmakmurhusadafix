'use strict';
const express = require('express');
const db = require('../db');
const shiftService = require('../services/shiftService');
const { resolvePeriod } = require('../services/reportService');
const router = express.Router();

const notFound = (res) => res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Shift tidak ditemukan.' });
const canSee = (user, sh) => user.role === 'ADMIN' || sh.user_id === user.id;

// Halaman shift saya: buka shift (jika belum) atau ringkasan + tutup shift
router.get('/shift', async (req, res) => {
  const cur = await shiftService.current(req.user.id);
  if (!cur) {
    const last = await db.one("SELECT id, shift_no, closed_at, counted_cash FROM shifts WHERE user_id = ? AND status = 'TUTUP' ORDER BY id DESC LIMIT 1", [req.user.id]);
    return res.page('shift/open', { title: 'Buka Shift', denoms: shiftService.DENOMS, last });
  }
  const sh = await shiftService.get(cur.id);
  res.page('shift/current', { title: 'Shift Saya', sh, denoms: shiftService.DENOMS });
});

router.post('/shift/open', async (req, res) => {
  const r = await shiftService.open(req.user, req.body);
  req.flash('success', `Shift ${r.shiftNo} dibuka dengan modal Rp ${r.openingCash.toLocaleString('id-ID')}. Selamat bertugas!`);
  res.redirect(req.body.next === 'pos' ? '/pos' : '/shift');
});

router.get('/api/shift/current', async (req, res) => {
  const cur = await shiftService.current(req.user.id);
  if (!cur) return res.json({ shift: null });
  const s = await shiftService.summarize(cur.id);
  res.json({ shift: { id: cur.id, shiftNo: cur.shift_no, openedAt: cur.opened_at, openingCash: Number(cur.opening_cash), ...s } });
});

router.post('/api/shift/open', async (req, res) => {
  const r = await shiftService.open(req.user, req.body);
  res.status(201).json(r);
});

router.post('/shift/:id/close', async (req, res) => {
  const r = await shiftService.close(Number(req.params.id), req.user, req.body);
  const d = r.difference;
  req.flash(d === 0 ? 'success' : 'info', `Shift ${r.shiftNo} ditutup. ${d === 0 ? 'Uang laci cocok.' : `Selisih ${d > 0 ? 'lebih' : 'kurang'} Rp ${Math.abs(d).toLocaleString('id-ID')}.`}`);
  res.redirect(`/shift/${r.id}?closed=1`);
});

// Riwayat shift: kasir melihat miliknya, admin melihat semua
router.get('/shift/riwayat', async (req, res) => {
  const period = resolvePeriod({ preset: 'month', ...req.query });
  const params = [`${period.from} 00:00:00`, `${period.to} 23:59:59`];
  let where = 's.opened_at BETWEEN ? AND ?';
  if (req.user.role !== 'ADMIN') { where += ' AND s.user_id = ?'; params.push(req.user.id); }
  const rows = await db.query(
    `SELECT s.*, u.name AS cashier_name,
       (SELECT COALESCE(SUM(IF(x.status='SELESAI', x.subtotal, 0)),0) FROM sales x WHERE x.shift_id = s.id) AS live_total,
       (SELECT COALESCE(SUM(IF(x.status='SELESAI' AND x.pay_method='TUNAI', x.amount_due, 0)),0) FROM sales x WHERE x.shift_id = s.id) AS live_cash
     FROM shifts s JOIN users u ON u.id = s.user_id WHERE ${where} ORDER BY s.status = 'BUKA' DESC, s.id DESC`, params);
  res.page('shift/history', { title: 'Riwayat Shift', rows, period });
});

router.get('/shift/:id', async (req, res) => {
  const sh = await shiftService.get(Number(req.params.id));
  if (!sh || !canSee(req.user, sh)) return notFound(res);
  res.page('shift/show', { title: sh.shift_no, sh, denoms: shiftService.DENOMS, justClosed: req.query.closed === '1' });
});

// Struk tutup shift untuk printer thermal
router.get('/shift/:id/struk', async (req, res) => {
  const sh = await shiftService.get(Number(req.params.id));
  if (!sh || !canSee(req.user, sh)) return res.status(404).send('Shift tidak ditemukan');
  res.render('shift/struk', { sh, denoms: shiftService.DENOMS, autoprint: req.query.print !== '0' });
});

module.exports = router;
