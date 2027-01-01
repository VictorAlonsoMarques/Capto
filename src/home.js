'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const q0 = new URLSearchParams(location.search);
let ST = null;            // estado de ajustes que devuelve el proceso principal
let items = [];
let section = 'library', filter = 'all', size = 'm', query = '';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fold = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmtDur = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtBytes = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(0) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
const time = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const label = (a) => (a ? a.replace('PrintScreen', 'Impr Pant').replace('Shift', 'Mayús').replace(/\+/g, ' + ') : 'Sin atajo');
const getp = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const patchFor = (p, v) => p.split('.').reverse().reduce((acc, k) => ({ [k]: acc }), v);
function dayLabel(t) {
  const d = new Date(t), today = new Date();
  const k = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((k(today) - k(d)) / 864e5);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  return d.toLocaleDateString('es-ES', { weekday: diff < 7 ? 'long' : undefined, day: 'numeric', month: 'long', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
}
async function set(patch) { ST = await capto.invoke('settings:set', patch); return ST; }

// ---------- barra lateral ----------
$$('[data-i]').forEach((s) => { s.innerHTML = icon(s.dataset.i); });
$('#bCap').innerHTML = icon('camera') + 'Capturar';
$('#bRec').innerHTML = icon('video'); $('#bOcr').innerHTML = icon('text'); $('#bScr').innerHTML = icon('monitor'); $('#bCol').innerHTML = icon('dropper'); $('#bPag').innerHTML = icon('scroll');
$('#sic').innerHTML = icon('search');
// botón de cabecera: modo claro / oscuro (el tema también se elige en Ajustes → General)
function paintThemeBtn() {
  const light = document.documentElement.dataset.theme === 'light';
  $('#themeBtn').innerHTML = icon(light ? 'sun' : 'moon');
  $('#themeBtn').dataset.tip = light ? 'Pasar a modo oscuro' : 'Pasar a modo claro';
}
$('#themeBtn').onclick = async () => { await set({ theme: document.documentElement.dataset.theme === 'light' ? 'dark' : 'light' }); if (settingsBuilt) syncSettings(); };
addEventListener('capto-theme', paintThemeBtn);
// si falta la miniatura se enseña la propia imagen: una tarjeta rota parece una captura perdida
document.addEventListener('error', (e) => { const i = e.target; if (i.tagName !== 'IMG' || !i.closest('.th')) return; if (i.dataset.full) { i.src = i.dataset.full; delete i.dataset.full; } else i.style.visibility = 'hidden'; }, true);
paintThemeBtn();
$('#dClose').innerHTML = icon('close');
const firstOf = (cap) => (ST.settings.flows.find((f) => f.on && f.capture === cap) || {}).id || cap;
$('#bCap').onclick = () => capto.send('flows:run', firstOf('region'));
$('#bRec').onclick = () => capto.send('flows:run', firstOf('record'));
$('#bOcr').onclick = () => capto.send('flows:run', firstOf('ocr'));
$('#bScr').onclick = () => capto.send('flows:run', firstOf('screen'));
$('#bPag').onclick = () => capto.send('flows:run', firstOf('scroll'));
$('#bCol').onclick = () => capto.send('flows:run', firstOf('color'));
$('#nav').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a) go(a.dataset.sec, a.dataset.filter); });
capto.on('home:section', (s) => go(s));

function moveNavInd() {
  const a = $$('#nav a').find((x) => x.classList.contains('on'));
  const ind = $('#navind');
  if (!a) { ind.style.opacity = 0; return; }
  ind.style.opacity = 1;
  ind.style.transform = `translateY(${a.offsetTop}px)`;
}
function go(sec, f) {
  section = sec || 'library';
  if (section === 'library' && f) filter = f;
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.sec === section && (section !== 'library' || a.dataset.filter === filter)));
  moveNavInd();
  $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + section));
  $('#title').textContent = { library: { all: 'Biblioteca', image: 'Imágenes', video: 'Vídeos', fav: 'Favoritos' }[filter], flows: 'Flujos', settings: 'Ajustes' }[section];
  $('#searchBox').classList.toggle('hidden', section !== 'library');
  $('#sizeSeg').classList.toggle('hidden', section !== 'library');
  if (section === 'library') { renderLibrary(); requestAnimationFrame(() => segment($('#sizeSeg'), size)); }
  if (section === 'flows') renderFlows();
  if (section === 'settings') renderSettings();
  set({ ui: { section, filter, size } });
}

function renderFoot() {
  const s = ST.stats;
  $('#cAll').textContent = items.length || ''; $('#cImg').textContent = items.filter((e) => e.kind === 'image').length || '';
  $('#cVid').textContent = items.filter((e) => e.kind === 'video').length || ''; $('#cFav').textContent = items.filter((e) => e.fav).length || '';
  $('#foot').innerHTML = `<div>${s.count} ${s.count === 1 ? 'captura' : 'capturas'} · ${fmtBytes(s.bytes)}</div><div class="meter"><i style="width:${Math.min(100, (s.bytes / 2e9) * 100)}%"></i></div><a id="openFolder">${icon('folder')}Abrir carpeta</a>`;
  $('#openFolder').onclick = () => capto.send('app:open-folder');
}

// ---------- biblioteca ----------
async function loadLib() { items = await capto.invoke('lib:list'); ST = await capto.invoke('settings:get'); renderFoot(); if (section === 'library') renderLibrary(true); }
capto.on('lib:changed', loadLib);

