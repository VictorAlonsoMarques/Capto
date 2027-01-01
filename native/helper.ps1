# Ayudante nativo de Capto. Proceso persistente que recibe peticiones JSON por stdin (una por línea)
# y responde una línea JSON por stdout: {"id":N,"ok":true,"data":...}
#   windows  -> ventanas visibles en orden Z (píxeles físicos), para resaltarlas al capturar
#   ocr      -> reconocimiento de texto con el motor OCR de Windows (sin internet, sin instalar nada)
#   info     -> idiomas OCR disponibles y tamaño máximo de imagen
#   grab     -> captura de un rectángulo de pantalla (GDI). Los píxeles RGBA van en binario por stdout:
#               una línea "#BIN <id> <bytes>" + los datos, y después la respuesta JSON normal
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.IO;
using System.Runtime.InteropServices;

public static class CaptoWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmRect(IntPtr h, int a, out RECT r, int s);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmInt(IntPtr h, int a, out int v, int s);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BMI bmi, uint usage, out IntPtr bits, IntPtr sec, uint off);
  [StructLayout(LayoutKind.Sequential)] public struct BMI { public int size, w, h; public short planes, bpp; public int comp, sizeImg, xp, yp, clr, imp; }
  static Stream raw;
  static byte[] buf = new byte[0];

  // Captura con GDI (como ShareX): ~50 ms por monitor frente a ~500 ms de desktopCapturer
  public static string Grab(int id, int x, int y, int w, int h) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    IntPtr scr = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(scr);
    var bmi = new BMI(); bmi.size = 40; bmi.w = w; bmi.h = -h; bmi.planes = 1; bmi.bpp = 32;
    IntPtr bits;
    IntPtr hb = CreateDIBSection(scr, ref bmi, 0, out bits, IntPtr.Zero, 0);
    IntPtr old = SelectObject(mem, hb);
    BitBlt(mem, 0, 0, w, h, scr, x, y, 0x00CC0020 | 0x40000000);
    int n = w * h * 4;
    if (buf.Length != n) buf = new byte[n];
    Marshal.Copy(bits, buf, 0, n);
    SelectObject(mem, old); DeleteObject(hb); DeleteDC(mem); ReleaseDC(IntPtr.Zero, scr);
    for (int i = 0; i < n; i += 4) { byte b = buf[i]; buf[i] = buf[i + 2]; buf[i + 2] = b; buf[i + 3] = 255; } // BGRA -> RGBA opaco
    if (raw == null) raw = Console.OpenStandardOutput();
    var head = Encoding.ASCII.GetBytes("#BIN " + id + " " + n + "\n");
    raw.Write(head, 0, head.Length); raw.Write(buf, 0, n); raw.Flush();
    return "{\"w\":" + w + ",\"h\":" + h + "}";
  }

  public static string Esc(string s) {
    if (s == null) return "\"\"";
    var sb = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"') sb.Append("\\\"");
      else if (c == '\\') sb.Append("\\\\");
      else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.Append('"').ToString();
  }

  public static string List(int[] skip) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); // per-monitor v2: coordenadas físicas reales
    var sb = new StringBuilder("[");
    bool first = true;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int cloaked;
      if (DwmInt(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(skip, (int)pid) >= 0) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x20) != 0 && (ex & 0x80000) != 0) return true; // capas transparentes al ratón (overlays)
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      string cls = c.ToString();
      if (cls == "Progman" || cls == "WorkerW") return true;
      RECT r;
      if (DwmRect(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
      if (r.R - r.L < 12 || r.B - r.T < 12) return true;
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      if (!first) sb.Append(',');
      first = false;
      sb.Append("{\"x\":").Append(r.L).Append(",\"y\":").Append(r.T)
        .Append(",\"w\":").Append(r.R - r.L).Append(",\"h\":").Append(r.B - r.T)
        .Append(",\"t\":").Append(Esc(t.ToString())).Append('}');
      return true;
    }, IntPtr.Zero);
    return sb.Append(']').ToString();
  }
}
"@

# --- OCR de Windows (WinRT) ---
$script:ocrReady = $false
function Initialize-Ocr {
  if ($script:ocrReady) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
  $script:asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $script:engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  $script:ocrReady = $true
}
function Wait-Op($op, [Type]$type) {
  $t = $script:asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $t.Wait(-1)
  $t.Result
}
function Invoke-Ocr([string]$path) {
  Initialize-Ocr
  if ($null -eq $script:engine) { throw 'No hay ningun idioma de OCR instalado en Windows' }
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $dec = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Wait-Op ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Wait-Op ($script:engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  } finally { $stream.Dispose() }
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($ln in $res.Lines) {
    $ws = New-Object System.Collections.Generic.List[string]
    foreach ($w in $ln.Words) {
      $b = $w.BoundingRect
      $ws.Add('{"t":' + [CaptoWin]::Esc($w.Text) + ',"x":' + [int]$b.X + ',"y":' + [int]$b.Y + ',"w":' + [int]$b.Width + ',"h":' + [int]$b.Height + '}')
    }
    $lines.Add('{"text":' + [CaptoWin]::Esc($ln.Text) + ',"words":[' + ($ws -join ',') + ']}')
  }
  '{"lines":[' + ($lines -join ',') + ']}'
}
function Get-Info {
  Initialize-Ocr
  $langs = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { [CaptoWin]::Esc($_.LanguageTag) })
  '{"max":' + [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension + ',"langs":[' + ($langs -join ',') + '],"ocr":' + ($(if ($script:engine) { 'true' } else { 'false' })) + '}'
}

[Console]::Out.WriteLine('{"id":0,"ok":true,"data":"ready"}'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = 0
  try {
    $req = $line | ConvertFrom-Json
    $id = [int]$req.id
    switch ($req.cmd) {
      'windows' { $data = [CaptoWin]::List([int[]]@($req.args.skip)) }
      'ocr' { $data = Invoke-Ocr ([string]$req.args.path) }
      'info' { $data = Get-Info }
      'grab' { $a = $req.args; $data = [CaptoWin]::Grab($id, [int]$a.x, [int]$a.y, [int]$a.w, [int]$a.h) }
      default { throw "Comando desconocido: $($req.cmd)" }
    }
    $out = '{"id":' + $id + ',"ok":true,"data":' + $data + '}'
  } catch {
    $out = '{"id":' + $id + ',"ok":false,"error":' + [CaptoWin]::Esc($_.Exception.GetBaseException().Message) + '}'
  }
  [Console]::Out.WriteLine($out); [Console]::Out.Flush()
}
