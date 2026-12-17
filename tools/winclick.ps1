# Click a point of a running game window and/or send it keys, by hand (nothing in the build calls this).
#   powershell -ExecutionPolicy Bypass -File tools\winclick.ps1 [-ProcessName arma3_x64] [-RX x -RY y] [-Keys "{ENTER}"] [-PostDelayMs ms]
# Without -RX it only brings the window to the front and prints its rectangle (to find coordinates for wincap.ps1 shots).
param(
  [string]$ProcessName = "arma3_x64",
  [int]$RX = -1,          # click X relative to the window rect (0..width)
  [int]$RY = -1,          # click Y relative to the window rect
  [string]$Keys = "",     # keys to send after the click, e.g. "{ENTER}" or "dd"
  [int]$PostDelayMs = 0
)
$proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc) { Write-Output "process '$ProcessName' not running"; exit 1 }
$proc.Refresh()
$h = $proc.MainWindowHandle
if ($h -eq 0) { Write-Output "no main window"; exit 1 }

$sig = @"
using System;
using System.Runtime.InteropServices;
public class Inp {
  // Load-bearing: PowerShell is DPI-unaware by default, so GetWindowRect
  // returns VIRTUALISED coordinates while SetCursorPos expects PHYSICAL ones.
  // On a scaled/multi-monitor desktop the two disagree, and every click lands
  // at the wrong place (this is what kept opening Bootcamp instead of Eden).
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public const uint LEFTDOWN = 0x02, LEFTUP = 0x04;
  public static string Click(IntPtr h, int rx, int ry) {
    SetProcessDPIAware();
    RECT r; GetWindowRect(h, out r);
    int ax = r.Left + rx, ay = r.Top + ry;
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(400);
    SetCursorPos(ax, ay);
    System.Threading.Thread.Sleep(250);
    mouse_event(LEFTDOWN, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(80);
    mouse_event(LEFTUP, 0, 0, 0, IntPtr.Zero);
    return "clicked abs(" + ax + "," + ay + ") win(" + r.Left + "," + r.Top + " " + (r.Right - r.Left) + "x" + (r.Bottom - r.Top) + ")";
  }
  public static string Rect(IntPtr h) {
    SetProcessDPIAware();
    RECT r; GetWindowRect(h, out r);
    return r.Left + "," + r.Top + " " + (r.Right - r.Left) + "x" + (r.Bottom - r.Top);
  }
  public static void Key(string ks) {
    SetProcessDPIAware();
    // Named keys, because a letter like "r" is VK_R and NOT the right arrow.
    if (ks.StartsWith("{") && ks.EndsWith("}")) {
      string n = ks.Substring(1, ks.Length - 2).ToUpperInvariant();
      byte vk = 0;
      if (n == "RIGHT") vk = 0x27;
      else if (n == "LEFT") vk = 0x25;
      else if (n == "UP") vk = 0x26;
      else if (n == "DOWN") vk = 0x28;
      else if (n == "ENTER") vk = 0x0D;
      else if (n == "ESC" || n == "ESCAPE") vk = 0x1B;
      else if (n == "SPACE") vk = 0x20;
      else if (n == "TAB") vk = 0x09;
      if (vk == 0) return;
      keybd_event(vk, 0, 0, IntPtr.Zero);
      System.Threading.Thread.Sleep(80);
      keybd_event(vk, 0, 2, IntPtr.Zero);
      return;
    }
    for (int i = 0; i < ks.Length; i++) {
      char c = ks[i];
      if (c == ' ') continue;
      byte vk = (byte)System.Char.ToUpperInvariant(c);
      keybd_event(vk, 0, 0, IntPtr.Zero);
      System.Threading.Thread.Sleep(60);
      keybd_event(vk, 0, 2, IntPtr.Zero);
      System.Threading.Thread.Sleep(120);
    }
  }
}
"@
if (-not ("Inp" -as [type])) { Add-Type -TypeDefinition $sig -ReferencedAssemblies System.Runtime.InteropServices }

[void][Inp]::ShowWindow($h, 9)
Start-Sleep -Milliseconds 300
if ($RX -ge 0) { Write-Output ([Inp]::Click($h, $RX, $RY)) } else { [void][Inp]::SetForegroundWindow($h); Write-Output ("focused only; rect=" + [Inp]::Rect($h)) }
if ($Keys -ne "") { Start-Sleep -Milliseconds 500; [Inp]::Key($Keys); Write-Output "keys sent: $Keys" }
if ($PostDelayMs -gt 0) { Start-Sleep -Milliseconds $PostDelayMs }
