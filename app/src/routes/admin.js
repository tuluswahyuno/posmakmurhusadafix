'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const v = require('../lib/validate');
const settings = require('../lib/settings');
const { fail } = require('../lib/errors');
const { audit } = require('../lib/audit');
const fmt = require('../lib/format');
const { ym } = fmt;
const voucherService = require('../services/voucherService');
const legacyVouchers = require('../services/legacyVoucherService');
const { requireAdmin } = require('../middleware/auth');
const { runBackup, listBackups, backupPath } = require('../../scripts/backup');
const printer = require('../lib/printer');
const router = express.Router();
router.use(['/users', '/settings', '/master', '/vouchers', '/audit'], requireAdmin);

// ================= Pengguna =================
router.get('/users', async (req, res) => {
  const rows = await db.query('SELECT id, name, username, role, is_active, must_change_password, last_login_at, created_at FROM users ORDER BY role, name');
  res.page('users/index', { title: 'Pengguna', rows });
});

router.post('/users', async (req, res) => {
  const name = v.str(req.body.name, 'Nama', { max: 100 });
  const username = v.str(req.body.username, 'Username', { max: 50, min: 3 }).toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) fail('Username hanya boleh huruf kecil, angka, titik, minus, garis bawah.');
  const role = v.oneOf(req.body.role, 'Peran', ['ADMIN', 'KASIR']);
  const password = String(req.body.password || '');
  if (password.length < 8) fail('Password minimal 8 karakter.');
  if (await db.one('SELECT id FROM users WHERE username = ?', [username])) fail(`Username "${username}" sudah dipakai.`, 409);
  const r = await db.query('INSERT INTO users (name, username, password_hash, role, must_change_password) VALUES (?,?,?,?,1)',
    [name, username, await bcrypt.hash(password, 10), role]);
  await audit({ userId: req.user.id, action: 'USER_CREATE', entity: 'user', entityId: r.insertId, after: { name, username, role } });
  req.flash('success', `Pengguna ${username} dibuat. Password wajib diganti saat login pertama.`);
  res.redirect('/users');
});

router.post('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const before = await db.one('SELECT id, name, username, role, is_active FROM users WHERE id = ?', [id]);
  if (!before) fail('Pengguna tidak ditemukan.', 404);
  const name = v.str(req.body.name, 'Nama', { max: 100 });
  const role = v.oneOf(req.body.role, 'Peran', ['ADMIN', 'KASIR']);
  const isActive = v.bool(req.body.is_active) ? 1 : 0;
  if (id === req.user.id && (role !== 'ADMIN' || !isActive)) fail('Anda tidak bisa menurunkan peran atau menonaktifkan akun sendiri.');
  if (before.role === 'ADMIN' && (role !== 'ADMIN' || !isActive)) {
    const admins = await db.one("SELECT COUNT(*) AS n FROM users WHERE role='ADMIN' AND is_active=1 AND id <> ?", [id]);
    if (!admins.n) fail('Minimal harus ada satu admin aktif.');
  }
  await db.query('UPDATE users SET name=?, role=?, is_active=? WHERE id=?', [name, role, isActive, id]);
  if (!isActive) await db.query('DELETE FROM sessions WHERE data LIKE ? OR data LIKE ?', [`%"userId":${id},%`, `%"userId":${id}}%`]).catch(() => {});
  await audit({ userId: req.user.id, action: 'USER_UPDATE', entity: 'user', entityId: id, before, after: { name, role, is_active: isActive } });
  req.flash('success', 'Data pengguna disimpan.');
  res.redirect('/users');
});

router.post('/users/:id/reset', async (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body.password || '');
  if (password.length < 8) fail('Password minimal 8 karakter.');
  const u = await db.one('SELECT username FROM users WHERE id = ?', [id]);
  if (!u) fail('Pengguna tidak ditemukan.', 404);
  await db.query('UPDATE users SET password_hash=?, must_change_password=1, failed_attempts=0, locked_until=NULL WHERE id=?', [await bcrypt.hash(password, 10), id]);
  await audit({ userId: req.user.id, action: 'USER_RESET_PASSWORD', entity: 'user', entityId: id });
  req.flash('success', `Password ${u.username} direset. Wajib diganti saat login.`);
  res.redirect('/users');
});

