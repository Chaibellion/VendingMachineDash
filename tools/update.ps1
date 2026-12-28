<#
.SYNOPSIS
    Updates VendingDash to the newest release, or undoes the last update. Run by Update.cmd /
    Undo-Update.cmd (as administrator).

.DESCRIPTION
    Update:
      1. Asks GitHub for the newest release and shows what changed; asks before going on.
      2. Pauses the VendingDash tasks (Vending Machine itself keeps running).
      3. Backs up the database, custom themes, .env, the shipper's position and the current program files to
         backups\pre-update-<time>-from-<version>\ (the newest 3 are kept).
      4. Replaces the program files (never .env, data\, logs\, backups\).
      5. Installs libraries if they changed, updates the database, re-registers the tasks.
      6. Starts everything and checks the dashboard answers with the new version.
    Undo (-Undo): puts back the program files, database, custom themes, .env and shipper position from the newest
    pre-update backup, then starts everything again. Bot lines from after that backup are simply
    sent again by the shipper.
    Everything is logged to logs\update-*.log.

.PARAMETER Undo
    Undo the last update.

.PARAMETER Version
    Install this release (e.g. 1.2.0) instead of the newest.

.PARAMETER Force
    Re-install even if this version is already installed.
#>
[CmdletBinding()]
param(
    [switch]$Undo,
    # Run from the setup window, which has already asked.
    [switch]$Unattended,
    [string]$Version,
    [switch]$Force
)

$script:Unattended = [bool]$Unattended
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin
Assert-InstallFolder
Start-Log 'update'

