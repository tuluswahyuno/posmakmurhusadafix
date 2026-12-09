# =====================================================================
#  Husada Mart - PEMASANGAN di PC minimarket (jalankan sekali)
#  Dijalankan lewat PASANG-HUSADA-MART.bat
#  -Uji : untuk pengujian (tanpa ikon Desktop & tanpa kotak pesan)
# =====================================================================
param([switch]$Uji)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$Here   = $PSScriptRoot
$AppDir = Split-Path -Parent $Here
. (Join-Path $Here 'cari-laragon.ps1')
$LaragonDir = Find-Laragon   # dicari otomatis di semua drive

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    OK  $m" -ForegroundColor Green }
function Fail($m) {
  Write-Host "    GAGAL  $m" -ForegroundColor Red
  if (-not $Uji) { [System.Windows.Forms.MessageBox]::Show($m, 'Pemasangan Husada Mart', 'OK', 'Error') | Out-Null }
  exit 1
}

Write-Host '=============================================' -ForegroundColor Yellow
Write-Host '   PEMASANGAN HUSADA MART - KOPERASI MAKMUR HUSADA' -ForegroundColor Yellow
Write-Host '=============================================' -ForegroundColor Yellow
Write-Host "Folder aplikasi: $AppDir"

# ---------- 1. Laragon & MySQL ----------
Step 'Memeriksa Laragon & MySQL'
if (-not $LaragonDir -or -not (Test-Path (Join-Path $LaragonDir 'bin\mysql'))) {
  Fail "Laragon tidak ditemukan di komputer ini (sudah dicari di semua drive).`nInstal Laragon terlebih dahulu (laragon.org), lalu jalankan pemasangan ini lagi."
}
Ok "Laragon ditemukan di $LaragonDir"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'start-husada.ps1') -OnlyMySql -LaragonPath $LaragonDir
if ($LASTEXITCODE -ne 0) { Fail 'MySQL tidak bisa dinyalakan. Buka Laragon, klik "Start All", lalu ulangi pemasangan.' }
Ok 'MySQL menyala'

# ---------- 2. Node.js ----------
Step 'Memeriksa Node.js'
# Node.js bawaan aplikasi (portable) diutamakan; tidak perlu instal Node.js
$bundled = Join-Path $AppDir 'runtime\node\node.exe'
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  $found = @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $found) { $found = (Get-ChildItem (Join-Path $LaragonDir 'bin\nodejs') -Recurse -Filter node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName }
  $node = $found
}
if (-not $node) { Fail "Node.js tidak ditemukan.`nFile app\runtime\node\node.exe hilang - copy ulang folder aplikasi secara lengkap." }
$ver = (& $node -v).Trim()
if ([int]($ver.TrimStart('v').Split('.')[0]) -lt 20) { Fail "Versi Node.js terlalu lama ($ver). Instal versi 20 atau lebih baru." }
Ok ("Node.js $ver" + $(if ($node -eq $bundled) { ' (bawaan aplikasi)' } else { '' }))

# ---------- 3. Library aplikasi ----------
Step 'Memeriksa library aplikasi (node_modules)'
if (-not (Test-Path (Join-Path $AppDir 'node_modules\express'))) {
  if ($node -eq $bundled -and -not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail "Folder app\node_modules tidak ada.`nCopy ulang folder aplikasi secara lengkap (termasuk node_modules)." }
  Write-Host '    node_modules belum ada, mengunduh (butuh internet)...'
  $npm = Join-Path (Split-Path $node) 'npm.cmd'
  if (-not (Test-Path $npm)) { $npm = 'npm' }
  Push-Location $AppDir; & $npm install --omit=dev; $code = $LASTEXITCODE; Pop-Location
  if ($code -ne 0) { Fail 'Gagal memasang library. Pastikan ada internet, atau copy folder node_modules dari PC lain.' }
}
Ok 'Library lengkap'

