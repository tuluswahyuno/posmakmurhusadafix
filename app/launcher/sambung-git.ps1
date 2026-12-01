# =====================================================================
#  Husada Mart - SAMBUNGKAN folder hasil copy ke repository git (SEKALI SAJA)
#  Dijalankan lewat SAMBUNG-KE-GIT.bat. File .env, logs, backup, dan Excel tidak tersentuh.
# =====================================================================
$Here    = $PSScriptRoot
$AppDir  = Split-Path -Parent $Here
$RootDir = Split-Path -Parent $AppDir

$git = (Get-Command git -ErrorAction SilentlyContinue).Source
if (-not $git) { foreach ($c in @("$env:ProgramFiles\Git\cmd\git.exe", "${env:ProgramFiles(x86)}\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe")) { if (Test-Path $c) { $git = $c; break } } }
if (-not $git) { Write-Host 'Git belum terpasang. Instal "Git for Windows" (git-scm.com), lalu ulangi.' -ForegroundColor Red; exit 1 }

if (Test-Path (Join-Path $RootDir '.git')) {
  Write-Host 'Folder ini sudah tersambung ke git:' -ForegroundColor Green
  & $git -C $RootDir remote -v
  Write-Host 'Untuk update cukup jalankan UPDATE-HUSADA-MART.bat.'
  exit 0
}

Write-Host "Folder aplikasi: $RootDir"
$url = Read-Host 'Tempel alamat repository git (contoh: https://github.com/nama/husada-mart.git)'
$url = $url.Trim()
if (-not $url) { Write-Host 'Alamat kosong, dibatalkan.' -ForegroundColor Yellow; exit 1 }

& $git -C $RootDir init --quiet
& $git -C $RootDir remote add origin $url
Write-Host 'Mengambil isi repository...'
& $git -C $RootDir fetch origin
if ($LASTEXITCODE -ne 0) {
  Remove-Item (Join-Path $RootDir '.git') -Recurse -Force
  Write-Host 'Gagal mengambil repository. Periksa alamat, login GitHub, dan internet.' -ForegroundColor Red; exit 1
}
$branch = 'main'
& $git -C $RootDir rev-parse --verify --quiet "origin/$branch" | Out-Null
if ($LASTEXITCODE -ne 0) { $branch = 'master' }
# samakan file aplikasi dengan repository (file yang diabaikan git: .env, logs, backups, Excel tetap utuh)
& $git -C $RootDir checkout -f -B $branch "origin/$branch"
& $git -C $RootDir branch --set-upstream-to "origin/$branch" $branch | Out-Null
Write-Host ''
Write-Host 'Berhasil tersambung. Selanjutnya cukup jalankan UPDATE-HUSADA-MART.bat untuk update.' -ForegroundColor Green