// ================= Master: kategori, satuan, supplier =================
const MASTERS = {
  categories: { title: 'Kategori', table: 'categories', fields: [{ key: 'name', label: 'Nama kategori', max: 60 }], usedBy: 'SELECT COUNT(*) AS n FROM products WHERE category_id = ?' },
  units: { title: 'Satuan', table: 'units', fields: [{ key: 'name', label: 'Nama satuan', max: 30, upper: true }], usedBy: 'SELECT COUNT(*) AS n FROM products WHERE unit_id = ?' },
  suppliers: {
    title: 'Supplier', table: 'suppliers',
    fields: [{ key: 'name', label: 'Nama supplier', max: 100 }, { key: 'phone', label: 'Telepon', max: 30, optional: true }, { key: 'address', label: 'Alamat', max: 255, optional: true }],
    usedBy: 'SELECT COUNT(*) AS n FROM purchases WHERE supplier_id = ?',
  },
};
const getMaster = (type) => MASTERS[type] || fail('Data master tidak ditemukan.', 404);
const parseMaster = (m, body) => Object.fromEntries(m.fields.map((f) => {
  let val = v.str(body[f.key], f.label, { required: !f.optional, max: f.max });
  if (val && f.upper) val = val.toUpperCase();
  return [f.key, val];
}));

router.get('/master/:type', async (req, res) => {
  const m = getMaster(req.params.type);
  const rows = await db.query(`SELECT * FROM ${m.table} ORDER BY name`);
  for (const r of rows) r.used = (await db.one(m.usedBy, [r.id])).n;
  res.page('master/index', { title: m.title, m, type: req.params.type, rows, masters: MASTERS });
});

router.post('/master/:type', async (req, res) => {
  const m = getMaster(req.params.type);
  const d = parseMaster(m, req.body);
  await db.query(`INSERT INTO ${m.table} SET ?`, [d]);
  req.flash('success', `${m.title} "${d.name}" ditambahkan.`);
  res.redirect(`/master/${req.params.type}`);
});

router.post('/master/:type/:id', async (req, res) => {
  const m = getMaster(req.params.type);
  const d = parseMaster(m, req.body);
  await db.query(`UPDATE ${m.table} SET ? WHERE id = ?`, [d, Number(req.params.id)]);
  req.flash('success', `${m.title} disimpan.`);
  res.redirect(`/master/${req.params.type}`);
});

router.post('/master/:type/:id/delete', async (req, res) => {
  const m = getMaster(req.params.type);
  const id = Number(req.params.id);
  if ((await db.one(m.usedBy, [id])).n > 0) fail(`${m.title} sedang dipakai sehingga tidak bisa dihapus.`, 409);
  await db.query(`DELETE FROM ${m.table} WHERE id = ?`, [id]);
  req.flash('success', `${m.title} dihapus.`);
  res.redirect(`/master/${req.params.type}`);
});

