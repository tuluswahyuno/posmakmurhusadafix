'use strict';
/** Versi kode yang sedang dijalankan = commit git saat server dinyalakan (dipakai peluncur untuk deteksi update). */
const fs = require('fs');
const path = require('path');
const config = require('../config');

function readCommit() {
  try {
    const gitDir = path.join(config.root, '..', '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head;
    const ref = head.slice(4).trim();
    const refFile = path.join(gitDir, ...ref.split('/'));
    if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim();
    const packed = path.join(gitDir, 'packed-refs');
    if (fs.existsSync(packed)) {
      const line = fs.readFileSync(packed, 'utf8').split(/\r?\n/).find((l) => l.endsWith(' ' + ref));
      if (line) return line.split(' ')[0];
    }
  } catch (_) { /* bukan folder git */ }
  return '';
}

const STARTED = { commit: readCommit(), startedAt: new Date().toISOString() };
module.exports = { readCommit, STARTED };
