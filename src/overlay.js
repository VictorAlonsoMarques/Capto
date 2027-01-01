// Capa de selección a pantalla completa (una por monitor). Muestra la pantalla congelada,
// resalta la ventana bajo el ratón, permite arrastrar una región y ofrece las acciones al soltar.
'use strict';
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const bar = document.getElementById('bar');
const hint = document.getElementById('hint');
const shot = document.createElement('canvas');
const sctx = shot.getContext('2d');

let D = null;            // datos de la sesión de captura
let pix = null;          // píxeles RGBA de la pantalla congelada
let k = 1;               // píxeles físicos por píxel lógico
let W = 0, H = 0;        // tamaño lógico de la pantalla
let phase = 'off';       // off | idle | pending | drawing | selected
let sel = null, start = null, drag = null, hover = null;
let mouse = { x: -1, y: -1 }, inside = false;
let rec = { mic: false, sys: false };
let ACCENT = '#ff6a3d';
// animación: oscurecido que entra suave y resaltado que se desliza entre ventanas
let dimT0 = 0, shown = null, raf = 0;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const norm = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
const inRect = (p, r) => r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const fullRect = () => ({ x: 0, y: 0, w: W, h: H });
const ease = (t) => 1 - Math.pow(1 - t, 3);
function clampSel(r) {
  const x = clamp(r.x, 0, W), y = clamp(r.y, 0, H);
  return { x, y, w: clamp(r.x + r.w, 0, W) - x, h: clamp(r.y + r.h, 0, H) - y };
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(frame); };
function frame() { raf = 0; if (draw()) schedule(); }

capto.on('overlay:start', init);
capto.on('overlay:clear', () => { if (phase === 'off') return; phase = 'idle'; sel = null; drag = null; hideBar(); inside = false; setHint(); schedule(); });
// el ratón ha pasado a otra pantalla (no siempre llega «mouseleave»)
capto.on('overlay:leave', () => { if (phase === 'off' || !inside) return; inside = false; setHint(); schedule(); });
capto.on('overlay:confirm', () => { if (phase === 'idle') confirmFull(); });
capto.on('overlay:reset', () => {
  phase = 'off'; D = null; pix = null; sel = null; shown = null; hideBar(); hint.classList.remove('show');
  shot.width = shot.height = 1; // libera memoria
  cv.width = cv.height = 1; // y la textura de pantalla completa en la GPU
});

function init(d) {
  D = d; W = d.bounds.width; H = d.bounds.height; k = d.w / W;
  rec = { ...d.rec };
  ACCENT = d.prefs.accent || ACCENT;
  document.documentElement.style.setProperty('--accent', ACCENT);
  document.documentElement.style.setProperty('--accent-2', ACCENT);
  shot.width = d.w; shot.height = d.h;
  // llega en RGBA: se pinta tal cual, sin recorrer los píxeles
  pix = new Uint8ClampedArray(d.buf.buffer, d.buf.byteOffset, d.buf.byteLength);
  sctx.putImageData(new ImageData(pix, d.w, d.h), 0, 0);
  phase = 'idle'; sel = null; start = null; drag = null; shown = null; hideBar();
  mouse = { ...d.cursor };
  inside = mouse.x >= 0 && mouse.y >= 0 && mouse.x < W && mouse.y < H;
  updateHover();
  if (hover) shown = { ...hover };
  setHint();
  resize();
  dimT0 = performance.now();
  draw();
  requestAnimationFrame(() => { requestAnimationFrame(() => capto.send('overlay:painted')); schedule(); });
  if (d.autotest) autotest(d.autotest);
}

