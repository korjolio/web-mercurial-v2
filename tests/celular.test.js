// Todos los formularios de /api/contacto exigen celular chileno (QA 15-12-2026, A3): 9 dígitos que parten con 9, con o
// sin +56, porque la respuesta va por WhatsApp.
// También: la marca DH-META de desgravamen llega a Kommo (M5). server.js corre en simulación (MAIL_DRY_RUN, KOMMO_DRY_RUN).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

let proceso, base, log = '';
test.before(async () => {
  const puerto = await puertoLibre();
  base = `http://127.0.0.1:${puerto}`;
  const env = { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' };
  proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.stdout.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });

let ipN = 0;
const enviar = async cuerpo => {
  const r = await fetch(base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.7.0.${++ipN}` }, body: JSON.stringify(cuerpo) });
  return { status: r.status, body: await r.json() };
};
const FORMULARIOS = {
  barra: { tipo: 'cotizacion', seguro: 'Flotas', empresa: 'Prueba SpA' },
  carga: { tipo: 'carga', empresa: 'Prueba SpA', nombre: 'Prueba Automática', operacion: 'Importo', embarques: '1 a 5', valor: 'Hasta US$20.000', asegura_hoy: 'No aseguro' },
  auto: { tipo: 'auto', nombre: 'Prueba Automática', rut: '11.111.111-1', comuna: 'Providencia', correo: 'prueba@example.com', patente: 'ABCD12' },
  desgravamen: { tipo: 'desgravamen', nombre: 'Prueba Automática', situacion: 'Compra con crédito hipotecario nuevo', rechazo: 'Sí, me lo rechazaron', banco: 'Santander', capital: 'Desde UF 2.000', edad: '18 a 55 años', plazo_credito: '20 años' },
  consulta: { tipo: 'consulta', nombre: 'Prueba Automática', correo: 'prueba@example.com', mensaje: 'Consulta de prueba.' }
};

for (const [nombre, cuerpo] of Object.entries(FORMULARIOS)) {
  test(`${nombre}: un fijo o un número incompleto → 400 en telefono`, async () => {
    for (const telefono of ['22 345 6789', '+56 2 2345 6789', '9 1234 567']) {
      const r = await enviar({ ...cuerpo, telefono });
      assert.equal(r.status, 400, telefono);
      assert.ok(r.body.fields.includes('telefono'), telefono);
    }
  });
  test(`${nombre}: celular con o sin +56 → 200`, async () => {
    for (const telefono of ['+56 9 1234 5678', '912345678', '56912345678']) {
      const r = await enviar({ ...cuerpo, telefono });
      assert.equal(r.status, 200, `${telefono} ${JSON.stringify(r.body)}`);
    }
  });
}

test('certificado: un fijo → 400 en telefono', async () => {
  const r = await enviar({ tipo: 'certificado', empresa: 'Prueba SpA', nombre: 'Prueba', telefono: '22 345 6789', correo: 'prueba@example.com', operacion: 'Importación', valor_mercaderia: '10000', medio: 'Marítimo', embalaje: 'Otro', transbordo: 'No', mercaderia: 'Textiles' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, ['telefono']);
});

test('desgravamen con ?ref=DH-META: la marca llega a Kommo (etiqueta y nota)', async () => {
  log = '';
  const r = await enviar({ ...FORMULARIOS.desgravamen, telefono: '+56 9 1234 5678', ref: 'DH-META' });
  assert.equal(r.status, 200);
  assert.match(log, /"name": "dh-meta"/);
  assert.match(log, /anuncio de Meta, formulario V2 \(ref: DH-META\)/);
});

test('desgravamen con otra ref: no se marca', async () => {
  log = '';
  const r = await enviar({ ...FORMULARIOS.desgravamen, telefono: '+56 9 1234 5678', ref: 'OTRA' });
  assert.equal(r.status, 200);
  assert.match(log, /\[Kommo\] DRY RUN/);
  assert.doesNotMatch(log, /DH-META|dh-meta|"ref"/);
});
