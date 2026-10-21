# Finds Arma 3 (the folder holding arma3_x64.exe). Same logic as launcher/src/armafind.ts.
#   find-arma.ps1            prints the folder to use: your remembered choice, else the Steam main install, else the first found; nothing if none
#   find-arma.ps1 -All       prints every install found as JSON (path, drive, version, steamMain, source)
#   find-arma.ps1 -Choose    when several are found, lists them (path, drive, version, Steam main) and asks; type a number, or B to browse.
#                            The choice is remembered in <EEM state>\arma-choice.txt (%LOCALAPPDATA%\EEM)
# Where it looks: the Bohemia registry keys, the Steam registry (HKCU/HKLM) and every library in
# steamapps\libraryfolders.vdf, then a time-limited probe (4 s) of the usual folders on every FIXED drive:
# X:\SteamLibrary\steamapps\common\Arma 3, X:\Steam\..., X:\Program Files (x86)\Steam\..., X:\Games\Arma 3. Never a recursive scan.
# Test hooks: EEM_SKIP_REG=1 ignores the registry AND the drive scan, EEM_STEAM_DIR=<dir> names a fake Steam folder,
# EEM_STATE=<dir> moves the state folder, EEM_FAKE_DRIVES="X:\a;X:\b" replaces the fixed drives (tests).
param([switch]$All, [switch]$Choose, [switch]$NoRemember, [switch]$Forget)
$ErrorActionPreference = 'SilentlyContinue'
$t0 = Get-Date
function Good($p) { if ($p) { $p = $p.Trim().TrimEnd([char]92); if (Test-Path -LiteralPath (Join-Path $p 'arma3_x64.exe')) { return $p } } return $null }
function Reg($key, $name) { try { return (Get-ItemProperty -LiteralPath $key -Name $name).$name } catch { return $null } }
$state = if ($env:EEM_STATE) { $env:EEM_STATE } else { Join-Path $env:LOCALAPPDATA 'EEM' }
$choiceFile = Join-Path $state 'arma-choice.txt'
$found = New-Object System.Collections.ArrayList
$steamRoots = @()
$skipReg = ($env:EEM_SKIP_REG -eq '1')
if ($env:EEM_STEAM_DIR) { $steamRoots += $env:EEM_STEAM_DIR }
if (-not $skipReg) {
  foreach ($r in @((Reg 'HKCU:\Software\Valve\Steam' 'SteamPath'), (Reg 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' 'InstallPath'))) { if ($r) { $steamRoots += ($r -replace '/', '\') } }
}
$mainCommon = ''
if ($steamRoots.Count -gt 0) { $mainCommon = (Join-Path $steamRoots[0].TrimEnd([char]92) 'steamapps\common').ToLower() }
function Add-Install($dir, $source) {
  $d = Good $dir
  if (-not $d) { return }
  foreach ($x in $found) { if ($x.path -ieq $d) { return } }
  $ver = $null
  $acf = Join-Path (Split-Path -Parent (Split-Path -Parent $d)) 'appmanifest_107410.acf'
  if (Test-Path -LiteralPath $acf) { $m = [regex]::Match((Get-Content -LiteralPath $acf -Raw), '"buildid"\s+"(\d+)"'); if ($m.Success) { $ver = 'build ' + $m.Groups[1].Value } }
  $drive = ''; if ($d -match '^[A-Za-z]:') { $drive = $d.Substring(0, 2).ToUpper() }
  $main = ($mainCommon -ne '' -and $d.ToLower().StartsWith($mainCommon))
  [void]$found.Add([pscustomobject]@{ path = $d; drive = $drive; version = $ver; steamMain = $main; source = $source })
}
if (-not $skipReg) {
  Add-Install (Reg 'HKLM:\SOFTWARE\WOW6432Node\Bohemia Interactive\Arma 3' 'main') 'bohemia-registry'
  Add-Install (Reg 'HKLM:\SOFTWARE\Bohemia Interactive\Arma 3' 'main') 'bohemia-registry'
}
foreach ($steam in $steamRoots) {
  $steam = $steam.TrimEnd([char]92)
  Add-Install (Join-Path $steam 'steamapps\common\Arma 3') 'steam'
  $vdf = Join-Path $steam 'steamapps\libraryfolders.vdf'
  if (Test-Path -LiteralPath $vdf) {
    foreach ($m in [regex]::Matches((Get-Content -LiteralPath $vdf -Raw), '"path"\s+"([^"]+)"')) { Add-Install (Join-Path ($m.Groups[1].Value -replace '\\\\', '\') 'steamapps\common\Arma 3') 'steam' }
  }
}
# bounded probe of the usual folders on every fixed drive
$drives = @()
if ($env:EEM_FAKE_DRIVES) { $drives = $env:EEM_FAKE_DRIVES -split ';' }
elseif (-not $skipReg) { $drives = @([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' } | ForEach-Object { $_.Name.TrimEnd([char]92) }) }
$sub = @('SteamLibrary\steamapps\common\Arma 3', 'Steam\steamapps\common\Arma 3', 'Program Files (x86)\Steam\steamapps\common\Arma 3', 'Program Files\Steam\steamapps\common\Arma 3', 'Games\Arma 3', 'Arma 3')
foreach ($dr in $drives) { foreach ($sd in $sub) { if (((Get-Date) - $t0).TotalSeconds -gt 4) { break }; Add-Install (Join-Path ($dr + '\') $sd) 'drive-scan' } }
$list = @($found | Sort-Object -Property @{ Expression = { -not $_.steamMain } }, @{ Expression = { $_.source -eq 'drive-scan' } })

if ($All) { ConvertTo-Json -InputObject @($list) -Compress; exit 0 }
if ($list.Count -eq 0) { exit 0 }

$remembered = $null
if (Test-Path -LiteralPath $choiceFile) { $remembered = Good (Get-Content -LiteralPath $choiceFile -Raw) }
if ($Forget) { Remove-Item -LiteralPath $choiceFile -Force; $remembered = $null }
if ($remembered) { Write-Output $remembered; exit 0 }

$pick = $list[0].path
if ($Choose -and $list.Count -gt 1) {
  [Console]::Error.WriteLine('Several Arma 3 installs were found:')
  for ($i = 0; $i -lt $list.Count; $i++) {
    $x = $list[$i]
    $tag = @(); if ($x.steamMain) { $tag += 'Steam main install' }; if ($x.version) { $tag += $x.version }
    [Console]::Error.WriteLine(('  [{0}] {1}   drive {2}   {3}' -f ($i + 1), $x.path, $x.drive, ($tag -join ', ')))
  }
  [Console]::Error.WriteLine('  [B] browse for another folder')
  [Console]::Error.Write('Which one? (number, B, Enter = 1): ')
  $a = [Console]::In.ReadLine()
  if ($a -match '^[0-9]+$' -and [int]$a -ge 1 -and [int]$a -le $list.Count) { $pick = $list[[int]$a - 1].path }
  elseif ($a -match '^[bB]') {
    Add-Type -AssemblyName System.Windows.Forms
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'Select your Arma 3 folder (the one with arma3_x64.exe)'
    if ($d.ShowDialog() -eq 'OK') { $g = Good $d.SelectedPath; if ($g) { $pick = $g } }
  }
}
if (-not $NoRemember -and $Choose) { New-Item -ItemType Directory -Force -Path $state | Out-Null; Set-Content -LiteralPath $choiceFile -Value $pick -Encoding ASCII }
Write-Output $pick
