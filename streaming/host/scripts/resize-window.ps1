param(
  [Parameter(Mandatory=$true)][string]$Title,
  [int]$Width = 1920,
  [int]$Height = 1080
)
# Resize a window so its *client area* is exactly Width x Height. Minecraft remembers a small
# window (854x480 here) and ignores options.txt overrideWidth, so an unattended host must set it.
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class OrzMcWin {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
$p = Get-Process java -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowTitle -like "*$Title*" -and $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1
if (-not $p) { Write-Output "no-window"; exit 1 }
[void][OrzMcWin]::ShowWindow($p.MainWindowHandle, 9)   # SW_RESTORE
Start-Sleep -Milliseconds 300
$wr = New-Object OrzMcWin+RECT
$cr = New-Object OrzMcWin+RECT
[void][OrzMcWin]::GetWindowRect($p.MainWindowHandle, [ref]$wr)
[void][OrzMcWin]::GetClientRect($p.MainWindowHandle, [ref]$cr)
$frameW = ($wr.Right - $wr.Left) - ($cr.Right - $cr.Left)
$frameH = ($wr.Bottom - $wr.Top) - ($cr.Bottom - $cr.Top)
[void][OrzMcWin]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 0, 0, $Width + $frameW, $Height + $frameH, 0x0040)
Start-Sleep -Milliseconds 800
[void][OrzMcWin]::GetClientRect($p.MainWindowHandle, [ref]$cr)
Write-Output ("client=" + ($cr.Right - $cr.Left) + "x" + ($cr.Bottom - $cr.Top))
