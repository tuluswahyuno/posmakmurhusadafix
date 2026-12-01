'use strict';
const session = require('express-session');
const db = require('../db');

/**
 * Session store MySQL sederhana memakai pool aplikasi (mysql2 terbaru).
 * Tabel: sessions(session_id, expires, data) — dibuat otomatis.
 */
class MySQLSessionStore extends session.Store {
  constructor({ ttlMs = 12 * 60 * 60 * 1000, cleanupMs = 15 * 60 * 1000 } = {}) {
    super();
    this.ttlMs = ttlMs;
    this.ready = db.query(
      `CREATE TABLE IF NOT EXISTS sessions (
         session_id VARCHAR(128) NOT NULL PRIMARY KEY,
         expires INT UNSIGNED NOT NULL,
         data MEDIUMTEXT,
         KEY idx_sessions_expires (expires)
       ) ENGINE=InnoDB`
    );
    this.timer = setInterval(() => this.cleanup().catch(() => {}), cleanupMs);
    this.timer.unref();
  }

  expiresOf(sess) {
    const ms = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + this.ttlMs;
    return Math.floor(ms / 1000);
  }

  get(sid, cb) {
    this.ready
      .then(() => db.one('SELECT data, expires FROM sessions WHERE session_id = ?', [sid]))
      .then((row) => {
        if (!row || row.expires < Math.floor(Date.now() / 1000)) return cb(null, null);
        try { cb(null, JSON.parse(row.data)); } catch (e) { cb(null, null); }
      })
      .catch(cb);
  }

  set(sid, sess, cb = () => {}) {
    this.ready
      .then(() => db.query(
        'INSERT INTO sessions (session_id, expires, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE expires = VALUES(expires), data = VALUES(data)',
        [sid, this.expiresOf(sess), JSON.stringify(sess)]))
      .then(() => cb(null))
      .catch(cb);
  }

  touch(sid, sess, cb = () => {}) {
    this.ready
      .then(() => db.query('UPDATE sessions SET expires = ? WHERE session_id = ?', [this.expiresOf(sess), sid]))
      .then(() => cb(null))
      .catch(cb);
  }

  destroy(sid, cb = () => {}) {
    this.ready.then(() => db.query('DELETE FROM sessions WHERE session_id = ?', [sid])).then(() => cb(null)).catch(cb);
  }

  cleanup() {
    return db.query('DELETE FROM sessions WHERE expires < ?', [Math.floor(Date.now() / 1000)]);
  }
}

module.exports = { MySQLSessionStore };
