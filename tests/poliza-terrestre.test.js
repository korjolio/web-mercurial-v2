// Póliza anual de transporte terrestre (rama «anual» de /cotizar-transporte; hasta el 16-12-2026 el formulario estaba en
// /seguros/transporte/poliza-anual): clasificador en línea / suscripción, listas de ANS y BCI (módulo = HTML =
// referencia), validación y lo que llega a Kommo. Las otras ramas: tests/cotizar-transporte.test.js.
// Todo contra server.js local con correo simulado y un Kommo falso: no sale nada afuera.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const ter = require('../transporte-terrestre');

const RAIZ = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(RAIZ, 'cotizar-transporte.html'), 'utf8');
const JS = fs.readFileSync(path.join(RAIZ, 'src/js/cotizar-transporte.js'), 'utf8');
const hoy = ter.hoyChile();

const valido = extra => ({
  tipo: 'carga', ref: 'POLIZA-ANUAL',
  materias: ['Alimentos', 'Textiles'], materia_otra: '', embalaje: 'Pallets', robo: 'No', coberturas: ["Contenedor dry 20'/40'"],
  unidades: [{ tipo: 'Camión', marca: 'Volvo', anio: '2019', cantidad: 2, monto_uf: 1500 }, { tipo: 'Rampla', marca: 'Randon', anio: '2015', cantidad: 1, monto_uf: 1000 }],
  monto_viaje_uf: 3000, monto_anual_uf: '120.000', vigencia_inicio: hoy,
  tipo_persona: 'juridica', rut: '76.826.322-1', empresa: 'Transportes Prueba SpA', nombre: 'Cliente Prueba',
  correo: 'prueba@example.com', telefono: '+56 9 1234 5678',
  pagina: 'https://mercurial.cl/seguros/transporte/poliza-anual',
  ...extra
});

/* ---------- Clasificador ---------- */

test('la tabla de materias es la de ANS (29 materias, SI/NO por Chubb/Zurich/BCI) según docs/referencia', () => {
  const ref = fs.readFileSync(path.join(RAIZ, 'docs/referencia/transporte-terrestre-campos.md'), 'utf8');
  const filas = [...ref.matchAll(/^(.+?) (SI|NO)\/(SI|NO)\/(SI|NO)$/gm)].map(m => [m[1], ...m.slice(2).map(v => (v === 'SI' ? 1 : 0))]);
  assert.equal(filas.length, 29);
  assert.deepEqual(ter.TABLA, filas);
  assert.deepEqual(ter.COMPANIAS, ['Chubb', 'Zurich', 'BCI']);
});

test('en línea si al menos una compañía acepta TODAS las materias elegidas', () => {
  assert.deepEqual(ter.clasificar({ materias: ['Alimentos', 'Textiles'] }), { clasificacion: 'online', companias: ['Chubb', 'Zurich', 'BCI'], motivo: '' });
  assert.deepEqual(ter.clasificar({ materias: ['Alimentos', 'Aparatos Electrónicos'] }).companias, ['Chubb']);
  assert.deepEqual(ter.clasificar({ materias: ['Alimentos Frescos', 'Combustibles'] }).companias, ['Zurich', 'BCI']);
  assert.equal(ter.clasificar({ materias: ['Vehículos Motorizados'] }).clasificacion, 'online');
});

test('suscripción si ninguna compañía acepta todas las materias juntas', () => {
  // Electrónicos solo Chubb, carga viva solo Zurich: por separado van en línea, juntas no.
  assert.deepEqual(ter.clasificar({ materias: ['Aparatos Electrónicos', 'Carga Viva'] }), { clasificacion: 'suscripcion', companias: [], motivo: 'materias' });
  assert.equal(ter.clasificar({ materias: ['Joyas'] }).clasificacion, 'suscripcion');
  assert.equal(ter.clasificar({ materias: ['Alimentos', 'Perfumes'] }).clasificacion, 'suscripcion');
});

test('con robo BCI queda fuera (BCI no da robo)', () => {
  assert.deepEqual(ter.clasificar({ materias: ['Alimentos'], robo: true }).companias, ['Chubb', 'Zurich']);
  // Cosmética solo la cotiza BCI: sin robo va en línea, con robo pasa a suscripción.
  assert.deepEqual(ter.clasificar({ materias: ['Artículos de cosmética'] }), { clasificacion: 'online', companias: ['BCI'], motivo: '' });
  assert.deepEqual(ter.clasificar({ materias: ['Artículos de cosmética'], robo: true }), { clasificacion: 'suscripcion', companias: [], motivo: 'materias' });
});

