param(
  [string]$ProcessName = "arma3_x64",
  [string]$Out = "shot.png",
  [switch]$NoFocus
)
Add-Type -AssemblyName System.Drawing

$proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc) { Write-Output "process '$ProcessName' not running"; exit 1 }
$proc.Refresh()
$h = $proc.MainWindowHandle
if ($h -eq 0) { Write-Output "no main window yet (pid $($proc.Id))"; exit 1 }
Write-Output "pid=$($proc.Id) hwnd=$h title='$($proc.MainWindowTitle)'"

$sig = @"
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public class Cap {
  // DPI-unaware PowerShell gets virtualised coordinates from GetWindowRect,
  // which would crop the capture to the wrong region. See tools/winclick.ps1.
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

  // PW_RENDERFULLCONTENT (2) asks DWM to composite the full window, which is
  // what makes DirectX/GL surfaces visible; plain BitBlt of the screen shows
  // white for accelerated windows.
  public static string Shot(IntPtr h, string outPath) {
    SetProcessDPIAware();
    RECT r; GetWindowRect(h, out r);
    int w = r.Right - r.Left, ht = r.Bottom - r.Top;
    if (w <= 0 || ht <= 0) return "degenerate rect " + w + "x" + ht;
    using (Bitmap bmp = new Bitmap(w, ht))
    using (Graphics g = Graphics.FromImage(bmp)) {
      IntPtr hdc = g.GetHdc();
      bool ok = PrintWindow(h, hdc, 2);
      g.ReleaseHdc(hdc);
      if (!ok) {
        ok = PrintWindow(h, hdc, 0);
        g.ReleaseHdc(hdc);
        if (!ok) return "PrintWindow failed";
      }
      bmp.Save(outPath, System.Drawing.Imaging.ImageFormat.Png);
    }
    return w + "x" + ht;
  }
}
"@
if (-not ("Cap" -as [type])) { Add-Type -TypeDefinition $sig -ReferencedAssemblies System.Drawing }

if (-not $NoFocus) {
  [void][Cap]::ShowWindow($h, 9)
  [void][Cap]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 900
}
$res = [Cap]::Shot($h, (Join-Path (Get-Location) $Out))
Write-Output "PrintWindow -> $res ; saved $Out"
