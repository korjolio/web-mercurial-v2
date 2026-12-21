// llms.txt solo ofrece lo que está en el sitio, y cada página dice lo mismo en Google y al compartirse en redes.
// Lee los archivos: no arranca el servidor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const llms = leer('llms.txt');
const enlaces = [...llms.matchAll(/\]\(https:\/\/mercurial\.cl(\/[^)]*)\)/g)].map(m => m[1]);

test('llms.txt: todos los enlaces llevan a páginas publicadas', () => {
  const server = leer('server.js');
  assert.ok(enlaces.length >= 13);
  for (const ruta of enlaces) assert.ok(server.includes(`app.get('${ruta}', (req, res) => res.sendFile(`), ruta);
});

test('llms.txt: incluye todas las páginas del sitemap, salvo la portada', () => {
  const sitemap = [...leer('sitemap.xml').matchAll(/<loc>https:\/\/mercurial\.cl(\/[^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(sitemap.length >= 15);
  for (const ruta of sitemap) assert.ok(enlaces.includes(ruta), ruta);
});

test('llms.txt: sin servicios que el sitio no ofrece, sin elogios propios y sin plazos de respuesta', () => {
  for (const re of [/condominio/i, /21\.442/, /family office/i, /paralizaci/i, /reposici[oó]n a nuevo/i, /RC cruzada|responsabilidad cruzada/i, /riesgos pol[ií]ticos/i, /referencia relevante/i, /en un minuto|de inmediato|lo antes posible|respondemos en/i, /—/]) {
    assert.doesNotMatch(llms, re);
  }
  assert.match(llms, /\+56 9 3436 4934/);
});

test('ai.txt no vuelve', () => {
  assert.ok(!fs.existsSync(path.join(raiz, 'ai.txt')));
  assert.match(leer('server.js'), /app\.get\('\/ai\.txt', \(req, res\) => res\.redirect\(301, '\/llms\.txt'\)\)/);
});

test('título y descripción: únicos por página e iguales en Google y en redes', () => {
  const vistos = new Set();
  for (const f of fs.readdirSync(raiz).filter(f => f.endsWith('.html') && f !== '404.html')) {
    const h = leer(f), dato = re => (h.match(re) || [])[1];
    const titulo = dato(/<title>([^<]+)<\/title>/), desc = dato(/<meta name="description" content="([^"]+)">/);
    assert.ok(titulo && desc, f);
    assert.equal(dato(/<meta property="og:title" content="([^"]+)">/), titulo, f);
    assert.equal(dato(/<meta property="og:description" content="([^"]+)">/), desc, f);
    assert.ok(titulo.length <= 65 && desc.length <= 175, `${f}: título de ${titulo.length} o descripción de ${desc.length} caracteres`);
    assert.ok(!vistos.has(titulo) && !vistos.has(desc), `${f}: título o descripción repetidos`);
    vistos.add(titulo).add(desc);
  }
});
