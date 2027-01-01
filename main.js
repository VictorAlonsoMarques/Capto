'use strict';
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, desktopCapturer, nativeImage, clipboard, ClipboardItem, dialog, shell, session, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');

app.setAppUserModelId('solutions.bandit.capto');
// CAPTO_DATA=<carpeta>: perfil aislado (pruebas), con las capturas dentro de esa carpeta
if (process.env.CAPTO_DATA) app.setPath('userData', path.resolve(process.env.CAPTO_DATA));
// Chromium más ligero y sin ralentizar ventanas ocultas (grabador, procesado)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,HardwareMediaKeyHandling,MediaSessionService,SpareRendererForSitePerProcess,AudioServiceOutOfProcess');
// recolección de basura a demanda en el proceso principal (se usa al quedar en reposo)
require('v8').setFlagsFromString('--expose-gc');
const runGC = require('vm').runInNewContext('gc');

// línea de comandos: --flow=<id> o los atajos clásicos
const LEGACY = { '--region': 'capturar', '--record': 'grabar', '--ocr': 'texto', '--color': 'color', '--fullscreen': 'pantalla', '--history': 'home' };
const cliFlow = (argv) => { for (const a of argv) { if (a.startsWith('--flow=')) return a.slice(7); if (LEGACY[a]) return LEGACY[a]; } return null; };

