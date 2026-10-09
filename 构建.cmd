@echo off
cd /d "%~dp0tauri-app"
call cargo tauri build --no-bundle
if errorlevel 1 exit /b 1
if not exist "..\dist-tauri" mkdir "..\dist-tauri"
copy /y "src-tauri\target\release\lightgif.exe" "..\dist-tauri\lightgif.exe"
if errorlevel 1 exit /b 1
pause
