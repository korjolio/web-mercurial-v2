// Cotizador de transporte (/cotizar-transporte, 16-12-2026): ramas viaje específico, importación y exportación
// (la póliza anual tiene sus pruebas en tests/poliza-terrestre.test.js). Listas módulo = HTML, validación por rama,
// lo que llega a Kommo y los enlaces de las páginas de transporte. Todo local: correo simulado y Kommo falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const ter = require('../transporte-terrestre');
const cot = require('../transporte-cotizar');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const HTML = leer('cotizar-transporte.html');
const JS = leer('src/js/cotizar-transporte.js');
const hoy = ter.hoyChile();
const enDias = d => { const t = new Date(hoy + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

const contacto = {
  tipo_persona: 'juridica', rut: '76.826.322-1', empresa: 'Comercial Prueba SpA', nombre: 'Cliente Prueba',
  correo: 'prueba@example.com', telefono: '+56 9 1234 5678', asegura_hoy: '', pagina: 'https://mercurial.cl/cotizar-transporte'
};
const VIAJE = extra => ({
  tipo: 'carga', ref: 'VIAJE-ESPECIFICO', materias: ['Alimentos Frescos'], materia_otra: '', embalaje: 'Cajas de cartón', robo: 'No',
  origen_region: 'Metropolitana', origen_ciudad: 'Quilicura', destino_region: 'Los Lagos', destino_ciudad: 'Puerto Montt',
  fecha_viaje: enDias(10), vehiculo: 'Camión', monto_uf: 1500, ...contacto, ...extra
});
const IMPO = extra => ({
  tipo: 'carga', ref: 'IMPORTACION', materias: ['Maquinarias, repuestos o partes y piezas'], materia_otra: '', embalaje: 'Full container',
  medio: 'Marítimo', pais: 'China', valor_usd: 25000, frecuencia: 'uno', fecha_embarque: enDias(30), ...contacto, ...extra
});
const EXPO = extra => ({
  tipo: 'carga', ref: 'EXPORTACION', materias: ['Alimentos Congelados'], materia_otra: '', embalaje: 'Container refrigerado',
  medio: 'Marítimo', pais: 'Corea del Sur', incoterm: 'CIF', valor_usd: '80.000', frecuencia: 'varios', embarques: '6 a 12',
  valor_anual_usd: '700.000', ...contacto, ...extra
});

/* ---------- Listas: módulo = HTML ---------- */

test('el HTML usa exactamente las listas del módulo (regiones, vehículos, Incoterm, embarques, cómo asegura hoy)', () => {
  const des = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const opciones = nombre => {
    const sel = HTML.match(new RegExp(`<select[^>]*name="${nombre}"[^>]*>([\\s\\S]*?)</select>`))[1];
    return [...sel.matchAll(/<option(?: value="([^"]*)")?>([^<]*)<\/option>/g)].map(m => des(m[1] !== undefined ? m[1] : m[2])).filter(Boolean);
  };
  assert.deepEqual(opciones('origen_region'), cot.REGIONES);
  assert.deepEqual(opciones('destino_region'), cot.REGIONES);
  assert.equal(cot.REGIONES.length, 16);
  assert.deepEqual(opciones('vehiculo'), ter.TIPOS_UNIDAD);
  assert.deepEqual(opciones('incoterm'), cot.INCOTERMS);
  assert.deepEqual(opciones('embarques'), cot.EMBARQUES);
  assert.deepEqual(opciones('asegura_hoy'), cot.ASEGURA_HOY);
  const radios = nombre => [...HTML.matchAll(new RegExp(`name="${nombre}" value="([^"]+)"`, 'g'))].map(m => m[1]);
  assert.deepEqual(radios('medio'), cot.MEDIOS);
  assert.deepEqual(radios('frecuencia'), Object.keys(cot.FRECUENCIAS));
  assert.deepEqual(radios('rama'), ['anual', 'viaje', 'importacion', 'exportacion', 'contacto']);
  assert.deepEqual(opciones('necesidad'), cot.NECESIDADES);
  // Cada rama del navegador manda la ref que el servidor conoce.
  for (const [rama, ref] of [['anual', 'POLIZA-ANUAL'], ['viaje', 'VIAJE-ESPECIFICO'], ['importacion', 'IMPORTACION'], ['exportacion', 'EXPORTACION'], ['contacto', 'TRANSPORTE-CONTACTO']]) {
    assert.match(JS, new RegExp(`${rama}: \\{ ref: '${ref}'`));
    assert.equal(cot.RAMAS[ref].tipo, rama);
  }
});

test('página: indexable con canonical, buscadores (materias y embalaje) en vez de chips y detalles plegados', () => {
  assert.match(HTML, /<meta name="robots" content="index, follow">/);
  assert.match(HTML, /<link rel="canonical" href="https:\/\/mercurial\.cl\/cotizar-transporte">/);
  // Ya no hay chips de materias, «Ver más tipos de carga», casilla «Otra» ni campo aparte para la otra carga.
  assert.doesNotMatch(HTML, /name="materias"|id="ver-mas"|id="mas-materias"|id="c-otra"|name="materia_otra"|<select[^>]*name="embalaje"/);
  assert.doesNotMatch(JS, /verMas|abrirMas|txtOtra/);
  assert.match(HTML, /<details class="pt-mas" id="mas-carga">/);
  assert.ok(HTML.indexOf('id="g-embalaje"') > HTML.indexOf('id="mas-carga"'), 'el embalaje sigue en «Más detalles (opcional)»');
  assert.doesNotMatch(HTML, /<details class="pt-mas"[^>]* open/);
  assert.match(HTML, /name="telefono"[^>]*required data-tipo="tel"/);
  assert.doesNotMatch(HTML, /data-envio=/, 'sitio.js no maneja este formulario');
  assert.doesNotMatch(HTML + JS, /llamada|te llamamos/i);
  // «compañía de seguros», no «aseguradora» (salvo «no aseguradora» del pie).
  assert.doesNotMatch(HTML.slice(HTML.indexOf('<main'), HTML.indexOf('</main>')) + JS, /aseguradora/i);
  assert.match(JS, /insurance_type: datos\.ref/);
});

/* ---------- Buscador con selector (materias y embalaje) ---------- */

const BS = require('../src/js/buscador.js');
const listaDe = id => {
  const ul = HTML.match(new RegExp(`<ul class="bs-lista" id="${id}"([^>]*)>([\\s\\S]*?)</ul>`));
  const des = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  return {
    attrs: ul[1],
    valores: [...ul[2].matchAll(/<li role="option" aria-selected="false" data-valor="([^"]+)">([^<]+)<\/li>/g)].map(m => ({ v: des(m[1]), t: m[2] })),
    cuerpo: ul[2]
  };
};

test('buscador: combobox + listbox multiselección accesible, en materias y embalaje', () => {
  for (const [nombre, lista, ph, libre] of [['materias', 'lista-materias', 'Busca o elige qué transportas', 'otra carga'], ['embalaje', 'lista-embalaje', 'Busca o elige el embalaje', 'otro embalaje']]) {
    const input = HTML.match(new RegExp(`<input class="t-input bs-input" id="c-${nombre}"[^>]*>`))[0];
    for (const a of ['type="text"', 'role="combobox"', `aria-labelledby="l-${nombre}"`, 'aria-expanded="false"', `aria-controls="${lista}"`, 'aria-autocomplete="list"', 'autocomplete="off"', `placeholder="${ph}"`]) {
      assert.ok(input.includes(a), `${nombre}: ${a}`);
    }
    assert.doesNotMatch(input, / name=/, 'el texto de búsqueda no viaja en el payload');
    const l = listaDe(lista);
    assert.match(l.attrs, /role="listbox" aria-multiselectable="true" aria-labelledby="l-/);
    assert.match(l.attrs, / hidden$/, 'la lista parte cerrada');
    assert.match(l.cuerpo, new RegExp(`<li role="option" class="bs-libre" aria-selected="false" hidden><span>Usar «<b></b>» como <i>${libre}</i></span></li>`));
  }
  assert.ok(HTML.indexOf('/src/js/buscador.js') > 0 && HTML.indexOf('/src/js/buscador.js') < HTML.indexOf('/src/js/cotizar-transporte.js'));
  // Materias: las 8 más comunes arriba («Más comunes») y el resto en orden alfabético («Todos los tipos»).
  const m = listaDe('lista-materias');
  assert.ok(m.cuerpo.indexOf('Más comunes') < m.cuerpo.indexOf('Todos los tipos'));
  const resto = m.valores.slice(8).map(x => x.t);
  assert.deepEqual(resto, [...resto].sort((a, b) => a.localeCompare(b, 'es')));
  // Teclado, cierre al tocar fuera, foco de error sin abrir, móvil sobre el teclado.
  const C = leer('src/js/buscador.js');
  for (const k of ["'ArrowDown'", "'ArrowUp'", "'Enter'", "'Escape'", "'Tab'", 'aria-activedescendant', "'pointerdown'", "'focusin'", 'visualViewport', 'scrollIntoView']) assert.ok(C.includes(k), k);
  const CSS = leer('src/css/cotizar-transporte.css');
  assert.match(CSS, /\.bs-lista \[role="option"\] \{[^}]*min-height: 44px/);
  assert.match(CSS, /\.bs-x::before \{ content: ""; position: absolute; inset: -6px -5px; \}/, 'la x de la etiqueta tiene 44 px de toque');
  assert.match(CSS, /\.is-activa \{[^}]*box-shadow/, 'opción activa visible con teclado');
});

test('buscador: filtra sin tildes ni mayúsculas, por palabras, y limpia el texto libre', () => {
  const { normalizar, coincide, limpiarLibre } = BS;
  assert.equal(normalizar('  Artículos  de COSMÉTICA '), 'articulos de cosmetica');
  assert.ok(coincide('Alimentos congelados', 'alim'));
  assert.ok(coincide('Alimentos congelados', 'ALIM  cong'));
  assert.ok(coincide('Aparatos electrónicos', 'electronicos'));
  assert.ok(coincide('Productos farmacéuticos', 'FARMACEU'));
  assert.ok(!coincide('Textiles', 'alim'));
  const filtrados = listaDe('lista-materias').valores.filter(o => coincide(o.t, 'alim')).map(o => o.v);
  assert.deepEqual(filtrados, ['Alimentos', 'Alimentos Congelados', 'Alimentos Frescos', 'Alimentos a granel']);
  assert.equal(listaDe('lista-materias').valores.filter(o => coincide(o.t, 'otra')).length, 0, '«otra» no coincide: ofrece texto libre');
  assert.equal(limpiarLibre('  maxisacos,  big bags; x '), 'maxisacos big bags x');
  assert.equal(limpiarLibre('a'.repeat(80)).length, 60);
  // El libre de embalaje que arma el navegador siempre lo acepta el servidor.
  assert.ok(ter.embalajeOk(`Pallets, Otro: ${limpiarLibre('maxisacos, big bags')}`));
  assert.ok(ter.embalajeOk(`Otro: ${limpiarLibre(' ' + 'x'.repeat(70) + ' ')}`));
});

test('cotizar-transporte.js: mismo payload (materias, materia_otra) y embalaje en el mismo campo', () => {
  assert.match(JS, /materias: bsMaterias\.valores\(\),/);
  assert.match(JS, /materia_otra: bsMaterias\.libre\(\),/);
  assert.match(JS, /embalaje: embalajeTxt\(\)/);
  assert.match(JS, /\[\.\.\.bsEmbalaje\.valores\(\), \.\.\.\(bsEmbalaje\.libre\(\) \? \[`Otro: \$\{bsEmbalaje\.libre\(\)\}`\] : \[\]\)\]\.join\(', '\)/);
  assert.match(JS, /exigir\('#g-materias', hayMaterias\(\)/, 'al menos una materia (de la lista o escrita)');
});

test('embalaje: uno o varios de la lista separados por «, » y a lo más un «Otro: …»; sigue siendo opcional', () => {
  const ok = v => cot.validar(VIAJE({ embalaje: v }));
  assert.deepEqual(ok(''), []);
  assert.deepEqual(ok(undefined), []);
  assert.deepEqual(ok('Pallets'), []);
  assert.deepEqual(ok('Pallets, Cajas de cartón'), []);
  assert.deepEqual(ok('Pallets, Otro: maxisacos'), []);
  assert.deepEqual(ok('Otro: big bags'), []);
  assert.deepEqual(ok('Pallets, Pallets'), ['embalaje'], 'sin repetidos');
  assert.deepEqual(ok('Pallets,Cajas de cartón'), ['embalaje']);
  assert.deepEqual(ok('Otro: a, Otro: b'), ['embalaje'], 'un solo texto libre');
  assert.deepEqual(ok('Otro: '), ['embalaje']);
  assert.deepEqual(ok(`Otro: ${'x'.repeat(61)}`), ['embalaje']);
  assert.deepEqual(ok(['Pallets']), ['embalaje']);
  assert.deepEqual(cot.validar(IMPO({ embalaje: 'Full container, Pallets' })), []);
});

test('«¿Cómo aseguras hoy?»: textos en primera persona y los mismos valores del payload', () => {
  const sel = HTML.match(/<select class="t-input" id="c-aseg" name="asegura_hoy">([\s\S]*?)<\/select>/)[1];
  const pares = [...sel.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(pares, [['Tengo póliza propia', 'Tengo mi propia póliza'], ['Agente de aduana', 'Lo ve mi agente de aduana'],
    ['Forwarder', 'Lo ve mi forwarder'], ['Lo incluye mi proveedor', 'Lo incluye mi proveedor'], ['No aseguro', 'No tengo seguro']]);
  assert.deepEqual(pares.map(p => p[0]), cot.ASEGURA_HOY);
  assert.doesNotMatch(HTML, />No aseguro</);
});

test('paso 1: «Tipo de seguro de transporte» y la tarjeta de póliza anual con el texto pedido (también en /seguros/transporte)', () => {
  const DESC = 'Para la carga propia o de terceros que mueven en Chile durante todo el año.';
  assert.match(HTML, /<b>Tipo de seguro de transporte<\/b>/);
  assert.ok(HTML.includes(`<b>Póliza anual de transporte terrestre</b><small>${DESC}</small>`));
  const TR = leer('seguro-transporte.html');
  assert.match(TR, /<h2 id="t-cotizar">Tipo de seguro de transporte<\/h2>/);
  assert.ok(TR.includes(`<b>Póliza anual de transporte terrestre</b><small>${DESC}</small>`));
  for (const t of [HTML, JS, TR]) assert.doesNotMatch(t, /¿Qué necesitas asegurar\?|Elige qué necesitas asegurar\./);
});

/* ---------- Validación por rama ---------- */

test('viaje específico: válido, y rechaza regiones, fechas, vehículo y montos fuera de lista o rango', () => {
  assert.deepEqual(cot.validar(VIAJE()), []);
  assert.deepEqual(cot.validar(VIAJE({ origen_ciudad: '', destino_ciudad: '', embalaje: '' })), [], 'ciudad y embalaje son opcionales');
  const err = extra => cot.validar(VIAJE(extra));
  assert.deepEqual(err({ origen_region: 'Santiago' }), ['origen_region']);
  assert.deepEqual(err({ destino_region: '' }), ['destino_region']);
  assert.deepEqual(err({ fecha_viaje: '2020-01-01' }), ['fecha_viaje']);
  assert.deepEqual(err({ fecha_viaje: enDias(200) }), ['fecha_viaje']);
  assert.deepEqual(err({ fecha_viaje: '2026-02-30' }), ['fecha_viaje']);
  assert.deepEqual(err({ vehiculo: 'Avión' }), ['vehiculo']);
  assert.deepEqual(err({ monto_uf: 'mil' }), ['monto_uf']);
  assert.deepEqual(err({ robo: '' }), ['robo']);
  assert.deepEqual(err({ materias: [], materia_otra: '' }), ['materias']);
  assert.deepEqual(err({ materias: ['Celulares'] }), ['materias']);
  assert.deepEqual(err({ embalaje: 'Caja fuerte' }), ['embalaje']);
  assert.deepEqual(err({ origen_ciudad: 'x'.repeat(61) }), ['origen_ciudad']);
});

test('importación y exportación: un embarque pide fecha; varios, embarques al año y valor anual ≥ valor por embarque', () => {
  assert.deepEqual(cot.validar(IMPO()), []);
  assert.deepEqual(cot.validar(EXPO()), []);
  assert.deepEqual(cot.validar(IMPO({ materias: [], materia_otra: 'Paneles solares' })), []);
  const ei = extra => cot.validar(IMPO(extra)), ee = extra => cot.validar(EXPO(extra));
  assert.deepEqual(ei({ medio: 'Ferroviario' }), ['medio']);
  assert.deepEqual(ei({ pais: 'C' }), ['pais']);
  assert.deepEqual(ei({ valor_usd: 0 }), ['valor_usd']);
  assert.deepEqual(ei({ valor_usd: 60000000 }), ['valor_usd']);
  assert.deepEqual(ei({ frecuencia: 'muchos' }), ['frecuencia']);
  assert.deepEqual(ei({ fecha_embarque: '' }), ['fecha_embarque']);
  assert.deepEqual(ei({ frecuencia: 'varios' }), ['embarques', 'valor_anual_usd']);
  assert.deepEqual(ee({ incoterm: 'FCA' }), ['incoterm']);
  assert.deepEqual(ee({ incoterm: undefined }), ['incoterm']);
  assert.deepEqual(cot.validar(IMPO({ incoterm: undefined })), [], 'la importación no pide Incoterm');
  assert.deepEqual(ee({ embarques: '2 a 4' }), ['embarques']);
  assert.deepEqual(ee({ valor_anual_usd: '50.000' }), ['valor_anual_usd'], 'el anual no puede ser menor que el valor por embarque');
  assert.deepEqual(cot.validar({ ...IMPO(), ref: 'OTRA' }), ['ref']);
  assert.ok(cot.aseguraHoyOk('') && cot.aseguraHoyOk(undefined) && cot.aseguraHoyOk('Forwarder') && !cot.aseguraHoyOk('Banco'));
});

test('resumen: datos del motor (todo texto, ≤ 300) y líneas del correo por rama', () => {
  const v = cot.resumen(VIAJE());
  assert.equal(v.operacion, 'Nacional terrestre (viaje específico)');
  assert.deepEqual(Object.keys(v.datos), ['materias', 'embalaje', 'robo', 'origen', 'destino', 'fecha_viaje', 'vehiculo', 'monto_envio', 'referencia_bci', 'tipo_persona']);
  assert.equal(v.datos.origen, 'Quilicura, Metropolitana');
  assert.equal(v.datos.monto_envio, 'UF 1.500');
  assert.match(v.datos.referencia_bci, /^BCI la acepta/);
  assert.match(cot.resumen(VIAJE({ robo: 'Sí' })).datos.referencia_bci, /BCI no da robo/);
  const i = cot.resumen(IMPO());
  assert.deepEqual(Object.keys(i.datos), ['medio', 'pais_origen', 'materias', 'embalaje', 'valor_embarque', 'frecuencia', 'fecha_embarque', 'tipo_persona']);
  assert.equal(i.datos.valor_embarque, 'US$25.000');
  assert.equal(i.etiqueta, 'importación, un embarque');
  const e = cot.resumen(EXPO());
  assert.deepEqual(Object.keys(e.datos), ['medio', 'pais_destino', 'incoterm', 'materias', 'embalaje', 'valor_embarque', 'frecuencia', 'embarques', 'valor_anual', 'tipo_persona']);
  assert.equal(e.datos.valor_anual, 'US$700.000');
  assert.equal(e.datos.frecuencia, 'Varios al año (póliza flotante)');
  assert.ok(e.lineas.includes('Incoterm: CIF'));
  const largo = cot.resumen(IMPO({ materias: ter.MATERIAS, materia_otra: 'x'.repeat(160) }));
  for (const r of [v, i, e, largo]) for (const [k, val] of Object.entries(r.datos)) { assert.equal(typeof val, 'string', k); assert.ok(val.length <= 300, k); }
});

test('salida corta (TRANSPORTE-CONTACTO): necesidad de la lista y resumen sin RUT ni carga', () => {
  assert.deepEqual(cot.validarContacto({ necesidad: '' }), []);
  assert.deepEqual(cot.validarContacto({ necesidad: 'Despacho seguido con transportistas externos' }), []);
  assert.deepEqual(cot.validarContacto({ necesidad: 'Seguro de vida' }), ['necesidad']);
  assert.deepEqual(cot.validar({ ref: 'TRANSPORTE-CONTACTO' }), ['ref'], 'la salida corta no pasa por la validación de ramas');
  const r = cot.resumen({ ref: 'TRANSPORTE-CONTACTO', necesidad: 'No estoy seguro' });
  assert.deepEqual(r.datos, { necesidad: 'No estoy seguro' });
  assert.equal(r.etiqueta, 'no estoy seguro');
});

test('página: rama visible arriba, salida corta, «No estoy seguro» y horario sin plazo', () => {
  assert.match(HTML, /<p class="ct-elegida" id="ct-elegida" hidden>/);
  assert.match(HTML, /¿Prefieres que te escribamos\? <button type="button" class="ct-corto-btn" id="ct-corto-btn">Deja tus datos<\/button>/);
  assert.match(HTML, /name="rama" value="contacto"><span>[\s\S]*?<b>No estoy seguro<\/b>/);
  assert.match(HTML, /transportistas externos/);
  assert.match(JS, /contacto: \{ ref: 'TRANSPORTE-CONTACTO', pasos: \['tipo', 'contacto'\]/);
  assert.match(JS, /'Quiero que me contacten'/);
  assert.doesNotMatch(HTML, /<b>Contratante<\/b>|"t">Contratante</);
  assert.match(HTML, /data-juridica="Para cotizar a nombre de tu empresa\."/);
  assert.match(HTML, /Carga máxima por camión <small>\(UF\)<\/small>/);
  assert.doesNotMatch(HTML, /por WhatsApp hoy|el mismo día/);
  assert.doesNotMatch(leer('seguro-transporte-poliza-anual.html'), /el mismo día/);
  assert.match(HTML, /desde el \+56 9 3436 4934, de lunes a viernes de 9:00 a 18:30/);
});

/* ---------- server.js: /api/contacto → Kommo ---------- */

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
let srv, kommoFalso, kommoRespuesta = 200;
const recibidos = [];
test.before(async () => {
  const pm = await puertoLibre();
  // Kommo falso: guarda cada lead (/leads/complex) con su nota (/leads/notes) en `recibidos`.
  kommoFalso = http.createServer((req, res) => {
    let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
      if (req.method === 'GET') { // campos propios del lead que existen en este Kommo falso
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ _embedded: { custom_fields: [
          { id: 11, name: 'Ramo', type: 'select', enums: [{ id: 111, value: 'Transporte' }] }, { id: 12, name: 'Origen', type: 'text' },
          { id: 13, name: 'Fecha de inicio', type: 'date' }, { id: 14, name: 'Monto a asegurar', type: 'text' }] } }));
      }
      const cuerpo = JSON.parse(b || '{}');
      const lead = req.url === '/api/v4/leads/complex';
      if (lead) recibidos.push({ lead: cuerpo[0], nota: '' });
      else if (recibidos.length) recibidos.at(-1).nota = cuerpo[0].params.text;
      res.writeHead(lead ? kommoRespuesta : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(lead && kommoRespuesta === 200 ? [{ id: 7, contact_id: 1, company_id: 2, merged: false }] : lead ? { title: 'caído' } : {}));
    });
  }).listen(pm, '127.0.0.1');
  const puerto = await puertoLibre();
  const proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], {
    env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${pm}` },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proceso.log = '';
  proceso.stdout.on('data', d => { proceso.log += d; });
  proceso.stderr.on('data', d => { proceso.log += d; });
  srv = { base: `http://127.0.0.1:${puerto}`, proceso };
  for (let i = 0; i < 50; i++) {
    try { await fetch(srv.base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (srv) srv.proceso.kill(); if (kommoFalso) kommoFalso.close(); });
let ip = 0;
const enviar = cuerpo => fetch(srv.base + '/api/contacto', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.8.0.${++ip}` }, body: JSON.stringify(cuerpo)
});

const lineasDe = nota => nota.split('\n');
const etiquetas = lead => lead._embedded.tags.map(t => t.name);

test('/api/contacto: viaje específico llega a Kommo como transporte, con ref, RUT y datos del viaje en la nota; sin clasificación', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  const r = await enviar(VIAJE({ asegura_hoy: 'No aseguro', envio_id: 'viaje-prueba-0001' }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { success: true });
  assert.equal(recibidos.length, 1);
  const { lead, nota } = recibidos[0];
  assert.equal(lead.name, 'Seguro de transporte por viaje (viaje específico) · Comercial Prueba SpA');
  assert.deepEqual(etiquetas(lead), ['web', 'transporte', 'viaje-especifico']);
  assert.deepEqual(lead._embedded.companies, [{ name: 'Comercial Prueba SpA' }]);
  assert.equal(lead._embedded.contacts[0].name, 'Cliente Prueba');
  const campo = id => (lead.custom_fields_values.find(c => c.field_id === id) || {}).values;
  assert.deepEqual(campo(11), [{ enum_id: 111 }]);
  assert.deepEqual(campo(12), [{ value: 'Quilicura, Metropolitana' }]);
  assert.ok(Number.isInteger(campo(13)[0].value));
  assert.deepEqual(campo(14), [{ value: 'UF 1.500' }]);
  const l = lineasDe(nota);
  for (const linea of ['RUT: 76.826.322-1', 'Procedencia: Cotizador de transporte (/cotizar-transporte): seguro de transporte por viaje',
    'Origen: Quilicura, Metropolitana', 'Destino: Puerto Montt, Los Lagos', 'Vehículo: Camión', 'Monto asegurado del envío: UF 1.500',
    'Cómo asegura hoy: No aseguro']) assert.ok(l.includes(linea), `falta en la nota: ${linea}\n${nota}`);
  assert.match(srv.proceso.log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[Web\] Seguro de transporte por viaje \(viaje específico\) · Comercial Prueba SpA · ya está en Kommo/);
});

test('/api/contacto: importación y exportación llegan con su ref y los datos del embarque', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  const ri = await enviar(IMPO({ telefono: '+56 9 2222 3333' }));
  assert.deepEqual(await ri.json(), { success: true });
  const re = await enviar(EXPO({ telefono: '+56 9 4444 5555', asegura_hoy: 'Forwarder', embalaje: 'Container refrigerado, Otro: cajas isotérmicas' }));
  assert.deepEqual(await re.json(), { success: true });
  assert.equal(recibidos.length, 2);
  const [i, e] = recibidos;
  assert.deepEqual(etiquetas(i.lead), ['web', 'transporte', 'importacion']);
  const li = lineasDe(i.nota);
  assert.ok(li.includes('País de origen: China'), i.nota);
  assert.ok(li.includes(`Fecha estimada del embarque: ${enDias(30).split('-').reverse().join('-')}`), i.nota);
  assert.deepEqual(etiquetas(e.lead), ['web', 'transporte', 'exportacion']);
  const le = lineasDe(e.nota);
  for (const linea of ['Incoterm: CIF', 'Embarques al año: 6 a 12', 'Cómo asegura hoy: Forwarder', 'Embalaje: Container refrigerado, Otro: cajas isotérmicas'])
    assert.ok(le.includes(linea), `falta en la nota: ${linea}\n${e.nota}`);
  assert.match(srv.proceso.log, /\[Web\] Seguro de carga de exportación \(exportación, varios embarques\) · Comercial Prueba SpA/);
});

test('/api/contacto: la salida corta llega a Kommo con razón social, RUT, celular y necesidad', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  const r = await enviar({ tipo: 'carga', ref: 'TRANSPORTE-CONTACTO', empresa: 'Distribuidora Corta SpA', rut: '76826322-1', telefono: '+56 9 3333 4444',
    necesidad: 'Despacho seguido con transportistas externos', pagina: 'https://mercurial.cl/cotizar-transporte', envio_id: 'corto-prueba-0001' });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { success: true });
  assert.equal(recibidos.length, 1);
  const { lead, nota } = recibidos[0];
  assert.deepEqual(etiquetas(lead), ['web', 'transporte', 'transporte-contacto']);
  assert.deepEqual(lead._embedded.contacts[0], {
    name: 'Distribuidora Corta SpA',
    custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56933334444', enum_code: 'MOB' }] }]
  });
  assert.ok(lineasDe(nota).includes('Qué le gustaría asegurar: Despacho seguido con transportistas externos'), nota);
  assert.match(nota, /RUT: 76\.826\.322-1/);
  assert.match(srv.proceso.log, /\[Web\] Seguro de transporte: pidió que le escribamos \(despacho seguido con transportistas externos\) · Distribuidora Corta SpA/);
  const mal = await enviar({ tipo: 'carga', ref: 'TRANSPORTE-CONTACTO', empresa: '', rut: '1-1', telefono: '22 123 4567', necesidad: 'Otra cosa' });
  assert.equal(mal.status, 400);
  assert.deepEqual((await mal.json()).fields.sort(), ['empresa', 'necesidad', 'rut', 'telefono']);
  const antes = await enviar({ tipo: 'carga', ref: 'TRANSPORTE-CONTACTO', empresa: 'Pestaña Antigua SpA', telefono: '912345678' });
  assert.equal(antes.status, 200, 'pestaña abierta de antes, sin el campo RUT');
});

test('/api/contacto: un solo viaje o embarque se recibe sin correo, con RUT, y el transbordo llega en la nota', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  for (const cuerpo of [VIAJE({ correo: '' }), IMPO({ correo: undefined, transbordo: 'Sí' }),
    EXPO({ correo: '', frecuencia: 'uno', fecha_embarque: enDias(20) })]) {
    const r = await enviar(cuerpo);
    assert.equal(r.status, 200, cuerpo.ref);
  }
  assert.equal(recibidos.length, 3);
  for (const { lead, nota } of recibidos) {
    assert.doesNotMatch(nota, /Correo:/);
    assert.match(nota, /RUT: 76\.826\.322-1/);
    assert.deepEqual(lead._embedded.contacts[0].custom_fields_values.map(c => c.field_code), ['PHONE']);
  }
  assert.ok(lineasDe(recibidos[1].nota).includes('Transbordo: Sí'), recibidos[1].nota);
  assert.ok(lineasDe(recibidos[2].nota).includes('Transbordo: no indicó'), recibidos[2].nota);
});

test('/api/contacto: errores por campo de cada rama, y contacto obligatorio', async () => {
  recibidos.length = 0;
  const r1 = await enviar(VIAJE({ origen_region: 'Marte', rut: '76.826.322-2', correo: 'sin-arroba' }));
  assert.equal(r1.status, 400);
  assert.deepEqual((await r1.json()).fields.sort(), ['correo', 'origen_region', 'rut'], 'el correo opcional se valida si viene');
  for (const c of [VIAJE({ rut: '' }), IMPO({ rut: undefined })]) assert.deepEqual((await (await enviar(c)).json()).fields, ['rut'], 'un solo envío también exige RUT');
  const r4 = await enviar(EXPO({ rut: '', correo: '' }));
  assert.deepEqual((await r4.json()).fields.sort(), ['correo', 'rut'], 'varios al año: obligatorios');
  const r2 = await enviar(EXPO({ incoterm: 'XYZ', asegura_hoy: 'Banco' }));
  assert.deepEqual((await r2.json()).fields.sort(), ['asegura_hoy', 'incoterm']);
  const r3 = await enviar(IMPO({ telefono: '22 123 4567', frecuencia: 'varios' }));
  assert.deepEqual((await r3.json()).fields.sort(), ['embarques', 'telefono', 'valor_anual_usd']);
  assert.equal(recibidos.length, 0);
});

test('/api/contacto: si Kommo falla, el lead de importación sale por el correo de respaldo', async () => {
  recibidos.length = 0; kommoRespuesta = 500;
  const r = await enviar(IMPO({ telefono: '+56 9 6666 7777' }));
  assert.equal(r.status, 200);
  for (let i = 0; i < 40 && !/RESPALDO: no llegó a Kommo\] \[Web\] Seguro de carga de importación/.test(srv.proceso.log); i++) await new Promise(ok => setTimeout(ok, 50));
  assert.match(srv.proceso.log, /\[RESPALDO: no llegó a Kommo\] \[Web\] Seguro de carga de importación \(importación, un embarque\)/);
  kommoRespuesta = 200;
});

test('/seguros/transporte/certificado redirige 301 al cotizador y conserva la campaña', async () => {
  const casos = {
    '/seguros/transporte/certificado': '/cotizar-transporte?tipo=comex',
    '/seguros/transporte/certificado?utm_source=meta&utm_campaign=carga_dic&fbclid=IwAR0_a-B&ref=XX': '/cotizar-transporte?tipo=comex&utm_source=meta&utm_campaign=carga_dic&fbclid=IwAR0_a-B&ref=XX',
    '/seguros/transporte/certificado?operacion=importacion&gclid=x1': '/cotizar-transporte?tipo=importacion&gclid=x1',
    '/seguros/transporte/certificado?utm_source=a&operacion=Exportacion': '/cotizar-transporte?tipo=exportacion&utm_source=a',
    '/seguro-carga-certificado.html?utm_source=a': '/cotizar-transporte?tipo=comex&utm_source=a'
  };
  for (const [desde, hacia] of Object.entries(casos)) {
    const r = await fetch(srv.base + desde, { redirect: 'manual' });
    assert.equal(r.status, 301, desde);
    assert.equal(r.headers.get('location'), hacia, desde);
  }
  assert.equal((await fetch(srv.base + '/seguros/transporte/certificado')).status, 200);
});

test('rutas: /cotizar-transporte responde, el .html redirige con la query y el módulo no es público', async () => {
  assert.equal((await fetch(srv.base + '/cotizar-transporte?tipo=viaje')).status, 200);
  const r = await fetch(srv.base + '/cotizar-transporte.html?tipo=viaje', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/cotizar-transporte?tipo=viaje');
  assert.equal((await fetch(srv.base + '/transporte-cotizar.js')).status, 404);
});

/* ---------- Enlaces: las páginas de transporte llevan al cotizador, sin formularios embebidos ---------- */

test('las páginas de transporte y la portada llevan a /cotizar-transporte con su ?tipo=', () => {
  const transporte = leer('seguro-transporte.html'), poliza = leer('seguro-transporte-poliza-anual.html'), comex = leer('seguro-carga-comex.html');
  for (const [f, html] of [['transporte', transporte], ['poliza-anual', poliza], ['comex', comex]]) {
    assert.doesNotMatch(html.slice(html.indexOf('<main'), html.indexOf('</main>')), /<form/, `${f} sin formulario embebido`);
  }
  for (const t of ['anual', 'viaje', 'importacion', 'exportacion']) assert.match(transporte, new RegExp(`href="/cotizar-transporte\\?tipo=${t}"`));
  assert.match(poliza, /<a class="btn btn-azul" href="\/cotizar-transporte\?tipo=anual">Cotizar<\/a>/);
  assert.match(comex, /href="\/cotizar-transporte\?tipo=importacion"/);
  assert.match(comex, /href="\/cotizar-transporte\?tipo=exportacion"/);
  // Los CTA generales de comex y de la portada abren Importación / Exportación (?tipo=comex).
  assert.match(comex, /<a class="btn btn-azul" href="\/cotizar-transporte\?tipo=comex">Cotizar<\/a>/);
  assert.match(leer('index.html'), /<a class="btn btn-blanco" href="\/cotizar-transporte\?tipo=comex">Cotizar seguro de carga/);
  // /seguros/transporte: salida corta sin formulario embebido.
  assert.match(transporte, /href="\/cotizar-transporte\?tipo=contacto"/);
  // La póliza anual habla de transporte terrestre, no de flotante/STP de importación.
  assert.doesNotMatch(poliza, /STP|Stock Throughput|flotante/);
});

test('un solo formulario de carga: ninguna página enlaza el certificado ni ofrece «Todo Riesgo» para carga nacional', () => {
  const paginas = fs.readdirSync(RAIZ).filter(f => f.endsWith('.html'));
  assert.ok(!paginas.includes('seguro-carga-certificado.html'));
  for (const f of paginas) {
    const html = leer(f);
    assert.doesNotMatch(html, /\/seguros\/transporte\/certificado/, f);
    if (!html.includes('id="menu-seguros"')) continue;
    // Escritorio, celular y pie.
    assert.equal([...html.matchAll(/<li><a href="\/cotizar-transporte"[^>]*>Cotizar seguro de transporte<\/a><\/li>/g)].length, 3, f);
  }
  assert.doesNotMatch(leer('sitemap.xml'), /certificado/);
  // «Cotizar» en las preguntas abre la elección de tipo, no una rama.
  assert.match(leer('preguntas-frecuentes-transporte.html'), /<a class="btn btn-azul" href="\/cotizar-transporte">Cotizar<\/a>/);
  // La carga nacional tiene condiciones restringidas: el cotizador y las páginas que la ofrecen no dicen «Todo Riesgo».
  for (const f of ['cotizar-transporte.html', 'src/js/cotizar-transporte.js', 'seguro-transporte.html', 'seguro-transporte-poliza-anual.html'])
    assert.doesNotMatch(leer(f), /todo riesgo(?! construcción)/i, f); // el menú nombra el seguro de obras
});

test('cotizador: el subtítulo cuenta los mismos pasos que el contador, y correo y transbordo son opcionales con un solo envío', () => {
  // Las 4 ramas largas tienen 4 pasos (el contador dice «Paso 2 de 4»).
  const ramas = [...JS.matchAll(/^    (anual|viaje|importacion|exportacion): \{ ref: '[^']+', pasos: \[([^\]]+)\]/gm)];
  assert.equal(ramas.length, 4);
  for (const [, rama, pasos] of ramas) assert.equal(pasos.split(',').length, 4, rama);
  assert.equal([...JS.matchAll(/ en 4 pasos\./g)].length, 5);
  assert.doesNotMatch(JS + HTML + leer('seguro-transporte-poliza-anual.html'), /3 pasos|tres pasos/i);
  // Navegador y servidor aplican la misma regla.
  assert.match(JS, /const unSoloEnvio = \(\) => rama === 'viaje' \|\| \(!!rama && !RAMAS\[rama\]\.nacional && frecuencia\(\) === 'uno'\);/);
  assert.equal(cot.unSoloEnvio(VIAJE()), true);
  assert.equal(cot.unSoloEnvio(IMPO()), true);
  assert.equal(cot.unSoloEnvio(EXPO()), false);
  assert.equal(cot.unSoloEnvio({ ref: 'POLIZA-ANUAL' }), false);
  assert.equal([...HTML.matchAll(/<small data-opcional hidden>\(opcional\)<\/small>/g)].length, 1, 'solo el correo');
  assert.match(HTML, /name="rut"[^>]* required /);
  assert.match(HTML, /name="k_rut"[^>]* required data-tipo="rut"/);
  assert.match(HTML, /id="g-transbordo" data-frecuencia="uno" hidden>/);
  assert.deepEqual(cot.validar(IMPO({ transbordo: 'No' })), []);
  assert.deepEqual(cot.validar(IMPO({ transbordo: 'Quizás' })), ['transbordo']);
});

test('el RUT se pide una sola vez por recorrido', () => {
  // Salida corta y las demás ramas tienen campos distintos: lo escrito pasa de una a otra.
  assert.match(JS, /\['empresa', 'rut', 'telefono'\]\.forEach\(n => \{\s*const \[de, a\] = r === 'contacto'/);
  for (const f of fs.readdirSync(RAIZ).filter(x => x.endsWith('.html') && x !== 'cotizar-transporte.html')) {
    assert.ok([...leer(f).matchAll(/<input [^>]*name="rut"/g)].length <= 1, f);
  }
});
