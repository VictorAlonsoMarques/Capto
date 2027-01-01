// Tema (claro/oscuro/sistema), color de acento e interacciones comunes a todas las ventanas.
'use strict';
(function () {
  const root = document.documentElement;
  const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (h, t, k) => '#' + hex(h).map((v, i) => Math.round(v + (t[i] - v) * k).toString(16).padStart(2, '0')).join('');
  function apply(t) {
    if (!t) return;
    root.dataset.theme = t.theme === 'light' ? 'light' : 'dark';
    const a = t.accent || '#ff6a3d';
    const [r, g, b] = hex(a);
    const light = (r * 299 + g * 587 + b * 114) / 1000 > 150;
    root.style.setProperty('--accent', a);
    root.style.setProperty('--accent-2', mix(a, [255, 255, 255], 0.18));
    root.style.setProperty('--accent-ink', light ? '#16110c' : '#ffffff');
    window.CAPTO_THEME = t;
    window.dispatchEvent(new CustomEvent('capto-theme', { detail: t }));
  }
  // aplicado al instante desde la URL para que no parpadee
  const q = new URLSearchParams(location.search);
  if (q.get('theme')) apply({ theme: q.get('theme'), accent: q.get('accent') });
  if (window.capto) {
    capto.on('theme:changed', apply);
    // siempre se consulta el tema actual: la dirección de la ventana puede traer uno antiguo (p. ej. al recargar)
    capto.invoke('theme:get').then(apply);
  }

  // onda al pulsar cualquier botón .btn
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest && e.target.closest('.btn');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 2.2;
    const s = document.createElement('span');
    s.className = 'ripple';
    s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    b.appendChild(s);
    setTimeout(() => s.remove(), 600);
  });

  // deslizadores: la parte rellena sigue al valor
  const paint = (el) => { const p = ((el.value - (el.min || 0)) / ((el.max || 100) - (el.min || 0))) * 100; el.style.setProperty('--p', p + '%'); };
  document.addEventListener('input', (e) => { if (e.target.type === 'range') paint(e.target); });
  window.paintRange = paint;

  // controles segmentados con píldora animada
  window.segment = function (el, value) {
    let pill = el.querySelector('.pill');
    if (!pill) { pill = document.createElement('span'); pill.className = 'pill'; el.prepend(pill); }
    const btns = [...el.querySelectorAll('button')];
    btns.forEach((b) => b.classList.toggle('on', b.dataset.v === String(value)));
    const on = btns.find((b) => b.dataset.v === String(value));
    if (on) { pill.style.width = on.offsetWidth + 'px'; pill.style.transform = `translateX(${on.offsetLeft - 3}px)`; pill.style.opacity = 1; } else pill.style.opacity = 0;
  };
})();