function setHint() {
  if (!D) return;
  const f = D.flow;
  const base = {
    region: f.ask ? '<b>Arrastra</b> una zona · <b>Clic</b> en una ventana · <b>Enter</b> pantalla entera · <b>Esc</b> salir'
      : '<b>Arrastra</b> o haz <b>clic</b> en una ventana: el flujo se aplica al soltar',
    record: '<b>Elige la zona</b> a grabar · <b>Clic</b> en una ventana · <b>Enter</b> pantalla entera',
    scroll: '<b>Clic</b> en la página o ventana que quieres entera · o <b>arrastra</b> solo la parte que se desplaza · <b>Esc</b> salir',
    ocr: 'Selecciona el <b>texto</b> que quieres copiar',
    screen: `<b>Clic</b> en la pantalla que quieres ${f.capture === 'record' ? 'grabar' : 'capturar'} · o pulsa su <b>número</b> · <b>Esc</b> salir`,
    color: '<b>Clic</b> para copiar el color · <b>Esc</b> salir',
  }[D.mode] || '';
  const name = f.id !== 'capturar' && f.id !== 'grabar' && f.id !== 'texto' && f.id !== 'color' && D.mode !== 'screen' ? `<span class="flow">${icon('bolt')}${esc(f.name)}</span> · ` : '';
  hint.innerHTML = name + base;
  hint.classList.toggle('show', !!(D.prefs.hints !== false && inside && phase === 'idle'));
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function resize() {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
}
window.addEventListener('resize', () => { if (D) { resize(); schedule(); } });

function updateHover() {
  hover = null;
  if (D && D.mode === 'screen') { hover = { ...fullRect(), t: '' }; return; }
  if (!D || D.mode === 'color' || D.mode === 'ocr' || D.prefs.windows === false) return;
  for (const r of D.windows) if (inRect(mouse, r)) { hover = { ...clampSel(r), t: r.t }; break; }
  if (!hover) hover = { ...fullRect(), t: '' };
}

// ---------- dibujo ----------
function draw() {
  if (!D) return false;
  let animating = false;
  const dpr = cv.width / W;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(shot, 0, 0, cv.width, cv.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const t = Math.min(1, (performance.now() - dimT0) / 180);
  if (t < 1) animating = true;
  const target = D.mode === 'color' ? 0.18 : (D.prefs.dim != null ? D.prefs.dim : 50) / 100;
  const dim = target * ease(t);

  // el resaltado de ventana se desliza hacia su destino
  const showHover = phase === 'idle' && inside && hover;
  if (showHover) {
    if (!shown) shown = { ...hover };
    for (const key of ['x', 'y', 'w', 'h']) {
      const dv = hover[key] - shown[key];
      shown[key] = Math.abs(dv) < 0.5 ? hover[key] : shown[key] + dv * 0.32;
      if (shown[key] !== hover[key]) animating = true;
    }
    shown.t = hover.t;
  }
  const r = (phase === 'selected' || phase === 'drawing') ? sel : showHover ? shown : null;
  ctx.fillStyle = `rgba(6,8,12,${dim})`;
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  if (r) ctx.rect(r.x, r.y, r.w, r.h);
  ctx.fill('evenodd');

  if (r) {
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = phase === 'idle' ? 2 : 1.5;
    if (phase === 'idle') { ctx.shadowColor = ACCENT; ctx.shadowBlur = 10; }
    ctx.strokeRect(r.x + 0.75, r.y + 0.75, Math.max(0, r.w - 1.5), Math.max(0, r.h - 1.5));
    ctx.restore();
    const label = `${Math.round(r.w * k)} × ${Math.round(r.h * k)}` + (showHover && r.t ? `   ${r.t.length > 60 ? r.t.slice(0, 58) + '…' : r.t}` : '');
    if (D.mode !== 'screen') pill(label, r.x, r.y - 32 >= 4 ? r.y - 32 : r.y + 6);
    if (phase === 'selected') handles(r);
  }

  if (D.mode === 'screen') { screenCard(); return animating; }
  if (inside && phase !== 'selected' && !drag && D.prefs.magnifier !== false || (inside && D.mode === 'color')) {
    ctx.save();
    ctx.strokeStyle = ACCENT + '59';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(mouse.y) + 0.5); ctx.lineTo(W, Math.round(mouse.y) + 0.5);
    ctx.moveTo(Math.round(mouse.x) + 0.5, 0); ctx.lineTo(Math.round(mouse.x) + 0.5, H);
    ctx.stroke();
    ctx.restore();
    magnifier();
  }
  return animating;
}

function pill(text, x, y) {
  ctx.save();
  ctx.font = '600 12px "Segoe UI", sans-serif';
  const w = ctx.measureText(text).width + 18;
  x = clamp(x, 4, W - w - 4);
  ctx.fillStyle = 'rgba(16,17,20,.92)';
  ctx.beginPath(); ctx.roundRect(x, y, w, 25, 7); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 9, y + 13);
  ctx.restore();
}

