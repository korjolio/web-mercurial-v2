// Seguro de responsabilidad civil (página nueva) y formulario pyme → incendio (15-12-2026).
// Todo contra server.js local en simulación (MAIL_DRY_RUN / KOMMO_DRY_RUN) o con un Kommo falso: no sale nada afuera.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const levantar = async env => {
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.log = '';
  proceso.stdout.on('data', d => { proceso.log += d; });
  proceso.stderr.on('data', d => { proceso.log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return { base, proceso }; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
};
const esperarLog = async (srv, re) => {
  for (let i = 0; i < 40 && !re.test(srv.proceso.log); i++) await new Promise(ok => setTimeout(ok, 50));
  return srv.proceso.log;
};
let ip = 0;
const enviar = (srv, cuerpo) => fetch(srv.base + '/api/contacto', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.0.${++ip}` }, body: JSON.stringify(cuerpo)
});
const leadRc = extra => ({
  tipo: 'cotizacion', seguro: 'Responsabilidad civil', empresa: 'Constructora Prueba SpA', telefono: '+56 9 1234 5678',
  pagina: 'https://mercurial.cl/seguros/responsabilidad-civil',
  atribucion: {
    ultimo: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'rc-dic', gclid: 'Cj0KCQiAprueba123', t: Date.now() - 60000, llegada: 'https://mercurial.cl/seguros/responsabilidad-civil' },
    primero: { utm_source: 'facebook', utm_medium: 'social', fbclid: 'IwAR0prueba12345', t: Date.now() - 3600000 }
  },
  ...extra
});

// Kommo falso que rechaza el lead (400), para ver el correo de respaldo.
let kommoFalso, recibidosKommo = [];
let sim, conKommo400;
test.before(async () => {
  sim = await levantar({ MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' });
  const puerto = await puertoLibre();
  kommoFalso = http.createServer((req, res) => {
    let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); } // campos del lead: ninguno
      recibidosKommo.push({ url: req.url, cuerpo: JSON.parse(b || '{}') });
      res.writeHead(400, { 'content-type': 'application/problem+json' });
      res.end(JSON.stringify({ title: 'Bad Request', status: 400 }));
    });
  }).listen(puerto, '127.0.0.1');
  conKommo400 = await levantar({ MAIL_DRY_RUN: '1', KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'prueba', KOMMO_URL_PRUEBA: `http://127.0.0.1:${puerto}` });
});
test.after(() => {
  for (const s of [sim, conKommo400]) if (s) s.proceso.kill();
  if (kommoFalso) kommoFalso.close();
});

test('la página de responsabilidad civil responde 200, es indexable y trae su Service, migas y FAQ', async () => {
  const r = await fetch(sim.base + '/seguros/responsabilidad-civil');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/mercurial\.cl\/seguros\/responsabilidad-civil">/);
  assert.match(html, /<h1 id="titular">Seguro de responsabilidad civil/);
  for (const t of ['Responsabilidad civil general', 'Responsabilidad civil profesional', 'Responsabilidad civil de productos', 'Responsabilidad civil patronal', 'Daños a terceros', 'Defensa judicial', 'Para quién es', 'Preguntas <b>frecuentes</b>']) {
    assert.ok(html.includes(t), `falta «${t}»`);
  }
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const tipos = ld['@graph'].map(n => n['@type']);
  assert.deepEqual(tipos, ['InsuranceAgency', 'Service', 'BreadcrumbList', 'FAQPage']);
  const servicio = ld['@graph'][1];
  assert.equal(servicio.url, 'https://mercurial.cl/seguros/responsabilidad-civil');
  assert.equal(servicio.serviceType, 'Seguro de responsabilidad civil');
  assert.equal(ld['@graph'][3].mainEntity.length, (html.match(/<details class="pregunta">/g) || []).length, 'FAQ visible = FAQ del schema');
  // Formulario por pasos con el seguro fijado (tests/cotizar-pasos.test.js); se envía por el mismo camino que las barras.
  assert.match(html, /<form [^>]*data-envio="cotizacion" data-pasos[^>]*>\s*<input type="hidden" name="seguro" value="Responsabilidad civil">/);
  assert.match(html, /name="telefono"[^>]*required data-tipo="tel"/);
  assert.match(html, /name="sitio_web"/, 'campo trampa');
  // Créditos de la foto (obligatorios) y la foto existe
  assert.match(html, /Jorge Láscar<\/a> \(CC BY 2\.0\)/);
  for (const f of ['santiago-calle-640.avif', 'santiago-calle-1024.webp', 'santiago-calle-1024.jpg', 'santiago-calle-1600.avif']) {
    assert.ok(fs.existsSync(path.join(RAIZ, 'src/img/fotos', f)), f);
  }
});

