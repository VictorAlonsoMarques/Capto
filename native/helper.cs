// Ayudante nativo de Capto (sustituye a helper.ps1: misma interfaz, ~10 veces menos memoria).
// Recibe peticiones JSON por stdin (una por línea) y responde una línea JSON por stdout:
//   {"id":N,"ok":true,"data":...}
//   windows -> ventanas visibles en orden Z (píxeles físicos), para resaltarlas al capturar
//   grab    -> captura GDI de un rectángulo; los píxeles RGBA van en binario tras «#BIN <id> <bytes>»
//   ocr     -> reconocimiento de texto con el motor OCR de Windows (se carga solo la primera vez)
//   scroll  -> captura con desplazamiento (scroll.cs); los píxeles van en BGRA. scrollstop la termina antes
//   monitors -> monitores conectados (píxeles físicos exactos)
//   info    -> idiomas OCR disponibles y tamaño máximo de imagen
// Compilar: node native/build-helper.js
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

static class Program
{
    static Stream raw;
    static readonly object outLock = new object();
    static byte[] buf = new byte[0];
    static Timer idle;

    [STAThread]
    static void Main()
    {
        Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); // per-monitor v2: coordenadas físicas reales
        raw = Console.OpenStandardOutput();
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        // tras unos segundos sin trabajo se suelta el búfer de captura y se recorta la memoria
        idle = new Timer(_ => { lock (outLock) { buf = new byte[0]; } GC.Collect(); GC.WaitForPendingFinalizers(); Native.TrimMemory(); }, null, Timeout.Infinite, Timeout.Infinite);
        Write("{\"id\":0,\"ok\":true,\"data\":\"ready\"}");
        Native.TrimMemory();
        string line;
        while ((line = input.ReadLine()) != null)
        {
            if (line.Trim().Length == 0) continue;
            int id = 0;
            try
            {
                var req = js.Deserialize<Dictionary<string, object>>(line);
                id = Convert.ToInt32(req["id"]);
                var cmd = (string)req["cmd"];
                var args = req.ContainsKey("args") ? req["args"] as Dictionary<string, object> : null;
                // el OCR puede tardar segundos: va en otro hilo para que nunca haga esperar a una captura
                if (cmd == "ocr" || cmd == "info")
                {
                    int rid = id; string file = cmd == "ocr" ? (string)args["path"] : null;
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try { string r; lock (ocrLock) { r = file != null ? Ocr.Run(file) : Ocr.Info(); } Write("{\"id\":" + rid + ",\"ok\":true,\"data\":" + r + "}"); }
                        catch (Exception e) { Fail(rid, e); }
                    });
                    idle.Change(8000, Timeout.Infinite);
                    continue;
                }
                // la captura con desplazamiento dura segundos: en otro hilo, para poder pararla y seguir atendiendo
                if (cmd == "scroll")
                {
                    int rid = id, sx = Int(args, "x"), sy = Int(args, "y"), sw = Int(args, "w"), sh = Int(args, "h"), mr = Int(args, "max"), px = Int(args, "cx"), py = Int(args, "cy"); bool top = Convert.ToBoolean(args["top"]);
                    if (sw < 40 || sh < 60) throw new Exception("La zona es demasiado pequeña para desplazarla");
                    var th = new Thread(delegate ()
                    {
                        try { string r = Scroll.Run(rid, sx, sy, sw, sh, top, mr, px, py); Write("{\"id\":" + rid + ",\"ok\":true,\"data\":" + r + "}"); }
                        catch (Exception e) { Fail(rid, e); }
                        idle.Change(1500, Timeout.Infinite);
                    });
                    th.IsBackground = true; th.Start();
                    continue;
                }
                string data;
                switch (cmd)
                {
                    case "windows": data = WindowList.List(Skip(args)); break;
                    case "grab": data = Grab(id, Int(args, "x"), Int(args, "y"), Int(args, "w"), Int(args, "h")); break;
                    case "scrollstop": Scroll.Stop(); data = "true"; break;
                    case "monitors": data = Monitors.List(); break;
                    case "trim": data = Native.TrimProcesses(Pids(args)).ToString(); break;
                    case "hotkeys": data = Hotkeys.Set(args == null || !args.ContainsKey("list") ? null : args["list"] as System.Collections.ArrayList); break;
                    default: throw new Exception("Comando desconocido: " + cmd);
                }
                Write("{\"id\":" + id + ",\"ok\":true,\"data\":" + data + "}");
            }
            catch (Exception e)
            {
                Fail(id, e);
            }
            idle.Change(8000, Timeout.Infinite);
        }
    }

    static readonly object ocrLock = new object();
    static void Fail(int id, Exception e) { Write("{\"id\":" + id + ",\"ok\":false,\"error\":" + Json.Str(e.GetBaseException().Message) + "}"); }
    static int Int(Dictionary<string, object> a, string k) { return Convert.ToInt32(a[k]); }
    static int[] Pids(Dictionary<string, object> a)
    {
        var list = a != null && a.ContainsKey("pids") ? a["pids"] as System.Collections.ArrayList : null;
        if (list == null) return new int[0];
        var r = new int[list.Count];
        for (int i = 0; i < r.Length; i++) r[i] = Convert.ToInt32(list[i]);
        return r;
    }
    static int[] Skip(Dictionary<string, object> a)
    {
        if (a == null || !a.ContainsKey("skip") || a["skip"] == null) return new int[0];
        var list = a["skip"] as System.Collections.ArrayList;
        if (list == null) return new int[0];
        var r = new int[list.Count];
        for (int i = 0; i < r.Length; i++) r[i] = Convert.ToInt32(list[i]);
        return r;
    }

    internal static void Write(string s)
    {
        var b = Encoding.UTF8.GetBytes(s + "\n");
        lock (outLock) { raw.Write(b, 0, b.Length); raw.Flush(); }
    }

    // imagen grande fila a fila (BGRA), con el mismo formato binario que «grab»
    internal static void WriteRows(int id, int w, int h, Func<int, byte[]> row)
    {
        lock (outLock)
        {
            var head = Encoding.ASCII.GetBytes("#BIN " + id + " " + ((long)w * h * 4) + "\n");
            raw.Write(head, 0, head.Length);
            for (int y = 0; y < h; y++) raw.Write(row(y), 0, w * 4);
            raw.Flush();
        }
    }

    // Captura con GDI (como ShareX): ~50 ms por monitor
    static string Grab(int id, int x, int y, int w, int h)
    {
        if (w < 1 || h < 1) throw new Exception("Zona vacía");
        IntPtr scr = Native.GetDC(IntPtr.Zero), mem = Native.CreateCompatibleDC(scr);
        var bmi = new Native.BMI { size = 40, w = w, h = -h, planes = 1, bpp = 32 };
        IntPtr bits;
        IntPtr hb = Native.CreateDIBSection(scr, ref bmi, 0, out bits, IntPtr.Zero, 0);
        if (hb == IntPtr.Zero) { Native.DeleteDC(mem); Native.ReleaseDC(IntPtr.Zero, scr); throw new Exception("Windows no ha dado memoria para la captura"); }
        IntPtr old = Native.SelectObject(mem, hb);
        // si Windows rechaza la copia (sesión bloqueada, escritorio remoto cerrado…) hay que decirlo: si no, saldría una imagen negra
        if (!Native.BitBlt(mem, 0, 0, w, h, scr, x, y, 0x00CC0020 | 0x40000000))
        {
            int err = Marshal.GetLastWin32Error();
            Native.SelectObject(mem, old); Native.DeleteObject(hb); Native.DeleteDC(mem); Native.ReleaseDC(IntPtr.Zero, scr);
            throw new Exception("Windows no ha dejado copiar la pantalla (error " + err + ")");
        }
        int n = w * h * 4;
        lock (outLock)
        {
            if (buf.Length != n) buf = new byte[n];
            Marshal.Copy(bits, buf, 0, n);
            Native.SelectObject(mem, old); Native.DeleteObject(hb); Native.DeleteDC(mem); Native.ReleaseDC(IntPtr.Zero, scr);
            for (int i = 0; i < n; i += 4) { byte t = buf[i]; buf[i] = buf[i + 2]; buf[i + 2] = t; buf[i + 3] = 255; } // BGRA -> RGBA opaco
            var head = Encoding.ASCII.GetBytes("#BIN " + id + " " + n + "\n");
            raw.Write(head, 0, head.Length); raw.Write(buf, 0, n); raw.Flush();
        }
        return "{\"w\":" + w + ",\"h\":" + h + "}";
    }
}

