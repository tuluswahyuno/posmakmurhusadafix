# =====================================================================
#  Husada Mart - jalankan semua dengan sekali klik
#  1) Laragon + MySQL   2) server aplikasi   3) buka aplikasi di Chrome
# =====================================================================
# -OnlyMySql : hanya pastikan MySQL menyala (dipakai saat pemasangan)
# -Mode kasir : struk langsung tercetak ke printer default (tanpa dialog Print)
# -Mode admin : cetak dengan dialog Print (untuk laporan/PDF A4, bisa pilih printer)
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
Add-Type -AssemblyName System.Windows.Forms
$AppDir  = Split-Path -Parent $PSScriptRoot
$LogDir  = Join-Path $AppDir 'logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir 'launcher.log'
function Write-Log($m) { "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m" | Out-File -Append -Encoding utf8 $LogFile }
function Show-Error($m) {
  Write-Log "ERROR: $m"
  [System.Windows.Forms.MessageBox]::Show($m + "`n`nDetail: $LogFile", 'Husada Mart', 'OK', 'Error') | Out-Null
  exit 1
}
function Test-Port($p) { [bool](Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }
function Wait-Port($p, $seconds) { for ($i = 0; $i -lt $seconds * 2; $i++) { if (Test-Port $p) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }

Write-Log '=== Mulai ==='

# ---------- 1. Laragon & MySQL ----------
. (Join-Path $PSScriptRoot 'cari-laragon.ps1')
if (-not $LaragonDir -and $LaragonPath) { $LaragonDir = $LaragonPath }
if (-not $LaragonDir) { $LaragonDir = Find-Laragon }
if ($LaragonDir) { Write-Log "Laragon: $LaragonDir" }
if (-not (Test-Port 3306)) {
  if (-not $LaragonDir) { Show-Error "Laragon tidak ditemukan di komputer ini.`nInstal Laragon, atau isi lokasinya di bagian atas file launcher\start-husada.ps1 (`$LaragonDir)." }
  $laragonExe = Join-Path $LaragonDir 'laragon.exe'
  if (-not (Get-Process laragon -ErrorAction SilentlyContinue) -and (Test-Path $laragonExe)) {
    Write-Log 'Menjalankan Laragon'
    Start-Process -FilePath $laragonExe -WindowStyle Minimized
  }
  if (-not (Wait-Port 3306 20)) {
    # Laragon tidak otomatis "Start All": jalankan MySQL langsung dengan konfigurasi Laragon
    $FirstTime = "MySQL di Laragon belum pernah dinyalakan di komputer ini.`n`nLakukan SEKALI saja:`n1. Buka Laragon`n2. Klik tombol 'Start All' dan tunggu sampai MySQL hijau/berjalan`n3. (Disarankan) Menu Preferences > centang 'Start All automatically'`n`nSetelah itu klik ikon Husada Mart lagi. Berikutnya tidak perlu lagi."

    # versi MySQL yang dipilih di Laragon (usr\laragon.ini -> [mysql] Version=...), jika ada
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

    # konfigurasi & folder data yang disiapkan Laragon saat pertama kali Start All
    $ini = Join-Path $mysqlDir.FullName 'my.ini'
    if (-not (Test-Path $ini)) { Write-Log "my.ini tidak ada: $ini"; Show-Error $FirstTime }
    $dataDir = $null
    foreach ($line in Get-Content $ini) { if ($line -match '^\s*datadir\s*=\s*"?([^"]+?)"?\s*$') { $dataDir = $Matches[1].Trim() } }
    if (-not $dataDir -or -not (Test-Path (Join-Path $dataDir 'mysql'))) { Write-Log "Folder data MySQL belum siap: $dataDir"; Show-Error $FirstTime }
    $errLog = Join-Path $dataDir 'mysqld.log'

    Write-Log "Menjalankan MySQL: $($mysqlDir.FullName) (data: $dataDir)"
    Start-Process -FilePath (Join-Path $mysqlDir.FullName 'bin\mysqld.exe') -ArgumentList @("--defaults-file=`"$ini`"", "--log-error=`"$errLog`"") -WindowStyle Hidden
    if (-not (Wait-Port 3306 40)) {
      if (Test-Path $errLog) {
        Write-Log '--- 15 baris terakhir log MySQL ---'
        Get-Content $errLog -Tail 15 | ForEach-Object { Write-Log "  $_" }
      }
      Show-Error "MySQL gagal menyala.`nBuka Laragon lalu klik 'Start All', kemudian jalankan shortcut ini lagi.`nPenyebab detail ada di logs\launcher.log."
    }
  }
}
Write-Log 'MySQL siap'
if ($OnlyMySql) { exit 0 }

# ---------- 2. Server aplikasi ----------
# Node.js bawaan aplikasi (portable) diutamakan; tidak perlu instal Node.js
$bundled = Join-Path $AppDir 'runtime\node\node.exe'
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) {
  foreach ($c in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) {
    if ($c -and (Test-Path $c)) { $node = $c; break }
  }
  if (-not $node -and $LaragonDir) {
    $found = Get-ChildItem (Join-Path $LaragonDir 'bin\nodejs') -Recurse -Filter node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $node = $found.FullName }
  }
}
if (-not $node) { Show-Error 'Node.js tidak ditemukan. Instal Node.js 20+ dari nodejs.org.' }

# Server sudah jalan tapi kodenya versi lama (mis. habis "git pull")? -> restart agar versi baru & database ikut diperbarui
if (Test-Port $Port) {
  $diskCommit = ''
  try {
    $gitDir = Join-Path (Split-Path -Parent $AppDir) '.git'
    $head = (Get-Content (Join-Path $gitDir 'HEAD') -Raw).Trim()
    if ($head -like 'ref:*') {
      $ref = $head.Substring(4).Trim()
      $refFile = Join-Path $gitDir ($ref -replace '/', '\')
      if (Test-Path $refFile) { $diskCommit = (Get-Content $refFile -Raw).Trim() }
      elseif (Test-Path (Join-Path $gitDir 'packed-refs')) {
        $line = Get-Content (Join-Path $gitDir 'packed-refs') | Where-Object { $_ -like "* $ref" } | Select-Object -First 1
        if ($line) { $diskCommit = $line.Split(' ')[0] }
      }
    } else { $diskCommit = $head }
  } catch { $diskCommit = '' }
  $running = ''
  try { $running = (Invoke-RestMethod -Uri "http://localhost:$Port/api/version" -TimeoutSec 5).commit } catch { $running = '?' }
  if ($diskCommit -and $running -ne $diskCommit) {
    Write-Log "Versi server ($running) berbeda dengan kode di disk ($diskCommit): restart server"
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"
      if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -like '*server.js*') { Stop-Process -Id $p.ProcessId -Force }
    }
    for ($i = 0; $i -lt 20 -and (Test-Port $Port); $i++) { Start-Sleep -Milliseconds 500 }
  }
}

