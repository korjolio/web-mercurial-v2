// Mercurial no hace llamadas: contacta por WhatsApp. Ninguna página publicada promete llamar al cliente,
// y las barras de cotización rápida dicen «Quiero que me contacten» y avisan que se responde por WhatsApp.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const paginas = fs.readdirSync(raiz).filter(f => f.endsWith('.html'));
const PROMESAS = [/solicitar una llamada/i, /te llamamos/i, /te llamaremos/i, /en la (primera )?llamada/i, /pedir una llamada/i];

test('ninguna página promete una llamada', () => {
  for (const f of paginas) {
    const html = fs.readFileSync(path.join(raiz, f), 'utf8');
    for (const re of PROMESAS) assert.ok(!re.test(html), `${f} contiene ${re}`);
  }
  for (const f of ['llms.txt', 'ai.txt', 'src/js/sitio.js', 'server.js']) {
    const txt = fs.readFileSync(path.join(raiz, f), 'utf8');
    for (const re of PROMESAS) assert.ok(!re.test(txt), `${f} contiene ${re}`);
  }
});

test('las barras de cotización rápida invitan a contacto por WhatsApp', () => {
  const conBarra = paginas.filter(f => /<section class="barra" id="cotizar"/.test(fs.readFileSync(path.join(raiz, f), 'utf8')));
  // /seguros/transporte ya no tiene barra (16-12-2026): lleva al cotizador /cotizar-transporte. Flotas, responsabilidad
  // civil y colectivos tienen un formulario por pasos (21-12-2026, tests/cotizar-pasos.test.js).
  assert.deepEqual(conBarra.sort(), ['index.html', 'seguro-incendio.html']);
  for (const f of conBarra) {
    const html = fs.readFileSync(path.join(raiz, f), 'utf8');
    assert.match(html, /<span class="letra">Quiero que me contacten<\/span>/, f);
    assert.match(html, /Te escribimos por WhatsApp para comparar alternativas/, f);
    assert.match(html, /Te escribimos por WhatsApp desde el \+56 9 3436 4934, de lunes a viernes de 9:00 a 18:30\./, f);
  }
});
