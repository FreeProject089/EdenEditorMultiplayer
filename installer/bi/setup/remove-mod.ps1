# Removes <Arma 3>\@EEM (only when it holds mod.cpp, i.e. it is ours). BetterInstaller's uninstaller cannot
# reach outside the install folder, so run this BEFORE uninstalling EEM (remove-mod.cmd, or by hand).
#   remove-mod.cmd [-Arma "D:\Games\Arma 3"]
param([string]$Arma = '', [string]$InstallDir = '')
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
if (-not $Arma) { $f = Join-Path $InstallDir 'arma-dir.txt'; if (Test-Path -LiteralPath $f) { $Arma = (Get-Content -LiteralPath $f -Raw).Trim() } }
if (-not $Arma) { Write-Host 'No Arma 3 folder recorded (arma-dir.txt). Pass -Arma "folder".'; exit 3 }
$d = Join-Path $Arma '@EEM'
if (Test-Path -LiteralPath (Join-Path $d 'mod.cpp')) { Remove-Item -LiteralPath $d -Recurse -Force; Write-Host "Removed $d"; exit 0 }
Write-Host "Nothing to remove: $d is absent or not an EEM folder."
exit 0
