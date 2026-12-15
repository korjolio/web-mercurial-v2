// /api/contacto: el límite de 5 envíos por IP cada 10 minutos cuenta solo los envíos válidos (QA 15-12-2026, A2).
// Antes, 5 envíos con error (400) dejaban fuera el 6.º envío correcto.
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

const auto = patente => ({ tipo: 'auto', nombre: 'Prueba Automática', rut: '11.111.111-1', comuna: 'Providencia', telefono: '+56 9 1234 5678', correo: 'prueba@example.com', patente });
const enviar = (cuerpo, ip) => fetch(base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(cuerpo) }).then(r => r.status);

test('5 envíos con error no gastan el cupo: el 6.º válido pasa', async () => {
  const ip = '10.8.0.1';
  for (let i = 0; i < 5; i++) assert.equal(await enviar(auto('XX'), ip), 400);
  assert.equal(await enviar(auto('ABCD12'), ip), 200);
});

test('el límite sigue frenando el 6.º envío válido seguido', async () => {
  const ip = '10.8.0.2';
  for (let i = 0; i < 5; i++) assert.equal(await enviar(auto('ABCD12'), ip), 200);
  assert.equal(await enviar(auto('ABCD12'), ip), 429);
});
