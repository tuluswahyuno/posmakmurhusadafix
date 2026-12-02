'use strict';
/**
 * Voucher lama: daftar (Excel) voucher bulanan sebelum sistem kasir dipakai.
 * Voucher lama yang BELUM diambil adalah voucher sungguhan: untuk anggota yang ada di Data Anggota,
 * tiap baris BELUM dijadikan voucher aktif di tabel vouchers (lihat activate) sehingga bisa dipakai di kasir.
 * Nama yang tidak ada di Data Anggota tetap dicatat manual.
 */
const fs = require('fs');
const path = require('path');
const db = require('../db');
const config = require('../config');
const settings = require('../lib/settings');
const voucherService = require('./voucherService');
const { fail } = require('../lib/errors');
const { audit } = require('../lib/audit');
const { nowSql } = require('../lib/format');

const DEFAULT_FILE = path.join(config.root, '..', 'DATA VOUCHER.xlsx');
const DEFAULT_YEAR = 2026;
const MONTH_PREFIX = ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'];

const cellText = (cell) => {
  let x = cell && cell.value;
  if (x && typeof x === 'object' && !(x instanceof Date)) {
    if ('result' in x) x = x.result;
    else if ('richText' in x) x = x.richText.map((t) => t.text).join('');
    else if ('text' in x) x = x.text;
  }
  return x == null ? '' : String(x).replace(/\s+/g, ' ').trim();
};

/** 'FEBRUARI' / 'NOVEMBERT' / 'Agustus 2026' -> '2026-02' ; bukan nama bulan -> null */
function headerToPeriod(text, year = DEFAULT_YEAR) {
  const t = String(text || '').toUpperCase();
  const i = MONTH_PREFIX.indexOf(t.replace(/[^A-Z]/g, '').slice(0, 3));
  if (i < 0) return null;
  const y = (t.match(/(20\d{2})/) || [])[1] || year;
  return `${y}-${String(i + 1).padStart(2, '0')}`;
}

/**
 * Isi sel -> status.
 *  SDH (juga salah ketik SFH/SSH) = sudah diambil · BLM / B = belum diambil
 *  X / kosong = tidak dapat voucher bulan itu (belum jadi anggota) · KELUAR = sudah keluar
 */
function parseStatus(raw) {
  const s = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (s === '' || s === 'X') return { status: 'TIDAK', note: null };
  if (s.startsWith('KELUAR')) return { status: 'TIDAK', note: 'KELUAR' };
  if (s.startsWith('S')) return { status: 'SUDAH', note: null };
  if (s.startsWith('B')) return { status: 'BELUM', note: null };
  return { status: 'BELUM', note: null, unknown: true };
}

/**
 * Baca Excel daftar voucher: baris 1 = judul kolom (NAMA, FEBRUARI, MARET, ...), baris berikutnya = anggota.
 * @param source path file atau Buffer
 */
async function parseWorkbook(source, { year = DEFAULT_YEAR } = {}) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    if (Buffer.isBuffer(source)) await wb.xlsx.load(source);
    else await wb.xlsx.readFile(source);
  } catch (_) {
    fail('File tidak bisa dibaca. Pastikan file Excel (.xlsx) daftar voucher.');
  }
  const ws = wb.worksheets[0];
  if (!ws) fail('File Excel kosong.');

  // cari baris judul: baris pertama (dari 10 baris teratas) yang memuat minimal 1 nama bulan
  let headRow = 0; let cols = [];
  for (let r = 1; r <= Math.min(10, ws.rowCount) && !headRow; r++) {
    const found = [];
    ws.getRow(r).eachCell((cell, c) => { const p = c > 1 ? headerToPeriod(cellText(cell), year) : null; if (p) found.push({ col: c, period: p }); });
    if (found.length) { headRow = r; cols = found; }
  }
  if (!headRow) fail('Format tidak dikenali: baris judul harus berisi NAMA lalu nama bulan (FEBRUARI, MARET, ...).');

  const warnings = [];
  const rows = [];
  const seen = new Set();
  ws.eachRow((row, r) => {
    if (r <= headRow) return;
    const name = cellText(row.getCell(1));
    if (!name) return;
    const key = name.toUpperCase();
    if (seen.has(key)) { warnings.push(`Baris ${r}: nama "${name}" ganda, baris ini dilewati.`); return; }
    seen.add(key);
    const cells = cols.map(({ col, period }) => {
      const raw = cellText(row.getCell(col));
      const st = parseStatus(raw);
      if (st.unknown) warnings.push(`Baris ${r} "${name}" ${period}: isi "${raw}" tidak dikenal, dianggap belum diambil.`);
      return { period, status: st.status, note: st.note };
    });
    rows.push({ name: name.slice(0, 150), sortNo: rows.length + 1, cells });
  });
  if (!rows.length) fail('Tidak ada baris anggota di file Excel.');
  return { periods: cols.map((c) => c.period), rows, warnings };
}

