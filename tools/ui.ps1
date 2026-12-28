<#
.SYNOPSIS
    The VendingDash setup window: Install, Update, Undo-Update and Set-Password in one small
    Windows window. Started by the .cmd files; asks Windows for administrator rights itself.

.DESCRIPTION
    The window asks the questions, then runs the matching script (install.ps1, update.ps1,
    set-password.ps1) with -Unattended in the background and shows its progress. The password goes
    to that script on standard input, never on a command line. The scripts can still be run on
    their own in PowerShell.

.PARAMETER Mode
    Install, Update, Undo or SetPassword.

.PARAMETER SelfTest
    Build the window, close it after two seconds and exit (used to check it on a PC).
#>
[CmdletBinding()]
param(
    [ValidateSet('Install', 'Update', 'Undo', 'SetPassword')]
    [string]$Mode = 'Install',
    [switch]$SelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
. (Join-Path $PSScriptRoot 'common.ps1')

# Not from inside the ZIP or a temporary folder. A dashboard that already runs from one can still
# change its password or undo an update.
$folderProblem = Get-FolderProblem
if ($folderProblem -and ($Mode -in 'Install', 'Update' -or -not (Test-Path (Get-EnvPath)))) {
    if ($SelfTest) { Write-Host $folderProblem; exit 1 }
    [Windows.Forms.MessageBox]::Show($folderProblem, 'VendingDash Setup', 'OK', 'Warning') | Out-Null
    exit 1
}

# Administrator rights: ask once, then run this window again with them.
$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $SelfTest -and -not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $argsList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$PSCommandPath`"", '-Mode', $Mode)
    try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList $argsList } catch { }
    exit
}

# --- Look ---------------------------------------------------------------------------------------

$font = New-Object Drawing.Font('Segoe UI', 10)
$fontTitle = New-Object Drawing.Font('Segoe UI Semibold', 15)
$fontSmall = New-Object Drawing.Font('Segoe UI', 9)
$green = [Drawing.Color]::FromArgb(16, 124, 16)
$red = [Drawing.Color]::FromArgb(196, 43, 28)
$grey = [Drawing.Color]::FromArgb(96, 96, 96)
# The eye icon: Windows' own icon font (Windows 10 and newer), with words as a fallback.
$iconFont = 'Segoe MDL2 Assets'
$hasIcons = (New-Object Drawing.Text.InstalledFontCollection).Families.Name -contains $iconFont
$eyeShow = if ($hasIcons) { [string][char]0xE890 } else { 'Show' }
$eyeHide = if ($hasIcons) { [string][char]0xED1A } else { 'Hide' }

$form = New-Object Windows.Forms.Form
$form.Text = 'VendingDash Setup'
$form.Font = $font
$form.ClientSize = New-Object Drawing.Size(560, 580)
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.StartPosition = 'CenterScreen'
$form.BackColor = [Drawing.Color]::White
try { $form.Icon = [Drawing.Icon]::ExtractAssociatedIcon((Get-Command powershell.exe).Source) } catch { }

function Add-Control($control, [int]$x, [int]$y, [int]$w, [int]$h) {
    $control.Location = New-Object Drawing.Point($x, $y)
    $control.Size = New-Object Drawing.Size($w, $h)
    $form.Controls.Add($control)
    return $control
}

function New-Label([string]$text, [int]$x, [int]$y, [int]$w, [int]$h, $labelFont = $font) {
    $l = New-Object Windows.Forms.Label
    $l.Text = $text
    $l.Font = $labelFont
    return (Add-Control $l $x $y $w $h)
}

function New-Button([string]$text, [int]$x, [int]$y, [int]$w = 130) {
    $b = New-Object Windows.Forms.Button
    $b.Text = $text
    return (Add-Control $b $x $y $w 34)
}

# A password box with an eye button that shows or hides what is typed.
function New-PasswordBox([int]$x, [int]$y) {
    $box = New-Object Windows.Forms.TextBox
    $box.UseSystemPasswordChar = $true
    $null = Add-Control $box $x $y 300 28
    $eye = New-Object Windows.Forms.Button
    $eye.Text = $eyeShow
    if ($hasIcons) { $eye.Font = New-Object Drawing.Font($iconFont, 11) }
    $eye.FlatStyle = 'Flat'
    $eye.FlatAppearance.BorderSize = 0
    $eye.TabStop = $false
    $null = Add-Control $eye ($x + 304) ($y - 1) 44 30
    $tip = New-Object Windows.Forms.ToolTip
    $tip.SetToolTip($eye, 'Show or hide the password')
    $eye.Tag = $box
    $eye.Add_Click({
            $b = $this.Tag
            $b.UseSystemPasswordChar = -not $b.UseSystemPasswordChar
            $this.Text = if ($b.UseSystemPasswordChar) { $eyeShow } else { $eyeHide }
        })
    return $box
}

$title = New-Label '' 24 18 510 34 $fontTitle
$intro = New-Label '' 26 56 510 44
$intro.ForeColor = $grey

# --- Progress (shared by every mode) -----------------------------------------------------------

$progress = New-Object Windows.Forms.ProgressBar
$null = Add-Control $progress 26 330 508 20
$progress.Visible = $false
$log = New-Object Windows.Forms.ListBox
$log.Font = $fontSmall
$log.IntegralHeight = $false
$null = Add-Control $log 26 358 508 158
$log.Visible = $false
$status = New-Label '' 26 300 508 26
$status.Font = New-Object Drawing.Font('Segoe UI Semibold', 10)
$primary = New-Button 'Install' 404 530
$secondary = New-Button 'Close' 264 530
$secondary.Add_Click({ $form.Close() })
$form.AcceptButton = $primary

$script:proc = $null
$script:reader = $null
$script:queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[string]'
$script:steps = 0
$script:afterRun = $null
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 200

# Runs a tools\ script with -Unattended, hidden, its output shown in the list. $InputLine (the
# password) is written to its standard input, Base64-encoded. $Done gets the exit code when it ends.
function Start-Work([string]$Script, [string[]]$ScriptArgs, [string]$InputLine, [int]$Steps, [scriptblock]$Done) {
    $quoted = ($ScriptArgs | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }) -join ' '
    $ps = "`"$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot $Script)`" -Unattended $quoted"
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = "$env:SystemRoot\System32\cmd.exe"
    # cmd merges the error output into the normal output, so one reader sees everything in order.
    $psi.Arguments = "/d /s /c `"$ps 2>&1`""
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardInput = $true
    $psi.StandardOutputEncoding = $script:Utf8NoBom
    $psi.WorkingDirectory = $script:Root
    $script:proc = [Diagnostics.Process]::Start($psi)
    # The password goes as Base64 of its UTF-8 bytes (see Read-PasswordHash in common.ps1).
    if ($InputLine) { $script:proc.StandardInput.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($InputLine))) }
    $script:proc.StandardInput.Close()

    # A background reader moves output lines into the queue; the timer shows them.
    $rs = [runspacefactory]::CreateRunspace()
    $rs.Open()
    $rs.SessionStateProxy.SetVariable('proc', $script:proc)
    $rs.SessionStateProxy.SetVariable('queue', $script:queue)
    $script:reader = [powershell]::Create()
    $script:reader.Runspace = $rs
    $null = $script:reader.AddScript({ while ($null -ne ($line = $proc.StandardOutput.ReadLine())) { $queue.Enqueue($line) } })
    $script:readerHandle = $script:reader.BeginInvoke()

    $script:steps = 0
    $progress.Maximum = [Math]::Max($Steps, 1) + 1
    $progress.Value = 0
    $progress.Visible = $true
    $log.Visible = $true
    $log.Items.Clear()
    $status.ForeColor = [Drawing.Color]::Black
    $script:afterRun = $Done
    $primary.Enabled = $false
    $secondary.Enabled = $false
    $form.UseWaitCursor = $true
    $timer.Start()
}

$timer.Add_Tick({
        $line = $null
        while ($script:queue.TryDequeue([ref]$line)) {
            $text = ($line -replace '\x1b\[[0-9;]*m', '').TrimEnd()
            if (-not $text -or $text -match '^\*{10}|^(Transcript|Windows PowerShell transcript)') { continue }
            if ($text.StartsWith('== ')) {
                $script:steps++
                $progress.Value = [Math]::Min($script:steps, $progress.Maximum)
                $status.Text = $text.Substring(3)
            }
            $null = $log.Items.Add($text.Trim())
            $log.TopIndex = [Math]::Max(0, $log.Items.Count - 1)
        }
        if ($script:proc -and $script:proc.HasExited -and $script:readerHandle.IsCompleted -and $script:queue.IsEmpty) {
            $timer.Stop()
            $code = $script:proc.ExitCode
            $script:reader.Dispose()
            $form.UseWaitCursor = $false
            $progress.Value = $progress.Maximum
            $secondary.Enabled = $true
            & $script:afterRun $code
        }
    })

function Show-Result([int]$Code, [string]$Ok, [string]$Failed) {
    if ($Code -eq 0) {
        $status.ForeColor = $green
        $status.Text = $Ok
    } else {
        $status.ForeColor = $red
        $last = @($log.Items | Where-Object { $_ -match 'stopped|failed|error' }) | Select-Object -Last 1
        $status.Text = if ($last) { $last } else { $Failed }
    }
}

function Open-Dashboard { Start-Process "http://localhost:$(Get-Port)" }

function Set-OpenLogsButton {
    $primary.Text = 'Open logs'
    $primary.Enabled = $true
    $primary.Tag = 'logs'
}

# Controls that the click and typing handlers use are kept in script scope: a handler runs
# after the Show-* function that made it has returned, so it can't see that function's variables.

# --- Install ------------------------------------------------------------------------------------

function Show-Install {
    $title.Text = 'Install VendingDash'
    $script:installed = Test-Path (Get-EnvPath)
    $intro.Text = if ($script:installed) {
        'VendingDash is already set up here. Install again to repair it: your data, settings and password are kept.'
    } else {
        'Shows your Vending Machine farms in your browser. Only reads what the bot writes; never changes it.'
    }

    $null = New-Label "Vending Machine's data folder" 26 108 500 22
    $script:vrbotBox = New-Object Windows.Forms.ComboBox
    $null = Add-Control $script:vrbotBox 26 132 410 28
    foreach ($d in (Find-VrbotDirs)) { $null = $script:vrbotBox.Items.Add($d) }
    if ($script:vrbotBox.Items.Count) { $script:vrbotBox.SelectedIndex = 0 }
    $script:browse = New-Button 'Browse...' 442 130 92
    $script:browse.Add_Click({
            $dlg = New-Object Windows.Forms.FolderBrowserDialog
            $dlg.Description = "Choose Vending Machine's VRBot folder (it holds settings.json and logs)"
            if ($dlg.ShowDialog() -eq 'OK') { $script:vrbotBox.Text = $dlg.SelectedPath }
        })

    $script:pwLabel = New-Label 'Dashboard password (at least 8 characters)' 26 182 500 22
    $script:pw1 = New-PasswordBox 26 204
    $script:pw2Label = New-Label 'Type it again' 26 236 500 22
    $script:pw2 = New-PasswordBox 26 258
    $script:match = New-Label '' 380 260 160 24 $fontSmall
    # How much of the bot's older logs to import on the first run (SHIPPER_HISTORY_DAYS).
    $null = New-Label 'Import history' 26 298 130 24
    $script:history = New-Object Windows.Forms.ComboBox
    $script:history.DropDownStyle = 'DropDownList'
    foreach ($h in @('Last 7 days (recommended)', 'Everything the bot still has', 'From today only')) { $null = $script:history.Items.Add($h) }
    $script:history.SelectedIndex = 0
    $null = Add-Control $script:history 160 294 300 28
    $script:logInfo = New-Label '' 26 161 508 18 $fontSmall
    $script:logInfo.ForeColor = $grey
    $script:backup = New-Object Windows.Forms.CheckBox
    $script:backup.Text = 'Back up the dashboard every day (keeps 14 days)'
    $script:backup.Checked = $true
    $null = Add-Control $script:backup 26 326 500 26
    $status.Location = New-Object Drawing.Point(26, 360)
    $progress.Location = New-Object Drawing.Point(26, 388)
    $log.Location = New-Object Drawing.Point(26, 414)
    $log.Size = New-Object Drawing.Size(508, 104)

    # Says how much history the chosen folder holds, so the choice above means something.
    $script:showLogInfo = {
        $folder = "$($script:vrbotBox.Text)".Trim()
        $files = @()
        if ($folder) {
            try { $files = @(Get-ChildItem (Join-Path $folder 'logs') -Filter 'vrbot-*.log' -File -ErrorAction SilentlyContinue) } catch { $files = @() }
        }
        if ($files.Count) {
            $mb = [Math]::Round((($files | Measure-Object Length -Sum).Sum) / 1MB)
            $script:logInfo.Text = "The bot has kept $($files.Count) days of logs ($mb MB) in this folder."
        } else { $script:logInfo.Text = '' }
    }
    $script:vrbotBox.Add_TextChanged($script:showLogInfo)
    $script:vrbotBox.Add_SelectedIndexChanged($script:showLogInfo)
    & $script:showLogInfo

    $v = Get-NodeVersion
    $status.ForeColor = $grey
    $status.Font = $fontSmall
    $status.Text = if ($v -and $v -ge $script:NodeMinimum) { "Node.js $v found." } else { 'Node.js will be downloaded from nodejs.org and installed (about 30 MB).' }

    if ($script:installed) {
        foreach ($c in @($script:pwLabel, $script:pw1, $script:pw2Label, $script:pw2, $script:match, $script:backup, $script:vrbotBox, $script:browse, $script:history)) { $c.Enabled = $false }
        $script:vrbotBox.Text = (Read-EnvFile)['VRBOT_DIR']
        $script:pwLabel.Text = 'Password: kept (use Set Password to change it)'
        $primary.Text = 'Repair'
    }

    $script:check = {
        if ($script:installed) { $primary.Enabled = $true; return }
        $ok = $script:pw1.Text.Length -ge 8 -and $script:pw1.Text -eq $script:pw2.Text -and $script:vrbotBox.Text
        $primary.Enabled = [bool]$ok
        if (-not $script:pw2.Text) { $script:match.Text = '' }
        elseif ($script:pw1.Text -eq $script:pw2.Text) { $script:match.Text = 'Passwords match'; $script:match.ForeColor = $green }
        else { $script:match.Text = "Don't match yet"; $script:match.ForeColor = $red }
    }
    $script:pw1.Add_TextChanged($script:check)
    $script:pw2.Add_TextChanged($script:check)
    $script:vrbotBox.Add_TextChanged($script:check)
    & $script:check

    $primary.Add_Click({
            if ($primary.Tag -eq 'open') { Open-Dashboard; return }
            if ($primary.Tag -eq 'logs') { Start-Process (Join-Path $script:Root 'logs'); return }
            $folder = $script:vrbotBox.Text.Trim()
            if (-not $script:installed -and -not (Test-Path (Join-Path $folder 'settings.json'))) {
                [Windows.Forms.MessageBox]::Show("There is no settings.json in`n$folder`n`nChoose Vending Machine's VRBot folder.", 'VendingDash Setup', 'OK', 'Warning') | Out-Null
                return
            }
            foreach ($c in @($script:pw1, $script:pw2, $script:backup, $script:vrbotBox, $script:browse, $script:history)) { $c.Enabled = $false }
            $status.Font = New-Object Drawing.Font('Segoe UI Semibold', 10)
            $scriptArgs = @()
            if (-not $script:installed) {
                $scriptArgs += @('-VrbotDir', $folder, '-HistoryDays', @('7', 'all', '0')[$script:history.SelectedIndex])
            }
            if (-not $script:backup.Checked) { $scriptArgs += '-NoBackup' }
            $password = if ($script:installed) { $null } else { $script:pw1.Text }
            $script:pw1.Text = ''
            $script:pw2.Text = ''
            Start-Work 'install.ps1' $scriptArgs $password 6 {
                param($code)
                Show-Result $code 'All done. Your dashboard is running.' 'Install stopped. Nothing was deleted.'
                if ($code -eq 0) {
                    $primary.Text = 'Open dashboard'
                    $primary.Tag = 'open'
                    $primary.Enabled = $true
                    Open-Dashboard
                } else { Set-OpenLogsButton }
            }
        })
}

