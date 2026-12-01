'use strict';
/**
 * Cetak langsung ke printer Windows dari server (tanpa browser/dialog).
 * Data ESC/POS dikirim RAW lewat scripts/rawprint.ps1 (winspool).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const config = require('../config');

const isWindows = process.platform === 'win32';
const PS = isWindows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell';
const SCRIPT = path.join(config.root, 'scripts', 'rawprint.ps1');

function run(args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args],
      { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => resolve({ err, out: String(stdout || '').trim(), errOut: String(stderr || '').trim() }));
  });
}

let cache = { at: 0, list: [] };
/** Daftar nama printer yang terpasang di Windows (cache 30 detik). */
async function listPrinters({ fresh = false } = {}) {
  if (!isWindows) return [];
  if (!fresh && Date.now() - cache.at < 30000) return cache.list;
  const r = await run(['-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Printer | Sort-Object Name | ForEach-Object { $_.Name }'], 15000);
  const list = r.err ? [] : r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  cache = { at: Date.now(), list };
  return list;
}

/** Nilai pengaturan khusus: ikuti printer default Windows. */
const DEFAULT_PRINTER = '*default*';

/** Nama printer default Windows ('' jika tidak ada). */
async function defaultPrinter() {
  if (!isWindows) return '';
  const r = await run(['-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Printer -Filter 'Default=true' | Select-Object -First 1).Name"], 15000);
  return r.err ? '' : (r.out.split(/\r?\n/).pop() || '').trim();
}

/** Terjemahkan nilai pengaturan menjadi nama printer sebenarnya. */
async function resolvePrinter(setting) {
  const v = String(setting || '').trim();
  return v === DEFAULT_PRINTER ? defaultPrinter() : v;
}

/**
 * Kirim buffer ke printer. Nama printer harus ada di daftar printer Windows
 * (atau '*default*' = printer default Windows).
 * @returns {Promise<{ok:boolean, message:string, printer?:string}>}
 */
async function printRaw(printerName, buffer, docName = 'Struk Husada Mart') {
  if (!isWindows) return { ok: false, message: 'Cetak langsung hanya tersedia di Windows.' };
  const wanted = String(printerName || '').trim();
  if (!wanted) return { ok: false, message: 'Printer struk belum dipilih di Pengaturan.' };
  const name = await resolvePrinter(wanted);
  if (!name) return { ok: false, message: 'Windows tidak punya printer default. Jadikan printer thermal sebagai printer default, atau pilih printernya langsung di Pengaturan.' };
  const printers = await listPrinters();
  if (!printers.includes(name)) {
    const again = await listPrinters({ fresh: true });
    if (!again.includes(name)) return { ok: false, message: `Printer "${name}" tidak ditemukan. Periksa kabel/daya printer atau pilih ulang di Pengaturan.` };
  }
  const tmp = path.join(os.tmpdir(), `husada-struk-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`);
  fs.writeFileSync(tmp, buffer);
  try {
    const r = await run(['-File', SCRIPT, '-Printer', name, '-DataFile', tmp, '-DocName', docName], 25000);
    if (!r.err && r.out.split(/\r?\n/).pop() === 'OK') return { ok: true, message: `Struk dikirim ke printer "${name}".`, printer: name };
    const why = (r.out || r.errOut || (r.err && r.err.message) || 'tidak diketahui').split(/\r?\n/).pop();
    console.error(`[cetak] gagal ke "${name}": ${why}`);
    return { ok: false, message: `Gagal mencetak ke "${name}": ${why}`, printer: name };
  } finally {
    fs.unlink(tmp, () => {});
  }
}

module.exports = { listPrinters, printRaw, defaultPrinter, resolvePrinter, DEFAULT_PRINTER, isWindows };
