# =====================================================================
#  Perbaiki MySQL Laragon yang tidak mau menyala karena error:
#    "Can't open shared library ... component_reference_cache.dll (errno: 126)"
#
#  Yang dilakukan:
#   1) cari Laragon & folder MySQL yang dipakai
#   2) cadangkan folder data MySQL (data tidak diubah sama sekali)
#   3) salin DLL plugin MySQL 8.0.30 resmi (dari folder lib\plugin di paket ini)
#   4) pasang Visual C++ Runtime bila belum ada
#   5) nyalakan MySQL & laporkan hasilnya
#  Semua keluaran juga disimpan ke hasil-perbaikan.txt (kirim file ini bila gagal).
# =====================================================================
$ErrorActionPreference = 'Stop'
$Here    = $PSScriptRoot
$Version = '8.0.30'
$Report  = Join-Path $Here 'hasil-perbaikan.txt'
try { Start-Transcript -Path $Report -Force | Out-Null } catch { }

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    OK  $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    !!  $m" -ForegroundColor Yellow }
function Fail($m) {
  Write-Host ''
  Write-Host "GAGAL: $m" -ForegroundColor Red
  Write-Host ''
  Write-Host "Kirim file ini ke pembuat aplikasi: $Report" -ForegroundColor Yellow
  try { Stop-Transcript | Out-Null } catch { }
  exit 1
}
function Test-Port($p) {
  $c = New-Object Net.Sockets.TcpClient
  try { return $c.ConnectAsync('127.0.0.1', $p).Wait(300) -and $c.Connected } catch { return $false } finally { $c.Close() }
}
function Find-Laragon {
  $proc = Get-Process laragon -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
  if ($proc) { return (Split-Path -Parent $proc.Path) }
  $drives = Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | Where-Object { $_.Root -match '^[A-Z]:\\$' } | ForEach-Object { $_.Root }
  foreach ($d in $drives) {
    foreach ($sub in @('laragon', 'Laragon', 'Program Files\laragon', 'apps\laragon', 'tools\laragon')) {
      $dir = Join-Path $d $sub
      if (Test-Path (Join-Path $dir 'bin\mysql')) { return $dir }
    }
  }
  return $null
}

Write-Host '=============================================' -ForegroundColor Cyan
Write-Host '   PERBAIKI MYSQL LARAGON - Husada Mart' -ForegroundColor Cyan
Write-Host '=============================================' -ForegroundColor Cyan
Write-Host "Waktu   : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Write-Host "Komputer: $env:COMPUTERNAME"

$srcPlugin = Join-Path $Here 'lib\plugin'
if (-not (Test-Path (Join-Path $srcPlugin 'component_reference_cache.dll'))) {
  Write-Host "Folder paket: $Here"
  if ($Here -like "$env:TEMP*" -or $Here -like '*\Temp\*') {
    Fail "PERBAIKI-MYSQL.bat dijalankan langsung dari DALAM file ZIP, jadi file DLL tidak ikut terbaca.`nTutup jendela ini, klik kanan perbaiki-mysql.zip > Extract All > Extract,`nlalu buka folder hasil ekstrak dan klik dua kali PERBAIKI-MYSQL.bat di sana."
  }
  if (-not (Test-Path (Join-Path $Here 'vc_redist.x64.exe'))) {
    Fail "Folder ini bukan paket lengkap (kemungkinan folder hasil update git, yang memang tanpa file DLL).`nPakai folder hasil ekstrak perbaiki-mysql.zip (dikirim lewat AnyDesk / flashdisk)."
  }
  Fail "File lib\plugin\component_reference_cache.dll hilang dari paket -> kemungkinan DIHAPUS ANTIVIRUS (Smadav / Windows Defender).`nPulihkan file dari karantina antivirus / matikan sementara antivirus,`nekstrak ulang perbaiki-mysql.zip, lalu jalankan lagi."
}

# ---------- 1. Laragon & MySQL ----------
Step 'Mencari Laragon & MySQL'
$LaragonDir = Find-Laragon
if (-not $LaragonDir) { Fail 'Laragon tidak ditemukan di komputer ini.' }
Ok "Laragon: $LaragonDir"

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
if (-not $mysqlDir) { Fail "MySQL tidak ditemukan di $LaragonDir\bin\mysql." }
Ok "MySQL dipakai: $($mysqlDir.FullName)"
if ($mysqlDir.Name -notmatch [regex]::Escape($Version)) {
  Fail "Versi MySQL di komputer ini ($($mysqlDir.Name)) BUKAN $Version.`nPaket ini khusus MySQL $Version, jadi tidak dipasang agar tidak merusak apa pun."
}

$ini = Join-Path $mysqlDir.FullName 'my.ini'
if (-not (Test-Path $ini)) { Fail "File pengaturan MySQL tidak ada: $ini" }
$dataDir = $null
foreach ($line in Get-Content $ini) { if ($line -match '^\s*datadir\s*=\s*"?([^"]+?)"?\s*$') { $dataDir = $Matches[1].Trim() } }
if (-not $dataDir) { $dataDir = Join-Path $mysqlDir.FullName 'data' }
$dataDir = $dataDir -replace '/', '\'
if (-not (Test-Path (Join-Path $dataDir 'mysql'))) { Fail "Folder data MySQL tidak ditemukan / belum lengkap: $dataDir" }
Ok "Folder data: $dataDir"

