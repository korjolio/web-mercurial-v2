// Formularios por pasos de flotas, responsabilidad civil y colectivos (21-12-2026): los valores de las
// páginas calzan con cotizar-preguntas.js, server.js los valida y cada respuesta llega a su campo de Kommo.
// server.js corre en simulación (MAIL_DRY_RUN, KOMMO_DRY_RUN): no sale nada afuera.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const P = require('../cotizar-preguntas.js');
const { CAMPOS, CLAVES_FORMULARIO, camposContacto } = require('../kommo.js');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const PAGINAS = { 'seguro-flotas.html': 'Flotas', 'seguro-responsabilidad-civil.html': 'Responsabilidad civil', 'seguro-colectivos-salud.html': 'Colectivo de salud' };
const enDias = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const contacto = { empresa: 'Empresa Prueba SpA', rut: '76826322-1', nombre: 'Cliente Prueba', telefono: '+56 9 6000 0001' };
const flota = x => ({ tipo: 'cotizacion', seguro: 'Flotas', ...contacto, cantidad_vehiculos: '5 a 9', tipo_vehiculos: 'Ambos', uso_vehiculos: ['Uso propio de la empresa', 'Arriendo'], seguro_actual: 'Sí', mes_vencimiento: 'Marzo', ...x });
const rc = x => ({ tipo: 'cotizacion', seguro: 'Responsabilidad civil', ...contacto, motivo: 'Contrato o licitación', actividad: 'Mantención eléctrica', monto_rc: '5.000', fecha_limite: enDias(30), ...x });
const colectivo = x => ({ tipo: 'cotizacion', seguro: 'Colectivo de salud', ...contacto, seguros_busca: ['Accidentes personales'], trabajadores: '10 a 49', actividad: 'Distribución', seguro_actual: 'No', ...x });

for (const [f, seguro] of Object.entries(PAGINAS)) {
  test(`${f}: las opciones de cada pregunta son las de cotizar-preguntas.js`, () => {
    const form = leer(f).match(/<form [^>]*data-pasos[\s\S]*?<\/form>/)[0];
    assert.match(form, new RegExp(`name="seguro" value="${seguro}"`));
    const opciones = clave => [...form.matchAll(new RegExp(`<input type="(?:radio|checkbox)" name="${clave}" value="([^"]+)"`, 'g'))].map(m => m[1]);
    const esperado = { cantidad_vehiculos: P.VEHICULOS, tipo_vehiculos: P.TIPOS_VEHICULOS, uso_vehiculos: P.USOS, seguro_actual: P.SEGURO_ACTUAL, motivo: P.MOTIVOS_RC, seguros_busca: P.SEGUROS_COLECTIVOS, trabajadores: P.TRABAJADORES, monto_rc: ['No lo sé'] };
    for (const clave of P.CLAVES[seguro]) {
      assert.ok(form.includes(`name="${clave}"`), `falta la pregunta ${clave}`);
      if (esperado[clave]) assert.deepEqual(opciones(clave), esperado[clave], clave);
    }
    if (P.CLAVES[seguro].includes('mes_vencimiento')) assert.deepEqual([...form.matchAll(/<option>([^<]+)<\/option>/g)].map(m => m[1]), P.MESES);
    // Los avisos condicionales nombran opciones que existen.
    for (const [, regla] of form.matchAll(/data-si="([^"]+)"/g)) for (const r of regla.split(';')) {
      const [clave, valores] = r.split('=');
      for (const v of valores.split('|')) assert.ok(opciones(clave).includes(v), `data-si: ${clave}=${v}`);
    }
    // El contacto va al final y sitio.js se carga después.
    assert.ok(form.indexOf('name="empresa"') > form.lastIndexOf('data-pregunta='));
    assert.ok(leer(f).indexOf('/src/js/cotizar-pasos.js') < leer(f).indexOf('/src/js/sitio.js'));
  });
}

test('cada pregunta tiene su campo en Kommo y va en CLAVES_FORMULARIO', () => {
  for (const [seguro, claves] of Object.entries(P.CLAVES)) {
    assert.deepEqual(CLAVES_FORMULARIO[seguro], claves);
    for (const c of claves) assert.ok(CAMPOS[c], c);
  }
  const c = camposContacto(flota(), { ramo: 'flotas' });
  assert.equal(c.ramo, 'Flotas');
  assert.deepEqual(c.uso_vehiculos, ['Uso propio de la empresa', 'Arriendo']);
  assert.equal(c.mes_vencimiento, 'Marzo');
});

