<#
.SYNOPSIS
    Registers (or updates) the scheduled task that runs the VendingDash shipper on this PC.

.DESCRIPTION
    Creates \VendingDash\Shipper: every 5 minutes (and at startup), as SYSTEM, runs
    `node shipper\index.js` from the repository root, appending its one-line summary to
    logs\shipper.log. Each run sends Vending Machine's farm list and new log lines to the
    dashboard; never a second copy at once, 4-minute run limit. Safe to run again.
    See docs/Install.md.

.PARAMETER RepoRoot
    The VendingDash clone. Defaults to two folders up from this script.

.PARAMETER RunNow
    Run the shipper once straight after registering.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\Register-ShipperTask.ps1 -RunNow
#>
[CmdletBinding()]
param(
    [string]$RepoRoot,
    [switch]$RunNow
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $RepoRoot) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $RepoRoot = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path $node)) { throw "Node.js not found at $node" }
if (-not (Test-Path (Join-Path $RepoRoot '.env'))) { throw "No .env in $RepoRoot" }

$logDir = Join-Path $RepoRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'shipper.log'

$command = "`"$node`" shipper\index.js >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" `
    -Argument "/d /c `"$command`"" -WorkingDirectory $RepoRoot

$atStartup = New-ScheduledTaskTrigger -AtStartup
$every5 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 4) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

$task = New-ScheduledTask -Action $action -Trigger @($atStartup, $every5) -Principal $principal -Settings $settings `
    -Description 'VendingDash shipper: Vending Machine farm list + new log lines to the dashboard, every 5 minutes. Registered by deploy/windows/Register-ShipperTask.ps1.'
Register-ScheduledTask -TaskPath '\VendingDash\' -TaskName 'Shipper' -InputObject $task -Force | Out-Null
Write-Output "Registered \VendingDash\Shipper (every 5 minutes, output to $log)"

if ($RunNow) {
    Start-ScheduledTask -TaskPath '\VendingDash\' -TaskName 'Shipper'
    Write-Output 'Started one shipper run now'
}
