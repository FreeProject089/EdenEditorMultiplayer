# Prints the Arma 3 folder (the one holding arma3_x64.exe), or nothing. Same logic as installer/find_arma.js:
# Bohemia registry key, Steam install path, then every library in steamapps\libraryfolders.vdf.
# Test hooks: EEM_SKIP_REG=1 ignores the registry, EEM_STEAM_DIR=<dir> names a fake Steam folder.
$ErrorActionPreference = 'SilentlyContinue'
function Good($p) { if ($p) { $p = $p.TrimEnd([char]92); if (Test-Path -LiteralPath (Join-Path $p 'arma3_x64.exe')) { return $p } } return $null }
function Lib($root) { if ($root) { return Good (Join-Path $root 'steamapps\common\Arma 3') } return $null }
function Reg($key, $name) { try { return (Get-ItemProperty -LiteralPath $key -Name $name).$name } catch { return $null } }
$found = $null
$steam = $env:EEM_STEAM_DIR
if ($env:EEM_SKIP_REG -ne '1') {
  $found = Good (Reg 'HKLM:\SOFTWARE\WOW6432Node\Bohemia Interactive\Arma 3' 'main')
  if (-not $found) { $found = Good (Reg 'HKLM:\SOFTWARE\Bohemia Interactive\Arma 3' 'main') }
  if (-not $steam) { $steam = Reg 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' 'InstallPath' }
  if (-not $steam) { $steam = Reg 'HKCU:\Software\Valve\Steam' 'SteamPath' }
}
if (-not $found -and $steam) {
  $steam = $steam -replace '/', '\'
  $found = Lib $steam
  $vdf = Join-Path $steam 'steamapps\libraryfolders.vdf'
  if (-not $found -and (Test-Path -LiteralPath $vdf)) {
    $text = Get-Content -LiteralPath $vdf -Raw
    foreach ($m in [regex]::Matches($text, '"path"\s+"([^"]+)"')) {
      $found = Lib ($m.Groups[1].Value -replace '\\\\', '\')
      if ($found) { break }
    }
  }
}
if ($found) { Write-Output $found }
