// Escritura doble del formulario /cotizar-pyme: CRM propio (app.mercurial.cl) + piloto DeskcommCRM.
// Todo con servidores falsos y valores falsos: nunca se llama a un servicio real.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { aplanar, telefonoChile, crearDeskcommPyme } = require('../deskcomm-pyme.js');

const SECRETO = 'secreto-falso-de-prueba';
const CLAVE_CRM = 'clave-crm-falsa';

const cuerpoPyme = (extra = {}) => ({
  product: 'pyme',
  contact: { firstName: 'Cliente', lastName: 'Prueba', email: 'cliente.prueba@example.com', phone: '9 6000 0009' },
  holder: { personType: 'juridica', rut: '22.222.222-2', businessName: 'Prueba Pyme SpA' },
  location: { locationType: 'Urbano', address: 'Calle Ficticia 123', unit: 'Local 4', comuna: 'Providencia', region: 'Metropolitana de Santiago' },
  building: { wallMaterial: 'Albañilería Simple', roofMaterial: 'Planchas Metálicas', buildingAge: 'Entre 15 y 25 años', floors: 2,
    activity: 'Otra / no la encuentro', activityOther: 'Cafetería de prueba', nearSea: false, nearRiver: false },
  amounts: { contents: 1500, goods: 300, liability: 500, glass: 50, workers: 8, accidentalDeath: 250 },
  extras: { cashInSafe: 30, valuesTransit: 0, politicalRisks: 'SI', terrorism: 'NO' },
  security: { fire: ['Extinguidores de marca certificados y bien mantenidos', 'Detectores de humo'], theft: [] },
  comments: 'Envío de prueba',
  tracking: { pageUrl: 'https://www.mercurial.cl/cotizar-pyme?x=1', metaConsent: false },
  atribucion: { ultimo: { utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'pyme-dic', fbclid: 'IwAR0abcdefghijk', t: Date.now() } },
  ...extra
});

// --- Unidad ---

test('teléfono: siempre +569… cuando calza; si no, el crudo', () => {
  assert.equal(telefonoChile('9 6000 0009'), '+56960000009');
  assert.equal(telefonoChile('+56 9 6000 0009'), '+56960000009');
  assert.equal(telefonoChile('56960000009'), '+56960000009');
  assert.equal(telefonoChile('22 123 4567'), '22 123 4567');
});

test('aplanar: JSON de un nivel, nombres del contrato, sin vacíos ni campos prohibidos', () => {
  const d = aplanar(cuerpoPyme(), { externalId: 'id-prueba-0001', tracking: { pageUrl: 'https://www.mercurial.cl/cotizar-pyme', utm_source: 'facebook' }, fbclid: 'IwAR0abcdefghijk' });
  assert.equal(d.external_id, 'id-prueba-0001');
  assert.equal(d.contacto_nombre, 'Cliente Prueba');
  assert.equal(d.contacto_telefono, '+56960000009');
  assert.equal(d.razon_social, 'Prueba Pyme SpA');
  assert.equal(d.titular_nombre, undefined);
  assert.equal(d.rut, '22.222.222-2');
  assert.equal(d.pisos, 2);
  assert.equal(d.cerca_mar, false);
  assert.equal(d.remesa_valores_uf, 0);
  assert.equal(d.seguridad_incendio, 'Extinguidores de marca certificados y bien mantenidos; Detectores de humo');
  assert.equal('seguridad_robo' in d, false); // lista vacía → se omite
  assert.equal(d.pagina, 'https://www.mercurial.cl/cotizar-pyme');
  assert.equal(d.fbclid, 'IwAR0abcdefghijk');
  for (const k of ['producto', 'origen', 'stage', 'metaConsent', 'tracking', 'atribucion']) assert.equal(k in d, false, k);
  for (const v of Object.values(d)) assert.ok(['string', 'number', 'boolean'].includes(typeof v));
  const nat = aplanar(cuerpoPyme({ holder: { personType: 'natural', rut: '11.111.111-1', firstName: 'Ana', lastName: 'Pérez', secondLastName: 'Soto' } }), { externalId: 'x' });
  assert.deepEqual([nat.titular_nombre, nat.razon_social, nat.tipo_persona], ['Ana Pérez Soto', undefined, 'natural']);
});

