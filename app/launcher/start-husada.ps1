# =====================================================================
#  Husada Mart - jalankan semua dengan sekali klik (versi cepat)
#  1) jendela aplikasi langsung tampil (layar "Menyiapkan...")
#  2) MySQL Laragon dinyalakan langsung (tanpa membuka jendela Laragon)
#  3) server aplikasi (migrasi database dijalankan oleh server sendiri)
# =====================================================================
# -OnlyMySql : hanya pastikan MySQL menyala (dipakai saat pemasangan)
# -Mode      : 'kasir' (bawaan) / 'admin' (profil browser terpisah)
param([switch]$OnlyMySql, [string]$LaragonPath = '', [ValidateSet('kasir', 'admin')][string]$Mode = 'kasir')
# --------- PENGATURAN (ubah jika perlu) ---------
$LaragonDir  = ''                    # folder Laragon; kosong = dicari otomatis (contoh isi manual: 'D:\laragon')
$Port        = 3000                  # port aplikasi (sama dengan PORT di .env)
$StartPage   = '/'                   # halaman awal ('/' = login, kasir otomatis ke /pos)
$SilentPrintKasir = $false           # struk sudah dicetak otomatis oleh server (Pengaturan > Printer struk).
                                     # $true = jendela kasir juga cetak tanpa dialog lewat Chrome (cadangan)
# ------------------------------------------------
$SilentPrint = ($Mode -eq 'kasir') -and $SilentPrintKasir

