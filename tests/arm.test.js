// Copia de los formularios al ARM (arm.js), en paralelo con Kommo. Levanta server.js con un Kommo y un ARM falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { crearArm, armarContacto, armarIncendio } = require('../arm.js');

const respuestas = f => Object.fromEntries(f.secciones.flatMap(s => s.respuestas));
const contacto = { empresa: 'Prueba SpA', rut: '76.826.322-1', nombre: 'Eva Prueba', telefono: '+56 9 5550 0199' };
const enBlanco = f => Object.entries(respuestas(f)).filter(([, v]) => v === '').map(([k]) => k);

test('flotas: cada respuesta con el texto de la página, y lo que quedó en blanco también', () => {
  const f = armarContacto({ tipo: 'cotizacion', seguro: 'Flotas', ...contacto, cantidad_vehiculos: '5 a 9', tipo_vehiculos: 'Autos y camionetas', uso_vehiculos: ['Uso propio de la empresa'], seguro_actual: 'Sí', mensaje: '' });
  assert.equal(f.titulo, 'Formulario de flotas');
  assert.equal(respuestas(f)['¿Cuántos vehículos son?'], '5 a 9');
  assert.deepEqual(enBlanco(f), ['¿En qué mes vence?', 'Mensaje']);
});
test('la barra de la portada no manda como «en blanco» lo que nunca preguntó', () => {
  const f = armarContacto({ tipo: 'cotizacion', seguro: 'Flotas', ...contacto, nombre: undefined });
  assert.deepEqual(f.secciones.map(s => s.titulo), ['Tus datos']);
});
test('todas las preguntas de los formularios por pasos tienen su texto de la página', () => {
  const { PREGUNTAS } = require('../cotizar-preguntas.js');
  const fs = require('node:fs');
  const html = ['flotas', 'responsabilidad-civil', 'obras', 'colectivos-salud'].map(p => fs.readFileSync(path.join(__dirname, '..', `seguro-${p}.html`), 'utf8')).join('\n');
  for (const [seguro, ps] of Object.entries(PREGUNTAS)) {
    const b = { tipo: 'cotizacion', seguro, ...contacto, seguro_actual: 'Sí', quien_exige: 'Mandante', actividad: 'x', cantidad_vehiculos: '1 a 4' };
    const textos = armarContacto(b).secciones[0].respuestas.map(([p]) => p);
    assert.equal(textos.length, ps.length, seguro);
    for (const t of textos) assert.ok(html.includes(t), `${seguro}: ${t}`);
  }
});
test('importación con varios embarques, y colectivos solo de accidentes personales', () => {
  const f = armarContacto({ tipo: 'carga', ref: 'IMPORTACION', ...contacto, materias: ['Alimentos'], materia_otra: 'Té', medio: 'Marítimo', pais: 'China', valor_usd: '48000', frecuencia: 'varios', embarques: '6 a 12', valor_anual_usd: '500000', asegura_hoy: '' });
  assert.equal(f.titulo, 'Formulario de importación');
  const r = respuestas(f);
  assert.equal(r['¿Qué transportas?'], 'Alimentos, Otra: Té');
  assert.equal(r['Valor por embarque'], 'US$ 48.000');
  assert.equal(r['Fecha estimada'], undefined);
  assert.equal(armarContacto({ tipo: 'cotizacion', seguro: 'Colectivo de salud', ...contacto, seguros_busca: ['Accidentes personales'] }).titulo, 'Formulario de accidentes personales');
});
test('los reclamos no van al ARM', () => assert.equal(armarContacto({ tipo: 'reclamo', nombre: 'x', mensaje: 'y' }), null));

const arm = (pedir, extra = {}) => crearArm({ env: { ARM_FORMULARIO_URL: 'https://arm.prueba/api/arm/formulario', ARM_FORMULARIO_TOKEN: 'clave', ...extra }, pedir, esperas: [1, 1] });
const incendio1 = { contact: { name: 'Eva Prueba', email: 'eva@example.com', phone: '955500199' }, holder: { personType: 'juridica', rut: '76.826.322-1', businessName: 'Prueba SpA' } };

