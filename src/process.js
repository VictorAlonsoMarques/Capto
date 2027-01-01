// Ventana oculta que aplica los pasos de imagen de un flujo (ocultar datos, embellecer)
// con el mismo motor que el editor, para que el resultado siga siendo editable.
'use strict';
capto.on('proc:run', async (job) => {
  try {
    const bmp = await createImageBitmap(new Blob([job.png], { type: 'image/png' }));
    const S = CaptoRender.scene(bmp);
    const doc = { objs: [], crop: null, beauty: { on: false } };
    let kinds = [], count = 0;
    if (job.lines) {
      const boxes = findSensitive(job.lines, job.cats);
      doc.objs.push(...CaptoRender.redactObjs(S, boxes, job.style));
      count = boxes.length;
      kinds = [...new Set(boxes.flatMap((b) => b.kinds))];
    }
    if (job.beauty) doc.beauty = { ...job.beauty, on: true };
    const png = await CaptoRender.exportPng(S, doc);
    capto.send('proc:done', { rid: job.rid, png, doc: CaptoRender.clean(doc), count, kinds });
  } catch (e) {
    capto.send('proc:done', { rid: job.rid, error: e.message || String(e) });
  }
});
// imagen de cualquier formato que entienda el navegador (webp, gif, bmp…) -> PNG
capto.on('proc:decode', async ({ rid, bytes }) => {
  try {
    const b = await createImageBitmap(new Blob([bytes])), c = document.createElement('canvas');
    c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0);
    capto.send('proc:done', { rid, png: new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()) });
  } catch { capto.send('proc:done', { rid, error: 'ese archivo no es una imagen que Capto entienda' }); }
});
capto.send('proc:ready');

// iconos del menú de la bandeja: el SVG de icons.js pasado a PNG de 32 px (16 px a 200 %)
capto.on('proc:icons', async ({ rid, names, color }) => {
  const out = {};
  for (const n of names) {
    try {
      const body = (ICONS[n] || '').replace(/currentColor/g, color);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 32;
      c.getContext('2d').drawImage(img, 0, 0, 32, 32);
      out[n] = c.toDataURL('image/png');
    } catch { /* icono que no se pudo dibujar */ }
  }
  capto.send('proc:icons-done', { rid, out });
});
