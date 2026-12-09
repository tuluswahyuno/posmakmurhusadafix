'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { statements } = require('../scripts/restore');

test('pemulihan: file backup dipecah per perintah, teks berisi ; dan baris baru tetap utuh', () => {
  const sql = [
    '-- Backup Husada Mart',
    '',
    'SET NAMES utf8mb4;',
    'DROP TABLE IF EXISTS `t`;',
    'CREATE TABLE `t` (',
    '  `a` text',
    ') ENGINE=InnoDB;',
    '',
    'INSERT INTO `t` (`a`) VALUES',
    "('catatan; isi\\nbaris kedua;'),",
    "('kedua');",
    '-- Selesai',
  ].join('\r\n');
  const s = statements(sql);
  assert.strictEqual(s.length, 4);
  assert.match(s[2], /^CREATE TABLE/);
  assert.match(s[3], /catatan; isi\\nbaris kedua;'\),\n\('kedua'\);$/);
});
