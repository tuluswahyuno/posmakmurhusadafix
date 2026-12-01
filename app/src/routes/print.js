'use strict';
/** Cetak struk langsung ke printer thermal dari server (tanpa dialog browser). */
const express = require('express');
const settings = require('../lib/settings');
const escpos = require('../lib/escpos');
const printer = require('../lib/printer');
const sales = require('../services/saleService');
const shifts = require('../services/shiftService');
const vouchers = require('../services/voucherService');
const { requireAdmin } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const router = express.Router();

/** Mode cetak saat ini: 'server' bila printer struk sudah dipilih, selain itu 'browser'. */
async function mode() {
  const name = await settings.get('receipt_printer');
  return { name: name || '', server: !!name };
}

router.get('/api/print/mode', async (req, res) => {
  const m = await mode();
  res.json({ mode: m.server ? 'server' : 'browser', printer: m.server ? await printer.resolvePrinter(m.name) : '', admin: req.user.role === 'ADMIN' });
});

router.get('/api/print/printers', requireAdmin, async (req, res) => {
  res.json({ printers: await printer.listPrinters({ fresh: true }) });
});

router.post('/api/print/test', requireAdmin, async (req, res) => {
  const saved = await settings.all();
  // pakai lebar kertas yang sedang dipilih di layar (walau belum disimpan)
  const store = { ...saved, paper_width: ['58', '80'].includes(String(req.body.paper_width)) ? String(req.body.paper_width) : saved.paper_width };
  const name = String(req.body.printer || store.receipt_printer || '').trim();
  const r = await printer.printRaw(name, escpos.testReceipt(store, name), 'Tes printer Husada Mart');
  res.status(r.ok ? 200 : 422).json(r);
});

router.post('/api/print/sale/:id', async (req, res) => {
  const m = await mode();
  if (!m.server) return res.json({ ok: false, mode: 'browser' });
  const sale = await sales.getSale(Number(req.params.id));
  if (!sale || (req.user.role !== 'ADMIN' && sale.user_id !== req.user.id)) return res.status(404).json({ ok: false, error: 'Transaksi tidak ditemukan.' });
  const store = await settings.all();
  const remaining = sale.member_id ? await vouchers.summaryForMember(sale.member_id) : null;
  const copy = !!req.body.copy;
  const r = await printer.printRaw(m.name, escpos.saleReceipt(sale, store, { copy, remaining }), `Struk ${sale.invoice_no}`);
  if (r.ok && copy) await audit({ userId: req.user.id, action: 'RECEIPT_REPRINT', entity: 'sale', entityId: sale.invoice_no });
  res.status(r.ok ? 200 : 422).json({ ...r, mode: 'server' });
});

router.post('/api/print/shift/:id', async (req, res) => {
  const m = await mode();
  if (!m.server) return res.json({ ok: false, mode: 'browser' });
  const sh = await shifts.get(Number(req.params.id));
  if (!sh || (req.user.role !== 'ADMIN' && sh.user_id !== req.user.id)) return res.status(404).json({ ok: false, error: 'Shift tidak ditemukan.' });
  const store = await settings.all();
  const r = await printer.printRaw(m.name, escpos.shiftReceipt(sh, store, shifts.DENOMS), `Tutup shift ${sh.shift_no}`);
  res.status(r.ok ? 200 : 422).json({ ...r, mode: 'server' });
});

module.exports = router;
