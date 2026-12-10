# =====================================================================
#  DIAGNOSA MySQL Laragon yang crash saat start (0xC0000409)
#
#  Menjalankan beberapa uji pembanding memakai SALINAN data & port lain (3399),
#  sehingga data asli dan MySQL asli TIDAK disentuh:
#    U1  data BARU (kosong)        + tanpa my.ini -> crash?  ya = masalah komputer
#    U2  salinan data asli         + my.ini        -> mengulang crash
#    U3  salinan data asli         + tanpa my.ini  -> lolos? = pemicu di my.ini
#    U4  U3 + tanpa mysqld-auto.cnf                -> lolos? = pemicu di mysqld-auto.cnf
#  Perbaikan otomatis hanya diterapkan bila sudah TERBUKTI berhasil di salinan.
#  Hasil lengkap + salinan data dibungkus ke Desktop\diagnosa-mysql-kasir.zip
# =====================================================================
param([string]$LaragonDir = '', [switch]$SkipZip, [switch]$NoFix, [int]$TestPort = 3399)
$ErrorActionPreference = 'Stop'
$Here  = $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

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
if (-not $LaragonDir) { $LaragonDir = Find-Laragon }
if (-not $LaragonDir) { Write-Host 'Laragon tidak ditemukan.' -ForegroundColor Red; exit 1 }

$Work = Join-Path $LaragonDir "diagnosa-$stamp"
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Report = Join-Path $Work 'laporan.txt'
try { Start-Transcript -Path $Report -Force | Out-Null } catch { }

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Info($m) { Write-Host "    $m" }
function Test-Port($p) {
  $c = New-Object Net.Sockets.TcpClient
  try { return $c.ConnectAsync('127.0.0.1', $p).Wait(300) -and $c.Connected } catch { return $false } finally { $c.Close() }
}
function Read-Shared($path) {
  if (-not (Test-Path $path)) { return '' }
  $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try { return (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Close() }
}
function Copy-Data($src, $dst) {
  # salin folder data tanpa file sementara / pid / log lama
  & robocopy.exe $src $dst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XF '*.pid' 'ibtmp1' 'mysqld.log' '*.err' /XD '#innodb_temp' | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy gagal (kode $LASTEXITCODE)" }
}
$ReadyRx = 'ready for connections\. Version'   # baris server utama (BUKAN "X Plugin ready for connections")
# Matikan proses uji & tunggu sampai benar-benar mati + port uji bebas
# (mysqld 8 di Windows = proses induk/monitor + proses anak/server: keduanya harus dimatikan)
function Get-TestMysqld {
  @(Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Work) })
}
function Stop-Mysqld($p) {
  if ($p -and -not $p.HasExited) { & taskkill.exe /F /T /PID $p.Id 2>$null | Out-Null }
  $limit = [DateTime]::Now.AddSeconds(60)
  while ([DateTime]::Now -lt $limit) {
    $left = Get-TestMysqld
    if ($left.Count -eq 0 -and -not (Test-Port $TestPort)) { break }
    $left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 500
  }
  if ((Get-TestMysqld).Count -gt 0 -or (Test-Port $TestPort)) { throw "Proses uji mysqld tidak bisa dihentikan / port $TestPort masih dipakai" }
  Start-Sleep -Seconds 2   # beri waktu Windows melepas kunci file
}
# Jalankan mysqld; kembalikan 'LOLOS' / 'CRASH <kode>' / 'BERHENTI <kode>' / 'MACET'
function Invoke-Mysqld($name, [string[]]$argList, $logFile, $seconds) {
  Info "menjalankan: mysqld $($argList -join ' ')"
  $p = Start-Process -FilePath $Mysqld -ArgumentList $argList -WindowStyle Hidden -PassThru
  $null = $p.Handle
  $limit = [DateTime]::Now.AddSeconds($seconds)
  $result = 'MACET'
  while ([DateTime]::Now -lt $limit) {
    if ((Read-Shared $logFile) -match $ReadyRx) { $result = 'LOLOS'; break }
    if ($p.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($result -ne 'LOLOS' -and $p.HasExited) {
    $hex = '0x{0:X8}' -f ([int64]$p.ExitCode -band 0xFFFFFFFF)
    $result = if ($hex -like '0xC*') { "CRASH $hex" } else { "BERHENTI kode $($p.ExitCode)" }
  }
  Stop-Mysqld $p
  $lines = (Read-Shared $logFile) -split "`r?`n" | Where-Object { $_ }
  Info "HASIL $name : $result"
  Info "--- baris terakhir log $name ---"
  $lines | Select-Object -Last 15 | ForEach-Object { Info "  $_" }
  return $result
}

Write-Host '=============================================' -ForegroundColor Cyan
Write-Host '   DIAGNOSA MYSQL - Husada Mart' -ForegroundColor Cyan
Write-Host '=============================================' -ForegroundColor Cyan
Info "Waktu      : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Info "Folder kerja: $Work"

# ---------- A. Lokasi MySQL ----------
Step 'Lokasi MySQL'
$chosen = $null
$lini = Join-Path $LaragonDir 'usr\laragon.ini'
if (Test-Path $lini) {
  $sec = ''
  foreach ($line in Get-Content $lini) {
    if ($line -match '^\s*\[(.+)\]') { $sec = $Matches[1].ToLower(); continue }
    if ($sec -eq 'mysql' -and $line -match '^\s*Version\s*=\s*(.+?)\s*$') { $chosen = $Matches[1] }
  }
}
$mysqlDirs = Get-ChildItem (Join-Path $LaragonDir 'bin\mysql') -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'bin\mysqld.exe') }
$mysqlDir = $mysqlDirs | Where-Object { $_.Name -eq $chosen } | Select-Object -First 1
if (-not $mysqlDir) { $mysqlDir = $mysqlDirs | Sort-Object Name -Descending | Select-Object -First 1 }
$Base   = $mysqlDir.FullName
$Mysqld = Join-Path $Base 'bin\mysqld.exe'
$Ini    = Join-Path $Base 'my.ini'
$DataDir = $null
foreach ($line in Get-Content $Ini) { if ($line -match '^\s*datadir\s*=\s*"?([^"]+?)"?\s*$') { $DataDir = $Matches[1].Trim() } }
$DataDir = $DataDir -replace '/', '\'
$RealPort = 3306; $sec = ''
foreach ($line in Get-Content $Ini) {
  if ($line -match '^\s*\[(.+)\]') { $sec = $Matches[1].ToLower(); continue }
  if ($sec -eq 'mysqld' -and $line -match '^\s*port\s*=\s*(\d+)') { $RealPort = [int]$Matches[1] }
}
Info "Laragon : $LaragonDir"
Info "MySQL   : $Base"
Info "Data    : $DataDir"
Info "Semua versi MySQL di Laragon: $(($mysqlDirs | ForEach-Object Name) -join ', ')"
if (Test-Port $RealPort) { Info "CATATAN: port $RealPort sedang aktif (ada MySQL yang menyala)." }

