'use strict';
/**
 * Pembuat dokumen PDF (pdfmake) — kop toko, tabel, tanda tangan, nomor halaman.
 * Semua dokumen cetak A4 dibuat di server, bukan hasil cetak tampilan layar.
 */
const path = require('path');
const fmt = require('./format');

// pdfmake baru dimuat saat pertama kali mencetak PDF (server lebih cepat menyala)
let pdfmake = null;
function engine() {
  if (pdfmake) return pdfmake;
  pdfmake = require('pdfmake');
  const Roboto = require('pdfmake/fonts/Roboto');
  pdfmake.addFonts(Roboto);
  // Dokumen tidak boleh mengambil sumber dari luar (gambar/URL)
  pdfmake.setUrlAccessPolicy(() => false);
  // File lokal yang boleh dibaca hanya font bawaan pdfmake
  const FONT_DIR = path.resolve(path.dirname(Roboto.Roboto.normal)).toLowerCase() + path.sep;
  pdfmake.setLocalAccessPolicy((p) => path.resolve(String(p)).toLowerCase().startsWith(FONT_DIR));
  return pdfmake;
}

const C = {
  navy: '#1f2f6b', ink: '#141a2e', ink2: '#465069', ink3: '#7a8199', line: '#c9cfdc', zebra: '#f5f7fb',
  head: '#e8ecf6', green: '#15803d', red: '#b42318', blue: '#1d4ed8', gold: '#a16207',
};

/** Format nilai sel sesuai tipe kolom. */
function cell(type, v) {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'money': return fmt.rupiah(v);
    case 'int': return fmt.num(v);
    case 'pct': return fmt.num2(v) + '%';
    case 'date': return fmt.date(v);
    case 'datetime': return fmt.datetime(v);
    case 'period': return fmt.periodLabel(v);
    default: return String(v);
  }
}
const numeric = (t) => ['money', 'int', 'pct'].includes(t);

/**
 * Tabel data.
 * columns: [{ label, key, type, width, align, bold, color(row) }]
 * rows: array objek; totals: objek (opsional) — kolom pertama diberi label "TOTAL"
 */
function dataTable(columns, rows, { totals = null, fontSize = 8.5, totalLabel = 'TOTAL', zebra = true, headerRows = 1, emptyText = 'Tidak ada data.' } = {}) {
  const header = columns.map((c) => ({
    text: c.label.toUpperCase(), style: 'th', alignment: c.align || (numeric(c.type) ? 'right' : 'left'),
  }));
  const body = [header];
  rows.forEach((r) => {
    body.push(columns.map((c) => {
      const raw = typeof c.value === 'function' ? c.value(r) : r[c.key];
      const o = { text: c.type ? cell(c.type, raw) : (raw == null ? '' : String(raw)), alignment: c.align || (numeric(c.type) ? 'right' : 'left'), noWrap: !!c.noWrap || numeric(c.type) };
      if (c.bold) o.bold = true;
      if (c.color) { const col = c.color(r); if (col) o.color = col; }
      if (c.strike && c.strike(r)) { o.decoration = 'lineThrough'; o.color = C.ink3; }
      if (c.fontSize) o.fontSize = c.fontSize;
      return o;
    }));
  });
  if (!rows.length) {
    body.push([{ text: emptyText, colSpan: columns.length, alignment: 'center', color: C.ink3, margin: [0, 6] }, ...columns.slice(1).map(() => ({}))]);
  }
  if (totals) {
    body.push(columns.map((c, i) => {
      if (i === 0) return { text: totalLabel, bold: true };
      const v = totals[c.key];
      return { text: v === undefined ? '' : cell(c.type, v), bold: true, alignment: c.align || (numeric(c.type) ? 'right' : 'left'), noWrap: true };
    }));
  }
  const totalIdx = totals ? body.length - 1 : -1;
  return {
    table: { headerRows, widths: columns.map((c) => c.width || 'auto'), body, dontBreakRows: true },
    fontSize,
    layout: {
      fillColor: (i) => (i === 0 || i === totalIdx ? C.head : (zebra && i % 2 === 0 ? C.zebra : null)),
      hLineColor: (i, node) => (i === 0 || i === 1 || i === node.table.body.length || i === totalIdx ? '#8f98ae' : C.line),
      vLineColor: () => C.line,
      hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.8 : 0.5),
      vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length ? 0.8 : 0.4),
      paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 3.5, paddingBottom: () => 3.5,
    },
  };
}

/** Baris info dokumen (label kecil di atas, nilai tebal). */
function metaRow(items) {
  return {
    table: {
      widths: items.map(() => '*'),
      body: [items.map(([l, v]) => ({ stack: [{ text: l.toUpperCase(), fontSize: 6.8, color: C.ink3, characterSpacing: 0.4 }, { text: v == null || v === '' ? '—' : String(v), bold: true, fontSize: 9, color: C.ink, margin: [0, 1, 0, 0] }] }))],
    },
    layout: {
      hLineWidth: (i) => (i === 0 || i === 1 ? 0.6 : 0), vLineWidth: () => 0, hLineColor: () => C.line,
      paddingLeft: (i) => (i === 0 ? 0 : 6), paddingRight: () => 6, paddingTop: () => 5, paddingBottom: () => 5,
    },
    margin: [0, 0, 0, 12],
  };
}