if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start() {
  const ROOT = __dirname;
  const PRELOAD = path.join(ROOT, 'preload.js');
  const DATA = app.getPath('userData');
  const P = {
    settings: path.join(DATA, 'settings.json'), history: path.join(DATA, 'history.json'),
    orig: path.join(DATA, 'originals'), docs: path.join(DATA, 'docs'), thumbs: path.join(DATA, 'thumbs'), log: path.join(DATA, 'capto.log'),
  };
  for (const d of [P.orig, P.docs, P.thumbs]) fs.mkdirSync(d, { recursive: true });
  const { categoriesFor, CATEGORIES, LEVELS } = require('./src/redact.js');

  const log = (...a) => { try { fs.appendFileSync(P.log, `[${new Date().toISOString()}] ${a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ')}\n`); } catch { /* */ } };
  const T0 = Date.now();
  process.on('uncaughtException', (e) => log('uncaughtException', e));
  process.on('unhandledRejection', (e) => log('unhandledRejection', e));
  const withTimeout = (p, ms, what) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('tiempo agotado: ' + what)), ms);
    Promise.resolve(p).then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
  const mark = (what) => { if (process.env.CAPTO_TIMING) log('⏱', what, Date.now() - T0, 'ms'); };
  const readJSON = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
  const writeJSON = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
  // ajustes e historial: si el archivo está dañado (corte de luz, disco lleno) se recupera la copia anterior en vez de empezar de cero
  const okJSON = (v, arr) => (arr ? Array.isArray(v) : v && typeof v === 'object' && !Array.isArray(v));
  function readSafe(f, def) {
    const arr = Array.isArray(def);
    if (!fs.existsSync(f) && !fs.existsSync(f + '.bak')) return def;
    const v = readJSON(f, null);
    if (okJSON(v, arr)) return v;
    log('archivo dañado o ausente: ' + path.basename(f));
    try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.danado'); } catch { /* */ }
    const b = readJSON(f + '.bak', null);
    return okJSON(b, arr) ? b : def;
  }
  const bakAt = {};
  function writeSafe(f, v) {
    const txt = JSON.stringify(v), tmp = f + '.tmp';
    try {
      fs.writeFileSync(tmp, txt);
      // el archivo que hay en disco se leyó o se escribió bien: vale como copia (como mucho una cada 10 minutos)
      if (Date.now() - (bakAt[f] || 0) > 600000 && okJSON(readJSON(f, null), Array.isArray(v))) { fs.copyFileSync(f, f + '.bak'); bakAt[f] = Date.now(); }
      for (let i = 0; ; i++) { try { fs.renameSync(tmp, f); return; } catch (e) { if (i === 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); } } // el antivirus puede tenerlo abierto un instante
    } catch (e) {
      log('no se pudo guardar ' + path.basename(f), e.message);
      try { fs.writeFileSync(f, txt); } catch (e2) { log('segundo intento fallido', e2.message); }
    }
  }
  // Windows puede no tener disponible una carpeta conocida (redirigida a una red caída): eso no debe impedir arrancar
  const knownDir = (n) => { try { return app.getPath(n); } catch { return null; } };
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b || {})) o[k] = isObj(a[k]) && isObj(b[k]) ? merge(a[k], b[k]) : b[k]; return o; };
  // portapapeles (API asíncrona de Electron 45+)
  // devuelven si se ha podido copiar; otra aplicación puede tener el portapapeles ocupado un momento, así que se reintenta
  async function toClipboard(fn) {
    for (let i = 0; i < 4; i++) { try { await fn(); return true; } catch (e) { if (i === 3) { log('clipboard', e); return false; } await new Promise((r) => setTimeout(r, 90)); } }
  }
  const copyPng = (png) => toClipboard(() => clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]));
  const copyText = (t) => toClipboard(() => clipboard.writeText(t));

  // ---------- ajustes ----------
  const DEFAULT_FLOWS = () => [
    { id: 'capturar', name: 'Capturar', icon: 'camera', hotkey: 'PrintScreen', capture: 'region', ask: true, delay: 0, steps: ['copy'], on: true, builtin: true },
    { id: 'cliente', name: 'Captura para cliente', icon: 'shield', hotkey: '', capture: 'region', ask: false, delay: 0, steps: ['redact', 'beautify', 'copy'], on: true },
    { id: 'pantalla', name: 'Pantalla completa', icon: 'monitor', hotkey: '', capture: 'screen', ask: false, delay: 0, steps: ['copy'], on: true },
    { id: 'pagina', name: 'Página entera', icon: 'scroll', hotkey: '', capture: 'scroll', fromTop: true, ask: false, delay: 0, steps: ['copy', 'edit'], on: true },
    { id: 'repetir', name: 'Repetir última zona', icon: 'last', hotkey: '', capture: 'last', ask: false, delay: 0, steps: ['copy'], on: true },
    { id: 'grabar', name: 'Grabar', icon: 'video', hotkey: 'Ctrl+PrintScreen', capture: 'record', area: 'ask', ask: true, delay: 0, steps: [], on: true, builtin: true },
    { id: 'texto', name: 'Copiar texto', icon: 'text', hotkey: 'Shift+PrintScreen', capture: 'ocr', delay: 0, steps: [], on: true, builtin: true },
    { id: 'color', name: 'Cuentagotas', icon: 'dropper', hotkey: '', capture: 'color', delay: 0, steps: [], on: true, builtin: true },
  ];
  const DEFAULTS = {
    theme: 'dark', accent: '#ff6a3d', lowMemory: false, sound: 'pirata', soundFile: '', soundPicked: false, volume: 70, startup: false,
    capture: { magnifier: true, windows: true, dim: 50, hints: true, last: null },
    files: { folder: process.env.CAPTO_DATA ? path.join(DATA, 'Capturas') : path.join(knownDir('pictures') || app.getPath('home'), 'Capto'), videoFolder: '', trusted: [], format: 'png', quality: 90, pattern: 'Capto_{fecha}_{hora}', monthly: true },
    record: { countdown: 0, fps: 30, mic: false, sys: false, quality: 'alta', last: null, askFolder: false },
    redact: { level: 'normal', style: 'pixel', custom: { secretos: true, banco: true, email: true, telefono: true, documento: true, red: true } },
    toast: { on: true, pos: 'br', secs: 5 },
    editor: { tool: 'arrow', color: '#ff3b30', w: 3, op: 1, fill: false, dash: false, head: 'end', beauty: { bg: 0, pad: 50, radius: 40, shadow: true } },
    ui: { section: 'library', filter: 'all', size: 'm', bounds: null },
    flows: DEFAULT_FLOWS(),
    firstRun: true,
  };
  function migrate(s) {
    // ajustes de la v1.0
    if (s.hotkeys) {
      const fl = DEFAULT_FLOWS();
      const map = { region: 'capturar', record: 'grabar', ocr: 'texto' };
      for (const [k, v] of Object.entries(s.hotkeys)) { const f = fl.find((x) => x.id === map[k]); if (f) f.hotkey = v; }
      s.flows = fl; delete s.hotkeys;
    }
    if (typeof s.toast === 'boolean') s.toast = { on: s.toast };
    if (typeof s.sound === 'boolean') s.sound = s.sound ? 'pirata' : 'off';
    if (s.sound === 'melodia' && !s.soundPicked) s.sound = 'pirata'; // el pirata es el nuevo sonido por defecto
    if (s.sound === 'pirata2') s.sound = 'pirata';
    if (typeof s.folder === 'string') { s.files = { ...(s.files || {}), folder: s.folder }; delete s.folder; }
    if ('mic' in s || 'sys' in s) { s.record = { ...(s.record || {}), mic: !!s.mic, sys: !!s.sys }; delete s.mic; delete s.sys; }
    return s;
  }
  let settings = merge(DEFAULTS, migrate(readSafe(P.settings, {})));
  if (!Array.isArray(settings.flows) || !settings.flows.length) settings.flows = DEFAULT_FLOWS();
  // flujos nuevos de esta versión para quien ya tenía los suyos (una sola vez: si lo borra, no vuelve)
  if ((settings.flowsV || 0) < 2) {
    if (!settings.flows.some((f) => f.capture === 'scroll')) {
      const nf = DEFAULT_FLOWS().find((f) => f.id === 'pagina'), i = settings.flows.findIndex((f) => f.capture === 'screen');
      settings.flows = [...settings.flows]; settings.flows.splice(i < 0 ? settings.flows.length : i + 1, 0, nf);
    }
    settings.flowsV = 2;
  }
  let saveTimer = null;
  // modo ahorro: sin aceleración gráfica (~55 MB menos); tiene que decidirse antes de que Electron esté listo
  if (settings.lowMemory || process.env.CAPTO_NOGPU) app.disableHardwareAcceleration();
  const saveSettings = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => writeSafe(P.settings, settings), 150); };
  const flowById = (id) => settings.flows.find((f) => f.id === id);

  function setSettings(patch) {
    const prev = settings;
    settings = merge(settings, patch);
    if (patch.flows) settings.flows = patch.flows;
    saveSettings();
    if (patch.flows) { registerHotkeys(); updateTray(); }
    if ('startup' in patch) applyStartup();
    if (patch.theme !== undefined || patch.accent !== undefined) applyTheme();
    if (patch.toast && toastWin && !toastWin.isDestroyed()) toastWin.hide();
    if (patch.capture && JSON.stringify(prev.capture) !== JSON.stringify(settings.capture)) { /* se lee en cada captura */ }
    broadcast('settings:changed', publicSettings());
    return settings;
  }
  const publicSettings = () => settings;
  function broadcast(ch, data) { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch, data); }

  // ---------- tema ----------
  const themeInfo = () => ({ theme: settings.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : settings.theme, accent: settings.accent });
  const bgColor = () => (themeInfo().theme === 'light' ? '#f4f5f7' : '#0f1013');
  const overlayColors = () => (themeInfo().theme === 'light' ? { color: '#ffffff', symbolColor: '#3a3d46' } : { color: '#17181d', symbolColor: '#c9cbd1' });
  const pageQuery = (extra = {}) => ({ ...themeInfo(), ...extra });
  function setThemeSource() { const v = ['dark', 'light'].includes(settings.theme) ? settings.theme : 'system'; if (nativeTheme.themeSource !== v) nativeTheme.themeSource = v; }
  let lastIconTheme = '';
  function applyTheme() {
    setThemeSource();
    const key = themeInfo().theme + settings.accent;
    if (tray && key !== lastIconTheme) { lastIconTheme = key; loadMenuIcons(); }
    const t = themeInfo();
    broadcast('theme:changed', t);
    for (const w of [homeWin, editorWin]) if (w && !w.isDestroyed()) { try { w.setTitleBarOverlay({ ...overlayColors(), height: w === homeWin ? 54 : 46 }); w.setBackgroundColor(bgColor()); } catch { /* */ } }
  }
  nativeTheme.on('updated', () => { if (settings.theme === 'system') applyTheme(); });
  ipcMain.handle('theme:get', () => themeInfo());

  // ---------- historial ----------
  let history = readSafe(P.history, []);
  let histTimer = null;
  const saveHistory = () => { clearTimeout(histTimer); histTimer = setTimeout(() => writeSafe(P.history, history), 300); };
  const findEntry = (id) => history.find((e) => e.id === id);
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const thumbPath = (id) => path.join(P.thumbs, id + '.jpg');
  const origPath = (id) => path.join(P.orig, id + '.png');
  const docPath = (id) => path.join(P.docs, id + '.json');

  function stampParts() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return { fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`, mes: `${d.getFullYear()}-${p(d.getMonth() + 1)}` };
  }
  function newFile(ext, tipo, root) {
    const s = stampParts();
    const f = settings.files;
    const dir = f.monthly ? path.join(root, s.mes) : root;
    fs.mkdirSync(dir, { recursive: true });
    const base = (f.pattern || 'Capto_{fecha}_{hora}').replace(/\{(\w+)\}/g, (m, k) => ({ fecha: s.fecha, hora: s.hora, tipo: tipo || 'captura' }[k] ?? m)).replace(/[<>:"/\\|?*]+/g, '-') || 'Capto';
    let file = path.join(dir, `${base}.${ext}`), i = 2;
    while (fs.existsSync(file)) file = path.join(dir, `${base}_${i++}.${ext}`);
    return file;
  }
  // los vídeos tienen su propia carpeta; si no se ha elegido ninguna, van con las capturas
  const mainRoot = (tipo) => (tipo === 'video' ? (settings.files.videoFolder || settings.files.folder) : settings.files.folder);
  const relocated = new Map(); // id -> { from, to, why }: capturas que no cupieron en su carpeta (para avisar)
  // Guarda un archivo SIEMPRE: si la carpeta elegida falla (sin permiso, unidad o red desconectada, protección contra
  // ransomware de Windows, disco lleno…) prueba con otras y devuelve dónde ha quedado, para decírselo al usuario
  function store(id, ext, tipo, data) {
    if (!data || !data.length) throw new Error('La imagen ha salido vacía');
    const main = mainRoot(tipo);
    const roots = [main, settings.files.folder];
    if (!process.env.CAPTO_DATA) for (const k of ['pictures', 'documents']) { const d = knownDir(k); if (d) roots.push(path.join(d, 'Capto')); }
    roots.push(path.join(DATA, 'Capturas'));
    let first = null;
    for (const root of new Set(roots.filter(Boolean))) {
      let file = null;
      try {
        file = newFile(ext, tipo, root);
        fs.writeFileSync(file, data, { flag: 'wx' });
        if (fs.statSync(file).size !== data.length) throw new Error('el archivo ha quedado incompleto');
        if (first) relocated.set(id, { from: main, to: path.dirname(file), why: first.message });
        return file;
      } catch (e) {
        log('no se pudo guardar en ' + root, e.message);
        first = first || e;
        if (file && e.code !== 'EEXIST') try { fs.rmSync(file, { force: true }); } catch { /* */ }
      }
    }
    throw new Error('No se ha podido guardar en ninguna carpeta: ' + first.message);
  }
  const imgExt = () => (settings.files.format === 'jpg' ? 'jpg' : 'png');
  const encode = (img, file) => (/\.jpe?g$/i.test(file) ? img.toJPEG(settings.files.quality || 90) : img.toPNG());
  // la miniatura es un extra: si falla, la captura se guarda igual
  function writeThumb(id, img) {
    try {
      let { width: w, height: h } = img.getSize();
      if (h > w * 3) { h = Math.round(w * 0.8); img = img.crop({ x: 0, y: 0, width: w, height: h }); }
      const s = Math.min(1, 560 / w, 400 / h);
      const t = s < 1 ? img.resize({ width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)), quality: 'good' }) : img;
      fs.mkdirSync(P.thumbs, { recursive: true });
      fs.writeFileSync(thumbPath(id), t.toJPEG(85));
    } catch (e) { log('miniatura', e.message); }
  }
  function addImage(img, flowId, quiet) {
    const id = newId();
    const ext = imgExt();
    const file = store(id, ext, 'captura', encode(img, 'x.' + ext));
    const { width, height } = img.getSize();
    writeThumb(id, img);
    const e = { id, kind: 'image', file, w: width, h: height, at: Date.now(), flow: flowId };
    history.unshift(e);
    saveHistory(); notifyHome(); queueIndex(e);
    if (!quiet) addToEditor(id);
    return e;
  }
  const publicEntry = (e) => ({
    ...e,
    fileUrl: pathToFileURL(e.file).href,
    thumbUrl: pathToFileURL(thumbPath(e.id)).href + '?v=' + (e.edited || e.at),
    name: path.basename(e.file),
  });
  let trayTimer = null;
  function notifyHome() { statsCache = null; if (homeWin && !homeWin.isDestroyed()) homeWin.webContents.send('lib:changed'); clearTimeout(trayTimer); trayTimer = setTimeout(() => updateTray(), 500); }

  // ---------- ayudante nativo (captura GDI, ventanas, OCR) ----------
  let quitting = false;
  const helper = {
    p: null, q: new Map(), n: 0, buf: Buffer.alloc(0), bin: null, parts: [], have: 0, restarts: 0, info: null,
    start() {
      const nat = (f) => path.join(ROOT, 'native', f).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
      // el ayudante compilado gasta ~5 MB en reposo; el de PowerShell (respaldo) ~100 MB
      const exe = nat('capto-helper.exe');
      const useExe = !this.exeFailed && fs.existsSync(exe);
      this.kind = useExe ? 'compilado' : 'powershell';
      this.path = useExe ? exe : nat('helper.ps1');
      this.at = Date.now();
      let p;
      try {
        p = useExe
          ? spawn(exe, [], { windowsHide: true })
          : spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', nat('helper.ps1')], { windowsHide: true });
      } catch (err) {
        // Windows o un antivirus no deja ejecutarlo: spawn falla en el acto. Antes esto tiraba abajo todo el arranque.
        log('ayudante: spawn falló (' + this.kind + ')', err.message);
        this.p = null;
        if (this.kind === 'compilado') { this.exeFailed = true; return this.start(); } // plan B: el de PowerShell
        return; // sin ayudante la captura sigue funcionando con desktopCapturer (más lenta, sin OCR)
      }
      p.stdin.on('error', () => { /* el ayudante ya no existe */ });
      this.p = p; this.buf = Buffer.alloc(0); this.bin = null; this.parts = []; this.have = 0;
      // sin este manejador, un programa bloqueado por el antivirus haría saltar un error en el proceso principal
      p.on('error', (err) => {
        p.handled = true;
        log('ayudante: no se pudo arrancar (' + this.kind + ')', err.message);
        if (this.kind === 'compilado') this.exeFailed = true;
        if (this.p === p) this.p = null;
        for (const cb of this.q.values()) cb.rej(new Error('El ayudante no arranca'));
        this.q.clear();
        if (!quitting && this.restarts++ < 5) setTimeout(() => { this.start(); setTimeout(() => registerHotkeys(), 1500); }, 800);
      });
      p.stdout.on('data', (d) => this.onData(d));
      p.stderr.on('data', (d) => log('helper stderr', String(d)));
      p.on('exit', (code) => {
        if (p.handled) return; // ya lo ha tratado el manejador de «error»
        log('helper exit', code);
        for (const cb of this.q.values()) cb.rej(new Error('El ayudante se ha cerrado'));
        this.q.clear();
        if (this.p === p) this.p = null;
        if (Date.now() - this.at > 60000) this.restarts = 0; // llevaba un rato bien: no cuenta como fallo de arranque
        if (!quitting && this.restarts++ < 5) setTimeout(() => { this.start(); setTimeout(() => registerHotkeys(), 1500); }, 700);
      });
    },
    onData(d) {
      // las respuestas son líneas JSON; las capturas llegan en binario tras «#BIN <id> <bytes>»
      if (this.bin) {
        this.parts.push(d); this.have += d.length;
        if (this.have < this.bin.len) return;
        const all = Buffer.concat(this.parts, this.have);
        this.parts = []; this.have = 0;
        const cb = this.q.get(this.bin.id); if (cb) cb.bin = all.subarray(0, this.bin.len);
        this.buf = all.subarray(this.bin.len); this.bin = null;
      } else this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
      for (;;) {
        const i = this.buf.indexOf(10);
        if (i < 0) return;
        const line = this.buf.subarray(0, i).toString('utf8').trim();
        this.buf = this.buf.subarray(i + 1);
        if (line.startsWith('#BIN ')) {
          const [, id, len] = line.split(' ');
          this.bin = { id: +id, len: +len };
          if (this.buf.length >= this.bin.len) {
            const cb = this.q.get(this.bin.id); if (cb) cb.bin = Buffer.from(this.buf.subarray(0, this.bin.len));
            this.buf = this.buf.subarray(this.bin.len); this.bin = null; continue;
          }
          this.parts = [this.buf]; this.have = this.buf.length; this.buf = Buffer.alloc(0);
          return;
        }
        if (!line.startsWith('{')) continue;
        try {
          const m = JSON.parse(line);
          if (m.event) { if (m.event === 'hotkey') { const f = flowById(m.id); if (f && f.on) runFlow(f.id); } else if (m.event === 'scroll') scrollProgress(m.rows); continue; }
          const cb = this.q.get(m.id);
          if (cb) { this.q.delete(m.id); if (!m.ok) cb.rej(new Error(m.error)); else cb.res(cb.bin ? { ...m.data, bin: cb.bin } : m.data); }
        } catch (e) { log('helper parse', e); }
      }
    },
    call(cmd, args = {}, timeout = 20000) {
      return new Promise((res, rej) => {
        if (!this.p) return rej(new Error('Ayudante no disponible'));
        const id = ++this.n;
        this.q.set(id, { res, rej });
        const json = JSON.stringify({ id, cmd, args }).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
        this.p.stdin.write(json + '\n');
        const p = this.p;
        setTimeout(() => {
          if (!this.q.has(id)) return;
          this.q.delete(id); rej(new Error('Tiempo de espera agotado'));
          // capturar es inmediato: si no contesta es que se ha colgado, y seguiría así hasta reiniciar Capto
          if (cmd === 'grab' && this.kind === 'compilado' && this.p === p) { log('ayudante colgado: se reinicia'); try { p.kill(); } catch { /* */ } }
        }, timeout);
      });
    },
  };

  // rectángulo físico exacto de cada monitor (Electron lo redondea: 1082 px en vez de 1080 al 150 %)
  let monitors = [];
  const loadMonitors = () => helper.call('monitors', {}, 5000).then((m) => { monitors = m || []; }).catch(() => { monitors = []; });
  function physDisplay(d) {
    const p = physRect(d.bounds), near = (a, b) => Math.abs(a - b) <= 6;
    const m = monitors.find((x) => near(x.x, p.x) && near(x.y, p.y) && near(x.w, p.width) && near(x.h, p.height));
    return m ? { x: m.x, y: m.y, width: m.w, height: m.h } : p;
  }
  const physRect = (r) => { const q = screen.dipToScreenRect(null, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }); return q; };
  async function grab(rect /* físico */) {
    try {
      const g = await helper.call('grab', { x: rect.x, y: rect.y, w: rect.width, h: rect.height }, 6000);
      return { buf: g.bin, w: g.w, h: g.h };
    } catch (e) {
      log('grab gdi', e.message);
      return null;
    }
  }
  // ---- qué fuente de vídeo es cada pantalla ----
  // Windows no siempre dice a qué monitor corresponde cada fuente (display_id vacío con algunas gráficas, bases USB o
  // escritorio remoto). Antes se cogía «la primera» sin avisar; ahora se reconoce comparando la imagen.
  function likeness(a, b) { // 0 = iguales
    const { width: w, height: h } = b.getSize();
    const A = a.resize({ width: w, height: h, quality: 'good' }).toBitmap(), B = b.toBitmap();
    let t = 0, n = 0;
    for (let i = 0; i + 2 < A.length && i + 2 < B.length; i += 4) { t += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); n += 3; }
    return n ? t / n : 255;
  }
  async function sourceFor(d, srcs) {
    if (!srcs.length) throw new Error('Windows no ofrece ninguna pantalla para capturar');
    const byId = srcs.find((x) => x.display_id === String(d.id));
    if (byId) return byId;
    const ds = screen.getAllDisplays();
    if (ds.length === 1 && srcs.length === 1) return srcs[0];
    log('pantalla sin identificar, se busca por su imagen', { id: d.id, fuentes: srcs.map((x) => [x.id, x.display_id]) });
    const g = await grab(physDisplay(d));
    if (g) {
      const ref = toImage(g);
      const small = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 240, height: 240 } });
      const rank = small.filter((x) => !x.thumbnail.isEmpty()).map((x) => ({ id: x.id, v: likeness(ref, x.thumbnail) })).sort((a, b) => a.v - b.v);
      log('parecido', rank);
      if (rank.length && rank[0].v < 25 && (rank.length === 1 || rank[1].v - rank[0].v > 1)) { const s = srcs.find((x) => x.id === rank[0].id); if (s) return s; }
    }
    // último recurso: descartar por tamaño
    const same = ds.filter((x) => x.size.width * x.scaleFactor === d.size.width * d.scaleFactor && x.size.height * x.scaleFactor === d.size.height * d.scaleFactor);
    if (same.length === 1) { const p = physDisplay(d), r = p.width / p.height; const c = srcs.filter((x) => { const z = x.thumbnail && !x.thumbnail.isEmpty() && x.thumbnail.getSize(); return z && Math.abs(z.width / z.height - r) < 0.01; }); if (c.length === 1) return c[0]; }
    throw new Error('Windows no deja distinguir esa pantalla de las demás. Prueba otra vez o desconecta y conecta el monitor.');
  }
  // respaldo si el ayudante falla: desktopCapturer (más lento)
  async function grabFallback(d) {
    const { width: pw, height: ph } = physDisplay(d);
    const srcs = await withTimeout(desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: pw, height: ph } }), 10000, 'captura de respaldo');
    let img = (await sourceFor(d, srcs)).thumbnail;
    if (img.isEmpty()) throw new Error('Windows ha devuelto una imagen vacía de la pantalla');
    const z = img.getSize();
    if (z.width !== pw || z.height !== ph) img = img.resize({ width: pw, height: ph });
    const b = img.toBitmap();
    for (let i = 0; i < b.length; i += 4) { const t = b[i]; b[i] = b[i + 2]; b[i + 2] = t; b[i + 3] = 255; }
    return { buf: b, w: pw, h: ph };
  }
  async function grabDisplay(d) { return (await grab(physDisplay(d))) || grabFallback(d); }
  // cualquier zona del escritorio (varias pantallas incluidas); sin ayudante se compone pantalla a pantalla
  async function grabArea(r) {
    const g = await grab(r);
    if (g) return g;
    const out = Buffer.alloc(r.width * r.height * 4);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    for (const d of screen.getAllDisplays()) {
      const p = physDisplay(d);
      const x0 = Math.max(r.x, p.x), y0 = Math.max(r.y, p.y), x1 = Math.min(r.x + r.width, p.x + p.width), y1 = Math.min(r.y + r.height, p.y + p.height);
      if (x1 <= x0 || y1 <= y0) continue;
      const s = await grabFallback(d);
      for (let y = y0; y < y1; y++) { const o = ((y - p.y) * s.w + (x0 - p.x)) * 4; s.buf.copy(out, ((y - r.y) * r.width + (x0 - r.x)) * 4, o, o + (x1 - x0) * 4); }
    }
    return { buf: out, w: r.width, h: r.height };
  }
  // recorte RGBA -> imagen nativa (BGRA)
  function toImage(g, x = 0, y = 0, w = g.w, h = g.h) {
    x = Math.max(0, Math.min(g.w - 1, Math.round(x))); y = Math.max(0, Math.min(g.h - 1, Math.round(y)));
    w = Math.max(1, Math.min(g.w - x, Math.round(w))); h = Math.max(1, Math.min(g.h - y, Math.round(h)));
    const out = Buffer.allocUnsafe(w * h * 4);
    for (let row = 0; row < h; row++) {
      const s = ((y + row) * g.w + x) * 4, o = row * w * 4;
      g.buf.copy(out, o, s, s + w * 4);
      for (let i = o, e = o + w * 4; i < e; i += 4) { const t = out[i]; out[i] = out[i + 2]; out[i + 2] = t; }
    }
    return nativeImage.createFromBitmap(out, { width: w, height: h });
  }

  // Una página entera no cabe en el lector de Windows: reducida para que quepa no se leería nada (y «Ocultar datos» se
  // dejaría datos a la vista). Se lee por trozos que se solapan, y cada línea se queda con el trozo donde sale entera
  async function ocrImage(img) {
    const { width: w, height: h } = img.getSize(), T = 1800, OV = 160;
    if (h <= 2600) return ocrTile(img);
    const lines = [];
    for (let y = 0; ; y += T - OV) {
      const last = y + T >= h, th = Math.min(T, h - y);
      const r = await ocrTile(img.crop({ x: 0, y, width: w, height: th }));
      for (const l of r.lines) {
        if (!l.words.length) continue;
        const c = l.words.reduce((a, b) => a + b.y + b.h / 2, 0) / l.words.length;
        if ((y > 0 && c < OV / 2) || (!last && c >= th - OV / 2)) continue; // lo lee mejor el trozo vecino
        lines.push({ text: l.text, words: l.words.map((q) => ({ ...q, y: q.y + y })) });
      }
      if (last) break;
    }
    return { text: lines.map((l) => l.text).join('\n'), lines };
  }
  async function ocrTile(img) {
    const { width: w, height: h } = img.getSize();
    const max = (helper.info && helper.info.max) || 2600;
    const m = Math.max(w, h);
    // el OCR de Windows lee mejor el texto pequeño si se amplía la imagen
    let s = m < 1400 ? Math.min(2, max / m) : 1;
    if (m * s > max) s = max / m;
    const im = s !== 1 ? img.resize({ width: Math.round(w * s), height: Math.round(h * s), quality: 'best' }) : img;
    const tmp = path.join(os.tmpdir(), `capto-ocr-${process.pid}-${newId()}.png`);
    fs.writeFileSync(tmp, im.toPNG());
    try {
      const r = await helper.call('ocr', { path: tmp }, 40000);
      const lines = (r.lines || []).map((l) => ({ text: l.text, words: (l.words || []).map((wd) => ({ t: wd.t, x: wd.x / s, y: wd.y / s, w: wd.w / s, h: wd.h / s })) }));
      return { text: lines.map((l) => l.text).join('\n'), lines };
    } finally { fs.rm(tmp, { force: true }, () => {}); }
  }
  const entryImage = (e) => nativeImage.createFromPath(fs.existsSync(origPath(e.id)) ? origPath(e.id) : e.file);

  // indexado OCR en segundo plano: permite buscar capturas por el texto que contienen
  const indexQueue = [];
  let indexing = false;
  function queueIndex(e) { if (e.kind === 'image' && e.text === undefined) { indexQueue.push(e.id); setTimeout(runIndex, 1500); } }
  async function runIndex() {
    if (indexing) return;
    indexing = true;
    while (indexQueue.length) {
      if (busy || rec) { await new Promise((r) => setTimeout(r, 1000)); continue; }
      const e = findEntry(indexQueue.shift());
      if (!e || e.text !== undefined) continue;
      try { const img = entryImage(e); e.text = img.isEmpty() ? '' : (await ocrImage(img)).text; } catch (err) { log('index', err.message); e.text = ''; }
      saveHistory();
      await new Promise((r) => setTimeout(r, 120));
    }
    indexing = false;
  }

  // ---------- ventanas auxiliares en un único proceso ----------
  // Cada BrowserWindow tendría su propio proceso (~30 MB). Las que se abren con window.open desde
  // una ventana oculta comparten el proceso de esa ventana: capas, aviso, grabador, fijadas… en uno solo.
  // Hay dos anfitriones: las capas de selección van en su propio proceso para que nada las frene al capturar
  const hosts = new Map(); // nombre -> { win, ready }
  let openSeq = 0;
  const pendingOpen = new Map();
  function ensureHost(key = 'main') {
    const h = hosts.get(key);
    if (h && !h.win.isDestroyed()) return h.ready;
    const host = new BrowserWindow({ show: false, width: 64, height: 64, skipTaskbar: true, webPreferences: { preload: PRELOAD, backgroundThrottling: false } });
    host.webContents.setWindowOpenHandler(({ frameName }) => {
      const p = pendingOpen.get(frameName);
      return p ? { action: 'allow', overrideBrowserWindowOptions: p.opts } : { action: 'deny' };
    });
    host.webContents.on('did-create-window', (win, { frameName }) => {
      const p = pendingOpen.get(frameName);
      if (!p) { try { win.destroy(); } catch { /* */ } return; } // llegó tarde: nadie la espera
      pendingOpen.delete(frameName);
      win.ready = new Promise((r) => win.webContents.once('did-finish-load', r));
      p.resolve(win);
    });
    // si no llega a cargar (equipo muy cargado al iniciar sesión), se tira y la próxima vez se crea otro:
    // antes se quedaba el estropeado y todas las ventanas esperaban 10 s cada una hasta reiniciar Capto
    const entry = { win: host };
    entry.ready = withTimeout(host.loadFile(path.join(ROOT, 'src', 'host.html')), 8000, 'anfitrión de ventanas').catch((e) => {
      if (hosts.get(key) === entry) hosts.delete(key);
      try { host.destroy(); } catch { /* */ }
      throw e;
    });
    host.on('closed', () => { if (hosts.get(key) === entry) hosts.delete(key); });
    host.webContents.on('render-process-gone', (e, d) => { log('se ha cerrado el proceso de ventanas ' + key, d); if (hosts.get(key) === entry) hosts.delete(key); try { host.destroy(); } catch { /* */ } });
    hosts.set(key, entry);
    return entry.ready;
  }
  async function auxWindow(page, opts, query, key = 'main') {
    const url = pathToFileURL(path.join(ROOT, 'src', page)).href + (query ? '?' + new URLSearchParams(query) : '');
    const o = { ...opts, show: false, webPreferences: { preload: PRELOAD, ...(opts.webPreferences || {}) } };
    const name = 'capto' + ++openSeq;
    try {
      await withTimeout(ensureHost(key), 4000, 'anfitrión de ventanas'); // si tarda más, esta ventana va por su cuenta
      const host = hosts.get(key).win;
      const created = new Promise((resolve) => pendingOpen.set(name, { opts: o, resolve }));
      const ok = await withTimeout(host.webContents.executeJavaScript(`window.open(${JSON.stringify(url)}, ${JSON.stringify(name)}) ? 1 : 0`, true), 6000, 'window.open');
      if (!ok) throw new Error('window.open bloqueado');
      return await withTimeout(created, 10000, 'creación de la ventana ' + page);
    } catch (e) {
      // plan B: una ventana normal con su propio proceso (gasta más memoria, pero funciona en cualquier equipo)
      pendingOpen.delete(name);
      if (/window\.open|creación/.test(e.message)) hosts.delete(key); // no responde: las que ya tenga abiertas siguen, las nuevas irán a otro
      log('ventana auxiliar ' + page + ': plan B (' + e.message + ')');
      const w = new BrowserWindow(o);
      w.ready = new Promise((r) => w.webContents.once('did-finish-load', r));
      w.loadURL(url);
      return w;
    }
  }

  // ---------- capas de selección ----------
  const overlays = new Map(); // display.id -> ventana (precargadas y ocultas)
  const overlayJobs = new Map();
  let overlayGen = 0;
  // cada pantalla prepara su capa por separado: una lenta no retrasa a las demás
  function ensureOverlay(d) {
    const cur = overlays.get(d.id);
    if (cur && !cur.isDestroyed()) return Promise.resolve(cur);
    if (overlayJobs.has(d.id)) return overlayJobs.get(d.id);
    const gen = overlayGen;
    const job = auxWindow('overlay.html', {
      ...d.bounds, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, enableLargerThanScreen: true,
      roundedCorners: false, thickFrame: false, backgroundColor: '#000000', title: 'Capto',
      webPreferences: { backgroundThrottling: false },
    }, null, 'capa').then((w) => {
      if (gen !== overlayGen) { w.destroy(); return null; }
      w.setAlwaysOnTop(true, 'screen-saver');
      w.displayId = d.id;
      overlays.set(d.id, w);
      w.on('closed', () => { if (overlays.get(d.id) === w) overlays.delete(d.id); });
      w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy(); });
      return w;
    }).finally(() => { if (overlayJobs.get(d.id) === job) overlayJobs.delete(d.id); });
    overlayJobs.set(d.id, job);
    return job;
  }
  function ensureOverlays() {
    const displays = screen.getAllDisplays(), ids = new Set(displays.map((d) => d.id));
    for (const [id, w] of [...overlays]) if (!ids.has(id) || w.isDestroyed()) { overlays.delete(id); if (!w.isDestroyed()) w.destroy(); }
    return Promise.all(displays.map(ensureOverlay));
  }
  let rebuildTimer = null;
  const rebuildOverlays = () => {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      if (busy) return rebuildOverlays();
      overlayGen++; overlayJobs.clear();
      for (const w of [...overlays.values()]) if (!w.isDestroyed()) w.destroy();
      overlays.clear();
      ensureOverlays().catch((e) => log('capas', e.message));
    }, 800);
  };

  // ---------- flujos ----------
  const OUT_LABEL = { copy: 'Copiar', pin: 'Fijar', edit: 'Editar', copyPath: 'Copiar ruta', folder: 'Guardar', saveAs: 'Guardar como' };
  function primaryLabel(f) {
    const outs = (f.steps || []).filter((s) => OUT_LABEL[s]);
    const pre = (f.steps || []).includes('redact') ? 'Ocultar y ' : '';
    if (outs.length === 1) return pre ? pre + OUT_LABEL[outs[0]].toLowerCase() : OUT_LABEL[outs[0]];
    return outs.length ? 'Hecho' : 'Guardar';
  }

  let busy = false, shots = null, curFlow = null, capSeq = 0, firstPaint = null, busyTimer = null;
  const overlayVisible = () => [...overlays.values()].some((w) => !w.isDestroyed() && w.isVisible());
  const inDisplay = (d, p) => p.x >= d.bounds.x && p.y >= d.bounds.y && p.x < d.bounds.x + d.bounds.width && p.y < d.bounds.y + d.bounds.height;
  // fromUI: lanzado con un botón de Capto o de la bandeja. Ahí el ratón está donde está el botón, no en la pantalla que se quiere
  async function runFlow(id, fromUI = false) {
    if (id === 'home') return openHome();
    const flow = flowById(id);
    if (!flow) return;
    if (rec) { if (flow.capture === 'record') stopRecording(); return; }
    const manyScreens = screen.getAllDisplays().length > 1;
    if (busy) return;
    busy = true; curFlow = flow;
    const seq = ++capSeq;
    try {
      if (toastWin && !toastWin.isDestroyed() && toastWin.isVisible()) { toastWin.webContents.send('toast:out'); toastWin.hide(); }
      const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      if (flow.delay > 0 && ['region', 'screen', 'all', 'last', 'ocr', 'scroll'].includes(flow.capture)) await countdown(flow.delay, cursorDisplay.bounds);
      mark('flujo ' + flow.id);
      // vigilante: si en 20 s no se ve ninguna capa ni ha terminado, algo se ha atascado: se libera y se avisa
      clearTimeout(busyTimer);
      busyTimer = setTimeout(() => {
        if (busy && seq === capSeq && !overlayVisible()) { log('vigilante: captura atascada, se libera'); endCapture(); rebuildOverlays(); toast({ kind: 'error', title: 'La captura no ha podido empezar', text: 'Mira Ajustes → Diagnóstico para ver qué falla.' }); }
      }, 20000);
      switch (flow.capture) {
        case 'screen': {
          if (fromUI && manyScreens) return await openOverlays(flow, seq, true);
          const g = await grabDisplay(cursorDisplay);
          busy = false;
          return await finishCapture(flow, toImage(g), { abs: { x: cursorDisplay.bounds.x, y: cursorDisplay.bounds.y, w: cursorDisplay.bounds.width, h: cursorDisplay.bounds.height } });
        }
        case 'all': {
          const ds = screen.getAllDisplays().map(physDisplay);
          const x = Math.min(...ds.map((r) => r.x)), y = Math.min(...ds.map((r) => r.y));
          const w = Math.max(...ds.map((r) => r.x + r.width)) - x, h = Math.max(...ds.map((r) => r.y + r.height)) - y;
          const g = await grabArea({ x, y, width: w, height: h });
          busy = false;
          return await finishCapture(flow, toImage(g), { abs: null });
        }
        case 'last': {
          const last = settings.capture.last;
          if (!last || !screen.getAllDisplays().some((d) => inDisplay(d, { x: last.x + last.w / 2, y: last.y + last.h / 2 }))) { busy = false; toast({ kind: 'info', title: 'Aún no hay una zona anterior', text: 'Haz primero una captura de región; después este flujo la repetirá.' }); return; }
          const g = await grabArea(physRect({ x: last.x, y: last.y, width: last.w, height: last.h }));
          busy = false;
          return await finishCapture(flow, toImage(g), { abs: last });
        }
        case 'record': {
          const area = flow.area || 'ask';
          // con varias pantallas se elige cuál (antes se grababa, sin decirlo, aquella donde estuviera el ratón)
          if (area === 'screen') {
            if (manyScreens) return await openOverlays(flow, seq, true);
            busy = false; return await startRecording(cursorDisplay, { x: 0, y: 0, w: cursorDisplay.bounds.width, h: cursorDisplay.bounds.height }, flow);
          }
          if (area === 'last' && settings.record.last) {
            const L = settings.record.last, ds = screen.getAllDisplays();
            // Windows cambia los identificadores al reconectar monitores: se reconoce también por su posición y tamaño.
            // Si esa pantalla ya no está, se vuelve a elegir la zona en vez de grabar otra
            const sameB = (a, b) => b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
            const d = ds.find((x) => x.id === L.displayId && (!L.bounds || sameB(x.bounds, L.bounds))) || ds.find((x) => sameB(x.bounds, L.bounds));
            if (d && L.rect.x + L.rect.w <= d.bounds.width + 1 && L.rect.y + L.rect.h <= d.bounds.height + 1) { busy = false; return await startRecording(d, L.rect, flow); }
          }
          return await openOverlays(flow, seq);
        }
        default: return await openOverlays(flow, seq);
      }
    } catch (e) {
      log('flujo', e);
      endCapture();
      toast({ kind: 'error', title: 'No se pudo capturar', text: e.message });
    } finally { if (!busy) clearTimeout(busyTimer); }
  }

  // pick: no se elige una zona, sino una pantalla entera
  async function openOverlays(flow, seq, pick = false) {
    activeOv = null;
    if (flow.capture === 'record') loadSources().catch(() => {}); // se va adelantando mientras se elige
    ensureOverlays().catch((e) => log('capas', e.message));
    const displays = screen.getAllDisplays();
    const cur = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const order = [cur, ...displays.filter((d) => d.id !== cur.id)];
    const wantWindows = !pick && settings.capture.windows && ['region', 'record', 'scroll'].includes(flow.capture);
    // el ayudante atiende en orden: primero las ventanas (rápido), luego el monitor del ratón y después el resto
    const winsP = wantWindows ? helper.call('windows', { skip: [process.pid] }, 1500).catch(() => []) : Promise.resolve([]);
    const grabs = order.map((d) => grab(physDisplay(d)));
    const ltr = [...displays].sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y); // numeradas de izquierda a derecha
    const screens = ltr.map((d, i) => { const p = physDisplay(d); return { id: d.id, n: i + 1, name: d.label || (d.internal ? 'Pantalla del portátil' : ''), w: p.width, h: p.height }; });
    let shown = 0, lastErr = null;
    const wins = await winsP;
    // para «página entera» se señala solo la página, sin las pestañas ni la barra de direcciones del navegador
    pageWins = wins;
    if (flow.capture === 'scroll') for (const r of wins) if (r.p) [r.x, r.y, r.w, r.h] = r.p;
    const dipWins = wins.map((r) => { const q = screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h }); return { x: q.x, y: q.y, w: q.width, h: q.height, t: r.t }; });
    shots = new Map();
    const cursor = screen.getCursorScreenPoint();
    const info = { id: flow.id, name: flow.name, capture: flow.capture, ask: flow.ask !== false, steps: flow.steps || [], primary: flow.capture === 'record' ? 'Grabar' : primaryLabel(flow) };
    const prefs = { ...settings.capture, accent: settings.accent, sound: settings.sound };
    // las capas comparten proceso: el resto de monitores se envía cuando la capa del ratón ya se ve
    const firstShown = new Promise((r) => { firstPaint = r; setTimeout(r, 400); });
    for (let i = 0; i < order.length; i++) {
      const d = order[i];
      if (i === 1) await firstShown;
      // si una pantalla falla, las demás se pueden seguir usando
      let g, w;
      try {
        g = (await grabs[i]) || (await grabFallback(d));
        if (!busy || seq !== capSeq) return;
        shots.set(d.id, { ...g, display: d });
        if (i === 0) mark('monitor activo capturado');
        w = await ensureOverlay(d);
        if (!w) continue;
        await withTimeout(w.ready, 12000, 'capa de selección');
      } catch (e) { log('pantalla ' + d.id, e.message); lastErr = e; continue; }
      if (!busy || seq !== capSeq || w.isDestroyed()) return;
      const b = d.bounds;
      const rel = dipWins
        .filter((r) => r.x < b.x + b.width && r.x + r.w > b.x && r.y < b.y + b.height && r.y + r.h > b.y)
        .map((r) => ({ x: r.x - b.x, y: r.y - b.y, w: r.w, h: r.h, t: r.t }));
      w.setBounds(b);
      w.webContents.send('overlay:start', {
        mode: pick ? 'screen' : flow.capture, screens, flow: info, prefs, w: g.w, h: g.h, buf: g.buf, bounds: b, windows: rel, displayId: d.id,
        cursor: { x: cursor.x - b.x, y: cursor.y - b.y }, rec: { mic: settings.record.mic, sys: settings.record.sys },
        autotest: process.env.CAPTO_AUTOTEST || null,
      });
      w.setOpacity(0);
      w.show();
      w.setBounds(b);
      shown++;
    }
    if (!shown && busy && seq === capSeq) throw lastErr || new Error('No se ha podido mostrar la selección');
  }
  // ---------- captura con desplazamiento ----------
  let pageWins = [], scrollBar = null, scrolling = false;
  function scrollProgress(rows) { if (scrollBar && !scrollBar.isDestroyed()) scrollBar.webContents.send('scroll:rows', rows); }
  const stopScroll = () => { if (scrolling) helper.call('scrollstop').catch(() => {}); };
  ipcMain.on('scroll:stop', stopScroll);
  // abs: zona elegida en píxeles lógicos del escritorio; page: ajustar a la página si se eligió la ventana de un navegador entera
  async function startScroll(flow, d, abs, steps) {
    let r = physRect({ x: abs.x, y: abs.y, width: abs.w, height: abs.h });
    const near = (a, b) => Math.abs(a - b) <= 4;
    const win = pageWins.find((w) => w.p && near(w.x, r.x) && near(w.y, r.y) && near(w.w, r.width) && near(w.h, r.height));
    if (win) r = { x: win.p[0], y: win.p[1], width: win.p[2], height: win.p[3] };
    const p = physDisplay(d); // nunca fuera del monitor (una ventana maximizada sobresale unos píxeles)
    const x0 = Math.max(p.x, r.x), y0 = Math.max(p.y, r.y);
    r = { x: x0, y: y0, width: Math.min(p.x + p.width, r.x + r.width) - x0, height: Math.min(p.y + p.height, r.y + r.height) - y0 };
    if (helper.kind !== 'compilado' || !helper.p) throw new Error('La captura de página entera necesita el ayudante de Capto, y en este equipo no arranca (mira Ajustes → Diagnóstico).');
    clearTimeout(busyTimer); capSeq++; busy = true; scrolling = true;
    let esc = false;
    try {
      try { esc = globalShortcut.register('Escape', stopScroll); } catch { /* también la vigila el ayudante */ }
      const wa = d.workArea, W = 330, H = 64;
      scrollBar = await auxWindow('scrollbar.html', { width: W, height: H, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, roundedCorners: false }, pageQuery());
      scrollBar.setContentProtection(true); // no sale en la captura
      scrollBar.setAlwaysOnTop(true, 'screen-saver');
      await withTimeout(scrollBar.ready, 6000, 'aviso de desplazamiento');
      scrollBar.setBounds({ x: Math.round(wa.x + (wa.width - W) / 2), y: wa.y + 10, width: W, height: H });
      scrollBar.showInactive();
      await new Promise((res) => setTimeout(res, 150));
      const g = await helper.call('scroll', { x: r.x, y: r.y, w: r.width, h: r.height, cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), top: !flow || flow.fromTop !== false, max: 30000 }, 240000);
      log('desplazamiento', { w: g.w, h: g.h, fin: g.end, zona: r });
      const img = nativeImage.createFromBitmap(g.bin, { width: g.w, height: g.h });
      endScroll(esc);
      const note = !g.moved ? ' · esa zona no se desplaza' : g.end === 'limite' ? ' · era más larga: se ha cortado aquí' : g.end === 'perdido' ? ' · la página ha cambiado y puede faltar el final' : '';
      return await finishCapture(flow, img, { abs: null, note }, steps);
    } finally { endScroll(esc); }
  }
  function endScroll(esc) {
    if (!scrolling) return;
    scrolling = false; busy = false;
    if (esc) try { globalShortcut.unregister('Escape'); } catch { /* */ }
    if (scrollBar && !scrollBar.isDestroyed()) scrollBar.destroy();
    scrollBar = null; scheduleIdle();
  }

  // ---------- reposo ----------
  // 45 s después del último uso, y sin ventanas de Capto delante, se libera la memoria de JavaScript
  // y se devuelve a Windows la que los procesos no están usando (la recuperan al momento si hace falta)
  let idleTimer = null;
  const inFront = (w) => w && !w.isDestroyed() && w.isVisible() && !w.isMinimized();
  function scheduleIdle(ms = 45000) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (busy || rec || procJobs.size || inFront(homeWin) || inFront(editorWin)) return scheduleIdle(30000);
      try { runGC(); } catch { /* */ }
      const pids = app.getAppMetrics().map((m) => m.pid);
      helper.call('trim', { pids }, 10000).then((n) => mark('reposo: memoria devuelta en ' + n + ' procesos')).catch(() => {});
    }, ms);
  }

  function endCapture() {
    scheduleIdle();
    for (const w of overlays.values()) if (!w.isDestroyed() && w.isVisible()) { w.hide(); w.webContents.send('overlay:reset'); }
    busy = false; shots = null;
  }
  ipcMain.on('overlay:painted', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || !busy) return;
    w.setOpacity(1);
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (w.displayId === d.id) { w.focus(); w.webContents.focus(); mark('capa visible'); if (firstPaint) { firstPaint(); firstPaint = null; } }
  });
  // el teclado sigue al ratón: Enter actúa en la pantalla que se está mirando. Si ya hay una zona elegida en otra, manda esa
  let activeOv = null;
  ipcMain.on('overlay:enter', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || !busy || (activeOv && activeOv !== e.sender)) return;
    for (const o of overlays.values()) if (!o.isDestroyed() && o.webContents !== e.sender) o.webContents.send('overlay:leave');
    if (!w.isFocused()) { w.focus(); w.webContents.focus(); }
  });
  ipcMain.on('overlay:idle', (e) => { if (activeOv === e.sender) activeOv = null; });
  // Enter en una pantalla en la que no está el ratón: se aplica a la que sí lo tiene
  ipcMain.on('overlay:confirm', () => { const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), w = overlays.get(d.id); if (busy && w && !w.isDestroyed()) w.webContents.send('overlay:confirm'); });
  ipcMain.on('overlay:active', (e) => { activeOv = e.sender; for (const w of overlays.values()) if (w.webContents !== e.sender) w.webContents.send('overlay:clear'); });
  ipcMain.on('overlay:cancel', () => endCapture());
  ipcMain.on('overlay:done', (e, r) => {
    const s = shots, flow = curFlow;
    endCapture();
    if (!s) return;
    handleDone(s, r, flow).catch((err) => { log('done', err); toast({ kind: 'error', title: 'Algo ha fallado', text: err.message }); });
  });

  async function handleDone(s, r, flow) {
    if (r.action === 'color') {
      copyText(r.hex);
      sound('shot');
      return toast({ kind: 'color', title: 'Color copiado', text: `${r.hex}  ·  ${r.rgb}`, color: r.hex });
    }
    if (r.action === 'pickScreen') {
      const d = screen.getAllDisplays().find((x) => x.id === r.displayId);
      if (!d) throw new Error('Esa pantalla ya no está conectada');
      const full = { x: 0, y: 0, w: d.bounds.width, h: d.bounds.height };
      if (flow.capture === 'record') return startRecording(d, full, flow);
      return finishCapture(flow, toImage(s.get(d.id) || (await grabDisplay(d))), { abs: { ...full, x: d.bounds.x, y: d.bounds.y } });
    }
    if (r.action === 'scroll') {
      const d = screen.getAllDisplays().find((x) => x.id === r.displayId);
      if (!d) throw new Error('Esa pantalla ya no está conectada');
      const viaFlow = flow && flow.capture === 'scroll';
      return startScroll(viaFlow ? flow : settings.flows.find((f) => f.capture === 'scroll') || null, d, { x: d.bounds.x + r.rect.x, y: d.bounds.y + r.rect.y, w: r.rect.w, h: r.rect.h }, viaFlow ? flow.steps : ['copy', 'edit']);
    }
    const g = s.get(r.displayId);
    if (!g) throw new Error('No hay imagen de esa pantalla');
    const d = g.display;
    if (r.action === 'record' || r.action === 'recordScreen') {
      setSettings({ record: { mic: !!r.mic, sys: !!r.sys } });
      const rect = r.action === 'recordScreen' ? { x: 0, y: 0, w: d.bounds.width, h: d.bounds.height } : r.rect;
      return startRecording(d, rect, flow);
    }
    const k = g.w / d.bounds.width;
    const img = toImage(g, r.rect.x * k, r.rect.y * k, r.rect.w * k, r.rect.h * k);
    const abs = { x: d.bounds.x + r.rect.x, y: d.bounds.y + r.rect.y, w: r.rect.w, h: r.rect.h };
    settings.capture.last = abs; saveSettings();
    const steps = {
      flow: flow ? flow.steps : ['copy'], copy: ['copy'], edit: ['edit'], pin: ['pin'], save: ['saveAs'],
      redact: ['redact', 'copy'], ocr: null,
    }[r.action];
    if (r.action === 'ocr' || (flow && flow.capture === 'ocr')) return ocrToClipboard(img);
    return finishCapture(flow, img, { abs }, steps || ['copy']);
  }

  async function ocrToClipboard(img) {
    try {
      const { text } = await ocrImage(img);
      if (!text.trim()) return toast({ kind: 'info', title: 'No se ha encontrado texto', text: 'Prueba con una zona más grande o con más contraste.' });
      copyText(text);
      sound('shot');
      return toast({ kind: 'text', title: 'Texto copiado', text });
    } catch (e) { return toast({ kind: 'error', title: 'OCR no disponible', text: e.message }); }
  }

  async function finishCapture(flow, img, ctx, stepsOverride) {
    const steps = stepsOverride || (flow && flow.steps) || ['copy'];
    if (flow && flow.capture === 'ocr') return ocrToClipboard(img);
    sound('shot');
    const outFirst = steps.includes('copy') && !steps.includes('redact') && !steps.includes('beautify');
    const copied = outFirst ? copyPng(img.toPNG()) : null; // lo más rápido posible al portapapeles
    const processing = steps.includes('redact') || steps.includes('beautify');
    const entry = addImage(img, flow && flow.id, processing);
    let final = null, extra = ctx.note || '';
    if (processing) {
      try {
        const lines = steps.includes('redact') ? (await ocrImage(img)).lines : null;
        const res = await processImage({ png: img.toPNG(), lines, cats: categoriesFor(settings.redact), style: settings.redact.style, beauty: steps.includes('beautify') ? settings.editor.beauty : null });
        final = Buffer.from(res.png);
        fs.mkdirSync(P.orig, { recursive: true }); fs.mkdirSync(P.docs, { recursive: true });
        fs.writeFileSync(origPath(entry.id), img.toPNG());
        writeJSON(docPath(entry.id), res.doc);
        const out = nativeImage.createFromBuffer(final);
        fs.writeFileSync(entry.file, encode(out, entry.file));
        const z = out.getSize();
        entry.w = z.width; entry.h = z.height; entry.edited = Date.now();
        writeThumb(entry.id, out);
        saveHistory(); notifyHome();
        if (steps.includes('redact')) extra += res.count ? ` · ${res.count} ${res.count === 1 ? 'dato oculto' : 'datos ocultos'}` : ' · sin datos sensibles';
      } catch (e) {
        log('procesado', e); extra = ' · no se pudo procesar';
        if (steps.includes('redact')) {
          // si había que ocultar datos y no se ha podido, la imagen sin tapar NO sale de aquí
          addToEditor(entry.id);
          toast({ kind: 'error', title: 'No se han podido ocultar los datos', text: 'No se ha copiado nada. La captura, sin tapar, está en la biblioteca.' });
          return entry;
        }
      }
      if (!steps.includes('edit')) addToEditor(entry.id);
    }
    const png = final || img.toPNG();
    let title = 'Guardado';
    for (const s of steps) {
      switch (s) {
        case 'copy': if (await (copied || copyPng(png))) title = 'Copiado al portapapeles'; else extra += ' · no se pudo copiar'; break;
        case 'copyPath': if (await copyText(entry.file)) title = 'Ruta copiada'; break;
        case 'pin': openPin(png, final ? null : ctx.abs); break;
        case 'edit': openEditor(entry.id); title = ctx.note ? 'Página capturada' : ''; break;
        case 'folder': shell.showItemInFolder(entry.file); break;
        case 'saveAs': {
          const res = await saveDialog({ title: 'Guardar captura', defaultPath: path.join(knownDir('desktop') || app.getPath('home'), path.basename(entry.file)), filters: [{ name: 'PNG', extensions: ['png'] }, { name: 'JPEG', extensions: ['jpg'] }] });
          if (!res.canceled && res.filePath) {
            try { fs.writeFileSync(res.filePath, encode(nativeImage.createFromBuffer(png), res.filePath)); title = 'Guardado en ' + path.basename(res.filePath); }
            catch (e) { log('guardar como', e.message); toast({ kind: 'error', title: 'No se puede guardar ahí', text: 'La captura sí está en la biblioteca. ' + e.message }); return entry; }
          }
          break;
        }
      }
    }
    if (title || relocated.has(entry.id)) toastCapture(entry, title, extra);
    return entry;
  }
  // «Guardar como» sin ventana delante puede abrirse detrás de las demás y parecer que no pasa nada: se le da una encima de todo
  async function saveDialog(opts) {
    const c = screen.getCursorScreenPoint(), a = screen.getDisplayNearestPoint(c).workArea;
    const w = new BrowserWindow({ x: Math.round(a.x + a.width / 2), y: Math.round(a.y + a.height / 3), width: 1, height: 1, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true });
    try { w.show(); w.focus(); return await dialog.showSaveDialog(w, opts); } finally { if (!w.isDestroyed()) w.destroy(); }
  }

  // ---------- procesado de imagen (ventana oculta con el motor del editor) ----------
  let procWin = null, procReady = null;
  const procJobs = new Map();
  function ensureProc() {
    if (procReady) return procReady;
    const job = (async () => {
      const ready = new Promise((r) => ipcMain.once('proc:ready', r));
      const w = await auxWindow('process.html', { width: 200, height: 200, skipTaskbar: true, webPreferences: { backgroundThrottling: false } });
      procWin = w;
      w.on('closed', () => { if (procWin === w) { procWin = null; procReady = null; } });
      await withTimeout(ready, 15000, 'motor de imagen');
    })();
    procReady = job;
    job.catch(() => { if (procReady === job) { procReady = null; if (procWin && !procWin.isDestroyed()) procWin.destroy(); } }); // la próxima vez se crea otro
    return job;
  }
  ipcMain.on('proc:icons-done', (e, r) => { const j = procJobs.get(r.rid); if (j) { procJobs.delete(r.rid); j.res(r); } });
  ipcMain.on('proc:done', (e, r) => { const j = procJobs.get(r.rid); if (j) { procJobs.delete(r.rid); r.error ? j.rej(new Error(r.error)) : j.res(r); } });
  const processImage = (job) => procCall('proc:run', job);
  async function procCall(ch, job) {
    await ensureProc();
    return new Promise((res, rej) => {
      const rid = newId();
      procJobs.set(rid, { res, rej });
      procWin.webContents.send(ch, { ...job, rid });
      setTimeout(() => { if (procJobs.has(rid)) { procJobs.delete(rid); rej(new Error('El procesado ha tardado demasiado')); } }, 30000);
    });
  }

  // ---------- cuenta atrás ----------
  let cdWin = null;
  async function countdown(secs, area) {
    if (!cdWin || cdWin.isDestroyed()) {
      cdWin = await auxWindow('countdown.html', { width: 220, height: 220, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, roundedCorners: false }, pageQuery());
      cdWin.setIgnoreMouseEvents(true);
      cdWin.setAlwaysOnTop(true, 'screen-saver');
      cdWin.setContentProtection(true);
      await cdWin.ready;
    }
    cdWin.setBounds({ x: Math.round(area.x + area.width / 2 - 110), y: Math.round(area.y + area.height / 2 - 110), width: 220, height: 220 });
    cdWin.webContents.send('cd:start', { secs });
    cdWin.showInactive();
    await new Promise((r) => setTimeout(r, secs * 1000));
    cdWin.hide();
    await new Promise((r) => setTimeout(r, 60));
  }

  // ---------- aviso flotante y sonidos ----------
  let toastWin = null, toastReady = null;
  const TW = 400, TH = 150;
  function ensureToast() {
    if (toastReady) return toastReady;
    toastReady = (async () => {
      const w = await auxWindow('toast.html', {
        width: TW, height: TH, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true,
        focusable: true, transparent: true, hasShadow: false, roundedCorners: false, webPreferences: { backgroundThrottling: false },
      }, pageQuery());
      w.setAlwaysOnTop(true, 'screen-saver');
      w.on('closed', () => { toastWin = null; toastReady = null; });
      toastWin = w;
      await w.ready;
    })();
    return toastReady;
  }
  async function toast(data) { try { await toast_(data); } catch (e) { log('aviso', e.message); } }
  async function toast_(data) {
    if (!settings.toast.on && !data.force && !['error', 'info'].includes(data.kind)) return;
    await ensureToast();
    if (!toastWin || toastWin.isDestroyed()) return;
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const wa = d.workArea, pos = settings.toast.pos || 'br', m = 8;
    const x = pos.endsWith('l') ? wa.x + m : wa.x + wa.width - TW - m;
    const y = pos.startsWith('t') ? wa.y + m : wa.y + wa.height - TH - m;
    toastWin.setBounds({ x, y, width: TW, height: TH });
    toastWin.webContents.send('toast:show', { ...data, pos, secs: settings.toast.secs || 5 });
    toastWin.showInactive();
  }
  function toastCapture(entry, title, extra = '') {
    let thumb = '';
    try { thumb = 'data:image/jpeg;base64,' + fs.readFileSync(thumbPath(entry.id)).toString('base64'); } catch { /* */ }
    const mv = relocated.get(entry.id);
    if (mv) {
      relocated.delete(entry.id);
      return toast({ kind: entry.kind === 'video' ? 'video' : 'capture', id: entry.id, force: true, title: 'Guardado en otra carpeta', text: `No se puede escribir en ${mv.from}. Está en ${mv.to}`, thumb });
    }
    toast({ kind: entry.kind === 'video' ? 'video' : 'capture', id: entry.id, title, text: `${entry.w} × ${entry.h}${entry.dur ? ' · ' + fmtDur(entry.dur) : ''}${extra}`, thumb });
  }
  function sound(kind, style) {
    const st = style || settings.sound;
    if (!st || st === 'off') return;
    let stamp = '';
    if (st === 'propio') { try { stamp = String(fs.statSync(settings.soundFile).mtimeMs); } catch { return; } }
    ensureToast().then(() => toastWin && !toastWin.isDestroyed() && toastWin.webContents.send('sound', { kind, style: st, stamp, vol: (settings.volume != null ? settings.volume : 70) / 100 }));
  }
  ipcMain.on('toast:hide', () => {
    scheduleIdle(); if (toastWin && !toastWin.isDestroyed()) toastWin.hide(); });
  ipcMain.on('toast:action', (e, { action, id }) => {
    if (toastWin && !toastWin.isDestroyed()) toastWin.hide();
    entryAction(action, id);
  });
  ipcMain.on('drag:file', (e, id) => {
    const en = findEntry(id);
    if (!en || !fs.existsSync(en.file)) return;
    let icon = nativeImage.createFromPath(thumbPath(id));
    if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(ROOT, 'res', 'icon-64.png'));
    else icon = icon.resize({ width: 96 });
    e.sender.startDrag({ file: en.file, icon });
  });

  function entryAction(action, id) {
    const e = findEntry(id);
    if (!e) return;
    switch (action) {
      case 'edit': return e.kind === 'video' ? shell.openPath(e.file) : openEditor(id);
      case 'open': return shell.openPath(e.file);
      case 'folder': return shell.showItemInFolder(e.file);
      case 'pin': { const img = nativeImage.createFromPath(e.file); if (!img.isEmpty()) openPin(img.toPNG(), null); return; }
      case 'copy': return e.kind === 'video' ? copyText(e.file) : copyPng(nativeImage.createFromPath(e.file).toPNG());
      case 'copyPath': return copyText(e.file);
      case 'redact': return openEditor(id, { redact: true });
      case 'fav': e.fav = !e.fav; saveHistory(); notifyHome(); return;
      case 'delete': {
        shell.trashItem(e.file).catch(() => {});
        for (const f of [thumbPath(id), origPath(id), docPath(id)]) fs.rm(f, { force: true }, () => {});
        history = history.filter((x) => x.id !== id);
        saveHistory(); notifyHome();
      }
    }
  }
  const fmtDur = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---------- editor (una ventana con pestañas) ----------
  let editorWin = null, editorOpening = null;
  const editorAlive = () => editorWin && !editorWin.isDestroyed();
  function openEditor(id, opts = {}) {
    const e = findEntry(id);
    if (!e) return;
    if (editorOpening) { editorOpening.then(() => openEditor(id, opts)); return; }
    if (editorAlive()) {
      editorWin.webContents.send('editor:add', { id, focus: true, redact: !!opts.redact });
      if (editorWin.isMinimized()) editorWin.restore();
      editorWin.show(); editorWin.focus();
      return;
    }
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const wa = d.workArea;
    const b = settings.ui.editorBounds;
    const valid = b && screen.getAllDisplays().some((x) => b.x < x.bounds.x + x.bounds.width && b.x + b.width > x.bounds.x && b.y < x.bounds.y + x.bounds.height && b.y + 40 > x.bounds.y);
    const iw = e.w / d.scaleFactor, ih = e.h / d.scaleFactor;
    const W = Math.round(Math.min(wa.width * 0.94, Math.max(1180, iw + 220)));
    const H = Math.round(Math.min(wa.height * 0.94, Math.max(740, ih + 260)));
    // en el proceso compartido: abre al instante (un proceso nuevo tarda segundos con el antivirus)
    const bounds = valid ? b : { width: W, height: H, x: Math.round(wa.x + (wa.width - W) / 2), y: Math.round(wa.y + (wa.height - H) / 2) };
    editorOpening = auxWindow('editor.html', {
      ...bounds, minWidth: 980, minHeight: 600, backgroundColor: bgColor(), title: 'Capto · Editor', icon: appIcon(),
      titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColors(), height: 46 },
    }, pageQuery({ id, redact: opts.redact ? '1' : '' })).then((win) => {
      editorWin = win;
      setupEditor(win, bounds, valid);
    }).catch((err) => log('editor', err)).finally(() => { editorOpening = null; });
  }
  function setupEditor(win, bounds, valid) {
    win.setBounds(bounds);
    if (valid && settings.ui.editorMax) win.maximize();
    // visible desde ya pero transparente: las ventanas ocultas se cargan con prioridad baja
    win.setOpacity(0); win.show();
    mark('editor: creado');
    win.ready.then(() => { mark('editor: cargado'); if (!win.isDestroyed()) { win.setOpacity(1); win.focus(); } });
    let bt = null;
    const keep = () => { clearTimeout(bt); bt = setTimeout(() => { if (win.isDestroyed()) return; settings.ui.editorMax = win.isMaximized(); if (!win.isMaximized() && !win.isMinimized()) settings.ui.editorBounds = win.getBounds(); saveSettings(); }, 400); };
    win.on('resize', keep); win.on('move', keep);
    win.on('close', (ev) => {
      if (win.allowClose) return;
      ev.preventDefault();
      win.webContents.send('editor:closing');
      clearTimeout(win.closeTimer);
      win.closeTimer = setTimeout(() => { if (!win.isDestroyed()) { win.allowClose = true; win.close(); } }, 15000);
    });
    win.on('closed', () => { if (editorWin === win) editorWin = null; scheduleIdle(); });
    win.on('minimize', () => scheduleIdle());
  }
  // con el editor abierto, cada captura nueva se añade como pestaña (sin quitarle el foco a nadie)
  function addToEditor(id) { if (editorAlive()) editorWin.webContents.send('editor:add', { id, focus: false }); }
  // algo no se ha podido guardar: la ventana se queda abierta para no perder los cambios
  ipcMain.on('editor:close-wait', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) clearTimeout(w.closeTimer); });
  ipcMain.on('editor:close-ok', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) { w.allowClose = true; w.close(); } });
  ipcMain.on('editor:done', (e, { id, last }) => { const en = findEntry(id); if (en && (last || relocated.has(id))) setTimeout(() => toastCapture(en, 'Guardada y copiada'), 150); });
  ipcMain.handle('editor:prefs', () => ({ editor: settings.editor, redact: settings.redact }));
  ipcMain.handle('editor:load', (e, id) => {
    const en = findEntry(id);
    if (!en) throw new Error('La captura ya no existe');
    const src = fs.existsSync(origPath(id)) ? origPath(id) : en.file;
    return { png: fs.readFileSync(src), doc: readJSON(docPath(id), null), name: path.basename(en.file), at: en.at, w: en.w, h: en.h, thumb: publicEntry(en).thumbUrl };
  });
  ipcMain.handle('editor:save', (e, { id, png, doc }) => {
    const en = findEntry(id);
    if (!en) throw new Error('La captura ya no existe');
    fs.mkdirSync(P.orig, { recursive: true }); fs.mkdirSync(P.docs, { recursive: true });
    if (!fs.existsSync(origPath(id))) {
      const o = nativeImage.createFromPath(en.file);
      if (!o.isEmpty()) fs.writeFileSync(origPath(id), o.toPNG());
    }
    const img = nativeImage.createFromBuffer(Buffer.from(png));
    if (img.isEmpty()) throw new Error('la imagen ha salido vacía');
    const data = encode(img, en.file);
    try { fs.mkdirSync(path.dirname(en.file), { recursive: true }); fs.writeFileSync(en.file, data); }
    catch (err) { log('editor: no se pudo escribir en ' + en.file, err.message); en.file = store(id, path.extname(en.file).slice(1) || 'png', 'captura', data); }
    writeJSON(docPath(id), doc);
    const s = img.getSize();
    en.w = s.width; en.h = s.height; en.edited = Date.now();
    writeThumb(id, img);
    saveHistory(); notifyHome();
    return { thumb: publicEntry(en).thumbUrl };
  });
  // ---------- imágenes de fuera ----------
  async function importImage(bytes) {
    let img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) img = nativeImage.createFromBuffer(Buffer.from((await procCall('proc:decode', { bytes })).png));
    if (img.isEmpty()) throw new Error('la imagen está vacía');
    const e = addImage(img, null, true);
    openEditor(e.id);
    return e.id;
  }
  async function clipboardImage() {
    for (const it of await clipboard.read()) {
      const t = it.types.find((x) => x === 'image/png') || it.types.find((x) => x.startsWith('image/'));
      if (t) return Buffer.from(await (await it.getType(t)).arrayBuffer());
    }
    return null;
  }
  async function importClipboard() {
    try {
      const b = await clipboardImage();
      if (!b) return toast({ kind: 'info', title: 'No hay ninguna imagen copiada', text: 'Copia una imagen y vuelve a probar.' });
      await importImage(b);
    } catch (e) { log('portapapeles', e); toast({ kind: 'error', title: 'No se ha podido abrir la imagen copiada', text: e.message }); }
  }
  async function importDialog(win) {
    const opts = { title: 'Abrir imagen', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'ico'] }] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (!r.canceled) for (const p of r.filePaths) { try { await importImage(fs.readFileSync(p)); } catch (e) { log('abrir imagen', e); toast({ kind: 'error', title: 'No se ha podido abrir ' + path.basename(p), text: e.message }); } }
  }
  ipcMain.handle('import:bytes', (e, b) => importImage(b));
  ipcMain.handle('import:dialog', (e) => importDialog(BrowserWindow.fromWebContents(e.sender)));
  ipcMain.handle('clip:image', () => clipboardImage());
  // otra captura para insertarla: tal y como quedó (con lo tapado, tapado), nunca la original
  ipcMain.handle('editor:asset', (e, id) => { const en = findEntry(id); if (!en || en.kind !== 'image') throw new Error('La captura ya no existe'); return fs.readFileSync(en.file); });
  ipcMain.handle('editor:ocr-png', (e, png) => ocrImage(nativeImage.createFromBuffer(Buffer.from(png))));
  ipcMain.handle('editor:copy', async (e, png) => { return copyPng(Buffer.from(png)); });
  ipcMain.handle('editor:saveas', async (e, { png, name }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showSaveDialog(win, { title: 'Guardar como', defaultPath: path.join(app.getPath('desktop'), (name || 'captura').replace(/\.\w+$/, '') + '.png'), filters: [{ name: 'PNG', extensions: ['png'] }, { name: 'JPEG', extensions: ['jpg'] }] });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, encode(nativeImage.createFromBuffer(Buffer.from(png)), res.filePath));
    return res.filePath;
  });
  ipcMain.handle('editor:pin', (e, png) => { openPin(Buffer.from(png), null); return true; });
  ipcMain.handle('editor:ocr', async (e, id) => {
    const en = findEntry(id);
    if (!en) throw new Error('La captura ya no existe');
    return ocrImage(entryImage(en));
  });
  ipcMain.on('prefs:editor', (e, patch) => { settings.editor = merge(settings.editor, patch); saveSettings(); });

  // ---------- capturas fijadas (siempre encima) ----------
  const pins = new Map();
  function openPin(png, abs) {
    const img = nativeImage.createFromBuffer(Buffer.from(png));
    const sz = img.getSize();
    const cur = screen.getCursorScreenPoint();
    const d = abs ? screen.getDisplayMatching({ x: Math.round(abs.x), y: Math.round(abs.y), width: Math.max(1, Math.round(abs.w)), height: Math.max(1, Math.round(abs.h)) }) : screen.getDisplayNearestPoint(cur);
    const wa = d.workArea;
    let w = abs ? abs.w : sz.width / d.scaleFactor, h = abs ? abs.h : sz.height / d.scaleFactor;
    const f = Math.min(1, (wa.width * 0.8) / w, (wa.height * 0.8) / h);
    w = Math.max(24, Math.round(w * f)); h = Math.max(24, Math.round(h * f));
    const x = abs ? Math.round(abs.x) : Math.round(Math.min(Math.max(cur.x - w / 2, wa.x), wa.x + wa.width - w));
    const y = abs ? Math.round(abs.y) : Math.round(Math.min(Math.max(cur.y - h / 2, wa.y), wa.y + wa.height - h));
    auxWindow('pin.html', {
      x, y, width: w, height: h, useContentSize: true, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: true, backgroundColor: '#000000',
      roundedCorners: false, title: 'Capto · Fijada',
    }).then(async (win) => {
      win.setAlwaysOnTop(true, 'floating');
      const wcId = win.webContents.id;
      pins.set(wcId, { png: Buffer.from(png), win, ratio: w / h, baseW: w });
      win.on('closed', () => pins.delete(wcId));
      await win.ready;
      win.setBounds({ x, y, width: w, height: h });
      win.show();
    }).catch((e) => log('fijar', e));
  }
  const pinOf = (e) => pins.get(e.sender.id);
  ipcMain.handle('pin:get', (e) => pinOf(e)?.png);
  ipcMain.on('pin:zoom', (e, dir) => {
    const p = pinOf(e); if (!p) return;
    const [w] = p.win.getContentSize();
    const nw = Math.max(40, Math.min(6000, Math.round(w * (dir > 0 ? 1.1 : 1 / 1.1))));
    p.win.setContentSize(nw, Math.round(nw / p.ratio));
  });
  ipcMain.on('pin:reset', (e) => { const p = pinOf(e); if (p) p.win.setContentSize(Math.round(p.baseW), Math.round(p.baseW / p.ratio)); });
  ipcMain.on('pin:opacity', (e, dir) => { const p = pinOf(e); if (p) p.win.setOpacity(Math.max(0.2, Math.min(1, p.win.getOpacity() + dir * 0.1))); });
  ipcMain.on('pin:close', (e) => { const p = pinOf(e); if (p) p.win.close(); });
  ipcMain.on('pin:drag', (e, on) => {
    const p = pinOf(e); if (!p) return;
    clearInterval(p.drag);
    if (!on) return;
    const c0 = screen.getCursorScreenPoint();
    const [wx, wy] = p.win.getPosition();
    const [cw, ch] = p.win.getContentSize();
    p.drag = setInterval(() => {
      if (p.win.isDestroyed()) return clearInterval(p.drag);
      const c = screen.getCursorScreenPoint();
      p.win.setBounds({ x: wx + c.x - c0.x, y: wy + c.y - c0.y, width: cw, height: ch });
    }, 8);
  });
  ipcMain.on('pin:menu', (e) => {
    const p = pinOf(e); if (!p) return;
    Menu.buildFromTemplate([
      { label: 'Copiar', click: () => copyPng(p.png) },
      { label: 'Guardar como…', click: async () => { const r = await dialog.showSaveDialog(p.win, { defaultPath: path.join(app.getPath('desktop'), `Capto_${stampParts().fecha}.png`), filters: [{ name: 'PNG', extensions: ['png'] }] }); if (!r.canceled && r.filePath) fs.writeFileSync(r.filePath, p.png); } },
      { type: 'separator' },
      { label: 'Tamaño original', click: () => p.win.setContentSize(Math.round(p.baseW), Math.round(p.baseW / p.ratio)) },
      { label: 'Opacidad', submenu: [100, 80, 60, 40].map((v) => ({ label: v + ' %', click: () => p.win.setOpacity(v / 100) })) },
      { type: 'separator' },
      { label: 'Cerrar', click: () => p.win.close() },
      { label: 'Cerrar todas las fijadas', click: () => { for (const q of [...pins.values()]) q.win.close(); } },
    ]).popup({ window: p.win });
  });

  // ---------- grabación de pantalla ----------
  let rec = null, pendingSource = null, pendingAudio = false, recWarm = null;
  // el grabador ya no se deja precargado: en el proceso compartido se crea en un momento
  function warmRecorder() { /* sin precarga */ }

  // las fuentes se piden en cada grabación: sus números cambian al conectar o girar monitores y una lista vieja graba otra pantalla.
  // Si se acaban de pedir (mientras se elegía la zona) se aprovechan
  let sourcesJob = null, sourcesAt = 0;
  function loadSources() {
    if (sourcesJob && Date.now() - sourcesAt < 1500) return sourcesJob;
    sourcesAt = Date.now();
    const job = withTimeout(desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 64, height: 64 } }), 10000, 'lista de pantallas');
    sourcesJob = job;
    job.catch(() => { if (sourcesJob === job) sourcesJob = null; });
    return job;
  }
  let layoutAt = 0; // último cambio de monitores
  async function screenSource(d) {
    let srcs = null;
    if (sourcesJob && sourcesAt > layoutAt && Date.now() - sourcesAt < 60000) srcs = await sourcesJob.catch(() => null);
    if (!srcs || !srcs.some((x) => x.display_id === String(d.id))) { sourcesJob = null; srcs = await loadSources(); }
    return sourceFor(d, srcs);
  }

  async function startRecording(d, rect, flow) {
    if (rec) return;
    try { return await startRecording_(d, rect, flow); } catch (e) {
      log('grabar', e);
      if (rec) closeRecording();
      toast({ kind: 'error', title: 'No se pudo empezar a grabar', text: e.message });
    }
  }
  async function startRecording_(d, rect, flow) {
    const t0 = Date.now();
    rect = { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) };
    // se reserva desde ya: pulsar dos veces no debe empezar dos grabaciones
    const me = rec = { started: 0, pausedAt: 0, pausedTotal: 0, flow };
    const source = await screenSource(d);
    if (rec !== me) return;
    mark(`fuentes de grabación en ${Date.now() - t0} ms`);
    pendingSource = source; pendingAudio = !!settings.record.sys;
    setSettings({ record: { last: { displayId: d.id, bounds: d.bounds, rect } } });
    const abs = { x: d.bounds.x + rect.x, y: d.bounds.y + rect.y, w: rect.w, h: rect.h };
    const full = rect.w >= d.bounds.width - 2 && rect.h >= d.bounds.height - 2;
    Object.assign(rec, { abs, cfg: { rect, bounds: d.bounds, scale: d.scaleFactor, mic: !!settings.record.mic, sys: !!settings.record.sys, fps: settings.record.fps || 30, quality: settings.record.quality, sourceId: source.id } });
    log('se graba la pantalla', { id: d.id, nombre: d.label, bounds: d.bounds, fuente: source.id, display_id: source.display_id, rect });

    if (!full) {
      const B = 3;
      const frame = await auxWindow('recframe.html', {
        x: abs.x - B, y: abs.y - B, width: abs.w + B * 2, height: abs.h + B * 2, frame: false, transparent: true, resizable: false, movable: false,
        focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, roundedCorners: false, enableLargerThanScreen: true,
      });
      if (rec !== me) { frame.destroy(); return; }
      rec.frame = frame;
      rec.frame.setIgnoreMouseEvents(true);
      rec.frame.setAlwaysOnTop(true, 'screen-saver');
      rec.frame.setBounds({ x: abs.x - B, y: abs.y - B, width: abs.w + B * 2, height: abs.h + B * 2 });
    }
    const BW = 330, BH = 52, wa = d.workArea;
    let bx = Math.round(abs.x + abs.w / 2 - BW / 2), by = abs.y + abs.h + 11;
    if (full || by + BH > wa.y + wa.height) by = abs.y - 11 - BH;
    if (full || by < wa.y) by = Math.min(abs.y + abs.h, wa.y + wa.height) - BH - 16;
    bx = Math.max(wa.x + 4, Math.min(bx, wa.x + wa.width - BW - 4));
    const bar = await auxWindow('recbar.html', {
      x: bx, y: by, width: BW, height: BH, frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true,
      hasShadow: false, roundedCorners: false, focusable: true,
    }, pageQuery());
    if (rec !== me) { bar.destroy(); return; }
    rec.bar = bar;
    mark('grabación: barra creada');
    rec.bar.setAlwaysOnTop(true, 'screen-saver');
    rec.bar.setContentProtection(true); // la barra no sale en el vídeo
    rec.bar.setBounds({ x: bx, y: by, width: BW, height: BH });
    await withTimeout(rec.bar.ready, 12000, 'barra de grabación');
    if (rec !== me) return;
    rec.bar.webContents.send('rec:preparing');
    rec.bar.showInactive();

    if (settings.record.countdown > 0) await countdown(settings.record.countdown, { x: abs.x, y: abs.y, width: abs.w, height: abs.h });
    if (rec !== me) return;
    // el grabador va en el proceso compartido (crear un proceso nuevo cuesta segundos con el antivirus);
    // la barra ya está visible, así que Chromium no lo trata como «en segundo plano»
    const rw = await auxWindow('recorder.html', { width: 320, height: 200, skipTaskbar: true, webPreferences: { backgroundThrottling: false } });
    if (rec !== me) { rw.destroy(); return; }
    rec.win = rw;
    rw.webContents.on('render-process-gone', (e, i) => { if (rec !== me) return; log('grabador caído', i); closeRecording(); toast({ kind: 'error', title: 'La grabación se ha interrumpido', text: 'El grabador se ha cerrado de forma inesperada.' }); });
    mark('grabación: grabador creado');
    await withTimeout(rw.ready, 12000, 'grabador');
    mark('grabación: grabador cargado');
    if (rec && rec.win === rw && !rw.isDestroyed()) rw.webContents.send('rec:go', rec.cfg);
    updateTray();
  }
  ipcMain.handle('rec:started', (e, info) => {
    if (!rec) return;
    rec.started = Date.now(); rec.info = info;
    mark('grabación: empieza');
    log('grabando', info);
    sound('start');
    if (rec.frame) rec.frame.showInactive();
    rec.bar.showInactive();
    rec.bar.webContents.send('rec:state', { started: rec.started, paused: false, pausedTotal: 0 });
  });
  function stopRecording() {
    if (!rec || rec.stopping) return;
    if (!rec.started || !rec.win || rec.win.isDestroyed()) { closeRecording(); return toast({ kind: 'info', title: 'Grabación cancelada', text: 'Aún no había empezado.' }); }
    rec.stopping = true; rec.stoppedAt = Date.now();
    const me = rec;
    setTimeout(() => { if (rec === me) { log('la grabación no se ha llegado a guardar'); closeRecording(); toast({ kind: 'error', title: 'No se ha podido guardar la grabación', text: 'El grabador no responde.' }); } }, 120000);
    rec.win.webContents.send('rec:stop');
    rec.bar.webContents.send('rec:saving');
    if (rec.frame && !rec.frame.isDestroyed()) rec.frame.hide();
  }
  function closeRecording() {
    if (!rec) return;
    scheduleIdle();
    for (const w of [rec.frame, rec.bar, rec.win]) if (w && !w.isDestroyed()) w.destroy();
    rec = null; pendingSource = null;
    updateTray();
  }
  ipcMain.on('rec:stop', () => stopRecording());
  ipcMain.on('rec:cancel', () => { if (rec) { rec.cancelled = true; closeRecording(); } });
  ipcMain.on('rec:pause', () => {
    if (!rec || !rec.started || rec.stopping) return;
    if (rec.pausedAt) { rec.pausedTotal += Date.now() - rec.pausedAt; rec.pausedAt = 0; rec.win.webContents.send('rec:resume'); }
    else { rec.pausedAt = Date.now(); rec.win.webContents.send('rec:pause'); }
    rec.bar.webContents.send('rec:state', { started: rec.started, paused: !!rec.pausedAt, pausedAt: rec.pausedAt, pausedTotal: rec.pausedTotal });
  });
  ipcMain.on('rec:log', (e, m) => log('grabador', m));
  ipcMain.on('rec:error', (e, msg) => {
    log('rec error', msg);
    closeRecording();
    toast({ kind: 'error', title: 'No se pudo grabar', text: msg });
  });
  // mueve un archivo a otra carpeta sin pisar nada (si es otra unidad, copia y borra)
  function moveFile(src, dstDir) {
    if (path.resolve(path.dirname(src)).toLowerCase() === path.resolve(dstDir).toLowerCase()) return src;
    fs.mkdirSync(dstDir, { recursive: true });
    const ext = path.extname(src), stem = path.basename(src, ext);
    let dst = path.join(dstDir, stem + ext), i = 2;
    while (fs.existsSync(dst)) dst = path.join(dstDir, `${stem}_${i++}${ext}`);
    try { fs.renameSync(src, dst); } catch {
      fs.copyFileSync(src, dst);
      try { fs.unlinkSync(src); } catch (e) { log('queda una copia en la carpeta de siempre', e.message); }
    }
    return dst;
  }
  const trustedFolders = () => (settings.files.trusted || []).filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  let askQueue = Promise.resolve();
  // enseña la ventana con SOLO las carpetas de confianza; devuelve la elegida (o null si se cierra con Esc)
  function askFolder(entry, list) {
    askQueue = askQueue.catch(() => {}).then(async () => {
      const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), wa = d.workArea;
      const W = 500, H = 246 + Math.max(1, Math.min(list.length, 7)) * 58;
      const win = await auxWindow('savepick.html', {
        width: W, height: H, x: Math.round(wa.x + (wa.width - W) / 2), y: Math.round(wa.y + (wa.height - H) / 2),
        frame: false, transparent: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        alwaysOnTop: true, hasShadow: false, roundedCorners: false, focusable: true, title: 'Capto',
      }, pageQuery());
      win.setAlwaysOnTop(true, 'screen-saver');
      await win.ready;
      let thumb = '', size = 0;
      try { thumb = 'data:image/jpeg;base64,' + fs.readFileSync(thumbPath(entry.id)).toString('base64'); } catch { /* */ }
      try { size = fs.statSync(entry.file).size; } catch { /* */ }
      return new Promise((resolve) => {
        let done = false;
        const finish = (folder) => { if (done) return; done = true; ipcMain.removeListener('savepick:choose', onChoose); ipcMain.removeListener('savepick:add', onAdd); if (!win.isDestroyed()) win.destroy(); resolve(folder); };
        const onChoose = (ev, folder) => { if (ev.sender === win.webContents) finish(folder); };
        // añadir una carpeta de confianza en el momento y guardar en ella
        const onAdd = async (ev) => {
          if (ev.sender !== win.webContents) return;
          const p = await pickFolder(win, 'trusted');
          if (p) finish(p);
        };
        ipcMain.on('savepick:add', onAdd);
        ipcMain.on('savepick:choose', onChoose);
        win.on('closed', () => finish(null));
        win.webContents.send('savepick:show', {
          name: path.basename(entry.file), dur: entry.dur, size, thumb, w: entry.w, h: entry.h,
          fallback: path.dirname(entry.file),
          folders: list.map((p) => ({ path: p, name: path.basename(p) || p, parent: path.dirname(p) })),
        });
        win.show(); win.focus();
      });
    });
    return askQueue;
  }

  ipcMain.handle('rec:save', (e, { buf, ext, thumb, w, h, extra = 0 }) => {
    if (!rec || rec.cancelled) return;
    if (!buf || !buf.length) { log('grabación vacía', rec.info); closeRecording(); toast({ kind: 'error', title: 'La grabación ha salido vacía', text: 'Prueba a grabar unos segundos más o con otra zona.' }); return; }
    const end = rec.stoppedAt || Date.now();
    const dur = Math.max(0, end - rec.started - rec.pausedTotal - (rec.pausedAt ? end - rec.pausedAt : 0) + Math.round(extra));
    const id = newId();
    const file = store(id, ext, 'video', Buffer.from(buf));
    try { if (thumb) writeThumb(id, nativeImage.createFromDataURL(thumb)); } catch (err) { log('thumb', err); }
    const entry = { id, kind: 'video', file, w, h, at: Date.now(), dur, flow: rec.flow && rec.flow.id };
    history.unshift(entry);
    saveHistory(); notifyHome();
    const steps = (rec.flow && rec.flow.steps) || [];
    const ask = !!settings.record.askFolder;
    closeRecording();
    sound('stop');
    // el vídeo ya está a salvo en la carpeta por defecto; si hay que preguntar, se mueve después a la elegida
    (async () => {
      let where = '';
      if (ask) {
        try {
          const chosen = await askFolder(entry, trustedFolders());
          if (chosen) { entry.file = moveFile(entry.file, chosen); saveHistory(); notifyHome(); where = ' · en ' + (path.basename(chosen) || chosen); }
        } catch (err) { log('preguntar carpeta', err); where = ' · no se pudo mover, sigue en su carpeta'; }
      }
      if (steps.includes('copyPath')) copyText(entry.file);
      if (steps.includes('folder')) shell.showItemInFolder(entry.file);
      if (steps.includes('open')) shell.openPath(entry.file);
      toastCapture(entry, 'Vídeo guardado', where);
    })();
    return true;
  });

  // ---------- ventana principal ----------
  let homeWin = null, homeOpening = null;
  function openHome(section) {
    mark('principal: pedida');
    if (homeOpening) { homeOpening.then(() => openHome(section)); return; }
    if (homeWin && !homeWin.isDestroyed()) {
      if (homeWin.isMinimized()) homeWin.restore();
      homeWin.show(); homeWin.focus();
      if (section) homeWin.webContents.send('home:section', section);
      return;
    }
    const b = settings.ui.bounds;
    const valid = b && screen.getAllDisplays().some((d) => b.x < d.bounds.x + d.bounds.width && b.x + b.width > d.bounds.x && b.y < d.bounds.y + d.bounds.height && b.y + 40 > d.bounds.y);
    const d0 = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const bounds = valid ? b : { width: 1180, height: 780, x: Math.round(d0.x + (d0.width - 1180) / 2), y: Math.round(d0.y + (d0.height - 780) / 2) };
    homeOpening = auxWindow('home.html', {
      ...bounds, minWidth: 760, minHeight: 500, backgroundColor: bgColor(), title: 'Capto', icon: appIcon(),
      titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColors(), height: 54 },
    }, pageQuery({ section: section || '' })).then((w) => { homeWin = w; setupHome(w, bounds, valid); })
      .catch((err) => log('principal', err)).finally(() => { homeOpening = null; });
  }
  function setupHome(hw, bounds, valid) { // hw === homeWin (la variable de fuera, que se limpia al cerrar)
    homeWin.setBounds(bounds);
    if (valid && settings.ui.maximized) homeWin.maximize();
    homeWin.setOpacity(0); homeWin.show();
    mark('principal: creada');
    homeWin.ready.then(() => { mark('principal: cargada'); if (homeWin && !homeWin.isDestroyed()) { homeWin.setOpacity(1); homeWin.focus(); } });
    let bt = null;
    const keep = () => { clearTimeout(bt); bt = setTimeout(() => { if (!homeWin || homeWin.isDestroyed()) return; settings.ui.maximized = homeWin.isMaximized(); if (!homeWin.isMaximized() && !homeWin.isMinimized()) settings.ui.bounds = homeWin.getBounds(); saveSettings(); }, 400); };
    homeWin.on('resize', keep); homeWin.on('move', keep);
    homeWin.on('closed', () => { homeWin = null; scheduleIdle(); });
    homeWin.on('minimize', () => scheduleIdle());
  }
  ipcMain.handle('lib:list', () => history.filter((e) => fs.existsSync(e.file)).map(publicEntry));
  ipcMain.on('lib:action', (e, { action, id }) => entryAction(action, id));
  ipcMain.on('flows:run', (e, id) => {
    // desde la ventana principal se aparta la ventana para que no salga en la captura
    const w = BrowserWindow.fromWebContents(e.sender);
    const f = flowById(id);
    if (w && w.isVisible() && f && f.capture !== 'color') { w.minimize(); setTimeout(() => runFlow(id, true).catch((err) => log('flows:run', err)), 300); } else runFlow(id, true).catch((err) => log('flows:run', err));
  });
  ipcMain.on('app:open-folder', (e, kind) => { const dir = kind === 'videos' ? (settings.files.videoFolder || settings.files.folder) : settings.files.folder; fs.mkdirSync(dir, { recursive: true }); shell.openPath(dir); });

  // ---------- ajustes (IPC) ----------
  const hotkeyStatus = {};
  // Un atajo es «Ctrl+Mayús+<tecla>». Letras, números, F1–F24 y teclas con nombre los registra Electron; los signos
  // de puntuación (<, >, ,, ., -…) se registran con Windows desde el ayudante, que resuelve la tecla física con
  // la disposición de teclado real (Electron los fija a un teclado americano y en uno español fallaban).
  const splitAccel = (acc) => { const key = acc.endsWith('+') ? '+' : acc.split('+').pop(); return { key, mods: acc.slice(0, acc.length - key.length).split('+').filter(Boolean) }; };
  const isNativeKey = (key) => key === 'IntlBackslash' || (key.length === 1 && !/[A-Za-z0-9]/.test(key));
  let hotkeysReady = Promise.resolve();
  function registerHotkeys(suspend = false) {
    globalShortcut.unregisterAll();
    for (const k of Object.keys(hotkeyStatus)) delete hotkeyStatus[k];
    const used = new Set(), native = [];
    if (!suspend) for (const f of settings.flows) {
      if (!f.on || !f.hotkey) continue;
      if (used.has(f.hotkey)) { hotkeyStatus[f.id] = 'dup'; continue; }
      used.add(f.hotkey);
      const { key, mods } = splitAccel(f.hotkey);
      if (isNativeKey(key)) { native.push({ id: f.id, key, ctrl: mods.some((m) => /^(ctrl|control|commandorcontrol|cmdorctrl)$/i.test(m)), alt: mods.some((m) => /^(alt|option)$/i.test(m)), shift: mods.some((m) => /^shift$/i.test(m)) }); continue; }
      let ok = false;
      try { ok = globalShortcut.register(f.hotkey, () => runFlow(f.id)); } catch { ok = false; }
      hotkeyStatus[f.id] = ok ? 'ok' : 'fail';
    }
    // el ayudante sustituye siempre su lista anterior (con una lista vacía quita los suyos)
    hotkeysReady = helper.p
      ? helper.call('hotkeys', { list: native }, 5000).then((r) => { for (const n of native) hotkeyStatus[n.id] = r && r[n.id] ? 'ok' : 'fail'; }).catch(() => { for (const n of native) hotkeyStatus[n.id] = 'fail'; })
      : Promise.resolve(void native.forEach((n) => { hotkeyStatus[n.id] = 'fail'; }));
    return hotkeysReady;
  }
  const SNIP_KEY = 'HKCU\\Control Panel\\Keyboard';
  // consultar el registro lanza reg.exe (con el antivirus, ~1 s): se mira una vez y se guarda
  let snipCache = null;
  const checkSnipping = () => new Promise((res) => execFile('reg', ['query', SNIP_KEY, '/v', 'PrintScreenKeyForSnippingEnabled'], { windowsHide: true }, (err, out) => { snipCache = !err && /0x1\b/.test(out || ''); res(snipCache); }));
  const snippingOwnsPrtSc = () => (snipCache !== null ? Promise.resolve(snipCache) : checkSnipping());
  // tamaño de la biblioteca: mirar cientos de archivos en cada clic de Ajustes se nota (y mucho en carpetas de red)
  let statsCache = null;
  function stats() {
    if (statsCache) return statsCache;
    let bytes = 0;
    for (const e of history) { try { bytes += fs.statSync(e.file).size; } catch { /* */ } }
    return statsCache = { count: history.length, images: history.filter((e) => e.kind === 'image').length, videos: history.filter((e) => e.kind === 'video').length, bytes };
  }
  async function settingsState() {
    const sn = await snippingOwnsPrtSc();
    return { settings, hotkeyStatus, snipping: sn, version: app.getVersion(), ocr: helper.info, stats: stats(), categories: CATEGORIES, levels: LEVELS };
  }
  // diagnóstico: comprueba cada pieza de la que depende Capto y lo cuenta en claro (sirve para entender qué pasa en otro equipo)
  async function diagnose() {
    const items = [];
    const add = (k, ok, text) => items.push({ k, ok, text });
    const timed = async (fn) => { const t = Date.now(); const v = await fn(); return [v, Date.now() - t]; };
    add('Versión', true, `Capto ${app.getVersion()} · Electron ${process.versions.electron} · Windows ${os.release()} (${os.arch()})${app.isPackaged ? '' : ' · desarrollo'}`);
    const ds = screen.getAllDisplays();
    add('Pantallas', true, ds.map((d) => `${d.bounds.width}×${d.bounds.height} al ${Math.round(d.scaleFactor * 100)} %`).join(' · '));
    if (!helper.p) add('Ayudante nativo', false, `no está en marcha (${helper.kind || 'sin arrancar'}${helper.exeFailed ? '; el programa compilado no se puede ejecutar: ¿lo bloquea un antivirus?' : ''}). Las capturas funcionan en modo lento y sin detectar ventanas ni leer texto`);
    else {
      add('Ayudante nativo', helper.exeFailed ? 'warn' : true, `${helper.kind === 'compilado' ? 'programa compilado' : 'PowerShell (plan B)'}${helper.restarts ? ' · se ha reiniciado ' + helper.restarts + ' vez/veces' : ''}`);
      try { const [, ms] = await timed(() => helper.call('grab', { x: 0, y: 0, w: 8, h: 8 }, 5000)); add('Captura rápida de pantalla', ms < 1500, ms + ' ms'); }
      catch (err) { add('Captura rápida de pantalla', false, err.message + ' (se usa el método lento)'); }
      try { const [w, ms] = await timed(() => helper.call('windows', { skip: [process.pid] }, 5000)); add('Detección de ventanas', true, `${w.length} ventanas en ${ms} ms`); }
      catch (err) { add('Detección de ventanas', false, err.message); }
      try { const i = await helper.call('info', {}, 10000); add('Leer texto (OCR de Windows)', !!i.ocr, i.ocr ? 'idiomas: ' + i.langs.join(', ') : 'no hay ningún idioma de OCR instalado en Windows (Configuración → Hora e idioma → Idioma)'); }
      catch (err) { add('Leer texto (OCR de Windows)', false, err.message); }
    }
    try {
      await withTimeout(ensureToast(), 8000, 'aviso');
      const v = JSON.parse(await withTimeout(toastWin.webContents.executeJavaScript("JSON.stringify({ mp4: MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.640033'), webm: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') })"), 4000, 'vídeo'));
      add('Grabar vídeo', v.mp4 || v.webm, v.mp4 ? 'MP4 (H.264)' : v.webm ? 'solo WebM: Windows no tiene el códec H.264 (¿edición N sin «Media Feature Pack»?)' : 'este equipo no puede grabar vídeo');
    } catch (err) { add('Grabar vídeo', 'warn', 'no se pudo comprobar: ' + err.message); }
    const hk = settings.flows.filter((f) => f.on && f.hotkey);
    const bad = hk.filter((f) => hotkeyStatus[f.id] !== 'ok');
    add('Atajos de teclado', bad.length ? 'warn' : true, hk.length ? (bad.length ? bad.map((f) => `${f.name} (${f.hotkey}): ${hotkeyStatus[f.id] === 'dup' ? 'repetido' : 'lo usa otra aplicación'}`).join(' · ') : `${hk.length} registrados`) : 'ninguno configurado');
    try {
      const srcs = await loadSources(), miss = ds.filter((d) => !srcs.some((x) => x.display_id === String(d.id)));
      add('Reconocer las pantallas', miss.length && ds.length > 1 ? 'warn' : true, miss.length && ds.length > 1 ? 'Windows no identifica ' + miss.length + ' de ' + ds.length + ': se reconocen por su imagen' : ds.length + ' de ' + ds.length + ' identificadas');
    } catch (err) { add('Reconocer las pantallas', false, err.message); }
    for (const [k, dir] of [['Carpeta de capturas', settings.files.folder], ['Carpeta de vídeos', settings.files.videoFolder || settings.files.folder]]) {
      const err = cantWrite(dir); add(k, !err, err ? dir + ' — no se puede escribir (' + err + '). Las capturas se guardan en otra carpeta' : dir);
    }
    add('Ventanas de captura', overlays.size >= ds.length, `${overlays.size} de ${ds.length}`);
    let tail = [];
    try { tail = fs.readFileSync(P.log, 'utf8').trim().split('\n').slice(-30); } catch { /* sin registro aún */ }
    const mark_ = (o) => (o === true ? 'OK ' : o === 'warn' ? ' ! ' : 'ERR');
    const text = items.map((i) => `[${mark_(i.ok)}] ${i.k}: ${i.text}`).join('\n') + '\n\n--- registro (últimas líneas) ---\n' + tail.join('\n');
    return { items, text };
  }
  ipcMain.handle('diag:get', () => diagnose());
  ipcMain.on('diag:open-log', () => { try { fs.appendFileSync(P.log, ''); } catch { /* */ } shell.openPath(P.log); });
  ipcMain.handle('diag:copy', (e, t) => { copyText(String(t || '')); return true; });

  // diagnóstico: memoria por proceso y qué ventanas vive en cada uno
  ipcMain.handle('debug:metrics', () => {
    const byPid = {};
    for (const w of BrowserWindow.getAllWindows()) { const pid = w.webContents.getOSProcessId(); (byPid[pid] = byPid[pid] || []).push(w.webContents.getURL().replace(/^.*\/src\//, '').replace(/\?.*$/, '')); }
    return app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name || m.serviceName || '', mb: Math.round(m.memory.workingSetSize / 1024), privMb: Math.round((m.memory.privateBytes || 0) / 1024), wins: byPid[m.pid] || [] }));
  });
  ipcMain.handle('settings:get', async () => { await hotkeysReady; return settingsState(); });
  ipcMain.handle('settings:set', async (e, patch) => { setSettings(patch); await hotkeysReady; return settingsState(); });
  // la única prueba fiable en Windows es escribir de verdad (los permisos y la protección contra ransomware no se ven de otra forma)
  function cantWrite(dir) {
    const f = path.join(dir, '.capto-' + newId() + '.tmp');
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, 'ok'); fs.rmSync(f, { force: true }); return ''; } catch (e) { return e.message; }
  }
  // kind: 'images' | 'videos' | 'trusted' (añade una carpeta de confianza)
  async function pickFolder(win, kind) {
    const title = { images: 'Carpeta de capturas', videos: 'Carpeta de vídeos', trusted: 'Añadir una carpeta de confianza' }[kind] || 'Elegir carpeta';
    const r = await dialog.showOpenDialog(win, { title, defaultPath: mainRoot(kind === 'videos' ? 'video' : 'captura'), properties: ['openDirectory', 'createDirectory'] });
    const p = !r.canceled && r.filePaths[0];
    if (!p) return null;
    const err = cantWrite(p);
    if (err) { await dialog.showMessageBox(win, { type: 'warning', title: 'Capto', message: 'Capto no puede guardar en esa carpeta', detail: p + '\n\n' + err + '\n\nElige otra, o revisa los permisos y la protección contra ransomware de Windows.' }); return null; }
    if (kind === 'videos') setSettings({ files: { videoFolder: p } });
    else if (kind === 'trusted') {
      const t = settings.files.trusted || [];
      if (!t.some((x) => x.toLowerCase() === p.toLowerCase())) setSettings({ files: { trusted: [...t, p] } });
    } else setSettings({ files: { folder: p } });
    return p;
  }
  ipcMain.handle('settings:pick-folder', async (e, kind = 'images') => { await pickFolder(BrowserWindow.fromWebContents(e.sender), kind); return settingsState(); });
  // solo se abren carpetas que el usuario ha configurado (la página no puede pedir abrir cualquier ruta)
  ipcMain.on('app:open-known', (e, p) => {
    const known = [settings.files.folder, settings.files.videoFolder, ...(settings.files.trusted || [])].filter(Boolean);
    if (known.includes(p)) { fs.mkdirSync(p, { recursive: true }); shell.openPath(p); }
  });
  ipcMain.handle('flows:reset', () => { setSettings({ flows: DEFAULT_FLOWS() }); return settingsState(); });
  ipcMain.on('hotkeys:suspend', (e, on) => { registerHotkeys(!!on); }); // mientras se elige un atajo no debe dispararse ninguno
  ipcMain.handle('snipping:release', () => new Promise((res) => {
    // a petición del usuario: Windows deja de abrir Recortes con Impr Pant y la tecla pasa a Capto
    execFile('reg', ['add', SNIP_KEY, '/v', 'PrintScreenKeyForSnippingEnabled', '/t', 'REG_DWORD', '/d', '0', '/f'], { windowsHide: true }, () => { snipCache = null; registerHotkeys().then(() => res(settingsState())); });
  }));
  ipcMain.on('sound:test', (e, style) => sound('shot', style));
  ipcMain.on('app:relaunch', () => { quitting = true; app.relaunch(); app.quit(); });
  // sonidos en archivo: los de Capto (res/sounds) o el que elija el usuario
  ipcMain.handle('sound:file', (e, name) => {
    const f = name === 'propio' ? settings.soundFile : path.join(ROOT, 'res', 'sounds', name + '.wav');
    try { return fs.readFileSync(f); } catch { return null; }
  });
  ipcMain.handle('sound:pick', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'Elige un sonido', properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'm4a', 'flac'] }] });
    if (r.canceled || !r.filePaths[0]) return settingsState();
    const src = r.filePaths[0];
    if (fs.statSync(src).size > 5e6) throw new Error('El archivo es demasiado grande (máximo 5 MB)');
    const dir = path.join(DATA, 'sounds');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true });
    const dst = path.join(dir, 'propio' + path.extname(src).toLowerCase());
    fs.copyFileSync(src, dst);
    setSettings({ sound: 'propio', soundFile: dst, soundName: path.basename(src), soundPicked: true });
    sound('shot', 'propio');
    return settingsState();
  });
  ipcMain.on('toast:test', () => toast({ kind: 'capture', title: 'Así se verá el aviso', text: '1280 × 720', thumb: 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'res', 'icon-256.png')).toString('base64') }));
  function applyStartup() {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: !!settings.startup, args: [] });
  }

  // ---------- bandeja ----------
  let tray = null;
  const appIcon = () => nativeImage.createFromPath(path.join(ROOT, 'res', 'icon-256.png'));
  function trayIcon() {
    const img = nativeImage.createFromPath(path.join(ROOT, 'res', 'icon-16.png'));
    img.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(ROOT, 'res', 'icon-32.png')) });
    return img;
  }
  // iconos del menú: se dibujan una vez (con el motor de la ventana oculta) en el color del tema
  let menuIcons = {};
  const MENU_ICONS = ['camera', 'shield', 'monitor', 'monitors', 'last', 'scroll', 'video', 'text', 'dropper', 'bolt', 'star', 'sparkle', 'image', 'edit', 'pin', 'link', 'file', 'grid', 'folder', 'sliders', 'close', 'stop', 'region', 'play'];
  async function loadMenuIcons() {
    try {
      await ensureProc();
      const color = themeInfo().theme === 'light' ? '#3a3d46' : '#d9dbe1';
      const res = await new Promise((res, rej) => {
        const rid = newId();
        procJobs.set(rid, { res, rej });
        procWin.webContents.send('proc:icons', { rid, names: MENU_ICONS, color, accent: settings.accent });
        setTimeout(() => { if (procJobs.has(rid)) { procJobs.delete(rid); rej(new Error('iconos')); } }, 10000);
      });
      menuIcons = {};
      for (const [k, url] of Object.entries(res.out)) menuIcons[k] = nativeImage.createFromBuffer(nativeImage.createFromDataURL(url).toPNG(), { scaleFactor: 2 });
      updateTray();
    } catch (e) { log('iconos menú', e.message); }
  }
  const mi = (name) => menuIcons[name] || undefined;
  function recentItems() {
    const list = [];
    for (const e of history.slice(0, 60)) if (list.length < 8 && fs.existsSync(e.file)) list.push(e);
    if (!list.length) return [{ label: 'Aún no hay capturas', enabled: false }];
    const items = list.map((e) => {
      let ic;
      try { const t = nativeImage.createFromPath(thumbPath(e.id)); if (!t.isEmpty()) { const z = t.getSize(), sd = Math.min(z.width, z.height); ic = nativeImage.createFromBuffer(t.crop({ x: Math.round((z.width - sd) / 2), y: Math.round((z.height - sd) / 2), width: sd, height: sd }).resize({ width: 32, height: 32 }).toPNG(), { scaleFactor: 2 }); } } catch { /* */ }
      const when = new Date(e.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
      return { label: `${when}   ${e.kind === 'video' ? 'Vídeo ' + fmtDur(e.dur || 0) : e.w + ' × ' + e.h}`, icon: ic, click: () => entryAction('edit', e.id) };
    });
    return [...items, { type: 'separator' }, { label: 'Ver todo en la biblioteca', icon: mi('grid'), click: () => openHome('library') }];
  }
  function updateTray() {
    if (!tray) return;
    tray.setToolTip(rec ? 'Capto · grabando — clic para detener' : 'Capto — clic: capturar · doble clic: abrir');
    const flowItem = (f) => {
      const it = { label: f.name, icon: mi(f.icon || 'bolt'), click: () => runFlow(f.id, true), enabled: !rec };
      if (f.hotkey) { it.accelerator = f.hotkey; it.registerAccelerator = false; }
      return it;
    };
    const on = settings.flows.filter((f) => f.on);
    const shots = on.filter((f) => !['record', 'ocr', 'color'].includes(f.capture));
    const tools = on.filter((f) => ['record', 'ocr', 'color'].includes(f.capture));
    const tpl = [
      ...(rec ? [{ label: 'Detener grabación', icon: mi('stop'), click: () => stopRecording() }, { type: 'separator' }] : []),
      ...shots.map(flowItem),
      ...(tools.length ? [{ type: 'separator' }, ...tools.map(flowItem)] : []),
      { type: 'separator' },
      { label: 'Recientes', icon: mi('image'), submenu: recentItems() },
      { label: 'Editar una imagen', icon: mi('edit'), submenu: [{ label: 'La que tengo copiada', click: importClipboard }, { label: 'Abrir archivo…', click: () => importDialog(null) }] },
      { label: 'Abrir Capto', icon: mi('grid'), click: () => openHome('library') },
      { label: 'Flujos', icon: mi('bolt'), click: () => openHome('flows') },
      { label: 'Ajustes', icon: mi('sliders'), click: () => openHome('settings') },
      { label: 'Carpeta de capturas', icon: mi('folder'), click: () => { fs.mkdirSync(settings.files.folder, { recursive: true }); shell.openPath(settings.files.folder); } },
      { type: 'separator' },
      { label: 'Salir de Capto', click: () => { quitting = true; app.quit(); } },
    ];
    try { tray.setContextMenu(Menu.buildFromTemplate(tpl)); }
    catch (e) { log('menú', e.message); for (const it of tpl) { delete it.accelerator; delete it.registerAccelerator; } tray.setContextMenu(Menu.buildFromTemplate(tpl)); }
  }
  // un clic captura; doble clic abre Capto (se espera un instante para distinguirlos)
  let clickTimer = null, dblUntil = 0;
  const primaryFlow = () => (settings.flows.find((f) => f.on && f.capture === 'region') || settings.flows[0]).id;
  function onTrayClick() {
    if (rec) return stopRecording();
    if (Date.now() < dblUntil) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => runFlow(primaryFlow()), 240);
  }
  function onTrayDouble() { clearTimeout(clickTimer); dblUntil = Date.now() + 450; if (!rec) openHome(); }

  // ---------- arranque ----------
  app.on('second-instance', (e, argv) => runFlow(cliFlow(argv) || 'home'));
  app.on('window-all-closed', () => { /* sigue en la bandeja */ });
  app.on('will-quit', () => {
    quitting = true;
    globalShortcut.unregisterAll();
    if (helper.p) try { helper.p.kill(); } catch { /* */ }
    clearTimeout(histTimer); clearTimeout(saveTimer);
    try { writeSafe(P.history, history); writeSafe(P.settings, settings); } catch { /* */ }
  });

  helper.start(); // en paralelo con el arranque de Electron
  app.whenReady().then(() => {
    mark('app lista');
    log('inicio', { capto: app.getVersion(), electron: process.versions.electron, windows: os.release(), arq: os.arch(), pantallas: screen.getAllDisplays().map((d) => d.bounds.width + 'x' + d.bounds.height + '@' + d.scaleFactor), empaquetado: app.isPackaged });
    setThemeSource();
    session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
      if (!pendingSource) return cb({});
      const o = { video: pendingSource };
      if (pendingAudio) o.audio = 'loopback';
      cb(o);
    });
    tray = new Tray(trayIcon());
    tray.on('click', onTrayClick);
    tray.on('double-click', onTrayDouble);
    updateTray();
    registerHotkeys();
    mark('bandeja y atajos');
    const m = cliFlow(process.argv);
    if (m) setTimeout(() => runFlow(m), 300);
    else if (settings.firstRun || process.env.CAPTO_SHOW) { settings.firstRun = false; saveSettings(); openHome(); }
    // lo que no hace falta para el primer clic se prepara después, sin frenar el arranque
    setTimeout(() => {
      loadMonitors();
      ensureOverlays().catch((e) => log('capas', e.message));
      helper.call('grab', { x: 0, y: 0, w: 8, h: 8 }, 15000).then(() => mark('captura en caliente')).catch(() => {});
      helper.call('windows', { skip: [process.pid] }, 15000).catch(() => {});
      for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, () => { layoutAt = Date.now(); loadMonitors(); rebuildOverlays(); });
    }, 250);
    setTimeout(() => { ensureToast(); applyStartup(); checkSnipping(); }, 1200);
    scheduleIdle(20000);
    setTimeout(() => {
      helper.call('info', {}, 30000).then((i) => { helper.info = i; for (const e of history.slice(0, 300)) queueIndex(e); }).catch((e) => log('info', e.message));
      loadMenuIcons();
    }, 3000);
  });
}
