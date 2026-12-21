// Página y formulario de obras, todo riesgo construcción (21-12-2026).
// Contra server.js local en simulación (MAIL_DRY_RUN / KOMMO_DRY_RUN): no sale nada afuera.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const P = require('../cotizar-preguntas');
const { camposContacto, armarCampos, esRepetido, CAMPOS, RAMOS } = require('../kommo');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const html = leer('seguro-obras.html');
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
let base, proceso, log = '';
test.before(async () => {
  const puerto = await puertoLibre();
  base = `http://127.0.0.1:${puerto}`;
  proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.stdout.on('data', d => { log += d; });
  proceso.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó: ' + log);
});
test.after(() => proceso && proceso.kill());

let ip = 0;
const enviar = cuerpo => fetch(base + '/api/contacto', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.14.0.${++ip}` }, body: JSON.stringify(cuerpo)
});
const enDias = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const dmy = v => v.split('-').reverse().join('-');
const obra = extra => ({
  tipo: 'cotizacion', seguro: 'Obras', actividad: 'Edificio', monto: '12.000', comuna: 'nunoa', fecha_inicio: enDias(60), fecha_termino: enDias(400),
  quien_exige: 'Mandante', monto_rc: '5000', empresa: 'Constructora Prueba SpA', nombre: 'Persona Prueba', telefono: '+56 9 1234 5678',
  pagina: 'https://mercurial.cl/seguros/construccion', ...extra
});
const kommoDe = async empresa => {
  for (let i = 0; i < 40; i++) {
    const c = (log.match(/\[Kommo\] DRY RUN, no se llama a Kommo\. Se mandaría:\n(\{[\s\S]*?\n\})/g) || []).map(b => JSON.parse(b.slice(b.indexOf('{'))))
      .find(x => x.cuerpo[0].name.endsWith(empresa));
    if (c) return c;
    await new Promise(ok => setTimeout(ok, 50));
  }
  throw new Error('Kommo no recibió ' + empresa);
};

test('la página responde 200, es indexable, con canonical sin www, y el .html redirige', async () => {
  const r = await fetch(base + '/seguros/construccion');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), html);
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/mercurial\.cl\/seguros\/construccion">/);
  assert.match(leer('sitemap.xml'), /<loc>https:\/\/mercurial\.cl\/seguros\/construccion<\/loc>/);
  const v = await fetch(base + '/seguro-obras.html?utm_source=qa', { redirect: 'manual' });
  assert.equal(v.status, 301);
  assert.equal(v.headers.get('location'), '/seguros/construccion?utm_source=qa');
});

test('datos estructurados: Service, migas y FAQ, con las mismas preguntas que se ven', () => {
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  assert.deepEqual(ld.map(n => n['@type']), ['InsuranceAgency', 'Service', 'BreadcrumbList', 'FAQPage']);
  assert.equal(ld[1].url, 'https://mercurial.cl/seguros/construccion');
  const visibles = [...html.matchAll(/<details class="pregunta"><summary>([^<]+)<svg[\s\S]*?<\/summary><div class="resp"><p>([\s\S]*?)<\/p><\/div><\/details>/g)].map(m => [m[1], m[2]]);
  assert.ok(visibles.length >= 6);
  assert.deepEqual(ld[3].mainEntity.map(q => [q.name, q.acceptedAnswer.text]), visibles);
});

test('la página trae exclusiones y códigos del folleto, y no publica deducibles ni los topes de una sola compañía', () => {
  for (const t of ['Cada compañía de seguros fija sus propios topes', 'Malas prácticas', 'Trabajos mal realizados', 'POL 1 2013 0463', 'POL 1 2020 0209', 'href="/seguros/responsabilidad-civil">Ver seguro']) {
    assert.ok(html.includes(t), `falta «${t}»`);
  }
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), /deducible[^.?]*\d/i);
  assert.doesNotMatch(html, /UF (40\.000|500\b|10\.000)|Zurich/);
  assert.match(html, /Rjcastillo<\/a> \(CC BY-SA 4\.0\)/, 'crédito de la foto');
});

test('las opciones del formulario son las que valida el servidor, y están todas las preguntas', () => {
  const form = html.match(/<form [^>]*data-pasos[\s\S]*?<\/form>/)[0];
  assert.match(form, /name="seguro" value="Obras"/);
  const opciones = clave => [...form.matchAll(new RegExp(`<input type="(?:radio|checkbox)" name="${clave}" value="([^"]+)"`, 'g'))].map(m => m[1]);
  assert.deepEqual(opciones('actividad'), P.TIPOS_OBRA);
  assert.deepEqual(opciones('quien_exige'), P.EXIGE_RC);
  assert.deepEqual([opciones('monto'), opciones('monto_rc')], [['No lo sé'], ['No lo sé']]);
  for (const clave of P.CLAVES.Obras) assert.ok(form.includes(`name="${clave}"`), clave);
  assert.ok(form.indexOf('name="empresa"') > form.lastIndexOf('data-pregunta='), 'el contacto va al final');
  assert.ok(html.indexOf('/src/js/cotizar-pasos.js') < html.indexOf('/src/js/sitio.js'));
});

