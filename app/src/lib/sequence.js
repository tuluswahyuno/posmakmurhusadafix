'use strict';
const { ymd } = require('./format');

/**
 * Nomor dokumen harian atomik: PREFIX-YYYYMMDD-NNNN.
 * Wajib dipanggil di dalam transaction (t = helper dari db.tx).
 */
async function nextNumber(t, prefix, date = new Date()) {
  const day = ymd(date);
  await t.query(
    `INSERT INTO document_sequences (prefix, seq_date, last_no) VALUES (?, ?, LAST_INSERT_ID(1))
     ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)`,
    [prefix, day]
  );
  const row = await t.one('SELECT LAST_INSERT_ID() AS n');
  return `${prefix}-${day.replace(/-/g, '')}-${String(row.n).padStart(4, '0')}`;
}
module.exports = { nextNumber };
