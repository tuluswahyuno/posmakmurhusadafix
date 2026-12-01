'use strict';
const db = require('../db');
const settings = require('../lib/settings');
const { fail } = require('../lib/errors');
const { ym, nowSql } = require('../lib/format');
const { audit } = require('../lib/audit');

/** Periode berikutnya: '2026-12' -> '2027-01' */
function nextPeriod(p) {
  let [y, m] = p.split('-').map(Number);
  m += 1; if (m > 12) { m = 1; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

/**
 * Boleh terbitkan voucher periode `period` pada waktu `now`?
 * - periode berjalan (dan bulan-bulan sebelumnya sejak periode mulai): boleh
 * - periode bulan depan: boleh jika sudah masuk H-`earlyDays` sebelum tanggal 1
 * @returns { ok, reason, opensAt }  opensAt = 'YYYY-MM-DD' tanggal mulai boleh diterbitkan
 */
function issueWindow(period, now, startPeriod, earlyDays) {
  const cur = ym(now);
  const [y, m] = period.split('-').map(Number);
  const opens = new Date(y, m - 1, 1 - Math.max(0, earlyDays));
  const opensAt = `${opens.getFullYear()}-${String(opens.getMonth() + 1).padStart(2, '0')}-${String(opens.getDate()).padStart(2, '0')}`;
  if (period < startPeriod) return { ok: false, reason: `Voucher baru berlaku mulai periode ${startPeriod}.`, opensAt };
  if (period <= cur) return { ok: true, opensAt };
  if (period === nextPeriod(cur) && now >= opens) return { ok: true, opensAt, early: true };
  return { ok: false, reason: `Voucher periode ${period} baru bisa diterbitkan mulai ${opensAt}.`, opensAt };
}

/** Masa berlaku: terbit 'YYYY-MM-01 00:00:00', kedaluwarsa 1 tahun kurang 1 detik. */
function validity(period) {
  const [y, m] = period.split('-');
  const issued = `${period}-01 00:00:00`;
  // hari terakhir bulan sebelum periode yang sama tahun depan
  const end = new Date(Number(y) + 1, Number(m) - 1, 0); // tanggal 0 = hari terakhir bulan sebelumnya
  const expires = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')} 23:59:59`;
  return { issued, expires };
}

/**
 * Terbitkan voucher untuk seluruh anggota aktif pada periode tertentu.
 * Idempoten: UNIQUE(member_id, period). Anggota yang bergabung setelah tanggal 1 periode tidak ikut (V-15).
 * @returns jumlah voucher baru
 */
async function issueForPeriod(period, { userId = null, memberId = null, now = new Date() } = {}) {
  const cfg = await settings.all();
  const win = issueWindow(period, now, cfg.voucher_start_period, Number(cfg.voucher_early_days ?? 3));
  if (!win.ok) fail(win.reason);
  const value = Number(cfg.voucher_value);
  if (!(value > 0)) fail('Nominal voucher di pengaturan tidak valid.');
  const { issued, expires } = validity(period);
  const compact = period.replace('-', '');

  return db.tx(async (t) => {
    const params = [compact, period, value, issued, expires];
    let where = 'm.is_active = 1 AND m.joined_at <= ?';
    params.push(`${period}-01`);
    if (memberId) {
      // Penerbitan manual per anggota: abaikan syarat tanggal bergabung (V-15 manual).
      where = 'm.is_active = 1 AND m.id = ?';
      params[5] = memberId;
    }
    const res = await t.query(
      `INSERT IGNORE INTO vouchers (code, member_id, period, face_value, issued_at, expires_at, status)
       SELECT CONCAT('VC-', ?, '-', LPAD(m.member_no, 4, '0')), m.id, ?, ?, ?, ?, 'AKTIF'
       FROM members m WHERE ${where}`,
      params
    );
    const count = res.affectedRows;
    if (!memberId) {
      await t.query(
        `INSERT INTO voucher_runs (period, issued_count) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE issued_count = issued_count + VALUES(issued_count), run_at = NOW()`,
        [period, count]
      );
    }
    if (userId) {
      await audit({ userId, action: 'VOUCHER_ISSUE', entity: memberId ? 'member' : 'period', entityId: memberId || period, after: { period, count } }, t);
    }
    return count;
  });
}

/** Tandai kedaluwarsa. */
async function expireOld() {
  const res = await db.query("UPDATE vouchers SET status = 'KEDALUWARSA' WHERE status = 'AKTIF' AND expires_at < ?", [nowSql()]);
  return res.affectedRows;
}

/**
 * Dipanggil saat startup & tiap jam: terbitkan periode yang belum pernah dijalankan
 * (mulai voucher_start_period s.d. bulan ini), lalu tandai kedaluwarsa.
 */
async function runScheduled({ log = () => {} } = {}) {
  const cfg = await settings.all();
  const current = ym();
  const doneRows = await db.query('SELECT period FROM voucher_runs');
  const done = new Set(doneRows.map((r) => r.period));
  let p = cfg.voucher_start_period;
  let total = 0;
  while (p <= current) {
    if (!done.has(p)) {
      const n = await issueForPeriod(p);
      total += n;
      log(`Voucher periode ${p}: ${n} terbit.`);
    }
    p = nextPeriod(p);
  }
  const expired = await expireOld();
  if (expired) log(`${expired} voucher ditandai kedaluwarsa.`);
  return { issued: total, expired };
}

/** Voucher aktif & dapat dipakai milik anggota (FIFO kedaluwarsa). */
async function activeForMember(memberId, q = db.query) {
  return q(
    `SELECT id, code, period, face_value, issued_at, expires_at FROM vouchers
     WHERE member_id = ? AND status = 'AKTIF' AND issued_at <= ? AND expires_at >= ?
     ORDER BY expires_at, id`,
    [memberId, nowSql(), nowSql()]
  );
}

async function summaryForMember(memberId) {
  const list = await activeForMember(memberId);
  return {
    count: list.length,
    total: list.reduce((s, v) => s + Number(v.face_value), 0),
    nearestExpiry: list[0] ? list[0].expires_at : null,
    vouchers: list,
  };
}

/**
 * Hitung penerapan voucher (murni, tanpa DB) — dipakai server & diuji unit.
 * @param subtotal total belanja
 * @param faceValues nilai voucher yang dipilih, urut FIFO
 * @param allowForfeit false (default): total voucher tidak boleh melebihi belanja (tidak ada yang hangus).
 *                     true: voucher ke-n boleh dipakai selama voucher 1..n-1 belum menutup total (sisa hangus).
 */
function applyVouchers(subtotal, faceValues, allowForfeit = false) {
  const face = faceValues.reduce((s, v) => s + v, 0);
  let running = 0;
  for (let i = 0; i < faceValues.length; i++) {
    const tooMany = allowForfeit ? running >= subtotal : running + faceValues[i] > subtotal;
    if (tooMany) {
      const max = i;
      const msg = max === 0
        ? `Total belanja minimal ${faceValues[0].toLocaleString('id-ID')} untuk memakai voucher.`
        : `Maksimal ${max} voucher untuk total belanja ini.`;
      fail(msg, 400, 'VOUCHER_TOO_MANY', { maxVouchers: max });
    }
    running += faceValues[i];
  }
  const applied = Math.min(face, subtotal);
  return { face, applied, forfeited: face - applied, due: subtotal - applied };
}

module.exports = { nextPeriod, validity, issueWindow, issueForPeriod, expireOld, runScheduled, activeForMember, summaryForMember, applyVouchers };
