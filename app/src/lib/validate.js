'use strict';
const { fail } = require('./errors');

const str = (v, label, { required = true, max = 255, min = 0 } = {}) => {
  const s = v == null ? '' : String(v).trim();
  if (required && !s) fail(`${label} wajib diisi.`);
  if (s.length > max) fail(`${label} maksimal ${max} karakter.`);
  if (s && s.length < min) fail(`${label} minimal ${min} karakter.`);
  return s || null;
};
/** Bilangan bulat; menerima "12.500" atau "12500". */
const int = (v, label, { min = -Infinity, max = Infinity, required = true } = {}) => {
  if (v === '' || v == null) { if (required) fail(`${label} wajib diisi.`); return null; }
  const s = typeof v === 'number' ? String(v) : String(v).replace(/[.\s]/g, '').replace(/^Rp/i, '');
  if (!/^-?\d+$/.test(s)) fail(`${label} harus berupa angka bulat.`);
  const n = Number(s);
  if (!Number.isSafeInteger(n)) fail(`${label} tidak valid.`);
  if (n < min) fail(`${label} minimal ${min.toLocaleString('id-ID')}.`);
  if (n > max) fail(`${label} maksimal ${max.toLocaleString('id-ID')}.`);
  return n;
};
const bool = (v) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
const oneOf = (v, label, list) => { if (!list.includes(v)) fail(`${label} tidak valid.`); return v; };
const date = (v, label, { required = true } = {}) => {
  const s = v == null ? '' : String(v).trim();
  if (!s) { if (required) fail(`${label} wajib diisi.`); return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) fail(`${label} tidak valid.`);
  return s;
};
const period = (v, label) => {
  const s = String(v || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) fail(`${label} harus berformat YYYY-MM.`);
  return s;
};
module.exports = { str, int, bool, oneOf, date, period };
