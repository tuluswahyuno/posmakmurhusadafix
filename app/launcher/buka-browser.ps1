# Husada Mart - buka aplikasi di jendela Chrome/Edge khusus (tanpa address bar)
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [string]$ProfileName = 'browser',
  [int]$WaitPort = 0,
  [switch]$SilentPrint,
  [string[]]$Extra = @()
)
if ($WaitPort -gt 0) {
  for ($i = 0; $i -lt 240; $i++) {
    if (Get-NetTCPConnection -LocalPort $WaitPort -State Listen -ErrorAction SilentlyContinue) { break }
    Start-Sleep -Milliseconds 500
  }
}
$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($browser) {
  $profDir = Join-Path $env:LOCALAPPDATA "HusadaMart\$ProfileName"
  $bargs = @("--app=`"$Url`"", "--user-data-dir=`"$profDir`"", '--no-first-run', '--start-maximized', '--disable-features=Translate')
  if ($SilentPrint) { $bargs += '--kiosk-printing' }
  $bargs += $Extra
  Start-Process -FilePath $browser -ArgumentList $bargs
} else {
  Start-Process $Url
}
