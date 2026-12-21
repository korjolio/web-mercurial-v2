// Copia de leads web a Kommo (kommo.js). Todo con un servidor falso y datos falsos: nunca se llama a Kommo real.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { crearKommo, armar, baseKommo, telefonoE164, etiqueta, idLead } = require('../kommo.js');

const ENV = { KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'token-falso' };
const leadFalso = (extra = {}) => ({
  titulo: 'Cotización Flotas · Empresa Prueba SpA', nombre: 'Cliente Prueba', telefono: '9 6000 0009',
  correo: 'Cliente.Prueba@example.com', empresa: 'Empresa Prueba SpA', etiquetas: ['web', 'flotas', 'Google Ads'],
  nota: 'Tipo: Cotización\nSeguro: Flotas', ...extra
});
const silencio = { log: () => {}, logError: () => {} };

function servidorFalso(responder) {
  const llamadas = [];
  const srv = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', c => { cuerpo += c; });
    req.on('end', () => {
      llamadas.push({ url: req.url, auth: req.headers.authorization, cuerpo: JSON.parse(cuerpo) });
      const [status, data] = responder(req.url, llamadas.length);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ srv, llamadas, base: `http://127.0.0.1:${srv.address().port}/api/v4` })));
}

test('teléfono en E.164 y etiquetas limpias', () => {
  assert.equal(telefonoE164('9 6000 0009'), '+56960000009');
  assert.equal(telefonoE164('+56 9 6000 0009'), '+56960000009');
  assert.equal(telefonoE164('22 123 4567'), '22 123 4567');
  assert.equal(etiqueta('Google Ads'), 'google-ads');
  assert.equal(etiqueta('Responsabilidad civil'), 'responsabilidad-civil');
});

test('armar: lead con contacto, empresa, etiquetas y embudo opcional', () => {
  const { cuerpo, nota } = armar(leadFalso(), { ...ENV, KOMMO_PIPELINE_ID: '123', KOMMO_STATUS_ID: '456' });
  assert.equal(cuerpo.length, 1);
  const l = cuerpo[0];
  assert.equal(l.name, 'Cotización Flotas · Empresa Prueba SpA');
  assert.equal(l.pipeline_id, 123);
  assert.equal(l.status_id, 456);
  assert.deepEqual(l._embedded.contacts[0], {
    name: 'Cliente Prueba',
    custom_fields_values: [
      { field_code: 'PHONE', values: [{ value: '+56960000009', enum_code: 'MOB' }] },
      { field_code: 'EMAIL', values: [{ value: 'cliente.prueba@example.com', enum_code: 'WORK' }] }
    ]
  });
  assert.deepEqual(l._embedded.companies, [{ name: 'Empresa Prueba SpA' }]);
  assert.deepEqual(l._embedded.tags, [{ name: 'web' }, { name: 'flotas' }, { name: 'google-ads' }]);
  assert.equal(nota, 'Tipo: Cotización\nSeguro: Flotas');
});

test('armar: sin embudo ni empresa ni correo no manda esas claves', () => {
  const { cuerpo } = armar(leadFalso({ empresa: '', correo: '' }), ENV);
  const l = cuerpo[0];
  assert.equal('pipeline_id' in l, false);
  assert.equal('status_id' in l, false);
  assert.equal('companies' in l._embedded, false);
  assert.equal(l._embedded.contacts[0].custom_fields_values.length, 1);
});

test('idLead acepta arreglo y forma HAL', () => {
  assert.equal(idLead([{ id: 9774766, contact_id: 1 }]), 9774766);
  assert.equal(idLead({ _embedded: { leads: [{ id: 5 }] } }), 5);
  assert.equal(idLead({}), null);
});

test('sin variables no llama a nada', async () => {
  const k = crearKommo({}, silencio);
  assert.equal(k.configurado, false);
  assert.deepEqual(await k.enviar(leadFalso()), { enviado: false, status: 'sin-configurar' });
  assert.equal(crearKommo({ KOMMO_SUBDOMINIO: 'otro.host/x', KOMMO_TOKEN: 't' }, silencio).configurado, false);
});

test('crea el lead y después la nota, con el token como Bearer', async () => {
  const f = await servidorFalso(url => (url.endsWith('/leads/complex') ? [200, [{ id: 777, contact_id: 1, company_id: 2, merged: false }]] : [200, { _embedded: { notes: [{ id: 1 }] } }]));
  try {
    const r = await crearKommo(ENV, { ...silencio, base: f.base }).enviar(leadFalso());
    assert.deepEqual(r, { enviado: true, leadId: 777, status: 200 });
    assert.equal(f.llamadas.length, 2);
    assert.equal(f.llamadas[0].url, '/api/v4/leads/complex');
    assert.equal(f.llamadas[0].auth, 'Bearer token-falso');
    assert.equal(f.llamadas[1].url, '/api/v4/leads/notes');
    assert.deepEqual(f.llamadas[1].cuerpo, [{ entity_id: 777, note_type: 'common', params: { text: 'Tipo: Cotización\nSeguro: Flotas' } }]);
  } finally { f.srv.close(); }
});

test('si Kommo rechaza, no lanza, no manda nota y el log no lleva datos personales', async () => {
  const f = await servidorFalso(() => [400, { title: 'Bad Request', 'validation-errors': [] }]);
  const errores = [];
  try {
    const r = await crearKommo(ENV, { log: () => {}, logError: m => errores.push(m), base: f.base }).enviar(leadFalso());
    assert.equal(r.enviado, false);
    assert.equal(r.status, 400);
    assert.equal(f.llamadas.length, 1);
    assert.ok(errores.every(m => !m.includes('Cliente') && !m.includes('6000')));
  } finally { f.srv.close(); }
});

test('si Kommo no responde a tiempo, devuelve timeout', async () => {
  const srv = http.createServer(() => {});
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    const r = await crearKommo(ENV, { ...silencio, plazoMs: 100, base: `http://127.0.0.1:${srv.address().port}/api/v4` }).enviar(leadFalso());
    assert.deepEqual(r, { enviado: false, status: 'timeout' });
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('KOMMO_URL_PRUEBA solo vale para un Kommo falso en esta máquina', async () => {
  const f = await servidorFalso(() => [200, [{ id: 9 }]]);
  try {
    const url = f.base.replace('/api/v4', '');
    const r = await crearKommo({ ...ENV, KOMMO_URL_PRUEBA: url }, silencio).enviar(leadFalso({ nota: '' }));
    assert.deepEqual(r, { enviado: true, leadId: 9, status: 200 });
    assert.equal(f.llamadas.length, 1);
  } finally { f.srv.close(); }
  // Cualquier otra URL se ignora: el token solo viaja a {subdominio}.kommo.com.
  for (const otra of ['https://otro.example.com', 'http://10.0.0.5:8080', 'http://127.0.0.1.example.com:80', 'http://localhost:3000/x']) {
    assert.equal(baseKommo({ ...ENV, KOMMO_URL_PRUEBA: otra }), 'https://prueba.kommo.com/api/v4', otra);
  }
  assert.equal(baseKommo(ENV), 'https://prueba.kommo.com/api/v4');
});
