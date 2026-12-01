# =====================================================================
#  Husada Mart - MODE DEMO (untuk mencoba, data asli tidak tersentuh)
#  Dijalankan lewat DEMO-HUSADA-MART.bat / DEMO-RESET.bat
#  -Reset : mulai dari data demo baru (data demo lama dihapus)
# =====================================================================
param([switch]$Reset)
$DemoPort = 3001
$Here   = $PSScriptRoot
$AppDir = Split-Path -Parent $Here
$Host.UI.RawUI.WindowTitle = 'DEMO Husada Mart - tutup jendela ini untuk mematikan demo'

Write-Host '=============================================' -ForegroundColor Yellow
Write-Host '   MODE DEMO HUSADA MART' -ForegroundColor Yellow
Write-Host '   Data demo TERPISAH dari data asli toko.' -ForegroundColor Yellow
Write-Host '=============================================' -ForegroundColor Yellow

# 1) MySQL
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'start-husada.ps1') -OnlyMySql
if ($LASTEXITCODE -ne 0) { Write-Host 'MySQL tidak bisa dinyalakan.' -ForegroundColor Red; exit 1 }

# 2) Node.js
# Node.js bawaan aplikasi (portable) diutamakan; tidak perlu instal Node.js
$bundled = Join-Path $AppDir 'runtime\node\node.exe'
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { foreach ($c in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if (Test-Path $c) { $node = $c; break } } }
if (-not $node) { Write-Host 'Node.js tidak ditemukan.' -ForegroundColor Red; exit 1 }

$running = Get-NetTCPConnection -LocalPort $DemoPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($running -and $Reset) {
  # matikan demo yang sedang berjalan agar datanya bisa dibuat ulang
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($running.OwningProcess)"
  if ($p -and $p.CommandLine -like '*demo.js*') { Stop-Process -Id $p.ProcessId -Force; Start-Sleep -Seconds 1; $running = $null }
}
if ($running) {
  Write-Host "Demo sudah berjalan. Membuka http://localhost:$DemoPort ..." -ForegroundColor Green
} elseif ($Reset) {
  Write-Host 'Data demo akan dibuat ulang dari awal...' -ForegroundColor Cyan
}

# 3) Buka browser otomatis setelah demo siap (proses kecil di latar belakang)
Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$(Join-Path $Here 'buka-browser.ps1')`"",
  '-Url', "http://localhost:$DemoPort/", '-ProfileName', 'browser-demo', '-WaitPort', "$DemoPort")

if (Get-NetTCPConnection -LocalPort $DemoPort -State Listen -ErrorAction SilentlyContinue) { exit 0 }

# 4) Jalankan server demo di jendela ini (tutup jendela = demo mati)
Write-Host ''
Write-Host 'Biarkan jendela ini terbuka selama mencoba demo.' -ForegroundColor Cyan
Write-Host 'Tutup jendela ini untuk mematikan demo.' -ForegroundColor Cyan
Write-Host ''
Set-Location $AppDir
$env:DEMO_PORT = "$DemoPort"
if ($Reset) { & $node scripts\demo.js } else { & $node scripts\demo.js --keep }
