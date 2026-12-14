<#
.SYNOPSIS
    Removes VendingDash's scheduled tasks. Run by Uninstall.cmd (as administrator).

.DESCRIPTION
    Stops and removes the \VendingDash\ tasks, so nothing runs any more. Your files stay: the
    database (data\), settings (.env), logs and backups. To remove everything, delete this folder
    afterwards. Vending Machine is never touched.
#>
[CmdletBinding()]
param(
    # Run from the setup window, which has already asked.
    [switch]$Unattended
)

$script:Unattended = [bool]$Unattended
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin
try {
    if (-not $script:Unattended -and -not (Confirm-Yes 'Stop VendingDash and remove its scheduled tasks?' $false)) { exit 0 }
    $tasks = @(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction SilentlyContinue)
    foreach ($t in $tasks) {
        Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName $t.TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskPath $script:TaskPath -TaskName $t.TaskName -Confirm:$false
        Write-Ok "Removed task $($t.TaskName)"
    }
    $scheduler = New-Object -ComObject Schedule.Service
    $scheduler.Connect()
    try { $scheduler.GetFolder('\').DeleteFolder('VendingDash', 0) } catch { }
    Write-Host ''
    Write-Host "VendingDash is stopped and its tasks are gone. Your data is still in $script:Root;" -ForegroundColor Green
    Write-Host 'delete that folder if you want it all gone. Install.cmd puts the tasks back.'
} catch {
    Write-Host "Stopped: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
