# Husada Mart - matikan server aplikasi (MySQL/Laragon tidak dimatikan)
$Port = 3000
Add-Type -AssemblyName System.Windows.Forms
$AppDir = Split-Path -Parent $PSScriptRoot
$stopped = 0
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"
  # hanya proses node milik aplikasi ini
  if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -like '*server.js*') {
    Stop-Process -Id $p.ProcessId -Force
    $stopped++
  }
}
# tutup jendela aplikasi (profil khusus Husada Mart saja)
Get-CimInstance Win32_Process -Filter "Name='chrome.exe' or Name='msedge.exe'" |
  Where-Object { $_.CommandLine -like '*HusadaMart\browser"*' -or $_.CommandLine -like '*HusadaMart\browser-admin"*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$msg = if ($stopped) { 'Aplikasi Husada Mart sudah dimatikan.' } else { 'Aplikasi Husada Mart memang tidak sedang berjalan.' }
[System.Windows.Forms.MessageBox]::Show($msg, 'Husada Mart', 'OK', 'Information') | Out-Null
