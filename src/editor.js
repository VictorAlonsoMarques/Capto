// Editor de anotaciones con pestañas. Todo es vectorial y no destructivo: la imagen original se guarda
// aparte y las anotaciones en JSON, así que una captura se puede volver a editar siempre.
'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const R = CaptoRender;
const params = new URLSearchParams(location.search);
const stage = $('#stage'), cv = $('#cv'), ctx = cv.getContext('2d'), txt = $('#txt');

const TOOLS = [
  ['select', 'select', 'Seleccionar', 'v'], null,
  ['arrow', 'arrow', 'Flecha', 'a'], ['line', 'line', 'Línea', 'l'], ['rect', 'rect', 'Rectángulo', 'r'], ['ellipse', 'ellipse', 'Elipse', 'e'], ['pen', 'pen', 'Lápiz', 'p'], ['marker', 'marker', 'Resaltador', 'h'], null,
  ['text', 'text', 'Texto', 't'], ['label', 'label', 'Etiqueta con fondo', 'k'], ['bubble', 'bubble', 'Globo (arrastra hasta lo que señala)', 'g'], ['step', 'step', 'Paso numerado', 'n'], null,
  ['spot', 'spot', 'Foco (oscurece el resto)', 'f'], ['lupa', 'lupa', 'Lupa', 'm'], ['pixel', 'pixel', 'Pixelar', 'b'], ['blur', 'blur', 'Difuminar', 'u'], null,
  ['crop', 'crop', 'Recortar', 'c'], ['pick', 'dropper', 'Cuentagotas', 'i'],
];
const TOOL_LIST = TOOLS.filter(Boolean);
const COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2', '#ffffff', '#1c1c1e'];
const BOX = new Set(['rect', 'ellipse', 'marker', 'pixel', 'blur', 'spot', 'lupa', 'solid', 'image']);
const TEXTY = new Set(['text', 'label', 'bubble']);
const TWO = new Set(['line', 'arrow']);
const NEEDS = {
  color: (t) => !['pixel', 'blur', 'spot', 'crop', 'select', 'pick', 'image'].includes(t),
  size: (t) => !['crop', 'pick', 'spot', 'marker', 'image'].includes(t),
  op: (t) => !['crop', 'pick', 'pixel', 'blur', 'select'].includes(t),
  fill: (t) => t === 'rect' || t === 'ellipse',
  dash: (t) => ['rect', 'ellipse', 'line', 'arrow', 'pen'].includes(t),
  head: (t) => t === 'arrow',
};
const emptyDoc = () => ({ objs: [], crop: null, beauty: { on: false, bg: 0, pad: 50, radius: 40, shadow: true }, ops: [] });

// ---------- estado de la pestaña activa (se guarda y restaura al cambiar de pestaña) ----------
let ID = null, orig = null, S = null, doc = emptyDoc(), name = '';
let undoStack = [], redoStack = [], dirty = false;
let view = { scale: 1, ox: 0, oy: 0, fit: true };
// ---------- estado común ----------
const tabs = new Map(); // id -> { id, name, thumb, at, orig, S, doc, undoStack, redoStack, dirty, view }
let order = [];
let tool = 'arrow', prevTool = 'arrow';
let P = { color: COLORS[0], w: 3, op: 1, fill: false, dash: false, head: 'end' };
let beautyPrefs = { bg: 0, pad: 50, radius: 40, shadow: true };
let redactCfg = { level: 'normal', style: 'pixel' };
let selIdx = -1, hoverIdx = -1, act = null, cropDraft = null, editing = null;
let spaceDown = false, pan = null;

// ---------- interfaz ----------
$('#tools').insertAdjacentHTML('beforeend', TOOLS.map((t) => t ? `<button class="tool tip" data-tool="${t[0]}" data-tip="${t[2]} · ${t[3].toUpperCase()}">${icon(t[1])}</button>` : '<span class="gsep"></span>').join(''));
$('#colors').innerHTML = COLORS.map((c) => `<button class="sw" data-color="${c}" style="background:${c}"></button>`).join('') + '<label class="custom tip" data-tip="Otro color"><input type="color" id="cpick"></label>';
$('#bgs').innerHTML = R.BGS.map((g, i) => `<button data-bg="${i}" class="${g === 'transparent' ? 'tr' : ''}" style="${Array.isArray(g) ? `background:linear-gradient(135deg,${g[0]},${g[1]})` : g === 'transparent' ? '' : `background:${g}`}"></button>`).join('');
const setIcon = (id, ic, label, extra = '') => { $(id).innerHTML = icon(ic) + (label ? `<span>${label}</span>` : '') + extra; };
setIcon('#fill', 'fill', 'Relleno'); setIcon('#dash', 'dash', 'Discontinua'); setIcon('#head', 'double', 'Doble punta');
setIcon('#rotl', 'rotl'); setIcon('#rotr', 'rotr'); setIcon('#flip', 'flip'); setIcon('#undo', 'undo'); setIcon('#redo', 'redo');
setIcon('#zout', 'zoomout'); setIcon('#zin', 'zoomin'); setIcon('#zfit', 'fit');
setIcon('#redact', 'shield', 'Ocultar datos'); setIcon('#redactMore', 'chev');
setIcon('#beauty', 'sparkle', 'Embellecer'); setIcon('#beautyMore', 'chev');
setIcon('#pinb', 'pin', 'Fijar'); setIcon('#saveas', 'saveas', 'Guardar como…'); setIcon('#copy', 'copy', 'Copiar');
setIcon('#insert', 'picture', 'Insertar imagen'); setIcon('#insPaste', 'copy', 'Pegar la copiada'); setIcon('#insFile', 'folder', 'Desde un archivo…'); setIcon('#insOpen', 'open', 'Abrir otra imagen en una pestaña…');
setIcon('#imRight', 'right', 'Al lado'); setIcon('#imBelow', 'below', 'Debajo'); setIcon('#imFront', 'tabs', 'Al frente');
setIcon('#trimb', 'trim', 'Quitar bordes lisos'); setIcon('#grow', 'expand', 'Ampliar lienzo');
$('#hInsert').innerHTML = icon('picture') + 'Insertar imagen';
setIcon('#done', 'check', 'Guardar', '<kbd>Enter</kbd>');
$('#hRedact').innerHTML = icon('shield') + 'Ocultar datos sensibles';
$('#hBeauty').innerHTML = icon('sparkle') + 'Embellecer';
setIcon('#runRedact', 'search', 'Buscar y ocultar');