test('sin variables: no envía y no falla', async () => {
  for (const env of [{}, { FORM_PYME_WEBHOOK_URL: 'http://127.0.0.1:9/x' }, { FORM_PYME_WEBHOOK_SECRET: SECRETO }]) {
    const p = crearDeskcommPyme(env, { log: () => assert.fail('no debía registrar nada') });
    assert.equal(p.configurado, false);
    assert.deepEqual(await p.enviar({ external_id: 'x' }), { enviado: false, status: 'sin-configurar' });
  }
});

// --- Integración: server.js real con un CRM falso y un piloto falso ---

const puertoLibre = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

function servidorFalso(manejar) {
  const recibidos = [];
  const srv = http.createServer((req, res) => {
    let crudo = '';
    req.on('data', c => { crudo += c; });
    req.on('end', () => { recibidos.push({ url: req.url, headers: req.headers, crudo }); manejar(req, res, crudo); });
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}`, recibidos, cerrar: () => { srv.closeAllConnections(); srv.close(); } })));
}

async function levantarSitio(envExtra) {
  const port = await puertoLibre();
  const env = {
    ...process.env, PORT: String(port), CRM_URL: '', CRM_API_KEY: CLAVE_CRM,
    FORM_PYME_WEBHOOK_URL: '', FORM_PYME_WEBHOOK_SECRET: '',
    META_CAPI_TOKEN: '', SMTP_USER: '', SMTP_PASS: '', CHATWOOT_URL: '', TELEGRAM_BOT_TOKEN: '',
    ...envExtra
  };
  const hijo = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  hijo.stderr.on('data', c => { log += c; });
  await new Promise((ok, mal) => {
    hijo.stdout.on('data', c => { log += c; if (String(c).includes('[OK] Backend')) ok(); });
    hijo.on('exit', code => mal(new Error('server.js terminó: ' + code + '\n' + log)));
  });
  return { url: `http://127.0.0.1:${port}`, log: () => log, cerrar: () => hijo.kill() };
}

const enviarFormulario = (sitio, clave) => fetch(`${sitio.url}/api/cotizaciones/pyme`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': clave }, body: JSON.stringify(cuerpoPyme())
}).then(async r => ({ status: r.status, json: await r.json() }));

const esperar = async (cond, ms = 6000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };

async function escenario(t, manejarPiloto, { pilotoUrl } = {}) {
  const crm = await servidorFalso((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"prospectId":"p-falso-1"}'); });
  const piloto = manejarPiloto ? await servidorFalso(manejarPiloto) : null;
  const env = { CRM_URL: crm.url };
  if (piloto || pilotoUrl) Object.assign(env, { FORM_PYME_WEBHOOK_URL: pilotoUrl || `${piloto.url}/api/v1/webhooks/in/token-falso`, FORM_PYME_WEBHOOK_SECRET: SECRETO });
  const sitio = await levantarSitio(env);
  t.after(() => { sitio.cerrar(); crm.cerrar(); piloto && piloto.cerrar(); });
  return { crm, piloto, sitio };
}

const RESPUESTA_OK = { status: 200, json: { success: true, message: 'Antecedentes recibidos', prospectId: 'p-falso-1' } };

test('envío doble: el CRM propio recibe igual y el piloto recibe el JSON plano con firma HMAC verificable', async t => {
  const { crm, piloto, sitio } = await escenario(t, (req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":{"lead_id":"l-1"}}'); });
  assert.deepEqual(await enviarFormulario(sitio, 'prueba-doble-0001'), RESPUESTA_OK);
  assert.equal(crm.recibidos.length, 1);
  assert.equal(crm.recibidos[0].url, '/api/public/prospects');
  assert.equal(crm.recibidos[0].headers['x-api-key'], CLAVE_CRM);
  assert.ok(await esperar(() => piloto.recibidos.length === 1));
  const { headers, crudo, url } = piloto.recibidos[0];
  assert.equal(url, '/api/v1/webhooks/in/token-falso');
  assert.match(headers['content-type'], /^application\/json/);
  const esperada = crypto.createHmac('sha256', SECRETO).update(crudo).digest('hex');
  assert.match(headers['x-deskcomm-signature'], /^[0-9a-f]{64}$/);
  assert.equal(headers['x-deskcomm-signature'], esperada);
  const d = JSON.parse(crudo);
  assert.equal(d.external_id, 'prueba-doble-0001');
  assert.equal(d.contacto_telefono, '+56960000009');
  assert.equal(d.utm_campaign, 'pyme-dic');
  assert.equal(d.fbclid, 'IwAR0abcdefghijk');
  assert.equal(d.pagina, 'https://www.mercurial.cl/cotizar-pyme');
  assert.equal(sitio.log().includes('[Pyme→Deskcomm]'), false);
});

for (const [nombre, opciones] of [
  ['piloto responde 500', { manejar: (req, res) => { res.writeHead(500); res.end('error'); }, log: '[Pyme→Deskcomm] 500' }],
  ['piloto no responde (timeout 3 s)', { manejar: () => {}, log: '[Pyme→Deskcomm] timeout' }],
  ['piloto caído', { pilotoUrl: 'caido', log: '[Pyme→Deskcomm] ECONNREFUSED' }]
]) {
  test(`${nombre}: el usuario recibe la misma respuesta, el CRM propio recibe igual y solo queda una línea sin datos personales`, async t => {
    const pilotoUrl = opciones.pilotoUrl && `http://127.0.0.1:${await puertoLibre()}/caido`; // puerto libre: nadie escucha
    const { crm, sitio } = await escenario(t, opciones.manejar, { pilotoUrl });
    const inicio = Date.now();
    assert.deepEqual(await enviarFormulario(sitio, 'prueba-falla-0001'), RESPUESTA_OK);
    assert.ok(Date.now() - inicio < 2500, 'la respuesta no espera al piloto');
    assert.equal(crm.recibidos.length, 1);
    assert.ok(await esperar(() => sitio.log().includes(opciones.log)), sitio.log());
    for (const dato of ['cliente.prueba@example.com', '6000', '22.222.222-2', 'Prueba Pyme', SECRETO, 'token-falso']) {
      assert.equal(sitio.log().includes(dato), false, `el log no debe incluir ${dato}`);
    }
  });
}

test('sin variables del piloto: se salta el envío, sin error, y el CRM propio recibe igual', async t => {
  const { crm, sitio } = await escenario(t, null);
  assert.deepEqual(await enviarFormulario(sitio, 'prueba-sinvar-0001'), RESPUESTA_OK);
  assert.equal(crm.recibidos.length, 1);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(sitio.log().includes('Deskcomm'), false);
});

test('si el CRM propio rechaza, no se envía al piloto (no tiene leads que el CRM no tiene)', async t => {
  const crm = await servidorFalso((req, res) => { res.writeHead(500); res.end('{}'); });
  const piloto = await servidorFalso((req, res) => { res.writeHead(200); res.end('{}'); });
  const sitio = await levantarSitio({ CRM_URL: crm.url, FORM_PYME_WEBHOOK_URL: piloto.url + '/x', FORM_PYME_WEBHOOK_SECRET: SECRETO });
  t.after(() => { sitio.cerrar(); crm.cerrar(); piloto.cerrar(); });
  const r = await enviarFormulario(sitio, 'prueba-crmcae-0001');
  assert.equal(r.status, 502);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(piloto.recibidos.length, 0);
});