# ---------- 4. File pengaturan .env ----------
Step 'Menyiapkan file pengaturan (.env)'
$envFile = Join-Path $AppDir '.env'
if (-not (Test-Path $envFile)) {
  $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  $mysqlDir = Get-ChildItem (Join-Path $LaragonDir 'bin\mysql') -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\mysqldump.exe') } | Sort-Object Name -Descending | Select-Object -First 1
  $dump = if ($mysqlDir) { (Join-Path $mysqlDir.FullName 'bin\mysqldump.exe').Replace('\', '/') } else { 'mysqldump' }
  $content = (Get-Content (Join-Path $AppDir '.env.example') -Raw) `
    -replace 'SESSION_SECRET=.*', "SESSION_SECRET=$secret" `
    -replace 'MYSQLDUMP_PATH=.*', "MYSQLDUMP_PATH=$dump"
  [IO.File]::WriteAllText($envFile, $content, (New-Object Text.UTF8Encoding $false))
  Ok '.env baru dibuat (kunci rahasia acak khusus PC ini)'
} else { Ok '.env sudah ada, dipakai apa adanya' }

# ---------- 5. Database ----------
Step 'Menyiapkan database'
Push-Location $AppDir
& $node scripts\migrate.js
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "Gagal membuat struktur database (lihat pesan merah di atas).`n`nPenyebab umum:`n- MySQL di Laragon masih versi 5.7: klik kanan ikon Laragon > MySQL > Version > pilih mysql-8.x, lalu Stop & Start All.`n- Password MySQL tidak cocok: periksa DB_USER / DB_PASSWORD di file .env." }
$check = & $node -e "require('./src/config');const db=require('./src/db');db.query('SELECT (SELECT COUNT(*) FROM products) p, (SELECT COUNT(*) FROM users) u').then(r=>{console.log(r[0].p+','+r[0].u);return db.close()})"
$counts = "$check".Trim().Split(',')
$restored = $false
if ([int]$counts[0] -eq 0 -and [int]$counts[1] -eq 0 -and -not $Uji) {
  # database kosong (mis. Laragon baru dipasang ulang): tawarkan pulihkan dari backup lama di app\backups
  $latest = @(& $node scripts\restore.js --list) | Where-Object { $_ } | Select-Object -First 1
  if ($latest) {
    $name = $latest.Split('|')[0]
    $ans = [System.Windows.Forms.MessageBox]::Show("Database masih kosong, tetapi ada backup data lama:`n`n   $name`n`nPulihkan data toko dari backup ini?`n`nYa     = pulihkan data lama (barang, anggota, transaksi, voucher, akun)`nTidak = mulai baru dengan data awal dari file Excel", 'Pemasangan Husada Mart', 'YesNo', 'Question')
    if ($ans -eq 'Yes') {
      Write-Host "    Memulihkan data dari backup $name ..."
      & $node scripts\restore.js $name
      if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "Pemulihan dari backup $name gagal (lihat pesan merah di atas)." }
      Ok "Data lama dipulihkan dari $name"
      $restored = $true
    }
  }
}
if ($restored) { }   # data lama sudah dipulihkan, tidak impor Excel
elseif ([int]$counts[0] -eq 0 -and [int]$counts[1] -eq 0) {
  Write-Host '    Database kosong, mengimpor data awal dari file Excel...'
  & $node scripts\import-initial.js
  if ($LASTEXITCODE -ne 0) { Pop-Location; Fail 'Import data awal gagal. Pastikan 2 file Excel (barang & anggota) ada di folder di atas folder app.' }
  Ok 'Data awal diimpor'
} else { Ok "Database sudah berisi data ($($counts[0]) barang), tidak diimpor ulang" }
Pop-Location

# ---------- 6. Ikon di Desktop ----------
Step 'Membuat ikon di Desktop'
if ($Uji) { Ok '(mode uji: ikon tidak dibuat)' } else {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'buat-shortcut.ps1')
  Ok 'Ikon "Husada Mart" dan "Matikan Husada Mart" dibuat'
}

Write-Host ''
Write-Host '=============================================' -ForegroundColor Green
Write-Host '   PEMASANGAN SELESAI' -ForegroundColor Green
Write-Host '=============================================' -ForegroundColor Green
Write-Host 'Klik ikon "Husada Mart" di Desktop untuk mulai.'
if ($restored) {
  Write-Host 'Data lama sudah dipulihkan: login memakai akun & password yang lama.'
  [System.Windows.Forms.MessageBox]::Show("Pemasangan selesai dan data lama sudah dipulihkan.`n`nKlik ikon 'Husada Mart' di Desktop, lalu login dengan akun & password yang lama.", 'Husada Mart', 'OK', 'Information') | Out-Null
  exit 0
}
Write-Host 'Akun awal (wajib ganti password saat login pertama):'
Write-Host '   admin  / husada2026'
Write-Host '   kasir1 / kasir2026'
Write-Host '   kasir2 / kasir2026'
if (-not $Uji) { [System.Windows.Forms.MessageBox]::Show("Pemasangan selesai.`n`nKlik ikon 'Husada Mart' di Desktop untuk mulai.`n`nAkun awal (wajib ganti password):`nadmin / husada2026`nkasir1 / kasir2026", 'Husada Mart', 'OK', 'Information') | Out-Null }
