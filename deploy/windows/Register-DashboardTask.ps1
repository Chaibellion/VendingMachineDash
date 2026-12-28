<#
.SYNOPSIS
    Registers (or updates) the scheduled task that keeps the VendingDash dashboard running on this PC.

.DESCRIPTION
    Creates \VendingDash\Dashboard in Task Scheduler:
      - starts at Windows startup, as SYSTEM, whether or not anyone is logged on;
      - runs `node server\index.js` from the repository root (where .env is read),
        appending its output to logs\dashboard.log;
      - is triggered again every minute, with "never a second copy": a run that is already
        going ignores it, and a dashboard that crashed is started again within a minute.
        (Task Scheduler's own "restart on failure" only covers a task that fails to launch,
        not a program that stops later; tested 2026-12-04.)
      - no run-time limit.
    Safe to run again: an existing task of the same name is replaced. Run from an elevated
    PowerShell. See docs/Install.md.

.PARAMETER RepoRoot
    The VendingDash clone. Defaults to two folders up from this script.

.PARAMETER Start
    Start the task straight after registering it.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\Register-DashboardTask.ps1 -Start
#>
[CmdletBinding()]
param(
    [string]$RepoRoot,
    [switch]$Start
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Windows PowerShell 5.1 leaves $PSScriptRoot empty inside param() defaults, so the
# default is worked out here.
if (-not $RepoRoot) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $RepoRoot = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
}

$taskPath = '\VendingDash\'
$taskName = 'Dashboard'

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path $node)) { throw "Node.js not found at $node" }
if (-not (Test-Path (Join-Path $RepoRoot '.env'))) { throw "No .env in $RepoRoot (run Install.cmd first)" }

$logDir = Join-Path $RepoRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'dashboard.log'

# cmd.exe appends the output to the log and exits with node's exit code, so a crash
# counts as a failed run and Task Scheduler restarts it.
$command = "`"$node`" server\index.js >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" `
    -Argument "/d /c `"$command`"" -WorkingDirectory $RepoRoot

$atStartup = New-ScheduledTaskTrigger -AtStartup
# Watchdog: every minute from now on, indefinitely (no repetition duration = forever).
$everyMinute = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$trigger = @($atStartup, $everyMinute)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'VendingDash dashboard (node server\index.js on 127.0.0.1). Registered by deploy/windows/Register-DashboardTask.ps1.'

Register-ScheduledTask -TaskPath $taskPath -TaskName $taskName -InputObject $task -Force | Out-Null
Write-Output "Registered $taskPath$taskName (runs $node from $RepoRoot, output to $log)"

if ($Start) {
    Start-ScheduledTask -TaskPath $taskPath -TaskName $taskName
    Write-Output "Started $taskPath$taskName"
}
