'use strict';
const express = require('express');
const db = require('../db');
const v = require('../lib/validate');
const { fail } = require('../lib/errors');
const { audit } = require('../lib/audit');
const { ymd, ym } = require('../lib/format');
const voucherService = require('../services/voucherService');
const legacyVouchers = require('../services/legacyVoucherService');
const { requireAdmin } = require('../middleware/auth');
const router = express.Router();
router.use('/members', requireAdmin);

function parse(body) {
  return {
    member_no: v.int(body.member_no, 'No. anggota', { min: 1, max: 999999 }),
    name: v.str(body.name, 'Nama', { max: 150 }).replace(/\s+/g, ' '),
    employment_status: v.str(body.employment_status, 'Status kepegawaian', { required: false, max: 50 }),
    phone: v.str(body.phone, 'No. HP', { required: false, max: 30 }),
    joined_at: v.date(body.joined_at, 'Tanggal bergabung'),
    is_active: v.bool(body.is_active) ? 1 : 0,
  };
}

router.get('/members', async (req, res) => {
  const rows = await db.query(
    `SELECT m.*,
       (SELECT COUNT(*) FROM vouchers v WHERE v.member_id = m.id AND v.status='AKTIF' AND v.issued_at <= NOW() AND v.expires_at >= NOW()) AS vouchers_active,
       (SELECT COALESCE(SUM(face_value),0) FROM vouchers v WHERE v.member_id = m.id AND v.status='AKTIF' AND v.issued_at <= NOW() AND v.expires_at >= NOW()) AS vouchers_value,
       COALESCE(sp.trx, 0) AS sales_count, COALESCE(sp.total, 0) AS sales_total,
       (SELECT COUNT(*) FROM legacy_vouchers lv WHERE lv.member_id = m.id AND lv.status = 'BELUM' AND NOT EXISTS (SELECT 1 FROM vouchers v WHERE v.member_id = lv.member_id AND v.period = lv.period)) AS legacy_pending,
       (SELECT MIN(LEFT(lv.period, 4)) FROM legacy_vouchers lv WHERE lv.member_id = m.id AND lv.status = 'BELUM' AND NOT EXISTS (SELECT 1 FROM vouchers v WHERE v.member_id = lv.member_id AND v.period = lv.period)) AS legacy_year
     FROM members m
     LEFT JOIN (SELECT member_id, COUNT(*) AS trx, SUM(subtotal) AS total FROM sales WHERE status = 'SELESAI' AND member_id IS NOT NULL GROUP BY member_id) sp ON sp.member_id = m.id
     ORDER BY m.member_no`);
  res.page('members/index', { title: 'Anggota', rows });
});

router.get('/members/new', async (req, res) => {
  const next = await db.one('SELECT COALESCE(MAX(member_no),0) + 1 AS n FROM members');
  res.page('members/form', { title: 'Tambah Anggota', member: { member_no: next.n, joined_at: ymd(), is_active: 1 }, isNew: true });
});

router.post('/members', async (req, res) => {
  const d = parse(req.body);
  if (await db.one('SELECT id FROM members WHERE member_no = ?', [d.member_no])) fail(`No. anggota ${d.member_no} sudah dipakai.`, 409);
  const r = await db.query('INSERT INTO members SET ?', [d]);
  await audit({ userId: req.user.id, action: 'MEMBER_CREATE', entity: 'member', entityId: r.insertId, after: d });
  req.flash('success', `Anggota ${d.name} ditambahkan. Voucher otomatis terbit mulai bulan depan.`);
  res.redirect(`/members/${r.insertId}`);
});

router.get('/members/:id', async (req, res) => {
  const member = await db.one('SELECT * FROM members WHERE id = ?', [req.params.id]);
  if (!member) return res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Anggota tidak ditemukan.' });
  const vouchers = await db.query(
    `SELECT v.*, s.invoice_no, IF(v.status='AKTIF' AND v.expires_at < NOW(), 'KEDALUWARSA', IF(v.status='AKTIF' AND v.issued_at > NOW(), 'BELUM', v.status)) AS real_status
     FROM vouchers v LEFT JOIN sales s ON s.id = v.sale_id WHERE v.member_id = ? ORDER BY v.period DESC`, [member.id]);
  const sales = await db.query(
    `SELECT id, invoice_no, created_at, subtotal, voucher_count, voucher_applied, status FROM sales
     WHERE member_id = ? ORDER BY id DESC LIMIT 50`, [member.id]);
  const summary = await voucherService.summaryForMember(member.id);
  const hasCurrent = vouchers.some((x) => x.period === ym());
  const spending = await db.one(
    `SELECT COUNT(*) AS trx, COALESCE(SUM(subtotal), 0) AS total, COALESCE(SUM(voucher_applied), 0) AS voucher,
            COALESCE(SUM(IF(created_at >= ?, subtotal, 0)), 0) AS this_year
     FROM sales WHERE member_id = ? AND status = 'SELESAI'`, [`${ym().slice(0, 4)}-01-01 00:00:00`, member.id]);
  const legacyPending = await legacyVouchers.pendingForMember(member.id);
  res.page('members/show', { title: member.name, member, vouchers, sales, summary, hasCurrent, currentPeriod: ym(), spending, legacyPending });
});

router.get('/members/:id/edit', async (req, res) => {
  const member = await db.one('SELECT * FROM members WHERE id = ?', [req.params.id]);
  if (!member) return res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Anggota tidak ditemukan.' });
  res.page('members/form', { title: 'Ubah Anggota', member, isNew: false });
});

router.post('/members/:id', async (req, res) => {
  const id = Number(req.params.id);
  const before = await db.one('SELECT * FROM members WHERE id = ?', [id]);
  if (!before) fail('Anggota tidak ditemukan.', 404);
  const d = parse(req.body);
  if (await db.one('SELECT id FROM members WHERE member_no = ? AND id <> ?', [d.member_no, id])) fail(`No. anggota ${d.member_no} sudah dipakai.`, 409);
  await db.query('UPDATE members SET ? WHERE id = ?', [d, id]);
  await audit({ userId: req.user.id, action: 'MEMBER_UPDATE', entity: 'member', entityId: id, before, after: d });
  req.flash('success', 'Data anggota disimpan.');
  res.redirect(`/members/${id}`);
});

router.post('/members/:id/delete', async (req, res) => {
  const id = Number(req.params.id);
  const used = await db.one('SELECT (SELECT COUNT(*) FROM vouchers WHERE member_id = ?) + (SELECT COUNT(*) FROM sales WHERE member_id = ?) AS n', [id, id]);
  if (used.n > 0) fail('Anggota sudah memiliki riwayat voucher/transaksi. Nonaktifkan saja.', 409);
  const before = await db.one('SELECT * FROM members WHERE id = ?', [id]);
  await db.query('DELETE FROM members WHERE id = ?', [id]);
  await audit({ userId: req.user.id, action: 'MEMBER_DELETE', entity: 'member', entityId: id, before });
  req.flash('success', 'Anggota dihapus.');
  res.redirect('/members');
});

// Terbitkan voucher bulan berjalan secara manual (V-15)
router.post('/members/:id/issue-voucher', async (req, res) => {
  const n = await voucherService.issueForPeriod(ym(), { userId: req.user.id, memberId: Number(req.params.id) });
  req.flash(n ? 'success' : 'info', n ? 'Voucher bulan ini berhasil diterbitkan.' : 'Voucher bulan ini sudah ada atau anggota nonaktif.');
  res.redirect(`/members/${req.params.id}`);
});

module.exports = router;