// ---------- pencocokan nama Excel -> data anggota ----------
const normFull = (s) => String(s).toUpperCase().replace(/\s*\/\s*[^/]+$/, '').replace(/[^A-Z0-9]/g, '');
/** nama tanpa gelar di belakang koma */
const normBase = (s) => String(s).toUpperCase().split(',')[0].replace(/[^A-Z0-9]/g, '');

function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Cocokkan nama di Excel dengan anggota (murni, tanpa DB).
 * Tahap: sama persis -> nama (tanpa gelar) sama -> salah satu awalan dari yang lain -> beda maks. 2 huruf.
 * Tahap longgar hanya dipakai jika kandidatnya tepat satu, dan hanya di antara yang belum cocok.
 * @returns Map(namaExcel -> { member, fuzzy })
 */
function matchMembers(names, members) {
  const result = new Map();
  let freeNames = [...names];
  let freeMembers = [...members];
  const stage = (test, fuzzy) => {
    const cand = freeNames.map((n) => [n, freeMembers.filter((m) => test(n, m.name))]);
    const taken = new Map(); // member.id -> berapa nama yang menunjuknya
    cand.forEach(([, ms]) => { if (ms.length === 1) taken.set(ms[0].id, (taken.get(ms[0].id) || 0) + 1); });
    cand.forEach(([n, ms]) => { if (ms.length === 1 && taken.get(ms[0].id) === 1) result.set(n, { member: ms[0], fuzzy }); });
    freeNames = freeNames.filter((n) => !result.has(n));
    const used = new Set([...result.values()].map((x) => x.member.id));
    freeMembers = freeMembers.filter((m) => !used.has(m.id));
  };
  const longEnough = (a, b) => Math.min(a.length, b.length) >= 8;
  stage((n, m) => normFull(n) === normFull(m), false);
  stage((n, m) => normBase(n) === normBase(m), true);
  stage((n, m) => { const a = normBase(n); const b = normBase(m); return longEnough(a, b) && (a.startsWith(b) || b.startsWith(a)); }, true);
  stage((n, m) => { const a = normBase(n); const b = normBase(m); return longEnough(a, b) && editDistance(a, b) <= 2; }, true);
  return result;
}

/**
 * Simpan hasil baca Excel. Aman diulang:
 * - baris baru ditambahkan;
 * - yang sudah ditandai SUDAH di sistem tidak pernah dikembalikan menjadi BELUM oleh import.
 */
async function importParsed(parsed, { userId = null } = {}) {
  const members = await db.query('SELECT id, member_no, name FROM members');
  const matches = matchMembers(parsed.rows.map((r) => r.name), members);
  const values = [];
  for (const r of parsed.rows) {
    const m = matches.get(r.name);
    for (const c of r.cells) values.push([m ? m.member.id : null, r.name, r.sortNo, c.period, c.status, c.note]);
  }
  await db.tx(async (t) => {
    await t.query(
      `INSERT INTO legacy_vouchers (member_id, holder_name, sort_no, period, status, note) VALUES ?
       ON DUPLICATE KEY UPDATE
         status = IF(status = 'SUDAH' OR note <=> 'KELUAR', status, VALUES(status)),
         note = IF(note <=> 'KELUAR', note, VALUES(note)), sort_no = VALUES(sort_no),
         member_id = COALESCE(VALUES(member_id), member_id)`, [values]);
    if (userId) {
      await audit({ userId, action: 'LEGACY_VOUCHER_IMPORT', entity: 'legacy_voucher', after: { names: parsed.rows.length, periods: parsed.periods } }, t);
    }
  });
  await activate();
  const fuzzy = parsed.rows.filter((r) => matches.get(r.name)?.fuzzy).map((r) => ({ excel: r.name, member: matches.get(r.name).member.name, memberNo: matches.get(r.name).member.member_no }));
  const unmatched = parsed.rows.filter((r) => !matches.has(r.name)).map((r) => r.name);
  return {
    names: parsed.rows.length,
    periods: parsed.periods,
    pending: values.filter((v) => v[4] === 'BELUM').length,
    linked: parsed.rows.length - unmatched.length,
    fuzzy, unmatched, warnings: parsed.warnings,
  };
}

