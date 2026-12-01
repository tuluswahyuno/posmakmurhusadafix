'use strict';
/**
 * Pembentuk struk ESC/POS (printer thermal 58/80 mm).
 * Lebar karakter Font A: 80 mm = 48 kolom, 58 mm = 32 kolom.
 */
const fmt = require('./format');

const ESC = '\x1b';
const GS = '\x1d';

/** Ubah teks ke ASCII aman untuk printer (huruf beraksen -> huruf dasar). */
function ascii(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-')
    .replace(/[^\x20-\x7e]/g, '?');
}

/** Pecah teks menjadi baris dengan lebar maksimum (memotong di spasi bila bisa). */
function wrap(text, width) {
  const words = ascii(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let w of words) {
    while (w.length > width) { // kata lebih panjang dari baris
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(w.slice(0, width)); w = w.slice(width);
    }
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

class Receipt {
  constructor(paperWidth) {
    this.cols = String(paperWidth) === '58' ? 32 : 48;
    this.parts = [];
    this.raw(ESC + '@');          // reset printer
    this.raw(ESC + 't' + '\x00'); // code page PC437 (ASCII aman)
  }
  raw(s) { this.parts.push(Buffer.from(s, 'latin1')); return this; }
  text(s = '') { return this.raw(ascii(s) + '\n'); }
  align(a) { return this.raw(ESC + 'a' + String.fromCharCode({ left: 0, center: 1, right: 2 }[a] || 0)); }
  bold(on) { return this.raw(ESC + 'E' + (on ? '\x01' : '\x00')); }
  /** w,h = 1..2 (kali lipat ukuran huruf) */
  size(w = 1, h = 1) { return this.raw(GS + '!' + String.fromCharCode(((w - 1) << 4) | (h - 1))); }
  line(ch = '-') { return this.text(ch.repeat(this.cols)); }
  /** teks dibungkus sesuai lebar (memperhitungkan ukuran huruf lebar) */
  para(s, widthFactor = 1) { wrap(s, Math.floor(this.cols / widthFactor)).forEach((l) => this.text(l)); return this; }
  /** kiri & kanan dalam satu baris; jika tidak muat, kiri dibungkus dan kanan di baris terakhir */
  lr(left, right) {
    const r = ascii(right);
    const indent = (String(left).match(/^ */) || [''])[0];
    const room = this.cols - r.length - 1;
    const lines = wrap(left, Math.max(8, room - indent.length)).map((l) => indent + l);
    lines.forEach((l, i) => {
      if (i < lines.length - 1) this.text(l);
      else this.text(l + ' '.repeat(Math.max(1, this.cols - l.length - r.length)) + r);
    });
    return this;
  }
  feed(n = 1) { return this.raw(ESC + 'd' + String.fromCharCode(n)); }
  cut() { return this.raw(GS + 'V' + 'B' + '\x03'); } // potong sebagian setelah maju 3 baris
  buffer() { return Buffer.concat(this.parts); }

  header(store, title) {
    this.align('center');
    const name = ascii(store.store_name);
    if (name.length <= this.cols / 2) this.size(2, 2).bold(true).text(name);
    else this.size(1, 2).bold(true).para(name);
    this.size(1, 1).bold(false);
    if (store.store_address) this.para(store.store_address);
    if (store.store_phone) this.text('Telp. ' + store.store_phone);
    if (title) this.bold(true).text(title).bold(false);
    this.align('left');
    return this.line();
  }
}

const n = (v) => fmt.num(v);

/** Struk penjualan. sale = hasil saleService.getSale; remaining = ringkasan voucher anggota (opsional). */
function saleReceipt(sale, store, { copy = false, remaining = null } = {}) {
  const r = new Receipt(store.paper_width);
  r.header(store);
  if (copy || sale.status === 'VOID') {
    r.align('center').bold(true);
    if (copy) r.text('*** SALINAN ***');
    if (sale.status === 'VOID') r.size(1, 2).text('DIBATALKAN').size(1, 1);
    r.bold(false).align('left');
  }
  r.lr('No', sale.invoice_no);
  r.lr('Tanggal', fmt.datetime(sale.created_at));
  r.lr('Kasir', sale.cashier_name);
  if (sale.member_name) { r.lr('Anggota', 'No. ' + sale.member_no); r.para(sale.member_name); }
  r.line();
  for (const it of sale.items) {
    r.para(it.product_name);
    r.lr(`  ${n(it.qty)} x ${n(it.sell_price)}`, n(it.subtotal));
  }
  r.line();
  r.lr('Subtotal', n(sale.subtotal));
  if (sale.voucher_count > 0) {
    r.lr(`Voucher ${sale.voucher_count} lbr (${n(sale.voucher_face_value)})`, '-' + n(sale.voucher_applied));
    if (sale.voucher_forfeited > 0) r.lr('Sisa voucher hangus', n(sale.voucher_forfeited));
  }
  r.bold(true).size(1, 2).lr('TOTAL', n(sale.amount_due)).size(1, 1).bold(false);
  if (sale.pay_method === 'TUNAI') {
    r.lr('Tunai', n(sale.amount_paid));
    r.bold(true).lr('Kembali', n(sale.change_amount)).bold(false);
  } else if (sale.pay_method === 'QRIS') {
    r.lr('QRIS/Transfer', n(sale.amount_paid));
    if (sale.payment_ref) r.lr('Ref', sale.payment_ref);
  } else {
    r.text('Lunas dengan voucher');
  }
  if (remaining && sale.member_id) {
    r.line();
    r.lr('Sisa voucher aktif', remaining.count + ' lbr');
    if (remaining.nearestExpiry) r.lr('Kedaluwarsa terdekat', fmt.date(remaining.nearestExpiry));
  }
  r.line();
  if (store.receipt_footer) r.align('center').para(store.receipt_footer).align('left');
  return r.feed(3).cut().buffer();
}

/** Struk laporan tutup shift. sh = hasil shiftService.get */
function shiftReceipt(sh, store, denoms) {
  const V = sh.view;
  const r = new Receipt(store.paper_width);
  r.header(store, 'LAPORAN TUTUP SHIFT');
  r.lr('No. shift', sh.shift_no);
  r.lr('Kasir', sh.cashier_name);
  r.lr('Buka', fmt.datetime(sh.opened_at));
  r.lr('Tutup', sh.closed_at ? fmt.datetime(sh.closed_at) : '-');
  r.line();
  r.bold(true).text('PENJUALAN').bold(false);
  r.lr('Transaksi', V.trx + (V.voids ? ` (+${V.voids} void)` : ''));
  r.lr('Tunai', n(V.cash));
  r.lr('QRIS/Transfer', n(V.qris));
  r.lr('Voucher', n(V.voucher));
  r.bold(true).lr('Total penjualan', n(V.total)).bold(false);
  r.line();
  r.bold(true).text('UANG LACI').bold(false);
  r.lr('Modal awal', n(sh.opening_cash));
  r.lr('+ Penjualan tunai', n(V.cash));
  r.bold(true).lr('Seharusnya', n(V.expected)).bold(false);
  if (sh.status === 'TUTUP') {
    r.lr('Dihitung', n(V.counted));
    r.line('=');
    const label = V.difference === 0 ? 'SELISIH' : V.difference > 0 ? 'LEBIH' : 'KURANG';
    r.bold(true).size(1, 2).lr(label, (V.difference > 0 ? '+' : V.difference < 0 ? '-' : '') + n(Math.abs(V.difference))).size(1, 1).bold(false);
    if (sh.closing_note) r.para('Catatan: ' + sh.closing_note);
    const cd = sh.closing_detail && sh.closing_detail.counts ? sh.closing_detail : null;
    if (cd && (Object.keys(cd.counts).length || cd.other)) {
      r.line();
      r.bold(true).text('RINCIAN PECAHAN').bold(false);
      for (const d of denoms) { const q = cd.counts[d.value]; if (q) r.lr(`${d.label} x ${q}`, n(q * d.value)); }
      if (cd.other) r.lr('Lainnya', n(cd.other));
    }
  }
  r.feed(3);
  const half = Math.floor((r.cols - 4) / 2);
  r.text(' ' + '_'.repeat(half) + '  ' + '_'.repeat(half));
  r.text(' ' + 'Kasir'.padEnd(half) + '  ' + 'Penerima'.padEnd(half));
  r.align('center').text('Dicetak ' + fmt.datetime(new Date())).align('left');
  return r.feed(3).cut().buffer();
}

/** Halaman uji printer. */
function testReceipt(store, printerName) {
  const r = new Receipt(store.paper_width);
  r.header(store, 'TES PRINTER STRUK');
  r.lr('Printer', printerName);
  r.lr('Kertas', (store.paper_width === '58' ? '58' : '80') + ' mm (' + r.cols + ' kolom)');
  r.lr('Waktu', fmt.datetime(new Date()));
  r.line();
  r.text('Garis penuh di bawah harus tepat');
  r.text('selebar kertas:');
  r.line('=');
  r.align('center').bold(true).text('Cetak struk otomatis berhasil!').bold(false).align('left');
  return r.feed(3).cut().buffer();
}

module.exports = { Receipt, ascii, wrap, saleReceipt, shiftReceipt, testReceipt };
