# Husada Mart - mencari lokasi Laragon secara otomatis (boleh di drive mana saja)
function Find-Laragon {
  # 1) Laragon yang sedang berjalan
  $proc = Get-Process laragon -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
  if ($proc) { return (Split-Path -Parent $proc.Path) }
  # 2) folder umum di semua drive lokal: X:\laragon, X:\Program Files\laragon, X:\apps\laragon
  $drives = Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | Where-Object { $_.Root -match '^[A-Z]:\\$' } | ForEach-Object { $_.Root }
  foreach ($d in $drives) {
    foreach ($sub in @('laragon', 'Laragon', 'Program Files\laragon', 'apps\laragon', 'tools\laragon')) {
      $dir = Join-Path $d $sub
      if ((Test-Path (Join-Path $dir 'laragon.exe')) -or (Test-Path (Join-Path $dir 'bin\mysql'))) { return $dir }
    }
  }
  # 3) shortcut Laragon di Start Menu / Desktop
  $shell = New-Object -ComObject WScript.Shell
  $places = @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs", [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))
  foreach ($p in $places) {
    $lnk = Get-ChildItem $p -Recurse -Filter '*laragon*.lnk' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($lnk) {
      $target = $shell.CreateShortcut($lnk.FullName).TargetPath
      if ($target -and (Test-Path $target)) { return (Split-Path -Parent $target) }
    }
  }
  return $null
}
