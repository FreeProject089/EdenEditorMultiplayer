# EEM last-step setup, started from the "Finish" page of the BetterInstaller setup (or by hand).
#   finish-setup.cmd [-Arma "D:\Games\Arma 3"] [-Quiet] [-NoMod] [-NoLegacy]
# 1. removes files an older per-user install (0.3.0 install.bat) left in this folder
# 2. finds Arma 3 (argument, old install.txt, Bohemia key, Steam libraries) or lets you browse
# 3. copies build\@EEM into <Arma 3>\@EEM (replaces an older @EEM that holds our mod.cpp only)
# 4. adds a Start menu entry to host a session
# -Quiet never asks: it fails (exit 3) when Arma 3 is not found and -Arma is missing.
# Test hooks: EEM_STATE, EEM_SHORTCUTS_DIR, EEM_NO_REG, EEM_SKIP_REG, EEM_STEAM_DIR (same as the 0.3.0 kit).
param([string]$Arma = '', [switch]$Quiet, [switch]$NoMod, [switch]$NoLegacy, [string]$InstallDir = '')
$ErrorActionPreference = 'Stop'
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$InstallDir = $InstallDir.TrimEnd('\')
$state = if ($env:EEM_STATE) { $env:EEM_STATE } else { Join-Path $env:LOCALAPPDATA 'EEM' }
New-Item -ItemType Directory -Force -Path $state | Out-Null
$logf = Join-Path $state 'install.log'
function Say($m) { Write-Host $m; Add-Content -LiteralPath $logf -Value ((Get-Date -Format s) + ' finish-setup: ' + $m) }
$smd = if ($env:EEM_SHORTCUTS_DIR) { $env:EEM_SHORTCUTS_DIR } else { Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\EEM' }

# ---- 1. legacy (0.3.0 per-user kit, or older) ------------------------------------------------
$hint = ''
if (-not $NoLegacy) {
  $txt = Join-Path $state 'install.txt'
  if (Test-Path -LiteralPath $txt) {
    $kv = @{}
    foreach ($l in Get-Content -LiteralPath $txt) { $i = $l.IndexOf('='); if ($i -gt 0) { $kv[$l.Substring(0, $i)] = $l.Substring($i + 1) } }
    if ($kv['ARMA']) { $hint = $kv['ARMA'] }
    if ($kv['DEST'] -and ($kv['DEST'].TrimEnd('\') -ieq $InstallDir)) { Remove-Item -LiteralPath $txt -Force; Say 'removed old install.txt' }
  }
  foreach ($f in 'eem-launcher.exe', 'eem-launcher-win-x64.exe', 'uninstall.bat', 'eem.ico', 'start-launcher.bat', 'start-server.bat') {
    $p = Join-Path $InstallDir $f
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force; Say "removed stale $f" }
  }
  $sh = New-Object -ComObject WScript.Shell
  foreach ($n in 'EEM Launcher.lnk', 'Uninstall EEM.lnk') {
    $l = Join-Path $smd $n
    if (Test-Path -LiteralPath $l) {
      $t = $sh.CreateShortcut($l).TargetPath
      if ($t -and ((Split-Path -Parent $t).TrimEnd('\') -ieq $InstallDir) -and ((Split-Path -Leaf $t) -match '^(uninstall\.bat|EEM\.exe)$')) {
        Remove-Item -LiteralPath $l -Force; Say "removed old shortcut $n"
      }
    }
  }
  if (-not $env:EEM_NO_REG) {
    $k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM'
    if (Test-Path -LiteralPath $k) {
      $u = (Get-ItemProperty -LiteralPath $k).UninstallString
      if ($u -and $u -like '*uninstall.bat*') { Remove-Item -LiteralPath $k -Force; Say 'removed the old Apps and features entry (uninstall.bat)' }
    }
  }
  if (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'EEM\Uninstall EEM.exe')) { Say 'NOTE: a machine-wide EEM (setup.exe or msi) is also installed. Remove it from Apps and features to avoid two copies.' }
}

if ($NoMod) { Say 'mod step skipped (-NoMod)'; exit 0 }

# ---- 2. Arma 3 -------------------------------------------------------------------------------
function IsArma($p) { return ($p -and (Test-Path -LiteralPath (Join-Path $p 'arma3_x64.exe'))) }
if ($Arma) { $Arma = $Arma.Trim('"').TrimEnd('\') }
if (-not (IsArma $Arma)) { if ($Arma) { Say "arma3_x64.exe not found in $Arma" }; $Arma = '' }
if (-not $Arma -and (IsArma $hint)) { $Arma = $hint.TrimEnd('\'); Say "Arma 3 (from the previous install): $Arma" }
if (-not $Arma) {
  $fa = Join-Path $PSScriptRoot 'find-arma.ps1'
  if (Test-Path -LiteralPath $fa) { $fargs = @(); if (-not $Quiet) { $fargs += '-Choose' }; $r = & $fa @fargs; if ($r) { $Arma = ([string]$r).Trim().TrimEnd('\'); Say "Arma 3 found: $Arma" } }
}
if (-not $Arma -and -not $Quiet) {
  Say 'Arma 3 was not found automatically. Pick the folder that contains arma3_x64.exe (Steam: ...\steamapps\common\Arma 3).'
  Add-Type -AssemblyName System.Windows.Forms
  while (-not $Arma) {
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'Select your Arma 3 folder (the one with arma3_x64.exe). Cancel to skip the mod.'
    if ($d.ShowDialog() -ne 'OK') { break }
    if (IsArma $d.SelectedPath) { $Arma = $d.SelectedPath.TrimEnd('\') } else { Say ('arma3_x64.exe is not in ' + $d.SelectedPath) }
  }
}
if (-not $Arma) {
  Say 'Arma 3 not found: @EEM was not installed. Run this again, or use "Install / update" inside EEM.'
  if ($Quiet) { exit 3 } else { exit 0 }
}

# ---- 3. the mod ------------------------------------------------------------------------------
$src = Join-Path $InstallDir 'build\@EEM'
if (-not (Test-Path -LiteralPath (Join-Path $src 'mod.cpp'))) { Say "ERROR: $src is missing (the mod component was not installed)."; exit 2 }
$dst = Join-Path $Arma '@EEM'
if (Test-Path -LiteralPath $dst) {
  if (Test-Path -LiteralPath (Join-Path $dst 'mod.cpp')) { Remove-Item -LiteralPath $dst -Recurse -Force }
  else { Say "ERROR: $dst exists and is not an EEM folder; left alone."; exit 4 }
}
Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
Say "@EEM installed in $dst"
Set-Content -LiteralPath (Join-Path $InstallDir 'arma-dir.txt') -Value $Arma -Encoding ASCII

# ---- 4. Start menu: host a session -----------------------------------------------------------
New-Item -ItemType Directory -Force -Path $smd | Out-Null
$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $smd 'EEM Server (host a session).lnk'))
$s.TargetPath = Join-Path $InstallDir 'EEM.exe'; $s.Arguments = '--eem-server --host'; $s.WorkingDirectory = $InstallDir
$s.IconLocation = (Join-Path $InstallDir 'EEM.exe') + ',0'; $s.Save()
Say 'Start menu: EEM Server (host a session)'
Say 'Done. Start Arma 3 WITHOUT BattlEye (the mod is not signed).'
exit 0