$Manifest = 'release-files.txt'
$Protected = @('.env', 'data\', 'logs\', 'backups\', 'node_modules\', 'tmp\', '.git\')
$KeepBackups = 3

function Read-FileList([string]$Folder) {
    $p = Join-Path $Folder $Manifest
    if (-not (Test-Path $p)) { throw "$p is missing, so this folder isn't a VendingDash release." }
    $list = @{}
    foreach ($line in [IO.File]::ReadAllLines($p)) {
        if ($line -match '^([0-9a-f]{64})  (.+)$') {
            $rel = $Matches[2] -replace '/', '\'
            foreach ($bad in $Protected) {
                # 'data\' protects the whole folder; '.env' protects that one file only.
                $hit = if ($bad.EndsWith('\')) { $rel.StartsWith($bad) -or $rel -eq $bad.TrimEnd('\') } else { $rel -eq $bad }
                if ($hit) { throw "The release lists $rel, which an update must never touch. Stopped." }
            }
            $list[$rel] = $Matches[1]
        }
    }
    return $list
}

# Makes the install folder's program files match $From's: removes files the old list had and the
# new one doesn't, then copies every listed file.
function Copy-Release([string]$From) {
    $old = Read-FileList $script:Root
    $new = Read-FileList $From
    foreach ($rel in $old.Keys) {
        if (-not $new.ContainsKey($rel)) {
            Remove-Item (Join-Path $script:Root $rel) -Force -ErrorAction SilentlyContinue
            Write-Note "removed $rel"
        }
    }
    foreach ($rel in @($new.Keys) + $Manifest) {
        $target = Join-Path $script:Root $rel
        New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null
        Copy-Item (Join-Path $From $rel) $target -Force
    }
    return ($old['package-lock.json'] -ne $new['package-lock.json'])
}

function Show-MissingSettings {
    $have = Read-EnvFile
    $example = [IO.File]::ReadAllLines((Join-Path $script:Root '.env.example'))
    foreach ($line in $example) {
        if ($line -match '^([A-Z0-9_]+)=' -and -not $have.Contains($Matches[1])) {
            Write-Warn "New setting $($Matches[1]) is not in your .env. The default is used; see .env.example to change it."
        }
    }
}

function Start-AndCheck([string]$Expected) {
    Register-VdTasks (Get-ChosenTasks)
    Save-InstallInfo (Get-ChosenTasks)
    Start-VdTasks
    $h = Wait-Health
    if (-not $h) { throw 'The dashboard did not answer within 90 seconds (see logs\dashboard.log).' }
    if ($Expected -and $h.version -ne $Expected) { throw "The dashboard answers with version $($h.version), expected $Expected." }
    Write-Ok "Dashboard $($h.version) is running"
    Invoke-ShipperOnce
}

function Invoke-Undo {
    $backup = Get-ChildItem (Join-Path $script:Root 'backups') -Directory -Filter 'pre-update-*' -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -Last 1
    if (-not $backup) { throw 'There is no pre-update backup to go back to.' }
    $code = Join-Path $backup.FullName 'code'
    $back = (Get-Content (Join-Path $code 'package.json') -Raw | ConvertFrom-Json).version
    Write-Host "Going back to version $back from $($backup.Name)." -ForegroundColor Cyan
    Write-Note 'Dashboard data from after that backup is replaced by the backup; the shipper sends those bot lines again.'
    if (-not (Confirm-Yes 'Go ahead?')) { return }

    Write-Step 'Pausing VendingDash'
    Stop-VdTasks
    Write-Step 'Putting the files back'
    Copy-Release $code | Out-Null
    $db = Join-Path $script:Root 'data\vendingdash.sqlite'
    Remove-Item "$db-wal", "$db-shm" -Force -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $backup.FullName 'vendingdash.sqlite') $db -Force
    # themes.json was copied by backupDatabase.js, when there were custom themes.
    foreach ($f in @('shipper-state.json', 'install.json', 'themes.json')) {
        $saved = Join-Path $backup.FullName $f
        if (Test-Path $saved) { Copy-Item $saved (Join-Path $script:Root "data\$f") -Force }
    }
    Copy-Item (Join-Path $backup.FullName '.env') (Get-EnvPath) -Force
    Protect-EnvFile
    Write-Step 'Libraries'
    Invoke-Npm @('ci', '--omit=dev', '--no-fund', '--no-audit')
    Write-Step 'Starting'
    Start-AndCheck $back
    Write-Host "Back on version $back." -ForegroundColor Green
}

function Invoke-Update {
    $repo = (Get-Content (Join-Path $script:Root 'release.json') -Raw | ConvertFrom-Json).repo
    if (-not $repo -or $repo -eq 'OWNER/REPO') { throw 'release.json does not say which GitHub repository to update from.' }
    $current = Get-InstalledVersion
    $api = "https://api.github.com/repos/$repo/releases/" + $(if ($Version) { "tags/v$($Version.TrimStart('v'))" } else { 'latest' })
    try {
        $release = Invoke-RestMethod $api -Headers @{ 'User-Agent' = 'VendingDash-updater'; 'Accept' = 'application/vnd.github+json' }
    } catch {
        $code = $null
        if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
        if ($code -eq 404) {
            if ($Version) { throw "There is no version $Version on $repo." }
            Write-Ok "You have $current. No update has been published yet: nothing to do."
            return
        }
        throw "Could not reach GitHub to look for updates: $($_.Exception.Message)"
    }
    $next = $release.tag_name.TrimStart('v')
    Write-Host "You have $current. Release: $next." -ForegroundColor Cyan
    if ($next -eq $current -and -not $Force) { Write-Ok 'Already up to date.'; return }
    if ($release.body) { Write-Host ''; Write-Host $release.body; Write-Host '' }
    if (-not (Confirm-Yes "Update to $next now? The dashboard is off for about a minute.")) { return }

    Write-Step 'Downloading'
    $work = Join-Path $script:Root "tmp\update-$next"
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    $zip = Join-Path $work 'release.zip'
    Invoke-WebRequest $release.zipball_url -OutFile $zip -UseBasicParsing -Headers @{ 'User-Agent' = 'VendingDash-updater' }
    Unblock-File $zip
    Expand-Archive $zip -DestinationPath (Join-Path $work 'files') -Force
    $from = (Get-ChildItem (Join-Path $work 'files') -Directory | Select-Object -First 1).FullName
    $newPkg = Get-Content (Join-Path $from 'package.json') -Raw | ConvertFrom-Json
    if ($newPkg.name -ne 'vendingdash') { throw 'The download is not VendingDash. Stopped; nothing changed.' }
    $null = Read-FileList $from
    Write-Ok "Got $($newPkg.version)"

    Write-Step 'Pausing VendingDash (Vending Machine keeps running)'
    Stop-VdTasks

    $stamp = (Get-Date).ToString('yyyy-MM-dd-HHmm')
    $backup = Join-Path $script:Root "backups\pre-update-$stamp-from-$current"
    try {
        Write-Step "Backing up to $backup"
        New-Item -ItemType Directory -Force -Path (Join-Path $backup 'code') | Out-Null
        Invoke-Node @('scripts\backupDatabase.js', '--to', $backup)
        Copy-Item (Get-EnvPath) (Join-Path $backup '.env')
        foreach ($f in @('shipper-state.json', 'install.json')) {
            $p = Join-Path $script:Root "data\$f"
            if (Test-Path $p) { Copy-Item $p (Join-Path $backup $f) }
        }
        foreach ($rel in @((Read-FileList $script:Root).Keys) + $Manifest) {
            $target = Join-Path $backup "code\$rel"
            New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null
            Copy-Item (Join-Path $script:Root $rel) $target
        }
        Get-ChildItem (Join-Path $script:Root 'backups') -Directory -Filter 'pre-update-*' | Sort-Object Name |
            Select-Object -SkipLast $KeepBackups | ForEach-Object { Remove-Item $_.FullName -Recurse -Force; Write-Note "removed old $($_.Name)" }
    } catch {
        Start-VdTasks
        throw "Backup failed, so nothing was changed: $($_.Exception.Message)"
    }

    Write-Step 'Replacing the program files'
    $libsChanged = Copy-Release $from
    Write-Step 'Libraries'
    if ($libsChanged -or -not (Test-Path (Join-Path $script:Root 'node_modules'))) {
        Assert-Node
        Invoke-Npm @('ci', '--omit=dev', '--no-fund', '--no-audit')
        Write-Ok 'Installed'
    } else { Write-Ok 'Unchanged' }
    Show-MissingSettings
    Write-Step 'Database'
    Invoke-Node @('server\db\migrate.js')
    Write-Step 'Starting'
    Start-AndCheck $newPkg.version
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host ''
    Write-Host "Updated to $($newPkg.version). Your backup is in $backup." -ForegroundColor Green
}

try {
    Protect-InstallFolder # also for installs from before it existed
    if ($Undo) { Invoke-Undo } else { Invoke-Update }
} catch {
    Write-Host ''
    Write-Host "Stopped: $($_.Exception.Message)" -ForegroundColor Red
    if (-not $Undo) { Write-Host 'If the dashboard does not work now, double-click Undo-Update.cmd to go back to the version you had.' }
    exit 1
} finally {
    Stop-Transcript | Out-Null
}