function snippet(text, terms) {
  if (!text || !terms.length) return '';
  const f = fold(text);
  const i = f.indexOf(terms[0]);
  if (i < 0) return '';
  const a = Math.max(0, i - 30);
  let s = esc(text.slice(a, i + 90).replace(/\s+/g, ' '));
  for (const t of terms) s = s.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (m) => `<mark>${m}</mark>`);
  return (a ? '…' : '') + s;
}
function banner() {
  if (!ST) return '';
  const cap = ST.settings.flows.find((f) => f.id === 'capturar');
  if (ST.snipping && cap && cap.hotkey === 'PrintScreen') return `<div class="banner">${icon('keyboard')}<span>Windows tiene reservada la tecla <b>Impr Pant</b> para Recortes. ¿Quieres que la use Capto?</span><button class="btn primary" id="fixSnip">Usar Impr Pant en Capto</button></div>`;
  const bad = ST.settings.flows.filter((f) => ST.hotkeyStatus[f.id] === 'fail');
  if (bad.length) return `<div class="banner">${icon('keyboard')}<span>${bad.map((f) => `<b>${esc(label(f.hotkey))}</b>`).join(', ')} ${bad.length === 1 ? 'lo está' : 'los están'} usando otra aplicación (¿ShareX?). Ciérrala o cambia el atajo.</span><button class="btn" id="goFlows">Ver flujos</button></div>`;
  return '';
}
function renderLibrary(quiet) {
  const v = $('#v-library');
  v.className = 'view on size-' + size;
  const terms = fold(query).split(/\s+/).filter(Boolean);
  let list = items;
  if (filter === 'image') list = list.filter((e) => e.kind === 'image');
  if (filter === 'video') list = list.filter((e) => e.kind === 'video');
  if (filter === 'fav') list = list.filter((e) => e.fav);
  if (terms.length) list = list.filter((e) => { const hay = fold([e.text, e.name, dayLabel(e.at), new Date(e.at).toLocaleDateString('es-ES'), e.kind === 'video' ? 'video grabacion' : ''].join(' ')); return terms.every((t) => hay.includes(t)); });
  let html = banner();
  if (!items.length) {
    const fl = ST ? ST.settings.flows.filter((f) => f.on && f.hotkey) : [];
    html += `<div class="empty"><img class="big" src="../res/icon-256.png" alt=""><h2>Aún no hay capturas</h2>
      <div>Capto vive en la bandeja del sistema. Usa estos atajos desde cualquier sitio:</div>
      <div class="keys">${fl.map((f) => `<kbd>${esc(label(f.hotkey))}</kbd><span>${esc(f.name)}</span>`).join('')}</div></div>`;
  } else if (!list.length) {
    html += `<div class="empty"><h2>${terms.length ? 'Sin resultados' : filter === 'fav' ? 'Sin favoritos' : 'Nada por aquí'}</h2><div>${terms.length ? `No hay capturas que contengan «${esc(query)}».` : filter === 'fav' ? 'Marca una captura con la estrella para tenerla a mano.' : 'Cuando hagas alguna aparecerá aquí.'}</div></div>`;
  } else {
    let cur = '', n = 0;
    for (const e of list) {
      const d = dayLabel(e.at);
      if (d !== cur) { if (cur) html += '</div>'; html += `<div class="day">${esc(d)}</div><div class="grid">`; cur = d; }
      const vid = e.kind === 'video';
      const snip = snippet(e.text, terms);
      html += `<div class="card" tabindex="0" draggable="true" data-id="${e.id}" style="animation-delay:${quiet ? 0 : Math.min(n++, 24) * 22}ms${quiet ? ';animation:none' : ''}">
        <div class="th"><img loading="lazy" src="${esc(e.thumbUrl)}" ${vid ? '' : `data-full="${esc(e.fileUrl)}"`} alt="">${vid ? `<video muted loop preload="none" data-src="${esc(e.fileUrl)}"></video>` : ''}
          ${vid ? `<span class="badge">${icon('play')}${fmtDur(e.dur || 0)}</span>` : e.edited ? `<span class="badge">${icon('edit')}Editada</span>` : ''}
          <button class="fav ${e.fav ? 'on' : ''}" data-a="fav" title="Favorito">${icon('star')}</button>
          <div class="over">
            ${vid ? `<button data-a="copyPath" title="Copiar ruta">${icon('link')}</button>` : `<button data-a="copy" title="Copiar">${icon('copy')}</button><button data-a="pin" title="Fijar en pantalla">${icon('pin')}</button><button data-a="redact" title="Ocultar datos sensibles">${icon('shield')}</button>`}
            <button data-a="folder" title="Mostrar en carpeta">${icon('folder')}</button>
            <button class="del" data-a="delete" title="Eliminar">${icon('trash')}</button>
          </div></div>
        <div class="meta"><b>${time(e.at)}</b><span>${e.w} × ${e.h}</span></div>
        ${snip ? `<div class="snip">${snip}</div>` : ''}
      </div>`;
    }
    html += '</div>';
  }
  v.innerHTML = html;
  const fix = $('#fixSnip'); if (fix) fix.onclick = async () => { ST = await capto.invoke('snipping:release'); renderLibrary(true); };
  const gf = $('#goFlows'); if (gf) gf.onclick = () => go('flows');
}
const lib = $('#v-library');
lib.addEventListener('click', (ev) => {
  const card = ev.target.closest('.card');
  if (!card) return;
  const b = ev.target.closest('[data-a]');
  const id = card.dataset.id;
  if (!b) return capto.send('lib:action', { action: 'edit', id });
  ev.stopPropagation();
  const a = b.dataset.a;
  if (a === 'delete') { card.classList.add('gone'); setTimeout(() => capto.send('lib:action', { action: 'delete', id }), 280); return; }
  if (a === 'fav') { b.classList.toggle('on'); const e = items.find((x) => x.id === id); if (e) e.fav = !e.fav; }
  capto.send('lib:action', { action: a, id });
  if (a === 'copy' || a === 'copyPath') { const old = b.innerHTML; b.innerHTML = icon('check'); setTimeout(() => { b.innerHTML = old; }, 900); }
});
lib.addEventListener('keydown', (ev) => {
  const card = ev.target.closest('.card');
  if (!card) return;
  if (ev.key === 'Enter') capto.send('lib:action', { action: 'edit', id: card.dataset.id });
  if (ev.key === 'Delete') { card.classList.add('gone'); setTimeout(() => capto.send('lib:action', { action: 'delete', id: card.dataset.id }), 280); }
  if (ev.ctrlKey && ev.key.toLowerCase() === 'c') capto.send('lib:action', { action: 'copy', id: card.dataset.id });
});
// arrastrar una captura fuera de Capto (Teams, Outlook, el Explorador…)
lib.addEventListener('dragstart', (ev) => { const card = ev.target.closest('.card'); if (!card) return; ev.preventDefault(); capto.send('drag:file', card.dataset.id); });
// vista previa de los vídeos al pasar el ratón
lib.addEventListener('mouseover', (ev) => {
  const card = ev.target.closest('.card'); if (!card) return;
  const v = card.querySelector('video'); if (!v || card.classList.contains('playing')) return;
  if (!v.src) v.src = v.dataset.src;
  card.classList.add('playing'); v.currentTime = 0; v.play().catch(() => {});
});
lib.addEventListener('mouseout', (ev) => {
  const card = ev.target.closest('.card'); if (!card || card.contains(ev.relatedTarget)) return;
  const v = card.querySelector('video'); if (!v) return;
  card.classList.remove('playing'); v.pause();
});
let qt = 0;
$('#q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { query = e.target.value.trim(); renderLibrary(); }, 140); });
$('#sizeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; size = b.dataset.v; segment($('#sizeSeg'), size); renderLibrary(true); set({ ui: { size } }); });
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); go('library'); $('#q').focus(); $('#q').select(); }
  if (e.key === 'Escape') {
    if ($('#drawer').classList.contains('on')) closeDrawer();
    else if (query) { $('#q').value = ''; query = ''; renderLibrary(); }
  }
});

// pegar o soltar una imagen de fuera: entra en la biblioteca y se abre en el editor
async function importFiles(files) {
  for (const f of files) if (f.type.startsWith('image/')) { try { await capto.invoke('import:bytes', new Uint8Array(await f.arrayBuffer())); } catch (e) { alert('No se ha podido abrir «' + f.name + '»: ' + e.message.replace(/^.*Error: /, '')); } }
}
addEventListener('paste', (e) => { if (e.target.tagName !== 'INPUT' && e.clipboardData.files.length) { e.preventDefault(); importFiles([...e.clipboardData.files]); } });
addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); importFiles([...e.dataTransfer.files]); } });

