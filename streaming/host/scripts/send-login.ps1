# Types `/login <password>` into the Minecraft game window.
# The password comes ONLY from the ORZMC_LOGIN_PASSWORD environment variable, never from argv,
# so it does not appear in the process list. Nothing is written to stdout except "keys-sent".
param()
$ErrorActionPreference = 'Stop'

$pw = $env:ORZMC_LOGIN_PASSWORD
if ([string]::IsNullOrEmpty($pw)) {
  [Console]::Error.WriteLine('ORZMC_LOGIN_PASSWORD is empty')
  exit 2
}
if ($pw -match "[`r`n]") {
  [Console]::Error.WriteLine('login password must not contain line breaks')
  exit 2
}
$env:ORZMC_LOGIN_PASSWORD = ''

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class OrzSendInput {
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Explicit)]
  struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  public static uint Key(ushort vk, ushort scan, bool down) {
    INPUT[] inputs = new INPUT[1];
    inputs[0].type = 1;
    inputs[0].u.ki.wVk = vk;
    inputs[0].u.ki.wScan = scan;
    inputs[0].u.ki.dwFlags = (uint)(down ? 0 : 2);
    return SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static uint Char(char c) {
    INPUT[] inputs = new INPUT[2];
    inputs[0].type = 1;
    inputs[0].u.ki.wVk = 0;
    inputs[0].u.ki.wScan = (ushort)c;
    inputs[0].u.ki.dwFlags = 4;
    inputs[1] = inputs[0];
    inputs[1].u.ki.dwFlags = 4 | 2;
    return SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@

$proc = Get-Process java -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowTitle -like 'Minecraft*' } |
  Select-Object -First 1
if (-not $proc) {
  [Console]::Error.WriteLine('Minecraft window not found')
  exit 3
}
$handle = $proc.MainWindowHandle
if ($handle -eq [IntPtr]::Zero) {
  [Console]::Error.WriteLine('Minecraft window has no handle')
  exit 3
}

[void][OrzSendInput]::ShowWindow($handle, 9)
Start-Sleep -Milliseconds 200
[void][OrzSendInput]::SetForegroundWindow($handle)
try {
  $shell = New-Object -ComObject WScript.Shell
  [void]$shell.AppActivate($proc.Id)
} catch { }
Start-Sleep -Milliseconds 300

# 't' opens the chat input; then send the command as Unicode characters and press Enter.
[void][OrzSendInput]::Key(0x54, 0x14, $true)
[void][OrzSendInput]::Key(0x54, 0x14, $false)
Start-Sleep -Milliseconds 250

$text = '/login ' + $pw
$pw = ''
foreach ($ch in $text.ToCharArray()) {
  [void][OrzSendInput]::Char($ch)
  Start-Sleep -Milliseconds 3
}
Start-Sleep -Milliseconds 120
[void][OrzSendInput]::Key(0x0D, 0x1C, $true)
[void][OrzSendInput]::Key(0x0D, 0x1C, $false)

Write-Output 'keys-sent'
