# =====================================================================
#  Husada Mart - PULIHKAN database dari backup (lewat PULIHKAN-BACKUP.bat)
#  1) matikan server aplikasi  2) pastikan MySQL menyala
#  3) pilih file backup di app\backups  4) pulihkan (isi lama disimpan dulu)
# =====================================================================
$Here   = $PSScriptRoot
$AppDir = Split-Path -Parent $Here
$Port   = 3000
Add-Type -AssemblyName System.Windows.Forms

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    OK  $m" -ForegroundColor Green }
function Fail($m) {
  Write-Host "    GAGAL  $m" -ForegroundColor Red
  [System.Windows.Forms.MessageBox]::Show($m, 'Pulihkan Husada Mart', 'OK', 'Error') | Out-Null
  exit 1
}
function Get-PortOwners { @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }

Write-Host '=============================================' -ForegroundColor Yellow
Write-Host '   PULIHKAN DATA HUSADA MART DARI BACKUP' -ForegroundColor Yellow
Write-Host '=============================================' -ForegroundColor Yellow

# ---------- Node.js ----------
$node = Join-Path $AppDir 'runtime\node\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { Fail 'Node.js tidak ditemukan (app\runtime\node\node.exe hilang).' }

# ---------- Pilih backup ----------
Push-Location $AppDir
$list = @(& $node scripts\restore.js --list) | Where-Object { $_ }
Pop-Location
if (-not $list.Count) { Fail "Tidak ada file backup di folder:`n$AppDir\backups`n`nCopy file backup (kasir_mh-YYYYMMDD-HHMMSS.sql) ke folder itu, lalu ulangi." }

Step 'Daftar backup (paling baru di atas)'
$show = [Math]::Min($list.Count, 15)
for ($i = 0; $i -lt $show; $i++) {
  $name, $size = $list[$i].Split('|')
  $label = $name
  if ($name -match '-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}\.sql$') { $label = "$($Matches[3])/$($Matches[2])/$($Matches[1]) jam $($Matches[4]).$($Matches[5])   ($name)" }
  Write-Host ("   {0,2}. {1}   {2:N0} KB" -f ($i + 1), $label, ([int64]$size / 1KB))
}
$pick = Read-Host "`nKetik nomor backup lalu Enter (langsung Enter = nomor 1, paling baru)"
if ([string]::IsNullOrWhiteSpace($pick)) { $pick = '1' }
if ($pick -notmatch '^\d+$' -or [int]$pick -lt 1 -or [int]$pick -gt $show) { Fail "Nomor '$pick' tidak ada di daftar." }
$file = $list[[int]$pick - 1].Split('|')[0]

$ans = [System.Windows.Forms.MessageBox]::Show("Data toko di komputer ini akan DIGANTI dengan isi backup:`n`n   $file`n`nIsi database sekarang tetap disimpan dulu di folder backups (nama berisi 'sebelum-pulih').`n`nLanjutkan?", 'Pulihkan Husada Mart', 'YesNo', 'Warning')
if ($ans -ne 'Yes') { Write-Host 'Dibatalkan.'; exit 0 }

# ---------- Matikan server aplikasi ----------
Step 'Mematikan aplikasi Husada Mart'
foreach ($id in Get-PortOwners) {
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
}
for ($i = 0; $i -lt 40 -and (Get-PortOwners).Count; $i++) { Start-Sleep -Milliseconds 250 }
if ((Get-PortOwners).Count) { Fail "Aplikasi masih berjalan (port $Port). Klik ikon 'Matikan Husada Mart', lalu ulangi." }
Ok 'Aplikasi tidak berjalan'

# ---------- MySQL ----------
Step 'Menyalakan MySQL'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'start-husada.ps1') -OnlyMySql
if ($LASTEXITCODE -ne 0) { Fail 'MySQL tidak bisa dinyalakan. Buka Laragon, klik "Start All", lalu ulangi.' }
Ok 'MySQL menyala'

# ---------- Pulihkan ----------
Step "Memulihkan dari $file"
Push-Location $AppDir
& $node scripts\restore.js $file
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { Fail "Pemulihan gagal (lihat pesan merah di atas).`nData lama di database tidak hilang: salinannya ada di folder backups (nama berisi 'sebelum-pulih')." }

Write-Host ''
Write-Host '=============================================' -ForegroundColor Green
Write-Host '   PEMULIHAN SELESAI' -ForegroundColor Green
Write-Host '=============================================' -ForegroundColor Green
[System.Windows.Forms.MessageBox]::Show("Data berhasil dipulihkan dari:`n$file`n`nKlik ikon 'Husada Mart' di Desktop, lalu login dengan akun & password yang lama.", 'Husada Mart', 'OK', 'Information') | Out-Null
