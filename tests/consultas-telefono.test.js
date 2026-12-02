// Consultas y reclamos: el WhatsApp es obligatorio y debe ser un celular chileno (mismo criterio que el motor de leads).
// Levanta server.js en un puerto libre, sin enviar correo ni llamar al motor (MAIL_DRY_RUN, MOTOR_LEADS_DRY_RUN).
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

let proceso, base;
test.before(async () => {
  const puerto = await puertoLibre();
  base = `http://127.0.0.1:${puerto}`;
  const env = { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', MOTOR_LEADS_DRY_RUN: '1' };
  proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });

const consulta = extra => ({ tipo: 'consulta', nombre: 'Prueba Automática', correo: 'prueba@example.com', mensaje: 'Consulta de prueba.', ...extra });
const enviar = async cuerpo => {
  const r = await fetch(base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  return { status: r.status, body: await r.json() };
};

test('consulta sin teléfono: 400 y marca el campo telefono', async () => {
  const r = await enviar(consulta({}));
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, ['telefono']);
});

test('consulta con teléfono que no es celular (fijo o incompleto): 400', async () => {
  for (const telefono of ['2 2345 6789', '+56 9 1234 567']) {
    const r = await enviar(consulta({ telefono }));
    assert.equal(r.status, 400, telefono);
    assert.deepEqual(r.body.fields, ['telefono'], telefono);
  }
});

test('consulta con celular válido (con o sin +56): 200', async () => {
  for (const telefono of ['+56 9 1234 5678', '912345678']) {
    const r = await enviar(consulta({ telefono }));
    assert.equal(r.status, 200, telefono);
    assert.equal(r.body.success, true, telefono);
  }
});
