'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const { MySQLSessionStore } = require('./lib/sessionStore');
const config = require('./config');
const fmt = require('./lib/format');
const { icon } = require('./lib/icons');
const settings = require('./lib/settings');
const { AppError } = require('./lib/errors');
const { loadUser, requireLogin, wantsJson } = require('./middleware/auth');
const { csrf } = require('./middleware/csrf');
const { flash } = require('./middleware/flash');

/** Kembali ke halaman asal hanya jika masih di situs ini (cegah open redirect). */
function sameOriginBack(req) {
  try {
    const ref = new URL(req.get('referer') || '', `http://${req.get('host')}`);
    if (ref.host === req.get('host')) return ref.pathname + ref.search;
  } catch (_) { /* abaikan */ }
  return '/';
}

function createApp({ sessionStore } = {}) {
  const app = express();
  app.set('views', path.join(__dirname, 'views'));
  app.set('view engine', 'ejs');
  app.set('trust proxy', false);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'same-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      // Semua aset lokal; Alpine.js butuh 'unsafe-eval'. Tidak ada sumber eksternal yang diizinkan.
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'self'; object-src 'none'",
    });
    if (req.path !== '/login' && !req.path.startsWith('/static') && !req.path.startsWith('/vendor')) res.set('Cache-Control', 'no-store');
    next();
  });

  // Aset statis (semua lokal, tanpa CDN)
  const nm = (p) => path.join(config.root, 'node_modules', p);
  const staticOpts = { maxAge: config.isProduction ? '7d' : 0 };
  app.use('/static', express.static(path.join(__dirname, 'public'), staticOpts));
  app.use('/vendor/inter', express.static(nm('@fontsource-variable/inter'), staticOpts));
  // versi kode server yang sedang berjalan (tanpa login; hanya hash commit) — dipakai peluncur
  app.get('/api/version', (req, res) => res.json(require('./lib/version').STARTED));
  app.get('/favicon.ico', (req, res) => res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'img', 'favicon.svg')));
  app.get('/vendor/alpine.js', (req, res) => res.sendFile(nm('alpinejs/dist/cdn.min.js')));
  app.get('/vendor/chart.js', (req, res) => res.sendFile(nm('chart.js/dist/chart.umd.min.js')));

  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(express.json({ limit: '2mb' }));

  app.use(session({
    name: config.sessionCookie,
    secret: config.sessionSecret,
    store: sessionStore || new MySQLSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 12 * 60 * 60 * 1000 },
  }));

  app.use(flash);
  app.use(loadUser);
  app.use(async (req, res, next) => {
    res.locals.fmt = fmt;
    res.locals.icon = icon;
    res.locals.path = req.path;
    res.locals.query = req.query;
    res.locals.store = await settings.all();
    res.page = (view, locals = {}) => {
      res.render(view, locals, (err, html) => {
        if (err) return next(err);
        res.render('layout', { ...locals, body: html });
      });
    };
    next();
  });
  app.use(csrf);

  app.use(require('./routes/auth'));
  app.use(requireLogin);
  app.use(require('./routes/dashboard'));
  app.use(require('./routes/shift'));
  app.use(require('./routes/pos'));
  app.use(require('./routes/products'));
  app.use(require('./routes/purchases'));
  app.use(require('./routes/stock'));
  app.use(require('./routes/members'));
  app.use(require('./routes/reports'));
  app.use(require('./routes/admin'));
  app.use(require('./routes/pdf'));
  app.use(require('./routes/print'));

  app.use((req, res) => {
    if (wantsJson(req)) return res.status(404).json({ error: 'Tidak ditemukan.' });
    res.status(404).page('errors/error', { title: 'Halaman tidak ditemukan', status: 404, message: 'Halaman yang Anda cari tidak ada.' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const known = err instanceof AppError || err.code === 'ER_DUP_ENTRY';
    let status = err instanceof AppError ? err.status : 500;
    let message = err instanceof AppError ? err.message : 'Terjadi kesalahan pada server. Silakan coba lagi.';
    if (err.code === 'ER_DUP_ENTRY') { status = 409; message = 'Data yang sama sudah ada (duplikat).'; }
    if (!known) console.error(`[${fmt.nowSql()}] ${req.method} ${req.originalUrl}\n`, err);
    if (wantsJson(req)) {
      const { code, maxVouchers, forfeited, available, productId } = err;
      return res.status(status).json({ error: message, code, maxVouchers, forfeited, available, productId });
    }
    if (req.method === 'POST' && known && req.session) {
      req.flash('error', message);
      return res.redirect(sameOriginBack(req));
    }
    res.status(status);
    if (res.page && req.user) return res.page('errors/error', { title: 'Terjadi kesalahan', status, message });
    res.render('errors/error', { title: 'Terjadi kesalahan', status, message });
  });

  return app;
}

module.exports = { createApp };