if (-not (Test-Port $Port)) {
  Write-Log 'Memperbarui struktur database (migrasi)'
  $mig = Start-Process -FilePath $node -ArgumentList 'scripts\migrate.js' -WorkingDirectory $AppDir -WindowStyle Hidden -Wait -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir 'migrate.log') -RedirectStandardError (Join-Path $LogDir 'migrate-error.log')
  if ($mig.ExitCode -ne 0) { Show-Error 'Migrasi database gagal. Lihat logs\migrate-error.log.' }

  Write-Log "Menjalankan server dengan $node"
  $stamp = Get-Date -Format 'yyyyMMdd'
  Start-Process -FilePath $node -ArgumentList 'src\server.js' -WorkingDirectory $AppDir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $LogDir "server-$stamp.log") -RedirectStandardError (Join-Path $LogDir "server-error-$stamp.log")
  if (-not (Wait-Port $Port 40)) { Show-Error "Server aplikasi gagal menyala. Lihat logs\server-error-$stamp.log." }
}
Write-Log 'Server siap'

# ---------- 3. Buka aplikasi ----------
$url = "http://localhost:$Port$StartPage"
$openArgs = @{ Url = $url; ProfileName = $(if ($Mode -eq 'admin') { 'browser-admin' } else { 'browser' }) }
if ($SilentPrint) { $openArgs.SilentPrint = $true }
& (Join-Path $PSScriptRoot 'buka-browser.ps1') @openArgs
Write-Log "Dibuka: $url"
