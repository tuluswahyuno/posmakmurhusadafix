@echo off
title DEMO Husada Mart (reset)
echo Data DEMO akan dihapus dan dibuat ulang dari awal. Data asli toko TIDAK tersentuh.
choice /C YT /M "Lanjutkan? (Y = ya, T = tidak)"
if errorlevel 2 exit /b
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\demo-husada.ps1" -Reset
pause