# ---------- B. Info komputer ----------
Step 'Info komputer'
try { $os = Get-CimInstance Win32_OperatingSystem; Info "Windows : $($os.Caption) build $($os.BuildNumber), terpasang $($os.InstallDate), nyala sejak $($os.LastBootUpTime)" } catch { }
try { $tz = Get-TimeZone; Info "Zona    : Id='$($tz.Id)' Standard='$($tz.StandardName)' Display='$($tz.DisplayName)'" } catch { }
try { Info "Bahasa  : culture=$((Get-Culture).Name) ui=$((Get-UICulture).Name) sistem=$((Get-WinSystemLocale).Name)" } catch { }
Info "Nama PC : $env:COMPUTERNAME  user=$env:USERNAME"
try { $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1; Info "CPU     : $($cpu.Name) ($($cpu.NumberOfLogicalProcessors) logical)" } catch { }
try { Info "RAM     : $([math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)) GB" } catch { }
try { Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null } | ForEach-Object { Info "Disk $($_.Name): sisa $([math]::Round($_.Free / 1GB, 1)) GB" } } catch { }
try { Get-Service | Where-Object { $_.Name -match 'mysql|maria' -or $_.DisplayName -match 'mysql|maria' } | ForEach-Object { Info "Service : $($_.Name) [$($_.Status)] $($_.DisplayName)" } } catch { }
try { Get-Process | Where-Object { $_.ProcessName -match 'mysql|maria|laragon' } | ForEach-Object { Info "Proses  : $($_.ProcessName) pid=$($_.Id) $($_.Path)" } } catch { }
Info 'Update Windows terakhir:'
try { Get-HotFix | Sort-Object InstalledOn -Descending -ErrorAction SilentlyContinue | Select-Object -First 8 | ForEach-Object { Info "  $($_.InstalledOn) $($_.HotFixID) $($_.Description)" } } catch { }
Info 'Program terpasang 14 hari terakhir:'
try {
  $since = (Get-Date).AddDays(-14).ToString('yyyyMMdd')
  Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -and $_.InstallDate -and $_.InstallDate -ge $since } |
    Sort-Object InstallDate -Descending | ForEach-Object { Info "  $($_.InstallDate) $($_.DisplayName) $($_.DisplayVersion)" }
} catch { }

