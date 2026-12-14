<#
.SYNOPSIS
    Sets a new dashboard password (also when the old one is forgotten). Run by Set-Password.cmd
    (as administrator).

.DESCRIPTION
    Asks for the new password twice (typing hidden) and stores only its hash in .env. Optionally
    signs out every browser that is still signed in (by replacing SESSION_SECRET). Then restarts the
    dashboard, which reads .env only when it starts. Nothing else in .env changes.
#>
[CmdletBinding()]
param(
    # Run from the setup window: the password arrives on standard input.
    [switch]$Unattended,
    # Also sign out every browser (replaces SESSION_SECRET).
    [switch]$SignOutAll
)

$script:Unattended = [bool]$Unattended
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin
try {
    if (-not (Test-Path (Get-EnvPath))) { throw 'No .env yet: run Install.cmd first.' }
    Set-EnvValue 'ADMIN_PASSWORD_HASH' (Read-PasswordHash)
    $signOut = if ($script:Unattended) { [bool]$SignOutAll } else { Confirm-Yes 'Also sign out every browser that is signed in now (phones, other PCs)?' $false }
    if ($signOut) { Set-EnvValue 'SESSION_SECRET' (New-Secret) }
    Protect-EnvFile
    Write-Ok 'Password saved.'

    Write-Step 'Restarting the dashboard'
    if (Get-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Dashboard' -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Dashboard'
        $deadline = (Get-Date).AddSeconds(30)
        while ((Test-Health) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
        Start-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Dashboard'
        if (Wait-Health) { Write-Ok 'Running. Sign in with the new password.' } else { Write-Warn 'Not answering yet; see logs\dashboard.log.' }
    } else {
        Write-Warn 'The Dashboard task is not registered. Run Install.cmd.'
    }
} catch {
    Write-Host "Stopped: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
