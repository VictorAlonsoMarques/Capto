// Captura con desplazamiento: baja la página con la rueda del ratón, mira cuánto se ha movido cada vez y une los trozos.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Une fotogramas de una misma zona que se va desplazando hacia abajo. No sabe nada de ventanas ni de ratón.
class Stitcher
{
    const int STRIPS = 24;          // la zona se divide en columnas: así una barra lateral fija o un vídeo no estropean el resto
    public readonly int W, H;
    readonly int n;                 // columnas reales
    readonly List<byte[]> rows = new List<byte[]>();
    byte[] prev; ulong[] ph; bool[] pt; // último fotograma, huella de cada fila en cada columna y si tiene contenido
    public int Head, Foot;          // cabecera y pie fijos vistos en el último paso
    readonly bool[] moved;          // columnas que ya se han visto desplazarse
    readonly int[] badCol; int pairs; // columnas del borde derecho que no se desplazan con la página (barra de desplazamiento)
    const int EDGE = 64;

    public Stitcher(int w, int h) { W = w; H = h; n = Math.Max(1, Math.Min(STRIPS, w / 24)); badCol = new int[Math.Min(EDGE, w)]; moved = new bool[n]; }
    public int Rows { get { return rows.Count; } }

    int X(int s) { return (int)((long)W * s / n); }

    void Hash(byte[] f, out ulong[] h, out bool[] t)
    {
        h = new ulong[H * n]; t = new bool[H * n];
        var above = new uint[n]; var flat = new bool[n];
        for (int y = 0; y < H; y++)
            for (int s = 0; s < n; s++)
            {
                int i = (y * W + X(s)) * 4, e = (y * W + X(s + 1)) * 4;
                uint first = (uint)(f[i] | f[i + 1] << 8 | f[i + 2] << 16);
                ulong v = 1469598103934665603UL; bool tex = false;
                for (; i < e; i += 4)
                {
                    uint p = (uint)(f[i] | f[i + 1] << 8 | f[i + 2] << 16);
                    if (p != first) tex = true;
                    v = (v ^ p) * 1099511628211UL;
                }
                // el borde de un bloque de color liso también es una referencia: la fila donde cambia el color
                bool edge = !tex && y > 0 && flat[s] && above[s] != first;
                if (edge) v = (v ^ above[s] ^ 0x5bd1e995) * 1099511628211UL;
                h[y * n + s] = v; t[y * n + s] = tex || edge; above[s] = first; flat[s] = !tex;
            }
    }

    // parte del contenido que ha cambiado entre dos fotogramas (0 = iguales); sirve para saber si la página ya está quieta
    public double Changed(byte[] a, byte[] b)
    {
        int diff = 0, tot = 0;
        for (int y = 0; y < H; y += 3)
            for (int x = 1; x < W; x += 5) { int i = (y * W + x) * 4; tot++; if (a[i] != b[i] || a[i + 1] != b[i + 1] || a[i + 2] != b[i + 2]) diff++; }
        return tot == 0 ? 0 : (double)diff / tot;
    }

    void Append(byte[] f, int from) { for (int y = from; y < H; y++) { var r = new byte[W * 4]; Buffer.BlockCopy(f, y * W * 4, r, 0, r.Length); rows.Add(r); } }

    public void First(byte[] f) { prev = f; Hash(f, out ph, out pt); Append(f, 0); }