test('sin configurar, o con una dirección sin cifrar, no manda nada', async () => {
  const pedir = () => assert.fail('no debía llamar');
  for (const env of [{}, { ARM_FORMULARIO_URL: 'https://x.cl/a' }, { ARM_FORMULARIO_URL: 'http://x.cl/a', ARM_FORMULARIO_TOKEN: 'c' }]) {
    const a = crearArm({ env, pedir });
    assert.equal(await a.enviar('envio-12345', () => armarContacto({ tipo: 'consulta', ...contacto, mensaje: 'hola' })), false);
    assert.equal(await a.pasoIncendio('envio-12345', 1, incendio1), false);
  }
});
test('reintenta si el ARM falla, no reintenta un rechazo, y avisa solo al rendirse', async () => {
  const f = () => armarContacto({ tipo: 'consulta', ...contacto, mensaje: 'hola' });
  for (const [estados, llamadas, ok] of [[[500, 0, 200], 3, true], [[400], 1, false], [[503, 503, 503], 3, false]]) {
    let n = 0; const avisos = [];
    const a = crearArm({ env: { ARM_FORMULARIO_URL: 'https://x.cl/a', ARM_FORMULARIO_TOKEN: 'c' }, esperas: [1, 1], avisar: t => avisos.push(t),
      pedir: async () => { const s = estados[n++]; if (!s) throw new Error('corte'); return { status: s, ok: s === 200 }; } });
    assert.equal(await a.enviar('envio-12345', f), ok);
    assert.equal(n, llamadas);
    assert.equal(avisos.length, ok ? 0 : 1);
  }
});
test('incendio: cada paso lleva lo anterior, en orden, y sin los pasos previos se salta', async () => {
  const cuerpos = [];
  const pedir = async (u, o) => { await new Promise(r => setTimeout(r, cuerpos.length ? 0 : 20)); cuerpos.push(JSON.parse(o.body)); return { status: 200, ok: true }; };
  const a = arm(pedir);
  const local = { location: { address: 'Calle 1', comuna: 'Ñuñoa', locationType: 'Urbano' }, building: { wallMaterial: 'No sé', floors: 1, nearSea: false, nearRiver: 'No sé', activity: 'Imprenta' } };
  await Promise.all([a.pasoIncendio('envio-12345', 1, incendio1), a.pasoIncendio('envio-12345', 2, local), a.pasoIncendio('envio-12345', 3, { amounts: { contents: 900 } })]);
  assert.deepEqual(cuerpos.map(c => c.secciones.length), [1, 2, 3]);
  const r = respuestas(cuerpos[2]);
  assert.equal(r['Dirección'], 'Calle 1');
  assert.equal(r['Edificio'], '');
  assert.equal(r['Instalaciones y contenido'], 'UF 900');
  assert.ok(cuerpos.every(c => c.envioId === 'envio-12345'));
  assert.equal(await arm(pedir).pasoIncendio('envio-99999', 3, { amounts: {} }), false);
});
test('incendio: si corrige el celular, el ARM lo recibe como otro chat', async () => {
  const ids = [];
  const a = arm(async (u, o) => { const { envioId } = JSON.parse(o.body); ids.push(envioId); return envioId === 'envio-12345' ? { status: 409, ok: false } : { status: 200, ok: true }; });
  assert.equal(await a.pasoIncendio('envio-12345', 1, incendio1), true);
  assert.match(ids[1], /^envio-12345-[0-9a-f]{12}$/);
});

// --- Con server.js ---
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer(); s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const falso = responder => new Promise(ok => {
  const s = http.createServer((req, res) => { let t = ''; req.on('data', d => { t += d; }); req.on('end', () => responder(req, t, res)); });
  s.listen(0, '127.0.0.1', () => ok(s));
});
test('server.js: el formulario va a Kommo y al ARM, y un ARM que no contesta no demora al visitante', async t => {
  const alArm = []; let kommoLeads = 0;
  const kommo = await falso((req, c, res) => {
    const lead = req.url === '/api/v4/leads/complex'; if (lead) kommoLeads++;
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(lead ? '[{"id":101,"contact_id":1,"company_id":2,"merged":false}]' : '{}');
  });
  const armFalso = await falso((req, c) => { alArm.push({ auth: req.headers.authorization, cuerpo: JSON.parse(c) }); /* nunca responde */ });
  const puerto = await puertoLibre();
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { stdio: 'ignore', env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1',
    KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${kommo.address().port}`,
    ARM_FORMULARIO_URL: `http://127.0.0.1:${armFalso.address().port}/api/arm/formulario`, ARM_FORMULARIO_TOKEN: 'clave' } });
  t.after(() => { p.kill(); kommo.close(); armFalso.closeAllConnections(); armFalso.close(); });
  const base = `http://127.0.0.1:${puerto}`;
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/robots.txt'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const mandar = async (ruta, cuerpo) => { const t0 = Date.now(); const r = await fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }); return { status: r.status, ms: Date.now() - t0 }; };
  const a = await mandar('/api/contacto', { tipo: 'cotizacion', seguro: 'Flotas', envio_id: 'envio-12345', ...contacto });
  assert.equal(a.status, 200); assert.ok(a.ms < 3000, `${a.ms} ms`);
  const b = await mandar('/api/cotizaciones/incendio/paso', { paso: 1, envio_id: 'envio-67890', ...incendio1 });
  assert.equal(b.status, 200); assert.ok(b.ms < 3000, `${b.ms} ms`);
  await mandar('/api/contacto', { tipo: 'reclamo', nombre: 'Eva', correo: 'eva@example.com', telefono: '955500199', mensaje: 'Un reclamo' });
  for (let i = 0; i < 40 && alArm.length < 2; i++) await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(alArm.map(x => [x.auth, x.cuerpo.envioId, x.cuerpo.titulo]), [['Bearer clave', 'envio-12345', 'Formulario de flotas'], ['Bearer clave', 'envio-67890', 'Formulario de incendio']]);
  assert.equal(kommoLeads, 2);
  assert.equal((await fetch(base + '/arm.js')).status, 404);
});