test('el .html de responsabilidad civil redirige 301 a la ruta limpia, conservando la query', async () => {
  const r = await fetch(sim.base + '/seguro-responsabilidad-civil.html?utm_source=qa&gclid=Cj0prueba123', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/seguros/responsabilidad-civil?utm_source=qa&gclid=Cj0prueba123');
});

test('/cotizar-incendio responde 200 con textos de incendio y sin la fuente Inter', async () => {
  const r = await fetch(sim.base + '/cotizar-incendio');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<title>Cotiza tu seguro de incendio \| Mercurial Corredores de Seguros<\/title>/);
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/mercurial\.cl\/cotizar-incendio">/);
  assert.match(html, /<span class="cp-eyebrow">Seguro de incendio/);
  assert.match(html, /<h1 class="cp-title">[^<]*seguro de incendio/);
  // Nada visible dice «pyme» (solo quedan nombres internos: ids, archivos y catálogos).
  const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(visible, /pyme/i);
  assert.doesNotMatch(html, /family=Inter/, 'B7: una sola familia (Albert Sans)');
  assert.match(fs.readFileSync(path.join(RAIZ, 'styles.css'), 'utf8'), /--font-sans: 'Albert Sans'/);
  assert.match(html, /cotizar-pyme\.js\?v=14/);
  assert.match(html, /styles\.css\?v=3/);
});

test('/cotizar-pyme y /cotizar-pyme.html redirigen 301 a /cotizar-incendio, conservando UTM y gclid', async () => {
  const q = '?utm_source=meta&utm_medium=cpc&utm_campaign=pyme_dic&utm_content=v1&gclid=Cj0KCQiAprueba123&fbclid=IwAR0prueba';
  const casos = {
    ['/cotizar-pyme' + q]: '/cotizar-incendio' + q,
    ['/cotizar-pyme.html' + q]: '/cotizar-incendio' + q,
    '/cotizar-pyme': '/cotizar-incendio',
    '/cotizar-incendio.html?x=1': '/cotizar-incendio?x=1',
    '/Cotizar-Pyme?utm_source=qa': '/cotizar-pyme?utm_source=qa',
  };
  for (const [desde, hacia] of Object.entries(casos)) {
    const r = await fetch(sim.base + desde, { redirect: 'manual' });
    assert.equal(r.status, 301, desde);
    assert.equal(r.headers.get('location'), hacia, desde);
  }
  // Siguiendo las redirecciones, /Cotizar-Pyme termina en el formulario con la query intacta.
  const r = await fetch(sim.base + '/Cotizar-Pyme?utm_source=qa');
  assert.equal(r.status, 200);
  assert.equal(new URL(r.url).pathname + new URL(r.url).search, '/cotizar-incendio?utm_source=qa');
});