function moveInd() {
  const b = document.querySelector(`[data-tool="${tool}"]`);
  if (b) $('#ind').style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
}
function syncUI() {
  $$('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  moveInd();
  const o = doc.objs[selIdx];
  const t = o ? o.type : tool;
  const cur = o || P;
  $$('[data-color]').forEach((b) => b.classList.toggle('on', (cur.color || '').toLowerCase() === b.dataset.color));
  $('#size').value = R.level(cur); $('#sizeV').textContent = R.level(cur); paintRange($('#size'));
  $('#op').value = Math.round((cur.op != null ? cur.op : 1) * 100); $('#opV').textContent = $('#op').value + '%'; paintRange($('#op'));
  $('#pSize').classList.toggle('off', !NEEDS.size(t));
  $('#pOp').classList.toggle('off', !NEEDS.op(t));
  $('#colors').classList.toggle('off', !NEEDS.color(t));
  for (const k of ['fill', 'dash', 'head']) {
    $('#' + k).style.display = NEEDS[k](t) ? '' : 'none';
    $('#' + k).classList.toggle('on', k === 'head' ? cur.head === 'both' : !!cur[k]);
  }
  $('#imgTools').style.display = o && o.type === 'image' ? '' : 'none';
  $('#cropTools').style.display = tool === 'crop' ? '' : 'none';
  $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length;
  $('#zoom').textContent = Math.round(view.scale * 100) + '%';
  $('#beauty').classList.toggle('toggled', !!doc.beauty.on);
  $$('[data-bg]').forEach((b) => b.classList.toggle('on', +b.dataset.bg === (doc.beauty.bg || 0)));
  $('#bPad').value = doc.beauty.pad != null ? doc.beauty.pad : 50; paintRange($('#bPad'));
  $('#bRad').value = doc.beauty.radius != null ? doc.beauty.radius : 40; paintRange($('#bRad'));
  $('#bShadow').classList.toggle('on', doc.beauty.shadow !== false);
  const tb = document.querySelector(`.tab[data-id="${ID}"]`); if (tb) tb.classList.toggle('dirty', dirty);
  cv.style.cursor = tool === 'select' ? 'default' : TEXTY.has(tool) ? 'text' : 'crosshair';
}
let statusTimer = 0;
function status(msg, kind = 'ok', ms = 3200) {
  const s = $('#status');
  s.innerHTML = (kind === 'busy' ? '<span class="spin"></span>' : icon(kind === 'ok' ? 'check' : kind === 'warn' ? 'search' : 'close')) + '<span></span>';
  s.lastChild.textContent = msg;
  s.className = 'show ' + kind;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => s.classList.remove('show'), ms);
}
let prefTimer = 0;
const savePrefs = () => { clearTimeout(prefTimer); prefTimer = setTimeout(() => capto.send('prefs:editor', { ...P, tool, beauty: beautyPrefs }), 400); };

$('#tools').addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
// cambiar una propiedad afecta al objeto seleccionado y queda como preferencia para los siguientes
function setProp(k, v) {
  P[k] = v;
  const o = doc.objs[selIdx];
  if (o) { pushUndo(); o[k] = v; delete o._k; touch(); }
  savePrefs(); syncUI(); render();
}
$('#colors').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) setProp('color', b.dataset.color); });
$('#cpick').addEventListener('input', (e) => setProp('color', e.target.value));
$('#size').addEventListener('input', (e) => { $('#sizeV').textContent = e.target.value; setProp('w', +e.target.value); });
$('#op').addEventListener('input', (e) => { $('#opV').textContent = e.target.value + '%'; setProp('op', +e.target.value / 100); });
$('#fill').onclick = () => setProp('fill', !(doc.objs[selIdx] || P).fill);
$('#dash').onclick = () => setProp('dash', !(doc.objs[selIdx] || P).dash);
$('#head').onclick = () => setProp('head', (doc.objs[selIdx] || P).head === 'both' ? 'end' : 'both');
$('#undo').onclick = () => doUndo();
$('#redo').onclick = () => doRedo();
$('#rotl').onclick = () => transform('ccw');
$('#rotr').onclick = () => transform('cw');
$('#flip').onclick = () => transform('fh');
// en una página muy larga «Ajustar» alterna entre verla a lo ancho y verla entera
$('#zfit').onclick = () => { view.fit = view.fit === true && isTall(geo()) ? 'all' : true; render(); };
$('#zoom').onclick = () => zoomAt(1 / view.scale);
$('#zin').onclick = () => zoomAt(1.25);
$('#zout').onclick = () => zoomAt(1 / 1.25);
$('#copy').onclick = () => copy();
$('#done').onclick = () => done();
$('#saveas').onclick = () => saveAs();
$('#pinb').onclick = async () => { await capto.invoke('editor:pin', await exportPng()); status('Fijada en pantalla'); };

// ---------- ventanas emergentes ----------
const closePops = () => { $$('.pop').forEach((x) => x.classList.remove('show')); $$('.split').forEach((x) => x.classList.remove('open')); };
function togglePop(id, anchor) {
  const p = $(id), on = !p.classList.contains('show');
  closePops();
  if (!on) return;
  const r = $(anchor).getBoundingClientRect();
  if (p.classList.contains('top')) p.style.top = r.bottom + 8 + 'px';
  p.style.left = Math.max(8, Math.min(innerWidth - 328, r.left + r.width / 2 - 160)) + 'px';
  p.classList.add('show');
  $(anchor).classList.add('open');
  requestAnimationFrame(() => $$('#' + p.id + ' .seg').forEach((s) => segment(s, s.id === 'segLevel' ? redactCfg.level : redactCfg.style)));
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.pop') && !e.target.closest('.split') && !e.target.closest('#insert')) closePops(); });
// clic en el botón = hacerlo; la flecha = opciones
$('#redact').onclick = () => { closePops(); autoRedact(); };
$('#redactMore').onclick = () => { updateRedactNote(); togglePop('#popRedact', '#spRedact'); };
$('#beauty').onclick = () => { closePops(); pushUndo(); doc.beauty = { ...beautyPrefs, ...doc.beauty, on: !doc.beauty.on }; touch(); view.fit = true; syncUI(); render(); status(doc.beauty.on ? 'Embellecida · la flecha tiene más opciones' : 'Sin embellecer', 'ok', 2200); };
$('#beautyMore').onclick = () => {
  if (!doc.beauty.on) { pushUndo(); doc.beauty = { ...beautyPrefs, ...doc.beauty, on: true }; touch(); view.fit = true; syncUI(); render(); }
  togglePop('#popBeauty', '#spBeauty');
};
$('#segLevel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; redactCfg.level = b.dataset.v; segment($('#segLevel'), redactCfg.level); updateRedactNote(); });
$('#segStyle').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; redactCfg.style = b.dataset.v; segment($('#segStyle'), redactCfg.style); updateRedactNote(); });
$('#runRedact').onclick = () => { closePops(); autoRedact(); };
function updateRedactNote() {
  const cats = categoriesFor({ level: redactCfg.level, custom: redactCfg.custom });
  const st = { pixel: 'Pixelado de bloques grandes: ilegible.', blur: 'Difuminado fuerte: discreto, ilegible.', solid: 'Bloque opaco: lo más seguro, no deja rastro.' }[redactCfg.style];
  $('#redactNote').textContent = 'Busca: ' + cats.map((c) => CATEGORIES[c].label.toLowerCase()).join(', ') + '. ' + st;
}
const keepBeauty = () => { beautyPrefs = { bg: doc.beauty.bg || 0, pad: doc.beauty.pad, radius: doc.beauty.radius, shadow: doc.beauty.shadow }; savePrefs(); };
$('#bgs').addEventListener('click', (e) => { const b = e.target.closest('[data-bg]'); if (!b) return; pushUndo(); doc.beauty.bg = +b.dataset.bg; touch(); keepBeauty(); syncUI(); render(); });
$('#bPad').addEventListener('input', (e) => { doc.beauty.pad = +e.target.value; touch(); view.fit = true; render(); keepBeauty(); });
$('#bRad').addEventListener('input', (e) => { doc.beauty.radius = +e.target.value; touch(); render(); keepBeauty(); });
$('#bPad').addEventListener('pointerdown', pushUndo); $('#bRad').addEventListener('pointerdown', pushUndo);
$('#bShadow').onclick = () => { pushUndo(); doc.beauty.shadow = doc.beauty.shadow === false; touch(); keepBeauty(); syncUI(); render(); };
$('#bOff').onclick = () => { pushUndo(); doc.beauty.on = false; touch(); view.fit = true; closePops(); syncUI(); render(); };

