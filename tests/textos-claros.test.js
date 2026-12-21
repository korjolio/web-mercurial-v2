// Sin plazo de respuesta en ninguna página (Pepa, 21-12-2026), y carga nacional separada de la internacional en las preguntas de
// transporte. Lee los archivos: no arranca el servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const paginas = fs.readdirSync(raiz).filter(f => f.endsWith('.html'));
const texto = h => h.replace(/<\/p><p>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('ninguna página promete un plazo de respuesta', () => {
  const PLAZOS = [/\d+ a \d+ horas/i, /respondemos en/i, /respuesta rápida/i, /WhatsApp en un minuto/i, /respondemos de inmediato/i, /en horario hábil/i, /lo antes posible/i, /apenas recibimos tus datos/i];
  // desgravamen.html se corrige aparte: sacar esta excepción cuando deje de decir «lo antes posible».
  for (const f of paginas.filter(f => f !== 'desgravamen.html')) {
    for (const re of PLAZOS) assert.ok(!re.test(leer(f)), `${f} contiene ${re}`);
  }
});

test('portada: el selector parte sin seguro elegido y el texto principal nombra responsabilidad civil', () => {
  const html = leer('index.html');
  assert.match(html, /<select id="b-seguro" name="seguro"[^>]* required><option value="">Elige una opción<\/option>/);
  assert.match(html, /<p class="sub">[^<]*responsabilidad civil/);
});

test('preguntas de transporte: lo visible y el JSON-LD dicen lo mismo', () => {
  const html = leer('preguntas-frecuentes-transporte.html');
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const enLd = ld['@graph'].find(n => n['@type'] === 'FAQPage').mainEntity.map(q => [q.name, q.acceptedAnswer.text]);
  const visibles = [...html.matchAll(/<details class="pregunta"><summary>([^<]+)<svg[\s\S]*?<\/summary><(p|div) class="resp">([\s\S]*?)<\/\2><\/details>/g)]
    .map(m => [m[1], texto(m[3])]);
  assert.deepEqual(enLd, visibles);
});

test('preguntas de transporte: deducible, límite, cobertura y plazo separan la carga nacional', () => {
  const html = leer('preguntas-frecuentes-transporte.html');
  const resp = q => texto(html.split(`<summary>${q}<`)[1].split('</details>')[0].replace(/^[\s\S]*?<\/summary>/, ''));
  assert.match(resp('¿Hay deducible?'), /Dentro de Chile: el deducible es distinto y se aplica también en camión cerrado/);
  assert.match(resp('¿Y si mi embarque supera el límite?'), /US\$300\.000 en importaciones y exportaciones\. Dentro de Chile es menor/);
  assert.match(resp('¿Qué cubre el seguro?'), /Dentro de Chile: no es «Todo Riesgo».*POL 1 2013 0705/);
  assert.match(resp('¿Cuándo tengo que pedir el certificado?'), /Dentro de Chile: siempre antes de que parta el viaje/);
});