// modo «elegir pantalla»: una tarjeta grande con el número y el nombre de cada monitor
function screenCard() {
  const me = D.screens.find((x) => x.id === D.displayId) || { n: 1, name: '', w: D.w, h: D.h };
  const on = inside && phase !== 'off', w = 340, h = 196, x = (W - w) / 2, y = (H - h) / 2;
  ctx.save();
  ctx.shadowColor = '#000a'; ctx.shadowBlur = 30;
  ctx.fillStyle = on ? ACCENT : 'rgba(20,21,26,.95)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.fill();
  ctx.restore();
  ctx.save();
  if (!on) { ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 20); ctx.stroke(); }
  const n = parseInt(ACCENT.slice(1), 16), light = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150;
  ctx.fillStyle = on && light ? '#16110c' : '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 76px "Segoe UI", sans-serif'; ctx.fillText(String(me.n), W / 2, y + 62);
  ctx.font = '600 17px "Segoe UI", sans-serif'; ctx.fillText(D.flow.capture === 'record' ? 'Grabar esta pantalla' : 'Capturar esta pantalla', W / 2, y + 126);
  ctx.globalAlpha = 0.8; ctx.font = '13px "Segoe UI", sans-serif';
  ctx.fillText((me.name ? me.name + ' · ' : '') + me.w + ' × ' + me.h, W / 2, y + 156, w - 30);
  ctx.restore();
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
function handlePos(r, h) {
  const x = h.includes('w') ? r.x : h.includes('e') ? r.x + r.w : r.x + r.w / 2;
  const y = h.includes('n') ? r.y : h.includes('s') ? r.y + r.h : r.y + r.h / 2;
  return { x, y };
}
function handles(r) {
  ctx.save();
  const hot = drag ? drag.kind : hitHandle(mouse);
  for (const h of HANDLES) {
    const p = handlePos(r, h);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(p.x, p.y, hot === h ? 6 : 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
function hitHandle(p) {
  if (!sel) return null;
  for (const h of HANDLES) { const q = handlePos(sel, h); if (Math.abs(q.x - p.x) <= 9 && Math.abs(q.y - p.y) <= 9) return h; }
  return null;
}

function colorAt(x, y) {
  const px = clamp(Math.floor(x * k), 0, D.w - 1), py = clamp(Math.floor(y * k), 0, D.h - 1);
  const i = (py * D.w + px) * 4;
  const c = [pix[i], pix[i + 1], pix[i + 2]];
  return { px, py, rgb: `rgb(${c.join(', ')})`, hex: '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase() };
}

function magnifier() {
  const N = 17, Z = D.mode === 'color' ? 10 : 9, S = N * Z, C = (N - 1) / 2;
  const { px, py, hex } = colorAt(mouse.x, mouse.y);
  let mx = mouse.x + 22, my = mouse.y + 22;
  if (mx + S > W - 6) mx = mouse.x - 22 - S;
  if (my + S + 34 > H - 6) my = mouse.y - 22 - S - 34;
  ctx.save();
  ctx.shadowColor = '#000a'; ctx.shadowBlur = 16;
  ctx.fillStyle = '#111';
  ctx.beginPath(); ctx.roundRect(mx - 2, my - 2, S + 4, S + 36, 11); ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(mx, my, S, S, 9); ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000'; ctx.fillRect(mx, my, S, S);
  ctx.drawImage(shot, px - C, py - C, N, N, mx, my, S, S);
  ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < N; i++) { ctx.moveTo(mx + i * Z + 0.5, my); ctx.lineTo(mx + i * Z + 0.5, my + S); ctx.moveTo(mx, my + i * Z + 0.5); ctx.lineTo(mx + S, my + i * Z + 0.5); }
  ctx.stroke();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
  ctx.strokeRect(mx + C * Z, my + C * Z, Z, Z);
  ctx.restore();
  ctx.save();
  ctx.fillStyle = hex; ctx.strokeStyle = '#ffffff40';
  ctx.beginPath(); ctx.roundRect(mx + 6, my + S + 9, 16, 16, 4); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8e9ed'; ctx.font = '600 11.5px "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
  ctx.fillText(hex, mx + 28, my + S + 17.5);
  ctx.fillStyle = '#9a9ea8'; ctx.textAlign = 'right';
  ctx.fillText(`${px}, ${py}`, mx + S - 6, my + S + 17.5);
  ctx.restore();
}

// ---------- barra de acciones ----------
function buildBar() {
  let n = 0;
  const B = (act, ic, label, keyTip, cls = '') =>
    `<button class="btn tip up ${cls}" style="animation-delay:${n++ * 22}ms" data-act="${act}" data-tip="${keyTip}">${icon(ic)}${label ? `<span>${label}</span>` : ''}</button>`;
  if (D.mode === 'record') {
    bar.innerHTML =
      B('record', 'rec', 'Grabar', 'Enter', 'rec') + B('recordScreen', 'monitor', '', 'Grabar la pantalla entera') + '<span class="sep"></span>' +
      B('mic', 'mic', 'Micro', 'Grabar tu micrófono', rec.mic ? 'on' : 'off') +
      B('sys', 'speaker', 'Sonido', 'Grabar el sonido del PC', rec.sys ? 'on' : 'off') +
      '<span class="sep"></span>' + B('cancel', 'close', '', 'Esc');
    return;
  }
  const p = D.flow.primary || 'Copiar';
  bar.innerHTML =
    B('flow', D.flow.steps.includes('redact') ? 'shield' : p === 'Copiar' ? 'copy' : 'check', p, 'Enter · doble clic', 'primary') +
    (p !== 'Copiar' ? B('copy', 'copy', '', 'Copiar (Ctrl+C)') : '') +
    B('edit', 'edit', '', 'Editar (E)') +
    B('pin', 'pin', '', 'Fijar en pantalla (P)') +
    B('ocr', 'text', '', 'Copiar el texto (T)') +
    B('redact', 'shield', '', 'Ocultar datos y copiar (R)') +
    B('scroll', 'scroll', '', 'Capturar la página entera bajando (D)') +
    B('save', 'save', '', 'Guardar como… (Ctrl+S)') +
    '<span class="sep"></span>' + B('cancel', 'close', '', 'Esc');
}
bar.addEventListener('mousedown', (e) => e.stopPropagation());
bar.addEventListener('mouseup', (e) => e.stopPropagation());
bar.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'cancel') return cancel();
  if (a === 'mic' || a === 'sys') { rec[a] = !rec[a]; b.classList.toggle('on', rec[a]); b.classList.toggle('off', !rec[a]); return; }
  done(a);
});
function placeBar() {
  if (!bar.innerHTML || bar.dataset.mode !== D.mode + D.flow.id) { buildBar(); bar.dataset.mode = D.mode + D.flow.id; }
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let x = sel.x + sel.w - bw, y = sel.y + sel.h + 12, oy = '0%';
  if (y + bh > H - 6) { y = sel.y - bh - 12; oy = '100%'; }
  if (y < 6) { y = sel.y + sel.h - bh - 12; oy = '100%'; }
  bar.style.left = clamp(x, 6, W - bw - 6) + 'px';
  bar.style.top = clamp(y, 6, H - bh - 6) + 'px';
  bar.style.setProperty('--oy', oy);
  if (!bar.classList.contains('show')) { bar.innerHTML = bar.innerHTML; requestAnimationFrame(() => bar.classList.add('show')); }
}
function hideBar() { bar.classList.remove('show'); }

