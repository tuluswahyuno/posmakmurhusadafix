'use strict';
const express = require('express');
// exceljs dimuat saat ekspor pertama (server lebih cepat menyala)
const { REPORTS, resolvePeriod } = require('../services/reportService');
const { requireAdmin } = require('../middleware/auth');
const fmt = require('../lib/format');
const router = express.Router();
router.use('/reports', requireAdmin);

router.get('/reports', (req, res) => res.redirect('/reports/penjualan'));

async function build(req) {
  const def = REPORTS[req.params.key];
  if (!def) return null;
  const period = resolvePeriod(req.query);
  const report = await def.fn(req.query, period);
  return { def, period, report };
}

router.get('/reports/:key', async (req, res) => {
  const r = await build(req);
  if (!r) return res.status(404).page('errors/error', { title: 'Tidak ditemukan', status: 404, message: 'Laporan tidak ditemukan.' });
  res.page('reports/view', { title: r.report.title, key: req.params.key, reports: REPORTS, ...r, print: req.query.print === '1' });
});

router.get('/reports/:key/export', async (req, res) => {
  const r = await build(req);
  if (!r) return res.status(404).send('Laporan tidak ditemukan');
  const { report, period } = r;
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = res.locals.store.store_name;
  const ws = wb.addWorksheet(report.title.slice(0, 31));
  ws.addRow([res.locals.store.store_name]).font = { bold: true, size: 14 };
  ws.addRow([report.title]).font = { bold: true, size: 12 };
  ws.addRow([report.noPeriod ? `Per ${fmt.longDate(fmt.ymd())}` : `Periode ${fmt.longDate(period.from)} s.d. ${fmt.longDate(period.to)}`]);
  ws.addRow([]);
  const header = ws.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2F6B' } }; });
  const cell = (c, val) => {
    if (val == null) return '';
    if (['money', 'int'].includes(c.type)) return Number(val);
    if (c.type === 'pct') return Number(val) / 100;
    if (c.type === 'date') return fmt.date(val);
    if (c.type === 'datetime') return fmt.datetime(val);
    if (c.type === 'period') return fmt.periodLabel(val);
    return val;
  };
  for (const row of report.rows) ws.addRow(report.columns.map((c) => cell(c, row[c.key])));
  if (report.totals) {
    const t = ws.addRow(report.columns.map((c, i) => (i === 0 ? 'TOTAL' : (report.totals[c.key] != null ? cell(c, report.totals[c.key]) : ''))));
    t.font = { bold: true };
  }
  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'money') col.numFmt = '#,##0';
    if (c.type === 'int') col.numFmt = '#,##0';
    if (c.type === 'pct') col.numFmt = '0.0%';
    col.width = Math.min(45, Math.max(12, c.label.length + 4, ...report.rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2)));
  });
  if (report.note) { ws.addRow([]); ws.addRow([report.note]).font = { italic: true }; }
  const name = `${req.params.key}_${report.noPeriod ? fmt.ymd() : period.from + '_' + period.to}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  await wb.xlsx.write(res);
  res.end();
});

module.exports = router;
