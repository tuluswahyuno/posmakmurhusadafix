'use strict';
const db = require('../db');
/** Catat audit. t opsional (helper transaction). */
async function audit({ userId = null, action, entity = null, entityId = null, before = null, after = null, ip = null }, t = null) {
  const q = t ? t.query : db.query;
  await q(
    'INSERT INTO audit_logs (user_id, action, entity, entity_id, before_json, after_json, ip) VALUES (?,?,?,?,?,?,?)',
    [userId, action, entity, entityId == null ? null : String(entityId),
      before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), ip]
  );
}
module.exports = { audit };