$ErrorActionPreference = 'Stop'
$AppDir  = Split-Path -Parent $PSScriptRoot
$LogDir  = Join-Path $AppDir 'logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir 'launcher.log'
$Clock   = [Diagnostics.Stopwatch]::StartNew()
function Write-Log($m) { "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] (+$([math]::Round($Clock.Elapsed.TotalSeconds,1))s) $m" | Out-File -Append -Encoding utf8 $LogFile }
function Show-Error($m) {
  Write-Log "ERROR: $m"
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show($m + "`n`nDetail: $LogFile", 'Husada Mart', 'OK', 'Error') | Out-Null
  exit 1
}
# Cek port cepat (~30 ms) dengan koneksi TCP langsung
function Test-Port($p) {
  $c = New-Object Net.Sockets.TcpClient
  try { return $c.ConnectAsync('127.0.0.1', $p).Wait(250) -and $c.Connected } catch { return $false } finally { $c.Close() }
}
function Wait-Port($p, $seconds, $proc = $null) {
  $limit = [DateTime]::Now.AddSeconds($seconds)
  while ([DateTime]::Now -lt $limit) {
    if (Test-Port $p) { return $true }
    if ($proc -and $proc.HasExited) { return $false }   # proses berhenti (error) -> jangan menunggu sia-sia
    Start-Sleep -Milliseconds 200
  }
  return $false
}
function Open-App($url) {
  $openArgs = @{ Url = $url; ProfileName = $(if ($Mode -eq 'admin') { 'browser-admin' } else { 'browser' }) }
  if ($SilentPrint) { $openArgs.SilentPrint = $true }
  & (Join-Path $PSScriptRoot 'buka-browser.ps1') @openArgs
}
function Get-DiskCommit {
  try {
    $gitDir = Join-Path (Split-Path -Parent $AppDir) '.git'
    $head = (Get-Content (Join-Path $gitDir 'HEAD') -Raw).Trim()
    if ($head -notlike 'ref:*') { return $head }
    $ref = $head.Substring(4).Trim()
    $refFile = Join-Path $gitDir ($ref -replace '/', '\')
    if (Test-Path $refFile) { return (Get-Content $refFile -Raw).Trim() }
    $packed = Join-Path $gitDir 'packed-refs'
    if (Test-Path $packed) { $line = Get-Content $packed | Where-Object { $_ -like "* $ref" } | Select-Object -First 1; if ($line) { return $line.Split(' ')[0] } }
  } catch { }
  return ''
}

Write-Log '=== Mulai ==='
$url = "http://localhost:$Port$StartPage"

# ---------- 0. Server sudah jalan & versinya terbaru? langsung buka ----------
$serverUp = $false; $stale = $false
if (-not $OnlyMySql -and (Test-Port $Port)) {
  $serverUp = $true
  $disk = Get-DiskCommit
  $running = '?'
  try {
    # HttpWebRequest jauh lebih cepat daripada Invoke-RestMethod (tanpa inisialisasi berat)
    $rq = [Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/api/version"); $rq.Timeout = 3000; $rq.Proxy = $null
    $rs = $rq.GetResponse(); $body = (New-Object IO.StreamReader($rs.GetResponseStream())).ReadToEnd(); $rs.Close()
    if ($body -match '"commit"\s*:\s*"([^"]*)"') { $running = $Matches[1] }
  } catch { }
  if ($disk -and $running -ne $disk) { $stale = $true; Write-Log "Server versi lama ($running), kode di disk $($disk) - akan di-restart" }
  else { Open-App $url; Write-Log "Server sudah berjalan, dibuka: $url"; exit 0 }
}

# ---------- 1. Tampilkan jendela aplikasi segera (layar menunggu) ----------
if (-not $OnlyMySql) {
  # alamat file di-encode (spasi -> %20) agar folder dengan spasi tetap terbuka
  $loading = ([Uri](Join-Path $PSScriptRoot 'loading.html')).AbsoluteUri
  Open-App ($loading + '?u=' + [Uri]::EscapeDataString($url))
  Write-Log 'Layar menunggu ditampilkan'
}

# ---------- 2. MySQL ----------
# MySQL sedang dalam proses menyala (mis. oleh Laragon saat Windows start) tetapi port belum terbuka:
# TUNGGU, jangan menyalakan mysqld kedua. Dua mysqld di folder data yang sama merusak start berikutnya
# (pernah terjadi di komputer kasir: mysqld crash 0xC0000409 sampai file sisa di folder data dibersihkan).
if (-not (Test-Port 3306) -and (Get-Process mysqld -ErrorAction SilentlyContinue)) {
  Write-Log 'mysqld sudah berjalan, menunggu port 3306...'
  if (-not (Wait-Port 3306 90)) { Write-Log 'mysqld yang berjalan tidak membuka port 3306 dalam 90 detik' }
}
if (-not (Test-Port 3306) -and (Get-Process mysqld -ErrorAction SilentlyContinue)) {
  Show-Error "MySQL sedang berjalan tetapi belum bisa dipakai.`nTutup Laragon (klik kanan ikon Laragon > Exit), tunggu 10 detik, lalu klik ikon Husada Mart lagi."
}
if (-not (Test-Port 3306)) {
  . (Join-Path $PSScriptRoot 'cari-laragon.ps1')
  if (-not $LaragonDir -and $LaragonPath) { $LaragonDir = $LaragonPath }
  if (-not $LaragonDir) { $LaragonDir = Find-Laragon }
  if (-not $LaragonDir) { Show-Error "Laragon tidak ditemukan di komputer ini.`nInstal Laragon, atau isi lokasinya di bagian atas file launcher\start-husada.ps1 (`$LaragonDir)." }
  Write-Log "Laragon: $LaragonDir"
  $FirstTime = "MySQL di Laragon belum pernah dinyalakan di komputer ini.`n`nLakukan SEKALI saja:`n1. Buka Laragon`n2. Klik tombol 'Start All' dan tunggu sampai MySQL berjalan`n3. Tutup Laragon (opsional)`n`nSetelah itu klik ikon Husada Mart lagi. Berikutnya tidak perlu lagi."

  # versi MySQL yang dipilih di Laragon (usr\laragon.ini -> [mysql] Version=...)
  $chosen = $null
  $lini = Join-Path $LaragonDir 'usr\laragon.ini'
  if (Test-Path $lini) {
    $sec = ''
    foreach ($line in Get-Content $lini) {
      if ($line -match '^\s*\[(.+)\]') { $sec = $Matches[1].ToLower(); continue }
      if ($sec -eq 'mysql' -and $line -match '^\s*Version\s*=\s*(.+?)\s*$') { $chosen = $Matches[1] }
    }
  }
  $mysqlDirs = Get-ChildItem (Join-Path $LaragonDir 'bin\mysql') -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName 'bin\mysqld.exe') }
  $mysqlDir = $mysqlDirs | Where-Object { $_.Name -eq $chosen } | Select-Object -First 1
  if (-not $mysqlDir) { $mysqlDir = $mysqlDirs | Sort-Object Name -Descending | Select-Object -First 1 }
  if (-not $mysqlDir) { Show-Error "MySQL tidak ditemukan di $LaragonDir\bin\mysql." }

  $ini = Join-Path $mysqlDir.FullName 'my.ini'
  if (-not (Test-Path $ini)) { Write-Log "my.ini tidak ada: $ini"; Show-Error $FirstTime }
  $dataDir = $null
  foreach ($line in Get-Content $ini) { if ($line -match '^\s*datadir\s*=\s*"?([^"]+?)"?\s*$') { $dataDir = $Matches[1].Trim() } }
  if (-not $dataDir -or -not (Test-Path (Join-Path $dataDir 'mysql'))) { Write-Log "Folder data MySQL belum siap: $dataDir"; Show-Error $FirstTime }
  $errLog = Join-Path $dataDir 'mysqld.log'

  Write-Log "Menjalankan MySQL: $($mysqlDir.FullName)"
  $mysqld = Start-Process -FilePath (Join-Path $mysqlDir.FullName 'bin\mysqld.exe') -ArgumentList @("--defaults-file=`"$ini`"", "--log-error=`"$errLog`"") -WindowStyle Hidden -PassThru
  if (-not (Wait-Port 3306 60 $mysqld)) {
    if (Test-Path $errLog) { Write-Log '--- 15 baris terakhir log MySQL ---'; Get-Content $errLog -Tail 15 | ForEach-Object { Write-Log "  $_" } }
    Show-Error "MySQL gagal menyala.`nBuka Laragon lalu klik 'Start All', kemudian jalankan ikon ini lagi.`nPenyebab detail ada di logs\launcher.log."
  }
}
Write-Log 'MySQL siap'
if ($OnlyMySql) { exit 0 }

# ---------- 3. Server aplikasi ----------
$bundled = Join-Path $AppDir 'runtime\node\node.exe'
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { Show-Error 'Node.js tidak ditemukan (app\runtime\node\node.exe hilang). Copy ulang folder aplikasi secara lengkap.' }

if ($stale) {
  # matikan proses node yang memegang port aplikasi (CommandLine bisa kosong bila server dinyalakan dengan hak berbeda)
  Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { $p = Get-Process -Id $_ -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } }
  for ($i = 0; $i -lt 50 -and (Test-Port $Port); $i++) { Start-Sleep -Milliseconds 200 }
  if (Test-Port $Port) { Show-Error "Server Husada Mart versi lama masih berjalan dan tidak bisa dimatikan.`nRestart komputer ini, lalu buka Husada Mart lagi." }
}

if (-not (Test-Port $Port)) {
  Write-Log "Menjalankan server dengan $node"
  $stamp = Get-Date -Format 'yyyyMMdd'
  $errFile = Join-Path $LogDir "server-error-$stamp.log"
  $srv = Start-Process -FilePath $node -ArgumentList 'src\server.js' -WorkingDirectory $AppDir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir "server-$stamp.log") -RedirectStandardError $errFile
  if (-not (Wait-Port $Port 60 $srv)) {
    $detail = if (Test-Path $errFile) { (Get-Content $errFile -Tail 5) -join "`n" } else { '' }
    Show-Error "Server aplikasi gagal menyala.`n$detail"
  }
}
Write-Log "Server siap, aplikasi terbuka (total $([math]::Round($Clock.Elapsed.TotalSeconds,1)) detik)"
