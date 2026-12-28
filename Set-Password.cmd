@echo off
rem VendingDash: opens the Set-Password window (tools\ui.ps1), which asks for administrator rights itself.
if not exist "%~dp0tools\ui.ps1" goto :inzip
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0tools\ui.ps1" -Mode SetPassword
exit /b

:inzip
rem Opened from inside the ZIP: Windows (or 7-Zip, WinRAR) unpacked this one file only.
echo.
echo  This can't run from inside the ZIP file.
echo.
echo  1. Close this window.
echo  2. Right-click the ZIP and choose "Extract All...". Type C:\ as the place.
echo  3. Open the new folder on C: and double-click Set-Password.cmd there.
echo.
pause
exit /b 1