// Atajos globales registrados directamente con Windows (RegisterHotKey).
// Electron fija los signos de puntuación a un teclado americano (p. ej. «>» a la tecla «.»), así que en un
// teclado español Ctrl+Mayús+> no se disparaba al pulsar la tecla «<». Aquí la tecla se resuelve con la
// disposición activa (VkKeyScanEx), igual que la ve el usuario.
static class Hotkeys
{
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint msg, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern short VkKeyScanEx(char c, IntPtr layout);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }

    const uint WM_HOTKEY = 0x0312, WM_APP = 0x8000;
    static Thread th;
    static uint tid;
    static readonly object gate = new object();
    static readonly Queue<Action> work = new Queue<Action>();
    static readonly Dictionary<int, string> ids = new Dictionary<int, string>();
    static int next = 1;

    static void Ensure()
    {
        if (th != null) return;
        var ready = new ManualResetEvent(false);
        th = new Thread(delegate ()
        {
            MSG m;
            PeekMessage(out m, IntPtr.Zero, 0, 0, 0); // crea la cola de mensajes del hilo
            tid = GetCurrentThreadId();
            ready.Set();
            while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0)
            {
                if (m.message == WM_HOTKEY)
                {
                    string id = null;
                    lock (gate) { ids.TryGetValue((int)m.wParam, out id); }
                    if (id != null) Program.Write("{\"event\":\"hotkey\",\"id\":" + Json.Str(id) + "}");
                }
                else if (m.message == WM_APP)
                {
                    Action a = null;
                    lock (gate) { if (work.Count > 0) a = work.Dequeue(); }
                    if (a != null) a();
                }
            }
        });
        th.IsBackground = true;
        th.Start();
        ready.WaitOne(3000);
    }

    static uint Resolve(string key, ref uint mods)
    {
        if (key == "IntlBackslash") return 0xE2; // la tecla «<» de los teclados ISO
        if (key.Length != 1) return 0;
        uint pid;
        uint thread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        short r = VkKeyScanEx(key[0], GetKeyboardLayout(thread));
        if (r == -1) return 0;
        int state = (r >> 8) & 0xFF;
        if ((state & 1) != 0) mods |= 4; // Mayús
        if ((state & 2) != 0) mods |= 2; // Ctrl
        if ((state & 4) != 0) mods |= 1; // Alt
        return (uint)(r & 0xFF);
    }

    // list: [{ id, key, ctrl, alt, shift }]; sustituye todos los atajos anteriores. Devuelve { id: true|false }
    public static string Set(System.Collections.ArrayList list)
    {
        Ensure();
        string json = "{}";
        var done = new ManualResetEvent(false);
        lock (gate)
        {
            work.Enqueue(delegate ()
            {
                var sb = new StringBuilder("{");
                try
                {
                    lock (gate)
                    {
                        foreach (var k in new List<int>(ids.Keys)) UnregisterHotKey(IntPtr.Zero, k);
                        ids.Clear();
                    }
                    bool first = true;
                    if (list != null)
                        foreach (object o in list)
                        {
                            var h = o as Dictionary<string, object>;
                            if (h == null) continue;
                            string id = (string)h["id"], key = (string)h["key"];
                            uint mods = 0x4000; // MOD_NOREPEAT
                            if (h.ContainsKey("ctrl") && Convert.ToBoolean(h["ctrl"])) mods |= 2;
                            if (h.ContainsKey("alt") && Convert.ToBoolean(h["alt"])) mods |= 1;
                            if (h.ContainsKey("shift") && Convert.ToBoolean(h["shift"])) mods |= 4;
                            uint vk = Resolve(key, ref mods);
                            bool ok = vk != 0 && RegisterHotKey(IntPtr.Zero, next, mods, vk);
                            if (ok) { lock (gate) { ids[next] = id; } next++; }
                            if (!first) sb.Append(',');
                            first = false;
                            sb.Append(Json.Str(id)).Append(':').Append(ok ? "true" : "false");
                        }
                }
                catch (Exception) { }
                json = sb.Append('}').ToString();
                done.Set();
            });
        }
        PostThreadMessage(tid, WM_APP, IntPtr.Zero, IntPtr.Zero);
        done.WaitOne(3000);
        return json;
    }
}

