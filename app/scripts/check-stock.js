'use strict';
require('../src/config');
const db = require('../src/db');
const { checkConsistency } = require('../src/services/stockService');

(async () => {
  const bad = await checkConsistency();
  const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM products');
  if (!bad.length) {
    console.log(`OK — ${n} barang diperiksa, stok sesuai dengan kartu stok.`);
  } else {
    console.log(`DITEMUKAN ${bad.length} selisih:`);
    for (const b of bad) console.log(`  ${b.sku}  ${b.name}: stok ${b.stock}, kartu stok ${b.ledger}`);
    process.exitCode = 1;
  }
  await db.close();
})().catch(async (e) => { console.error(e.message); await db.close(); process.exit(1); });