// ---------- interacción ----------
function setCursor() {
  let c = 'crosshair';
  if (phase === 'selected' && !drag) {
    const h = hitHandle(mouse);
    if (h) c = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }[h];
    else if (inRect(mouse, sel)) c = 'move';
  } else if (drag && drag.kind === 'move') c = 'move';
  document.body.style.cursor = c;
}

window.addEventListener('mousemove', (e) => {
  if (phase === 'off') return;
  mouse = { x: e.clientX, y: e.clientY };
  if (!inside) { inside = true; setHint(); capto.send('overlay:enter'); }
  if (phase === 'pending' && D.mode !== 'screen' && Math.hypot(mouse.x - start.x, mouse.y - start.y) > 3) { phase = 'drawing'; setHint(); capto.send('overlay:active'); }
  if (phase === 'drawing') sel = clampSel(norm(start, mouse));
  else if (drag) applyDrag();
  else if (phase === 'idle') updateHover();
  setCursor();
  schedule();
});
document.addEventListener('mouseleave', () => { inside = false; setHint(); schedule(); });

window.addEventListener('mousedown', (e) => {
  if (phase === 'off' || e.button !== 0) return;
  mouse = { x: e.clientX, y: e.clientY };
  if (D.mode === 'color') return done('color');
  if (phase === 'selected') {
    const h = hitHandle(mouse);
    if (h || inRect(mouse, sel)) { drag = { kind: h || 'move', sel0: { ...sel }, m0: { ...mouse } }; hideBar(); return; }
  }
  phase = 'pending'; start = { ...mouse }; sel = null; hideBar();
  schedule();
});

window.addEventListener('mouseup', (e) => {
  if (phase === 'off' || e.button !== 0) return;
  if (drag) { drag = null; if (sel.w < 3 || sel.h < 3) { phase = 'idle'; sel = null; capto.send('overlay:idle'); } else placeBar(); setCursor(); schedule(); return; }
  if (phase === 'pending') {
    sel = hover ? { x: hover.x, y: hover.y, w: hover.w, h: hover.h } : fullRect();
    capto.send('overlay:active');
    finishSel();
  } else if (phase === 'drawing') {
    if (sel.w < 4 || sel.h < 4) { phase = 'idle'; sel = null; capto.send('overlay:idle'); updateHover(); setHint(); schedule(); }
    else finishSel();
  }
});