# --- Update and Undo ----------------------------------------------------------------------------

function Show-Update {
    $title.Text = 'Update VendingDash'
    $current = Get-InstalledVersion
    $notes = New-Object Windows.Forms.TextBox
    $notes.Multiline = $true
    $notes.ReadOnly = $true
    $notes.ScrollBars = 'Vertical'
    $notes.BackColor = [Drawing.Color]::FromArgb(246, 246, 246)
    $null = Add-Control $notes 26 104 508 186
    $primary.Text = 'Update now'
    $primary.Enabled = $false
    try {
        $repo = (Get-Content (Join-Path $script:Root 'release.json') -Raw | ConvertFrom-Json).repo
        $release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'VendingDash-updater' }
        $next = $release.tag_name.TrimStart('v')
        if ($next -eq $current) {
            $intro.Text = "You have the newest version, $current. Nothing to do."
            $notes.Text = $release.body
        } else {
            $intro.Text = "You have $current. Version $next is available. The dashboard is off for about a minute; Vending Machine keeps running. A backup is made first."
            $notes.Text = $release.body -replace "`r?`n", "`r`n"
            $primary.Enabled = $true
        }
    } catch {
        $intro.Text = "Couldn't check GitHub for a new version: $($_.Exception.Message)"
    }
    $primary.Add_Click({
            if ($primary.Tag -eq 'open') { Open-Dashboard; return }
            if ($primary.Tag -eq 'logs') { Start-Process (Join-Path $script:Root 'logs'); return }
            Start-Work 'update.ps1' @() $null 8 {
                param($code)
                Show-Result $code "Updated to $(Get-InstalledVersion)." 'Update stopped. Use Undo-Update to go back.'
                if ($code -eq 0) { $primary.Text = 'Open dashboard'; $primary.Tag = 'open'; $primary.Enabled = $true } else { Set-OpenLogsButton }
            }
        })
}

