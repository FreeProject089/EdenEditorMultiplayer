# Downloads cloudflared (Cloudflare's tunnel client, to reach your EEM server over the internet without opening
# a router port) from its official GitHub release, checks the SHA-256 pinned below, and saves it as
# <install>\tools\cloudflared.exe. Nothing is run. Use: tools\cloudflared.exe tunnel --url http://localhost:8090
# The pin is the release asset's own digest (GitHub API). To upgrade, change Url and Sha256 together.
#   get-cloudflared.cmd [-DryRun] [-Yes]
param([switch]$DryRun, [switch]$Yes, [string]$InstallDir = '')
$Url = 'https://github.com/cloudflare/cloudflared/releases/download/2026.10.2/cloudflared-windows-amd64.exe'
$Sha256 = '12c7c887f8aaab779aef1dfa9b60673530a5adb88ecc55dd6df8f56e0b70f199'
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$dest = Join-Path $InstallDir 'tools\cloudflared.exe'
Write-Host "Download cloudflared 2026.10.2 (about 53 MB) from:"
Write-Host "  $Url"
Write-Host "to $dest"
if ($DryRun) { Write-Host '(dry run: nothing downloaded)'; exit 0 }
if (-not $Yes) { $a = Read-Host 'Continue? [y/N]'; if ($a -notmatch '^(y|o)') { Write-Host 'Cancelled.'; exit 0 } }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
$tmp = $dest + '.part'
try { Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $tmp } catch { Write-Host ('Download failed: ' + $_.Exception.Message); Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; exit 1 }
$h = (Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash.ToLower()
if ($h -ne $Sha256) { Remove-Item -LiteralPath $tmp -Force; Write-Host "SHA-256 MISMATCH ($h): file deleted, nothing installed."; exit 5 }
Move-Item -LiteralPath $tmp -Destination $dest -Force
Write-Host "Saved and verified: $dest"
exit 0
