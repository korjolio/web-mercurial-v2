// Incendio por pasos con un cliente que ya tiene un lead abierto (mismo celular): la misma propiedad sigue en su lead y una
// segunda propiedad crea el suyo, sin duplicar al avanzar de paso. Kommo falso con memoria: guarda contactos, leads y notas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const CAT = require('../src/data/pyme-catalogos.js');
const { CAMPOS } = require('../kommo.js');

const NOMBRES = Object.values(CAMPOS);
const FIELDS = NOMBRES.map((c, i) => ({ id: 100 + i, name: c.nombre, type: c.tipo, ...(c.opciones ? { enums: c.opciones.map((value, j) => ({ id: 1000 + j, value })) } : {}) }));
const idDe = clave => 100 + Object.keys(CAMPOS).indexOf(clave);

let leads, contactos, empresas, notas, sig = 500, caido = false;
const vaciar = () => { leads = []; contactos = []; empresas = []; notas = []; caido = false; };
function kommoFalso(metodo, url, cuerpo) {
  if (caido) return [500, {}];
  if (url.startsWith('/leads/custom_fields')) return [200, { _embedded: { custom_fields: FIELDS } }];
  if (url.startsWith('/contacts?')) return contactos.length ? [200, { _embedded: { contacts: contactos.map(({ companies, ...c }) => ({ ...c, _embedded: { companies, leads: leads.filter(l => l.contacto === c.id).map(l => ({ id: l.id })) } })) } }] : [204, {}];
  if (metodo === 'GET' && url.startsWith('/leads?')) return [200, { _embedded: { leads: leads.map(l => ({ ...structuredClone(l), _embedded: { tags: l.tags.map(name => ({ name })) } })) } }];
  if (url.startsWith('/leads/pipelines')) return [200, { _embedded: { pipelines: [{ _embedded: { statuses: [{ id: 1, type: 0, sort: 20 }] } }] } }];
  if (url === '/leads/notes') { notas.push({ lead: cuerpo[0].entity_id, texto: cuerpo[0].params.text }); return [200, {}]; }
  if (url === '/companies') { empresas.push({ id: ++sig, name: cuerpo[0].name }); return [200, { _embedded: { companies: [{ id: sig }] } }]; }
  if (url.endsWith('/link')) {
    const c = contactos.find(x => url === `/contacts/${x.id}/link`);
    if (c) c.companies.push({ id: cuerpo[0].to_entity_id });
    return [200, {}];
  }
  if (metodo === 'PATCH' && url.startsWith('/contacts/')) {
    const c = contactos.find(x => url === `/contacts/${x.id}`);
    if (cuerpo.name) c.name = cuerpo.name;
    c.custom_fields_values.push(...(cuerpo.custom_fields_values || []));
    return [200, {}];
  }
  if (metodo === 'PATCH') {
    const l = leads.find(x => url === `/leads/${x.id}`);
    for (const f of cuerpo.custom_fields_values || []) l.custom_fields_values = l.custom_fields_values.filter(x => x.field_id !== f.field_id).concat(f);
    if (cuerpo.name) l.name = cuerpo.name;
    l.tags.push(...(cuerpo.tags_to_add || []).map(t => t.name));
    return [200, {}];
  }
  const [l] = cuerpo, c = l._embedded.contacts[0];
  let contacto = c.id;
  if (!contacto) { contacto = ++sig; contactos.push({ id: contacto, name: c.name, custom_fields_values: c.custom_fields_values, companies: (l._embedded.companies || []).map(() => ({ id: ++sig })) }); }
  leads.push({ id: ++sig, name: l.name, status_id: 1, created_at: Date.now() / 1000, contacto, custom_fields_values: l.custom_fields_values || [], tags: l._embedded.tags.map(t => t.name) });
  return [200, [{ id: sig }]];
}
const valor = (lead, clave) => { const f = lead.custom_fields_values.find(x => x.field_id === idDe(clave)); return f && f.values[0].value; };

