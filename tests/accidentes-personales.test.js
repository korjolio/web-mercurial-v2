// Página de accidentes personales (/seguros/accidentes-personales). Lee los archivos: no arranca el servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const URL_PAGINA = 'https://mercurial.cl/seguros/accidentes-personales';
const html = leer('seguro-accidentes-personales.html');
const texto = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('accidentes personales: canonical sin www, ruta, redirección del .html, sitemap y enlace desde colectivos', () => {
  assert.ok(html.includes(`<link rel="canonical" href="${URL_PAGINA}">`));
  assert.match(html, /<meta name="robots" content="index, follow">/);
  const server = leer('server.js');
  assert.match(server, /app\.get\('\/seguros\/accidentes-personales'/);
  assert.match(server, /'seguro-accidentes-personales\.html': '\/seguros\/accidentes-personales'/);
  assert.ok(leer('sitemap.xml').includes(`<loc>${URL_PAGINA}</loc>`));
  assert.match(leer('seguro-colectivos-salud.html'), /<main[\s\S]*href="\/seguros\/accidentes-personales"[\s\S]*<\/main>/);
});

test('accidentes personales: las preguntas visibles y las del JSON-LD dicen lo mismo', () => {
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const enLd = ld['@graph'].find(n => n['@type'] === 'FAQPage').mainEntity.map(q => [q.name, q.acceptedAnswer.text]);
  const visibles = [...html.matchAll(/<details class="pregunta"><summary>([^<]+)<svg[\s\S]*?<\/summary><div class="resp">([\s\S]*?)<\/div><\/details>/g)]
    .map(m => [m[1], texto(m[2])]);
  assert.ok(visibles.length >= 8);
  assert.deepEqual(enLd, visibles);
});

test('accidentes personales: dice a quién paga, que no reemplaza la Ley 16.744 y no ofrece precio', () => {
  const t = texto(html.split('<main')[1].split('</main>')[0]);
  assert.match(t, /Al trabajador accidentado\. Si fallece, a sus herederos legales/);
  assert.match(t, /seguro de accidentes del trabajo de la Ley 16\.744 es obligatorio y sigue igual/);
  assert.match(t, /POL 3 2013 0206/);
  assert.doesNotMatch(t, /\$\s?\d|precio|desde UF|aprobación inmediata/i);
});

test('accidentes personales: es el mismo formulario «Colectivos, Salud y Vida», con «Accidentes personales» ya marcado', () => {
  const form = f => leer(f).match(/<form [^>]*data-pasos[\s\S]*?<\/form>/)[0].replace(/wa\.me\/\d+\?text=[^"]+/g, 'wa');
  const aqui = form('seguro-accidentes-personales.html');
  assert.equal((aqui.match(/ checked>/g) || []).length, 1);
  assert.match(aqui, /value="Accidentes personales" data-varios checked>/);
  assert.equal(aqui.replace(' checked>', '>'), form('seguro-colectivos-salud.html'));
  assert.ok(html.indexOf('/src/js/cotizar-pasos.js') > 0 && html.indexOf('/src/js/cotizar-pasos.js') < html.indexOf('/src/js/sitio.js'));
});

test('accidentes personales: está en el menú, el panel móvil y el pie de todas las páginas', () => {
  for (const f of fs.readdirSync(raiz).filter(f => f.endsWith('.html'))) {
    const h = leer(f), n = re => (h.match(re) || []).length;
    const actual = f === 'seguro-accidentes-personales.html' ? ' aria-current="page"' : '';
    const a = `<li><a href="/seguros/accidentes-personales"${actual}>`;
    assert.equal(h.split('<main')[0].split(a).length - 1, 2, `${f}: menú y panel móvil`);
    assert.equal(h.split('</main>')[1].split(a).length - 1, 1, `${f}: pie`);
    assert.equal(n(/<symbol id="personas"/g), 1, `${f}: ícono`);
  }
});
