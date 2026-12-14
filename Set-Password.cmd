@echo off
rem VendingDash: opens the Set-Password window (tools\ui.ps1), which asks for administrator rights itself.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0tools\ui.ps1" -Mode SetPassword
