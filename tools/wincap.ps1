param(
  [string]$ProcessName = "arma3_x64",
  [string]$Out = "shot.png",
  # Accepted and ignored: the capture always brings the window to the front (see below).
  [switch]$NoFocus,
  # Leave the window pinned above others. Used when several captures follow.
  [switch]$KeepTopmost
)
# Screenshot of a running game window, by hand (nothing in the build calls this).
#   powershell -ExecutionPolicy Bypass -File tools\wincap.ps1 [-ProcessName arma3_x64] [-Out shot.png] [-KeepTopmost]
#
# PrintWindow() returns a blank bitmap for the Arma window (DirectX surface), or
# throws NotSupportedException and writes no file. CopyFromScreen grabs the real
# pixels instead, which also means we see whatever is actually on top -- so the
# window is brought to the foreground first.
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  // Windows refuses SetForegroundWindow when the caller does not own the
  // current foreground window (the "foreground lock"). The reliable way around
  // it is a temporary TOPMOST pass, which does not need the lock.
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
}
"@

$p = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $p) { Write-Output "process '$ProcessName' not running"; exit 1 }
$h = $p.MainWindowHandle
if ($h -eq 0) { Write-Output "no main window (pid $($p.Id))"; exit 1 }

# SW_RESTORE, then TOPMOST, then back to normal: the TOPMOST pass is what makes
# SetForegroundWindow succeed on a locked foreground.
[void][W]::ShowWindow($h, 9)
Start-Sleep -Milliseconds 300
$TOPMOST = [IntPtr](-1)
$NOTOPMOST = [IntPtr](-2)
$SWP_NOMOVE = 0x0001
$SWP_NOSIZE = 0x0002
$SWP_SHOWWINDOW = 0x0040
[void][W]::SetWindowPos($h, $TOPMOST, 0, 0, 0, 0, $SWP_NOMOVE -bor $SWP_NOSIZE -bor $SWP_SHOWWINDOW)
Start-Sleep -Milliseconds 400
[void][W]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 700

$r = New-Object W+R
if (-not [W]::GetWindowRect($h, [ref]$r)) { Write-Output "GetWindowRect failed"; exit 1 }
$w = $r.Rt - $r.L; $ht = $r.B - $r.T
if ($w -le 0 -or $ht -le 0) { Write-Output "bad rect ${w}x${ht}"; exit 1 }

$bmp = New-Object System.Drawing.Bitmap $w, $ht
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.L, $r.T, 0, 0, (New-Object System.Drawing.Size $w, $ht))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "captured ${w}x${ht} at ($($r.L),$($r.T)) -> $Out"

if ($KeepTopmost) { return }
# Drop the TOPMOST flag again so the window does not stay pinned above
# everything for the rest of the session.
[void][W]::SetWindowPos($h, $NOTOPMOST, 0, 0, 0, 0, $SWP_NOMOVE -bor $SWP_NOSIZE)
Write-Output "topmost cleared"
