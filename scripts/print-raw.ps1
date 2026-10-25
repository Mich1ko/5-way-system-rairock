param([string]$PrinterName = 'Officom Receipt USB')
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class ReceiptSpooler {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public class DocInfo { public string name="RaiRock receipt"; public string output=null; public string type="RAW"; }
  [DllImport("winspool.drv", EntryPoint="OpenPrinterW", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", EntryPoint="StartDocPrinterW", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern int StartDocPrinter(IntPtr handle, int level, [In] DocInfo info);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
  [DllImport("winspool.drv")] public static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv")] public static extern bool ClosePrinter(IntPtr handle);
}
'@
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$handle = [IntPtr]::Zero
if (![ReceiptSpooler]::OpenPrinter($PrinterName, [ref]$handle, [IntPtr]::Zero)) { throw "Cannot open printer: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
$job = 0
try {
  $job = [ReceiptSpooler]::StartDocPrinter($handle, 1, (New-Object ReceiptSpooler+DocInfo))
  if (!$job) { throw "Cannot start print job: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  $written = 0
  if (![ReceiptSpooler]::WritePrinter($handle, $bytes, $bytes.Length, [ref]$written) -or $written -ne $bytes.Length) { throw 'Incomplete print write' }
  if (![ReceiptSpooler]::EndDocPrinter($handle)) { throw 'Cannot finish print job' }
  $job = 0
  Write-Output 'Receipt submitted to Windows spooler.'
} finally {
  if ($job) { [void][ReceiptSpooler]::EndDocPrinter($handle) }
  [void][ReceiptSpooler]::ClosePrinter($handle)
}