let proceso, base, kommo;
test.before(async () => {
  kommo = http.createServer((req, res) => {
    let c = '';
    req.on('data', d => { c += d; });
    req.on('end', () => {
      const [status, data] = kommoFalso(req.method, req.url.replace('/api/v4', ''), c ? JSON.parse(c) : null);
      res.writeHead(status, { 'content-type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(data));
    });
  });
  await new Promise(ok => kommo.listen(0, '127.0.0.1', ok));
  const puerto = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
  base = `http://127.0.0.1:${puerto}`;
  proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { stdio: 'ignore', env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1',
    KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${kommo.address().port}` } });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); if (kommo) kommo.close(); });
test.beforeEach(vaciar);

const P1 = { contact: { name: 'Cliente Prueba', email: 'prueba@example.com', phone: '+56 9 1234 5678' }, company: 'Prueba SpA' };
const local = (address, comuna = 'Providencia') => ({ location: { locationType: 'Urbano', address, comuna },
  building: { wallMaterial: 'Concreto', roofMaterial: 'Concreto', buildingAge: 'Hasta 15 años', floors: 1, activity: CAT.actividadOtra, activityOther: 'Taller', nearSea: false, nearRiver: false } });
const montos = contents => ({ amounts: { contents, liability: 500, glass: 50, accidentalDeath: 250 } });
const P4 = { product: 'pyme', holder: { personType: 'juridica', rut: '76.826.322-1', businessName: 'Prueba SpA' }, claims: { last5Years: 'No' }, security: {}, extras: {} };

let n = 0;
function visita() {
  const v = { id: `repetido-prueba-${++n}`, cookie: '' };
  const post = async (url, cuerpo) => {
    const r = await fetch(base + url, { method: 'POST', body: JSON.stringify(cuerpo), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': v.id, 'X-Forwarded-For': `10.6.0.${n}`, ...(v.cookie ? { Cookie: v.cookie } : {}) } });
    const c = r.headers.get('set-cookie');
    if (c) v.cookie = c.split(';')[0];
    assert.equal(r.status, 200);
    return r.json();
  };
  v.paso = (paso, datos = {}) => post('/api/cotizaciones/incendio/paso', { paso, envio_id: v.id, ...P1, ...datos });
  v.final = (lugar, monto) => post('/api/cotizaciones/pyme', { ...P1, ...lugar, ...montos(monto), ...P4 });
  v.completo = async (lugar, monto) => { await v.paso(1); await v.paso(2, lugar); await v.paso(3, montos(monto)); await v.final(lugar, monto); };
  return v;
}

test('avanzar los 4 pasos deja un solo lead', async () => {
  await visita().completo(local('Calle Uno 100'), 1000);
  assert.equal(leads.length, 1);
  assert.equal(contactos.length, 1);
  assert.equal(valor(leads[0], 'direccion'), 'Calle Uno 100');
  assert.equal(valor(leads[0], 'monto'), 'UF 1.000');
  assert.ok(leads[0].tags.includes('formulario-completo'));
});

test('una segunda propiedad del mismo cliente crea su propio lead, en el mismo contacto, y no toca el primero', async () => {
  await visita().completo(local('Calle Uno 100'), 1000);
  const primero = structuredClone(leads[0]);
  const v = visita();
  await v.paso(1);
  assert.equal(leads.length, 1, 'en el paso 1 todavía no se sabe si es otra propiedad');
  assert.match(notas.at(-1).texto, /Volvió a enviar[\s\S]*Celular: \+56 9 1234 5678/, 'si abandona aquí, el contacto quedó anotado');
  await v.paso(2, local('Avenida Dos 200'));
  assert.equal(leads.length, 2);
  await v.paso(3, montos(9000));
  await v.final(local('Avenida Dos 200'), 9000);
  assert.equal(leads.length, 2, 'avanzar de paso no duplica');
  assert.equal(contactos.length, 1);
  assert.deepEqual(leads[0], primero, 'el primer lead queda igual');
  assert.equal(valor(leads[1], 'direccion'), 'Avenida Dos 200');
  assert.equal(valor(leads[1], 'monto'), 'UF 9.000');
  assert.ok(leads[1].tags.includes('formulario-completo'));
  assert.equal(notas.at(-1).lead, leads[1].id);
});

test('la misma calle y número en otra comuna es otra propiedad', async () => {
  await visita().completo(local('Los Carrera 100', 'Maipú'), 1000);
  await visita().completo(local('Los Carrera 100', 'Concepción'), 1000);
  assert.deepEqual(leads.map(l => valor(l, 'comuna')), ['Maipú', 'Concepción']);
});

test('la misma propiedad otra vez sigue en su lead: las respuestas nuevas van en la nota y no pisan lo escrito', async () => {
  await visita().completo(local('Calle Uno 100'), 1000);
  const antes = structuredClone(leads[0].custom_fields_values);
  await visita().completo(local('CALLE UNO 100'), 5000);
  assert.equal(leads.length, 1);
  assert.deepEqual(leads[0].custom_fields_values, antes);
  assert.match(notas.at(-1).texto, /Instalaciones y contenido: UF 5\.000/);
});

test('con dos propiedades abiertas, volver a cotizar la primera encuentra la primera', async () => {
  await visita().completo(local('Calle Uno 100'), 1000);
  await visita().completo(local('Avenida Dos 200'), 2000);
  await visita().completo(local('Calle Uno 100'), 1000);
  assert.equal(leads.length, 2);
  assert.equal(notas.at(-1).lead, leads[0].id);
});

test('quien abandonó en el paso 1 y vuelve otro día completa ese mismo lead', async () => {
  await visita().paso(1);
  const v = visita();
  await v.paso(1);
  await v.paso(2, local('Calle Tres 300'));
  await v.paso(2, local('Calle Tres 301'));
  await v.final(local('Calle Tres 301'), 1000);
  assert.equal(leads.length, 1);
  assert.equal(valor(leads[0], 'direccion'), 'Calle Tres 301', 'lo que escribió en esta visita sí se corrige');
});

test('si el paso 2 no llega a Kommo, el último decide: segunda propiedad con lead propio', async () => {
  await visita().completo(local('Calle Uno 100'), 1000);
  const v = visita();
  await v.paso(1);
  caido = true;
  assert.equal((await v.paso(2, local('Avenida Dos 200'))).guardado, false);
  caido = false;
  await v.final(local('Avenida Dos 200'), 2000);
  assert.deepEqual(leads.map(l => valor(l, 'direccion')), ['Calle Uno 100', 'Avenida Dos 200']);
});

test('cliente que ya escribió por WhatsApp sin nombre: el paso 1 completa su contacto, una sola vez, y los 4 pasos siguen en un lead', async () => {
  contactos.push({ id: 50, name: '', custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56912345678' }] }], companies: [] });
  const v = visita();
  await v.paso(1);
  const [c] = contactos;
  assert.equal(c.name, 'Cliente Prueba');
  assert.equal(c.custom_fields_values.find(f => f.field_code === 'EMAIL').values[0].value, 'prueba@example.com');
  assert.deepEqual(empresas.map(e => e.name), ['Prueba SpA']);
  assert.deepEqual(c.companies, [{ id: empresas[0].id }]);
  const antes = structuredClone(c);
  await v.paso(2, local('Calle Uno 100'));
  await v.paso(3, montos(1000));
  await v.final(local('Calle Uno 100'), 1000);
  // Otra propiedad, con otro nombre y correo: lead nuevo y el contacto queda como estaba.
  P1.contact.name = 'Otro Nombre';
  try { await visita().completo(local('Avenida Dos 200'), 2000); } finally { P1.contact.name = 'Cliente Prueba'; }
  assert.equal(leads.length, 2);
  assert.equal(contactos.length, 1);
  assert.equal(empresas.length, 1);
  assert.deepEqual(contactos[0], antes);
});

test('quien partió por WhatsApp: los 4 pasos caen en el lead de la conversación, y otra propiedad tiene el suyo', async () => {
  contactos.push({ id: 50, name: '', custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56912345678' }] }], companies: [] });
  const ahora = Date.now() / 1000;
  leads.push({ id: 60, name: 'Lead #60', status_id: 1, created_by: 0, created_at: ahora, updated_at: ahora, contacto: 50, custom_fields_values: [], tags: [] });
  await visita().completo(local('Calle Uno 100'), 1000);
  assert.deepEqual(leads.map(l => l.id), [60]);
  assert.equal(leads[0].name, 'Cotización Incendio · Prueba SpA');
  assert.equal(valor(leads[0], 'direccion'), 'Calle Uno 100');
  assert.equal(valor(leads[0], 'monto'), 'UF 1.000');
  assert.ok(leads[0].tags.includes('formulario-completo'));
  assert.ok(notas.every(n => n.lead === 60));
  await visita().completo(local('Avenida Dos 200'), 2000);
  assert.deepEqual(leads.map(l => valor(l, 'direccion')), ['Calle Uno 100', 'Avenida Dos 200']);
  assert.ok(leads.every(l => l.contacto === 50));
});
