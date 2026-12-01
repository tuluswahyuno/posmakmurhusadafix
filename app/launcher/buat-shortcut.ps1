# Husada Mart - buat ikon di Desktop (jalankan sekali di PC minimarket)
Add-Type -AssemblyName System.Drawing
$Here = $PSScriptRoot
$Ico = Join-Path $Here 'husada.ico'

# ---- buat ikon .ico (kotak navy membulat bertuliskan HM) ----
function New-HusadaIcon($path) {
  $size = 256
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.Clear([System.Drawing.Color]::Transparent)
  $rect = New-Object System.Drawing.Rectangle 8, 8, 240, 240
  $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 56
  $gp.AddArc($rect.X, $rect.Y, $r, $r, 180, 90); $gp.AddArc($rect.Right - $r, $rect.Y, $r, $r, 270, 90)
  $gp.AddArc($rect.Right - $r, $rect.Bottom - $r, $r, $r, 0, 90); $gp.AddArc($rect.X, $rect.Bottom - $r, $r, $r, 90, 90); $gp.CloseFigure()
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(92, 124, 250)), ([System.Drawing.Color]::FromArgb(31, 47, 107)), 45
  $g.FillPath($brush, $gp)
  $font = New-Object System.Drawing.Font 'Segoe UI', 92, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
  $g.DrawString('HM', $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 0, 6, 256, 256), $sf)
  $g.Dispose()
  # simpan sebagai ICO (PNG di dalam kontainer ICO)
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $png = $ms.ToArray(); $bmp.Dispose()
  $fs = [System.IO.File]::Create($path); $bw = New-Object System.IO.BinaryWriter $fs
  $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
  $bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
  $bw.Write($png); $bw.Close()
}
New-HusadaIcon $Ico

$desktop = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
function New-Link($name, $script, $desc, $extra = '') {
  $lnk = $shell.CreateShortcut((Join-Path $desktop "$name.lnk"))
  $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Here $script)`" $extra"
  $lnk.WorkingDirectory = $Here
  $lnk.IconLocation = "$Ico,0"
  $lnk.Description = $desc
  $lnk.WindowStyle = 7
  $lnk.Save()
}
New-Link 'Husada Mart' 'start-husada.ps1' 'Nyalakan Laragon, MySQL, dan aplikasi kasir Husada Mart'
New-Link 'Matikan Husada Mart' 'stop-husada.ps1' 'Matikan server aplikasi Husada Mart'
# ikon "Husada Mart Admin" versi lama tidak diperlukan lagi (struk dicetak otomatis oleh server)
$old = Join-Path $desktop 'Husada Mart Admin.lnk'
if (Test-Path $old) { Remove-Item $old -Force }
Write-Host "Ikon dibuat di Desktop: 'Husada Mart' dan 'Matikan Husada Mart'."
