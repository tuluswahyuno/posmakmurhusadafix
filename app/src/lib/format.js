'use strict';
const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const num = (n) => nf.format(Math.round(Number(n) || 0));
const num2 = (n) => nf2.format(Number(n) || 0);
const rupiah = (n) => {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-Rp ' : 'Rp ') + nf.format(Math.abs(v));
};
const pad = (n, l = 2) => String(n).padStart(l, '0');

/** 'YYYY-MM-DD HH:MM:SS' | Date -> komponen */
function parts(d) {
  if (!d) return null;
  if (d instanceof Date) return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), H: d.getHours(), M: d.getMinutes() };
  const s = String(d);
  return { y: +s.slice(0, 4), m: +s.slice(5, 7), d: +s.slice(8, 10), H: +s.slice(11, 13) || 0, M: +s.slice(14, 16) || 0 };
}
const date = (d) => { const p = parts(d); return p ? `${pad(p.d)}/${pad(p.m)}/${p.y}` : '-'; };
const datetime = (d) => { const p = parts(d); return p ? `${pad(p.d)}/${pad(p.m)}/${p.y} ${pad(p.H)}:${pad(p.M)}` : '-'; };
const time = (d) => { const p = parts(d); return p ? `${pad(p.H)}:${pad(p.M)}` : '-'; };
const longDate = (d) => { const p = parts(d); return p ? `${p.d} ${BULAN[p.m - 1]} ${p.y}` : '-'; };
const periodLabel = (period) => { const [y, m] = String(period).split('-'); return `${BULAN[+m - 1]} ${y}`; };

/** Tanggal lokal (WIB) sebagai 'YYYY-MM-DD'. */
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ym = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const nowSql = (d = new Date()) => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

module.exports = { num, num2, rupiah, date, datetime, time, longDate, periodLabel, ymd, ym, nowSql, pad, BULAN };
