param([string]$Link, [string]$Target, [string]$Arguments = '', [string]$Icon = '', [string]$WorkDir = '')
$d = Split-Path -Parent $Link
if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($Link)
$s.TargetPath = $Target
$s.Arguments = $Arguments
if ($WorkDir) { $s.WorkingDirectory = $WorkDir }
if ($Icon) { $s.IconLocation = $Icon }
$s.Save()