// ---------- flujos ----------
const CAPTURES = {
  region: ['region', 'Región o ventana', 'Arrastras una zona o haces clic en una ventana'],
  screen: ['monitor', 'Pantalla', 'Con atajo, la del ratón al instante; con botón, eliges cuál'],
  scroll: ['scroll', 'Página entera', 'Baja sola por la página y lo une todo en una imagen'],
  all: ['monitors', 'Todas las pantallas', 'Todos los monitores en una sola imagen'],
  last: ['last', 'Última zona', 'Repite la última región sin volver a elegirla'],
  record: ['video', 'Grabar vídeo', 'Graba una zona o la pantalla en MP4'],
  ocr: ['text', 'Copiar texto', 'Lee el texto de una zona y lo copia'],
  color: ['dropper', 'Cuentagotas', 'Copia el color de un píxel'],
};
const STEPS = {
  redact: ['shield', 'Ocultar datos sensibles', 'Busca y tapa emails, IPs, contraseñas… según tu nivel de rigor'],
  beautify: ['sparkle', 'Embellecer', 'Fondo, margen y sombra (los de tu último embellecido)'],
  copy: ['copy', 'Copiar imagen', 'Al portapapeles, lista para pegar'],
  copyPath: ['link', 'Copiar ruta del archivo', 'Para pegarla en un ticket o un chat'],
  pin: ['pin', 'Fijar en pantalla', 'Queda flotando encima de todo'],
  edit: ['edit', 'Abrir en el editor', 'Para anotar antes de compartir'],
  folder: ['folder', 'Mostrar en la carpeta', 'Abre el Explorador con el archivo marcado'],
  saveAs: ['save', 'Guardar como…', 'Te pregunta dónde guardarla además'],
  open: ['play', 'Reproducir al terminar', 'Abre el vídeo en tu reproductor'],
};
const IMG_STEPS = ['redact', 'beautify', 'copy', 'copyPath', 'pin', 'edit', 'folder', 'saveAs'];
const REC_STEPS = ['copyPath', 'folder', 'open'];
const ICONS = ['camera', 'shield', 'monitor', 'monitors', 'scroll', 'last', 'video', 'text', 'dropper', 'bolt', 'star', 'sparkle', 'image', 'edit', 'pin', 'link', 'file'];

function pipeHTML(f) {
  const c = CAPTURES[f.capture] || CAPTURES.region;
  const chips = [`<span class="chip">${icon(c[0])}${esc(c[1])}${f.capture === 'record' ? { ask: '', screen: ' · pantalla', last: ' · última zona' }[f.area || 'ask'] : ''}</span>`];
  if (f.delay) chips.push(`<span class="chip">${icon('timer')}${f.delay} s</span>`);
  if (f.capture === 'scroll' && f.fromTop === false) chips.push('<span class="chip">Desde donde estés</span>');
  if (f.capture === 'region' && f.ask) chips.push(`<span class="chip">${icon('more')}Barra de acciones</span>`);
  for (const s of f.steps || []) if (STEPS[s]) chips.push(`<span class="chip">${icon(STEPS[s][0])}${STEPS[s][1]}</span>`);
  if (f.capture === 'ocr') chips.push(`<span class="chip">${icon('copy')}Copiar texto</span>`);
  if (f.capture === 'color') chips.push(`<span class="chip">${icon('copy')}Copiar color</span>`);
  return chips.join(`<span class="to">${icon('arrowr')}</span>`);
}
function renderFlows() {
  const v = $('#v-flows');
  const flows = ST.settings.flows;
  v.innerHTML = `<p class="intro">Un <b>flujo</b> es una receta: <b>qué capturar</b> y <b>qué hacer después</b>. Ponle un atajo y Capto lo hace todo de una vez — por ejemplo, capturar, ocultar los datos del cliente, embellecer y dejarla copiada.</p>
    <div class="fgrid">${flows.map((f, i) => `
      <div class="flow ${f.on ? '' : 'offf'}" data-id="${f.id}" style="animation-delay:${i * 35}ms">
        <div class="fhead"><div class="fic">${icon(f.icon || 'bolt')}</div><div><div class="fname">${esc(f.name)}</div>
          <div class="fsub">${f.hotkey ? `<kbd>${esc(label(f.hotkey))}</kbd>` : 'Sin atajo'} ${ST.hotkeyStatus[f.id] === 'fail' ? '<span class="hkwarn">· en uso por otra app</span>' : ST.hotkeyStatus[f.id] === 'dup' ? '<span class="hkwarn">· atajo repetido</span>' : ''}</div></div>
          <button class="switch ${f.on ? 'on' : ''}" data-a="toggle" title="Activar o desactivar"></button></div>
        <div class="pipe">${pipeHTML(f)}</div>
        <div class="factions"><button class="btn" data-a="run">${icon('play')}Ejecutar</button><button class="btn ghost" data-a="edit">${icon('edit')}Editar</button></div>
      </div>`).join('')}
      <div class="flow new" data-a="new" style="animation-delay:${flows.length * 35}ms">${icon('plus')}<b>Nuevo flujo</b><span class="fsub">Combina captura y acciones a tu gusto</span></div>
    </div>
    <p class="ver" style="margin-top:22px"><a id="resetFlows" style="cursor:pointer;color:var(--muted)">Restablecer los flujos de fábrica</a></p>`;
  $('#resetFlows').onclick = async () => { if (confirm('¿Volver a los flujos de fábrica? Se perderán los que hayas creado o cambiado.')) { ST = await capto.invoke('flows:reset'); renderFlows(); } };
}
$('#v-flows').addEventListener('click', async (e) => {
  const card = e.target.closest('.flow');
  if (!card) return;
  const b = e.target.closest('[data-a]');
  const a = b ? b.dataset.a : 'edit';
  if (a === 'new') return openDrawer(null);
  const id = card.dataset.id;
  const flows = ST.settings.flows.map((f) => ({ ...f }));
  const f = flows.find((x) => x.id === id);
  if (a === 'toggle') { e.stopPropagation(); f.on = !f.on; b.classList.toggle('on', f.on); card.classList.toggle('offf', !f.on); await set({ flows }); return; }
  if (a === 'run') { e.stopPropagation(); return capto.send('flows:run', id); }
  openDrawer(f);
});