test('la portada ofrece obras y todas las páginas la enlazan en el menú, en el panel móvil y en el pie', () => {
  assert.match(leer('index.html'), /<option value="Obras">Obra en construcción<\/option>/);
  for (const f of fs.readdirSync(RAIZ).filter(f => f.endsWith('.html'))) {
    assert.equal((leer(f).match(/<li><a href="\/seguros\/construccion"( aria-current="page")?><svg/g) || []).length, 2, f);
    assert.match(leer(f).split('</main>')[1], /<li><a href="\/seguros\/construccion"( aria-current="page")?>Obras en construcción<\/a>/, `${f}: pie`);
  }
});

test('el lead llega a Kommo con el ramo, los campos y la nota', async () => {
  const r = await enviar(obra({ empresa: 'Obra Completa SpA' }));
  assert.equal(r.status, 200);
  const { cuerpo: [lead], nota } = await kommoDe('Obra Completa SpA');
  assert.equal(lead.name, 'Cotización Obras · Obra Completa SpA');
  assert.ok(lead._embedded.tags.some(t => t.name === 'obras'));
  assert.equal(lead._embedded.contacts[0].name, 'Persona Prueba');
  for (const l of ['Tipo de obra: Edificio', 'Valor del contrato: UF 12.000', 'Comuna de la obra: Ñuñoa', `Inicio de la obra: ${dmy(enDias(60))}`, `Término de la obra: ${dmy(enDias(400))}`, 'Quién exige responsabilidad civil: Mandante', 'Monto de responsabilidad civil exigido: UF 5.000']) {
    assert.ok(nota.includes(l), l);
  }
  assert.doesNotMatch(nota, /Revisar:/);
  const c = camposContacto({ ...obra(), ...P.normalizar(obra()) }, { ramo: 'obras' });
  assert.deepEqual([c.ramo, c.actividad, c.monto, c.comuna, c.fecha_inicio, c.fecha_termino, c.quien_exige, c.monto_rc],
    ['Obras (TRC)', 'Edificio', 'UF 12.000', 'Ñuñoa', enDias(60), enDias(400), 'Mandante', 'UF 5.000']);
});

test('«No lo sé» y fechas en blanco se aceptan', async () => {
  const r = await enviar(obra({ empresa: 'Obra Sin Datos SpA', monto: 'No lo sé', fecha_inicio: '', fecha_termino: '', quien_exige: 'No lo sé', monto_rc: undefined }));
  assert.equal(r.status, 200);
  const { nota } = await kommoDe('Obra Sin Datos SpA');
  assert.match(nota, /Valor del contrato: No lo sé/);
  assert.match(nota, /Quién exige responsabilidad civil: No lo sé/);
  assert.doesNotMatch(nota, /Inicio de la obra|Término de la obra|Revisar:/);
});

