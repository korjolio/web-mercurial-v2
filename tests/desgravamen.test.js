// Desgravamen (21-12-2026): tramo de edad y plazo del crédito, y casos fuera de alcance que se reciben igual (Kommo con
// la etiqueta «fuera-de-alcance»), sin contarse como Lead. server.js corre en simulación (MAIL_DRY_RUN, KOMMO_DRY_RUN).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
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
  proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.stdout.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });

const BASE = {
  tipo: 'desgravamen', nombre: 'Prueba Automática', telefono: '+56 9 1234 5678', situacion: 'Compra con crédito hipotecario nuevo',
  rechazo: 'Sí, me lo rechazaron', banco: 'Santander', capital: 'Desde UF 2.000', edad: '18 a 55 años', plazo_credito: '20 años'
};
let ipN = 0;
const enviar = async cambios => {
  log = '';
  const r = await fetch(base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.8.0.${++ipN}` }, body: JSON.stringify({ ...BASE, ...cambios }) });
  return { status: r.status, body: await r.json(), log };
};

test('dentro de alcance: edad y plazo llegan en la nota, sin la etiqueta', async () => {
  const r = await enviar({});
  assert.deepEqual([r.status, r.body], [200, { success: true }]);
  assert.match(r.log, /Tramo de edad: 18 a 55 años/);
  assert.match(r.log, /Plazo del crédito: 20 años/);
  assert.doesNotMatch(r.log, /fuera-de-alcance|Fuera de alcance|fuera de alcance/);
});

test('rangos de edad y plazo', async () => {
  const casos = [
    ['18 a 55 años', '30 años', false], ['56 a 60 años', '25 años', false], ['56 a 60 años', '30 años', true],
    ['61 a 70 años', '20 años', false], ['61 a 70 años', '25 años', true], ['61 a 70 años', '30 años', true],
    ['71 años o más', '10 años', true], ['61 a 70 años', 'Otro plazo', false], ['61 a 70 años', 'No lo sé, necesito orientación', false]
  ];
  for (const [edad, plazo_credito, fuera] of casos) {
    const r = await enviar({ edad, plazo_credito });
    assert.equal(r.status, 200);
    assert.equal(r.body.fuera_de_alcance === true, fuera, `${edad} / ${plazo_credito}`);
    assert.equal(/"name": "fuera-de-alcance"/.test(r.log), fuera, `${edad} / ${plazo_credito}`);
    assert.equal(/\(revisión humana\)/.test(r.log), /^(Otro|No lo sé)/.test(plazo_credito), plazo_credito);
  }
});

test('los casos que antes respondían 422 ahora llegan a Kommo y al correo, marcados y con el motivo', async () => {
  const casos = [
    [{ situacion: 'Cobrar o reclamar un seguro' }, 'no es compra ni refinanciamiento'],
    [{ rechazo: 'Todavía no lo solicito' }, 'sin rechazo previo'],
    [{ banco: 'Otro' }, 'banco no indicado'],
    [{ capital: 'Menos de UF 2.000' }, 'crédito menor a UF 2.000']
  ];
  for (const [cambios, motivo] of casos) {
    const r = await enviar({ ...cambios, meta_event_id: 'prueba-automatica-0001' });
    assert.deepEqual([r.status, r.body], [200, { success: true, fuera_de_alcance: true }], motivo);
    assert.match(r.log, /\[Kommo\] DRY RUN/);
    assert.match(r.log, /"name": "fuera-de-alcance"/);
    assert.ok(r.log.includes(`Fuera de alcance: ${motivo}`), motivo);
    assert.match(r.log, /\[Correo DRY-RUN\].*\(fuera de alcance\)/);
  }
});

test('edad o plazo fuera de lista → 400; sin los campos (página abierta de antes) → se recibe', async () => {
  for (const campo of ['edad', 'plazo_credito']) {
    for (const malo of ['', 'inventado']) {
      const r = await enviar({ [campo]: malo });
      assert.equal(r.status, 400);
      assert.deepEqual(r.body.fields, [campo]);
    }
  }
  const r = await enviar({ edad: undefined, plazo_credito: undefined });
  assert.equal(r.status, 200);
  assert.match(r.log, /Tramo de edad: no indicado/);
});

test('/wa/desgravamen (formulario de Meta) conserva DH-META y no afirma un rechazo', async () => {
  const r = await fetch(base + '/wa/desgravamen', { redirect: 'manual' });
  const u = new URL(r.headers.get('location'));
  assert.equal(u.origin + u.pathname, 'https://wa.me/56934364934');
  assert.match(u.searchParams.get('text'), /\(ref: DH-META\)$/);
  assert.doesNotMatch(u.searchParams.get('text'), /rechaz/);
});

test('la página ofrece las mismas opciones que valida el servidor y no afirma un rechazo por WhatsApp', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'desgravamen.html'), 'utf8');
  const servidor = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  const lista = nombre => JSON.parse(servidor.match(new RegExp(`const ${nombre} = (\\[.*?\\]);`))[1].replace(/'/g, '"'));
  const opciones = id => [...html.match(new RegExp(`<select[^>]*id="${id}".*?</select>`, 's'))[0].matchAll(/<option>(.*?)<\/option>/g)].map(m => m[1]);
  assert.deepEqual(opciones('d-edad'), lista('EDADES_DESGRAVAMEN'));
  assert.deepEqual(opciones('d-plazo'), lista('PLAZOS_DESGRAVAMEN'));
  assert.doesNotMatch(html, /me(%20| )rechazaron(%20| )el(%20| )seguro/);
  assert.doesNotMatch(html, /href = '\/wa\/desgravamen'/);
  // Sin plazo de respuesta (Pepa, 21-12-2026: «quita el plazo»).
  assert.doesNotMatch(html, /lo antes posible|horas hábiles|el mismo día|de inmediato/i);
});

test('la página dice que es únicamente para hipotecarios rechazados en los bancos de la lista', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'desgravamen.html'), 'utf8');
  const hero = html.slice(html.indexOf('<p class="sub">'), html.indexOf('</p>', html.indexOf('<p class="sub">')));
  assert.match(hero, /únicamente para créditos hipotecarios con el desgravamen rechazado/);
  for (const banco of ['Santander', 'Banco de Chile', 'Itaú', 'BancoEstado', 'Banco Internacional', 'Consorcio']) assert.ok(hero.includes(banco), banco);
  assert.match(html, /Banco donde te rechazaron el seguro/);
  assert.doesNotMatch(html, /Banco donde quedará|en tu mismo banco o en otro/);
});

test('pide el RUT: obligatorio en la página, llega con formato, y sin el campo (pestaña antigua) no se pierde el lead', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'desgravamen.html'), 'utf8');
  assert.match(html, /name="rut"[^>]* required [^>]*data-tipo="rut"/);
  const r = await enviar({ rut: '123456785' });
  assert.equal(r.status, 200);
  assert.match(log, /RUT: 12\.345\.678-5/);
  assert.deepEqual((await enviar({ rut: '12.345.678-9' })).body.fields, ['rut']);
  assert.equal((await enviar({})).status, 200);
});