// ================= Voucher =================
router.get('/vouchers', async (req, res) => {
  const runs = await db.query(
    `SELECT v.period, COUNT(*) AS total, SUM(v.status='TERPAKAI') AS used,
            SUM(v.status='AKTIF' AND v.issued_at <= NOW() AND v.expires_at >= NOW()) AS active,
            SUM(v.status='AKTIF' AND v.issued_at > NOW()) AS upcoming,
            SUM(v.status='KEDALUWARSA' OR (v.status='AKTIF' AND v.expires_at < NOW())) AS expired,
            SUM(v.face_value) AS value, MIN(v.expires_at) AS expires_at
     FROM vouchers v GROUP BY v.period ORDER BY v.period DESC`);
  const [totals] = await db.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(face_value),0) AS value FROM vouchers WHERE status='AKTIF' AND issued_at <= NOW() AND expires_at >= NOW()`);
  const [forfeit] = await db.query("SELECT COALESCE(SUM(voucher_forfeited),0) AS v, COALESCE(SUM(voucher_applied),0) AS a FROM sales WHERE status='SELESAI'");
  const [members] = await db.query('SELECT COUNT(*) AS n FROM members WHERE is_active = 1');
  // Penerbitan MANUAL: periode berjalan, atau bulan depan jika sudah masuk H-N
  const cfg = res.locals.store;
  const now = new Date();
  const current = ym();
  const early = Number(cfg.voucher_early_days ?? 3);
  const nextP = voucherService.nextPeriod(current);
  const done = new Set((await db.query('SELECT period FROM voucher_runs WHERE period IN (?)', [[current, nextP]])).map((r) => r.period));
  const candidates = [current, nextP].filter((p) => voucherService.issueWindow(p, now, cfg.voucher_start_period, early).ok);
  let target = candidates.find((p) => !done.has(p)) || candidates[candidates.length - 1];
  if (!target) target = cfg.voucher_start_period > nextP ? cfg.voucher_start_period : nextP;
  const win = voucherService.issueWindow(target, now, cfg.voucher_start_period, early);
  const run = await db.one('SELECT issued_count, run_at FROM voucher_runs WHERE period = ?', [target]);
  const [eligible] = await db.query(
    `SELECT COUNT(*) AS n FROM members m WHERE m.is_active = 1 AND m.joined_at <= ?
       AND NOT EXISTS (SELECT 1 FROM vouchers v WHERE v.member_id = m.id AND v.period = ?)`, [`${target}-01`, target]);
  const next = {
    period: target,
    started: win.ok,
    opensAt: win.opensAt,
    early: target > current,
    issued: !!run,
    runAt: run ? run.run_at : null,
    pendingMembers: Number(eligible.n),
    value: Number(cfg.voucher_value),
    validFrom: `${target}-01`,
    expires: voucherService.validity(target).expires,
  };
  const maxPeriod = voucherService.issueWindow(nextP, now, cfg.voucher_start_period, early).ok ? nextP : current;
  res.page('vouchers/index', { title: 'Voucher Anggota', runs, totals, forfeit, members, current, cfg, next, maxPeriod });
});

router.post('/vouchers/issue', async (req, res) => {
  const period = v.period(req.body.period, 'Periode');
  const n = await voucherService.issueForPeriod(period, { userId: req.user.id });
  req.flash('success', `Periode ${period}: ${n} voucher baru diterbitkan${n ? '' : ' (semua anggota aktif sudah punya)'}.`);
  res.redirect('/vouchers');
});

// ================= Voucher belum digunakan (voucher lama dari Excel + voucher sistem) =================
const pickYear = (q) => (/^20\d{2}$/.test(String(q.tahun || '')) ? String(q.tahun) : String(new Date().getFullYear()));

router.get('/vouchers/lama', (req, res) => res.redirect('/vouchers/belum'));

router.get('/vouchers/belum', async (req, res) => {
  const data = await legacyVouchers.unusedMatrix(pickYear(req.query));
  res.page('vouchers/unused', { title: 'Voucher Belum Digunakan', ...data });
});

// Unggah Excel daftar voucher lama (isi file dikirim apa adanya oleh browser)
router.post('/vouchers/belum/import', express.raw({ type: 'application/octet-stream', limit: '5mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) fail('Pilih file Excel (.xlsx) daftar voucher terlebih dahulu.');
  const r = await legacyVouchers.importFile(req.body, { userId: req.user.id });
  let msg = `${r.names} nama dimuat, ${r.pending} voucher belum diambil.`;
  if (r.fuzzy.length) msg += ` ${r.fuzzy.length} nama dicocokkan lewat kemiripan ejaan.`;
  if (r.unmatched.length) msg += ` ${r.unmatched.length} nama tidak ada di Data Anggota.`;
  req.flash('success', msg);
  res.json({ ok: true, ...r });
});

router.get('/vouchers/belum/export', async (req, res) => {
  const { year, periods, rows, perPeriod, totals } = await legacyVouchers.unusedMatrix(pickYear(req.query));
  const onlyPending = req.query.semua !== '1';
  const list = onlyPending ? rows.filter((r) => r.pending > 0) : rows;
  const month = (p) => fmt.BULAN[Number(p.slice(5, 7)) - 1];
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = res.locals.store.store_name;
  const ws = wb.addWorksheet(`Voucher ${year}`);
  ws.addRow([res.locals.store.store_name]).font = { bold: true, size: 14 };
  ws.addRow([`Voucher belum digunakan tahun ${year}${onlyPending ? '' : ' (semua anggota)'}`]).font = { bold: true, size: 12 };
  ws.addRow([`Per ${fmt.longDate(fmt.ymd())} - ${totals.pending} voucher belum digunakan oleh ${totals.withPending} anggota`]);
  ws.addRow([]);
  const header = ws.addRow(['No. Anggota', 'Nama', ...periods.map(month), 'Belum Digunakan', 'Bulan Belum Digunakan']);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2F6B' } }; });
  const mark = (c) => (!c ? '-' : c.state === 'SUDAH' ? 'SDH' : c.state === 'HANGUS' ? 'HANGUS' : 'BLM');
  for (const r of list) {
    ws.addRow([r.memberNo ?? '', r.name, ...periods.map((p) => mark(r.cells[p])), r.pending,
      periods.filter((p) => r.cells[p] && r.cells[p].state === 'BELUM').map(month).join(', ')]);
  }
  ws.addRow(['', 'JUMLAH BELUM DIGUNAKAN', ...periods.map((p) => perPeriod[p]), totals.pending, '']).font = { bold: true };
  ws.getColumn(1).width = 12; ws.getColumn(2).width = 42;
  periods.forEach((p, i) => { ws.getColumn(i + 3).width = 12; ws.getColumn(i + 3).alignment = { horizontal: 'center' }; });
  ws.getColumn(periods.length + 3).width = 16; ws.getColumn(periods.length + 4).width = 60;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="voucher-belum-digunakan_${year}_${fmt.ymd()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// Voucher lama: tandai sudah diambil / batalkan (dipanggil dari tabel, JSON)
router.post('/vouchers/belum/:id', async (req, res) => {
  const r = await legacyVouchers.setTaken(v.int(req.params.id, 'ID', { min: 1 }), v.bool(req.body.taken), req.user.id);
  res.json({ ok: true, ...r });
});

// ================= Pengaturan =================
router.get('/settings', async (req, res) => {
  res.page('settings/index', { title: 'Pengaturan', cfg: await settings.all(), backups: listBackups(), printers: await printer.listPrinters({ fresh: true }), defaultPrinter: await printer.defaultPrinter(), DEFAULT_PRINTER: printer.DEFAULT_PRINTER, isWindows: printer.isWindows });
});

router.post('/settings', async (req, res) => {
  const before = await settings.all();
  const wantPrinter = String(req.body.receipt_printer || '').trim();
  if (wantPrinter && wantPrinter !== printer.DEFAULT_PRINTER && wantPrinter !== before.receipt_printer && !(await printer.listPrinters({ fresh: true })).includes(wantPrinter)) fail('Printer struk yang dipilih tidak ditemukan di Windows.');
  const d = {
    store_name: v.str(req.body.store_name, 'Nama toko', { max: 60 }),
    store_address: v.str(req.body.store_address, 'Alamat', { required: false, max: 150 }) || '',
    store_phone: v.str(req.body.store_phone, 'Telepon', { required: false, max: 30 }) || '',
    receipt_footer: v.str(req.body.receipt_footer, 'Footer struk', { required: false, max: 150 }) || '',
    paper_width: v.oneOf(String(req.body.paper_width), 'Lebar kertas', ['58', '80']),
    voucher_value: String(v.int(req.body.voucher_value, 'Nominal voucher', { min: 1000, max: 10000000 })),
    voucher_start_period: v.period(req.body.voucher_start_period, 'Periode mulai voucher'),
    allow_negative_stock: v.bool(req.body.allow_negative_stock) ? '1' : '0',
    voucher_allow_forfeit: v.bool(req.body.voucher_allow_forfeit) ? '1' : '0',
    receipt_printer: wantPrinter,
    voucher_early_days: String(v.int(req.body.voucher_early_days ?? 3, 'Terbitkan lebih awal', { min: 0, max: 10 })),
  };
  await settings.set(d);
  await audit({ userId: req.user.id, action: 'SETTINGS_UPDATE', entity: 'settings', before, after: d });
  req.flash('success', 'Pengaturan disimpan.');
  res.redirect('/settings');
});

// Simpan langsung (tanpa tombol Simpan) untuk lebar kertas & printer struk
router.post('/api/settings/struk', requireAdmin, async (req, res) => {
  const before = await settings.all();
  const d = {};
  if (req.body.paper_width !== undefined) d.paper_width = v.oneOf(String(req.body.paper_width), 'Lebar kertas', ['58', '80']);
  if (req.body.receipt_printer !== undefined) {
    const name = String(req.body.receipt_printer || '').trim();
    if (name && name !== printer.DEFAULT_PRINTER && name !== before.receipt_printer && !(await printer.listPrinters({ fresh: true })).includes(name)) fail('Printer struk yang dipilih tidak ditemukan di Windows.');
    d.receipt_printer = name;
  }
  if (!Object.keys(d).length) fail('Tidak ada yang disimpan.');
  await settings.set(d);
  await audit({ userId: req.user.id, action: 'SETTINGS_UPDATE', entity: 'settings', before: Object.fromEntries(Object.keys(d).map((k) => [k, before[k]])), after: d });
  res.json({ ok: true, saved: d });
});

router.post('/settings/backup', async (req, res) => {
  try {
    const file = await runBackup();
    await audit({ userId: req.user.id, action: 'BACKUP', entity: 'backup', entityId: file });
    req.flash('success', `Backup berhasil: ${file}`);
  } catch (e) {
    console.error('[backup] gagal:', e.message);
    req.flash('error', e.message);
  }
  res.redirect('/settings');
});

// Unduh file backup (admin saja — /settings dilindungi requireAdmin)
router.get('/settings/backup/:name', async (req, res) => {
  const full = backupPath(req.params.name);
  if (!full) { req.flash('error', 'File backup tidak ditemukan.'); return res.redirect('/settings'); }
  await audit({ userId: req.user.id, action: 'BACKUP_DOWNLOAD', entity: 'backup', entityId: req.params.name });
  res.download(full, req.params.name);
});

// ================= Audit log =================
router.get('/audit', async (req, res) => {
  const rows = await db.query(
    `SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 300`);
  res.page('settings/audit', { title: 'Audit Log', rows });
});

module.exports = router;