    // Devuelve cuántas filas ha bajado la página: 0 = no se ha movido, -1 = no se reconoce (se ha pasado de largo)
    // expected: lo que debería haber bajado según los pasos anteriores (para cruzar huecos en blanco)
    public int Add(byte[] f, int expected)
    {
        ulong[] h; bool[] t; Hash(f, out h, out t);
        // columnas que se mueven: aquellas cuyo contenido no sigue en el mismo sitio
        var moves = new bool[n]; int nm = 0, nt = 0;
        for (int s = 0; s < n; s++)
        {
            int tex = 0, same = 0;
            for (int y = 0; y < H; y++) { int k = y * n + s; if (!t[k] && !pt[k]) continue; tex++; if (h[k] == ph[k]) same++; }
            if (tex < 4) continue;
            nt++;
            if (same < tex * 0.75) { moves[s] = true; nm++; }
        }
        if (nm == 0) { prev = f; ph = h; pt = t; return 0; }

        int dy = Vote(h, t, moves);
        if (dy == 0) dy = Fuzzy(f, moves);
        if (dy == 0)
        {
            // casi todo sigue en su sitio y solo cambia algo suelto (un vídeo, un anuncio): no se ha movido
            int ever = 0, quiet = 0; for (int s = 0; s < n; s++) if (moved[s]) { ever++; if (!moves[s]) quiet++; }
            if (nm * 3 <= nt || (ever > 0 && quiet * 2 >= ever) || Changed(prev, f) < 0.04) { prev = f; ph = h; pt = t; return 0; }
            if (expected > 0 && expected < H && Blank(t, expected)) dy = expected;
            else return -1;
        }

        for (int s = 0; s < n; s++) if (moves[s]) moved[s] = true;
        // cabecera y pie fijos: filas con contenido que siguen exactamente donde estaban
        int head = 0, foot = 0;
        for (int y = 0; y < H * 0.45; y++) { bool tex; if (!SameRow(h, t, moves, y, out tex)) break; if (tex) head = y + 1; }
        for (int y = H - 1; y > H * 0.55; y--) { bool tex; if (!SameRow(h, t, moves, y, out tex)) break; if (tex) foot = H - y; }
        Head = head; Foot = foot;

        // Dónde se cose: a mitad de lo que ven los dos fotogramas. Así no se repiten cabeceras, pies ni botones flotantes,
        // y las imágenes que cargan tarde se toman del fotograma más nuevo
        int lo = Math.Min(H, head + dy), hi = Math.Max(dy, H - foot);
        int cut = lo < hi ? (lo + hi) / 2 : lo;
        int keep = rows.Count - (H - cut);
        if (keep < 0) keep = 0;
        rows.RemoveRange(keep, rows.Count - keep);
        Append(f, cut - dy);

        // barra de desplazamiento: columnas del borde derecho donde el contenido no acompaña a la página
        pairs++;
        for (int c = 0; c < badCol.Length; c++)
        {
            int x = W - 1 - c, bad = 0;
            for (int y = head; y < H - foot - dy; y++) { int a = ((y + dy) * W + x) * 4, b = (y * W + x) * 4; if (Math.Abs(prev[a] - f[b]) + Math.Abs(prev[a + 1] - f[b + 1]) + Math.Abs(prev[a + 2] - f[b + 2]) > 12) bad++; }
            if (bad > 3) badCol[c]++;
        }
        prev = f; ph = h; pt = t;
        return dy;
    }

    // ¿no hay nada que comparar en la parte que verían los dos fotogramas?
    bool Blank(bool[] t, int d)
    {
        int tex = 0;
        for (int y = 0; y + d < H; y++) for (int s = 0; s < n; s++) if (t[y * n + s] || pt[(y + d) * n + s]) tex++;
        return tex * 200 < (H - d) * n;
    }

    bool SameRow(ulong[] h, bool[] t, bool[] moves, int y, out bool tex)
    {
        tex = false;
        for (int s = 0; s < n; s++) { if (!moves[s]) continue; int k = y * n + s; if (h[k] != ph[k]) return false; if (t[k]) tex = true; }
        return true;
    }

