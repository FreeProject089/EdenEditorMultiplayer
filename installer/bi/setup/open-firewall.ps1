# Windows Firewall rule so other PCs can reach your EEM server: inbound TCP 8090, Private and Domain networks
# only, for EEM.exe (and eem-server.exe when installed). Needs administrator rights and asks first.
#   open-firewall.cmd [-Remove] [-Yes] [-DryRun]
param([switch]$Remove, [switch]$Yes, [switch]$DryRun, [string]$InstallDir = '')
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$names = @('EEM.exe', 'eem-server.exe') | Where-Object { Test-Path -LiteralPath (Join-Path $InstallDir $_) }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($Remove) { $what = 'Remove the Windows Firewall rules named "EEM server TCP 8090".' }
else { $what = 'Add Windows Firewall rule(s) "EEM server TCP 8090": inbound TCP 8090, Private and Domain networks, for: ' + ($names -join ', ') + '.' }
Write-Host $what
if ($DryRun) { Write-Host '(dry run: nothing changed)'; exit 0 }
if (-not $Yes) { $a = Read-Host 'Continue? [y/N]'; if ($a -notmatch '^(y|o)') { Write-Host 'Cancelled.'; exit 0 } }
if (-not $admin) {
  Write-Host 'Administrator rights are needed: Windows will ask.'
  $arg = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-Yes', '-InstallDir', ('"' + $InstallDir + '"'))
  if ($Remove) { $arg += '-Remove' }
  try { $p = Start-Process powershell -Verb RunAs -ArgumentList $arg -Wait -PassThru; exit $p.ExitCode } catch { Write-Host 'Not elevated: nothing changed.'; exit 4 }
}
Get-NetFirewallRule -DisplayName 'EEM server TCP 8090' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if (-not $Remove) {
  foreach ($n in $names) {
    New-NetFirewallRule -DisplayName 'EEM server TCP 8090' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8090 -Profile Private, Domain -Program (Join-Path $InstallDir $n) | Out-Null
    Write-Host "Rule added for $n"
  }
} else { Write-Host 'Rules removed.' }
exit 0