test('el endpoint del formulario de incendio sigue siendo /api/cotizaciones/pyme con product «pyme»', () => {
  const js = fs.readFileSync(path.join(RAIZ, 'src/js/cotizar-pyme.js'), 'utf8');
  assert.match(js, /fetch\('\/api\/cotizaciones\/pyme'/);
  assert.match(js, /product: 'pyme'/);
  // El evento de GTM no cambia de nombre (activador de la conversión)
  assert.match(js, /event: 'cotizacion_pyme_submit'/);
});

test('sitemap, llms.txt y ai.txt listan responsabilidad civil; nadie enlaza a /cotizar-pyme', () => {
  const sitemap = fs.readFileSync(path.join(RAIZ, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /<loc>https:\/\/mercurial\.cl\/seguros\/responsabilidad-civil<\/loc>/);
  assert.doesNotMatch(sitemap, /cotizar-(incendio|pyme)/, 'los formularios noindex no van al sitemap');
  // /cotizar-transporte sí es indexable (16-12-2026).
  assert.match(sitemap, /<loc>https:\/\/mercurial\.cl\/cotizar-transporte<\/loc>/);
  for (const f of ['llms.txt', 'ai.txt']) {
    const t = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.match(t, /https:\/\/mercurial\.cl\/seguros\/responsabilidad-civil/, f);
    assert.match(t, /https:\/\/mercurial\.cl\/cotizar-incendio/, f);
    assert.doesNotMatch(t, /cotizar-pyme/, f);
  }
  const paginas = fs.readdirSync(RAIZ).filter(f => f.endsWith('.html'));
  assert.ok(paginas.length >= 18);
  for (const f of paginas) {
    const html = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.doesNotMatch(html, /href="\/cotizar-pyme/, `${f} enlaza a /cotizar-pyme`);
    assert.match(html, /<li><a href="\/seguros\/responsabilidad-civil"( aria-current="page")?><svg class="ico" aria-hidden="true"><use href="#balanza"\/><\/svg><div><b>Responsabilidad civil<\/b>/, `${f}: menú`);
    assert.match(html, /<li><a href="\/seguros\/responsabilidad-civil"( aria-current="page")?><svg class="ico" aria-hidden="true"><use href="#balanza"\/><\/svg>Responsabilidad civil<\/a><\/li>/, `${f}: panel móvil`);
    assert.match(html, /<li><a href="\/seguros\/responsabilidad-civil"( aria-current="page")?>Responsabilidad civil<\/a><\/li>/, `${f}: pie`);
    assert.match(html, /<li><a href="\/cotizar-incendio"( aria-current="page")?>Cotizar seguro de incendio<\/a><\/li>/, `${f}: pie, formulario de incendio`);
    assert.match(html, /<symbol id="balanza"/, `${f}: ícono del menú`);
  }
  const portada = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  assert.match(portada, /<option value="Responsabilidad civil">Responsabilidad civil<\/option>/);
  assert.match(portada, /"name": "Seguro de responsabilidad civil", "url": "https:\/\/mercurial\.cl\/seguros\/responsabilidad-civil"/);
  assert.equal((portada.match(/<article class="tarjeta">/g) || []).length, 5);
});

test('el lead de responsabilidad civil se valida y llega a Kommo marcado (ramo, utm, gclid, fbclid)', async () => {
  const r = await enviar(sim, leadRc({ envio_id: 'rc-prueba-0001' }));
  assert.equal(r.status, 200);
  const log = await esperarLog(sim, /Cotización Responsabilidad civil/);
  const json = log.match(/\[Kommo\] DRY RUN, no se llama a Kommo\. Se mandaría:\n(\{[\s\S]*?\n\})/g).map(b => JSON.parse(b.slice(b.indexOf('{'))))
    .find(c => c.cuerpo[0].name.startsWith('Cotización Responsabilidad civil'));
  assert.ok(json, 'Kommo recibió el lead');
  const lead = json.cuerpo[0];
  assert.equal(lead.name, 'Cotización Responsabilidad civil · Constructora Prueba SpA');
  assert.deepEqual(lead._embedded.tags, [{ name: 'web' }, { name: 'responsabilidad-civil' }, { name: 'google' }]);
  assert.deepEqual(lead._embedded.companies, [{ name: 'Constructora Prueba SpA' }]);
  assert.equal(lead._embedded.contacts[0].name, 'Constructora Prueba SpA');
  assert.deepEqual(lead._embedded.contacts[0].custom_fields_values, [{ field_code: 'PHONE', values: [{ value: '+56912345678', enum_code: 'MOB' }] }]);
  assert.match(json.nota, /Seguro: Responsabilidad civil/);
  assert.match(json.nota, /gclid: Cj0KCQiAprueba123/);
  assert.match(json.nota, /fbclid: IwAR0prueba12345/);
  assert.match(json.nota, /Enviado desde: https:\/\/mercurial\.cl\/seguros\/responsabilidad-civil/);
  assert.match(log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[Web\] Cotización Responsabilidad civil · Constructora Prueba SpA · ya está en Kommo/);
});

test('la validación rechaza un seguro desconocido y un celular fijo', async () => {
  let r = await enviar(sim, leadRc({ seguro: 'Responsabilidad' }));
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).fields, ['seguro']);
  r = await enviar(sim, leadRc({ telefono: '+56 2 2345 6789' }));
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).fields, ['telefono']);
  r = await enviar(sim, leadRc({ empresa: '' }));
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).fields, ['empresa']);
});

test('si Kommo rechaza el lead, sale por el correo de respaldo y el visitante ve el éxito', async () => {
  const r = await enviar(conKommo400, leadRc());
  assert.equal(r.status, 200, 'el visitante ve el envío como recibido');
  const log = await esperarLog(conKommo400, /RESPALDO/);
  assert.equal(recibidosKommo.at(-1).url, '/api/v4/leads/complex');
  assert.match(log, /\[Kommo\] No se pudo crear el lead: 400/);
  assert.match(log, /\[Correo DRY-RUN\] → contacto@mercurial\.cl · \[RESPALDO: no llegó a Kommo\] \[Web\] Cotización Responsabilidad civil · Constructora Prueba SpA/);
});