function Show-Undo {
    $title.Text = 'Undo the last update'
    $primary.Text = 'Go back'
    $backupDir = Get-ChildItem (Join-Path $script:Root 'backups') -Directory -Filter 'pre-update-*' -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -Last 1
    if (-not $backupDir) {
        $intro.Text = 'There is no update to undo (no pre-update backup found).'
        $primary.Enabled = $false
        return
    }
    $back = (Get-Content (Join-Path $backupDir.FullName 'code\package.json') -Raw | ConvertFrom-Json).version
    $intro.Text = "Go back from $(Get-InstalledVersion) to $back, using the backup made just before the update ($($backupDir.Name))."
    $null = New-Label 'Dashboard data from after that backup is replaced by the backup. The shipper then sends those bot lines again, so nothing from the bot is lost.' 26 110 508 60
    $primary.Add_Click({
            if ($primary.Tag -eq 'open') { Open-Dashboard; return }
            if ($primary.Tag -eq 'logs') { Start-Process (Join-Path $script:Root 'logs'); return }
            Start-Work 'update.ps1' @('-Undo') $null 4 {
                param($code)
                Show-Result $code "Back on version $(Get-InstalledVersion)." 'Undo stopped.'
                if ($code -eq 0) { $primary.Text = 'Open dashboard'; $primary.Tag = 'open'; $primary.Enabled = $true } else { Set-OpenLogsButton }
            }
        })
}

