// /siniestros (21-12-2026): página, ruta, validación y destino del aviso. Levanta server.js con un Kommo falso local y
// el correo en simulación: no sale nada a internet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const HTML = leer('siniestros.html');
const paginas = fs.readdirSync(raiz).filter(f => f.endsWith('.html'));

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const levantar = async env => {
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const proceso = spawn(process.execPath, [path.join(raiz, 'server.js')], {
    env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.log = '';
  proceso.stdout.on('data', d => { proceso.log += d; });
  proceso.stderr.on('data', d => { proceso.log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return { base, proceso }; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó: ' + proceso.log);
};

let kommo, recibidos = [], comun, propio, conEtapa, caido;
test.before(async () => {
  kommo = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', d => { cuerpo += d; });
    req.on('end', () => {
      if (req.method === 'POST') recibidos.push({ ruta: req.url, cuerpo: JSON.parse(cuerpo) });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url.includes('/complex') ? [{ id: 77 }] : { _embedded: { custom_fields: [] } }));
    });
  });
  await new Promise(ok => kommo.listen(0, '127.0.0.1', ok));
  const conKommo = { KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'x', KOMMO_URL_PRUEBA: `http://127.0.0.1:${kommo.address().port}`, KOMMO_PIPELINE_ID: '10', KOMMO_STATUS_ID: '11' };
  comun = await levantar(conKommo);
  propio = await levantar({ ...conKommo, KOMMO_PIPELINE_SINIESTROS: '20', MAIL_TO_SINIESTROS: 'siniestros@example.com' });
  conEtapa = await levantar({ ...conKommo, KOMMO_PIPELINE_SINIESTROS: '20', KOMMO_STATUS_SINIESTROS: '21' });
  caido = await levantar({ ...conKommo, KOMMO_URL_PRUEBA: `http://127.0.0.1:${await puertoLibre()}` });
});
test.after(() => { for (const s of [comun, propio, conEtapa, caido]) if (s) s.proceso.kill(); if (kommo) kommo.close(); });

const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const aviso = extra => ({ tipo: 'siniestro', heridos: 'No', seguro: 'Vehículo o flota', que_paso: 'Choque por alcance a las 10.', lugar: 'Ruta 68, Curacaví',
  fecha: hoy(), identificador: 'ABCD12', nombre: 'Prueba Automática', telefono: '+56 9 1234 5678', ...extra });
