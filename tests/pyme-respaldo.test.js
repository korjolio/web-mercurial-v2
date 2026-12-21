// /api/cotizaciones/pyme: el lead va a Kommo; si Kommo rechaza o no responde, sale por correo de respaldo y el visitante
// lo ve recibido (QA 15-12-2026, C3; desde el 21-12-2026 con Kommo en vez del CRM propio). El correo se valida con la
// regla que exigía el CRM (zod .email()). Levanta un Kommo falso y server.js en simulación (MAIL_DRY_RUN deja el asunto).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

let proceso, base, kommo, kommoStatus = 200, kommoRecibidos = 0, log = '';
test.before(async () => {
  kommo = http.createServer((req, res) => {
    req.resume(); req.on('end', () => {
      const lead = req.url === '/api/v4/leads/complex';
      if (lead) kommoRecibidos++;
      res.writeHead(lead ? kommoStatus : 200, { 'content-type': 'application/json' });
      res.end(lead && kommoStatus === 200 ? '[{"id":101,"contact_id":1,"company_id":2,"merged":false}]' : '{}');
    });
  });
  await new Promise(ok => kommo.listen(0, '127.0.0.1', ok));
  const puerto = await puertoLibre();
  base = `http://127.0.0.1:${puerto}`;
  const env = { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1',
    KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${kommo.address().port}` };
  proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.stdout.on('data', d => { log += d; });
  proceso.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); if (kommo) kommo.close(); });

let ipN = 0;
const lead = extra => ({
  product: 'pyme',
  contact: { firstName: 'Prueba', lastName: 'Automática', email: 'prueba@example.com', phone: '+56 9 1234 5678' },
  holder: { personType: 'juridica', rut: '76.826.322-1', businessName: 'Prueba SpA' },
  location: { locationType: 'Urbano', address: 'Calle 1', comuna: 'Providencia', region: 'Metropolitana de Santiago' },
  building: { wallMaterial: 'Concreto', roofMaterial: 'Concreto', buildingAge: 'Hasta 15 años', floors: 1, activity: 'Otra / no la encuentro', activityOther: 'Prueba', nearSea: false, nearRiver: false },
  amounts: { contents: 15000, liability: 500, glass: 50, accidentalDeath: 250 },
  extras: {}, security: {}, tracking: { pageUrl: 'https://mercurial.cl/cotizar-pyme' },
  ...extra
});
const enviar = async cuerpo => {
  const r = await fetch(base + '/api/cotizaciones/pyme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'prueba-' + Date.now() + '-' + ipN, 'X-Forwarded-For': `10.9.0.${++ipN}` },
    body: JSON.stringify(cuerpo)
  });
  return { status: r.status, body: await r.json() };
};
const esperarLog = async texto => { for (let i = 0; i < 30 && !log.includes(texto); i++) await new Promise(r => setTimeout(r, 50)); return log.includes(texto); };

test('Kommo OK: 200 y sin respaldo', async () => {
  kommoStatus = 200; log = '';
  const r = await enviar(lead());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(log.includes('RESPALDO'), false);
  assert.ok(await esperarLog('[Kommo] Lead 101 creado'), log);
});

test('Kommo caído (500): correo de respaldo a contacto@ y 200 para el visitante', async () => {
  kommoStatus = 500; log = '';
  const r = await enviar(lead());
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.ok(await esperarLog('[RESPALDO: no llegó a Kommo] [Web] Cotización Seguro Pyme · Prueba SpA'), log);
  assert.ok(log.includes('→ contacto@mercurial.cl'));
});

test('Kommo rechaza (400): también queda el respaldo', async () => {
  kommoStatus = 400; log = '';
  const r = await enviar(lead());
  assert.equal(r.status, 200);
  assert.ok(await esperarLog('[RESPALDO: no llegó a Kommo]'), log);
});

test('correo con tilde o con «..»: 400 en la web y no llega a Kommo', async () => {
  kommoStatus = 200;
  for (const email of ['josé@empresa.cl', 'ana..perez@empresa.cl', 'ñandu@empresa.cl']) {
    const antes = kommoRecibidos;
    const r = await enviar(lead({ contact: { firstName: 'Prueba', lastName: 'Automática', email, phone: '+56 9 1234 5678' } }));
    assert.equal(r.status, 400, email);
    assert.deepEqual(r.body.fields, ['contact.email'], email);
    assert.equal(kommoRecibidos, antes, email);
  }
});

test('celular: un fijo → 400 en contact.phone (QA A3)', async () => {
  kommoStatus = 200;
  const r = await enviar(lead({ contact: { firstName: 'Prueba', lastName: 'Automática', email: 'prueba@example.com', phone: '22345678' } }));
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, ['contact.phone']);
});