# --- Set password -------------------------------------------------------------------------------

function Show-SetPassword {
    $title.Text = 'Set a new password'
    $intro.Text = 'Also works when you have forgotten the old one. The dashboard restarts for a few seconds.'
    $null = New-Label 'New password (at least 8 characters)' 26 108 500 22
    $script:pw1 = New-PasswordBox 26 132
    $null = New-Label 'Type it again' 26 168 500 22
    $script:pw2 = New-PasswordBox 26 192
    $script:match = New-Label '' 380 194 160 24 $fontSmall
    $script:signOut = New-Object Windows.Forms.CheckBox
    $script:signOut.Text = 'Also sign out every phone and browser that is signed in now'
    $null = Add-Control $script:signOut 26 232 508 26
    $primary.Text = 'Save'
    $script:check = {
        $primary.Enabled = $script:pw1.Text.Length -ge 8 -and $script:pw1.Text -eq $script:pw2.Text
        if (-not $script:pw2.Text) { $script:match.Text = '' }
        elseif ($script:pw1.Text -eq $script:pw2.Text) { $script:match.Text = 'Passwords match'; $script:match.ForeColor = $green }
        else { $script:match.Text = "Don't match yet"; $script:match.ForeColor = $red }
    }
    $script:pw1.Add_TextChanged($script:check)
    $script:pw2.Add_TextChanged($script:check)
    & $script:check
    $primary.Add_Click({
            if ($primary.Tag -eq 'logs') { Start-Process (Join-Path $script:Root 'logs'); return }
            $password = $script:pw1.Text
            $script:pw1.Text = ''
            $script:pw2.Text = ''
            $script:pw1.Enabled = $false
            $script:pw2.Enabled = $false
            $script:signOut.Enabled = $false
            $scriptArgs = @()
            if ($script:signOut.Checked) { $scriptArgs += '-SignOutAll' }
            Start-Work 'set-password.ps1' $scriptArgs $password 1 {
                param($code)
                Show-Result $code 'Password saved. Sign in with the new one.' 'The password was not changed.'
                if ($code -ne 0) { Set-OpenLogsButton }
            }
        })
}