/** Kotak ringkasan angka (kartu). items: [[label, nilai, warna?]] */
function summaryBoxes(items) {
  return {
    table: {
      widths: items.map(() => '*'),
      body: [items.map(([l, v, color]) => ({
        stack: [{ text: l, fontSize: 7.5, color: C.ink2 }, { text: v, fontSize: 12.5, bold: true, color: color || C.ink, margin: [0, 2, 0, 0], noWrap: true }],
        margin: [2, 3, 2, 3],
      }))],
    },
    layout: {
      hLineColor: () => C.line, vLineColor: () => C.line, hLineWidth: () => 0.7, vLineWidth: () => 0.7,
      paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 5, paddingBottom: () => 5,
    },
    margin: [0, 0, 0, 12],
  };
}

const sectionTitle = (text, extra = '') => ({
  columns: [{ text, style: 'h2' }, extra ? { text: extra, alignment: 'right', fontSize: 8, color: C.ink3, margin: [0, 3, 0, 0] } : { text: '' }],
  margin: [0, 4, 0, 6],
});

/** Kolom tanda tangan. signs: [[jabatan, nama]] */
function signatures(store, signs) {
  if (!signs || !signs.length) return [];
  const place = (store.store_address.split(',').slice(-2, -1)[0] || '').trim() || store.store_name;
  return [
    { text: `${place}, ${fmt.longDate(fmt.ymd())}`, alignment: 'right', fontSize: 9, margin: [0, 18, 0, 6] },
    {
      columns: signs.map(([role, name]) => ({
        stack: [
          { text: role, bold: true, fontSize: 9, alignment: 'center' },
          { canvas: [{ type: 'line', x1: 10, y1: 48, x2: 150, y2: 48, lineWidth: 0.7, lineColor: C.ink }], margin: [0, 0, 0, 3] },
          { text: name || ' ', fontSize: 9, alignment: 'center' },
        ],
        width: '*',
        alignment: 'center',
      })),
      columnGap: 18,
      unbreakable: true,
    },
  ];
}

/**
 * Bungkus konten menjadi dokumen A4 lengkap dengan kop & kaki halaman.
 * opts: { store, title, subtitle, meta:[[l,v]], content:[], signs, note, user, landscape }
 */
function buildDoc({ store, title, subtitle = '', meta = null, content = [], signs = null, note = null, user = null, landscape = false }) {
  const printedAt = fmt.datetime(new Date());
  const pageWidth = landscape ? 841.89 : 595.28;
  const contentWidth = pageWidth - 80;
  const header = {
    columns: [
      {
        width: 34,
        table: { widths: [26], heights: [26], body: [[{ text: 'HM', color: '#fff', bold: true, fontSize: 11, alignment: 'center', margin: [0, 6, 0, 0] }]] },
        layout: { fillColor: () => C.navy, hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
      },
      {
        width: '*',
        stack: [
          { text: store.store_name, fontSize: 14, bold: true, color: C.navy },
          { text: 'Koperasi Makmur Husada', fontSize: 8, bold: true, color: C.ink2 },
          { text: store.store_address + (store.store_phone ? ` · Telp. ${store.store_phone}` : ''), fontSize: 7.5, color: C.ink3 },
        ],
      },
      {
        width: 'auto',
        stack: [
          { text: title.toUpperCase(), fontSize: 13, bold: true, color: C.ink, alignment: 'right', characterSpacing: 0.5 },
          subtitle ? { text: subtitle, fontSize: 8.5, color: C.ink2, alignment: 'right', margin: [0, 2, 0, 0] } : '',
        ],
      },
    ],
    columnGap: 10,
  };
  const body = [
    header,
    { canvas: [{ type: 'line', x1: 0, y1: 6, x2: contentWidth, y2: 6, lineWidth: 2, lineColor: C.navy }], margin: [0, 0, 0, 10] },
  ];
  if (meta && meta.length) body.push(metaRow(meta));
  body.push(...content);
  if (note) body.push({ text: note, italics: true, fontSize: 8, color: C.ink2, margin: [0, 10, 0, 0] });
  body.push(...signatures(store, signs));
  return {
    pageSize: 'A4',
    pageOrientation: landscape ? 'landscape' : 'portrait',
    pageMargins: [40, 36, 40, 46],
    info: { title: `${title}${subtitle ? ' - ' + subtitle : ''}`, author: store.store_name, creator: 'Husada Mart' },
    defaultStyle: { font: 'Roboto', fontSize: 9, color: C.ink, lineHeight: 1.15 },
    styles: {
      th: { bold: true, fontSize: 7.3, color: C.ink, characterSpacing: 0.3 },
      h2: { fontSize: 10.5, bold: true, color: C.ink },
    },
    content: body,
    footer: (page, pages) => ({
      margin: [40, 12, 40, 0],
      columns: [
        { text: `Dicetak ${printedAt}${user ? ' oleh ' + user.name : ''} · ${store.store_name}`, fontSize: 7, color: C.ink3 },
        { text: `Halaman ${page} dari ${pages}`, alignment: 'right', fontSize: 7, color: C.ink3 },
      ],
    }),
  };
}

/** Render ke Buffer lalu kirim sebagai PDF inline. */
async function send(res, docDef, filename) {
  const buf = await engine().createPdf(docDef).getBuffer();
  const safe = String(filename).replace(/[^A-Za-z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safe}.pdf"`);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
}

module.exports = { C, cell, dataTable, metaRow, summaryBoxes, sectionTitle, signatures, buildDoc, send };