// cajón de edición
let draft = null;
function openDrawer(f) {
  draft = f ? JSON.parse(JSON.stringify(f)) : { id: 'f' + Date.now().toString(36), name: 'Mi flujo', icon: 'bolt', hotkey: '', capture: 'region', ask: false, delay: 0, area: 'ask', steps: ['copy'], on: true, isNew: true };
  $('#dTitle').textContent = f ? 'Editar flujo' : 'Nuevo flujo';
  $('#dDel').innerHTML = icon('trash') + 'Eliminar'; $('#dDel').style.display = f ? '' : 'none';
  $('#dDup').innerHTML = icon('dup') + 'Duplicar'; $('#dDup').style.display = f ? '' : 'none';
  $('#dTest').innerHTML = icon('play') + 'Probar';
  $('#dSave').innerHTML = icon('check') + 'Guardar';
  drawDrawer();
  $('#drawer').classList.add('on'); $('#scrim').classList.add('on');
  setTimeout(() => { const n = $('#fName'); if (n && !f) { n.focus(); n.select(); } }, 350);
}
function closeDrawer() { $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); capto.send('hotkeys:suspend', false); }
$('#dClose').onclick = closeDrawer; $('#scrim').onclick = closeDrawer;
function drawDrawer() {
  const d = draft;
  const isImg = ['region', 'screen', 'all', 'last', 'scroll'].includes(d.capture);
  const stepList = isImg ? IMG_STEPS : d.capture === 'record' ? REC_STEPS : [];
  $('#dBody').innerHTML = `
    <div class="fld"><label>Nombre</label><input class="inp" id="fName" value="${esc(d.name)}" maxlength="40">
      <div class="icons">${ICONS.map((i) => `<button data-icon="${i}" class="${d.icon === i ? 'on' : ''}">${icon(i)}</button>`).join('')}</div></div>
    <div class="fld"><label>Atajo de teclado <small>haz clic y pulsa la combinación · Supr lo quita</small></label><input class="hk" id="fHk" readonly value="${esc(label(d.hotkey))}" style="width:100%"></div>
    <div class="fld"><label>Qué capturar</label><div class="opts">${Object.entries(CAPTURES).map(([k, c]) => `<button class="opt ${d.capture === k ? 'on' : ''}" data-cap="${k}">${icon(c[0])}<div><b>${c[1]}</b><small>${c[2]}</small></div></button>`).join('')}</div></div>
    ${d.capture === 'record' ? `<div class="fld"><label>Zona a grabar</label><div class="seg" id="fArea"><button data-v="ask">${icon('region')}Elegirla</button><button data-v="screen">${icon('monitor')}Pantalla entera</button><button data-v="last">${icon('last')}La última</button></div><small class="hintline">Con varias pantallas, «Pantalla entera» te deja elegir cuál antes de empezar.</small></div>` : ''}
    ${d.capture === 'region' ? `<div class="fld"><div class="step ${d.ask ? 'on' : ''}" id="fAsk">${icon('more')}<div><b>Mostrar la barra de acciones al soltar</b><small>Si la quitas, el flujo se aplica en cuanto sueltas el ratón</small></div><button class="switch ${d.ask ? 'on' : ''}"></button></div></div>` : ''}
    ${d.capture === 'scroll' ? `<div class="fld"><div class="step ${d.fromTop !== false ? 'on' : ''}" id="fTop">${icon('scroll')}<div><b>Empezar desde arriba del todo</b><small>Si lo quitas, captura desde donde estés hasta el final</small></div><button class="switch ${d.fromTop !== false ? 'on' : ''}"></button></div></div>` : ''}
    ${['region', 'screen', 'all', 'last', 'ocr', 'scroll'].includes(d.capture) ? `<div class="fld"><label>Esperar antes de capturar <small>para abrir menús o tooltips</small></label><div class="seg" id="fDelay"><button data-v="0">No</button><button data-v="3">3 s</button><button data-v="5">5 s</button><button data-v="10">10 s</button></div></div>` : ''}
    ${stepList.length ? `<div class="fld"><label>Qué hacer después <small>se hace en este orden</small></label><div class="steps">${stepList.map((s) => `<div class="step ${d.steps.includes(s) ? 'on' : ''}" data-step="${s}">${icon(STEPS[s][0])}<div><b>${STEPS[s][1]}</b><small>${STEPS[s][2]}</small></div><button class="switch ${d.steps.includes(s) ? 'on' : ''}"></button></div>`).join('')}</div></div>` : `<div class="fld"><div class="note2">${icon('copy')}<span>${d.capture === 'ocr' ? 'El texto leído se copia directamente al portapapeles.' : 'El color se copia en formato #RRGGBB.'}</span></div></div>`}
    ${d.capture === 'record' ? `<div class="fld"><div class="step ${ST.settings.record.askFolder ? 'on' : ''}" id="fAskFolder">${icon('folder')}<div><b>Preguntar en qué carpeta guardar</b><small>Al acabar, eliges entre tus carpetas de confianza · vale para todas las grabaciones</small></div><button class="switch ${ST.settings.record.askFolder ? 'on' : ''}"></button></div></div>` : ''}
    <div class="preview"><div>Así funcionará</div><div class="pipe" id="fPrev">${pipeHTML(d)}</div></div>`;
  requestAnimationFrame(() => { if ($('#fArea')) segment($('#fArea'), d.area || 'ask'); if ($('#fDelay')) segment($('#fDelay'), d.delay || 0); });
  $('#fName').oninput = (e) => { draft.name = e.target.value; };
  hotkeyInput($('#fHk'), (acc) => { draft.hotkey = acc; $('#fHk').value = label(acc); refreshPrev(); });
}
function refreshPrev() { const p = $('#fPrev'); if (p) p.innerHTML = pipeHTML(draft); }
$('#dBody').addEventListener('click', (e) => {
  const ic = e.target.closest('[data-icon]');
  if (ic) { draft.icon = ic.dataset.icon; $$('[data-icon]').forEach((b) => b.classList.toggle('on', b === ic)); return; }
  const cap = e.target.closest('[data-cap]');
  if (cap) {
    draft.capture = cap.dataset.cap;
    if (draft.capture === 'record') draft.steps = draft.steps.filter((s) => REC_STEPS.includes(s));
    else if (['ocr', 'color'].includes(draft.capture)) draft.steps = [];
    else { draft.steps = draft.steps.filter((s) => IMG_STEPS.includes(s)); if (!draft.steps.length) draft.steps = ['copy']; }
    return drawDrawer();
  }
  const area = e.target.closest('#fArea button');
  if (area) { draft.area = area.dataset.v; segment($('#fArea'), draft.area); return refreshPrev(); }
  const dl = e.target.closest('#fDelay button');
  if (dl) { draft.delay = +dl.dataset.v; segment($('#fDelay'), draft.delay); return refreshPrev(); }
  if (e.target.closest('#fAsk')) { draft.ask = !draft.ask; const el = $('#fAsk'); el.classList.toggle('on', draft.ask); el.querySelector('.switch').classList.toggle('on', draft.ask); return refreshPrev(); }
  if (e.target.closest('#fTop')) { draft.fromTop = draft.fromTop === false; const el = $('#fTop'); el.classList.toggle('on', draft.fromTop); el.querySelector('.switch').classList.toggle('on', draft.fromTop); return refreshPrev(); }
  const af = e.target.closest('#fAskFolder');
  if (af) { toggleAskFolder().then(() => { const on = ST.settings.record.askFolder, el = $('#fAskFolder'); if (el) { el.classList.toggle('on', on); el.querySelector('.switch').classList.toggle('on', on); } }); return; }
  const st = e.target.closest('[data-step]');
  if (st) {
    const s = st.dataset.step, on = !draft.steps.includes(s);
    const order = draft.capture === 'record' ? REC_STEPS : IMG_STEPS;
    draft.steps = order.filter((x) => (x === s ? on : draft.steps.includes(x)));
    st.classList.toggle('on', on); st.querySelector('.switch').classList.toggle('on', on);
    refreshPrev();
  }
});
// activar «preguntar dónde guardar» sin ninguna carpeta de confianza no serviría de nada: se pide la primera en el momento
async function toggleAskFolder() {
  const on = !ST.settings.record.askFolder;
  if (on && !(ST.settings.files.trusted || []).length) ST = await capto.invoke('settings:pick-folder', 'trusted');
  await set({ record: { askFolder: on && !!(ST.settings.files.trusted || []).length } });
}
async function saveDraft(close = true) {
  const flows = ST.settings.flows.map((f) => ({ ...f }));
  const d = { ...draft }; delete d.isNew;
  d.name = (d.name || '').trim() || 'Flujo';
  const i = flows.findIndex((f) => f.id === d.id);
  if (i >= 0) flows[i] = d; else flows.push(d);
  await set({ flows });
  draft.isNew = false;
  if (close) closeDrawer();
  renderFlows();
}
$('#dSave').onclick = () => saveDraft(true);
$('#dTest').onclick = async () => { await saveDraft(false); capto.send('flows:run', draft.id); };
$('#dDup').onclick = () => { draft = { ...JSON.parse(JSON.stringify(draft)), id: 'f' + Date.now().toString(36), name: draft.name + ' (copia)', hotkey: '', builtin: false, isNew: true }; $('#dTitle').textContent = 'Nuevo flujo'; drawDrawer(); };
$('#dDel').onclick = async () => {
  if (!confirm(`¿Eliminar el flujo «${draft.name}»?`)) return;
  await set({ flows: ST.settings.flows.filter((f) => f.id !== draft.id) });
  closeDrawer(); renderFlows();
};