test('validar: casos correctos', () => {
  for (const b of [flota(), flota({ seguro_actual: 'No', mes_vencimiento: undefined }), rc(), rc({ monto_rc: 'No lo sé', fecha_limite: '' }), rc({ fecha_limite: enDias(0) }), colectivo()]) assert.deepEqual(P.validar(b), []);
});

test('validar: sin respuestas (barra de la portada o pestaña antigua) no exige nada', () => {
  for (const seguro of Object.keys(P.PREGUNTAS)) assert.deepEqual(P.validar({ tipo: 'cotizacion', seguro, empresa: 'x', telefono: '912345678' }), []);
  assert.deepEqual(P.lineas({ tipo: 'cotizacion', seguro: 'Flotas' }), []);
});

test('validar: nombra cada respuesta que falta o no está en la lista', () => {
  assert.deepEqual(P.validar(flota({ cantidad_vehiculos: '7', uso_vehiculos: [] })), ['cantidad_vehiculos', 'uso_vehiculos']);
  assert.deepEqual(P.validar(flota({ uso_vehiculos: 'Arriendo' })), ['uso_vehiculos']);
  assert.deepEqual(P.validar(flota({ uso_vehiculos: ['Arriendo', 'Arriendo'] })), ['uso_vehiculos']);
  assert.deepEqual(P.validar(flota({ mes_vencimiento: undefined })), ['mes_vencimiento']);
  assert.deepEqual(P.validar(flota({ seguro_actual: 'No' })), ['mes_vencimiento']); // mes sin seguro no corresponde
  assert.deepEqual(P.validar(flota({ nombre: ' ' })), ['nombre']);
  for (const monto_rc of ['0', '-5', 'mucho', '99.999.999', 5000, undefined]) assert.deepEqual(P.validar(rc({ monto_rc })), ['monto_rc'], String(monto_rc));
  for (const fecha_limite of ['2026-02-31', '31-12-2027', enDias(-5), enDias(900)]) assert.deepEqual(P.validar(rc({ fecha_limite })), ['fecha_limite'], fecha_limite);
  assert.deepEqual(P.validar(rc({ actividad: 'x'.repeat(161) })), ['actividad']);
  assert.deepEqual(P.validar(colectivo({ seguros_busca: ['Mascotas'], trabajadores: '' })), ['seguros_busca', 'trabajadores']);
});

test('quien no calza no queda fuera: solo se avisa en el resumen', () => {
  assert.deepEqual(P.validar(flota({ uso_vehiculos: ['Pasajeros'], cantidad_vehiculos: '1 a 4' })), []);
  assert.match(P.lineas(flota({ uso_vehiculos: ['Pasajeros'], cantidad_vehiculos: '1 a 4' })).join('\n'), /Revisar: uso que no toman todas las compañías \(pasajeros\); menos de 5 vehículos/);
  assert.match(P.lineas(colectivo({ seguros_busca: ['Salud'], trabajadores: '5 a 9' })).join('\n'), /Revisar: salud se contrata desde 10 titulares/);
  assert.doesNotMatch(P.lineas(colectivo()).join('\n'), /Revisar/);
});

