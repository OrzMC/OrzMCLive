# Prints the Minecraft client-area size ("WxH") whenever it changes, one line per change.
# The host uses this to restart the capture input at the new window size (same broadcast/session)
# because gdigrab keeps its initial capture buffer size after a window resize.
param([int]$IntervalMs = 500)
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class OrzWatchWindow {
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
$last = ''
while ($true) {
  $p = Get-Process java -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowTitle -like 'Minecraft*' -and $_.MainWindowHandle -ne 0 } |
    Select-Object -First 1
  $val = 'none'
  if ($p) {
    $r = New-Object OrzWatchWindow+RECT
    if ([OrzWatchWindow]::GetClientRect($p.MainWindowHandle, [ref]$r)) {
      $w = $r.Right - $r.Left
      $h = $r.Bottom - $r.Top
      if ($w -gt 0 -and $h -gt 0) { $val = "${w}x${h}" }
    }
  }
  if ($val -ne $last) {
    $last = $val
    Write-Output $val
    [Console]::Out.Flush()
  }
  Start-Sleep -Milliseconds $IntervalMs
}