// captura de combinaciones de teclas
const KEYNAME = { ' ': 'Space', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', printscreen: 'PrintScreen', enter: 'Enter', tab: 'Tab', insert: 'Insert', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', pause: 'Pause' };
function hotkeyInput(inp, onSet) {
  inp.addEventListener('focus', () => { capto.send('hotkeys:suspend', true); inp.value = 'Pulsa la combinación…'; });
  inp.addEventListener('blur', () => { capto.send('hotkeys:suspend', false); if (inp.value === 'Pulsa la combinación…' || inp.value.startsWith('Añade')) inp.value = label(draft && draft.hotkey); });
  const take = (e) => {
    e.preventDefault();
    const raw = e.key.toLowerCase();
    if (['control', 'shift', 'alt', 'meta'].includes(raw)) return;
    if (raw === 'escape') return inp.blur();
    let acc = '';
    if (raw !== 'delete' && raw !== 'backspace') {
      const key = KEYNAME[raw] || (/^f\d{1,2}$/.test(raw) ? raw.toUpperCase() : raw.length === 1 ? raw.toUpperCase() : null);
      if (!key) return;
      const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
      if (!mods.length && !/^(F\d{1,2}|PrintScreen|Insert|Pause)$/.test(key)) { inp.value = 'Añade Ctrl, Alt o Mayús'; return; }
      acc = [...mods, key].join('+');
    }
    onSet(acc);
    inp.blur();
  };
  inp.addEventListener('keydown', take);
  inp.addEventListener('keyup', (e) => { if (e.key === 'PrintScreen') take(e); }); // Impr Pant solo llega como keyup
}

