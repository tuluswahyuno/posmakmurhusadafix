'use strict';
const mysql = require('mysql2/promise');
const config = require('./config');

let pool;

function createPool(dbConfig = config.db) {
  const p = mysql.createPool({
    ...dbConfig,
    waitForConnections: true,
    connectionLimit: 10,
    timezone: '+07:00',
    dateStrings: true,
    decimalNumbers: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    charset: 'utf8mb4',
  });
  p.pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+07:00'");
  });
  return p;
}

function getPool() {
  if (!pool) pool = createPool();
  return pool;
}

/** Ganti pool (dipakai oleh test). */
function setPool(p) { pool = p; }

async function query(sql, params) {
  const [rows] = await getPool().query(sql, params);
  return rows;
}

async function one(sql, params) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

/** Jalankan fn di dalam DB transaction. Rollback otomatis jika error. */
async function tx(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const helpers = {
      conn,
      query: async (sql, params) => (await conn.query(sql, params))[0],
      one: async (sql, params) => (await conn.query(sql, params))[0][0] || null,
    };
    const result = await fn(helpers);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* abaikan */ }
    throw err;
  } finally {
    conn.release();
  }
}

async function close() {
  if (pool) { await pool.end(); pool = null; }
}

module.exports = { createPool, getPool, setPool, query, one, tx, close };