window.addEventListener('dblclick', (e) => { if (phase === 'selected' && inRect({ x: e.clientX, y: e.clientY }, sel)) done(primary()); });
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (phase === 'selected' || phase === 'drawing') { phase = 'idle'; sel = null; drag = null; capto.send('overlay:idle'); hideBar(); updateHover(); setHint(); setCursor(); schedule(); }
  else cancel();
});

function applyDrag() {
  const dx = mouse.x - drag.m0.x, dy = mouse.y - drag.m0.y;
  const s = drag.sel0;
  if (drag.kind === 'move') { sel = { x: clamp(s.x + dx, 0, W - s.w), y: clamp(s.y + dy, 0, H - s.h), w: s.w, h: s.h }; return; }
  let x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
  if (drag.kind.includes('w')) x1 += dx;
  if (drag.kind.includes('e')) x2 += dx;
  if (drag.kind.includes('n')) y1 += dy;
  if (drag.kind.includes('s')) y2 += dy;
  sel = clampSel(norm({ x: x1, y: y1 }, { x: x2, y: y2 }));
}

function finishSel() {
  sel = clampSel(sel);
  if (D.mode === 'screen') return done('pickScreen');
  if (D.mode === 'ocr') return done('ocr');
  if (D.mode === 'scroll') return done('scroll');
  if (D.mode === 'region' && !D.flow.ask) return done('flow');
  phase = 'selected';
  setHint();
  placeBar();
  setCursor();
  schedule();
}
function confirmFull() { sel = fullRect(); capto.send('overlay:active'); finishSel(); }
const primary = () => (D.mode === 'record' ? 'record' : 'flow');

window.addEventListener('keydown', (e) => {
  if (phase === 'off') return;
  const key = e.key.toLowerCase();
  if (key === 'escape') return cancel();
  if (phase === 'selected') {
    if (key === 'enter') return done(primary());
    if (D.mode !== 'record') {
      if (e.ctrlKey && key === 'c') return done('copy');
      if (e.ctrlKey && key === 's') return done('save');
      if (!e.ctrlKey && !e.altKey) {
        const map = { e: 'edit', p: 'pin', t: 'ocr', r: 'redact', d: 'scroll' };
        if (map[key]) return done(map[key]);
      }
    }
    const step = e.shiftKey ? 10 : 1;
    const mv = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
    if (mv) {
      e.preventDefault();
      if (e.altKey) sel = clampSel({ ...sel, w: Math.max(4, sel.w + mv[0]), h: Math.max(4, sel.h + mv[1]) });
      else sel = { ...sel, x: clamp(sel.x + mv[0], 0, W - sel.w), y: clamp(sel.y + mv[1], 0, H - sel.h) };
      placeBar(); schedule();
    }
  } else if (phase === 'idle' && D.mode === 'screen' && /^[1-9]$/.test(key)) {
    const s = D.screens.find((x) => x.n === +key);
    if (s) done('pickScreen', s.id);
  } else if (phase === 'idle' && (key === 'enter' || key === ' ') && D.mode !== 'color') {
    if (inside) confirmFull(); else capto.send('overlay:confirm'); // vale la pantalla donde está el ratón
  }
});

function done(action, displayId = D && D.displayId) {
  if (phase === 'off') return;
  const payload = { action, displayId, rect: sel, mic: rec.mic, sys: rec.sys };
  if (action === 'color') { const c = colorAt(mouse.x, mouse.y); payload.hex = c.hex; payload.rgb = c.rgb; }
  phase = 'off';
  hideBar();
  capto.send('overlay:done', payload);
}
function cancel() { phase = 'off'; hideBar(); capto.send('overlay:cancel'); }

// CAPTO_AUTOTEST="accion@x,y,w,h[@ms]" — solo para pruebas automáticas
function autotest(spec) {
  const [action, r, ms] = spec.split('@');
  const c = D.cursor;
  if (!(c.x >= 0 && c.y >= 0 && c.x < W && c.y < H)) return;
  const [x, y, w, h] = r.split(',').map(Number);
  setTimeout(() => {
    sel = { x, y, w, h }; phase = 'selected'; placeBar(); schedule();
    if (action !== 'hold') setTimeout(() => done(action), Number(ms) || 1500);
  }, 400);
}