test('una obra sobre los topes de Zurich, o que ya empezó, se recibe igual y queda avisado en la nota', async () => {
  assert.equal((await enviar(obra({ empresa: 'Obra Grande SpA', monto: '250.000', monto_rc: '20.000', fecha_inicio: enDias(-90) }))).status, 200);
  const { nota } = await kommoDe('Obra Grande SpA');
  assert.match(nota, /Revisar: obra sobre UF 40\.000, el tope de Zurich[^\n]*responsabilidad civil sobre UF 10\.000, el tope de Zurich[^\n]*la obra ya empezó/);
  assert.deepEqual(P.lineas({ ...obra(), ...P.normalizar(obra({ monto: '40.000', monto_rc: '10.000' })) }).filter(l => /Revisar/.test(l)), [], 'justo en el tope no avisa');
});

test('la barra de la portada manda obras solo con empresa y celular', async () => {
  const r = await enviar({ tipo: 'cotizacion', seguro: 'Obras', empresa: 'Obra Portada SpA', telefono: '912345678', pagina: 'https://mercurial.cl/' });
  assert.equal(r.status, 200);
  assert.doesNotMatch((await kommoDe('Obra Portada SpA')).nota, /Tipo de obra/);
});

test('rechaza lo inválido y nombra el campo', async () => {
  const casos = [
    [{ actividad: 'Túnel' }, 'actividad'], [{ actividad: '' }, 'actividad'], [{ monto: 'doce mil' }, 'monto'], [{ monto: '12,5' }, 'monto'], [{ monto: '9999999' }, 'monto'],
    [{ monto: { a: 1 } }, 'monto'], [{ comuna: 'Springfield' }, 'comuna'], [{ fecha_inicio: '2027-02-31' }, 'fecha_inicio'], [{ fecha_termino: enDias(30) }, 'fecha_termino'], [{ fecha_inicio: '1999-01-01' }, 'fecha_inicio'],
    [{ quien_exige: 'No la exigen' }, 'monto_rc'], [{ monto_rc: undefined }, 'monto_rc'],
    [{ quien_exige: 'Sí', monto_rc: undefined }, 'quien_exige'], [{ monto_rc: '-5' }, 'monto_rc'], [{ nombre: '' }, 'nombre'], [{ telefono: '223456789' }, 'telefono']
  ];
  const rs = await Promise.all(casos.map(([x]) => enviar(obra(x))));
  for (const [i, r] of rs.entries()) {
    assert.equal(r.status, 400, JSON.stringify(casos[i][0]));
    assert.deepEqual((await r.json()).fields, [casos[i][1]], JSON.stringify(casos[i][0]));
  }
});

test('envíos repetidos: la misma obra se junta y una segunda obra crea su propio lead', () => {
  const existentes = Object.values(CAMPOS).map((c, i) => ({ id: i + 1, name: c.nombre, type: c.tipo, enums: (c.opciones || []).map((value, j) => ({ id: 1000 + i * 50 + j, value })) }));
  const valores = b => armarCampos(camposContacto({ ...b, ...P.normalizar(b) }, { ramo: 'obras' }), existentes).valores;
  const seJunta = (previa, nueva) => esRepetido({ empresa: nueva.empresa, campos: { ramo: RAMOS.obras } }, valores(nueva), existentes,
    { id: 1, name: `Cotización Obras · ${previa.empresa}`, status_id: 1, created_at: Date.now() / 1000, custom_fields_values: valores(previa) });
  assert.equal(seJunta(obra(), obra()), true);
  assert.equal(seJunta(obra(), obra({ quien_exige: 'No la exigen', monto_rc: undefined })), true, 'corregir otra respuesta no la vuelve otra obra');
  assert.equal(seJunta(obra({ monto: 'No lo sé' }), obra()), true, 'completar lo que no sabía');
  for (const x of [{ comuna: 'Maipú' }, { actividad: 'Galpón o bodega' }, { monto: '30.000' }, { fecha_inicio: enDias(90) }, { fecha_termino: enDias(500) }]) {
    assert.equal(seJunta(obra(), obra(x)), false, JSON.stringify(x));
  }
  // Primero la barra de la portada (sin respuestas) y después el formulario: es el mismo cliente completando sus datos.
  const portada = { tipo: 'cotizacion', seguro: 'Obras', empresa: obra().empresa, telefono: obra().telefono };
  assert.equal(seJunta(portada, obra()), true);
});