    // cada fila con contenido «vota» por el desplazamiento que la haría coincidir con el fotograma anterior
    int Vote(ulong[] h, bool[] t, bool[] moves)
    {
        var votes = new int[H];
        for (int s = 0; s < n; s++)
        {
            if (!moves[s]) continue;
            var at = new Dictionary<ulong, List<int>>();
            for (int y = 0; y < H; y++)
            {
                int k = y * n + s; if (!pt[k]) continue;
                List<int> l; if (!at.TryGetValue(ph[k], out l)) at[ph[k]] = l = new List<int>();
                l.Add(y);
            }
            for (int y = 0; y < H; y++)
            {
                int k = y * n + s; List<int> l;
                if (!t[k] || h[k] == ph[k] || !at.TryGetValue(h[k], out l) || l.Count > 40) continue;
                foreach (int a in l) if (a > y) votes[a - y]++;
            }
        }
        // se comprueban los más votados. Las columnas que no encajan con ninguno (un vídeo, un anuncio) no cuentan
        const int K = 6; var cand = new int[K]; var ok = new int[K, n]; var tot = new int[K, n]; var useful = new bool[n]; int nc = 0;
        for (; nc < K; nc++)
        {
            int d = 0; for (int i = 1; i < H; i++) if (votes[i] > votes[d]) d = i;
            if (d == 0 || votes[d] < 6) break;
            for (int s = 0; s < n; s++)
            {
                if (!moves[s]) continue;
                for (int y = 0; y + d < H; y++)
                {
                    int b = y * n + s, a = (y + d) * n + s;
                    if (!t[b] && !pt[a]) continue;
                    if (h[b] == ph[b] && t[b]) continue; // cabecera fija
                    tot[nc, s]++; if (h[b] == ph[a]) ok[nc, s]++;
                }
                if (ok[nc, s] >= 4 && ok[nc, s] * 2 >= tot[nc, s]) useful[s] = true;
            }
            cand[nc] = d; votes[d] = 0;
        }
        int best = 0; double bestQ = 0;
        for (int k = 0; k < nc; k++)
        {
            int o = 0, m = 0; for (int s = 0; s < n; s++) if (useful[s]) { o += ok[k, s]; m += tot[k, s]; }
            double q = m == 0 || o < 6 ? 0 : (double)o / m;
            if (q > bestQ + 0.02) { bestQ = q; best = cand[k]; }
        }
        return bestQ >= 0.4 ? best : 0;
    }

    // respaldo cuando los píxeles no son idénticos (escritorio remoto, vídeo comprimido, letra que se redibuja)
    int Fuzzy(byte[] f, bool[] moves)
    {
        var xs = new List<int>();
        for (int s = 0; s < n; s++) if (moves[s]) for (int x = X(s) + 2; x < X(s + 1); x += 7) xs.Add(x);
        int y0 = H / 10, y1 = H - H / 10, m = xs.Count;
        if (m < 8 || y1 - y0 < 40) return 0;
        var A = new byte[H * m]; var B = new byte[H * m];
        for (int y = 0; y < H; y++) for (int j = 0; j < m; j++) { int i = (y * W + xs[j]) * 4; A[y * m + j] = (byte)((prev[i] + prev[i + 1] * 2 + prev[i + 2]) >> 2); B[y * m + j] = (byte)((f[i] + f[i + 1] * 2 + f[i + 2]) >> 2); }
        var score = new double[H]; int best = 0; double min = 1e9;
        for (int d = 0; d < y1 - y0 - 30; d++)
        {
            long sum = 0; int cnt = 0, step = Math.Max(1, (y1 - y0 - d) / 110);
            for (int y = y0; y + d < y1; y += step) { int a = (y + d) * m, b = y * m; for (int j = 0; j < m; j++) { int v = A[a + j] - B[b + j]; sum += v < 0 ? -v : v; } cnt += m; }
            score[d] = (double)sum / cnt;
            if (d > 2 && score[d] < min) { min = score[d]; best = d; }
        }
        if (best == 0 || min > 7 || min > score[0] * 0.55) return 0;
        double second = 1e9; for (int d = 3; d < y1 - y0 - 30; d++) if (Math.Abs(d - best) > 6 && score[d] < second) second = score[d];
        return min < second * 0.7 ? best : 0;
    }

