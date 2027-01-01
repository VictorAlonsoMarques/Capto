// Detección de datos sensibles sobre el resultado del OCR (líneas con palabras y sus cajas).
// Cada regla pertenece a una categoría; el nivel de rigor decide qué categorías se aplican.
'use strict';
(function () {
  const CATEGORIES = {
    secretos: { label: 'Contraseñas, tokens y claves API', ej: 'Contraseña: Hola123 · eyJhbGci… · sk-…' },
    banco: { label: 'Tarjetas e IBAN', ej: '4111 1111 1111 1111 · ES91 2100 …' },
    email: { label: 'Correos electrónicos', ej: 'nombre@empresa.es' },
    telefono: { label: 'Teléfonos', ej: '612 345 678 · +34 93 …' },
    documento: { label: 'DNI / NIE', ej: '12345678Z · X1234567L' },
    red: { label: 'IPs y MAC', ej: '192.168.1.10 · fe80::1 · 00-1A-2B-…' },
    ids: { label: 'IDs y GUID (tenant, cliente…)', ej: '72f988bf-86f1-41af-…' },
    urls: { label: 'Direcciones web y dominios', ej: 'intranet.empresa.local · https://…' },
    numeros: { label: 'Números largos (facturas, series…)', ej: '20261110 · 548912' },
    usuarios: { label: 'Nombres de usuario', ej: 'Usuario: jgarcia · login: admin' },
  };
  const LEVELS = {
    basico: ['secretos', 'banco'],
    normal: ['secretos', 'banco', 'email', 'telefono', 'documento', 'red'],
    estricto: Object.keys(CATEGORIES),
  };

  const mixed = (m) => (/[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m)) || /^[0-9a-f]{32,}$/i.test(m);
  // dígito de control de las tarjetas: evita tapar cualquier serie de 16 cifras
  function luhn(m) {
    const d = m.replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    return sum % 10 === 0;
  }
  const RULES = [
    ['email', 'email', /[\w.+-]+ ?@ ?[\w-]+(?:\.[\w-]+)+/g],
    ['red', 'IP', /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/\d{1,2})?(?::\d{2,5})?\b/g],
    ['red', 'IPv6', /(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:?(?:[0-9a-f]{1,4})?(?::[0-9a-f]{1,4}){0,6}(?![\w:])/gi, (m) => (m.match(/:/g) || []).length >= 3 && (/[a-f]/i.test(m) || /[0-9a-f]{4}/i.test(m))],
    // el OCR confunde 0 con O y a veces parte los identificadores largos con espacios
    ['red', 'MAC', /\b(?:[0-9a-fo]{2}[:-]){5}[0-9a-fo]{2}\b/gi],
    ['ids', 'GUID', /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi],
    ['ids', 'GUID', /(?<![\w-])[0-9a-f]{4,}(?:[- ]+[0-9a-f]{2,}){2,}(?![\w-])/gi, (m) => (m.match(/[0-9a-f]/gi) || []).length >= 24 && m.includes('-') && /[a-f]/i.test(m) && /\d/.test(m)],
    ['banco', 'IBAN', /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g],
    ['banco', 'tarjeta', /\b(?:\d{4}[ -]?){3}\d{4}\b/g, luhn],
    ['telefono', 'teléfono', /(?:\+\d{1,3}[ .-]?)?\(?\d{2,4}\)?(?:[ .-]?\d{2,4}){2,4}/g, (m) => {
      const d = m.replace(/\D/g, '');
      if (d.length < 9 || d.length > 15) return false;
      if (/^\d{4}[-/.]\d{2}[-/.]\d{2}$/.test(m.trim())) return false; // fechas
      return m.trim().startsWith('+') || /^[6-9]\d{8}$/.test(d);
    }],
    ['documento', 'DNI', /\b[XYZ]?\d{7,8}-?[A-Z]\b/g],
    ['secretos', 'token', /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g],
    ['secretos', 'token', /(?<![\w/.-])[A-Za-z0-9_\-+/=]{28,}/g, mixed],
    ['secretos', 'secreto', /[?&](?:token|key|sig|code|password|pwd|secret|access_token|apikey)=[^&\s]+/gi],
    ['urls', 'URL', /\b(?:https?:\/\/|www\.)[^\s]+/gi],
    ['urls', 'dominio', /\b(?:[a-z0-9-]+\.)+(?:local|lan|corp|intra|internal|es|com|net|org|eu|cat|io|solutions|cloud|app|dev)\b/gi, (m) => !/^\d/.test(m) && m.length > 6],
    ['numeros', 'número', /(?<![\w.,:/-])\d{6,}(?![\w.,:/-])/g],
    ['ids', 'código', /(?<![\w-])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{3,}(?:-[A-Z0-9]{2,}){2,}(?![\w-])/g],
  ];
  // «Contraseña: xxxx», «password = xxxx», «API key: xxxx»… se tapa lo que va detrás
  const KEYS = [
    ['secretos', 'contraseña', /\b(?:password|passwd|pwd|pass|contrase(?:ñ|n)a|clave|secret|secreto|token|api[ _-]?key|pin)\s*[:=]\s*(\S.*)$/id],
    ['usuarios', 'usuario', /\b(?:usuario|user(?:name)?|login|cuenta|account|upn)\s*[:=]\s*(\S+)/id],
  ];

  function categoriesFor(cfg) {
    if (!cfg) return LEVELS.normal;
    if (cfg.level === 'personalizado') return Object.keys(cfg.custom || {}).filter((k) => cfg.custom[k]);
    return LEVELS[cfg.level] || LEVELS.normal;
  }

  function findSensitive(lines, cats) {
    const on = new Set(cats || LEVELS.normal);
    const boxes = [];
    for (const line of lines || []) {
      const words = line.words || [];
      if (!words.length) continue;
      let s = '';
      const spans = words.map((w) => { const a = s.length; s += w.t; const b = s.length; s += ' '; return [a, b]; });
      const hits = [];
      for (const [cat, kind, re, ok] of RULES) {
        if (!on.has(cat)) continue;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(s))) {
          if (!m[0].trim()) { re.lastIndex++; continue; }
          if (ok && !ok(m[0])) continue;
          hits.push([m.index, m.index + m[0].length, kind]);
        }
      }
      for (const [cat, kind, re] of KEYS) {
        if (!on.has(cat)) continue;
        const km = re.exec(s);
        if (km && km.indices && km.indices[1]) hits.push([km.indices[1][0], km.indices[1][1], kind]);
      }
      for (const [a, b, kind] of hits) {
        let box = null;
        words.forEach((w, i) => {
          const [wa, wb] = spans[i];
          if (wb <= a || wa >= b) return;
          box = box ? { x1: Math.min(box.x1, w.x), y1: Math.min(box.y1, w.y), x2: Math.max(box.x2, w.x + w.w), y2: Math.max(box.y2, w.y + w.h) } : { x1: w.x, y1: w.y, x2: w.x + w.w, y2: w.y + w.h };
        });
        if (box) boxes.push({ ...box, kind });
      }
    }
    // une cajas solapadas para no tapar dos veces lo mismo
    const out = [];
    for (const b of boxes) {
      const o = out.find((c) => b.x1 <= c.x2 && b.x2 >= c.x1 && b.y1 <= c.y2 && b.y2 >= c.y1);
      if (o) { o.x1 = Math.min(o.x1, b.x1); o.y1 = Math.min(o.y1, b.y1); o.x2 = Math.max(o.x2, b.x2); o.y2 = Math.max(o.y2, b.y2); if (!o.kinds.includes(b.kind)) o.kinds.push(b.kind); }
      else out.push({ ...b, kinds: [b.kind] });
    }
    return out;
  }

  const api = { findSensitive, categoriesFor, CATEGORIES, LEVELS };
  if (typeof module !== 'undefined') module.exports = api;
  else Object.assign(window, api);
})();