async function importFile(source, opts = {}) {
  return importParsed(await parseWorkbook(source, opts), opts);
}

/**
 * Jadikan voucher lama yang BELUM diambil sebagai voucher aktif di kasir (tabel vouchers).
 * Nominal = pengaturan voucher_value; masa berlaku sama dengan voucher sistem (1 tahun sejak bulannya).
 * Aman diulang: UNIQUE(member_id, period) — yang sudah ada dilewati.
 * @returns jumlah voucher baru
 */
async function activate({ log = () => {} } = {}) {
  const value = Number(await settings.get('voucher_value'));
  if (!(value > 0)) return 0;
  const periods = await db.query("SELECT DISTINCT period FROM legacy_vouchers WHERE status = 'BELUM' AND member_id IS NOT NULL ORDER BY period");
  let total = 0;
  for (const { period } of periods) {
    const { issued, expires } = voucherService.validity(period);
    const res = await db.query(
      `INSERT IGNORE INTO vouchers (code, member_id, period, face_value, issued_at, expires_at, status)
       SELECT CONCAT('VC-', ?, '-', LPAD(m.member_no, 4, '0')), m.id, ?, ?, ?, ?, 'AKTIF'
       FROM legacy_vouchers lv JOIN members m ON m.id = lv.member_id
       WHERE lv.period = ? AND lv.status = 'BELUM'`,
      [period.replace('-', ''), period, value, issued, expires, period]);
    total += res.affectedRows;
  }
  if (total) log(`${total} voucher lama diaktifkan sebagai voucher kasir.`);
  return total;
}

/** Saat server menyala: jika tabel masih kosong dan "DATA VOUCHER.xlsx" ada di folder data, langsung dimuat. */
async function autoImport({ file = DEFAULT_FILE, log = () => {} } = {}) {
  const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM legacy_vouchers');
  if (n > 0 || !fs.existsSync(file)) return null;
  const [{ m }] = await db.query('SELECT COUNT(*) AS m FROM members');
  if (!m) return null; // anggota belum di-import; coba lagi saat server menyala berikutnya
  const r = await importFile(file);
  log(`Voucher lama dimuat dari ${path.basename(file)}: ${r.names} nama, ${r.pending} voucher belum diambil` +
    (r.unmatched.length ? `, ${r.unmatched.length} nama tidak ada di data anggota` : '') + '.');
  return r;
}

/** Daftar seperti di Excel: 1 baris per nama, 1 kolom per bulan. */
async function matrix() {
  const data = await db.query(
    `SELECT lv.id, lv.holder_name, lv.sort_no, lv.period, lv.status, lv.note, lv.taken_at, lv.member_id,
            m.member_no, m.name AS member_name, m.is_active
     FROM legacy_vouchers lv LEFT JOIN members m ON m.id = lv.member_id
     ORDER BY lv.sort_no, lv.holder_name, lv.period`);
  const periods = [...new Set(data.map((d) => d.period))].sort();
  const byName = new Map();
  for (const d of data) {
    if (!byName.has(d.holder_name)) {
      byName.set(d.holder_name, {
        name: d.holder_name, sortNo: d.sort_no, memberId: d.member_id, memberNo: d.member_no, memberName: d.member_name,
        memberActive: d.member_id ? !!d.is_active : null, cells: {}, pending: 0, taken: 0, left: false,
      });
    }
    const row = byName.get(d.holder_name);
    row.cells[d.period] = { id: d.id, status: d.status, note: d.note, takenAt: d.taken_at };
    if (d.status === 'BELUM') row.pending += 1;
    if (d.status === 'SUDAH') row.taken += 1;
    if (d.note === 'KELUAR') row.left = true;
  }
  const rows = [...byName.values()];
  const perPeriod = Object.fromEntries(periods.map((p) => [p, rows.filter((r) => r.cells[p] && r.cells[p].status === 'BELUM').length]));
  return {
    periods, rows, perPeriod,
    totals: {
      names: rows.length,
      withPending: rows.filter((r) => r.pending > 0).length,
      pending: rows.reduce((s, r) => s + r.pending, 0),
      taken: rows.reduce((s, r) => s + r.taken, 0),
      unlinked: rows.filter((r) => !r.memberId).length,
    },
  };
}

