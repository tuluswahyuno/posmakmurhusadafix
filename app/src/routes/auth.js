'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { audit } = require('../lib/audit');
const { nowSql } = require('../lib/format');

const router = express.Router();
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

// Hanya path relatif di situs ini: tolak '//', '/\', skema, dan karakter kontrol (cegah open redirect)
function safeNext(n) {
  if (typeof n !== 'string' || n.length === 0 || n.length > 300) return null;
  if (n[0] !== '/' || n[1] === '/' || n[1] === '\\') return null;
  if (n.includes('\\') || /[\s\x00-\x1f]/.test(n)) return null;
  return n;
}

// Pembatas percobaan login per IP (memori): maks 20 percobaan gagal / 10 menit
const ipFails = new Map();
const IP_WINDOW = 10 * 60 * 1000;
const IP_MAX = 20;
const DUMMY_HASH = bcrypt.hashSync('dummy-password', 10);
function ipBlocked(ip) {
  const e = ipFails.get(ip);
  if (!e || Date.now() - e.first > IP_WINDOW) { ipFails.delete(ip); return false; }
  return e.count >= IP_MAX;
}
function ipFail(ip) {
  const e = ipFails.get(ip);
  if (!e || Date.now() - e.first > IP_WINDOW) ipFails.set(ip, { first: Date.now(), count: 1 });
  else e.count += 1;
  if (ipFails.size > 5000) ipFails.clear();
}

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('auth/login', { title: 'Masuk', next: safeNext(req.query.next) || '', error: null, username: '' });
});

router.post('/login', async (req, res, nextFn) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const next = safeNext(req.body.next);
  const show = (error) => res.status(401).render('auth/login', { title: 'Masuk', next: next || '', error, username });
  if (!username || !password) return show('Username dan password wajib diisi.');
  if (ipBlocked(req.ip)) return show('Terlalu banyak percobaan login dari perangkat ini. Coba lagi dalam 10 menit.');

  const u = await db.one('SELECT * FROM users WHERE username = ?', [username]);
  if (!u || !u.is_active) {
    ipFail(req.ip);
    await bcrypt.compare(password, DUMMY_HASH); // samakan waktu respons agar username tidak bisa ditebak
    return show('Username atau password salah.');
  }
  if (u.locked_until && u.locked_until > nowSql()) return show(`Akun dikunci sementara karena terlalu banyak percobaan. Coba lagi dalam ${LOCK_MINUTES} menit.`);

  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) {
    ipFail(req.ip);
    const attempts = u.failed_attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await db.query('UPDATE users SET failed_attempts = 0, locked_until = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?', [LOCK_MINUTES, u.id]);
      await audit({ userId: u.id, action: 'LOGIN_LOCKED', entity: 'user', entityId: u.id, ip: req.ip });
      return show(`Terlalu banyak percobaan gagal. Akun dikunci ${LOCK_MINUTES} menit.`);
    }
    await db.query('UPDATE users SET failed_attempts = ? WHERE id = ?', [attempts, u.id]);
    return show('Username atau password salah.');
  }

  ipFails.delete(req.ip);
  await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW() WHERE id = ?', [u.id]);
  await audit({ userId: u.id, action: 'LOGIN', entity: 'user', entityId: u.id, ip: req.ip });
  req.session.regenerate((err) => {
    if (err) return nextFn(err);
    req.session.userId = u.id;
    req.session.save(() => res.redirect(next || (u.role === 'KASIR' ? '/pos' : '/')));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie(require('../config').sessionCookie);
    res.redirect('/login');
  });
});

router.get('/password', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.page('auth/password', { title: 'Ganti Password', error: null, forced: !!req.user.must_change_password });
});

router.post('/password', async (req, res) => {
  if (!req.user) return res.redirect('/login');
  const { current, password, confirm } = req.body;
  const forced = !!req.user.must_change_password;
  const show = (error) => res.status(400).page('auth/password', { title: 'Ganti Password', error, forced });
  const u = await db.one('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(String(current || ''), u.password_hash))) return show('Password saat ini salah.');
  const pw = String(password || '');
  if (pw.length < 8) return show('Password baru minimal 8 karakter.');
  if (pw !== String(confirm || '')) return show('Konfirmasi password tidak sama.');
  if (await bcrypt.compare(pw, u.password_hash)) return show('Password baru harus berbeda dari password lama.');
  await db.query('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [await bcrypt.hash(pw, 10), req.user.id]);
  await audit({ userId: req.user.id, action: 'PASSWORD_CHANGE', entity: 'user', entityId: req.user.id, ip: req.ip });
  req.flash('success', 'Password berhasil diganti.');
  res.redirect(req.user.role === 'KASIR' ? '/pos' : '/');
});

module.exports = router;