# --- Start --------------------------------------------------------------------------------------

try {
    switch ($Mode) {
        'Install' { Show-Install }
        'Update' { Show-Update }
        'Undo' { Show-Undo }
        'SetPassword' { Show-SetPassword }
    }
    $form.Add_FormClosing({
            if ($script:proc -and -not $script:proc.HasExited) {
                [Windows.Forms.MessageBox]::Show('Please wait until it has finished.', 'VendingDash Setup', 'OK', 'Information') | Out-Null
                $_.Cancel = $true
            }
        })
    if ($SelfTest -and -not [Environment]::UserInteractive) {
        # No desktop (e.g. a CI runner): building the window is the test.
        Write-Output "ui.ps1 $Mode window built (no desktop to show it): ok"
        exit 0
    }
    if ($SelfTest) {
        $closer = New-Object Windows.Forms.Timer
        $closer.Interval = 2000
        $closer.Add_Tick({ $closer.Stop(); $form.Close() })
        $closer.Start()
    }
    [void]$form.ShowDialog()
    if ($SelfTest) { Write-Output "ui.ps1 $Mode window built and closed: ok" }
} catch {
    # A self-test has nobody to click OK: report and stop instead of waiting on a message box.
    if ($SelfTest) { Write-Output "ui.ps1 $Mode FAILED: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)"; exit 1 }
    [Windows.Forms.MessageBox]::Show("Something went wrong: $($_.Exception.Message)", 'VendingDash Setup', 'OK', 'Error') | Out-Null
    exit 1
}