test('«Otra» materia siempre va a suscripción (las compañías de las demás quedan como referencia)', () => {
  assert.deepEqual(ter.clasificar({ materias: ['Alimentos'], otra: true }), { clasificacion: 'suscripcion', companias: ['Chubb', 'Zurich', 'BCI'], motivo: 'otra' });
  assert.deepEqual(ter.clasificar({ materias: [], otra: true }), { clasificacion: 'suscripcion', companias: [], motivo: 'otra' });
  assert.deepEqual(ter.clasificar({ materias: [] }), { clasificacion: 'suscripcion', companias: [], motivo: 'sin_materias' });
});

/* ---------- Listas: módulo = HTML ---------- */

test('el formulario muestra exactamente las listas del módulo (materias, embalaje, unidades, montos, coberturas)', () => {
  const des = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const valores = re => [...HTML.matchAll(re)].map(m => des(m[1]));
  // Mismas 29 materias en el buscador; las 8 más comunes van primero (el resto, en orden alfabético).
  const lista = id => HTML.match(new RegExp(`<ul class="bs-lista" id="${id}"[^>]*>([\\s\\S]*?)</ul>`))[1];
  const materias = [...lista('lista-materias').matchAll(/data-valor="([^"]+)"/g)].map(m => des(m[1]));
  assert.deepEqual([...materias].sort(), [...ter.MATERIAS].sort());
  assert.deepEqual(materias.slice(0, 8), ['Alimentos', 'Alimentos Congelados', 'Alimentos Frescos', 'Textiles',
    'Maquinarias, repuestos o partes y piezas', 'Herramientas', 'Materiales de Construcción y metalurgia', 'Elementos de publicidad']);
  assert.deepEqual(valores(/name="coberturas" value="([^"]+)"/g), ter.COBERTURAS);
  const opciones = nombre => {
    const sel = HTML.match(new RegExp(`<select[^>]*name="${nombre}"[^>]*>([\\s\\S]*?)</select>`))[1];
    return [...sel.matchAll(/<option(?: value="([^"]*)")?>([^<]*)<\/option>/g)].map(m => des(m[1] !== undefined ? m[1] : m[2])).filter(Boolean);
  };
  assert.deepEqual([...lista('lista-embalaje').matchAll(/data-valor="([^"]+)"/g)].map(m => des(m[1])), ter.EMBALAJES);
  assert.deepEqual(opciones('u_tipo'), ter.TIPOS_UNIDAD);
  assert.deepEqual(opciones('u_monto').map(Number), ter.MONTOS_UNIDAD);
  assert.deepEqual(ter.MONTOS_UNIDAD, [500, 750, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000]);
  // Nunca se muestra la tabla de compañías al cliente.
  for (const c of ['Chubb', 'Zurich']) assert.ok(!HTML.includes(c), `la página no nombra a ${c}`);
  assert.ok(!JS.match(/Chubb|Zurich/));
});

test('botón «Cotizar», sin «llamada», mismos textos de éxito pedidos y medición con los nombres de siempre', () => {
  const js = JS;
  assert.match(js, /pasos\.length - 1 \? 'Cotizar' : 'Continuar'/);
  assert.doesNotMatch(HTML + js, /llamada|te llamamos/i);
  // Sin «hoy» ni «el mismo día»: el sitio no promete plazo de respuesta (Pepa, 21-12-2026).
  assert.match(HTML, /data-online="Tu carga se puede cotizar en línea\. Te escribimos por WhatsApp desde el \+56 9 3436 4934, de lunes a viernes de 9:00 a 18:30, con la cotización o los próximos pasos\."/);
  assert.match(HTML, /data-suscripcion="Tu carga requiere evaluación de la compañía\. Te escribimos por WhatsApp desde el \+56 9 3436 4934, de lunes a viernes de 9:00 a 18:30, con los próximos pasos\."/);
  assert.doesNotMatch(HTML, /por WhatsApp hoy|el mismo día/);
  assert.match(js, /event: 'formulario_enviado'/);
  assert.match(js, /form_tipo: 'carga'/);
  assert.match(js, /insurance_type: datos\.ref/);
  assert.match(js, /anual: \{ ref: 'POLIZA-ANUAL'/);
  assert.match(js, /trackBrowser\('Lead', \{ content_name: 'Seguro de Carga' \}/);
  assert.match(js, /mercurialOpenAI\.lead\(datos\.envio_id\)/);
  assert.match(HTML, /name="telefono"[^>]*required data-tipo="tel"/);
  assert.match(HTML, /name="rut"[^>]*required data-tipo="rut"/);
  // El script va antes de sitio.js (arma las filas de camiones para que sitio.js les ponga el desplegable).
  assert.ok(HTML.indexOf('/src/js/cotizar-transporte.js') > 0 && HTML.indexOf('/src/js/cotizar-transporte.js') < HTML.indexOf('/src/js/sitio.js'));
  assert.doesNotMatch(HTML, /data-envio="carga"/, 'sitio.js ya no maneja este formulario');
});

/* ---------- Validación y resumen (payload) ---------- */

test('validar: un envío completo no tiene errores', () => {
  assert.deepEqual(ter.validar(valido()), []);
  assert.deepEqual(ter.validar(valido({ materias: [], materia_otra: 'Insumos agrícolas', robo: 'Sí', embalaje: '', coberturas: [] })), []);
});

test('validar: rechaza listas inventadas, unidades malas, montos y vigencia fuera de rango', () => {
  const err = extra => ter.validar(valido(extra));
  assert.deepEqual(err({ materias: ['Celulares'] }), ['materias']);
  assert.deepEqual(err({ materias: [], materia_otra: '' }), ['materias']);
  assert.deepEqual(err({ materias: ['Alimentos', 'Alimentos'] }), ['materias']);
  assert.deepEqual(err({ embalaje: 'Caja fuerte' }), ['embalaje']);
  assert.deepEqual(err({ embalaje: 'Pallets, Sacos, Otro: maxisacos' }), [], 'embalaje múltiple del buscador');
  assert.deepEqual(err({ robo: undefined }), ['robo']);
  assert.deepEqual(err({ coberturas: ['Terremoto'] }), ['coberturas']);
  assert.deepEqual(err({ unidades: [] }), ['unidades']);
  assert.deepEqual(err({ unidades: Array(7).fill(valido().unidades[0]) }), ['unidades']);
  assert.deepEqual(err({ unidades: [{ tipo: 'Avión', marca: '', anio: '19', cantidad: 0, monto_uf: 600 }] }),
    ['u_tipo_0', 'u_marca_0', 'u_anio_0', 'u_cantidad_0', 'u_monto_0']);
  assert.deepEqual(err({ monto_viaje_uf: 'tres mil' }), ['monto_viaje_uf']);
  assert.deepEqual(err({ monto_anual_uf: 1000 }), ['monto_anual_uf'], 'el anual no puede ser menor que el máximo por viaje');
  assert.deepEqual(err({ vigencia_inicio: '2020-01-01' }), ['vigencia_inicio']);
  assert.deepEqual(err({ vigencia_inicio: '2026-02-30' }), ['vigencia_inicio']);
  assert.deepEqual(err({ tipo_persona: 'otra' }), ['tipo_persona']);
  assert.equal(ter.uf('15.000'), 15000);
  assert.equal(ter.uf('15000'), 15000);
  assert.ok(Number.isNaN(ter.uf('15,5')));
});

test('resumen: clasificación, compañías, líneas del correo y datos del motor (todo texto, ≤ 300 caracteres)', () => {
  const r = ter.resumen(valido({ robo: 'Sí' }));
  assert.equal(r.clasificacion, 'online');
  assert.deepEqual(r.companias, ['Chubb', 'Zurich']);
  assert.deepEqual(Object.keys(r.datos), ['clasificacion', 'companias', 'materias', 'embalaje', 'robo', 'coberturas', 'unidades', 'monto_viaje', 'monto_anual', 'vigencia', 'tipo_persona']);
  assert.equal(r.datos.unidades, '2 × Camión Volvo 2019, UF 1.500 c/u; 1 × Rampla Randon 2015, UF 1.000 c/u');
  assert.equal(r.datos.monto_anual, 'UF 120.000');
  assert.match(r.datos.vigencia, /\(12 meses\)$/);
  for (const v of Object.values(r.datos)) { assert.equal(typeof v, 'string'); assert.ok(v.length <= 300); }
  assert.ok(r.lineas.includes('Clasificación: En línea (cotización automática)'));
  assert.ok(r.lineas.includes('Compañías que lo cotizan en línea: Chubb, Zurich (con robo: BCI no da robo)'));
  // Todas las materias + «Otra»: el dato del motor se corta a 300 caracteres.
  const largo = ter.resumen(valido({ materias: ter.MATERIAS, materia_otra: 'x'.repeat(160) }));
  assert.equal(largo.clasificacion, 'suscripcion');
  assert.ok(largo.datos.materias.length <= 300 && largo.mercaderia.length <= 300);
  assert.equal(ter.sumarMeses('2026-12-16', 12), '2027-12-16');
});

/* ---------- server.js: /api/contacto → Kommo ---------- */

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const levantar = async env => {
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.log = '';
  proceso.stdout.on('data', d => { proceso.log += d; });
  proceso.stderr.on('data', d => { proceso.log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return { base, proceso }; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
};
let ip = 0;
const enviar = (srv, cuerpo) => fetch(srv.base + '/api/contacto', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.7.0.${++ip}` }, body: JSON.stringify(cuerpo)
});
let srvOk, kommoFalso, kommoRespuesta = 200;
const recibidos = [];
// Kommo falso: /leads/complex responde como el real (arreglo con el id) o con error; /leads/notes, 200.
test.before(async () => {
  const puerto = await puertoLibre();
  kommoFalso = http.createServer((req, res) => {
    let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); } // campos del lead: ninguno
      recibidos.push({ auth: req.headers.authorization, url: req.url, cuerpo: JSON.parse(b || '{}') });
      const lead = req.url === '/api/v4/leads/complex';
      res.writeHead(lead ? kommoRespuesta : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(lead && kommoRespuesta === 200 ? [{ id: 4242, contact_id: 1, company_id: 2, merged: false }] : lead ? { title: 'caído' } : {}));
    });
  }).listen(puerto, '127.0.0.1');
  srvOk = await levantar({ MAIL_DRY_RUN: '1', KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${puerto}` });
});
test.after(() => {
  if (srvOk) srvOk.proceso.kill();
  if (kommoFalso) kommoFalso.close();
});
const leadKommo = () => recibidos.find(r => r.url === '/api/v4/leads/complex');
const notaKommo = () => (recibidos.find(r => r.url === '/api/v4/leads/notes') || { cuerpo: [{ params: {} }] }).cuerpo[0];

test('/api/contacto: un envío en línea llega a Kommo como lead de transporte, con la ficha y la atribución en la nota', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  const r = await enviar(srvOk, valido({
    envio_id: 'terrestre-prueba-0001',
    atribucion: { ultimo: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'terrestre-dic', gclid: 'Cj0KCQiAprueba123', t: Date.now() - 60000, llegada: 'https://mercurial.cl/seguros/transporte/poliza-anual' } }
  }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { success: true, clasificacion: 'online' });
  assert.equal(recibidos.length, 2, 'lead + nota');
  const { cuerpo, auth } = leadKommo();
  assert.equal(auth, 'Bearer prueba');
  const lead = cuerpo[0];
  assert.equal(lead.name, 'Póliza anual transporte terrestre (en línea) · Transportes Prueba SpA');
  assert.deepEqual(lead._embedded.tags, [{ name: 'web' }, { name: 'transporte' }, { name: 'poliza-anual' }, { name: 'google' }]);
  assert.deepEqual(lead._embedded.companies, [{ name: 'Transportes Prueba SpA' }]);
  assert.deepEqual(lead._embedded.contacts[0], {
    name: 'Cliente Prueba',
    custom_fields_values: [
      { field_code: 'PHONE', values: [{ value: '+56912345678', enum_code: 'MOB' }] },
      { field_code: 'EMAIL', values: [{ value: 'prueba@example.com', enum_code: 'WORK' }] }
    ]
  });
  const nota = notaKommo();
  assert.equal(nota.entity_id, 4242);
  assert.equal(nota.note_type, 'common');
  const t = nota.params.text;
  for (const linea of [
    'RUT: 76.826.322-1',
    'Procedencia: Página de póliza anual de transporte (/seguros/transporte/poliza-anual)',
    'Clasificación: En línea (cotización automática)',
    'Compañías que lo cotizan en línea: Chubb, Zurich, BCI',
    'Materias aseguradas: Alimentos; Textiles',
    'Embalaje: Pallets',
    'Cobertura de robo: No',
    "Coberturas adicionales: Contenedor dry 20'/40'",
    '  · 2 × Camión Volvo 2019, UF 1.500 c/u',
    '  · 1 × Rampla Randon 2015, UF 1.000 c/u',
    'Monto máximo por viaje: UF 3.000',
    'Monto estimado anual movilizado: UF 120.000',
    'Contratante: Persona jurídica',
    'gclid: Cj0KCQiAprueba123'
  ]) assert.ok(t.split('\n').includes(linea), `falta en la nota: ${linea}\n${t}`);
  // Correo de siempre, con la clasificación en el asunto.
  const log = srvOk.proceso.log;
  assert.match(log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[Web\] Póliza anual transporte terrestre \(en línea\) · Transportes Prueba SpA · ya está en Kommo/);
});

test('/api/contacto: «Otra» materia responde suscripción', async () => {
  recibidos.length = 0; kommoRespuesta = 200;
  const r = await enviar(srvOk, valido({ materias: ['Alimentos'], materia_otra: 'Insumos agrícolas', telefono: '+56 9 8765 4321' }));
  assert.deepEqual(await r.json(), { success: true, clasificacion: 'suscripcion' });
  assert.match(leadKommo().cuerpo[0].name, /\(suscripción\)/);
  const t = notaKommo().params.text;
  assert.match(t, /Clasificación: Suscripción \(evaluación de la compañía\)/);
  assert.match(t, /Materias aseguradas: Alimentos; Otra: Insumos agrícolas/);
});

test('/api/contacto: RUT, celular y correo obligatorios y validados; errores por campo', async () => {
  recibidos.length = 0;
  const r = await enviar(srvOk, valido({ rut: '76.826.322-2', telefono: '22 123 4567', correo: '', unidades: [{ tipo: 'Camión', marca: 'Volvo', anio: '2019', cantidad: 1, monto_uf: 999 }] }));
  assert.equal(r.status, 400);
  const j = await r.json();
  assert.deepEqual(j.fields.sort(), ['correo', 'rut', 'telefono', 'u_monto_0'].sort());
  assert.equal(recibidos.length, 0);
});

test('/api/contacto: si Kommo falla, el lead sale por el correo de respaldo y el visitante ve el éxito', async () => {
  recibidos.length = 0; kommoRespuesta = 500;
  const r = await enviar(srvOk, valido({ telefono: '+56 9 5555 1111' }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { success: true, clasificacion: 'online' });
  for (let i = 0; i < 40 && !/RESPALDO/.test(srvOk.proceso.log); i++) await new Promise(ok => setTimeout(ok, 50));
  assert.match(srvOk.proceso.log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[RESPALDO: no llegó a Kommo\] \[Web\] Póliza anual transporte terrestre \(en línea\)/);
  assert.equal(recibidos.filter(x => x.url === '/api/v4/leads/notes').length, 0, 'sin lead no hay nota');
  kommoRespuesta = 200;
});

test('el módulo con la tabla de compañías no es público', async () => {
  const r = await fetch(srvOk.base + '/transporte-terrestre.js');
  assert.equal(r.status, 404);
  const p = await fetch(srvOk.base + '/seguros/transporte/poliza-anual');
  assert.equal(p.status, 200);
  // La página de póliza anual ya no tiene formulario: lleva al cotizador con la rama preseleccionada.
  const html = await p.text();
  assert.doesNotMatch(html, /<form/);
  assert.match(html, /href="\/cotizar-transporte\?tipo=anual"/);
});

test('camiones: sin «Máximo por viaje»; monto_viaje_uf = la mayor carga máxima por camión (un viaje = un camión)', () => {
  assert.doesNotMatch(HTML, /Máximo por viaje|name="monto_viaje_uf"|id="c-viaje"/);
  assert.match(HTML, /<p class="pt-ayuda pt-intro">«Carga máxima por camión»: el valor de la carga que lleva en un viaje, no el del camión\.<\/p>/);
  assert.match(HTML, /<label for="c-anual">Total en el año <small>\(UF\)<\/small><\/label><input[^>]*name="monto_anual_uf"[^>]*><span class="pt-ayuda">Valor aproximado de toda la carga que mueves en 12 meses\.<\/span>/);
  // El navegador manda el mismo campo de siempre, calculado.
  assert.match(JS, /const maxCamion = \(\) => Math\.max\(0, \.\.\.visibles\(\)\.map\(f => Number\(\$\('select\[name\^="u_monto"\]', f\)\.value\) \|\| 0\)\);/);
  assert.match(JS, /monto_viaje_uf: maxCamion\(\),/);
  assert.match(JS, /entero\(anual\.value\) < maximo/, 'el total anual no puede ser menor que la carga máxima de un camión');
  // Lo que arma el navegador con las unidades de prueba (1.500 y 1.000) pasa la validación del servidor.
  const max = Math.max(...valido().unidades.map(u => u.monto_uf));
  assert.deepEqual(ter.validar(valido({ monto_viaje_uf: max, monto_anual_uf: '1.500' })), []);
  assert.deepEqual(ter.validar(valido({ monto_viaje_uf: max, monto_anual_uf: '1.000' })), ['monto_anual_uf']);
});
