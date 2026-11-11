# Downloads cloudflared (Cloudflare's tunnel client, to reach your EEM server over the internet without opening
# a router port) from its official GitHub release, checks the SHA-256 pinned in cloudflared.json (next to this
# script: the one pin the EEM app uses too), and saves it as <install>\tools\cloudflared.exe. Nothing is run.
# To upgrade, change version, url and sha256 together in cloudflared.json.
#   get-cloudflared.cmd [-DryRun] [-Yes] [-Quiet]     (-Quiet: no prompt, no console output, log in %LOCALAPPDATA%\EEM\logs)
param([switch]$DryRun, [switch]$Yes, [switch]$Quiet, [string]$InstallDir = '')
$ErrorActionPreference = 'Stop'
if ($Quiet) { $Yes = $true }
function Say($m) { if (-not $Quiet) { Write-Host $m } else { try { $d = Join-Path $env:LOCALAPPDATA 'EEM\logs'; New-Item -ItemType Directory -Force -Path $d | Out-Null; Add-Content -LiteralPath (Join-Path $d 'get-cloudflared.log') -Value ((Get-Date -Format s) + ' ' + $m) } catch { } } }
try { $pin = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'cloudflared.json') -Raw -Encoding UTF8 | ConvertFrom-Json } catch { Say 'cloudflared.json is missing or unreadable: nothing downloaded.'; exit 2 }
$Url = [string]$pin.url; $Sha256 = ([string]$pin.sha256).ToLower(); $Ver = [string]$pin.version
if ($Url -notmatch '^https://github\.com/cloudflare/cloudflared/releases/download/[0-9.]+/cloudflared-windows-amd64\.exe$' -or $Sha256 -notmatch '^[0-9a-f]{64}$') { Say 'cloudflared.json does not look like an official release pin: nothing downloaded.'; exit 2 }
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$dest = Join-Path $InstallDir 'tools\cloudflared.exe'
Say "Download cloudflared $Ver (about $($pin.approxSizeMB) MB) from:"
Say "  $Url"
Say "to $dest"
if ($DryRun) { Say '(dry run: nothing downloaded)'; exit 0 }
if (-not $Yes) { $a = Read-Host 'Continue? [y/N]'; if ($a -notmatch '^(y|o)') { Write-Host 'Cancelled.'; exit 0 } }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
$tmp = $dest + '.part'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
try { Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $tmp } catch { Say ('Download failed: ' + $_.Exception.Message); Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; exit 1 }
$h = (Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash.ToLower()
if ($h -ne $Sha256) { Remove-Item -LiteralPath $tmp -Force; Say "SHA-256 MISMATCH ($h): file deleted, nothing installed."; exit 5 }
Move-Item -LiteralPath $tmp -Destination $dest -Force
Say "Saved and verified: $dest"
exit 0
