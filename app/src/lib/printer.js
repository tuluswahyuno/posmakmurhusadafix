'use strict';
/**
 * Cetak langsung ke printer Windows dari server (tanpa browser/dialog).
 * Data ESC/POS dikirim RAW lewat scripts/rawprint.ps1 (winspool).
 *
 * Agar struk keluar secepat mungkin, rawprint.ps1 dijalankan SEKALI sebagai
 * "worker" yang hidup terus (kelas C# winspool dikompilasi sekali saja).
 * Setiap cetak / cek daftar printer hanya berupa satu baris perintah lewat stdin
 * (beberapa milidetik), bukan menyalakan PowerShell + kompilasi C# (~1-3 detik).
 * Jika worker mati, otomatis dinyalakan ulang pada permintaan berikutnya.
 * Jika worker sama sekali tidak bisa jalan, dipakai cara lama (PowerShell sekali jalan).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const config = require('../config');

const isWindows = process.platform === 'win32';
const PS = isWindows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell';
const SCRIPT = path.join(config.root, 'scripts', 'rawprint.ps1');
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

const PRINT_TIMEOUT = 25000;
const START_TIMEOUT = 30000;

function run(args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(PS, [...PS_ARGS, ...args],
      { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => resolve({ err, out: String(stdout || '').trim(), errOut: String(stderr || '').trim() }));
  });
}

// ---------------------------------------------------------------------------
// Worker PowerShell yang hidup terus
// ---------------------------------------------------------------------------
let worker = null;          // { child, ready: Promise, pending: Map }
let seq = 0;
let workerBrokenUntil = 0;  // bila gagal start, pakai cara lama sementara (hindari start berulang)

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

function stopWorker(w, reason) {
  if (!w || w.dead) return;
  w.dead = true;
  if (worker === w) worker = null;
  const err = new Error(reason);
  w.rejectReady(err);
  for (const p of w.pending.values()) { clearTimeout(p.timer); p.reject(err); }
  w.pending.clear();
  try { w.child.kill(); } catch (_) { /* sudah mati */ }
}

function startWorker() {
  const child = spawn(PS, [...PS_ARGS, '-File', SCRIPT, '-Worker'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const w = { child, pending: new Map(), dead: false, lastErr: '' };
  w.ready = new Promise((resolve, reject) => { w.resolveReady = resolve; w.rejectReady = reject; });
  w.ready.catch(() => {}); // ditangani oleh pemanggil
  const startTimer = setTimeout(() => stopWorker(w, 'Layanan cetak tidak merespons saat dinyalakan.'), START_TIMEOUT);
  // (timer start & timer tiap perintah sengaja TIDAK di-unref: menjaga Node tetap hidup selama menunggu jawaban)

  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      if (line === 'READY') { clearTimeout(startTimer); w.resolveReady(); continue; }
      const m = /^(\d+) (OK|ERR) ([A-Za-z0-9+/=]*)$/.exec(line);
      if (!m) { w.lastErr = line; continue; } // mis. "Error: ..." saat kompilasi gagal
      const p = w.pending.get(m[1]);
      if (!p) continue;
      w.pending.delete(m[1]);
      clearTimeout(p.timer);
      p.resolve({ ok: m[2] === 'OK', text: Buffer.from(m[3], 'base64').toString('utf8') });
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { const t = String(d).trim(); if (t) w.lastErr = t.split(/\r?\n/).pop(); });
  child.stdin.on('error', () => {}); // ditangani lewat 'exit'
  child.on('error', (e) => stopWorker(w, `Layanan cetak tidak bisa dijalankan: ${e.message}`));
  child.on('exit', (code) => {
    clearTimeout(startTimer);
    stopWorker(w, `Layanan cetak berhenti${w.lastErr ? `: ${w.lastErr}` : ` (kode ${code})`}.`);
  });

  // jangan menahan proses Node tetap hidup hanya karena worker (mis. saat tes / skrip)
  child.unref();
  for (const s of [child.stdin, child.stdout, child.stderr]) if (s && typeof s.unref === 'function') s.unref();
  return w;
}

/** Kirim satu perintah ke worker. Melempar Error bila worker tidak tersedia. */
async function call(parts, timeout = PRINT_TIMEOUT) {
  if (!worker) worker = startWorker();
  const w = worker;
  try {
    await w.ready;
  } catch (e) {
    workerBrokenUntil = Date.now() + 60000; // gagal start -> 60 detik pakai cara lama
    throw e;
  }
  if (w.dead) throw new Error('Layanan cetak berhenti.');
  const id = String(++seq);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      w.pending.delete(id);
      reject(new Error('Printer tidak merespons (waktu habis).'));
      stopWorker(w, 'Printer tidak merespons (waktu habis).'); // worker mungkin macet di spooler -> mulai ulang
    }, timeout);
    w.pending.set(id, { resolve, reject, timer });
    try {
      w.child.stdin.write(`${id} ${parts.join(' ')}\n`);
    } catch (e) {
      clearTimeout(timer); w.pending.delete(id); reject(e);
    }
  });
}

/** Apakah worker boleh dicoba (bukan baru saja gagal start). */
const workerUsable = () => isWindows && Date.now() >= workerBrokenUntil;

function logFallback(e) {
  console.error(`[cetak] layanan cetak cepat tidak tersedia, pakai cara lama: ${e.message}`);
}

