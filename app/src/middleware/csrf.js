'use strict';
const crypto = require('crypto');

/** Token CSRF per sesi: form -> field _csrf, fetch -> header X-CSRF-Token. */
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrfToken = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  const a = Buffer.from(String(sent || ''));
  const b = Buffer.from(req.session.csrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const msg = 'Sesi formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.';
    if ((req.get('accept') || '').includes('application/json') || req.is('application/json')) return res.status(403).json({ error: msg });
    return res.status(403)[req.user ? 'page' : 'render']('errors/error', { title: 'Permintaan ditolak', status: 403, message: msg });
  }
  next();
}
module.exports = { csrf };