    // ancho útil sin la barra de desplazamiento (si se ha reconocido una en el borde derecho)
    int UsefulWidth()
    {
        if (pairs == 0 || W < 200) return W;
        // primer grupo de columnas «rebeldes» desde el borde; si hay otro más adentro es contenido (p. ej. un botón flotante)
        int first = -1, far = -1;
        for (int c = 0; c < badCol.Length; c++)
        {
            if (badCol[c] * 4 < pairs) continue;
            if (first < 0) { if (c > 14) break; first = c; } else if (c - far > 4) break;
            far = c;
        }
        if (far < 0 || far - first < 1 || far > 34) return W;
        // el carril es algo más ancho que la barra: se quita también mientras siga siendo del mismo color liso
        int e = far;
        for (int c = far + 1; c <= far + 8 && c < W; c++) { if (!Plain(c, far + 1)) break; e = c; }
        return W - e - 1;
    }
    bool Plain(int c, int c0)
    {
        int x = (W - 1 - c) * 4, x0 = (W - 1 - c0) * 4, y0 = H / 4 * W * 4;
        for (int y = 0; y < H; y += 2) for (int k = 0; k < 3; k++) if (Math.Abs(prev[y * W * 4 + x + k] - prev[y0 + x0 + k]) > 6) return false;
        return true;
    }

    // imagen final en BGRA
    public void Result(int limit, out int w, out int h, out Func<int, byte[]> row)
    {
        int uw = UsefulWidth(); w = uw; h = Math.Min(rows.Count, limit);
        row = delegate (int y) { var r = rows[y]; for (int i = 3; i < r.Length; i += 4) r[i] = 255; if (uw == W) return r; var o = new byte[uw * 4]; Buffer.BlockCopy(r, 0, o, 0, o.Length); return o; };
    }
}

