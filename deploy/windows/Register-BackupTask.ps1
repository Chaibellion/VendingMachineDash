<#
.SYNOPSIS
    Registers (or updates) the daily database backup task on this PC.

.DESCRIPTION
    Creates \VendingDash\Backup: every day at 04:00 (this PC's clock), as SYSTEM, runs
    `node scripts\backupDatabase.js` from the repository root, appending its output to
    logs\backup.log. The script keeps the newest 14 copies in backups\. Safe to run again.
    See docs/Install.md.

.PARAMETER RepoRoot
    The VendingDash clone. Defaults to two folders up from this script.

.PARAMETER RunNow
    Run one backup straight after registering.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\Register-BackupTask.ps1 -RunNow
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

$logDir = Join-Path $RepoRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'backup.log'

$command = "`"$node`" scripts\backupDatabase.js >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" `
    -Argument "/d /c `"$command`"" -WorkingDirectory $RepoRoot
$trigger = New-ScheduledTaskTrigger -Daily -At '04:00'
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'VendingDash daily database backup (keeps 14). Registered by deploy/windows/Register-BackupTask.ps1.'
Register-ScheduledTask -TaskPath '\VendingDash\' -TaskName 'Backup' -InputObject $task -Force | Out-Null
Write-Output "Registered \VendingDash\Backup (daily 04:00, output to $log)"

if ($RunNow) {
    Start-ScheduledTask -TaskPath '\VendingDash\' -TaskName 'Backup'
    Write-Output 'Started one backup now'
}
