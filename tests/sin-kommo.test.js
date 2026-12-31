// Sin Kommo (31-12-2026): los formularios llegan por correo y al ARM. Si el correo falla y el ARM lo recibió, el visitante
// lo ve recibido; si fallan los dos, ve el error. Los pasos de incendio van al ARM aunque no haya lead de Kommo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const escuchar = s => new Promise(ok => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
async function levantar(t, extra) {
  const e = { arm: [], correos: '', estadoArm: 200 };
  const falso = http.createServer((req, res) => {
    let c = ''; req.on('data', d => { c += d; }); req.on('end', () => { e.arm.push(JSON.parse(c)); res.writeHead(e.estadoArm); res.end('{}'); });
  });
  const puertoArm = await escuchar(falso);
  const s = net.createServer(), puerto = await escuchar(s); await new Promise(r => s.close(r));
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto),
    ARM_FORMULARIO_URL: `http://127.0.0.1:${puertoArm}/api/arm/formulario`, ARM_FORMULARIO_TOKEN: 'clave', ...extra } });
  p.stdout.on('data', d => { e.correos += d; }); p.stderr.on('data', () => {});
  t.after(() => { p.kill(); falso.closeAllConnections(); falso.close(); });
  const base = `http://127.0.0.1:${puerto}`;
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/robots.txt'); break; } catch (_) { await new Promise(r => setTimeout(r, 100)); } }
  e.mandar = async (ruta, cuerpo, h = {}) => {
    const r = await fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(cuerpo) });
    return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], body: await r.json() };
  };
  return e;
}
// Un SMTP que rechaza la conexión.
const SIN_CORREO = { SMTP_USER: 'x', SMTP_PASS: 'x', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' };
const flotas = { tipo: 'cotizacion', seguro: 'Flotas', empresa: 'Prueba SpA', rut: '76.826.322-1', nombre: 'Eva Prueba', telefono: '+56 9 5550 0199' };
const p1 = { contact: { firstName: 'Eva', lastName: 'Prueba', email: 'eva@example.com', phone: '+56 9 5550 0199' }, company: 'Prueba SpA', holder: { personType: 'juridica', rut: '76.826.322-1', businessName: 'Prueba SpA' } };
const p2 = { location: { locationType: 'Urbano', address: 'Calle 1', comuna: 'Providencia', region: 'Metropolitana de Santiago' },
  building: { wallMaterial: 'Concreto', roofMaterial: 'Concreto', buildingAge: 'Hasta 15 años', floors: 1, activity: 'Otra / no la encuentro', activityOther: 'Prueba', nearSea: false, nearRiver: false } };
const p3 = { amounts: { contents: 15000, liability: 500, glass: 50, accidentalDeath: 250 } };

test('sin Kommo: correo sin marca de respaldo, y los pasos de incendio llegan al ARM', async t => {
  const e = await levantar(t, { MAIL_DRY_RUN: '1' });
  assert.equal((await e.mandar('/api/contacto', { ...flotas, envio_id: 'envio-00001' })).status, 200);
  assert.match(e.correos, /\[Web\]/);
  assert.doesNotMatch(e.correos, /RESPALDO|Kommo/);
  const envio_id = 'envio-00002';
  const a = await e.mandar('/api/cotizaciones/incendio/paso', { paso: 1, envio_id, ...p1 });
  assert.equal(a.status, 200);
  await e.mandar('/api/cotizaciones/incendio/paso', { paso: 2, envio_id, ...p2 }, { cookie: a.cookie });
  await e.mandar('/api/cotizaciones/incendio/paso', { paso: 3, envio_id, ...p3 }, { cookie: a.cookie });
  for (let i = 0; i < 40 && e.arm.length < 4; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(e.arm.length, 4);
  const ultimo = JSON.stringify(e.arm[3]);
  assert.match(ultimo, /Calle 1/); assert.match(ultimo, /15\.?000/);
});

test('sin Kommo y sin correo: basta con el ARM; si tampoco lo recibe, el visitante ve el error', async t => {
  const e = await levantar(t, SIN_CORREO);
  assert.equal((await e.mandar('/api/contacto', { ...flotas, envio_id: 'envio-00003' })).status, 200);
  assert.equal((await e.mandar('/api/cotizaciones/incendio/paso', { paso: 1, envio_id: 'envio-00004', ...p1 })).status, 200);
  const todo = { product: 'pyme', ...p1, ...p2, ...p3, extras: {}, security: {}, tracking: {} };
  assert.equal((await e.mandar('/api/cotizaciones/pyme', todo, { 'Idempotency-Key': 'envio-00005' })).status, 200);
  assert.deepEqual(e.arm.map(x => x.envioId), ['envio-00003', 'envio-00004', 'envio-00005']);
  // Los reclamos no van al ARM: sin correo, el error se ve.
  assert.equal((await e.mandar('/api/contacto', { tipo: 'reclamo', nombre: 'Eva', correo: 'eva@example.com', telefono: '955500199', mensaje: 'Un reclamo' })).status, 502);
  e.estadoArm = 401;
  assert.equal((await e.mandar('/api/contacto', { ...flotas, envio_id: 'envio-00006' })).status, 502);
  assert.equal((await e.mandar('/api/cotizaciones/incendio/paso', { paso: 1, envio_id: 'envio-00007', ...p1 })).status, 502);
});
