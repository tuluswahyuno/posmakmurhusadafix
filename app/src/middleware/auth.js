'use strict';
const db = require('../db');

/** Muat user dari sesi; paksa login & ganti password awal. */
async function loadUser(req, res, next) {
  res.locals.user = null;
  if (req.session && req.session.userId) {
    const u = await db.one('SELECT id, name, username, role, is_active, must_change_password FROM users WHERE id = ?', [req.session.userId]);
    if (u && u.is_active) {
      req.user = u;
      res.locals.user = u;
    } else {
      req.session.userId = null;
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    if (wantsJson(req)) return res.status(401).json({ error: 'Sesi berakhir. Silakan login kembali.' });
    return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  }
  if (req.user.must_change_password && !req.path.startsWith('/password') && req.path !== '/logout') {
    if (wantsJson(req)) return res.status(403).json({ error: 'Ganti password terlebih dahulu.' });
    return res.redirect('/password');
  }
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    if (wantsJson(req)) return res.status(403).json({ error: 'Anda tidak memiliki akses ke fitur ini.' });
    return res.status(403).page('errors/error', { title: 'Akses ditolak', status: 403, message: 'Anda tidak memiliki akses ke halaman ini.' });
  }
  next();
};
const requireAdmin = requireRole('ADMIN');

function wantsJson(req) {
  return req.xhr || (req.get('accept') || '').includes('application/json') || req.is('application/json');
}

module.exports = { loadUser, requireLogin, requireRole, requireAdmin, wantsJson };
