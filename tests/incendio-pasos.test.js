// Formulario de incendio por pasos (incendio.js): el paso 1 crea el lead y los siguientes completan el mismo. Levanta
// server.js contra un Kommo falso: nunca llama a Kommo real ni manda correos (MAIL_DRY_RUN).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { sellar, abrir, llaveDe, erroresTodo, porConfirmar, COOKIE } = require('../incendio.js');
const CAT = require('../src/data/pyme-catalogos.js');

const RAIZ = path.join(__dirname, '..');
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

let proceso, base, kommo, log = '', llamadas = [], responder, siguiente = 500;
const KOMMO_OK = (metodo, url) => (url.endsWith('/leads/complex') ? [200, [{ id: ++siguiente, contact_id: 1, company_id: 2, merged: false }]]
  : url.includes('/custom_fields') ? [200, { _embedded: { custom_fields: [{ id: 11, name: 'Dirección', type: 'text' }, { id: 12, name: 'Monto a asegurar', type: 'text' }, { id: 13, name: 'RUT', type: 'text' }] } }]
  : [200, {}]);
test.before(async () => {
  kommo = http.createServer((req, res) => {
    let c = '';
    req.on('data', d => { c += d; });
    req.on('end', () => {
      if (req.method !== 'GET') llamadas.push({ metodo: req.method, url: req.url.replace('/api/v4', ''), cuerpo: JSON.parse(c) });
      const [status, data] = responder(req.method, req.url);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  await new Promise(ok => kommo.listen(0, '127.0.0.1', ok));
  const puerto = await puertoLibre();
  base = `http://127.0.0.1:${puerto}`;
  proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1',
    KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${kommo.address().port}` } });
  proceso.stdout.on('data', d => { log += d; });
  proceso.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); if (kommo) kommo.close(); });
test.beforeEach(() => { responder = KOMMO_OK; llamadas = []; log = ''; });

const P1 = { contact: { name: 'Cliente Prueba', email: 'prueba@example.com', phone: '+56 9 1234 5678' }, company: 'Prueba SpA' };
const P2 = { location: { locationType: 'Urbano', address: 'Calle Prueba 123', comuna: 'Providencia' },
  building: { wallMaterial: 'No sé', roofMaterial: 'Concreto', buildingAge: 'Hasta 15 años', floors: 2, activity: CAT.actividadOtra, activityOther: 'Taller', nearSea: false, nearRiver: 'No sé' } };
const P3 = { amounts: { contents: 15000, liability: 500, glass: 50, accidentalDeath: 250, workers: 8 } };
const P4 = { product: 'pyme', holder: { personType: 'juridica', rut: '76.826.322-1', businessName: 'Prueba SpA' },
  claims: { last5Years: 'Sí', detail: 'Robo en 2024, UF 100' }, security: { fire: ['Detectores de humo'], theft: [] }, extras: { terrorism: 'SI', cashInSafe: 0 } };
const TODO = { ...P1, ...P2, ...P3, ...P4 };

let n = 0;
// Un visitante: su IP, su id de envío y la cookie que le deja el servidor.
function visitante() {
  const v = { ip: `10.7.0.${++n}`, id: `incendio-prueba-${n}`, cookie: '' };
  const post = async (url, cuerpo) => {
    const r = await fetch(base + url, { method: 'POST', body: JSON.stringify(cuerpo),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': v.id, 'X-Forwarded-For': v.ip, 'X-Forwarded-Proto': 'https', ...(v.cookie ? { Cookie: v.cookie } : {}) } });
    const c = r.headers.get('set-cookie');
    if (c) { v.setCookie = c; v.cookie = c.split(';')[0]; }
    return { status: r.status, body: await r.json() };
  };
  v.paso = (paso, datos) => post('/api/cotizaciones/incendio/paso', { paso, envio_id: v.id, ...datos });
  v.final = datos => post('/api/cotizaciones/pyme', datos);
  return v;
}
const creados = () => llamadas.filter(l => l.url === '/leads/complex');
const notas = () => llamadas.filter(l => l.url === '/leads/notes').map(l => l.cuerpo[0]);
const cambios = () => llamadas.filter(l => l.metodo === 'PATCH');

test('los cuatro pasos quedan en un solo lead', async () => {
  const v = visitante();
  assert.deepEqual((await v.paso(1, P1)).body, { success: true, guardado: true });
  assert.equal(creados().length, 1);
  const id = siguiente;
  assert.equal(creados()[0].cuerpo[0].name, 'Cotización Incendio · Prueba SpA');
  assert.equal(creados()[0].cuerpo[0]._embedded.contacts[0].name, 'Cliente Prueba');
  assert.match(log, /→ contacto@mercurial\.cl · \[Web\] Cotización Incendio · Prueba SpA · ya está en Kommo/);

  assert.equal((await v.paso(2, P2)).body.guardado, true);
  assert.equal((await v.paso(3, P3)).body.guardado, true);
  assert.equal((await v.final(TODO)).status, 200);
  assert.equal(creados().length, 1, 'no se crea otro lead');
  assert.deepEqual([...new Set(cambios().map(l => l.url))], [`/leads/${id}`]);
  assert.deepEqual([...new Set(notas().map(x => x.entity_id))], [id]);
  assert.deepEqual(cambios()[0].cuerpo.custom_fields_values, [{ field_id: 11, values: [{ value: 'Calle Prueba 123' }] }], 'el paso 2 solo manda lo suyo');
  assert.deepEqual(cambios()[1].cuerpo.custom_fields_values, [{ field_id: 12, values: [{ value: 'UF 15.000' }] }]);
  assert.deepEqual(cambios()[2].cuerpo.tags_to_add, [{ name: 'formulario-completo' }]);

  const nota = notas().at(-1).params.text;
  assert.match(nota, /FALTA CONFIRMAR ANTES DE COTIZAR: material de los muros, cercanía a un río/);
  assert.match(nota, /Siniestros en los últimos 5 años: Sí\. Robo en 2024, UF 100/);
  assert.match(nota, /RUT 76\.826\.322-1/);
  assert.match(nota, /Coberturas adicionales: terrorismo/);
  assert.match(v.setCookie, /^mercurial_incendio=;/, 'al terminar se borra la cookie');
});

test('la cookie es HttpOnly, Secure y SameSite=Strict, y nada muestra el id del lead', async () => {
  const v = visitante();
  const r = await v.paso(1, P1);
  for (const x of [/HttpOnly/, /Secure/, /SameSite=Strict/, /Path=\/api\/cotizaciones/]) assert.match(v.setCookie, x);
  assert.equal(JSON.stringify(r.body).includes(String(siguiente)), false);
  assert.equal(Buffer.from(v.cookie.split('=')[1], 'base64url').toString('latin1').includes(String(siguiente)), false, 'va cifrado');
});

test('sin la cookie, con una alterada o desde otra pestaña no se toca el lead', async () => {
  const v = visitante();
  await v.paso(1, P1);
  const buena = v.cookie, id = v.id;
  llamadas = [];
  v.cookie = '';
  assert.equal((await v.paso(2, P2)).body.guardado, false);
  v.cookie = buena.slice(0, -4) + (buena.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.equal((await v.paso(2, P2)).body.guardado, false);
  v.cookie = buena; v.id = 'incendio-otra-pestana';
  assert.equal((await v.paso(2, P2)).body.guardado, false);
  assert.equal(llamadas.length, 0);
  // El id de envío solo tampoco sirve para recuperar el lead: con otros datos es un envío nuevo.
  v.cookie = ''; v.id = id;
  await v.paso(1, { ...P1, contact: { ...P1.contact, email: 'otra@example.com' } });
  assert.equal(creados().length, 1);
});

test('la cookie vence a las 24 horas y no abre con otra llave', () => {
  const llave = llaveDe('token'), d = { l: 1, e: 'x', t: Date.now() };
  assert.deepEqual(abrir(sellar(d, llave), llave), d);
  assert.equal(abrir(sellar({ ...d, t: Date.now() - 25 * 3600 * 1000 }, llave), llave), null);
  assert.equal(abrir(sellar(d, llave), llaveDe('otro')), null);
  assert.equal(abrir('basura', llave), null);
});

test('un reintento del paso 1 (corte de red o doble clic) no duplica el lead ni el correo', async () => {
  const v = visitante();
  await Promise.all([v.paso(1, P1), v.paso(1, P1)]);
  v.cookie = '';
  assert.equal((await v.paso(1, P1)).body.guardado, true);
  await v.paso(1, P1);
  assert.equal(creados().length, 1);
  assert.equal(log.match(/Correo DRY-RUN/g).length, 1);
  assert.equal((await v.paso(2, P2)).body.guardado, true, 'el reintento recupera el mismo lead');
});

test('corregir el contacto avisa en el mismo lead', async () => {
  const v = visitante();
  await v.paso(1, P1);
  assert.equal((await v.paso(1, { ...P1, contact: { ...P1.contact, phone: '9 8765 4321' } })).body.guardado, true);
  assert.equal(creados().length, 1);
  assert.match(notas().at(-1).params.text, /CONTACTO CORREGIDO[\s\S]*Celular: 9 8765 4321/);
});

test('el contratante va en el paso 1: el lead nace con razón social y RUT aunque no termine', async () => {
  const html = fs.readFileSync(path.join(RAIZ, 'seguro-incendio.html'), 'utf8');
  const paso1 = html.slice(html.indexOf('data-paso="1"'), html.indexOf('data-paso="2"'));
  for (const n of ['razon_social', 'rut', 'p_nombres', 'tipo_persona']) assert.ok(paso1.includes(`name="${n}"`), n);
  const v = visitante(), { holder } = P4, contact = P1.contact;
  assert.deepEqual((await v.paso(1, { contact, holder: { ...holder, rut: '76.826.322-2' } })).body.fields, ['holder.rut']);
  assert.equal((await v.paso(1, { contact, holder })).body.guardado, true);
  assert.equal(creados()[0].cuerpo[0].name, 'Cotización Incendio · Prueba SpA');
  assert.match(notas()[0].params.text, /Contratante: Prueba SpA \(empresa\) · RUT 76\.826\.322-1/);
  // Corregir el RUT avisa en el mismo lead.
  assert.equal((await v.paso(1, { contact, holder: { ...holder, rut: '11.111.111-1' } })).body.guardado, true);
  assert.equal(creados().length, 1);
  assert.match(notas().at(-1).params.text, /CONTACTO CORREGIDO[\s\S]*RUT 11\.111\.111-1/);
});

test('sin paso 1 guardado, el último paso crea el lead con todo', async () => {
  const v = visitante();
  assert.equal((await v.final(TODO)).status, 200);
  assert.equal(creados().length, 1);
  assert.ok(creados()[0].cuerpo[0]._embedded.tags.some(t => t.name === 'formulario-completo'));
  assert.ok(creados()[0].cuerpo[0].custom_fields_values.length === 3);
});

test('si borraron el lead en Kommo, el último paso crea otro; si Kommo no responde bien, sale el correo de respaldo', async () => {
  const v = visitante();
  await v.paso(1, P1);
  responder = (m, u) => (m === 'PATCH' || u.endsWith('/leads/notes') ? [404, {}] : KOMMO_OK(m, u));
  assert.equal((await v.final(TODO)).status, 200);
  assert.equal(creados().length, 2);

  const w = visitante();
  responder = KOMMO_OK;
  await w.paso(1, P1);
  llamadas = [];
  responder = () => [500, {}];
  assert.equal((await w.final(TODO)).status, 200);
  assert.equal(creados().length, 0, 'con un 500 no se crea otro: podría quedar duplicado');
  assert.match(log, /\[RESPALDO: no llegó a Kommo\] \[Web\] Cotización Incendio · Prueba SpA/);
});

test('el paso 1 valida el contacto y la trampa no guarda nada', async () => {
  const v = visitante();
  const r = await v.paso(1, { ...P1, contact: { name: '', email: 'josé@empresa.cl', phone: '22345678' } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, ['contact.name', 'contact.email', 'contact.phone']);
  assert.deepEqual((await v.paso(1, { ...P1, sitio_web: 'x' })).body, { success: true, guardado: false });
  assert.equal((await v.paso(9, P1)).status, 400);
  assert.equal(llamadas.length, 0);
});

test('«No sé» se acepta y queda por confirmar; lo que ANS exige sigue siendo obligatorio', () => {
  assert.deepEqual(erroresTodo(TODO), []);
  assert.deepEqual(erroresTodo({ ...TODO, amounts: { ...P3.amounts, contents: undefined } }), ['amounts.alguno']);
  const sinMontos = { ...TODO, amounts: { unknown: true, liability: 500, glass: 50, accidentalDeath: 250 } };
  assert.deepEqual(erroresTodo(sinMontos), []);
  assert.ok(porConfirmar(sinMontos).includes('montos a asegurar'));
  assert.deepEqual(erroresTodo({ ...TODO, holder: { ...P4.holder, rut: '76.826.322-2' } }), ['holder.rut']);
  assert.deepEqual(erroresTodo({ ...TODO, claims: { last5Years: 'Sí' } }), ['claims.detail']);
  assert.deepEqual(erroresTodo({ ...TODO, building: { ...P2.building, floors: undefined, wallMaterial: 'Paja' } }), ['building.wallMaterial', 'building.floors']);
  // Una página abierta antes del despliegue: nombre y apellido separados, y sin siniestros.
  const { claims, company, ...viejo } = TODO;
  assert.deepEqual(erroresTodo({ ...viejo, contact: { firstName: 'Ana', lastName: 'Prueba', email: 'a@example.com', phone: '912345678' } }), []);
});

test('la página: cuatro pasos, listas de ANS, aviso de contacto recibido y sin RUT en el navegador', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'seguro-incendio.html'), 'utf8');
  const js = fs.readFileSync(path.join(RAIZ, 'src/js/cotizar-incendio.js'), 'utf8');
  assert.deepEqual([...html.matchAll(/data-paso="(\d)"/g)].map(m => m[1]), ['1', '2', '3', '4']);
  for (const m of html.matchAll(/data-(?:catalogo|casillas)="(\w+)"/g)) assert.ok(Array.isArray(CAT[m[1]]), m[1]);
  assert.match(html, /Ya recibimos tus datos de contacto\./);
  assert.match(html, /Al continuar guardamos estos datos y aceptas que te escribamos por WhatsApp a ese número, aunque no termines el formulario\./);
  assert.match(js, /NO_GUARDAR = new Set\(\['rut', 'sitio_web'\]\)/);
  assert.doesNotMatch(js, /localStorage/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  for (const m of html.matchAll(/<label for="([^"]+)"/g)) assert.ok(ids.includes(m[1]), `label sin campo: ${m[1]}`);
  // Cada control que usa el script existe en la página.
  const nombres = new Set([...html.matchAll(/ name="([^"]+)"/g)].map(m => m[1]));
  for (const m of js.matchAll(/\b(?:v|opc|interesa|cercania)\('(\w+)'\)/g)) assert.ok(nombres.has(m[1]), `falta el campo ${m[1]}`);
  for (const m of js.matchAll(/\bel\.([a-z]\w+)\b/g)) assert.ok(nombres.has(m[1]) || ['comuna', 'actividad'].includes(m[1]), `falta el campo ${m[1]}`);
});

test('incendio.js no es público', async () => {
  assert.equal((await fetch(base + '/incendio.js')).status, 404);
  assert.equal(COOKIE, 'mercurial_incendio');
});