if (Test-Port 3306) {
  Write-Host ''
  Write-Host 'MySQL SUDAH MENYALA (port 3306 aktif). Tidak ada yang perlu diperbaiki.' -ForegroundColor Green
  Write-Host 'Silakan buka aplikasi Husada Mart seperti biasa.'
  try { Stop-Transcript | Out-Null } catch { }
  exit 0
}

# sisa proses mysqld yang macet (bukan yang sedang melayani) -> hentikan agar folder data aman disalin
$stuck = Get-Process mysqld -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$LaragonDir*" }
if ($stuck) { $stuck | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Warn 'Proses MySQL yang macet dihentikan' }

# ---------- 2. Cadangan data ----------
Step 'Mencadangkan folder data MySQL (data asli TIDAK diubah)'
$stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "$dataDir-cadangan-$stamp"
# sudah ada cadangan dari percobaan sebelumnya (MySQL belum pernah menyala sejak itu) -> tidak perlu dobel
$prev = Get-ChildItem (Split-Path -Parent $dataDir) -Directory -Filter "$(Split-Path -Leaf $dataDir)-cadangan-*" -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1
if ($prev) {
  $backup = $prev.FullName
  Ok "Cadangan sebelumnya sudah ada, dipakai: $backup"
} else { try {
  Copy-Item -Path $dataDir -Destination $backup -Recurse -Force
  $mb = [math]::Round(((Get-ChildItem $backup -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
  Ok "Cadangan dibuat: $backup ($mb MB)"
} catch {
  Fail "Gagal mencadangkan folder data: $($_.Exception.Message)`nPastikan ruang disk cukup, lalu jalankan lagi."
} }

# ---------- 3. Salin DLL plugin ----------
Step 'Menyalin file plugin MySQL yang hilang'
$dstPlugin = Join-Path $mysqlDir.FullName 'lib\plugin'
New-Item -ItemType Directory -Force -Path $dstPlugin | Out-Null
$copied = 0
foreach ($f in Get-ChildItem $srcPlugin -File) {
  $dst = Join-Path $dstPlugin $f.Name
  if (-not (Test-Path $dst) -or (Get-Item $dst).Length -eq 0) {
    Copy-Item $f.FullName $dst -Force
    $copied++
  }
}
Ok "$copied file disalin ke $dstPlugin"
Start-Sleep -Seconds 3   # beri waktu antivirus bereaksi
$keyDll = Join-Path $dstPlugin 'component_reference_cache.dll'
if (-not (Test-Path $keyDll)) {
  Fail "component_reference_cache.dll HILANG lagi setelah disalin -> kemungkinan besar DIHAPUS ANTIVIRUS (Smadav / Windows Defender).`nTambahkan folder $LaragonDir ke pengecualian (exclusion) antivirus, pulihkan file dari karantina, lalu jalankan perbaikan ini lagi."
}
Ok 'component_reference_cache.dll ada di tempatnya'

# ---------- 4. Visual C++ Runtime ----------
# a) runtime sistem harus ada (dipakai juga oleh DLL lain)
Step 'Memeriksa Microsoft Visual C++ Runtime'
$sys = Join-Path $env:WINDIR 'System32'
$rtNames = @('vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll')
foreach ($n in $rtNames) {
  $f = Join-Path $sys $n
  if (Test-Path $f) { Write-Host "    sistem: $n versi $((Get-Item $f).VersionInfo.FileVersion)" } else { Write-Host "    sistem: $n TIDAK ADA" }
}
if ($rtNames | Where-Object { -not (Test-Path (Join-Path $sys $_)) }) {
  Warn 'Runtime sistem belum lengkap -> memasang Visual C++ Runtime (klik YES bila diminta izin)'
  $vc = Join-Path $Here 'vc_redist.x64.exe'
  if (Test-Path $vc) {
    try { $p = Start-Process $vc -ArgumentList '/install', '/passive', '/norestart' -Verb RunAs -Wait -PassThru; Ok "Pemasang Visual C++ selesai (kode $($p.ExitCode))" }
    catch { Warn "Pemasangan Visual C++ dibatalkan / gagal: $($_.Exception.Message)" }
  }
}
# b) Visual C++ Runtime 14.50 (terbaru) membuat mysqld 8.0.30 crash (0xC0000409) saat start.
#    Solusi: taruh runtime 14.44 yang terbukti cocok DI FOLDER bin MySQL. Windows memakai DLL
#    dari folder program lebih dulu, jadi hanya MySQL yang terpengaruh; program lain tetap normal.
Step 'Memasang Visual C++ Runtime khusus untuk MySQL (versi 14.44, hanya di folder MySQL)'
$rtSrc = Join-Path $Here 'runtime'
$binDir = Join-Path $mysqlDir.FullName 'bin'
foreach ($n in $rtNames) {
  $src = Join-Path $rtSrc $n
  if (-not (Test-Path $src)) { Fail "File paket tidak lengkap: runtime\$n tidak ada. Ekstrak ulang perbaiki-mysql.zip." }
  Copy-Item $src (Join-Path $binDir $n) -Force
}
Start-Sleep -Seconds 2
foreach ($n in $rtNames) {
  $f = Join-Path $binDir $n
  if (Test-Path $f) { Ok "$n versi $((Get-Item $f).VersionInfo.FileVersion) -> $binDir" }
  else { Fail "$n hilang dari $binDir setelah disalin -> kemungkinan dihapus antivirus. Tambahkan C:\laragon ke pengecualian antivirus lalu jalankan lagi." }
}

# ---------- 5. Nyalakan MySQL ----------
Step 'Menyalakan MySQL (bisa sampai beberapa menit bila MySQL sedang memulihkan data)'
$errLog = Join-Path $dataDir 'mysqld.log'
$startTime = Get-Date
$mysqld = Start-Process -FilePath (Join-Path $mysqlDir.FullName 'bin\mysqld.exe') `
  -ArgumentList @("--defaults-file=`"$ini`"", "--log-error=`"$errLog`"") -WindowStyle Hidden -PassThru
$null = $mysqld.Handle   # agar ExitCode terbaca setelah proses berhenti
$limit = [DateTime]::Now.AddSeconds(300)
$up = $false; $n = 0
while ([DateTime]::Now -lt $limit) {
  if (Test-Port 3306) { $up = $true; break }
  if ($mysqld.HasExited) { break }
  Start-Sleep -Milliseconds 500
  $n++; if ($n % 20 -eq 0) { Write-Host "    ... masih menunggu ($([int]($n / 2)) detik)" }
}

if ($up) {
  Write-Host ''
  Write-Host '=============================================' -ForegroundColor Green
  Write-Host '   BERHASIL! MySQL sudah menyala.' -ForegroundColor Green
  Write-Host '=============================================' -ForegroundColor Green
  Write-Host 'Silakan buka aplikasi Husada Mart seperti biasa.'
  Write-Host "Cadangan data lama tetap disimpan di: $backup"
  Write-Host '(boleh dihapus setelah beberapa hari bila semua normal)'
  try { Stop-Transcript | Out-Null } catch { }
  exit 0
}

Write-Host ''
if ($mysqld.HasExited) {
  $code = $mysqld.ExitCode
  $hex = '0x{0:X8}' -f ([int64]$code -band 0xFFFFFFFF)
  Warn "Proses MySQL BERHENTI sendiri, kode keluar $code ($hex)"
  switch ($hex) {
    '0xC0000135' { Warn 'Artinya: ada file DLL yang dibutuhkan MySQL tidak ditemukan.' }
    '0xC0000005' { Warn 'Artinya: MySQL crash (access violation) - biasanya runtime/antivirus.' }
    '0xC000007B' { Warn 'Artinya: DLL 32-bit/64-bit tercampur.' }
    '0xC0000409' { Warn 'Artinya: MySQL crash (stack buffer overrun).' }
  }
} else {
  Warn 'MySQL masih berjalan setelah 5 menit tetapi belum siap menerima koneksi (port 3306 tertutup).'
}

Write-Host ''
Write-Host '--- 40 baris terakhir log MySQL ---' -ForegroundColor Yellow
if (Test-Path $errLog) {
  $fs = [IO.File]::Open($errLog, 'Open', 'Read', 'ReadWrite')
  try { $txt = (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Close() }
  $txt -split "`r?`n" | Where-Object { $_ } | Select-Object -Last 40 | ForEach-Object { Write-Host "  $_" }
} else { Write-Host '  (file log tidak ada)' }

Write-Host ''
Write-Host '--- Catatan crash dari Windows (Event Log) ---' -ForegroundColor Yellow
try {
  $ev = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $startTime.AddMinutes(-1) } -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -match 'mysqld' } | Select-Object -First 5
  if ($ev) { $ev | ForEach-Object { Write-Host "  [$($_.TimeCreated)] $($_.ProviderName) id=$($_.Id)"; ($_.Message -split "`r?`n" | Select-Object -First 12) | ForEach-Object { Write-Host "    $_" } } }
  else { Write-Host '  (tidak ada catatan crash mysqld)' }
} catch { Write-Host "  (gagal membaca Event Log: $($_.Exception.Message))" }

Write-Host ''
Write-Host '--- Port 3306 dipakai program lain? ---' -ForegroundColor Yellow
try {
  $c = Get-NetTCPConnection -LocalPort 3306 -State Listen -ErrorAction SilentlyContinue
  if ($c) { $c | ForEach-Object { $pp = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; Write-Host "  dipakai oleh: $($pp.ProcessName) ($($pp.Path))" } }
  else { Write-Host '  (tidak ada)' }
} catch { Write-Host '  (tidak bisa diperiksa)' }
Fail 'MySQL masih belum mau menyala. Kirim file hasil-perbaikan.txt ke pembuat aplikasi.'