/**
 * Gabungan untuk menu "Voucher Belum Digunakan": voucher lama (catatan Excel) + voucher sistem kasir,
 * 1 baris per anggota, 1 kolom per bulan pada tahun terpilih.
 * Isi sel: BELUM | SUDAH | HANGUS (kedaluwarsa) | tidak ada (anggota tidak mendapat voucher bulan itu).
 * src 'L' = voucher lama (ditandai manual), 'V' = voucher sistem (berubah otomatis saat dipakai di kasir).
 */
async function unusedMatrix(year) {
  const y = String(year);
  const like = `${y}-%`;
  const legacy = await db.query(
    `SELECT lv.id, lv.holder_name, lv.sort_no, lv.period, lv.status, lv.note, lv.member_id,
            m.member_no, m.name AS member_name, m.is_active
     FROM legacy_vouchers lv LEFT JOIN members m ON m.id = lv.member_id WHERE lv.period LIKE ?`, [like]);
  const system = await db.query(
    `SELECT v.id, v.period, v.member_id, v.expires_at, m.member_no, m.name AS member_name, m.is_active,
            CASE WHEN v.status = 'TERPAKAI' THEN 'SUDAH'
                 WHEN v.status = 'KEDALUWARSA' OR v.expires_at < NOW() THEN 'HANGUS'
                 ELSE 'BELUM' END AS state
     FROM vouchers v JOIN members m ON m.id = v.member_id WHERE v.period LIKE ?`, [like]);

  const byKey = new Map();
  const rowFor = (d, fallbackName, sortNo) => {
    const key = d.member_id ? `m${d.member_id}` : `n${fallbackName}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key, name: d.member_id ? d.member_name : fallbackName, memberId: d.member_id || null, memberNo: d.member_no || null,
        memberActive: d.member_id ? !!d.is_active : null, sortNo, cells: {}, left: false,
      });
    }
    return byKey.get(key);
  };
  for (const d of legacy) {
    const row = rowFor(d, d.holder_name, d.sort_no);
    if (d.note === 'KELUAR') row.left = true;
    if (d.status !== 'TIDAK') row.cells[d.period] = { src: 'L', id: d.id, state: d.status };
  }
  for (const d of system) rowFor(d, d.member_name, 0).cells[d.period] = { src: 'V', id: d.id, state: d.state, expiresAt: d.expires_at };

  const rows = [...byKey.values()];
  rows.forEach((r) => {
    const list = Object.values(r.cells);
    r.pending = list.filter((c) => c.state === 'BELUM').length;
    r.used = list.filter((c) => c.state === 'SUDAH').length;
  });
  // anggota urut nomor; nama yang tidak ada di Data Anggota di bagian akhir
  rows.sort((a, b) => (a.memberNo == null) - (b.memberNo == null) || (a.memberNo || 0) - (b.memberNo || 0) || a.sortNo - b.sortNo);
  const periods = [...new Set(rows.flatMap((r) => Object.keys(r.cells)))].sort();
  const perPeriod = Object.fromEntries(periods.map((p) => [p, rows.filter((r) => r.cells[p] && r.cells[p].state === 'BELUM').length]));
  // bulan yang masih punya kotak catatan manual (nama yang tidak ada di Data Anggota)
  const manualPeriods = [...new Set(rows.flatMap((r) => Object.keys(r.cells).filter((p) => r.cells[p].src === 'L' && r.cells[p].state === 'BELUM')))].sort();

  // jumlah belum digunakan per tahun (untuk pilihan tahun)
  const counts = await db.query(
    `SELECT y, SUM(n) AS n FROM (
       SELECT LEFT(lv.period, 4) AS y, SUM(lv.status = 'BELUM' AND v.id IS NULL) AS n
       FROM legacy_vouchers lv LEFT JOIN vouchers v ON v.member_id = lv.member_id AND v.period = lv.period GROUP BY LEFT(lv.period, 4)
       UNION ALL
       SELECT LEFT(period, 4) AS y, SUM(status = 'AKTIF' AND expires_at >= NOW()) AS n FROM vouchers GROUP BY LEFT(period, 4)
     ) t GROUP BY y ORDER BY y`);
  const years = counts.map((c) => ({ year: c.y, pending: Number(c.n) }));
  if (!years.some((x) => x.year === y)) { years.push({ year: y, pending: 0 }); years.sort((a, b) => a.year.localeCompare(b.year)); }

  return {
    year: y, years, periods, rows, perPeriod, manualPeriods,
    totals: {
      names: rows.length,
      withPending: rows.filter((r) => r.pending > 0).length,
      pending: rows.reduce((s, r) => s + r.pending, 0),
      used: rows.reduce((s, r) => s + r.used, 0),
    },
  };
}

/** Voucher lama yang belum diambil milik satu anggota. */
async function pendingForMember(memberId) {
  return db.query(`SELECT lv.id, lv.period FROM legacy_vouchers lv WHERE lv.member_id = ? AND lv.status = 'BELUM' AND NOT EXISTS (SELECT 1 FROM vouchers v WHERE v.member_id = lv.member_id AND v.period = lv.period) ORDER BY lv.period`, [memberId]);
}

/**
 * Tandai sudah diambil / batalkan tanda (catatan manual).
 * Voucher yang sudah menjadi voucher kasir tidak ditandai manual: statusnya mengikuti pemakaian di kasir.
 * Membatalkan tanda SUDAH milik anggota -> vouchernya diaktifkan di kasir (system: true).
 */
async function setTaken(id, taken, userId) {
  const r = await db.tx(async (t) => {
    const row = await t.one('SELECT * FROM legacy_vouchers WHERE id = ? FOR UPDATE', [id]);
    if (!row) fail('Data voucher lama tidak ditemukan.', 404);
    if (row.status === 'TIDAK') fail('Anggota ini tidak mendapat voucher pada bulan tersebut.');
    if (row.member_id && await t.one('SELECT id FROM vouchers WHERE member_id = ? AND period = ?', [row.member_id, row.period])) {
      fail('Voucher ini sudah aktif di kasir. Statusnya berubah otomatis saat dipakai berbelanja.');
    }
    const status = taken ? 'SUDAH' : 'BELUM';
    if (row.status !== status) {
      await t.query('UPDATE legacy_vouchers SET status = ?, taken_at = ?, taken_by = ? WHERE id = ?', [status, taken ? nowSql() : null, taken ? userId : null, id]);
      await audit({ userId, action: taken ? 'LEGACY_VOUCHER_TAKEN' : 'LEGACY_VOUCHER_UNDO', entity: 'legacy_voucher', entityId: id,
        before: { holder: row.holder_name, period: row.period, status: row.status }, after: { status } }, t);
    }
    const [{ n }] = await t.query("SELECT COUNT(*) AS n FROM legacy_vouchers WHERE holder_name = ? AND status = 'BELUM'", [row.holder_name]);
    return { id, status, period: row.period, holder: row.holder_name, pending: Number(n), memberId: row.member_id };
  });
  r.system = r.status === 'BELUM' && !!r.memberId && (await activate()) > 0;
  return r;
}

module.exports = {
  DEFAULT_FILE, headerToPeriod, parseStatus, parseWorkbook, matchMembers, importParsed, importFile, autoImport, activate,
  matrix, unusedMatrix, pendingForMember, setTaken,
};