let proceso, base, log = '';
test.before(async () => {
  const puerto = await new Promise((ok, mal) => { const s = net.createServer(); s.once('error', mal); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
  base = `http://127.0.0.1:${puerto}`;
  proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  proceso.stdout.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });
let ip = 0;
const enviar = async cuerpo => {
  log = '';
  const r = await fetch(base + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.11.0.${++ip}` }, body: JSON.stringify(cuerpo) });
  return { status: r.status, body: await r.json() };
};
const enviado = () => { const m = log.match(/Se mandaría:\n(\{[\s\S]*?\n\})/); return JSON.parse(m[1]); };

test('flota → Kommo: campos, nota y asunto', async () => {
  assert.equal((await enviar(flota())).status, 200);
  const k = enviado();
  assert.equal(k.cuerpo[0].name, 'Cotización Flotas · Empresa Prueba SpA');
  assert.deepEqual([k.campos.cantidad_vehiculos, k.campos.tipo_vehiculos, k.campos.seguro_actual, k.campos.mes_vencimiento], ['5 a 9', 'Ambos', 'Sí', 'Marzo']);
  assert.match(k.nota, /Uso: Uso propio de la empresa, Arriendo\n¿Tiene seguro hoy\?: Sí\nMes en que vence: Marzo\nRevisar: /);
});

test('RC → Kommo: el monto lleva su unidad y la fecha va en AAAA-MM-DD', async () => {
  const b = rc();
  assert.equal((await enviar(b)).status, 200);
  const k = enviado();
  assert.equal(k.campos.monto_rc, 'UF 5.000');
  assert.equal(k.campos.fecha_limite, b.fecha_limite);
  assert.match(k.nota, /Monto que necesita: UF 5\.000/);
});

test('colectivos: el título del lead nombra lo que busca y conserva la etiqueta del ramo', async () => {
  assert.equal((await enviar(colectivo())).status, 200);
  const k = enviado();
  assert.equal(k.cuerpo[0].name, 'Cotización Colectivos, Salud y Vida (Accidentes personales) · Empresa Prueba SpA');
  assert.ok(k.cuerpo[0]._embedded.tags.some(t => t.name === 'colectivos'));
});

test('barra de la portada: sigue entrando con seguro, empresa y celular', async () => {
  for (const seguro of Object.values(PAGINAS)) assert.equal((await enviar({ tipo: 'cotizacion', seguro, empresa: 'Prueba SpA', telefono: '912345678' })).status, 200);
});

test('los cinco formularios exigen razón social y RUT', () => {
  for (const f of [...Object.keys(PAGINAS), 'seguro-obras.html', 'seguro-accidentes-personales.html']) {
    const form = leer(f).match(/<form [^>]*data-pasos[\s\S]*?<\/form>/)[0];
    assert.match(form, /<label for="b-empresa">Razón social/, f);
    assert.match(form.match(/<input [^>]*name="empresa"[^>]*>/)[0], / required /, f);
    const rut = form.match(/<input [^>]*name="rut"[^>]*>/)[0];
    assert.match(rut, / required /, f);
    assert.match(rut, /data-tipo="rut"/, f);
  }
});

test('el RUT llega con formato al campo de Kommo y a la nota; inválido o vacío → 400', async () => {
  for (const b of [flota(), rc(), colectivo()]) {
    assert.equal((await enviar(b)).status, 200);
    const k = enviado();
    assert.equal(k.campos.rut, '76.826.322-1');
    assert.match(k.nota, /RUT: 76\.826\.322-1/);
  }
  for (const rut of ['76.826.322-2', '', 'abc', 768263221]) {
    const r = await enviar(rc({ rut }));
    assert.equal(r.status, 400);
    assert.deepEqual(r.body.fields, ['rut']);
  }
});

test('una pestaña abierta desde antes, sin el campo RUT, no pierde el lead', async () => {
  assert.equal((await enviar(rc({ rut: undefined }))).status, 200);
  assert.doesNotMatch(enviado().nota, /RUT/);
});

test('barra de la portada: exige razón social y RUT, y el RUT llega a Kommo', async () => {
  const html = leer('index.html');
  assert.match(html, /<label for="b-empresa">Razón social<\/label>/);
  assert.match(html, /name="rut"[^>]* required data-tipo="rut"/);
  const barra = { tipo: 'cotizacion', seguro: 'Otro', empresa: 'Prueba SpA', rut: '768263221', telefono: '912345678' };
  assert.equal((await enviar(barra)).status, 200);
  assert.equal(enviado().campos.rut, '76.826.322-1');
  assert.deepEqual((await enviar({ ...barra, rut: '1-1' })).body.fields, ['rut']);
});

test('una respuesta fuera de lista → 400 con el nombre del campo', async () => {
  const r = await enviar(rc({ motivo: 'Otro' }));
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, ['motivo']);
});

test('cotizar-preguntas.js no es público', async () => {
  assert.notEqual((await fetch(base + '/cotizar-preguntas.js')).status, 200);
  assert.equal((await fetch(base + '/src/js/cotizar-pasos.js')).status, 200);
});

test('el «UF» del monto queda por encima del campo (el will-change de .t-input lo tapaba)', () => {
  assert.match(leer('src/css/cotizar-pasos.css'), /\.cz-uf > span \{[^}]*z-index: 1;/);
});
