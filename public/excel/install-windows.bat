@echo off
rem Market Intelligence Model Studio: registers the Excel add-in for the current Windows user only.
rem Run "install-windows.bat remove" to undo.
set "DIR=%LOCALAPPDATA%\MarketIntelligence"
set "FILE=%DIR%\mi-model-studio.xml"
set "KEY=HKCU\SOFTWARE\Microsoft\Office\16.0\WEF\Developer"
set "ID=cb1294b2-d4ae-4e1a-973a-f4fa0c8ed1d7"

if /i "%~1"=="remove" (
  reg delete "%KEY%" /v "%ID%" /f >nul 2>&1
  del "%FILE%" >nul 2>&1
  echo Model Studio removed.
  pause
  exit /b 0
)

if not exist "%DIR%" mkdir "%DIR%"
powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing 'https://getmarketintelligence.in/excel/manifest.xml' -OutFile $env:FILE"
if errorlevel 1 goto failed
reg add "%KEY%" /v "%ID%" /t REG_SZ /d "%FILE%" /f >nul
if errorlevel 1 goto failed
echo Model Studio installed. Open Excel and look on the Home tab.
pause
exit /b 0

:failed
echo Installation failed. Check your internet connection and try again.
pause
exit /b 1
