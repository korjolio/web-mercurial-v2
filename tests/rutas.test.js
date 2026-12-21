// Rutas y detalles del servidor (QA 15-12-2026, lote 3): mayúsculas y barra final → 301 (B12), apple-touch-icon (B13),
// 404 con GTM (B13), reclamos a contacto@ por defecto (B3) y mensajes de error con solo la causa (B1).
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
const levantar = async env => {
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.log = ''; proceso.stdout.on('data', d => { proceso.log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return { base, proceso }; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
};

let sim, sinCorreo;
test.before(async () => {
  sim = await levantar({ MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' });
  sinCorreo = await levantar({});
});
test.after(() => { for (const s of [sim, sinCorreo]) if (s) s.proceso.kill(); });

test('mayúsculas y barra final redirigen 301 a la ruta en minúsculas, conservando la query', async () => {
  const casos = { '/terminos/': '/terminos', '/Consultas-y-Reclamos': '/consultas-y-reclamos', '/SEGUROS/Flotas/?utm_source=qa&gclid=x': '/seguros/flotas?utm_source=qa&gclid=x' };
  for (const [desde, hacia] of Object.entries(casos)) {
    const r = await fetch(sim.base + desde, { redirect: 'manual' });
    assert.equal(r.status, 301, desde);
    assert.equal(r.headers.get('location'), hacia, desde);
  }
});

test('las rutas correctas, los archivos y la API no se redirigen', async () => {
  for (const ruta of ['/', '/terminos', '/seguros/flotas', '/src/img/logo/favicon.svg', '/apple-touch-icon.png']) {
    const r = await fetch(sim.base + ruta, { redirect: 'manual' });
    assert.equal(r.status, 200, ruta);
  }
  const r = await fetch(sim.base + '/API/Contacto', { method: 'POST', redirect: 'manual' });
  assert.notEqual(r.status, 301);
});

test('ai.txt (retirado) redirige 301 a llms.txt', async () => {
  const r = await fetch(sim.base + '/ai.txt', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/llms.txt');
  assert.equal((await fetch(sim.base + '/llms.txt')).status, 200);
});

test('la 404 responde 404 y carga consent.js y GTM', async () => {
  const r = await fetch(sim.base + '/no-existe', { headers: { accept: 'text/html' } });
  assert.equal(r.status, 404);
  const html = await r.text();
  assert.match(html, /consent\.js/);
  assert.match(html, /GTM-K4SL5KSF/);
  assert.ok(html.indexOf('consent.js') < html.indexOf('GTM-K4SL5KSF'), 'consent.js va antes de GTM');
});

test('sin MAIL_TO_RECLAMOS, el reclamo va a contacto@mercurial.cl', async () => {
  const r = await fetch(sim.base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.6.0.1' },
    body: JSON.stringify({ tipo: 'reclamo', nombre: 'Prueba Automática', correo: 'prueba@example.com', telefono: '+56 9 1234 5678', mensaje: 'Reclamo de prueba.' }) });
  assert.equal(r.status, 200);
  for (let i = 0; i < 20 && !sim.proceso.log.includes('Reclamo'); i++) await new Promise(ok => setTimeout(ok, 50));
  assert.match(sim.proceso.log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[Web\] Reclamo/);
});

test('sin SMTP, el 503 trae solo la causa (la página agrega el enlace a WhatsApp)', async () => {
  const r = await fetch(sinCorreo.base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 503);
  const j = await r.json();
  assert.equal(j.message, 'El formulario no está disponible en este momento.');
});