// ---------- imágenes de fuera ----------
const curRect = () => doc.crop || { x: 0, y: 0, w: S.W, h: S.H };
function setCanvas(r) { doc.crop = r.x === 0 && r.y === 0 && r.w === S.W && r.h === S.H ? null : r; }
const union = (a, b) => { const x = Math.floor(Math.min(a.x, b.x)), y = Math.floor(Math.min(a.y, b.y)); return { x, y, w: Math.ceil(Math.max(a.x + a.w, b.x + b.w)) - x, h: Math.ceil(Math.max(a.y + a.h, b.y + b.h)) - y }; };
async function insertImage(blob, at) {
  if (!S) return;
  const id = ID;
  let key;
  try { key = await R.addAsset(blob); } catch { status('Esa imagen no se puede leer', 'err', 5000); return; }
  if (id !== ID) return; // se ha cambiado de pestaña mientras se leía
  commitText(); pushUndo();
  const b = R.assets.get(key).bmp, c = curRect();
  // a su tamaño real; si es mayor que el lienzo, se reduce para que se vea entera
  const k = Math.min(1, (c.w * 0.9) / b.width, (c.h * 0.9) / b.height), w = b.width * k, h = b.height * k;
  const r = cv.getBoundingClientRect(), mid = at || toImg({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
  const lim = (v, a, z) => Math.max(a, Math.min(Math.max(a, z), v));
  let x = lim(mid.x - w / 2, c.x, c.x + c.w - w), y = lim(mid.y - h / 2, c.y, c.y + c.h - h);
  while (doc.objs.some((o) => o.type === 'image' && Math.abs(o.x1 - x) < 4 && Math.abs(o.y1 - y) < 4)) { x += 24; y += 24; } // no tapar la anterior al pegar dos veces
  doc.objs.push({ type: 'image', img: key, x1: Math.round(x), y1: Math.round(y), x2: Math.round(x + w), y2: Math.round(y + h), op: 1 });
  setTool('select'); selIdx = doc.objs.length - 1;
  touch(); syncUI(); render();
  status('Imagen añadida · arrástrala, cambia su tamaño por las esquinas o ponla al lado o debajo', 'ok', 5000);
}
// coloca la imagen elegida pegada a la captura, a su tamaño real, y amplía el lienzo para que quepa
function placeImage(where) {
  const o = doc.objs[selIdx]; if (!o || o.type !== 'image') return;
  pushUndo();
  const b = R.assets.get(o.img).bmp, turned = (o.ops || []).filter((x) => x === 'cw' || x === 'ccw').length % 2;
  const w = turned ? b.height : b.width, h = turned ? b.width : b.height;
  // lo ya ocupado por la captura y las demás imágenes, para ir añadiendo una tras otra
  let c = doc.crop && !S_extended() ? { ...doc.crop } : { x: 0, y: 0, w: S.W, h: S.H };
  for (const q of doc.objs) if (q !== o && q.type === 'image') c = union(c, R.nrm(q));
  o.x1 = where === 'right' ? c.x + c.w : c.x; o.y1 = where === 'right' ? c.y : c.y + c.h; o.x2 = o.x1 + w; o.y2 = o.y1 + h;
  setCanvas(union(c, R.nrm(o)));
  touch(); view.fit = true; syncUI(); render();
}
const S_extended = () => { const c = curRect(); return c.x < 0 || c.y < 0 || c.x + c.w > S.W || c.y + c.h > S.H; };
$('#imRight').onclick = () => placeImage('right');
$('#imBelow').onclick = () => placeImage('below');
$('#imFront').onclick = () => { if (selIdx < 0) return; pushUndo(); doc.objs.push(doc.objs.splice(selIdx, 1)[0]); selIdx = doc.objs.length - 1; touch(); render(); };
$('#trimb').onclick = () => {
  const r = R.trimRect(S, doc);
  if (!r) return status('No hay bordes lisos que quitar', 'warn');
  pushUndo(); setCanvas(r); cropDraft = null; touch(); setTool('select'); status('Bordes quitados');
};
// 25 px más por cada lado, y siempre lo suficiente para que quepan las imágenes añadidas
$('#grow').onclick = () => { pushUndo(); let c = curRect(); for (const o of R.images(doc)) c = union(c, R.nrm(o)); setCanvas({ x: c.x - 25, y: c.y - 25, w: c.w + 50, h: c.h + 50 }); cropDraft = null; touch(); view.fit = true; syncUI(); render(); status('Lienzo ampliado'); };

async function insertClipboard() {
  const b = await capto.invoke('clip:image').catch(() => null);
  if (b) insertImage(new Blob([b])); else status('No hay ninguna imagen copiada', 'warn');
}
$('#insert').onclick = async () => {
  togglePop('#popInsert', '#insert');
  if (!$('#popInsert').classList.contains('show')) return;
  const list = (await capto.invoke('lib:list')).filter((e) => e.kind === 'image' && e.id !== ID).slice(0, 8);
  $('#popInsert .note').style.display = list.length ? '' : 'none';
  $('#insList').innerHTML = list.map((e) => `<button data-ins="${e.id}" title="${fmtTime(e.at)} · ${e.w}×${e.h}"><img src="${e.thumbUrl}" alt=""></button>`).join('');
};
$('#insPaste').onclick = () => { closePops(); insertClipboard(); };
$('#insFile').onclick = () => { closePops(); $('#insInput').click(); };
$('#insOpen').onclick = () => { closePops(); capto.invoke('import:dialog'); };
$('#insInput').onchange = async (e) => { for (const f of [...e.target.files]) await insertImage(f); e.target.value = ''; };
$('#insList').addEventListener('click', async (e) => { const b = e.target.closest('[data-ins]'); if (!b) return; closePops(); try { insertImage(new Blob([await capto.invoke('editor:asset', b.dataset.ins)])); } catch (err) { status('No se pudo insertar: ' + err.message, 'err', 5000); } });
addEventListener('paste', (e) => {
  if (e.target === txt || e.target.tagName === 'INPUT' || !S) return;
  const fs = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/')), t = e.clipboardData.getData('text/plain').trim();
  e.preventDefault();
  if (fs.length) { (async () => { for (const f of fs) await insertImage(f); })(); return; }
  if (!t) return status('No hay ninguna imagen copiada', 'warn');
  // texto copiado: entra como etiqueta
  commitText(); pushUndo();
  const r = cv.getBoundingClientRect(), p = toImg({ clientX: r.left + r.width / 3, clientY: r.top + r.height / 3 }), o = newObj('label', p);
  delete o.x2; delete o.y2; o.text = t.slice(0, 2000); doc.objs.push(o);
  setTool('select'); selIdx = doc.objs.length - 1; touch(); syncUI(); render();
});
stage.addEventListener('dragover', (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; stage.classList.add('drop'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault(); stage.classList.remove('drop');
  const fs = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
  if (!fs.length) return status('Eso no es una imagen', 'warn');
  const at = e.target.closest('#stage') && S ? toImg(e) : null;
  for (const f of fs) await insertImage(f, at);
});

function setTool(t) {
  commitText();
  if (tool === 'crop' && t !== 'crop') { cropDraft = null; view.fit = true; }
  if (t === 'crop' && tool !== 'crop') view.fit = true;
  if (t !== 'pick') prevTool = t;
  tool = t;
  if (t !== 'select') selIdx = -1;
  if (t !== 'pick' && t !== 'crop') savePrefs();
  syncUI(); render();
}

// ---------- pestañas ----------
const fmtTime = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
function renderTabs(newId) {
  const box = $('#tabs');
  // se añaden o quitan solo las que cambian, para que las animaciones no se repitan
  for (const el of $$('.tab')) if (!tabs.has(el.dataset.id)) el.remove();
  for (const id of order) {
    const t = tabs.get(id);
    let el = box.querySelector(`.tab[data-id="${id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tab' + (id === newId ? ' new' : '');
      el.dataset.id = id;
      el.innerHTML = `<img alt=""><span></span><i class="dot"></i><button class="x" title="Cerrar (Ctrl+W)">${icon('close')}</button>`;
      box.appendChild(el);
    }
    el.querySelector('img').src = t.thumb;
    el.querySelector('span').textContent = fmtTime(t.at) + ' · ' + t.w + '×' + t.h;
    el.title = t.name;
    el.classList.toggle('on', id === ID);
    el.classList.toggle('dirty', id === ID ? dirty : !!t.dirty);
  }
  $('#count').textContent = order.length > 1 ? `${order.length} capturas` : '';
  const on = box.querySelector('.tab.on');
  if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
$('#tabs').addEventListener('mousedown', (e) => {
  const el = e.target.closest('.tab'); if (!el) return;
  if (e.button === 1) { e.preventDefault(); closeTab(el.dataset.id); return; }
  if (e.target.closest('.x')) return;
  activate(el.dataset.id);
});
$('#tabs').addEventListener('click', (e) => { const x = e.target.closest('.x'); if (x) closeTab(x.closest('.tab').dataset.id); });

function stash() {
  if (!ID || !tabs.has(ID)) return;
  Object.assign(tabs.get(ID), { orig, S, doc, name, undoStack, redoStack, dirty, view: { ...view } });
}
function activate(id) {
  if (!tabs.has(id)) return;
  if (id === ID) return renderTabs();
  commitText(); stash();
  const t = tabs.get(id);
  ID = id; orig = t.orig; S = t.S; doc = t.doc; name = t.name;
  undoStack = t.undoStack; redoStack = t.redoStack; dirty = t.dirty; view = { ...t.view };
  selIdx = -1; hoverIdx = -1; act = null; cropDraft = null;
  document.title = 'Capto · ' + name;
  stage.classList.remove('ready');
  renderTabs(); syncUI(); render();
  requestAnimationFrame(() => stage.classList.add('ready'));
  capto.send('editor:active', id);
}
const loading = new Map();
async function openTab(id, opts = {}) {
  if (loading.has(id)) { await loading.get(id); return openTab(id, opts); }
  const p = openTab_(id, opts);
  if (!tabs.has(id)) { loading.set(id, p); p.finally(() => loading.delete(id)); }
  return p;
}
async function openTab_(id, { focus = true, redact = false } = {}) {
  if (tabs.has(id)) { if (focus) activate(id); if (redact) autoRedact(); return; }
  const d = await capto.invoke('editor:load', id);
  const o = await createImageBitmap(new Blob([d.png], { type: 'image/png' }));
  let dd = emptyDoc();
  if (d.doc && d.doc.assets) { await R.loadAssets(d.doc.assets); delete d.doc.assets; }
  if (d.doc) dd = { ...dd, ...d.doc, beauty: { ...dd.beauty, ...(d.doc.beauty || {}) }, ops: d.doc.ops || [] };
  else dd.beauty = { ...dd.beauty, ...beautyPrefs, on: false };
  const s = R.scene(R.orient(o, dd));
  tabs.set(id, { id, name: d.name, thumb: d.thumb, at: d.at, w: d.w, h: d.h, orig: o, S: s, doc: dd, undoStack: [], redoStack: [], dirty: false, view: { scale: 1, ox: 0, oy: 0, fit: true } });
  order.push(id);
  if (focus || !ID) activate(id); else renderTabs(id);
  if (redact && ID === id) autoRedact();
}
async function closeTab(id, { saved = false } = {}) {
  if (!tabs.has(id)) return;
  if (id === ID) { commitText(); stash(); }
  const t = tabs.get(id);
  if (t.dirty && !saved) { try { await saveTab(t); } catch (e) { status('No se pudo guardar: ' + e.message, 'err', 5000); return; } }
  const el = document.querySelector(`.tab[data-id="${id}"]`);
  const i = order.indexOf(id);
  order.splice(i, 1);
  tabs.delete(id);
  if (!order.length) { capto.send('editor:close-ok'); return; }
  if (el) { el.classList.add('closing'); setTimeout(() => el.remove(), 230); }
  if (id === ID) { ID = null; activate(order[Math.min(i, order.length - 1)]); } else renderTabs();
}

// ---------- carga ----------
(async () => {
  try {
    const pf = await capto.invoke('editor:prefs');
    P = { color: pf.editor.color || P.color, w: pf.editor.w || 3, op: pf.editor.op != null ? pf.editor.op : 1, fill: !!pf.editor.fill, dash: !!pf.editor.dash, head: pf.editor.head || 'end' };
    beautyPrefs = { ...beautyPrefs, ...(pf.editor.beauty || {}) };
    redactCfg = { ...pf.redact };
    if (pf.editor.tool && TOOL_LIST.some((t) => t[0] === pf.editor.tool) && !['crop', 'pick'].includes(pf.editor.tool)) tool = prevTool = pf.editor.tool;
    await openTab(params.get('id'), { focus: true, redact: !!params.get('redact') });
  } catch (e) { status('No se pudo abrir: ' + e.message, 'err', 0); }
})();
capto.on('editor:add', ({ id, focus, redact }) => openTab(id, { focus, redact }).catch((e) => status('No se pudo abrir: ' + e.message, 'err', 5000)));
let closeWarned = false;
capto.on('editor:closing', async () => {
  commitText(); stash();
  let bad = null;
  for (const t of tabs.values()) if (t.dirty) { try { await saveTab(t); } catch (e) { bad = e; } }
  // no se cierra en silencio perdiendo los cambios: se avisa, y a la segunda se cierra igualmente
  if (bad && !closeWarned) { closeWarned = true; capto.send('editor:close-wait'); status('No se pudo guardar: ' + bad.message + ' · Cierra otra vez para salir sin guardar', 'err', 0); return; }
  capto.send('editor:close-ok');
});

// ---------- geometría ----------
const geo = (forExport = false) => R.geo(S, doc, !forExport && tool === 'crop');
function computeFit(g) {
  const cw = stage.clientWidth, ch = stage.clientHeight;
  const tall = view.fit === true && isTall(g);
  const s = tall ? Math.min(1, (cw - 64) / g.ow) : Math.min(1, (cw - 64) / g.ow, (ch - 64) / g.oh);
  view.scale = Math.max(tall ? 0.05 : 0.01, s);
  view.ox = (cw - g.ow * view.scale) / 2;
  if (!tall) { view.oy = (ch - g.oh * view.scale) / 2; return; }
  // página larga: a lo ancho y desde arriba, sin perder el sitio por donde se va al editar
  view.oy = Math.min(32, Math.max(ch - g.oh * view.scale - 32, view.tall ? view.oy : 32)); view.tall = true;
}
const isTall = (g) => g.oh > g.ow * 2.2 && g.oh > stage.clientHeight * 1.5;
function toImg(e) {
  const r = cv.getBoundingClientRect(), g = geo();
  return { x: (e.clientX - r.left - view.ox) / view.scale - g.pad + g.c.x, y: (e.clientY - r.top - view.oy) / view.scale - g.pad + g.c.y };
}
function toScreen(p) { const g = geo(); return { x: (p.x - g.c.x + g.pad) * view.scale + view.ox, y: (p.y - g.c.y + g.pad) * view.scale + view.oy }; }

// ---------- dibujo ----------
function render() {
  const dpr = window.devicePixelRatio || 1;
  const cw = stage.clientWidth, ch = stage.clientHeight;
  if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!S) return;
  const g = geo();
  if (view.fit) computeFit(g);
  ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.ox, dpr * view.oy);
  ctx.imageSmoothingEnabled = view.scale < 1;
  ctx.imageSmoothingQuality = 'high';
  if (!g.on) { ctx.save(); ctx.shadowColor = '#0008'; ctx.shadowBlur = 28 / view.scale; ctx.shadowOffsetY = 6 / view.scale; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, g.ow, g.oh); ctx.restore(); }
  else if ((doc.beauty.bg | 0) === R.BGS.length - 1) { // transparente: tablero de ajedrez
    ctx.save(); const s = 10 / view.scale;
    for (let y = 0; y < g.oh; y += s) for (let x = 0; x < g.ow; x += s) { ctx.fillStyle = ((x / s + y / s) | 0) % 2 ? '#bbb' : '#eee'; ctx.fillRect(x, y, s, s); }
    ctx.restore();
  }
  R.composite(ctx, S, doc, g, { skip: editing });
  ctx.save();
  ctx.translate(g.pad - g.c.x, g.pad - g.c.y);
  if (tool === 'crop') drawCropUI();
  if (hoverIdx >= 0 && hoverIdx !== selIdx && doc.objs[hoverIdx] && tool === 'select') drawOutline(doc.objs[hoverIdx], 0.45);
  if (selIdx >= 0 && doc.objs[selIdx]) drawSelection(doc.objs[selIdx]);
  ctx.restore();
  $('#zoom').textContent = Math.round(view.scale * 100) + '%';
}
const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent');
function handlesOf(o) {
  if (TWO.has(o.type)) return [['p1', o.x1, o.y1], ['p2', o.x2, o.y2]];
  if (o.type === 'bubble') return [['tip', o.tx, o.ty]];
  if (o.type === 'step') { // el tirador de la cola: arrastrarlo la estira (o la crea si el paso aún no tiene)
    const r = R.fontPx(S, o) * 0.62;
    return [['tip', o.tx != null ? o.tx : o.x1 + r * 1.7, o.ty != null ? o.ty : o.y1 + r * 1.7]];
  }
  if (BOX.has(o.type)) { const r = R.nrm(o); return [['nw', r.x, r.y], ['ne', r.x + r.w, r.y], ['se', r.x + r.w, r.y + r.h], ['sw', r.x, r.y + r.h]]; }
  return [];
}
function drawOutline(o, alpha) {
  const b = R.bbox(S, o), p = 5 / view.scale;
  ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = accent();
  ctx.lineWidth = 1.2 / view.scale; ctx.setLineDash([4 / view.scale, 3 / view.scale]);
  ctx.strokeRect(b.x - p, b.y - p, b.w + p * 2, b.h + p * 2); ctx.restore();
}
function drawSelection(o) {
  const b = R.bbox(S, o), p = 6 / view.scale;
  ctx.save();
  ctx.strokeStyle = accent(); ctx.lineWidth = 1.3 / view.scale; ctx.setLineDash([5 / view.scale, 4 / view.scale]);
  if (!TWO.has(o.type)) ctx.strokeRect(b.x - p, b.y - p, b.w + p * 2, b.h + p * 2);
  ctx.setLineDash([]);
  for (const [, x, y] of handlesOf(o)) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 5.5 / view.scale, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}
function drawCropUI() {
  const r = cropDraft || doc.crop;
  if (!r) return;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  const E = R.extent(S, doc);
  ctx.beginPath(); ctx.rect(E.x, E.y, E.w, E.h); ctx.rect(r.x, r.y, r.w, r.h); ctx.fill('evenodd');
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 / view.scale; ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = 1 / view.scale;
  ctx.beginPath();
  for (let i = 1; i < 3; i++) { ctx.moveTo(r.x + (r.w * i) / 3, r.y); ctx.lineTo(r.x + (r.w * i) / 3, r.y + r.h); ctx.moveTo(r.x, r.y + (r.h * i) / 3); ctx.lineTo(r.x + r.w, r.y + (r.h * i) / 3); }
  ctx.stroke();
  ctx.fillStyle = '#000c'; ctx.font = `600 ${12 / view.scale}px "Segoe UI"`;
  const label = `${Math.round(r.w)} × ${Math.round(r.h)}`;
  const tw = ctx.measureText(label).width + 12 / view.scale;
  ctx.fillRect(r.x, r.y - 22 / view.scale, tw, 20 / view.scale);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(label, r.x + 6 / view.scale, r.y - 12 / view.scale);
  ctx.restore();
}

// ---------- historial de cambios ----------
const snapshot = () => JSON.stringify(R.clean(doc));
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 300) undoStack.shift(); redoStack.length = 0; syncUI(); }
function restore(s) {
  const d = JSON.parse(s);
  const opsChanged = JSON.stringify(d.ops || []) !== JSON.stringify(doc.ops || []);
  doc = d; selIdx = -1; touch();
  if (opsChanged) S = R.scene(R.orient(orig, doc));
  selIdx = -1; view.fit = true; syncUI(); render();
}
function doUndo() { commitText(); if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); }
function doRedo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); }
function touch() { dirty = true; const tb = document.querySelector(`.tab[data-id="${ID}"]`); if (tb) tb.classList.add('dirty'); }

// girar y voltear: la imagen se transforma y todas las anotaciones se recolocan
function transform(op) {
  if (!S) return;
  commitText(); pushUndo();
  const f = R.opPoint(op, S.W, S.H);
  for (const o of doc.objs) {
    if ('x1' in o) { [o.x1, o.y1] = f(o.x1, o.y1); }
    if ('x2' in o) { [o.x2, o.y2] = f(o.x2, o.y2); }
    if (o.tx != null) { [o.tx, o.ty] = f(o.tx, o.ty); }
    if (o.pts) o.pts = o.pts.map(([x, y]) => f(x, y));
    if (o.type === 'image') o.ops = [...(o.ops || []), op];
    delete o._k;
  }
  if (doc.crop) { const a = f(doc.crop.x, doc.crop.y), b = f(doc.crop.x + doc.crop.w, doc.crop.y + doc.crop.h); doc.crop = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) }; }
  doc.ops = [...(doc.ops || []), op];
  S = R.scene(R.orient(orig, doc));
  selIdx = -1; touch(); view.fit = true; syncUI(); render();
}

// ---------- selección ----------
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function hit(p) {
  const tol = 7 / view.scale;
  const list = doc.objs;
  for (let i = list.length - 1; i >= 0; i--) {
    const o = list[i];
    if (TWO.has(o.type)) { if (segDist(p, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }) <= tol + R.strokePx(S, o) / 2) return i; continue; }
    if (o.type === 'step') { // el círculo y su cola, no el rectángulo que los contiene
      const r = R.fontPx(S, o) * 0.62;
      if (Math.hypot(p.x - o.x1, p.y - o.y1) <= r + tol) return i;
      if (o.tx != null && segDist(p, { x: o.x1, y: o.y1 }, { x: o.tx, y: o.ty }) <= r * 0.45 + tol) return i;
      continue;
    }
    if (o.type === 'bubble') {
      if (p.x >= o.x1 - tol && p.x <= o.x1 + o._w + tol && p.y >= o.y1 - tol && p.y <= o.y1 + o._h + tol) return i;
      if (segDist(p, { x: o.x1 + o._w / 2, y: o.y1 + o._h / 2 }, { x: o.tx, y: o.ty }) <= tol + 4) return i;
      continue;
    }
    if (o.type === 'pen') { for (let j = 1; j < o.pts.length; j++) if (segDist(p, { x: o.pts[j - 1][0], y: o.pts[j - 1][1] }, { x: o.pts[j][0], y: o.pts[j][1] }) <= tol + R.strokePx(S, o) / 2) return i; continue; }
    const b = R.bbox(S, o);
    if (p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol) return i;
  }
  return -1;
}
function handleAt(p) {
  const o = doc.objs[selIdx]; if (!o) return null;
  for (const [h, x, y] of handlesOf(o)) if (Math.hypot(p.x - x, p.y - y) <= 9 / view.scale) return h;
  return null;
}
const newObj = (type, p) => ({ type, x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: P.color, w: P.w, op: P.op, fill: P.fill, dash: P.dash, head: P.head });

// ---------- ratón ----------
cv.addEventListener('pointerdown', (e) => {
  if (!S) return;
  if (e.button === 1 || (e.button === 0 && spaceDown)) { pan = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; view.fit = false; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; return; }
  if (e.button !== 0) return;
  const p = toImg(e);
  if (editing) { commitText(); return; }
  cv.setPointerCapture(e.pointerId);
  closePops();

  if (tool === 'select') {
    const h = selIdx >= 0 ? handleAt(p) : null;
    if (h) { act = { kind: 'handle', h, snap: snapshot(), o0: JSON.parse(JSON.stringify(doc.objs[selIdx])) }; return; }
    selIdx = hit(p);
    if (selIdx >= 0) act = { kind: 'move', p0: p, snap: snapshot(), o0: JSON.parse(JSON.stringify(doc.objs[selIdx])) };
    syncUI(); render(); return;
  }
  if (tool === 'pick') {
    const c = R.sample(S, p.x, p.y);
    P.color = c; savePrefs();
    status('Color ' + c.toUpperCase());
    return setTool(prevTool);
  }
  if (tool === 'bubble') {
    // se pulsa donde va el globo y se arrastra hasta lo que señala; al soltar se escribe
    const i = hit(p);
    if (i >= 0 && doc.objs[i].type === 'bubble') return editText(doc.objs[i]);
    const o = { ...newObj('bubble', p), text: '' }, fs = R.fontPx(S, o); delete o.x2; delete o.y2;
    o.x1 = p.x - fs; o.y1 = p.y - fs; o.tx = p.x; o.ty = p.y + fs * 3.2;
    doc.objs.push(o); act = { kind: 'bubble', o, p0: p }; selIdx = -1; render(); return;
  }
  if (tool === 'text' || tool === 'label') {
    const i = hit(p);
    if (i >= 0 && TEXTY.has(doc.objs[i].type)) return editText(doc.objs[i]);
    const o = { ...newObj(tool, p), text: '' };
    o.y1 = p.y - R.fontPx(S, o) * 0.6;
    delete o.x2; delete o.y2;
    return editText(o, true);
  }
  if (tool === 'step') {
    // clic = círculo numerado · arrastrar = el círculo se queda y su cola se estira hasta el punto que se señala
    pushUndo();
    const o = newObj('step', p); delete o.x2; delete o.y2;
    doc.objs.push(o);
    act = { kind: 'step', o, p0: p };
    selIdx = -1; touch(); render(); return;
  }
  if (tool === 'crop') { act = { kind: 'crop', p0: p }; cropDraft = { x: p.x, y: p.y, w: 0, h: 0 }; return; }
  const o = newObj(tool, p);
  if (tool === 'pen') o.pts = [[p.x, p.y]];
  if (tool === 'spot') o.op = 0.6;
  act = { kind: 'draw', o, snap: snapshot() };
  doc.objs.push(o);
  selIdx = -1;
});

cv.addEventListener('pointermove', (e) => {
  if (pan) { view.ox = pan.ox + e.clientX - pan.x; view.oy = pan.oy + e.clientY - pan.y; render(); return; }
  if (!S) return;
  if (!act) {
    if (tool === 'select') {
      const p = toImg(e);
      const h = selIdx >= 0 && handleAt(p);
      const i = hit(p);
      cv.style.cursor = h ? 'pointer' : i >= 0 ? 'move' : 'default';
      if (i !== hoverIdx) { hoverIdx = i; render(); }
    }
    return;
  }
  const p = toImg(e);
  if (act.kind === 'draw') {
    const o = act.o;
    if (o.type === 'pen') { const l = o.pts[o.pts.length - 1]; if (Math.hypot(p.x - l[0], p.y - l[1]) > 1.5 / view.scale) o.pts.push([p.x, p.y]); }
    else {
      let x = p.x, y = p.y;
      if (e.shiftKey) {
        if (TWO.has(o.type)) { const a = Math.round(Math.atan2(y - o.y1, x - o.x1) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(x - o.x1, y - o.y1); x = o.x1 + Math.cos(a) * l; y = o.y1 + Math.sin(a) * l; }
        else { const d = Math.max(Math.abs(x - o.x1), Math.abs(y - o.y1)); x = o.x1 + Math.sign(x - o.x1 || 1) * d; y = o.y1 + Math.sign(y - o.y1 || 1) * d; }
      }
      o.x2 = x; o.y2 = y;
    }
  } else if (act.kind === 'move') {
    const o = doc.objs[selIdx], dx = p.x - act.p0.x, dy = p.y - act.p0.y, o0 = act.o0;
    if (o.type === 'pen') o.pts = o0.pts.map(([x, y]) => [x + dx, y + dy]);
    o.x1 = o0.x1 + dx; o.y1 = o0.y1 + dy;
    if ('x2' in o0) { o.x2 = o0.x2 + dx; o.y2 = o0.y2 + dy; }
    if (o0.tx != null) { o.tx = o0.tx + dx; o.ty = o0.ty + dy; }
    delete o._k;
  } else if (act.kind === 'bubble') {
    if (Math.hypot(p.x - act.p0.x, p.y - act.p0.y) > 6 / view.scale) { act.o.tx = p.x; act.o.ty = p.y; }
  } else if (act.kind === 'step') {
    // pasado un pequeño umbral, la cola sigue al cursor; Mayús la fija a ángulos de 45°
    const o = act.o;
    if (Math.hypot(p.x - act.p0.x, p.y - act.p0.y) > 6 / view.scale) {
      let x = p.x, y = p.y;
      if (e.shiftKey) { const a = Math.round(Math.atan2(y - o.y1, x - o.x1) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(x - o.x1, y - o.y1); x = o.x1 + Math.cos(a) * l; y = o.y1 + Math.sin(a) * l; }
      o.tx = x; o.ty = y;
    } else { delete o.tx; delete o.ty; }
  } else if (act.kind === 'handle') {
    const o = doc.objs[selIdx], h = act.h, o0 = act.o0;
    if (h === 'tip') { o.tx = p.x; o.ty = p.y; }
    else if (h === 'p1') { o.x1 = p.x; o.y1 = p.y; } else if (h === 'p2') { o.x2 = p.x; o.y2 = p.y; }
    else {
      const r = R.nrm(o0);
      let x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
      if (h.includes('w')) x1 = p.x; if (h.includes('e')) x2 = p.x;
      if (h.includes('n')) y1 = p.y; if (h.includes('s')) y2 = p.y;
      if (o.type === 'image' && !e.shiftKey) { // las imágenes conservan su proporción (Mayús la libera)
        const k = Math.max(8 / r.w, 8 / r.h, Math.max(h.includes('w') ? r.x + r.w - p.x : p.x - r.x, 0) / r.w, Math.max(h.includes('n') ? r.y + r.h - p.y : p.y - r.y, 0) / r.h), w = r.w * k, hh = r.h * k;
        if (h.includes('w')) x1 = x2 - w; else x2 = x1 + w;
        if (h.includes('n')) y1 = y2 - hh; else y2 = y1 + hh;
      }
      Object.assign(o, { x1, y1, x2, y2 });
    }
    delete o._k;
  } else if (act.kind === 'crop') {
    const E = R.extent(S, doc), lx = (v) => Math.max(E.x, Math.min(E.x + E.w, v)), ly = (v) => Math.max(E.y, Math.min(E.y + E.h, v));
    const x = lx(p.x), y = ly(p.y), x0 = lx(act.p0.x), y0 = ly(act.p0.y);
    cropDraft = { x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0) };
  }
  render();
});

cv.addEventListener('pointerup', () => {
  if (pan) { pan = null; syncUI(); return; }
  if (!act) return;
  const a = act; act = null;
  if (a.kind === 'draw') {
    const o = a.o, b = R.bbox(S, o);
    if (o.type === 'pen' ? o.pts.length < 2 : (b.w < 3 && b.h < 3)) doc.objs.pop();
    else { undoStack.push(a.snap); redoStack.length = 0; touch(); }
  } else if (a.kind === 'bubble') {
    doc.objs.splice(doc.objs.indexOf(a.o), 1);
    return editText(a.o, true);
  } else if (a.kind === 'step') {
    selIdx = -1; // el paso ya está creado (el estado para deshacer se guardó al pulsar)
  } else if (a.kind === 'move' || a.kind === 'handle') {
    if (snapshot() !== a.snap) { undoStack.push(a.snap); redoStack.length = 0; touch(); }
  } else if (a.kind === 'crop') {
    pushUndo();
    if (cropDraft && cropDraft.w > 8 && cropDraft.h > 8) {
      doc.crop = { x: Math.round(cropDraft.x), y: Math.round(cropDraft.y), w: Math.round(cropDraft.w), h: Math.round(cropDraft.h) };
      status('Recorte aplicado · Enter o Esc para terminar');
    } else { doc.crop = null; status('Recorte quitado', 'warn'); }
    cropDraft = null; touch();
  }
  syncUI(); render();
});

cv.addEventListener('dblclick', (e) => {
  if (tool !== 'select') return;
  const i = hit(toImg(e));
  if (i >= 0 && TEXTY.has(doc.objs[i].type)) editText(doc.objs[i]);
});
cv.addEventListener('pointerleave', () => { if (hoverIdx !== -1) { hoverIdx = -1; render(); } });

stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
  else { if (!(view.fit === true && isTall(geo()) && !e.shiftKey && !e.deltaX)) view.fit = false; view.ox -= e.shiftKey ? e.deltaY : e.deltaX; view.oy -= e.shiftKey ? 0 : e.deltaY; render(); }
}, { passive: false });
// zoom animado hacia el punto del ratón
let zoomAnim = 0;
function zoomAt(f, cx, cy) {
  if (!S) return;
  const r = cv.getBoundingClientRect();
  const mx = cx === undefined ? r.width / 2 : cx - r.left, my = cy === undefined ? r.height / 2 : cy - r.top;
  const from = { ...view }, ns = Math.max(0.05, Math.min(8, view.scale * f));
  const to = { scale: ns, ox: mx - ((mx - view.ox) * ns) / view.scale, oy: my - ((my - view.oy) * ns) / view.scale };
  view.fit = false;
  cancelAnimationFrame(zoomAnim);
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / 160), k = 1 - Math.pow(1 - t, 3);
    view.scale = from.scale + (to.scale - from.scale) * k; view.ox = from.ox + (to.ox - from.ox) * k; view.oy = from.oy + (to.oy - from.oy) * k;
    render();
    if (t < 1) zoomAnim = requestAnimationFrame(step);
  };
  zoomAnim = requestAnimationFrame(step);
}
new ResizeObserver(() => { render(); moveInd(); }).observe(stage);

// ---------- texto y etiquetas ----------
function editText(o, isNew = false) {
  commitText();
  editing = o; editing._new = isNew;
  if (!isNew) editing._before = snapshot();
  const s = toScreen({ x: o.x1, y: o.y1 });
  const fs = R.fontPx(S, o) * view.scale;
  const boxed = o.type !== 'text', pad = o.type === 'label' ? fs * 0.5 : boxed ? fs * 0.6 : 0;
  Object.assign(txt.style, { display: 'block', left: s.x - 2 + pad + 'px', top: s.y - 2 + pad * 0.7 + 'px', fontSize: fs + 'px', color: boxed ? (R.light(o.color) ? '#16171b' : '#fff') : o.color, background: boxed ? o.color : 'transparent', width: 'auto', height: 'auto' });
  txt.value = o.text || '';
  fitTextarea();
  render();
  setTimeout(() => { txt.focus(); txt.select(); }, 0);
}
function fitTextarea() { txt.style.width = '10px'; txt.style.height = '10px'; txt.style.width = txt.scrollWidth + 14 + 'px'; txt.style.height = txt.scrollHeight + 4 + 'px'; }
txt.addEventListener('input', fitTextarea);
txt.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { txt.value = editing && !editing._new ? editing.text : ''; commitText(); }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(); }
});
function commitText() {
  if (!editing) return;
  const o = editing; editing = null;
  txt.style.display = 'none';
  const v = txt.value.replace(/\s+$/, '');
  if (o._new) {
    if (v) { pushUndo(); o.text = v; delete o._new; doc.objs.push(o); touch(); }
  } else if (v !== o.text) {
    undoStack.push(o._before); redoStack.length = 0;
    if (v) o.text = v; else doc.objs.splice(doc.objs.indexOf(o), 1);
    touch();
  }
  delete o._before; delete o._new;
  syncUI(); render();
}

// ---------- teclado ----------
addEventListener('keydown', (e) => {
  if (e.target === txt || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === ' ') { spaceDown = true; cv.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.ctrlKey) {
    if (k === 'tab') { e.preventDefault(); if (order.length > 1) { const i = order.indexOf(ID); activate(order[(i + (e.shiftKey ? -1 : 1) + order.length) % order.length]); } return; }
    if (k === 'w') { e.preventDefault(); return closeTab(ID); }
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); return doUndo(); }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); return doRedo(); }
    if (k === 's' && e.shiftKey) { e.preventDefault(); return saveAs(); }
    if (k === 's') { e.preventDefault(); return save(); }
    if (k === 'c') { e.preventDefault(); return copy(); }
    if (k === 'r') { e.preventDefault(); return autoRedact(); }
    if (k === 'd' && selIdx >= 0) { e.preventDefault(); pushUndo(); const c = R.clean({ o: doc.objs[selIdx] }).o; const d = 12 * S.unit / 3; c.x1 += d; c.y1 += d; if ('x2' in c) { c.x2 += d; c.y2 += d; } if (c.tx != null) { c.tx += d; c.ty += d; } if (c.pts) c.pts = c.pts.map(([x, y]) => [x + d, y + d]); doc.objs.push(c); selIdx = doc.objs.length - 1; touch(); syncUI(); return render(); }
    if ((k === ']' || k === '[') && selIdx >= 0) { e.preventDefault(); pushUndo(); const o = doc.objs.splice(selIdx, 1)[0]; if (k === ']') doc.objs.push(o); else doc.objs.unshift(o); selIdx = k === ']' ? doc.objs.length - 1 : 0; touch(); return render(); }
    if (k === 'o') { e.preventDefault(); return capto.invoke('import:dialog'); }
    if (k === '0') { e.preventDefault(); view.fit = true; return render(); }
    if (k === '1') { e.preventDefault(); return zoomAt(1 / view.scale); }
    if (k === '+' || k === '=') { e.preventDefault(); return zoomAt(1.25); }
    if (k === '-') { e.preventDefault(); return zoomAt(1 / 1.25); }
    return;
  }
  if ((k === 'delete' || k === 'backspace') && selIdx >= 0) { pushUndo(); doc.objs.splice(selIdx, 1); selIdx = -1; touch(); syncUI(); return render(); }
  if (k === 'escape') {
    closePops();
    if (tool === 'crop' || tool === 'pick') return setTool('select');
    if (selIdx >= 0) { selIdx = -1; syncUI(); return render(); }
    return;
  }
  if (k === 'enter') {
    e.preventDefault();
    if (tool === 'crop') return setTool('select');
    return done();
  }
  const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (arrows && selIdx >= 0) {
    e.preventDefault();
    const o = doc.objs[selIdx], st = e.shiftKey ? 10 : 1;
    pushUndo();
    const dx = arrows[0] * st, dy = arrows[1] * st;
    o.x1 += dx; o.y1 += dy; if ('x2' in o) { o.x2 += dx; o.y2 += dy; }
    if (o.tx != null) { o.tx += dx; o.ty += dy; }
    if (o.pts) o.pts = o.pts.map(([x, y]) => [x + dx, y + dy]);
    delete o._k; touch(); return render();
  }
  const t = TOOL_LIST.find((x) => x[3] === k);
  if (t && !e.altKey) return setTool(t[0]);
  const n = parseInt(k, 10);
  if (n >= 1 && n <= COLORS.length) setProp('color', COLORS[n - 1]);
});
addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; syncUI(); } });

// ---------- ocultar datos ----------
let redacting = false;
async function autoRedact() {
  if (redacting || !S) return;
  redacting = true;
  $('#redact').disabled = true;
  const id = ID;
  status('Leyendo la imagen y buscando datos sensibles…', 'busy', 0);
  try {
    const mixed = R.images(doc).length > 0;
    let r;
    if (mixed) {
      S._doc = doc; const src = R.source(S), png = await new Promise((k) => src.cv.toBlob(k, 'image/png'));
      r = await capto.invoke('editor:ocr-png', new Uint8Array(await png.arrayBuffer()));
      r.lines = r.lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, x: w.x + src.x, y: w.y + src.y })) }));
    } else r = await capto.invoke('editor:ocr', id);
    if (id !== ID) { redacting = false; $('#redact').disabled = false; return; }
    // el OCR lee la imagen original: si se ha girado, se recolocan las cajas
    let lines = r.lines;
    if (!mixed && (doc.ops || []).length) {
      let W = orig.width, H = orig.height;
      for (const op of doc.ops) {
        const f = R.opPoint(op, W, H);
        lines = lines.map((l) => ({ ...l, words: l.words.map((w) => { const a = f(w.x, w.y), b = f(w.x + w.w, w.y + w.h); return { ...w, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) }; }) }));
        if (op === 'cw' || op === 'ccw') [W, H] = [H, W];
      }
    }
    const boxes = findSensitive(lines, categoriesFor(redactCfg));
    pushUndo();
    doc.objs = doc.objs.filter((o) => !o.auto);
    doc.objs.unshift(...R.redactObjs(S, boxes, redactCfg.style));
    touch(); render(); syncUI();
    if (!boxes.length) status('No se han encontrado datos sensibles', 'ok', 4000);
    else {
      const kinds = [...new Set(boxes.flatMap((b) => b.kinds))];
      status(`${boxes.length} ${boxes.length === 1 ? 'dato oculto' : 'datos ocultos'} (${kinds.join(', ')}) · revisa y borra con Supr lo que sobre`, 'ok', 8000);
    }
  } catch (e) { status('No se pudo analizar: ' + e.message, 'err', 6000); }
  redacting = false;
  $('#redact').disabled = false;
}

// ---------- exportar ----------
async function exportPng() { commitText(); return R.exportPng(S, doc); }
async function saveTab(t) {
  const png = await R.exportPng(t.S, t.doc);
  const res = await capto.invoke('editor:save', { id: t.id, png, doc: { ...R.clean(t.doc), assets: R.usedAssets(t.doc) } });
  t.dirty = false;
  if (res && res.thumb) t.thumb = res.thumb;
  if (t.id === ID) { dirty = false; renderTabs(); }
  return png;
}
async function save() {
  if (!S) return;
  commitText(); stash();
  try { await saveTab(tabs.get(ID)); status('Guardado en la carpeta'); } catch (e) { status('No se pudo guardar: ' + e.message, 'err', 6000); }
}
async function copy() {
  if (!S) return;
  const png = await exportPng();
  const ok = await capto.invoke('editor:copy', png);
  status(ok ? 'Copiado al portapapeles' : 'No se pudo copiar: otra aplicación está usando el portapapeles', ok ? 'ok' : 'err', 5000);
  if (dirty) { stash(); saveTab(tabs.get(ID)).catch((e) => status('No se pudo guardar: ' + e.message, 'err', 6000)); }
}
// Guardar (o Enter): se guarda en la carpeta, se copia y se cierra la pestaña
let finishing = false;
async function done() {
  if (!S || finishing) return;
  finishing = true;
  try {
    commitText(); stash();
    const t = tabs.get(ID);
    const png = t.dirty ? await saveTab(t) : await R.exportPng(t.S, t.doc);
    await capto.invoke('editor:copy', png);
    capto.send('editor:done', { id: t.id, last: order.length === 1 });
    await closeTab(t.id, { saved: true });
    if (order.length) status('Guardada y copiada');
  } catch (e) { status('No se pudo guardar: ' + e.message, 'err', 6000); }
  finishing = false;
}
async function saveAs() {
  if (!S) return;
  const png = await exportPng();
  const f = await capto.invoke('editor:saveas', { png, name });
  if (f) status('Guardado en ' + f, 'ok', 6000);
}

window.__capto = { get doc() { return doc; }, get tabs() { return order.slice(); }, get active() { return ID; }, setTool, autoRedact, save, done, render, transform, openTab, closeTab, activate, insertImage, placeImage, get sel() { return selIdx; }, set sel(v) { selIdx = v; syncUI(); render(); }, get view() { return view; } };
