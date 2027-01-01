// Motor de dibujo compartido por el editor y por el procesado automático de los flujos.
// Un «documento» es { objs, crop, beauty, rot, flipH, flipV }: la imagen original nunca se toca.
'use strict';
window.CaptoRender = (function () {
  const BGS = [
    ['#ff7a45', '#ff3d77'], ['#5b8cff', '#a35bff'], ['#1fc8b4', '#3b82f6'], ['#f6d365', '#fda085'],
    ['#84fab0', '#8fd3f4'], ['#a18cd1', '#fbc2eb'], ['#2b2e36', '#121317'], ['#eef1f5', '#c9d0db'],
    '#ffffff', '#16171b', 'transparent',
  ];
  const EFFECTS = new Set(['pixel', 'blur', 'solid']);

  function scene(base) {
    const W = base.width, H = base.height;
    return { base, W, H, _doc: null, _src: null, unit: Math.min(8, Math.max(2.5, (H > W * 3 ? W * 1.2 : Math.max(W, H)) / 380)) };
  }
  // grosor/tamaño 1..10 (3 = normal); documentos de la v1 usaban «m»
  const level = (o) => (o.w != null ? o.w : o.m ? Math.max(1, Math.round((o.m - 0.4) / 0.2)) : 3);
  const strokePx = (S, o) => S.unit * (0.4 + level(o) * 0.2);
  const fontPx = (S, o) => Math.round((16 + S.unit * 2.6) * (0.55 + level(o) * 0.15));
  const nrm = (o) => ({ x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) });

  // ---------- imágenes añadidas ----------
  // En el documento solo va la clave; los datos se guardan aparte para que deshacer no copie megas cada vez
  const assets = new Map(); // clave -> { bmp, url }
  async function addAsset(blob, key = 'i' + Math.random().toString(36).slice(2, 10)) {
    const bmp = await createImageBitmap(blob);
    const url = await new Promise((r, j) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = j; fr.readAsDataURL(blob); });
    assets.set(key, { bmp, url }); return key;
  }
  async function loadAssets(list) {
    for (const [k, url] of Object.entries(list || {})) if (!assets.has(k)) {
      const [h, b] = url.split(','), bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
      await addAsset(new Blob([u], { type: (h.match(/:(.*?);/) || [])[1] }), k);
    }
  }
  const usedAssets = (doc) => Object.fromEntries((doc.objs || []).filter((o) => o.type === 'image' && assets.has(o.img)).map((o) => [o.img, assets.get(o.img).url]));
  const images = (doc) => (doc.objs || []).filter((o) => o.type === 'image');
  function drawImg(c, o) {
    const a = assets.get(o.img); if (!a) return;
    let b = a.bmp;
    if (o.ops && o.ops.length) { const k = o.ops.join(); if (!a.rot || a.rot.k !== k) a.rot = { k, cv: orient(a.bmp, { ops: o.ops }) }; b = a.rot.cv; }
    const r = nrm(o);
    c.save(); c.globalAlpha = o.op != null ? o.op : 1; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(b, r.x, r.y, r.w, r.h); c.restore();
  }
  // todo lo que ocupa el documento: la captura, el lienzo (que puede ser mayor) y las imágenes añadidas
  function extent(S, doc) {
    let x1 = 0, y1 = 0, x2 = S.W, y2 = S.H;
    for (const r of [doc.crop, ...images(doc).map(nrm)]) if (r) { x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y); x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h); }
    x1 = Math.floor(x1); y1 = Math.floor(y1);
    return { x: x1, y: y1, w: Math.ceil(x2) - x1, h: Math.ceil(y2) - y1 };
  }
  // Fondo del documento: captura + imágenes añadidas, sin anotaciones. Es lo que pixelan, difuminan y amplían los
  // efectos: si solo miraran la captura, lo tapado dentro de una imagen pegada seguiría viéndose
  function source(S) {
    const doc = S._doc || {}, ims = images(doc), E = extent(S, doc);
    if (!ims.length && E.x === 0 && E.y === 0 && E.w === S.W && E.h === S.H) return { cv: S.base, x: 0, y: 0, w: S.W, h: S.H, sig: '' };
    const sig = JSON.stringify([E, ims.map((o) => [o.img, o.x1, o.y1, o.x2, o.y2, o.op, o.ops])]);
    if (!S._src || S._src.sig !== sig) {
      const cv = document.createElement('canvas'); cv.width = E.w; cv.height = E.h;
      const c = cv.getContext('2d'); c.fillStyle = '#ffffff'; c.fillRect(0, 0, E.w, E.h); c.translate(-E.x, -E.y);
      c.clearRect(0, 0, S.W, S.H); c.drawImage(S.base, 0, 0); for (const o of ims) drawImg(c, o);
      S._src = { cv, x: E.x, y: E.y, w: E.w, h: E.h, sig };
    }
    return S._src;
  }

  function geo(S, doc, cropping) {
    const c = cropping ? extent(S, doc) : doc.crop || { x: 0, y: 0, w: S.W, h: S.H };
    const b = doc.beauty || {};
    const on = !cropping && !!b.on;
    const big = Math.max(c.w, c.h) > Math.min(c.w, c.h) * 4 ? Math.min(c.w, c.h) * 1.6 : Math.max(c.w, c.h); // una página muy larga no lleva un margen gigante
    const pad = on ? Math.round(big * ((b.pad != null ? b.pad : 50) / 100) * 0.16) : 0;
    const R = on ? Math.round(Math.min(c.w, c.h) * ((b.radius != null ? b.radius : 40) / 100) * 0.06) : 0;
    return { c, pad, R, ow: c.w + pad * 2, oh: c.h + pad * 2, on };
  }

  function composite(c, S, doc, g, opts = {}) {
    const b = doc.beauty || {};
    if (g.on) {
      const bg = BGS[b.bg || 0] || BGS[0];
      if (Array.isArray(bg)) { const gr = c.createLinearGradient(0, 0, g.ow, g.oh); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]); c.fillStyle = gr; c.fillRect(0, 0, g.ow, g.oh); }
      else if (bg !== 'transparent') { c.fillStyle = bg; c.fillRect(0, 0, g.ow, g.oh); }
      if (b.shadow !== false && g.pad > 0) {
        c.save();
        c.shadowColor = 'rgba(0,0,0,.38)'; c.shadowBlur = g.pad * 0.55; c.shadowOffsetY = g.pad * 0.16;
        c.fillStyle = '#000'; c.beginPath(); c.roundRect(g.pad, g.pad, g.c.w, g.c.h, g.R); c.fill();
        c.restore();
      }
    }
    c.save();
    c.translate(g.pad - g.c.x, g.pad - g.c.y);
    c.beginPath();
    if (g.R) c.roundRect(g.c.x, g.c.y, g.c.w, g.c.h, g.R); else c.rect(g.c.x, g.c.y, g.c.w, g.c.h);
    c.clip();
    S._doc = doc;
    if (g.c.x < 0 || g.c.y < 0 || g.c.x + g.c.w > S.W || g.c.y + g.c.h > S.H) { // lienzo ampliado: blanco alrededor de la captura
      c.fillStyle = '#ffffff'; c.beginPath(); c.rect(g.c.x, g.c.y, g.c.w, g.c.h); c.rect(0, 0, S.W, S.H); c.fill('evenodd');
    }
    c.drawImage(S.base, 0, 0);
    const objs = doc.objs || [];
    for (const o of objs) if (o.type === 'image') drawImg(c, o); // debajo de las anotaciones
    // los pasos se numeran solos según su orden: al borrar uno, los demás se reajustan
    let stepN = 0;
    for (const o of objs) if (o.type === 'step') o._n = ++stepN;
    for (const o of objs) if (EFFECTS.has(o.type) && o !== opts.skip) drawObj(c, S, o);
    const spots = objs.filter((o) => o.type === 'spot');
    if (spots.length) {
      c.save();
      c.fillStyle = `rgba(0,0,0,${Math.max(...spots.map((o) => (o.op != null ? o.op : 0.6)))})`;
      c.beginPath(); c.rect(g.c.x, g.c.y, g.c.w, g.c.h);
      for (const o of spots) { const r = nrm(o); c.roundRect(r.x, r.y, r.w, r.h, Math.min(r.w, r.h) * 0.08); }
      c.fill('evenodd');
      c.restore();
    }
    for (const o of objs) if (!EFFECTS.has(o.type) && o.type !== 'spot' && o.type !== 'image' && o !== opts.skip) drawObj(c, S, o);
    c.restore();
  }

  function shadowed(c, S, fn) {
    c.save();
    c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = S.unit * 1.2; c.shadowOffsetY = S.unit * 0.3;
    fn(); c.restore();
  }

  function drawObj(c, S, o) {
    const s = strokePx(S, o);
    c.save();
    c.globalAlpha = o.op != null && o.type !== 'spot' ? o.op : 1;
    c.lineCap = 'round'; c.lineJoin = 'round';
    if (o.dash) c.setLineDash([s * 2.2, s * 1.7]);
    switch (o.type) {
      case 'rect': case 'ellipse': {
        const r = nrm(o);
        shadowed(c, S, () => {
          c.beginPath();
          if (o.type === 'rect') c.roundRect(r.x, r.y, r.w, r.h, Math.min(s * 1.2, r.w / 2, r.h / 2));
          else c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
          if (o.fill) { c.save(); c.globalAlpha *= 0.3; c.fillStyle = o.color; c.fill(); c.restore(); }
          c.strokeStyle = o.color; c.lineWidth = s; c.stroke();
        });
        break;
      }
      case 'line': shadowed(c, S, () => { c.strokeStyle = o.color; c.lineWidth = s; c.beginPath(); c.moveTo(o.x1, o.y1); c.lineTo(o.x2, o.y2); c.stroke(); }); break;
      case 'arrow': shadowed(c, S, () => arrow(c, o, s)); break;
      case 'pen': shadowed(c, S, () => {
        const p = o.pts;
        c.strokeStyle = o.color; c.lineWidth = s; c.beginPath(); c.moveTo(p[0][0], p[0][1]);
        for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
        if (p.length > 1) c.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
        c.stroke();
      }); break;
      case 'marker': { const r = nrm(o); c.globalCompositeOperation = 'multiply'; c.globalAlpha *= 0.45; c.fillStyle = o.color === '#1c1c1e' ? '#888' : o.color; c.fillRect(r.x, r.y, r.w, r.h); break; }
      case 'text': text(c, S, o); break;
      case 'label': label(c, S, o); break;
      case 'bubble': bubble(c, S, o); break;
      case 'step': {
        const r = fontPx(S, o) * 0.62, ow = Math.max(1.5, r * 0.12);
        c.setLineDash([]);
        // el círculo puede llevar una «cola» que se estira hasta el punto exacto al que se señala (o.tx, o.ty)
        const tail = stepTail(o, r);
        const outline = () => {
          c.beginPath(); c.arc(o.x1, o.y1, r, 0, Math.PI * 2);
          if (tail) { c.moveTo(tail.b1[0], tail.b1[1]); c.lineTo(tail.tip[0], tail.tip[1]); c.lineTo(tail.b2[0], tail.b2[1]); c.closePath(); }
        };
        // 1.º el contorno blanco de la figura entera (círculo + cola, sin raya entre ellos), 2.º el relleno
        shadowed(c, S, () => { outline(); c.lineJoin = 'round'; c.strokeStyle = '#fff'; c.lineWidth = ow * 2; c.stroke(); });
        outline(); c.fillStyle = o.color; c.fill('nonzero');
        c.fillStyle = light(o.color) ? '#1c1c1e' : '#fff';
        c.font = `700 ${Math.round(r * 1.15)}px "Segoe UI", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(String(o._n || o.n || 1), o.x1, o.y1 + r * 0.06);
        break;
      }
      case 'pixel': pixelate(c, S, o); break;
      case 'blur': blur(c, S, o); break;
      case 'solid': { const r = nrm(o); c.fillStyle = o.color || '#111214'; c.beginPath(); c.roundRect(r.x, r.y, r.w, r.h, Math.min(4, r.h / 4)); c.fill(); break; }
      case 'lupa': lupa(c, S, o, s); break;
    }
    c.restore();
  }

  // geometría de la cola de un paso: dos puntos en el borde del círculo y la punta; null si no hay cola
  function stepTail(o, r) {
    if (o.tx == null) return null;
    const dx = o.tx - o.x1, dy = o.ty - o.y1, d = Math.hypot(dx, dy);
    if (d < r * 1.08) return null;
    // la base es estrecha (como la punta de un marcador de mapa) y nunca más ancha que la tangente al círculo
    const a = Math.atan2(dy, dx), phi = Math.min(0.5, Math.acos(Math.min(1, r / d)));
    return { b1: [o.x1 + r * Math.cos(a + phi), o.y1 + r * Math.sin(a + phi)], b2: [o.x1 + r * Math.cos(a - phi), o.y1 + r * Math.sin(a - phi)], tip: [o.tx, o.ty] };
  }

  const lum = (h) => { if (!h || h[0] !== '#') return 128; const n = parseInt(h.slice(1), 16); return (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000; };
  const light = (h) => lum(h) > 160;

  function arrow(c, o, s) {
    const { x1, y1, x2, y2 } = o;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1) return;
    const a = Math.atan2(y2 - y1, x2 - x1), cos = Math.cos(a), sin = Math.sin(a);
    const hl = Math.min(len * (o.head === 'both' ? 0.4 : 0.7), s * 3.4 + 8), hw = hl * 0.62;
    c.strokeStyle = c.fillStyle = o.color; c.lineWidth = s;
    const back = o.head === 'both' ? hl * 0.7 : 0;
    c.beginPath(); c.moveTo(x1 + cos * back, y1 + sin * back); c.lineTo(x2 - cos * hl * 0.7, y2 - sin * hl * 0.7); c.stroke();
    c.setLineDash([]);
    const head = (tx, ty, ca, sa) => {
      c.beginPath();
      c.moveTo(tx, ty);
      c.lineTo(tx - hl * ca - (hw / 2) * sa, ty - hl * sa + (hw / 2) * ca);
      c.lineTo(tx - hl * 0.78 * ca, ty - hl * 0.78 * sa);
      c.lineTo(tx - hl * ca + (hw / 2) * sa, ty - hl * sa - (hw / 2) * ca);
      c.closePath(); c.lineWidth = s * 0.5; c.fill(); c.stroke();
    };
    head(x2, y2, cos, sin);
    if (o.head === 'both') head(x1, y1, -cos, -sin);
  }

  function text(c, S, o) {
    const fs = fontPx(S, o), lh = fs * 1.25;
    c.font = `600 ${fs}px "Segoe UI", sans-serif`;
    c.textBaseline = 'top'; c.textAlign = 'left'; c.setLineDash([]);
    const lines = (o.text || '').split('\n');
    o._w = Math.max(...lines.map((l) => c.measureText(l).width), fs * 0.5);
    o._h = lines.length * lh;
    // contorno que contrasta: claro para textos muy oscuros, oscuro para el resto
    c.lineWidth = Math.max(2, fs * 0.16); c.lineJoin = 'round';
    c.strokeStyle = lum(o.color) < 70 ? '#ffffffd9' : '#000000a6';
    lines.forEach((l, i) => c.strokeText(l, o.x1, o.y1 + i * lh));
    c.fillStyle = o.color;
    lines.forEach((l, i) => c.fillText(l, o.x1, o.y1 + i * lh));
  }

  function label(c, S, o) {
    const fs = fontPx(S, o), lh = fs * 1.25, p = fs * 0.5;
    c.font = `600 ${fs}px "Segoe UI", sans-serif`;
    c.textBaseline = 'top'; c.textAlign = 'left'; c.setLineDash([]);
    const lines = (o.text || '').split('\n');
    const tw = Math.max(...lines.map((l) => c.measureText(l).width), fs * 0.5);
    o._w = tw + p * 2; o._h = lines.length * lh + p * 1.4;
    shadowed(c, S, () => { c.fillStyle = o.color; c.beginPath(); c.roundRect(o.x1, o.y1, o._w, o._h, Math.min(fs * 0.45, o._h / 2)); c.fill(); });
    c.fillStyle = light(o.color) ? '#16171b' : '#ffffff';
    lines.forEach((l, i) => c.fillText(l, o.x1 + p, o.y1 + p * 0.7 + i * lh));
  }

  // globo de texto: una etiqueta con pico hasta el punto que se señala (o.tx, o.ty)
  function bubble(c, S, o) {
    const fs = fontPx(S, o), lh = fs * 1.25, p = fs * 0.6;
    c.font = `600 ${fs}px "Segoe UI", sans-serif`;
    c.textBaseline = 'top'; c.textAlign = 'left'; c.setLineDash([]);
    const lines = (o.text || '').split('\n');
    o._w = Math.max(...lines.map((l) => c.measureText(l).width), fs * 0.8) + p * 2; o._h = lines.length * lh + p * 1.4;
    const cx = o.x1 + o._w / 2, cy = o.y1 + o._h / 2, rr = Math.min(fs * 0.6, o._h / 2);
    const outside = o.tx != null && !(o.tx > o.x1 && o.tx < o.x1 + o._w && o.ty > o.y1 && o.ty < o.y1 + o._h);
    const path = () => {
      c.beginPath(); c.roundRect(o.x1, o.y1, o._w, o._h, rr);
      if (!outside) return;
      const vert = Math.abs(o.ty - cy) / o._h >= Math.abs(o.tx - cx) / o._w, b = Math.min(fs * 0.55, (vert ? o._w : o._h) / 2 - rr * 0.4);
      const lim = (v, a, z) => (a > z ? (a + z) / 2 : Math.max(a, Math.min(z, v)));
      // el pico sale del lado que mira al punto, pegado al borde
      if (vert) { const x = lim(o.tx, o.x1 + rr + b, o.x1 + o._w - rr - b), y = o.ty > cy ? o.y1 + o._h - 1 : o.y1 + 1; c.moveTo(x - b, y); c.lineTo(o.tx, o.ty); c.lineTo(x + b, y); }
      else { const y = lim(o.ty, o.y1 + rr + b, o.y1 + o._h - rr - b), x = o.tx > cx ? o.x1 + o._w - 1 : o.x1 + 1; c.moveTo(x, y - b); c.lineTo(o.tx, o.ty); c.lineTo(x, y + b); }
      c.closePath();
    };
    shadowed(c, S, () => { path(); c.lineJoin = 'round'; c.strokeStyle = '#ffffff'; c.lineWidth = Math.max(2, fs * 0.14); c.stroke(); });
    path(); c.fillStyle = o.color; c.fill('nonzero');
    if (outside) { c.save(); c.beginPath(); c.roundRect(o.x1, o.y1, o._w, o._h, rr); c.fill(); c.restore(); }
    c.fillStyle = light(o.color) ? '#16171b' : '#ffffff';
    lines.forEach((l, i) => c.fillText(l, o.x1 + p, o.y1 + p * 0.7 + i * lh));
  }

  function pixelate(c, S, o) {
    const r = nrm(o), src = source(S);
    const x = Math.max(src.x, Math.floor(r.x)), y = Math.max(src.y, Math.floor(r.y));
    const w = Math.min(src.x + src.w - x, Math.ceil(r.x + r.w) - x), h = Math.min(src.y + src.h - y, Math.ceil(r.y + r.h) - y);
    if (w < 2 || h < 2) return;
    const b = Math.max(5, Math.min(Math.round(S.unit * 1.7 * level(o)), Math.round(Math.min(w, h) / 2.2)));
    const key = [x, y, w, h, b, src.sig].join(',');
    if (o._k !== key) {
      const sw = Math.max(1, Math.ceil(w / b)), sh = Math.max(1, Math.ceil(h / b));
      const t = document.createElement('canvas'); t.width = sw; t.height = sh;
      const tc = t.getContext('2d'); tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
      tc.drawImage(src.cv, x - src.x, y - src.y, w, h, 0, 0, sw, sh);
      Object.defineProperty(o, '_c', { value: t, writable: true, configurable: true, enumerable: false });
      o._k = key;
    }
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.imageSmoothingEnabled = false;
    c.drawImage(o._c, x, y, o._c.width * b, o._c.height * b);
  }

  function blur(c, S, o) {
    const r = nrm(o), src = source(S);
    if (r.w < 2 || r.h < 2) return;
    const rad = Math.max(3, Math.min(r.w, r.h) / 4) * (level(o) / 3);
    const m = rad * 2.5;
    c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip();
    c.filter = `blur(${rad}px)`;
    c.drawImage(src.cv, r.x - m - src.x, r.y - m - src.y, r.w + m * 2, r.h + m * 2, r.x - m, r.y - m, r.w + m * 2, r.h + m * 2);
    c.filter = 'none';
  }

  function lupa(c, S, o, s) {
    const r = nrm(o), src = source(S);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rs = Math.max(4, Math.max(r.w, r.h) / 2), z = o.z || 2, R = rs * z;
    c.setLineDash([]);
    c.save(); c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = S.unit * 5; c.shadowOffsetY = S.unit;
    c.fillStyle = '#000'; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill(); c.restore();
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.clip();
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(src.cv, cx - rs - src.x, cy - rs - src.y, rs * 2, rs * 2, cx - R, cy - R, R * 2, R * 2);
    c.restore();
    c.lineWidth = Math.max(2, s); c.strokeStyle = o.color || '#ffffff';
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
  }

  function bbox(S, o) {
    switch (o.type) {
      case 'pen': { const xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
      case 'text': case 'label': return { x: o.x1, y: o.y1, w: o._w || 10, h: o._h || 10 };
      case 'bubble': {
        const xs = [o.x1, o.x1 + (o._w || 10)], ys = [o.y1, o.y1 + (o._h || 10)];
        if (o.tx != null) { xs.push(o.tx); ys.push(o.ty); }
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      }
      case 'step': {
        const r = fontPx(S, o) * 0.62;
        const xs = [o.x1 - r, o.x1 + r], ys = [o.y1 - r, o.y1 + r];
        if (o.tx != null) { xs.push(o.tx); ys.push(o.ty); }
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      }
      case 'lupa': { const r = nrm(o); const R = Math.max(4, Math.max(r.w, r.h) / 2) * (o.z || 2); return { x: r.x + r.w / 2 - R, y: r.y + r.h / 2 - R, w: R * 2, h: R * 2 }; }
      default: return nrm(o);
    }
  }

  // objetos que tapan los datos sensibles encontrados
  function redactObjs(S, boxes, style) {
    const pad = Math.max(2, S.unit * 0.6);
    const type = style === 'blur' ? 'blur' : style === 'solid' ? 'solid' : 'pixel';
    return boxes.map((b) => ({ type, x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad, auto: true, kinds: b.kinds, w: type === 'blur' ? 6 : 3 }));
  }

  // giros y volteos: se aplican a la imagen base; las anotaciones viven ya en el espacio girado
  // doc.ops: lista de giros/volteos en el orden en que se hicieron ('cw', 'ccw', 'fh', 'fv')
  function orient(bitmap, doc) {
    let src = bitmap;
    for (const op of doc.ops || []) {
      const sw = src.width, sh = src.height, turn = op === 'cw' || op === 'ccw';
      const cv = document.createElement('canvas'); cv.width = turn ? sh : sw; cv.height = turn ? sw : sh;
      const c = cv.getContext('2d');
      if (op === 'cw') { c.translate(sh, 0); c.rotate(Math.PI / 2); }
      else if (op === 'ccw') { c.translate(0, sw); c.rotate(-Math.PI / 2); }
      else if (op === 'fh') { c.translate(sw, 0); c.scale(-1, 1); }
      else if (op === 'fv') { c.translate(0, sh); c.scale(1, -1); }
      c.drawImage(src, 0, 0);
      src = cv;
    }
    return src;
  }
  // cómo se mueve un punto con cada operación (para recolocar las anotaciones)
  function opPoint(op, W, H) {
    return { cw: (x, y) => [H - y, x], ccw: (x, y) => [y, W - x], fh: (x, y) => [W - x, y], fv: (x, y) => [x, H - y] }[op];
  }

  function sample(S, x, y) {
    const src = source(S), cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const c = cv.getContext('2d', { willReadFrequently: true });
    const px = Math.max(0, Math.min(src.w - 1, Math.floor(x - src.x))), py = Math.max(0, Math.min(src.h - 1, Math.floor(y - src.y)));
    c.drawImage(src.cv, px, py, 1, 1, 0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  async function exportPng(S, doc) {
    const g = geo(S, doc, false);
    const oc = document.createElement('canvas');
    oc.width = Math.round(g.ow); oc.height = Math.round(g.oh);
    const c = oc.getContext('2d');
    c.imageSmoothingQuality = 'high';
    composite(c, S, doc, g);
    const blob = await new Promise((r) => oc.toBlob(r, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  const clean = (doc) => JSON.parse(JSON.stringify(doc, (k, v) => (k.startsWith('_') ? undefined : v)));

  // recorte que quita los bordes lisos (null si no hay nada que quitar)
  function trimRect(S, doc) {
    S._doc = doc; const src = source(S), r = doc.crop || { x: 0, y: 0, w: S.W, h: S.H };
    const cv = document.createElement('canvas'), W = Math.round(r.w), H = Math.round(r.h), B = 400; cv.width = W; cv.height = B;
    const c = cv.getContext('2d', { willReadFrequently: true });
    // por bandas: una página entera no cabe de una vez
    const band = (y, h) => { c.clearRect(0, 0, W, B); c.drawImage(src.cv, r.x - src.x, r.y - src.y + y, W, h, 0, 0, W, h); return c.getImageData(0, 0, W, h).data; };
    const near = (d, i, k) => Math.abs(d[i] - k[0]) + Math.abs(d[i + 1] - k[1]) + Math.abs(d[i + 2] - k[2]) <= 14;
    const ref = band(0, 1), tl = [ref[0], ref[1], ref[2]], last = band(H - 1, 1), br = [last[(W - 1) * 4], last[(W - 1) * 4 + 1], last[(W - 1) * 4 + 2]];
    let top = H, bottom = -1, left = W, right = -1;
    for (let y0 = 0; y0 < H; y0 += B) {
      const h = Math.min(B, H - y0), d = band(y0, h);
      for (let y = 0; y < h; y++) {
        let a = 0; while (a < W && near(d, (y * W + a) * 4, tl)) a++;
        let b = W - 1; while (b >= 0 && near(d, (y * W + b) * 4, br)) b--;
        if (a < W) { top = Math.min(top, y0 + y); left = Math.min(left, a); }
        if (b >= 0) { bottom = Math.max(bottom, y0 + y); right = Math.max(right, b); }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (w < 8 || h < 8 || (w === W && h === H)) return null;
    return { x: Math.round(r.x) + left, y: Math.round(r.y) + top, w, h };
  }

  return { assets, addAsset, loadAssets, usedAssets, images, extent, source, trimRect, stepTail, BGS, EFFECTS, scene, level, strokePx, fontPx, nrm, geo, composite, drawObj, bbox, redactObjs, orient, opPoint, sample, exportPng, clean, light };
})();
