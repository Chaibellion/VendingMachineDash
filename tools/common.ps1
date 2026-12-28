# Shared helpers for the VendingDash install, update, set-password and uninstall scripts.
# Dot-sourced by them; not run on its own. Works in Windows PowerShell 5.1 (Windows 10, 11, Server).

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$script:Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:TaskPath = '\VendingDash\'
$script:AllTasks = @('Dashboard', 'Shipper', 'Backup')
$script:NodeMinimum = [version]'22.13.0'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding $false
# Text piped to node (the password) goes as UTF-8, so any character survives.
$OutputEncoding = $script:Utf8NoBom

# Unattended: run from the setup window (tools\ui.ps1), which has already asked every question.
# Questions then take their default answer, and the password arrives on standard input.
if (-not (Get-Variable -Name Unattended -Scope Script -ErrorAction SilentlyContinue)) { $script:Unattended = $false }
$script:PendingPassword = $null
if ($script:Unattended) { [Console]::OutputEncoding = $script:Utf8NoBom }

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "   $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "   $Text" }
function Write-Warn([string]$Text) { Write-Host "   $Text" -ForegroundColor Yellow }

function Start-Log([string]$Name) {
    $dir = Join-Path $script:Root 'logs'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $stamp = (Get-Date).ToString('yyyy-MM-dd-HHmmss')
    Start-Transcript -Path (Join-Path $dir "$Name-$stamp.log") -Append | Out-Null
}

function Assert-Admin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal $id
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Please run this as administrator (double-click the .cmd file and answer Yes).'
    }
}