let ip = 0;
const enviar = async (s, cuerpo) => {
  const r = await fetch(s.base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.0.${++ip}` }, body: JSON.stringify(cuerpo) });
  return { status: r.status, body: await r.json() };
};
const leads = () => recibidos.filter(r => r.ruta.includes('/leads/complex')).map(r => r.cuerpo[0]);

test('la ruta limpia responde, y /siniestro y /siniestros.html redirigen con la query', async () => {
  assert.equal((await fetch(comun.base + '/siniestros')).status, 200);
  for (const desde of ['/siniestro?a=1', '/siniestros.html?a=1']) {
    const r = await fetch(comun.base + desde, { redirect: 'manual' });
    assert.equal(r.status, 301, desde);
    assert.equal(r.headers.get('location'), '/siniestros?a=1', desde);
  }
  assert.match(leer('sitemap.xml'), /<loc>https:\/\/mercurial\.cl\/siniestros<\/loc>/);
});

test('el aviso llega a Kommo con etiqueta propia y siempre sale el correo', async () => {
  recibidos = [];
  const r = await enviar(comun, aviso({ heridos: 'Sí' }));
  assert.deepEqual(r, { status: 200, body: { success: true } });
  const [lead] = leads();
  assert.equal(lead.name, 'SINIESTRO con personas heridas · Vehículo o flota · Prueba Automática');
  assert.deepEqual(lead._embedded.tags.map(t => t.name), ['web', 'siniestro', 'siniestro-vehiculo']);
  assert.equal(lead.pipeline_id, 10);
  const nota = recibidos.find(x => x.ruta.includes('/notes')).cuerpo[0].params.text;
  for (const t of ['¿Hubo personas heridas?: Sí', 'Dónde: Ruta 68, Curacaví', 'Patente o número de póliza: ABCD12', 'Choque por alcance a las 10.', 'falta confirmar si el cliente ya denunció']) assert.ok(nota.includes(t), t);
  assert.match(comun.proceso.log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[Web\] SINIESTRO con personas heridas .* · ya está en Kommo/);
});

test('con KOMMO_PIPELINE_SINIESTROS y MAIL_TO_SINIESTROS va a su propio embudo y casilla; las consultas no cambian', async () => {
  recibidos = [];
  await enviar(propio, aviso({}));
  await enviar(propio, { tipo: 'consulta', nombre: 'Prueba', correo: 'prueba@example.com', telefono: '912345678', mensaje: 'Hola' });
  const [siniestro, consulta] = leads();
  assert.equal(siniestro.pipeline_id, 20);
  assert.equal(siniestro.status_id, undefined);
  assert.deepEqual([consulta.pipeline_id, consulta.status_id], [10, 11]);
  assert.match(propio.proceso.log, /→ siniestros@example\.com · \[Web\] SINIESTRO/);
});

test('con KOMMO_STATUS_SINIESTROS entra además a la etapa elegida', async () => {
  recibidos = [];
  await enviar(conEtapa, aviso({}));
  await enviar(conEtapa, { tipo: 'consulta', nombre: 'Prueba', correo: 'prueba@example.com', telefono: '912345678', mensaje: 'Hola' });
  assert.deepEqual(leads().map(l => [l.pipeline_id, l.status_id]), [[20, 21], [10, 11]]);
});

test('si Kommo no responde, el aviso sale igual por correo, marcado como respaldo', async () => {
  const r = await enviar(caido, aviso({}));
  assert.equal(r.status, 200);
  assert.match(caido.proceso.log, /→ contacto@mercurial\.cl · \[RESPALDO: no llegó a Kommo\] \[Web\] SINIESTRO/);
});

test('valida cada campo; la patente o póliza es opcional', async () => {
  const casos = { heridos: '', seguro: 'toString', que_paso: ' ', lugar: '', fecha: '2999-01-01', nombre: '', telefono: '2 2345 6789', identificador: 'x'.repeat(61) };
  for (const [campo, valor] of Object.entries(casos)) {
    const r = await enviar(comun, aviso({ [campo]: valor }));
    assert.equal(r.status, 400, campo);
    assert.deepEqual(r.body.fields, [campo]);
  }
  assert.deepEqual((await enviar(comun, aviso({ fecha: '2026-02-30' }))).body.fields, ['fecha']);
  assert.equal((await enviar(comun, aviso({ identificador: '' }))).status, 200);
});

test('las opciones de la página son las que acepta el servidor', async () => {
  const lista = [...HTML.split('id="s-seguro"')[1].split('</select>')[0].matchAll(/<option>([^<]+)<\/option>/g)].map(m => m[1]);
  assert.equal(lista.length, 6);
  for (const seguro of lista) assert.equal((await enviar(comun, aviso({ seguro }))).status, 200, seguro);
  for (const [, v] of HTML.matchAll(/data-siniestro="([^"]+)"/g)) assert.ok(lista.includes(v), v);
});

test('un siniestro no es un lead: sin píxeles de anuncios ni conversión', () => {
  assert.doesNotMatch(HTML, /src="\/src\/js\/(meta|openai)\.js/);
  const sitio = leer('src/js/sitio.js');
  assert.match(sitio, /midoMeta = datos\.tipo !== 'reclamo' && datos\.tipo !== 'siniestro'/);
  assert.match(sitio, /datos\.tipo === 'siniestro' \? 'siniestro_enviado'/);
});

test('es para después del siniestro (sin números de emergencia), y dice dos veces que el aviso no reemplaza la denuncia', () => {
  const main = HTML.split('<main')[1].split('</main>')[0];
  assert.doesNotMatch(main, /tel:13[123]\b|llama(r)? al 13[123]/i);
  assert.equal(main.match(/no reemplaza la denuncia/g).length, 2);
  assert.ok(main.indexOf('<details') < main.indexOf('<form'));
});

test('todas las páginas enlazan a /siniestros en la franja y en el menú del celular', () => {
  for (const f of paginas) {
    const html = leer(f);
    assert.match(html, /<div class="der"><a href="\/siniestros"/, f);
    assert.match(html.split('id="panel-movil"')[1].split('</nav>')[0], /href="\/siniestros"/, f);
  }
  assert.match(leer('consultas.html'), /class="a-siniestro" href="\/siniestros"/);
});