// ---------- ajustes ----------
const SOUND_LIB = [
  ['pirata', 'star', 'Pirata', '¡Arrr! (voz real)'], ['peo', 'cloud', 'Peo', 'Real · cambia cada vez'], ['melodia', 'sparkle', 'Melodía', 'Do · mi · sol'], ['campana', 'bell', 'Campana', 'Un «ding» limpio'],
  ['obturador', 'camera', 'Obturador', 'Cámara clásica'], ['moneda', 'bolt', 'Moneda', 'Estilo arcade'], ['burbuja', 'blur', 'Burbuja', 'Pop redondo'],
  ['laser', 'arrowr', 'Láser', '¡Piu!'], ['suave', 'speaker', 'Suave', 'Muy discreto'], ['clic', 'select', 'Clic', 'Casi inaudible'], ['off', 'close', 'Sin sonido', 'Silencio'],
];
const ACCENTS = ['#ff6a3d', '#3d8bff', '#8b5cf6', '#22c55e', '#ec4899', '#f59e0b', '#14b8a6', '#e5484d'];
const SW = (k) => `<button class="switch" data-sw="${k}"></button>`;
const SEG = (k, opts) => `<div class="seg" data-seg="${k}">${opts.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div>`;
const RANGE = (k, min, max, step, unit) => `<input type="range" data-range="${k}" min="${min}" max="${max}" step="${step}"><span class="val" data-val="${k}" data-unit="${unit}"></span>`;
const ROW = (title, desc, ctrl) => `<div class="row"><div class="lbl">${title}${desc ? `<small>${desc}</small>` : ''}</div>${ctrl}</div>`;
let settingsBuilt = false, lastDiag = null, diagRunning = false;
function flashBtn(sel) { const b = $(sel); if (!b) return; const old = b.innerHTML; b.innerHTML = icon('check') + 'Copiado'; setTimeout(() => { b.innerHTML = old; }, 1200); }
async function runDiag() {
  if (diagRunning) return;
  diagRunning = true;
  const box = $('#diagBody');
  if (box) box.innerHTML = `<div class="diagrow busy">${icon('search')}<div><b>Analizando…</b></div></div>`;
  try {
    lastDiag = await capto.invoke('diag:get');
    if (box) box.innerHTML = lastDiag.items.map((i) => `<div class="diagrow ${i.ok === true ? 'ok' : i.ok === 'warn' ? 'warn' : 'err'}">${icon(i.ok === true ? 'check' : i.ok === 'warn' ? 'search' : 'close')}<div><b>${esc(i.k)}</b><small>${esc(i.text)}</small></div></div>`).join('');
  } catch (e) { if (box) box.innerHTML = `<div class="diagrow err">${icon('close')}<div><b>No se pudo analizar</b><small>${esc(e.message)}</small></div></div>`; }
  diagRunning = false;
}
function renderSettings() {
  const v = $('#v-settings');
  if (!settingsBuilt) {
    const C = ST.categories;
    v.innerHTML = `
    <div class="tabs" id="tabs">${[['s-gen', 'sliders', 'General'], ['s-cap', 'region', 'Captura'], ['s-rec', 'video', 'Grabación'], ['s-files', 'folder', 'Archivos'], ['s-red', 'shield', 'Datos sensibles'], ['s-toast', 'bell', 'Avisos'], ['s-diag', 'bolt', 'Diagnóstico']].map(([id, i, t]) => `<button data-go="${id}">${icon(i)}${t}</button>`).join('')}</div>
    <div class="card2" id="s-gen"><h3>${icon('sliders')}General</h3>
      ${ROW('Tema', '', SEG('theme', [['dark', icon('moon') + 'Oscuro'], ['light', icon('sun') + 'Claro'], ['system', icon('monitor') + 'Sistema']]))}
      ${ROW('Color de la aplicación', 'Botones, selección y resaltados: elige uno o crea el tuyo con la rueda', `<div class="accents">${ACCENTS.map((a) => `<button data-accent="${a}" style="background:${a};color:${a}"></button>`).join('')}<label class="accent-custom tip" data-tip="Otro color" id="accentCustom"><input type="color" id="accentPick"></label></div>`)}
      <div class="row" style="flex-direction:column;align-items:stretch"><div class="lbl">Sonido al capturar<small>Haz clic en uno para oírlo y elegirlo · también suena al empezar y acabar de grabar</small></div>
        <div class="sounds" id="sounds">${SOUND_LIB.map(([v, i, t, d]) => `<button class="snd" data-snd="${v}">${icon(i)}<b>${t}</b><small>${d}</small></button>`).join('')}<button class="snd add" id="sndPick">${icon('plus')}<b>Añadir el mío…</b><small>WAV, MP3 u OGG</small></button></div></div>
      ${ROW('Volumen', '', RANGE('volume', 0, 100, 5, '%'))}
      ${ROW('Iniciar con Windows', 'Capto queda en la bandeja, listo para el primer Impr Pant', SW('startup'))}
      ${ROW('Ahorro de memoria', 'Desactiva la aceleración gráfica: unos 55 MB menos, pero las animaciones pueden ir algo menos fluidas. Se aplica al reiniciar Capto', `<button class="btn ghost hidden" id="relaunch">${icon('rotr')}Reiniciar ahora</button>` + SW('lowMemory'))}
    </div>
    <div class="card2" id="s-cap" style="animation-delay:40ms"><h3>${icon('region')}Captura</h3>
      ${ROW('Lupa', 'Ampliación con el color del píxel junto al cursor', SW('capture.magnifier'))}
      ${ROW('Detectar ventanas', 'Resalta la ventana bajo el ratón para capturarla con un clic', SW('capture.windows'))}
      ${ROW('Oscurecer la pantalla', 'Cuánto se oscurece lo que queda fuera de la selección', RANGE('capture.dim', 0, 85, 5, '%'))}
      ${ROW('Mostrar ayuda de atajos', 'La píldora con las teclas en la parte de arriba', SW('capture.hints'))}
    </div>
    <div class="card2" id="s-rec" style="animation-delay:80ms"><h3>${icon('video')}Grabación</h3>
      ${ROW('Al pulsar Grabar', 'Con varias pantallas, «Pantalla entera» te deja elegir cuál', `<div class="seg" id="recArea"><button data-v="ask">${icon('region')}Elegir zona</button><button data-v="screen">${icon('monitor')}Pantalla entera</button><button data-v="last">${icon('last')}Última zona</button></div>`)}
      ${ROW('Cuenta atrás', 'Unos segundos para prepararte antes de empezar', SEG('record.countdown', [['0', 'No'], ['3', '3 s'], ['5', '5 s']]))}
      ${ROW('Fotogramas por segundo', '60 se ve más fluido; 30 ocupa la mitad', SEG('record.fps', [['30', '30'], ['60', '60']]))}
      ${ROW('Calidad', 'Más calidad = archivos más grandes', SEG('record.quality', [['normal', 'Normal'], ['alta', 'Alta'], ['maxima', 'Máxima']]))}
      ${ROW('Micrófono', 'Activado de entrada (se puede cambiar al grabar)', SW('record.mic'))}
      ${ROW('Sonido del PC', 'Lo que suena en el equipo (vídeos, llamadas…)', SW('record.sys'))}
      ${ROW('Preguntar dónde guardar al acabar', '<span id="askNote"></span>', SW('record.askFolder'))}
    </div>
    <div class="card2" id="s-files" style="animation-delay:120ms"><h3>${icon('folder')}Archivos</h3>
      ${ROW('Carpeta de capturas', `<span class="path" id="fFolder"></span>`, `<button class="btn ghost" id="openF">${icon('open')}Abrir</button><button class="btn" id="pickF">Cambiar…</button>`)}
      ${ROW('Carpeta de vídeos', `<span class="path" id="fVideoFolder"></span><small>Si no eliges una, van con las capturas</small>`, `<button class="btn ghost" id="openFV">${icon('open')}Abrir</button><button class="btn ghost" id="resetFV">Usar la de capturas</button><button class="btn" id="pickFV">Cambiar…</button>`)}
      <div class="row" style="flex-direction:column;align-items:stretch"><div class="lbl">Carpetas de confianza<small>Las únicas que te puede ofrecer «Preguntar dónde guardar»</small></div>
        <div class="trusted" id="trustedList"></div>
        <button class="btn ghost" id="addTrusted" style="align-self:flex-start;margin-top:8px">${icon('plus')}Añadir carpeta…</button></div>
      ${ROW('Formato', 'PNG mantiene la calidad exacta; JPG ocupa menos', SEG('files.format', [['png', 'PNG'], ['jpg', 'JPG']]))}
      <div id="jpgRow">${ROW('Calidad JPG', '', RANGE('files.quality', 50, 100, 5, ''))}</div>
      ${ROW('Nombre de archivo', 'Usa {fecha}, {hora} y {tipo}', `<input class="inp" id="pattern" style="width:250px">`)}
      ${ROW('Una subcarpeta por mes', 'Por ejemplo Capto\\2026-11\\', SW('files.monthly'))}
    </div>
    <div class="card2" id="s-red" style="animation-delay:160ms"><h3>${icon('shield')}Ocultar datos sensibles</h3>
      <div class="how">
        <div><div class="n">1</div><b>Lee la imagen</b><p>Usa el reconocimiento de texto de Windows (OCR), en tu equipo y sin internet, para saber qué pone y dónde.</p></div>
        <div><div class="n">2</div><b>Busca patrones</b><p>Compara cada línea con reglas: forma de email, de IP, de IBAN (con su dígito de control), «Contraseña:» seguido de algo…</p></div>
        <div><div class="n">3</div><b>Tapa y te deja revisar</b><p>Pone un objeto encima de cada dato. Es editable: puedes quitar o añadir tapas en el editor antes de compartir.</p></div>
      </div>
      <div class="lbl" style="font-weight:600;margin-top:4px">Nivel de rigor</div>
      <div class="levels" id="levels">${[['basico', 1, 'Básico', 'Solo lo crítico: contraseñas, claves API, tarjetas e IBAN.'], ['normal', 2, 'Normal', 'Lo anterior + emails, teléfonos, DNI/NIE, IPs y MAC. Recomendado.'], ['estricto', 3, 'Estricto', 'Todo: también IDs/GUID, webs y dominios, usuarios y números largos.'], ['personalizado', 0, 'A medida', 'Eliges tú cada tipo de dato.']].map(([v, n, t, d]) => `<button class="lvl" data-level="${v}"><b>${t}</b><div class="bars">${[1, 2, 3].map((i) => `<i class="${n >= i ? 'f' : ''}"></i>`).join('')}</div><small>${d}</small></button>`).join('')}</div>
      <div class="cats" id="cats">${Object.entries(C).map(([k, c]) => `<div class="cat" data-cat="${k}"><span class="ck">${icon('check')}</span><div><b>${c.label}</b><small>${esc(c.ej)}</small></div></div>`).join('')}</div>
      <div class="lbl" style="font-weight:600">Cómo se tapa</div>
      <div class="styles" id="styles">
        <button class="sty" data-style="pixel"><div class="pv pixel">Clave: <i></i></div><b>Pixelar</b><small>Bloques grandes. Se nota que hay algo oculto, pero es ilegible.</small></button>
        <button class="sty" data-style="blur"><div class="pv blur">Clave: <i></i></div><b>Difuminar</b><small>Más discreto y elegante. Fuerte para que no se pueda leer.</small></button>
        <button class="sty" data-style="solid"><div class="pv solid">Clave: <i></i></div><b>Tapar</b><small>Bloque opaco. Lo más seguro: no queda ni rastro del dato.</small></button>
      </div>
      <div class="note2">${icon('eye')}<span><b>Revísalo siempre.</b> Solo encuentra lo que el OCR consigue leer: texto muy pequeño, borroso, girado o escrito a mano puede escaparse, y nombres de personas o empresas no se detectan (no tienen un patrón fijo). La imagen original se guarda aparte en tu equipo para poder deshacerlo; lo que compartes es la versión tapada.</span></div>
    </div>
    <div class="card2" id="s-toast" style="animation-delay:200ms"><h3>${icon('bell')}Avisos</h3>
      ${ROW('Mostrar aviso al capturar', 'Miniatura con accesos rápidos. Puedes arrastrarla a Teams, Outlook o una carpeta', `<button class="btn ghost" id="tToast">${icon('play')}Probar</button>` + SW('toast.on'))}
      ${ROW('Posición', 'Esquina de la pantalla donde aparece', `<div class="corners" id="corners"><button data-pos="tl"></button><button data-pos="tr"></button><button data-pos="bl"></button><button data-pos="br"></button></div>`)}
      ${ROW('Duración', 'Se pausa mientras tienes el ratón encima', RANGE('toast.secs', 2, 15, 1, ' s'))}
    </div>
    <div class="card2" id="s-diag" style="animation-delay:240ms"><h3>${icon('bolt')}Diagnóstico</h3>
      <p class="intro" style="margin:0 0 14px">Comprueba cada pieza de la que depende Capto (el ayudante de captura, el OCR, la grabación de vídeo, los atajos, las carpetas…). Si algo no te funciona, revisa esto antes de nada.</p>
      <div id="diagBody"></div>
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="btn" id="diagRun">${icon('bolt')}Analizar</button>
        <button class="btn ghost" id="diagCopy">${icon('copy')}Copiar el informe</button>
        <button class="btn ghost" id="diagLog">${icon('file')}Abrir el registro</button>
      </div>
    </div>
    <p class="ver" id="ver"></p>`;
    settingsBuilt = true;
    bindSettings();
  }
  syncSettings();
}
function syncSettings() {
  const s = ST.settings;
  $$('[data-sw]').forEach((b) => b.classList.toggle('on', !!getp(s, b.dataset.sw)));
  $$('[data-seg]').forEach((el) => segment(el, String(getp(s, el.dataset.seg))));
  const g = s.flows.find((f) => f.id === 'grabar') || s.flows.find((f) => f.capture === 'record');
  if ($('#recArea')) segment($('#recArea'), g ? g.area || 'ask' : 'ask');
  $$('[data-range]').forEach((r) => { r.value = getp(s, r.dataset.range); paintRange(r); });
  $$('[data-val]').forEach((v) => { v.textContent = getp(s, v.dataset.val) + v.dataset.unit; });
  $$('[data-accent]').forEach((b) => b.classList.toggle('on', b.dataset.accent === s.accent));
  const custom = !ACCENTS.includes(s.accent);
  $('#accentCustom').classList.toggle('on', custom);
  $('#accentCustom').style.color = custom ? s.accent : '';
  $('#accentCustom').style.background = custom ? s.accent : '';
  if (document.activeElement !== $('#accentPick')) $('#accentPick').value = /^#[0-9a-f]{6}$/i.test(s.accent) ? s.accent : '#ff6a3d';
  $('#fFolder').textContent = s.files.folder; $('#fFolder').title = s.files.folder;
  $('#fVideoFolder').textContent = s.files.videoFolder || '(la misma que las capturas)'; $('#fVideoFolder').title = s.files.videoFolder || '';
  $('#resetFV').classList.toggle('hidden', !s.files.videoFolder);
  const trusted = s.files.trusted || [];
  $('#askNote').textContent = s.record.askFolder && !trusted.length ? 'Falta añadir una carpeta de confianza (en Archivos)' : 'Al terminar eliges entre tus carpetas de confianza (se añaden en Archivos)';
  $('#trustedList').innerHTML = trusted.length
    ? trusted.map((p) => `<div class="trow" data-p="${esc(p)}"><span class="ic">${icon('folder')}</span><span class="tp" title="${esc(p)}">${esc(p)}</span><button class="btn ghost icon" data-open="${esc(p)}" title="Abrir">${icon('open')}</button><button class="btn ghost icon" data-rm="${esc(p)}" title="Quitar">${icon('trash')}</button></div>`).join('')
    : `<div class="trow empty">Ninguna todavía</div>`;
  if (document.activeElement !== $('#pattern')) $('#pattern').value = s.files.pattern;
  $('#jpgRow').style.display = s.files.format === 'jpg' ? '' : 'none';
  $$('[data-level]').forEach((b) => b.classList.toggle('on', b.dataset.level === s.redact.level));
  const active = s.redact.level === 'personalizado' ? Object.keys(s.redact.custom).filter((k) => s.redact.custom[k]) : ST.levels[s.redact.level] || [];
  $$('[data-cat]').forEach((c) => { c.classList.toggle('on', active.includes(c.dataset.cat)); c.classList.toggle('dis', s.redact.level !== 'personalizado'); });
  $$('[data-style]').forEach((b) => b.classList.toggle('on', b.dataset.style === s.redact.style));
  $$('[data-pos]').forEach((b) => b.classList.toggle('on', b.dataset.pos === s.toast.pos));
  $$('[data-snd]').forEach((b) => b.classList.toggle('on', b.dataset.snd === s.sound));
  const mine = $('#sndPick');
  if (mine) { mine.classList.toggle('on', s.sound === 'propio'); mine.querySelector('small').textContent = s.soundFile ? (s.soundName || 'Tu sonido') + ' · clic para cambiarlo' : 'WAV, MP3 u OGG'; }
  $('#ver').textContent = `Capto ${ST.version}` + (ST.ocr ? ` · OCR de Windows: ${ST.ocr.langs.join(', ')}` : '');
}
function bindSettings() {
  const v = $('#v-settings');
  v.addEventListener('click', async (e) => {
    const t = e.target;
    // solo se desplaza el contenido (scrollIntoView movería también la ventana entera)
    const go_ = t.closest('[data-go]'); if (go_) { v.scrollTo({ top: $('#' + go_.dataset.go).offsetTop - 58, behavior: 'smooth' }); return; }
    const sw = t.closest('[data-sw]');
    if (sw && sw.dataset.sw === 'record.askFolder') { await toggleAskFolder(); return syncSettings(); }
    if (sw) { sw.classList.toggle('on'); await set(patchFor(sw.dataset.sw, !getp(ST.settings, sw.dataset.sw))); if (sw.dataset.sw === 'lowMemory') $('#relaunch').classList.remove('hidden'); return syncSettings(); }
    if (t.closest('#relaunch')) return capto.send('app:relaunch');
    const sb = t.closest('[data-seg] button');
    if (sb) {
      const k = sb.parentElement.dataset.seg, cur = getp(ST.settings, k);
      const val = typeof cur === 'number' ? +sb.dataset.v : sb.dataset.v;
      segment(sb.parentElement, sb.dataset.v);
      await set(patchFor(k, val));
      if (k === 'sound' && val !== 'off') capto.send('sound:test', val);
      return syncSettings();
    }
    const ra = t.closest('#recArea button');
    if (ra) {
      segment($('#recArea'), ra.dataset.v);
      const flows = ST.settings.flows.map((f) => (f.capture === 'record' && (f.id === 'grabar' || f.builtin) ? { ...f, area: ra.dataset.v } : f));
      await set({ flows }); return;
    }
    const ac = t.closest('[data-accent]'); if (ac) { await set({ accent: ac.dataset.accent }); return syncSettings(); }
    const lv = t.closest('[data-level]'); if (lv) { await set({ redact: { level: lv.dataset.level } }); return syncSettings(); }
    const ca = t.closest('[data-cat]'); if (ca && ST.settings.redact.level === 'personalizado') { const k = ca.dataset.cat; await set({ redact: { custom: { [k]: !ST.settings.redact.custom[k] } } }); return syncSettings(); }
    const sy = t.closest('[data-style]'); if (sy) { await set({ redact: { style: sy.dataset.style } }); return syncSettings(); }
    const po = t.closest('[data-pos]'); if (po) { await set({ toast: { pos: po.dataset.pos } }); syncSettings(); capto.send('toast:test'); return; }
    const snd = t.closest('[data-snd]');
    if (snd) { const v = snd.dataset.snd; await set({ sound: v, soundPicked: true }); if (v !== 'off') capto.send('sound:test', v); return syncSettings(); }
    if (t.closest('#sndPick')) { try { ST = await capto.invoke('sound:pick'); } catch (err) { alert(err.message); } return syncSettings(); }
    if (t.closest('#tSound')) return capto.send('sound:test', ST.settings.sound === 'off' ? 'melodia' : ST.settings.sound);
    if (t.closest('#tToast')) return capto.send('toast:test');
    if (t.closest('#openF')) return capto.send('app:open-folder', 'images');
    if (t.closest('#pickF')) { ST = await capto.invoke('settings:pick-folder', 'images'); return syncSettings(); }
    if (t.closest('#openFV')) return capto.send('app:open-folder', 'videos');
    if (t.closest('#resetFV')) { await set({ files: { videoFolder: '' } }); return syncSettings(); }
    if (t.closest('#pickFV')) { ST = await capto.invoke('settings:pick-folder', 'videos'); return syncSettings(); }
    if (t.closest('#addTrusted')) { ST = await capto.invoke('settings:pick-folder', 'trusted'); return syncSettings(); }
    const rmT = t.closest('[data-rm]'); if (rmT) { const p = rmT.dataset.rm; await set({ files: { trusted: (ST.settings.files.trusted || []).filter((x) => x !== p) } }); return syncSettings(); }
    const openT = t.closest('[data-open]'); if (openT) { capto.send('app:open-known', openT.dataset.open); return; }
    if (t.closest('#diagRun')) return runDiag();
    if (t.closest('#diagCopy')) { if (lastDiag) { await capto.invoke('diag:copy', lastDiag.text); flashBtn('#diagCopy'); } return; }
    if (t.closest('#diagLog')) return capto.send('diag:open-log');
  });
  v.addEventListener('input', (e) => {
    const r = e.target.closest('[data-range]');
    if (r) { const val = $(`[data-val="${r.dataset.range}"]`); if (val) val.textContent = r.value + val.dataset.unit; }
  });
  v.addEventListener('change', async (e) => {
    const r = e.target.closest('[data-range]');
    if (r) { await set(patchFor(r.dataset.range, +r.value)); if (r.dataset.range === 'volume') capto.send('sound:test'); }
  });
  // color a medida: se aplica en vivo mientras se mueve la rueda (con un respiro para no saturar)
  let at = 0;
  $('#accentPick').addEventListener('input', (e) => { const v = e.target.value; document.documentElement.style.setProperty('--accent', v); clearTimeout(at); at = setTimeout(() => set({ accent: v }).then(syncSettings), 120); });
  let pt = 0;
  $('#pattern').addEventListener('input', (e) => { clearTimeout(pt); pt = setTimeout(() => set({ files: { pattern: e.target.value.trim() || 'Capto_{fecha}_{hora}' } }), 500); });
  // la pestaña activa sigue al desplazamiento
  v.addEventListener('scroll', () => {
    let cur = 's-gen';
    for (const c of $$('.card2', v)) if (c.offsetTop - v.scrollTop < 120) cur = c.id;
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.go === cur));
  });
  $$('#tabs button')[0].classList.add('on');
  runDiag();
}
capto.on('settings:changed', (s) => { if (ST) { ST.settings = s; if (settingsBuilt && section === 'settings') syncSettings(); } });

// ---------- arranque ----------
(async () => {
  ST = await capto.invoke('settings:get');
  items = await capto.invoke('lib:list');
  const ui = ST.settings.ui || {};
  size = ui.size || 'm';
  filter = ui.filter || 'all';
  renderFoot();
  go(q0.get('section') || ui.section || 'library', filter);
  addEventListener('resize', moveNavInd);
})();
