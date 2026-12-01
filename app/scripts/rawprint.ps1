# Husada Mart - kirim data mentah (ESC/POS) langsung ke printer Windows, tanpa dialog.
#
# Mode 1 (sekali jalan, cadangan):
#   powershell -File rawprint.ps1 -Printer "<nama>" -DataFile "<file>" [-DocName "<judul>"]
#
# Mode 2 (worker, dipakai server agar cetak instan):
#   powershell -File rawprint.ps1 -Worker
#   Kelas C# dikompilasi SEKALI saat start, lalu perintah dibaca per baris dari stdin:
#     "<id> ping"
#     "<id> info"                                     -> printer default + daftar printer
#     "<id> print <b64 printer> <b64 doc> <b64 data>"  (b64 = Base64 UTF-8 / data mentah)
#   Jawaban per baris di stdout:  "<id> OK <b64 utf8>"  atau  "<id> ERR <b64 utf8>"
#   Saat siap ditulis "READY". Worker berhenti saat stdin ditutup (server mati).
#   Semua teks lewat Base64 -> tidak ada masalah encoding / karakter khusus / injeksi.
param(
  [string]$Printer,
  [string]$DataFile,
  [string]$DocName = 'Struk Husada Mart',
  [switch]$Worker
)
$ErrorActionPreference = 'Stop'
$code = @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class HusadaRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PRINTER_INFO_4 {
    [MarshalAs(UnmanagedType.LPWStr)] public string pPrinterName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pServerName;
    public uint Attributes;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr h, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] buf, int count, out int written);
  [DllImport("winspool.drv", EntryPoint = "GetDefaultPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool GetDefaultPrinter(StringBuilder buf, ref int size);
  [DllImport("winspool.drv", EntryPoint = "EnumPrintersW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool EnumPrinters(uint flags, string name, uint level, IntPtr buf, uint cb, out uint needed, out uint returned);

  public static string Send(string printer, byte[] data, string doc) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "Printer tidak ditemukan / tidak bisa dibuka (kode " + Marshal.GetLastWin32Error() + ")";
    try {
      DOCINFO di = new DOCINFO(); di.pDocName = doc; di.pDataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) return "Printer menolak data (kode " + Marshal.GetLastWin32Error() + ")";
      try {
        StartPagePrinter(h);
        int written;
        bool ok = WritePrinter(h, data, data.Length, out written);
        EndPagePrinter(h);
        if (!ok || written != data.Length) return "Gagal mengirim data ke printer (kode " + Marshal.GetLastWin32Error() + ")";
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
    return "OK";
  }

  /// Nama printer default Windows ("" jika tidak ada).
  public static string DefaultPrinter() {
    int size = 0;
    GetDefaultPrinter(null, ref size);
    if (size <= 0) return "";
    StringBuilder sb = new StringBuilder(size + 1);
    if (!GetDefaultPrinter(sb, ref size)) return "";
    return sb.ToString();
  }

  /// Daftar printer lokal + koneksi (sama dengan yang tampil di Windows).
  public static string[] Printers() {
    const uint FLAGS = 2 | 4; // PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS
    uint needed, returned;
    EnumPrinters(FLAGS, null, 4, IntPtr.Zero, 0, out needed, out returned);
    List<string> list = new List<string>();
    if (needed == 0) return list.ToArray();
    IntPtr buf = Marshal.AllocHGlobal((int)needed);
    try {
      if (!EnumPrinters(FLAGS, null, 4, buf, needed, out needed, out returned)) return list.ToArray();
      int sz = Marshal.SizeOf(typeof(PRINTER_INFO_4));
      for (int i = 0; i < returned; i++) {
        PRINTER_INFO_4 pi = (PRINTER_INFO_4)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + i * sz), typeof(PRINTER_INFO_4));
        if (!String.IsNullOrEmpty(pi.pPrinterName)) list.Add(pi.pPrinterName);
      }
    } finally { Marshal.FreeHGlobal(buf); }
    list.Sort(StringComparer.OrdinalIgnoreCase);
    return list.ToArray();
  }

  static string B64(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s == null ? "" : s)); }
  static string Un64(string s) { return Encoding.UTF8.GetString(Convert.FromBase64String(s)); }

  /// Satu perintah worker -> satu baris jawaban.
  public static string Handle(string line) {
    string[] p = line.Trim().Split(' ');
    string id = p[0];
    try {
      string cmd = p.Length > 1 ? p[1] : "";
      if (cmd == "ping") return id + " OK " + B64("pong");
      if (cmd == "info") return id + " OK " + B64(DefaultPrinter() + "\n" + String.Join("\n", Printers()));
      if (cmd == "print" && p.Length >= 5) {
        string res = Send(Un64(p[2]), Convert.FromBase64String(p[4]), Un64(p[3]));
        return id + (res == "OK" ? " OK " : " ERR ") + B64(res);
      }
      return id + " ERR " + B64("Perintah tidak dikenal");
    } catch (Exception e) {
      return id + " ERR " + B64("Error: " + e.Message);
    }
  }
}
"@
try {
  if (-not ('HusadaRawPrinter' -as [type])) { Add-Type -TypeDefinition $code -Language CSharp }
} catch {
  Write-Output ("Error: " + $_.Exception.Message)
  exit 3
}

if ($Worker) {
  $in = [Console]::In
  $out = [Console]::Out
  $out.WriteLine('READY'); $out.Flush()
  while ($true) {
    $line = $in.ReadLine()
    if ($line -eq $null) { break }
    if ($line.Trim().Length -eq 0) { continue }
    $out.WriteLine([HusadaRawPrinter]::Handle($line)); $out.Flush()
  }
  exit 0
}

if (-not $Printer -or -not $DataFile) {
  Write-Output 'Error: parameter -Printer dan -DataFile wajib diisi'
  exit 1
}
try {
  $bytes = [IO.File]::ReadAllBytes($DataFile)
  $res = [HusadaRawPrinter]::Send($Printer, $bytes, $DocName)
  Write-Output $res
  if ($res -ne 'OK') { exit 2 }
} catch {
  Write-Output ("Error: " + $_.Exception.Message)
  exit 3
}