# Is this folder one that Windows cleans up by itself? Opening a .cmd from inside a ZIP unpacks it to
# such a folder. Any user's counts: the administrator who says Yes can be someone else.
function Test-TempFolder([string]$Folder) {
    $path = $Folder.TrimEnd('\') + '\'
    if ($path -match '\\AppData\\Local\\Temp\\' -or $path -match '^[a-z]:\\Windows\\(System)?Temp\\' -or $path -match '\\INetCache\\') { return $true }
    foreach ($temp in @($env:TEMP, $env:TMP)) {
        if ($temp -and $path.StartsWith($temp.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    return $false
}

# What to tell someone who runs VendingDash from a temporary folder, or $null when the folder is fine.
function Get-FolderProblem([string]$Folder = $script:Root) {
    if (-not (Test-TempFolder $Folder)) { return $null }
    if (Test-Path (Join-Path $Folder 'data\vendingdash.sqlite')) {
        return @"
VendingDash is in a temporary folder, which Windows empties by itself:
$Folder

Your data is still there. To keep it:
1. Double-click Uninstall.cmd in that folder. It only stops VendingDash.
2. Copy the whole folder to C:\ and name it VendingMachineDash.
3. Double-click Install.cmd in C:\VendingMachineDash.
"@
    }
    return @"
VendingDash can't be installed from inside the ZIP or from a temporary folder: Windows empties it by itself, and your settings and data would be lost.

1. Right-click the ZIP and choose "Extract All...". Type C:\ as the place.
2. Open the new folder on C:\ and double-click Install.cmd there.

Nothing was installed.
"@
}

# Ends the script with that message as plain text, easier to read than a thrown error.
function Assert-InstallFolder {
    $problem = Get-FolderProblem
    if ($problem) { Write-Host $problem -ForegroundColor Red; exit 1 }
}

function Confirm-Yes([string]$Question, [bool]$Default = $true) {
    if ($script:Unattended) { return $Default }
    $hint = if ($Default) { '[Y/n]' } else { '[y/N]' }
    $answer = Read-Host "$Question $hint"
    if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
    return $answer.Trim().ToLower().StartsWith('y')
}

# Vending Machine data folders on this PC (the ones holding settings.json), this user's first.
function Find-VrbotDirs {
    $found = @()
    if ($env:APPDATA) { $found += Join-Path $env:APPDATA 'VRBot' }
    $found += Get-ChildItem "$env:SystemDrive\Users\*\AppData\Roaming\VRBot" -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
    return @($found | Where-Object { Test-Path (Join-Path $_ 'settings.json') } | Select-Object -Unique)
}

# --- Node.js ----------------------------------------------------------------------------------

function Update-PathFromRegistry {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    # Keep what this window already has, and add what an installer just put in the registry.
    $env:Path = "$env:Path;$machine;$user"
}

function Get-NodeVersion {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { return $null }
    $text = (& $cmd.Source --version) -replace '^v', ''
    try { return [version]($text -replace '-.*$', '') } catch { return $null }
}

# Installs the newest Node.js 26 from nodejs.org, checking its SHA-256 first.
function Install-Node {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $base = 'https://nodejs.org/dist/latest-v26.x'
    $sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content -split "`n"
    $line = $sums | Where-Object { $_ -match "node-v[\d.]+-$arch\.msi\s*$" } | Select-Object -First 1
    if (-not $line) { throw "Could not find the Node.js installer for $arch on nodejs.org." }
    $hash, $file = $line.Trim() -split '\s+'
    $tmp = Join-Path $script:Root 'tmp'
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $msi = Join-Path $tmp $file
    Write-Note "Downloading $file ..."
    Invoke-WebRequest "$base/$file" -OutFile $msi -UseBasicParsing
    if ((Get-FileHash $msi -Algorithm SHA256).Hash.ToLower() -ne $hash.ToLower()) {
        Remove-Item $msi -Force
        throw 'The Node.js download did not match its published checksum, so it was not installed.'
    }
    Write-Note 'Installing Node.js (about a minute) ...'
    $p = Start-Process msiexec.exe -ArgumentList '/i', "`"$msi`"", '/qn', '/norestart' -Wait -PassThru
    if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "The Node.js installer failed (code $($p.ExitCode))." }
    Remove-Item $msi -Force
    Update-PathFromRegistry
}

function Assert-Node {
    Update-PathFromRegistry
    $v = Get-NodeVersion
    if ($v -and $v -ge $script:NodeMinimum) { Write-Ok "Node.js $v"; return }
    if ($v) { Write-Warn "Node.js $v is too old (need $($script:NodeMinimum) or newer)." } else { Write-Note 'Node.js is not installed.' }
    if (-not (Confirm-Yes 'Download and install Node.js 26 from nodejs.org now?')) {
        throw 'Node.js is needed. Install it from https://nodejs.org (LTS) and run this again.'
    }
    Install-Node
    $v = Get-NodeVersion
    if (-not $v -or $v -lt $script:NodeMinimum) { throw 'Node.js still not found after installing. Restart the PC and run this again.' }
    Write-Ok "Node.js $v"
}

function Invoke-Npm([string[]]$NpmArgs) {
    Push-Location $script:Root
    try {
        & npm.cmd @NpmArgs
        if ($LASTEXITCODE -ne 0) { throw "npm $($NpmArgs -join ' ') failed (code $LASTEXITCODE)." }
    } finally { Pop-Location }
}

function Invoke-Node([string[]]$NodeArgs) {
    Push-Location $script:Root
    try {
        & node.exe @NodeArgs
        if ($LASTEXITCODE -ne 0) { throw "node $($NodeArgs -join ' ') failed (code $LASTEXITCODE)." }
    } finally { Pop-Location }
}

# --- .env -------------------------------------------------------------------------------------

function Get-EnvPath { Join-Path $script:Root '.env' }

function Read-EnvFile {
    $values = [ordered]@{}
    $p = Get-EnvPath
    if (-not (Test-Path $p)) { return $values }
    foreach ($line in [IO.File]::ReadAllLines($p)) {
        if ($line -match '^\s*([A-Z0-9_]+)\s*=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim() }
    }
    return $values
}

# Sets one KEY=value line in .env, leaving every other line as it is.
function Set-EnvValue([string]$Key, [string]$Value) {
    $p = Get-EnvPath
    $lines = New-Object System.Collections.Generic.List[string]
    if (Test-Path $p) { $lines.AddRange([string[]][IO.File]::ReadAllLines($p)) }
    $done = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^\s*#?\s*$Key\s*=") {
            if (-not $done) { $lines[$i] = "$Key=$Value"; $done = $true }
        }
    }
    if (-not $done) { $lines.Add("$Key=$Value") }
    [IO.File]::WriteAllText($p, (($lines -join "`r`n") + "`r`n"), $script:Utf8NoBom)
}

# Only administrators and SYSTEM (which runs the tasks) can read .env.
function Protect-EnvFile {
    $p = Get-EnvPath
    & icacls.exe $p /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
}

# The tasks run these files as SYSTEM, so only administrators and SYSTEM may change them: a folder on
# C:\ is otherwise open to every program on the PC. Everyone can still read it, except backups\, which
# holds copies of .env. *S-1-3-4 (owner rights) keeps whoever unzipped the folder from undoing this.
function Protect-InstallFolder {
    $parent = Split-Path $script:Root -Parent
    $shared = (Split-Path $script:Root -Leaf) -in 'Desktop', 'Documents', 'Downloads'
    if ($shared -or -not $parent -or (Split-Path $parent -Leaf) -eq 'Users') {
        Write-Warn "$script:Root isn't VendingDash's own folder, so it stays open for other programs to change."
        return
    }
    $full = '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F'
    $owner = '*S-1-3-4:(OI)(CI)RX'
    $users = '*S-1-5-32-545:(OI)(CI)RX'
    $backups = Join-Path $script:Root 'backups'
    New-Item -ItemType Directory -Force -Path $backups | Out-Null
    & icacls.exe $backups /inheritance:r /grant:r $full $owner | Out-Null
    $locked = $LASTEXITCODE -eq 0
    & icacls.exe $script:Root /reset | Out-Null # drops rights granted by hand on this folder
    & icacls.exe $script:Root /inheritance:r /grant:r $full $users $owner | Out-Null
    if (-not $locked -or $LASTEXITCODE) { Write-Warn "Windows couldn't lock ${script:Root}: other programs on this PC can change it." }
}

function New-Secret {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

# Asks for a new password twice (typing hidden) and returns its hash; the password itself is
# only passed to Node on standard input, never on a command line or in a file.
function Read-PasswordHash {
    if ($script:Unattended) {
        $line = if ($script:PendingPassword) { $script:PendingPassword } else { [Console]::In.ReadLine() }
        $script:PendingPassword = $null
        # The window sends the password as Base64 of its UTF-8 bytes: plain letters only, so no
        # console code page or byte-order mark can change it on the way.
        $pa = $null
        if ($line) {
            try { $pa = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(($line -replace '[^A-Za-z0-9+/=]', ''))) } catch { $pa = $null }
        }
        if (-not $pa -or $pa.Length -lt 8) { throw 'The password needs at least 8 characters.' }
        Push-Location $script:Root
        # Stay in Base64 into node too: Windows PowerShell pipes text to programs as ASCII.
        $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pa))
        try { $hash = $b64 | & node.exe scripts\hash-password.js --base64 } finally { Pop-Location; $pa = $null; $b64 = $null }
        if ($LASTEXITCODE -ne 0 -or -not $hash) { throw 'Could not make the password hash.' }
        return ($hash | Select-Object -Last 1).Trim()
    }
    while ($true) {
        $a = Read-Host 'Choose a dashboard password (at least 8 characters)' -AsSecureString
        $b = Read-Host 'Type it again' -AsSecureString
        $pa = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($a))
        $pb = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($b))
        if ($pa -ne $pb) { Write-Warn 'The two passwords differ. Try again.'; continue }
        if ($pa.Length -lt 8) { Write-Warn 'Use at least 8 characters.'; continue }
        Push-Location $script:Root
        $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pa))
        try { $hash = $b64 | & node.exe scripts\hash-password.js --base64 } finally { Pop-Location; $pa = $null; $pb = $null; $b64 = $null }
        if ($LASTEXITCODE -ne 0 -or -not $hash) { throw 'Could not make the password hash.' }
        return ($hash | Select-Object -Last 1).Trim()
    }
}

# --- install.json (what this PC chose at install) ---------------------------------------------

function Get-InstallInfoPath { Join-Path $script:Root 'data\install.json' }

function Read-InstallInfo {
    $p = Get-InstallInfoPath
    if (Test-Path $p) { return Get-Content $p -Raw | ConvertFrom-Json }
    return $null
}

function Save-InstallInfo([string[]]$Tasks) {
    New-Item -ItemType Directory -Force -Path (Join-Path $script:Root 'data') | Out-Null
    $info = [ordered]@{ tasks = $Tasks; version = (Get-InstalledVersion); updated_at = (Get-Date).ToUniversalTime().ToString('o') }
    [IO.File]::WriteAllText((Get-InstallInfoPath), ($info | ConvertTo-Json), $script:Utf8NoBom)
}

function Get-ChosenTasks {
    $info = Read-InstallInfo
    if ($info -and $info.tasks) { return [string[]]$info.tasks }
    return [string[]]($script:AllTasks | Where-Object { Get-ScheduledTask -TaskPath $script:TaskPath -TaskName $_ -ErrorAction SilentlyContinue })
}

function Get-InstalledVersion {
    $pkg = Join-Path $script:Root 'package.json'
    return (Get-Content $pkg -Raw | ConvertFrom-Json).version
}

# --- Scheduled tasks ----------------------------------------------------------------------------

function Register-VdTasks([string[]]$Tasks) {
    foreach ($t in $Tasks) {
        & (Join-Path $script:Root "deploy\windows\Register-$($t)Task.ps1") -RepoRoot $script:Root | ForEach-Object { Write-Note $_ }
    }
}

# Disables, then stops, every VendingDash task, so the dashboard's every-minute trigger can't
# start it again half-way through an update.
function Stop-VdTasks {
    $tasks = @(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction SilentlyContinue)
    foreach ($t in $tasks) {
        Disable-ScheduledTask -TaskPath $script:TaskPath -TaskName $t.TaskName | Out-Null
        Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName $t.TaskName -ErrorAction SilentlyContinue
    }
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        $running = @(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction SilentlyContinue | Where-Object { $_.State -eq 'Running' })
        if (-not $running.Count -and -not (Test-Health)) { return }
        Start-Sleep -Seconds 2
    }
    throw 'The VendingDash tasks did not stop within a minute. Restart the PC and try again.'
}

function Start-VdTasks {
    foreach ($t in @(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction SilentlyContinue)) {
        Enable-ScheduledTask -TaskPath $script:TaskPath -TaskName $t.TaskName | Out-Null
    }
    if (Get-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Dashboard' -ErrorAction SilentlyContinue) {
        Start-ScheduledTask -TaskPath $script:TaskPath -TaskName 'Dashboard'
    }
}

function Get-Port {
    $port = (Read-EnvFile)['PORT']
    if ($port) { return [int]$port }
    return 3000
}

function Test-Health {
    try {
        return Invoke-RestMethod "http://127.0.0.1:$(Get-Port)/health" -TimeoutSec 3
    } catch { return $null }
}

# Waits up to 90 s for /health; returns the answer or $null.
function Wait-Health {
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        $h = Test-Health
        if ($h -and $h.ok) { return $h }
        Start-Sleep -Seconds 2
    }
    return $null
}

function Invoke-ShipperOnce {
    Push-Location $script:Root
    try { & node.exe shipper\index.js | ForEach-Object { Write-Note $_ } } finally { Pop-Location }
}
