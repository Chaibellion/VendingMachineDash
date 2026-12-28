<#
.SYNOPSIS
    Installs or repairs VendingDash on this PC. Run by Install.cmd (as administrator).

.DESCRIPTION
    1. Locks this folder, so only administrators and SYSTEM can change it.
    2. Checks Node.js (offers to install Node.js 26 from nodejs.org).
    3. Installs the libraries (npm ci).
    4. Writes .env the first time: finds Vending Machine's folder, asks for a dashboard password,
       makes the secrets. An existing .env is kept as it is.
    5. Creates or updates the database.
    6. Registers the scheduled tasks (dashboard, shipper, optional daily backup) and starts them.
    7. Checks the dashboard answers and sends the first data.
    Safe to run again: it repairs and never deletes data. Everything is logged to logs\install-*.log.
#>
[CmdletBinding()]
param(
    # Run from the setup window: no questions; it passes the answers.
    [switch]$Unattended,
    # Vending Machine's data folder (found automatically when left out).
    [string]$VrbotDir,
    # Don't register the daily backup.
    [switch]$NoBackup,
    # How many days of the bot's older logs to import on the first run: 0 (today only), a
    # number of days, or 'all'. Only used when .env is first written.
    [string]$HistoryDays = '7'
)

$script:Unattended = [bool]$Unattended
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin
Assert-InstallFolder
# From the setup window the password waits on standard input. Read it before anything else runs,
# so no program started later (npm, msiexec) can take it.
if ($script:Unattended -and -not (Test-Path (Get-EnvPath))) { $script:PendingPassword = [Console]::In.ReadLine() }
Start-Log 'install'
try {
    Write-Host "VendingDash $(Get-InstalledVersion): install / repair in $script:Root" -ForegroundColor Cyan
    Protect-InstallFolder
    Get-ChildItem -Path $script:Root -Recurse -File -Include *.ps1, *.cmd -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notlike '*\node_modules\*' } | Unblock-File

    Write-Step 'Node.js'
    Assert-Node

    Write-Step 'Libraries'
    # A repair: the running dashboard holds the database library open, and npm ci must replace it.
    if (@(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction SilentlyContinue).Count) {
        Write-Note 'Stopping the dashboard and shipper while the libraries are replaced ...'
        Stop-VdTasks
        $script:TasksStopped = $true
    }
    Invoke-Npm @('ci', '--omit=dev', '--no-fund', '--no-audit')
    Write-Ok 'Installed'

    Write-Step 'Settings (.env)'
    if (Test-Path (Get-EnvPath)) {
        Write-Ok '.env already exists: kept as it is. (Use Set-Password.cmd to change the password.)'
        # Repair only what is missing (e.g. an install stopped half-way).
        $envNow = Read-EnvFile
        if (-not $envNow['INGEST_TOKEN'] -or $envNow['INGEST_TOKEN'] -eq 'change-me') { Set-EnvValue 'INGEST_TOKEN' (New-Secret) }
        if (-not $envNow['SESSION_SECRET']) { Set-EnvValue 'SESSION_SECRET' (New-Secret) }
        if (-not $envNow['ADMIN_PASSWORD_HASH']) { Write-Warn 'No password set yet.'; Set-EnvValue 'ADMIN_PASSWORD_HASH' (Read-PasswordHash) }
        # The folder was moved: the database came along, but .env still names the old place. That can
        # still exist when the folder was copied out of a temporary one.
        $here = Join-Path $script:Root 'data\vendingdash.sqlite'
        $dbNow = $envNow['DATABASE_PATH']
        $dbFile = "$dbNow" -replace '/', '\'
        if ($dbNow -and (Test-Path $here) -and (-not (Test-Path $dbFile) -or (Test-TempFolder $dbFile))) {
            Set-EnvValue 'DATABASE_PATH' ($here -replace '\\', '/')
            Write-Ok 'This folder was moved: the database location is updated.'
        }
        if (-not $envNow['VRBOT_DIR'] -or $envNow['VRBOT_DIR'] -like '*<your Windows user>*') {
            throw "VRBOT_DIR in .env doesn't point at Vending Machine's folder. Delete .env and run Install.cmd again."
        }
        Protect-EnvFile
    } else {

        # Vending Machine's data folder (settings.json + logs\). The tasks run as SYSTEM, whose
        # own AppData is elsewhere, so the full path goes into .env.
        $found = Find-VrbotDirs
        $vrbot = $null
        if ($VrbotDir) {
            $vrbot = $VrbotDir.Trim('"', ' ')
            if (-not (Test-Path (Join-Path $vrbot 'settings.json'))) { throw "No settings.json in ${vrbot}: that isn't Vending Machine's data folder." }
        } elseif ($found.Count -eq 1) {
            $vrbot = $found[0]
            Write-Ok "Vending Machine found: $vrbot"
        } elseif ($found.Count -gt 1 -and $script:Unattended) {
            $vrbot = $found[0]
        } elseif ($found.Count -gt 1) {
            for ($i = 0; $i -lt $found.Count; $i++) { Write-Note "[$($i + 1)] $($found[$i])" }
            $pick = Read-Host 'Which Vending Machine folder is the one to watch? Type its number'
            $vrbot = $found[[int]$pick - 1]
        }
        if ($script:Unattended -and -not $vrbot) { throw "Vending Machine's data folder (VRBot, with settings.json) was not found. Choose it in the window." }
        while (-not $vrbot -or -not (Test-Path (Join-Path $vrbot 'settings.json'))) {
            $vrbot = (Read-Host "Vending Machine's data folder (the one with settings.json and logs, e.g. C:\Users\you\AppData\Roaming\VRBot)").Trim('"', ' ')
        }

        # A free port for the dashboard (3000 unless something else uses it).
        $port = 3000
        while ($true) {
            $listener = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), $port
            try { $listener.Start(); $listener.Stop(); break } catch { $port++ }
        }

        # Password first: if this is cancelled, no half-written .env is left behind.
        $passwordHash = Read-PasswordHash
        Copy-Item (Join-Path $script:Root '.env.example') (Get-EnvPath)
        Set-EnvValue 'PORT' "$port"
        Set-EnvValue 'DATABASE_PATH' ((Join-Path $script:Root 'data\vendingdash.sqlite') -replace '\\', '/')
        Set-EnvValue 'VRBOT_DIR' ($vrbot -replace '\\', '/')
        Set-EnvValue 'INGEST_TOKEN' (New-Secret)
        Set-EnvValue 'SESSION_SECRET' (New-Secret)
        Set-EnvValue 'ADMIN_PASSWORD_HASH' $passwordHash
        $history = $HistoryDays.Trim().ToLower()
        if ($history -ne 'all' -and -not ($history -match '^\d+$')) { $history = '7' }
        if (-not $script:Unattended) {
            $answer = Read-Host "Import the bot's older logs too? Type a number of days, 'all', or 0 for today only [$history]"
            if ($answer.Trim()) { $history = $answer.Trim().ToLower() }
        }
        Set-EnvValue 'SHIPPER_HISTORY_DAYS' $history
        Protect-EnvFile
        Write-Ok ".env written (port $port). Only administrators can read it."
    }

    Write-Step 'Database'
    Invoke-Node @('server\db\migrate.js')
    Write-Ok 'Up to date'

    Write-Step 'Scheduled tasks'
    $info = Read-InstallInfo
    if ($info -and $info.tasks) {
        $tasks = [string[]]$info.tasks
        Write-Note "Keeping your earlier choice: $($tasks -join ', ')"
    } else {
        $tasks = @('Dashboard', 'Shipper')
        if (-not $NoBackup -and (Confirm-Yes 'Make a daily backup of the dashboard database (keeps 14 days)?')) { $tasks += 'Backup' }
    }
    Register-VdTasks $tasks
    Save-InstallInfo $tasks
    Start-VdTasks

    Write-Step 'Checking it works'
    $h = Wait-Health
    if (-not $h) { throw 'The dashboard did not answer within 90 seconds. See logs\dashboard.log, then Troubleshooting in docs\.' }
    Write-Ok "Dashboard $($h.version) is running"
    $historySetting = (Read-EnvFile)['SHIPPER_HISTORY_DAYS']
    $firstRun = -not (Test-Path (Join-Path $script:Root 'data\shipper-state.json'))
    if ($firstRun -and $historySetting -and $historySetting -ne '0') {
        # A history import can take several 5-minute runs: let the Shipper task do it, in the background.
        Start-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Shipper'
        Write-Note 'Importing the older logs in the background, oldest day first. Today shows once it'
        Write-Note 'has caught up: a few runs (5 minutes each) on a long history. See logs\shipper.log.'
    } else {
        Write-Note 'Sending the first data from Vending Machine (can take a minute on a big log) ...'
        Invoke-ShipperOnce
    }

    $url = "http://localhost:$(Get-Port)"
    Write-Host ''
    Write-Host "All done. Open $url and sign in with your password." -ForegroundColor Green
    Write-Host 'The shipper sends new data every 5 minutes. To update later, double-click Update.cmd.'
    if (-not $script:Unattended) { Start-Process $url }
} catch {
    Write-Host ''
    Write-Host "Install stopped: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Nothing was deleted. Fix the problem above and run Install.cmd again (see docs\Troubleshooting.md).'
    if ($script:TasksStopped) {
        try { Start-VdTasks; Write-Host 'The dashboard tasks were switched back on.' } catch { Write-Host 'Could not switch the dashboard tasks back on: run Install.cmd again.' }
    }
    exit 1
} finally {
    Stop-Transcript | Out-Null
}