static class Scroll
{
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int data; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);

    static volatile bool stop;
    public static void Stop() { stop = true; }

    static void Wheel(int delta)
    {
        var i = new INPUT[1]; i[0].type = 0; i[0].mi.data = delta; i[0].mi.flags = 0x0800;
        if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) == 0) throw new Exception("Windows no deja desplazar esa ventana (¿se ejecuta como administrador?)");
    }
    static bool Stopped() { return stop || (GetAsyncKeyState(0x1B) & 0x8000) != 0; }

    // espera a que la página deje de moverse y devuelve el fotograma
    static byte[] Settle(ScreenGrab g, Stitcher st, int max)
    {
        var t = System.Diagnostics.Stopwatch.StartNew();
        byte[] a = g.Shot(); int calm = 0;
        while (t.ElapsedMilliseconds < max && !stop)
        {
            Thread.Sleep(45);
            byte[] b = g.Shot(); double c = st.Changed(a, b); a = b;
            // quieta del todo, o solo se mueve algo pequeño (un vídeo, un cursor que parpadea)
            if (c == 0) calm += 2; else if (c < 0.03) calm++; else calm = 0;
            if (calm >= 5 && t.ElapsedMilliseconds > 140) break;
        }
        return a;
    }

    public static string Run(int id, int x, int y, int w, int h, bool top, int maxRows, int cx, int cy)
    {
        stop = false;
        POINT was; GetCursorPos(out was);
        maxRows = Math.Min(maxRows, 200000000 / (w * 4)); // tope de memoria: ~200 MB
        var st = new Stitcher(w, h);
        string end = "fin";
        using (var g = new ScreenGrab(x, y, w, h))
        {
            try
            {
                SetCursorPos(cx, cy);
                var p = new POINT { X = cx, Y = cy };
                IntPtr root = GetAncestor(WindowFromPoint(p), 2); if (root != IntPtr.Zero) SetForegroundWindow(root);
                Thread.Sleep(120);
                byte[] f = Settle(g, st, 700);
                if (top)
                {
                    var t = System.Diagnostics.Stopwatch.StartNew(); int still = 0;
                    while (still < 2 && t.ElapsedMilliseconds < 15000 && !Stopped())
                    {
                        SetCursorPos(cx, cy); for (int i = 0; i < 12; i++) Wheel(360);
                        Thread.Sleep(60);
                        byte[] b = Settle(g, st, 900); if (st.Changed(f, b) < 0.03) still++; else still = 0; f = b;
                    }
                }
                st.First(f);
                int delta = h > 600 ? 240 : 120, tries = 0, back = 0; double per = 0; int fails = 0;
                while (true)
                {
                    if (Stopped()) { end = "parado"; break; }
                    if (st.Rows >= maxRows) { end = "limite"; break; }
                    SetCursorPos(cx, cy); Wheel(-delta); Thread.Sleep(50);
                    f = Settle(g, st, 1300);
                    int dy = st.Add(f, (int)(per * delta));
                    if (dy > 0)
                    {
                        tries = 0; back = 0; fails = 0;
                        per = Math.Max(per, (double)dy / delta);
                        int free = Math.Max(h / 4, h - st.Head - st.Foot);
                        int want = (int)(free * 0.55 / per);
                        delta = want >= 120 ? Math.Min(1800, want / 120 * 120) : per * 120 < free * 0.8 ? 120 : Math.Max(20, want);
                        Program.Write("{\"event\":\"scroll\",\"rows\":" + Math.Min(st.Rows, maxRows) + "}");
                    }
                    else if (dy == 0) { if (++tries >= 3) break; Thread.Sleep(tries == 1 ? 250 : 700); } // al final se insiste: hay páginas que cargan más al llegar abajo
                    else
                    {
                        // se ha pasado de largo o ha cambiado todo: se vuelve un poco atrás hasta reconocer la página
                        if (++fails > 5) { end = "perdido"; break; }
                        int up = Math.Max(20, delta / (back == 0 ? 2 : 3)); back++;
                        SetCursorPos(cx, cy); Wheel(up); Thread.Sleep(50); f = Settle(g, st, 1300);
                        dy = st.Add(f, 0); if (dy > 0) { fails = 0; back = 0; Program.Write("{\"event\":\"scroll\",\"rows\":" + st.Rows + "}"); }
                        delta = Math.Max(delta > 120 ? 120 : 20, delta / 2);
                    }
                }
            }
            finally { SetCursorPos(was.X, was.Y); }
        }
        int rw, rh; Func<int, byte[]> row; st.Result(maxRows, out rw, out rh, out row);
        Program.WriteRows(id, rw, rh, row);
        return "{\"w\":" + rw + ",\"h\":" + rh + ",\"end\":" + Json.Str(end) + ",\"moved\":" + (st.Rows > h ? "true" : "false") + "}";
    }
}

// capturas seguidas de la misma zona sin pedir memoria nueva a Windows cada vez
class ScreenGrab : IDisposable
{
    readonly int x, y, w, h; IntPtr scr, mem, hb, old, bits;
    public ScreenGrab(int x, int y, int w, int h)
    {
        this.x = x; this.y = y; this.w = w; this.h = h;
        scr = Native.GetDC(IntPtr.Zero); mem = Native.CreateCompatibleDC(scr);
        var bmi = new Native.BMI { size = 40, w = w, h = -h, planes = 1, bpp = 32 };
        hb = Native.CreateDIBSection(scr, ref bmi, 0, out bits, IntPtr.Zero, 0);
        if (hb == IntPtr.Zero) throw new Exception("Windows no ha dado memoria para la captura");
        old = Native.SelectObject(mem, hb);
    }
    public byte[] Shot()
    {
        if (!Native.BitBlt(mem, 0, 0, w, h, scr, x, y, 0x00CC0020 | 0x40000000)) throw new Exception("Windows no ha dejado copiar la pantalla");
        var b = new byte[w * h * 4]; Marshal.Copy(bits, b, 0, b.Length); return b;
    }
    public void Dispose() { Native.SelectObject(mem, old); Native.DeleteObject(hb); Native.DeleteDC(mem); Native.ReleaseDC(IntPtr.Zero, scr); }
}