# ---------- C. File pengaturan & log ----------
Step 'Isi my.ini'
Get-Content $Ini | ForEach-Object { Info "  $_" }
Info "my.ini terakhir diubah: $((Get-Item $Ini).LastWriteTime)"
Step 'Isi folder data (tingkat atas)'
Get-ChildItem $DataDir -Force | Sort-Object LastWriteTime -Descending | ForEach-Object {
  $sz = if ($_.PSIsContainer) { '<DIR>' } else { "$([math]::Round($_.Length / 1KB)) KB" }
  Info ("  {0:yyyy-MM-dd HH:mm}  {1,12}  {2}" -f $_.LastWriteTime, $sz, $_.Name)
}
foreach ($f in @('mysqld-auto.cnf', 'auto.cnf')) {
  $p = Join-Path $DataDir $f
  if (Test-Path $p) { Step "Isi $f"; Info (Read-Shared $p) }
}
Step 'Riwayat log MySQL asli (mysqld.log)'
$realLog = Join-Path $DataDir 'mysqld.log'
$logLines = (Read-Shared $realLog) -split "`r?`n" | Where-Object { $_ }
Info "jumlah baris: $($logLines.Count)"
$lastReady = $null
for ($i = $logLines.Count - 1; $i -ge 0; $i--) { if ($logLines[$i] -match $ReadyRx) { $lastReady = $i; break } }
if ($null -ne $lastReady) {
  Info "Terakhir MySQL BERHASIL menyala (baris $lastReady). 60 baris setelahnya:"
  $logLines[$lastReady..([math]::Min($lastReady + 60, $logLines.Count - 1))] | ForEach-Object { Info "  $_" }
} else { Info 'Tidak ada catatan MySQL pernah berhasil menyala di log ini.' }
Info '--- semua [ERROR] terakhir (maks 30) ---'
$logLines | Where-Object { $_ -match '\[ERROR\]' } | Select-Object -Last 30 | ForEach-Object { Info "  $_" }
Info '--- 30 baris terakhir ---'
$logLines | Select-Object -Last 30 | ForEach-Object { Info "  $_" }
Copy-Item $realLog (Join-Path $Work 'mysqld-asli.log') -ErrorAction SilentlyContinue
Copy-Item $Ini (Join-Path $Work 'my-asli.ini') -ErrorAction SilentlyContinue