// ---------------------------------------------------------------------------
// Daftar printer & printer default
// ---------------------------------------------------------------------------
let cache = { at: 0, list: [], def: '' };

/** Ambil printer default + daftar printer sekaligus (worker: beberapa ms). */
async function fetchInfo() {
  if (workerUsable()) {
    try {
      const r = await call(['info'], 15000);
      if (r.ok) {
        const [def, ...list] = r.text.split('\n');
        cache = { at: Date.now(), list: list.map((s) => s.trim()).filter(Boolean), def: (def || '').trim() };
        return cache;
      }
    } catch (e) { logFallback(e); }
  }
  // cara lama (PowerShell sekali jalan)
  const [l, d] = await Promise.all([
    run(['-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Printer | Sort-Object Name | ForEach-Object { $_.Name }'], 15000),
    run(['-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Printer -Filter 'Default=true' | Select-Object -First 1).Name"], 15000),
  ]);
  cache = {
    at: Date.now(),
    list: l.err ? [] : l.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    def: d.err ? '' : (d.out.split(/\r?\n/).pop() || '').trim(),
  };
  return cache;
}

/** Daftar nama printer yang terpasang di Windows (cache 30 detik). */
async function listPrinters({ fresh = false } = {}) {
  if (!isWindows) return [];
  if (!fresh && Date.now() - cache.at < 30000) return cache.list;
  return (await fetchInfo()).list;
}

/** Nilai pengaturan khusus: ikuti printer default Windows. */
const DEFAULT_PRINTER = '*default*';

/** Nama printer default Windows ('' jika tidak ada). Selalu dicek ulang (murah lewat worker). */
async function defaultPrinter() {
  if (!isWindows) return '';
  return (await fetchInfo()).def;
}

/** Terjemahkan nilai pengaturan menjadi nama printer sebenarnya. */
async function resolvePrinter(setting) {
  const v = String(setting || '').trim();
  return v === DEFAULT_PRINTER ? defaultPrinter() : v;
}

// ---------------------------------------------------------------------------
// Cetak
// ---------------------------------------------------------------------------

/** Kirim lewat PowerShell sekali jalan (cadangan bila worker tidak tersedia). */
async function sendOneShot(name, buffer, docName) {
  const tmp = path.join(os.tmpdir(), `husada-struk-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`);
  fs.writeFileSync(tmp, buffer);
  try {
    const r = await run(['-File', SCRIPT, '-Printer', name, '-DataFile', tmp, '-DocName', docName], PRINT_TIMEOUT);
    if (!r.err && r.out.split(/\r?\n/).pop() === 'OK') return { ok: true };
    return { ok: false, why: (r.out || r.errOut || (r.err && r.err.message) || 'tidak diketahui').split(/\r?\n/).pop() };
  } finally {
    fs.unlink(tmp, () => {});
  }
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

  // Cek printer default & daftar printer SEGAR setiap cetak: lewat worker hanya beberapa ms,
  // jadi tidak perlu cache (cabut-pasang printer / ganti default langsung terdeteksi).
  // Tanpa worker (cara lama, lambat) cache 30 detik dipakai lalu dicek ulang bila tidak cocok.
  let info = workerUsable() || Date.now() - cache.at >= 30000 ? await fetchInfo() : cache;
  let name = wanted === DEFAULT_PRINTER ? info.def : wanted;
  if ((!name || !info.list.includes(name)) && info === cache && Date.now() - info.at > 1000) {
    info = await fetchInfo();
    name = wanted === DEFAULT_PRINTER ? info.def : wanted;
  }
  if (!name) return { ok: false, message: 'Windows tidak punya printer default. Jadikan printer thermal sebagai printer default, atau pilih printernya langsung di Pengaturan.' };
  if (!info.list.includes(name)) return { ok: false, message: `Printer "${name}" tidak ditemukan. Periksa kabel/daya printer atau pilih ulang di Pengaturan.` };

  const doc = String(docName || 'Struk Husada Mart');
  let r = null;
  if (workerUsable()) {
    try {
      const res = await call(['print', b64(name), b64(doc), Buffer.from(buffer).toString('base64')]);
      r = res.ok ? { ok: true } : { ok: false, why: res.text };
    } catch (e) {
      // Worker mati / waktu habis SAAT mencetak: jangan kirim ulang (bisa tercetak dua kali);
      // laporkan gagal -> browser memakai cadangan.
      r = { ok: false, why: e.message };
    }
  }
  if (!r) r = await sendOneShot(name, buffer, doc);

  if (r.ok) return { ok: true, message: `Struk dikirim ke printer "${name}".`, printer: name };
  console.error(`[cetak] gagal ke "${name}": ${r.why}`);
  return { ok: false, message: `Gagal mencetak ke "${name}": ${r.why}`, printer: name };
}

/** Nyalakan worker lebih awal (saat server start) agar cetak pertama juga instan. */
function warmup() {
  if (!workerUsable()) return Promise.resolve();
  return fetchInfo().then(() => {}, () => {});
}

/** Hentikan worker (untuk tes / shutdown). */
function shutdown() { if (worker) stopWorker(worker, 'Dihentikan.'); }

module.exports = { listPrinters, printRaw, defaultPrinter, resolvePrinter, warmup, shutdown, DEFAULT_PRINTER, isWindows };
