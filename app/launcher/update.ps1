# =====================================================================
#  Husada Mart - UPDATE aplikasi dari git (dijalankan lewat UPDATE-HUSADA-MART.bat)
#  1) matikan server  2) git pull  3) perbarui database  4) nyalakan lagi
#  Data toko (database), .env, logs, dan backup TIDAK tersentuh.
# =====================================================================
$Here    = $PSScriptRoot
$AppDir  = Split-Path -Parent $Here
$RootDir = Split-Path -Parent $AppDir
$Port    = 3000

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    OK  $m" -ForegroundColor Green }
function Fail($m) { Write-Host "    GAGAL  $m" -ForegroundColor Red; exit 1 }

Write-Host '=============================================' -ForegroundColor Yellow
Write-Host '   UPDATE HUSADA MART' -ForegroundColor Yellow
Write-Host '=============================================' -ForegroundColor Yellow

# ---------- git ----------
$git = (Get-Command git -ErrorAction SilentlyContinue).Source
if (-not $git) { foreach ($c in @("$env:ProgramFiles\Git\cmd\git.exe", "${env:ProgramFiles(x86)}\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe")) { if (Test-Path $c) { $git = $c; break } } }
if (-not $git) { Fail 'Git belum terpasang. Instal "Git for Windows" (git-scm.com), lalu ulangi.' }
if (-not (Test-Path (Join-Path $RootDir '.git'))) { Fail 'Folder ini belum tersambung ke git. Jalankan SAMBUNG-KE-GIT.bat dulu (sekali saja).' }

Step 'Memeriksa versi terbaru'
& $git -C $RootDir fetch --quiet origin
if ($LASTEXITCODE -ne 0) { Fail 'Tidak bisa menghubungi server git. Periksa koneksi internet / akses repository.' }
$local  = (& $git -C $RootDir rev-parse HEAD).Trim()
$remote = (& $git -C $RootDir rev-parse '@{u}').Trim()
if ($local -eq $remote) { Ok 'Aplikasi sudah versi terbaru. Tidak ada yang perlu diupdate.'; exit 0 }
Write-Host '    Perubahan baru:'
& $git -C $RootDir log --oneline "HEAD..@{u}" | ForEach-Object { Write-Host "      - $_" }

# ---------- matikan server ----------
Step 'Mematikan server aplikasi'
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"
  if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -like '*server.js*') { Stop-Process -Id $p.ProcessId -Force }
}
Start-Sleep -Seconds 1
Ok 'Server dimatikan'

# ---------- ambil versi baru ----------
Step 'Mengambil versi baru (git pull)'
$dirty = & $git -C $RootDir status --porcelain --untracked-files=no
if ($dirty) {
  Write-Host '    Ada file aplikasi yang diubah di komputer ini (akan disimpan sementara):' -ForegroundColor Yellow
  $dirty | ForEach-Object { Write-Host "      $_" }
  & $git -C $RootDir stash push --quiet -m "perubahan lokal sebelum update $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
}
& $git -C $RootDir pull --ff-only --quiet
if ($LASTEXITCODE -ne 0) { Fail 'git pull gagal. Hubungi pengelola aplikasi.' }
Ok "Versi sekarang: $((& $git -C $RootDir log -1 --format='%h %s').Trim())"

# ---------- database & nyalakan lagi ----------
Step 'Memperbarui struktur database'
$node = Join-Path $AppDir 'runtime\node\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'start-husada.ps1') -OnlyMySql
Push-Location $AppDir; & $node scripts\migrate.js; $code = $LASTEXITCODE; Pop-Location
if ($code -ne 0) { Fail 'Pembaruan database gagal. Lihat pesan di atas.' }
Ok 'Database siap'

Step 'Menyalakan aplikasi'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'start-husada.ps1')
Ok 'Selesai. Aplikasi sudah versi terbaru.'