try {
# ---------- D. Uji pembanding ----------
if (Test-Port $TestPort) { throw "Port uji $TestPort sedang dipakai program lain" }
$common = @("--port=$TestPort", "--mysqlx-port=$($TestPort + 30000)", '--log-error-verbosity=3', "--socket=diag$TestPort")
$res = @{}

Step 'U1: data BARU (kosong), tanpa my.ini'
$fresh = Join-Path $Work 'data-baru'
$initLog = Join-Path $Work 'u1-initialize.log'
$p = Start-Process -FilePath $Mysqld -ArgumentList @('--no-defaults', '--initialize-insecure', "--basedir=`"$Base`"", "--datadir=`"$fresh`"", "--log-error=`"$initLog`"") -WindowStyle Hidden -PassThru
$null = $p.Handle
if (-not $p.WaitForExit(300000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
$initCode = '0x{0:X8}' -f ([int64]$p.ExitCode -band 0xFFFFFFFF)
Stop-Mysqld $p
Info "membuat data baru: kode $initCode"
(Read-Shared $initLog) -split "`r?`n" | Where-Object { $_ } | Select-Object -Last 8 | ForEach-Object { Info "  $_" }
if ($p.ExitCode -eq 0) {
  $log = Join-Path $Work 'u1.log'
  $res.U1 = Invoke-Mysqld 'U1' (@('--no-defaults', "--basedir=`"$Base`"", "--datadir=`"$fresh`"", "--log-error=`"$log`"") + $common) $log 120
} else { $res.U1 = "GAGAL INIT $initCode" ; Info "HASIL U1 : $($res.U1)" }

Step 'Menyalin data asli untuk uji (data asli tidak disentuh)'
$copy = Join-Path $Work 'data-salinan'
Copy-Data $DataDir $copy
Info "disalin ke $copy"

Step 'U2: salinan data asli + my.ini (mengulang kondisi asli)'
$log = Join-Path $Work 'u2.log'
$res.U2 = Invoke-Mysqld 'U2' (@("--defaults-file=`"$Ini`"", "--datadir=`"$copy`"", "--log-error=`"$log`"") + $common) $log 180

Step 'U3: salinan data asli, TANPA my.ini'
$log = Join-Path $Work 'u3.log'
$res.U3 = Invoke-Mysqld 'U3' (@('--no-defaults', "--basedir=`"$Base`"", "--datadir=`"$copy`"", "--log-error=`"$log`"") + $common) $log 180

$autoCnf = Join-Path $copy 'mysqld-auto.cnf'
if (Test-Path $autoCnf) {
  Step 'U4: seperti U3 tetapi mysqld-auto.cnf disingkirkan'
  Rename-Item $autoCnf 'mysqld-auto.cnf.uji'
  $log = Join-Path $Work 'u4.log'
  $res.U4 = Invoke-Mysqld 'U4' (@('--no-defaults', "--basedir=`"$Base`"", "--datadir=`"$copy`"", "--log-error=`"$log`"") + $common) $log 180
  $log = Join-Path $Work 'u5.log'
  Step 'U5: seperti U2 (dengan my.ini) tetapi mysqld-auto.cnf disingkirkan'
  $res.U5 = Invoke-Mysqld 'U5' (@("--defaults-file=`"$Ini`"", "--datadir=`"$copy`"", "--log-error=`"$log`"") + $common) $log 180
} else { Info 'mysqld-auto.cnf tidak ada (U4/U5 dilewati)' }

# file pendukung yang dibaca di awal start & aman dibuat ulang oleh MySQL
$ExtraRx = '^(auto\.cnf|mysqld-auto\.cnf.*|.*\.pem|binlog\..*|.*-bin\..*|ib_buffer_pool|.*\.pid|.*\.err|.*\.log)$'
Step 'U6: salinan data HANYA file inti database (tanpa auto.cnf, sertifikat, binlog, dll) + my.ini'
Get-ChildItem $copy -File -Force | Where-Object { $_.Name -match $ExtraRx } | ForEach-Object { Remove-Item $_.FullName -Force; Info "  dibuang dari salinan: $($_.Name)" }
$log = Join-Path $Work 'u6.log'
$res.U6 = Invoke-Mysqld 'U6' (@("--defaults-file=`"$Ini`"", "--datadir=`"$copy`"", "--log-error=`"$log`"") + $common) $log 180

# ---------- E. Kesimpulan ----------
Step 'KESIMPULAN'
$res.GetEnumerator() | Sort-Object Name | ForEach-Object { Info ("{0} = {1}" -f $_.Name, $_.Value) }
$fix = $null
if ($res.U1 -ne 'LOLOS') {
  Info '>> MySQL crash bahkan dengan data BARU -> penyebab ada di KOMPUTER (bukan data / my.ini).'
} elseif ($res.U2 -eq 'LOLOS') {
  Info '>> Salinan data + my.ini LOLOS -> crash di MySQL asli dipicu file yang tidak ikut disalin (pid / log / ibtmp1 / #innodb_temp).'
  $fix = 'bersihkan'
} elseif ($res.U5 -eq 'LOLOS') {
  Info '>> Pemicu: file mysqld-auto.cnf (pengaturan tersimpan) di folder data.'
  $fix = 'autocnf'
} elseif ($res.U6 -eq 'LOLOS') {
  Info '>> Pemicu: salah satu file pendukung di folder data (auto.cnf / sertifikat / binlog / buffer pool).'
  $fix = 'minimal'
} elseif ($res.U3 -eq 'LOLOS') {
  Info '>> Pemicu: pengaturan di my.ini.'
  $fix = 'myini'
} else {
  Info '>> Data baru lolos tetapi salinan data asli tetap crash -> pemicu ada di DATA. Perlu dianalisis dari zip.'
}

# ---------- F. Perbaikan (hanya yang sudah terbukti) ----------
if ($fix -and -not $NoFix) {
  Step "Menerapkan perbaikan yang sudah terbukti ($fix)"
  if (Test-Port $RealPort) { Info "MySQL asli sudah menyala, perbaikan tidak perlu." }
  else {
    $moved = Join-Path $Work 'file-disingkirkan'
    New-Item -ItemType Directory -Force -Path $moved | Out-Null
    switch ($fix) {
      'bersihkan' {
        Get-ChildItem $DataDir -Force | Where-Object { $_.Name -like '*.pid' -or $_.Name -eq 'ibtmp1' } | ForEach-Object { Move-Item $_.FullName $moved -Force; Info "disingkirkan: $($_.Name)" }
        $tmpDir = Join-Path $DataDir '#innodb_temp'
        if (Test-Path $tmpDir) { Move-Item $tmpDir (Join-Path $moved '#innodb_temp') -Force; Info 'disingkirkan: #innodb_temp' }
        if (Test-Path $realLog) { Move-Item $realLog (Join-Path $moved 'mysqld.log') -Force; Info 'disingkirkan: mysqld.log (log lama)' }
      }
      'autocnf' { Move-Item (Join-Path $DataDir 'mysqld-auto.cnf') $moved -Force; Info 'disingkirkan: mysqld-auto.cnf' }
      'minimal' {
        Get-ChildItem $DataDir -File -Force | Where-Object { $_.Name -match $ExtraRx } | ForEach-Object { Move-Item $_.FullName $moved -Force; Info "disingkirkan: $($_.Name)" }
        $realLog = Join-Path $DataDir 'mysqld.log'
      }
      'myini'   {
        Copy-Item $Ini (Join-Path $moved 'my.ini') -Force
        $clean = @('[client]', "port=$RealPort", '', '[mysqld]', "port=$RealPort", 'key_buffer_size=256M', 'max_allowed_packet=512M',
          'secure-file-priv=""', 'explicit_defaults_for_timestamp=1', "datadir= `"$($DataDir -replace '\\', '/')`"",
          'default_authentication_plugin=mysql_native_password', '', '[mysqldump]', 'quick', 'max_allowed_packet=512M')
        Set-Content -Path $Ini -Value $clean -Encoding ascii
        Info 'my.ini diganti versi bersih (yang lama disimpan di file-disingkirkan)'
      }
    }
    Info "File yang disingkirkan disimpan di: $moved"
    Step 'Menyalakan MySQL asli'
    $log = $realLog
    $p = Start-Process -FilePath $Mysqld -ArgumentList @("--defaults-file=`"$Ini`"", "--log-error=`"$log`"") -WindowStyle Hidden -PassThru
    $limit = [DateTime]::Now.AddSeconds(300); $up = $false
    while ([DateTime]::Now -lt $limit) { if (Test-Port $RealPort) { $up = $true; break }; if ($p.HasExited) { break }; Start-Sleep -Milliseconds 500 }
    if ($up) { Write-Host ''; Write-Host '   BERHASIL! MySQL asli sudah menyala. Silakan buka Husada Mart.' -ForegroundColor Green }
    else { Write-Host '   MySQL asli masih gagal menyala.' -ForegroundColor Red }
  }
}

} catch {
  Write-Host ""
  Write-Host "ERROR di tengah diagnosa: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "  (baris $($_.InvocationInfo.ScriptLineNumber))" -ForegroundColor Red
  try { Stop-Mysqld $null } catch { }
}

# ---------- G. Bungkus hasil ----------
Remove-Item (Join-Path $Work 'data-baru') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $copy -Recurse -Force -ErrorAction SilentlyContinue
try { Stop-Transcript | Out-Null } catch { }
if (-not $SkipZip) {
  Write-Host ''
  Write-Host '==> Membungkus laporan + salinan data ke ZIP (1-3 menit)...' -ForegroundColor Cyan
  $bk = Get-ChildItem (Split-Path -Parent $DataDir) -Directory -Filter "$(Split-Path -Leaf $DataDir)-cadangan-*" -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 1
  $dataSrc = if ($bk) { $bk.FullName } else { $DataDir }
  $pack = Join-Path $Work 'paket'
  New-Item -ItemType Directory -Force -Path $pack | Out-Null
  Get-ChildItem $Work -File | Copy-Item -Destination $pack
  Copy-Data $dataSrc (Join-Path $pack 'data')
  $zip = Join-Path ([Environment]::GetFolderPath('Desktop')) 'diagnosa-mysql-kasir.zip'
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  & "$env:WINDIR\System32\tar.exe" -a -c -f $zip -C $pack .
  Remove-Item $pack -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $zip) {
    Write-Host ''
    Write-Host "SELESAI. Kirim file ini ke pembuat aplikasi:" -ForegroundColor Green
    Write-Host "   $zip  ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)" -ForegroundColor Green
  } else { Write-Host "Gagal membuat ZIP. Kirim file $Report" -ForegroundColor Yellow }
} else { Write-Host "Laporan: $Report" }
