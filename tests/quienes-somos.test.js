// Quiénes somos (21-12-2026): solo datos de la empresa ya publicados, enlazada desde el menú y en el sitemap.
// Lee los archivos y levanta server.js para la ruta (sin correo ni Kommo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const HTML = leer('quienes-somos.html');
const MAIN = HTML.match(/<main[\s\S]*<\/main>/)[0];
const grafo = JSON.parse(HTML.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
const nodo = tipo => grafo.find(n => n['@type'] === tipo);

let proceso, base;
test.before(async () => {
  const puerto = await new Promise((ok, mal) => { const s = net.createServer(); s.once('error', mal); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
  base = `http://127.0.0.1:${puerto}`;
  proceso = spawn(process.execPath, [path.join(raiz, 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });

test('la ruta limpia responde 200 y el .html redirige 301 conservando la query', async () => {
  const r = await fetch(base + '/quienes-somos');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<h1 id="titular">Somos Mercurial/);
  const v = await fetch(base + '/quienes-somos.html?utm_source=qa', { redirect: 'manual' });
  assert.equal(v.status, 301);
  assert.equal(v.headers.get('location'), '/quienes-somos?utm_source=qa');
});

test('los datos visibles y los del JSON-LD coinciden', () => {
  const emp = nodo('InsuranceAgency');
  assert.equal(emp['@id'], 'https://mercurial.cl/#organization');
  assert.equal(emp.telephone, '+56934364934');
  for (const dato of [emp.legalName, emp.taxID, emp.identifier.value, emp.address.addressLocality, emp.employee.name, emp.employee.jobTitle, '+56 9 3436 4934', 'Lunes a viernes, de 9:00 a 18:30 h']) assert.ok(MAIN.includes(dato), dato);
  assert.equal(nodo('AboutPage').about['@id'], emp['@id']);
});

test('los datos de la empresa son los mismos que publica la portada', () => {
  const portada = JSON.parse(leer('index.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'].find(n => n['@type'] === 'InsuranceAgency');
  const emp = nodo('InsuranceAgency');
  for (const k of ['@id', 'name', 'taxID', 'url', 'logo', 'telephone', 'openingHours']) assert.equal(emp[k], portada[k], k);
});

test('está en el sitemap y el menú de la portada lleva a ella', () => {
  assert.match(leer('sitemap.xml'), /<loc>https:\/\/mercurial\.cl\/quienes-somos<\/loc>/);
  assert.equal((leer('index.html').match(/href="\/quienes-somos"/g) || []).length, 3); // menú, panel móvil y bloque de la portada
  assert.match(leer('index.html'), /id="mercurial"/); // el ancla vieja sigue para los enlaces que ya existen
});

test('«Cotizar» de la cabecera lleva al formulario general, no a un seguro en particular', () => {
  assert.match(HTML, /<a class="btn btn-azul" href="\/#cotizar">Cotizar<\/a>/);
  assert.match(leer('index.html'), /id="cotizar"/);
});

test('los enlaces internos y los íconos existen', async () => {
  const internos = [...new Set([...HTML.matchAll(/href="(\/[^"#?]*)/g)].map(m => m[1]))].filter(h => h !== '/');
  for (const h of internos) assert.equal((await fetch(base + h)).status, 200, h);
  for (const m of HTML.matchAll(/(?:src|srcset)="([^"]*\/src\/img[^"]*)"/g)) for (const u of m[1].split(',')) assert.equal((await fetch(base + u.trim().split(' ')[0])).status, 200, u);
  for (const m of HTML.matchAll(/<use href="#([\w-]+)"/g)) assert.ok(HTML.includes(`<symbol id="${m[1]}"`), m[1]);
});
