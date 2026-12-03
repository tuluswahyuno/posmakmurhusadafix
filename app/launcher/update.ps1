# =====================================================================
#  Husada Mart - UPDATE aplikasi dari git (dijalankan lewat UPDATE-HUSADA-MART.bat)
#  1) matikan server  2) git pull  3) perbarui database  4) nyalakan lagi
#  Data toko (database), .env, logs, dan backup TIDAK tersentuh.
#  Aman dijalankan ulang: bila kode sudah terbaru tetapi server yang berjalan masih versi lama,
#  server tetap dimatikan dan dinyalakan lagi.
# =====================================================================
$Here    = $PSScriptRoot
$AppDir  = Split-Path -Parent $Here
$RootDir = Split-Path -Parent $AppDir
$Port    = 3000

function Step($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "    OK  $m" -ForegroundColor Green }
function Fail($m) { Write-Host "    GAGAL  $m" -ForegroundColor Red; exit 1 }

# Proses yang memegang port aplikasi (apa pun cara/hak menyalakannya)
function Get-PortOwners { @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }

# Versi (commit) server yang sedang berjalan; '' bila tidak berjalan, '?' bila tidak diketahui
function Get-RunningCommit {
  if (-not (Get-PortOwners).Count) { return '' }
  try {
    $rq = [Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/api/version"); $rq.Timeout = 3000; $rq.Proxy = $null
    $rs = $rq.GetResponse(); $body = (New-Object IO.StreamReader($rs.GetResponseStream())).ReadToEnd(); $rs.Close()
    if ($body -match '"commit"\s*:\s*"([^"]*)"') { return $Matches[1] }
  } catch { }
  return '?'
}

# Matikan server aplikasi lalu pastikan port benar-benar lepas. $true = berhasil / memang tidak berjalan.
function Stop-AppServer {
  foreach ($id in Get-PortOwners) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    if ($p.ProcessName -ne 'node') { Write-Host "    Port $Port dipakai program lain ($($p.ProcessName)), tidak dimatikan." -ForegroundColor Yellow; continue }
    try { Stop-Process -Id $id -Force -ErrorAction Stop }
    catch { Write-Host "    Tidak bisa mematikan server (proses $id): $($_.Exception.Message)" -ForegroundColor Yellow }
  }
  for ($i = 0; $i -lt 40 -and (Get-PortOwners).Count; $i++) { Start-Sleep -Milliseconds 250 }
  return -not (Get-PortOwners).Count
}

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
$needPull = $local -ne $remote
if ($needPull) {
  Write-Host '    Perubahan baru:'
  & $git -C $RootDir log --oneline "HEAD..@{u}" | ForEach-Object { Write-Host "      - $_" }
} else {
  $running = Get-RunningCommit
  if ($running -eq $local) { Ok 'Aplikasi sudah versi terbaru dan server sudah menjalankan versi ini.'; exit 0 }
  if ($running -eq '') { Ok 'Kode sudah versi terbaru. Server belum berjalan, akan dinyalakan.' }
  else { Ok 'Kode sudah versi terbaru, tetapi server yang berjalan masih versi lama. Server akan dinyalakan ulang.' }
}

# ---------- matikan server ----------
Step 'Mematikan server aplikasi'
if (-not (Stop-AppServer)) {
  Fail ("Server lama masih berjalan dan tidak bisa dimatikan.`n" +
    "    Cara mengatasi: restart komputer ini, lalu klik dua kali UPDATE-HUSADA-MART.bat lagi.`n" +
    "    (Atau klik kanan UPDATE-HUSADA-MART.bat > Run as administrator.)")
}
Ok 'Server dimatikan'

# ---------- ambil versi baru ----------
if ($needPull) {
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
}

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
$head = (& $git -C $RootDir rev-parse HEAD).Trim()
$running = Get-RunningCommit
if ($running -ne $head) {
  Fail ("Aplikasi menyala tetapi bukan versi terbaru (berjalan: $running).`n" +
    "    Restart komputer ini, lalu klik dua kali UPDATE-HUSADA-MART.bat lagi.")
}
Ok 'Selesai. Aplikasi sudah versi terbaru.'