static class Json
{
    public static string Str(string s)
    {
        if (s == null) return "\"\"";
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"') sb.Append("\\\"");
            else if (c == '\\') sb.Append("\\\\");
            else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }
}

static class Monitors
{
    delegate bool MonProc(IntPtr m, IntPtr dc, ref RECT r, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonProc cb, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    public static string List()
    {
        var l = new List<string>();
        MonProc cb = delegate (IntPtr m, IntPtr dc, ref RECT r, IntPtr p)
        {
            l.Add("{\"x\":" + r.L + ",\"y\":" + r.T + ",\"w\":" + (r.R - r.L) + ",\"h\":" + (r.B - r.T) + "}");
            return true;
        };
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, cb, IntPtr.Zero);
        return "[" + string.Join(",", l) + "]";
    }
}

static class WindowList
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmRect(IntPtr h, int a, out RECT r, int s);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmInt(IntPtr h, int a, out int v, int s);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }

    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int size; public RECT mon, work; public uint flags; }
    static bool CoversMonitor(IntPtr h, RECT r)
    {
        var i = new MONITORINFO(); i.size = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref i)) return false;
        return r.L <= i.work.L && r.T <= i.work.T && r.R >= i.work.R && r.B >= i.work.B;
    }
    // página web dentro de la ventana (Chrome, Edge, Brave, apps web): la mayor de sus zonas de contenido
    static bool Page(IntPtr h, out RECT best)
    {
        RECT b = new RECT(); long area = 0;
        EnumChildWindows(h, delegate (IntPtr c, IntPtr l)
        {
            var s = new StringBuilder(64); GetClassName(c, s, 64);
            if (s.ToString() != "Chrome_RenderWidgetHostHWND" || !IsWindowVisible(c)) return true;
            RECT r; GetWindowRect(c, out r); long a = (long)(r.R - r.L) * (r.B - r.T);
            if (a > area) { area = a; b = r; }
            return true;
        }, IntPtr.Zero);
        best = b; return area > 40000;
    }

    public static string List(int[] skip)
    {
        var sb = new StringBuilder("[");
        bool first = true;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            int cloaked;
            if (DwmInt(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (Array.IndexOf(skip, (int)pid) >= 0) return true;
            int ex = GetWindowLong(h, -20);
            if ((ex & 0x20) != 0 && (ex & 0x80000) != 0) return true; // capas transparentes al ratón
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            string cls = c.ToString();
            if (cls == "Progman" || cls == "WorkerW") return true;
            RECT r;
            if (DwmRect(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
            if (r.R - r.L < 12 || r.B - r.T < 12) return true;
            // capas invisibles a pantalla completa de otros programas (paneles, islas, superposiciones de juegos): no aceptan
            // el foco y están encima de todo, así que se llevaban el clic y siempre se elegía la pantalla entera
            if ((ex & 0x08000000) != 0 && (ex & 0x8) != 0 && CoversMonitor(h, r)) return true;
            var t = new StringBuilder(256); GetWindowText(h, t, 256);
            if (!first) sb.Append(',');
            first = false;
            sb.Append("{\"x\":").Append(r.L).Append(",\"y\":").Append(r.T)
              .Append(",\"w\":").Append(r.R - r.L).Append(",\"h\":").Append(r.B - r.T)
              .Append(",\"t\":").Append(Json.Str(t.ToString()));
            RECT pg;
            if (Page(h, out pg)) sb.Append(",\"p\":[").Append(pg.L).Append(',').Append(pg.T).Append(',').Append(pg.R - pg.L).Append(',').Append(pg.B - pg.T).Append(']');
            sb.Append('}');
            return true;
        }, IntPtr.Zero);
        return sb.Append(']').ToString();
    }
}

// El motor OCR de Windows (WinRT) solo se carga la primera vez que hace falta
static class Ocr
{
    static Windows.Media.Ocr.OcrEngine engine;
    static bool ready;

    // operación asíncrona de WinRT -> resultado (espera bloqueante, el ayudante atiende de una en una)
    static T Wait<T>(Windows.Foundation.IAsyncOperation<T> op)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        while (op.Status == Windows.Foundation.AsyncStatus.Started)
        {
            if (sw.ElapsedMilliseconds > 30000) { op.Cancel(); throw new TimeoutException("El OCR ha tardado demasiado"); }
            Thread.Sleep(sw.ElapsedMilliseconds < 50 ? 1 : 5);
        }
        if (op.Status == Windows.Foundation.AsyncStatus.Error) throw Marshal.GetExceptionForHR(op.ErrorCode.HResult) ?? op.ErrorCode;
        if (op.Status == Windows.Foundation.AsyncStatus.Canceled) throw new OperationCanceledException();
        return op.GetResults();
    }

    static void Init()
    {
        if (ready) return;
        engine = Windows.Media.Ocr.OcrEngine.TryCreateFromUserProfileLanguages();
        ready = true;
    }

    public static string Info()
    {
        Init();
        var langs = new List<string>();
        foreach (var l in Windows.Media.Ocr.OcrEngine.AvailableRecognizerLanguages) langs.Add(Json.Str(l.LanguageTag));
        return "{\"max\":" + Windows.Media.Ocr.OcrEngine.MaxImageDimension + ",\"langs\":[" + string.Join(",", langs) + "],\"ocr\":" + (engine != null ? "true" : "false") + "}";
    }

    public static string Run(string path)
    {
        Init();
        if (engine == null) throw new Exception("No hay ningun idioma de OCR instalado en Windows");
        var file = Wait(Windows.Storage.StorageFile.GetFileFromPathAsync(path));
        Windows.Media.Ocr.OcrResult res;
        using (var stream = Wait(file.OpenAsync(Windows.Storage.FileAccessMode.Read)))
        {
            var dec = Wait(Windows.Graphics.Imaging.BitmapDecoder.CreateAsync(stream));
            using (var bmp = Wait(dec.GetSoftwareBitmapAsync()))
                res = Wait(engine.RecognizeAsync(bmp));
        }
        var lines = new List<string>();
        foreach (var ln in res.Lines)
        {
            var ws = new List<string>();
            foreach (var w in ln.Words)
            {
                var b = w.BoundingRect;
                ws.Add("{\"t\":" + Json.Str(w.Text) + ",\"x\":" + (int)Math.Round(b.X) + ",\"y\":" + (int)Math.Round(b.Y) + ",\"w\":" + (int)Math.Round(b.Width) + ",\"h\":" + (int)Math.Round(b.Height) + "}");
            }
            lines.Add("{\"text\":" + Json.Str(ln.Text) + ",\"words\":[" + string.Join(",", ws) + "]}");
        }
        return "{\"lines\":[" + string.Join(",", lines) + "]}";
    }
}

static class Native
{
    [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll", SetLastError = true)] public static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BMI bmi, uint usage, out IntPtr bits, IntPtr sec, uint off);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] public struct BMI { public int size, w, h; public short planes, bpp; public int comp, sizeImg, xp, yp, clr, imp; }
    public static void TrimMemory() { try { EmptyWorkingSet(GetCurrentProcess()); } catch { } }

    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    // Devuelve a Windows la memoria que los procesos de Capto no están usando (la recuperan al momento si la necesitan)
    public static int TrimProcesses(int[] pids)
    {
        int ok = 0;
        foreach (var pid in pids)
        {
            IntPtr h = OpenProcess(0x0100 | 0x0400, false, pid); // PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION
            if (h == IntPtr.Zero) continue;
            try { if (EmptyWorkingSet(h)) ok++; } finally { CloseHandle(h); }
        }
        TrimMemory();
        return ok;
    }
}
