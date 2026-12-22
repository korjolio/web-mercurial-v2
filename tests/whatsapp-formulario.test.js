// Quien parte por WhatsApp y después llena un formulario: sus respuestas caen en el lead que abrió la conversación (kommo.js,
// calceWhatsapp). Kommo falso con datos falsos; los leads imitan los que crea Kommo (leídos en la API el 21-12-2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { crearKommo, esperaFormulario, CAMPOS, RAMOS } = require('../kommo.js');

const FIELDS = Object.values(CAMPOS).map((c, i) => ({ id: 100 + i, name: c.nombre, type: c.tipo, ...(c.opciones ? { enums: c.opciones.map((value, j) => ({ id: 1000 + j, value })) } : {}) }));
const idDe = clave => 100 + Object.keys(CAMPOS).indexOf(clave);
const campo = (clave, value) => ({ field_id: idDe(clave), values: [clave === 'ramo' ? { value, enum_id: 1000 + CAMPOS.ramo.opciones.indexOf(value) } : { value }] });
const ENTRADA = 10, INICIAL = 11, SOLICITANDO = 12, PREPARANDO = 13;
const EMBUDOS = [{ id: 1, _embedded: { statuses: [{ id: 143, type: 0, sort: 11000 }, { id: 142, type: 0, sort: 10000 }, { id: PREPARANDO, type: 0, sort: 40 },
  { id: SOLICITANDO, type: 0, sort: 30 }, { id: INICIAL, type: 0, sort: 20 }, { id: ENTRADA, type: 1, sort: 10 }] } }];
const AHORA = Math.floor(Date.now() / 1000), DIA = 86400;
const tags = (...n) => ({ _embedded: { tags: n.map(name => ({ id: 1, name })), companies: [] } });
const chat = (extra = {}) => ({ id: 300, name: 'Lead #300', status_id: ENTRADA, created_by: 0, created_at: AHORA - 3600, updated_at: AHORA - 600, is_deleted: false, custom_fields_values: null, ...tags(), ...extra });
const web = (extra = {}) => chat({ id: 200, name: 'Cotización Flotas · Empresa Prueba SpA', status_id: INICIAL, custom_fields_values: [campo('ramo', 'Flotas')], ...tags('web', 'flotas'), ...extra });
const envio = (extra = {}) => ({ titulo: 'Cotización Flotas · Empresa Prueba SpA', nombre: 'Cliente Prueba', telefono: '9 6000 0009', correo: 'cliente@example.com', empresa: 'Empresa Prueba SpA',
  etiquetas: ['web', 'flotas'], nota: 'Tipo: Cotización', campos: { ramo: RAMOS.flotas, cantidad_vehiculos: '5 a 9' }, ...extra });

async function probar(leads, lead = envio(), { falla = () => null, env = {}, celular = '+56960000009' } = {}) {
  const llamadas = [];
  const srv = http.createServer((req, res) => {
    let c = '';
    req.on('data', d => { c += d; });
    req.on('end', () => {
      const ruta = req.url.replace('/api/v4', ''), que = `${req.method} ${ruta}`, cuerpo = c ? JSON.parse(c) : null;
      llamadas.push({ que, cuerpo });
      const r = falla(que, cuerpo) || (ruta.startsWith('/leads/custom_fields') ? [200, { _embedded: { custom_fields: FIELDS } }]
        : ruta.startsWith('/leads/pipelines') ? [200, { _embedded: { pipelines: EMBUDOS } }]
        : ruta.startsWith('/leads/unsorted?') ? [200, { _embedded: { unsorted: leads.filter(l => l.status_id === ENTRADA).map(l => ({ uid: `uid-${l.id}`, _embedded: { leads: [{ id: l.id }] } })) } }]
        : ruta.startsWith('/contacts?') ? [200, { _embedded: { contacts: [{ id: 50, name: '', custom_fields_values: [{ field_code: 'PHONE', values: [{ value: celular }] }], _embedded: { leads: leads.map(l => ({ id: l.id })), companies: [] } }] } }]
        : req.method === 'GET' ? [200, { _embedded: { leads } }]
        : ruta === '/leads/complex' ? [200, [{ id: 777 }]] : ruta === '/leads' ? [200, { _embedded: { leads: [{ id: 778 }] } }]
        : ruta === '/companies' ? [200, { _embedded: { companies: [{ id: 61 }] } }] : [200, {}]);
      res.writeHead(r[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(r[1]));
    });
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const logs = [], log = m => logs.push(m);
  try {
    const r = await crearKommo({ KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'falso', ...env }, { log, logError: log, base: `http://127.0.0.1:${srv.address().port}/api/v4` }).enviar(lead);
    assert.ok(logs.every(m => !/6000|Cliente|Empresa Prueba|5 a 9/.test(m)), logs.join());
    const escritas = llamadas.filter(l => !l.que.startsWith('GET'));
    return { r, llamadas, rutas: escritas.map(l => l.que), cuerpo: que => (escritas.find(l => l.que === que) || {}).cuerpo };
  } finally { srv.close(); }
}
const junta = async (leads, id = 300, ...resto) => {
  const x = await probar(leads, ...resto);
  assert.equal(x.r.leadId, id);
  assert.equal(x.r.repetido, true);
  assert.equal(x.rutas.some(r => r === 'POST /leads' || r === 'POST /leads/complex'), false, 'no crea otro lead');
  return x;
};
const aparte = async (leads, ...resto) => {
  const x = await probar(leads, ...resto);
  assert.deepEqual(x.r, { enviado: true, leadId: 778, status: 200 }, 'lead nuevo en el mismo contacto');
  assert.deepEqual(x.cuerpo('POST /leads')[0]._embedded.contacts, [{ id: 50, is_main: true }]);
  assert.equal(x.rutas.some(r => /\/leads\/(300|301|unsorted)/.test(r)), false, 'la conversación no se toca');
  return x;
};

test('lead de WhatsApp vacío: se acepta, toma título, etiquetas y respuestas del formulario, y no se crea otro', async () => {
  const { rutas, cuerpo, r } = await junta([chat()]);
  assert.deepEqual(rutas, ['POST /leads/unsorted/uid-300/accept', 'PATCH /leads/300', 'POST /leads/notes',
    'PATCH /contacts/50', 'POST /companies', 'POST /contacts/50/link', 'POST /leads/300/link']);
  assert.deepEqual(cuerpo('POST /leads/unsorted/uid-300/accept'), {});
  assert.deepEqual(cuerpo('PATCH /leads/300'), { name: 'Cotización Flotas · Empresa Prueba SpA', tags_to_add: [{ name: 'web' }, { name: 'flotas' }],
    custom_fields_values: [{ field_id: idDe('ramo'), values: [{ enum_id: 1000 }] }, { field_id: idDe('cantidad_vehiculos'), values: [{ value: '5 a 9' }] }] });
  assert.equal(cuerpo('POST /leads/notes')[0].entity_id, 300);
  assert.equal(cuerpo('POST /leads/notes')[0].params.text, 'Llenó el formulario del sitio después de escribir por WhatsApp.\n\nTipo: Cotización');
  assert.deepEqual(r.llenas, []);
  // Con etapa configurada, queda donde entran los leads del sitio.
  const conEtapa = await junta([chat()], 300, envio(), { env: { KOMMO_STATUS_ID: '12' } });
  assert.deepEqual(conEtapa.cuerpo('POST /leads/unsorted/uid-300/accept'), { status_id: 12 });
  // Ya aceptado: no se acepta de nuevo ni se mueve de etapa.
  const aceptado = await junta([chat({ status_id: SOLICITANDO })]);
  assert.deepEqual(aceptado.rutas.slice(0, 2), ['PATCH /leads/300', 'POST /leads/notes']);
  assert.equal('status_id' in aceptado.cuerpo('PATCH /leads/300'), false);
});

test('el agente ya marcó ese seguro: se junta en cualquier etapa y sin pisar lo que anotó', async () => {
  const x = await junta([chat({ status_id: PREPARANDO, updated_at: AHORA - 10 * DIA, created_at: AHORA - 12 * DIA, custom_fields_values: [campo('ramo', 'Flotas'), campo('cantidad_vehiculos', '3')] })]);
  assert.equal('custom_fields_values' in x.cuerpo('PATCH /leads/300'), false);
  assert.deepEqual(x.r.llenas, ['ramo', 'cantidad_vehiculos']);
  // Marcado con etiqueta en vez del campo.
  await junta([chat({ status_id: PREPARANDO, updated_at: AHORA - 10 * DIA, ...tags('flotas') })]);
  const rc = envio({ campos: { ramo: RAMOS.responsabilidad_civil }, etiquetas: ['web', 'responsabilidad_civil'] });
  await junta([chat(tags('responsabilidad-civil'))], 300, rc);
});

test('el agente mandó el link: se junta aunque no haya marcado el seguro, y se quita la etiqueta para que no lo recuerde', async () => {
  const x = await junta([chat({ status_id: PREPARANDO, updated_at: AHORA - 10 * DIA, ...tags('formulario-enviado', 'urgente') })]);
  assert.deepEqual(x.cuerpo('PATCH /leads/300').tags_to_delete, [{ name: 'formulario-enviado' }]);
  await aparte([chat({ updated_at: AHORA - 40 * DIA, created_at: AHORA - 41 * DIA, ...tags('formulario-enviado') })]);
});

test('la conversación es de otro seguro: lead aparte', async () => {
  await aparte([chat({ custom_fields_values: [campo('ramo', 'Incendio')] })]);
  await aparte([chat({ custom_fields_values: [campo('ramo', 'Incendio')], ...tags('formulario-enviado') })]);
  await aparte([chat(tags('incendio'))]);
  await aparte([chat(tags('flotas', 'incendio'))]);
});

test('conversación antigua, o que ya trabaja una persona, sin seguro marcado: lead aparte', async () => {
  await aparte([chat({ created_at: AHORA - 20 * DIA, updated_at: AHORA - 4 * DIA })]);
  await junta([chat({ created_at: AHORA - 20 * DIA, updated_at: AHORA - 2 * DIA })]); // lead antiguo, mensaje de estos días
  await aparte([chat({ status_id: PREPARANDO })]);
  await aparte([chat({ created_by: 16316067 })]); // lo creó una persona a mano
  await aparte([chat({ name: 'Juan, por la póliza vencida' })]); // alguien le puso título
});

test('siniestro, reclamo o cliente actual: la cotización va en un lead aparte', async () => {
  for (const t of ['siniestro', 'Reclamo', 'cliente-actual']) await aparte([chat({ custom_fields_values: [campo('ramo', 'Flotas')], ...tags(t, 'formulario-enviado') })]);
});

test('un aviso de siniestro, una consulta y «Otro» tampoco caen en la conversación', async () => {
  await aparte([chat()], envio({ titulo: 'SINIESTRO · Vehículo o flota · Cliente Prueba', etiquetas: ['web', 'siniestro'], campos: { ramo: RAMOS.flotas } }));
  await aparte([chat()], envio({ etiquetas: ['web', 'consulta'], campos: { motivo: 'Consulta' } }));
  await aparte([chat()], envio({ etiquetas: ['web', 'otro'], campos: { ramo: RAMOS.otro } }));
});

test('lead ganado o perdido: lead nuevo en el mismo contacto', async () => {
  for (const status_id of [142, 143]) await aparte([chat({ status_id, ...tags('formulario-enviado') })]);
});

test('varios leads abiertos: gana el del mismo seguro; si dos conversaciones calzan igual, lead aparte', async () => {
  await junta([chat({ id: 301, name: 'Lead #301', custom_fields_values: [campo('ramo', 'Incendio')] }), chat({ custom_fields_values: [campo('ramo', 'Flotas')] })]);
  await junta([chat({ id: 301, name: 'Lead #301' }), chat(tags('formulario-enviado'))]);
  await junta([chat({ id: 301, name: 'Lead #301', updated_at: AHORA - 9 * DIA, created_at: AHORA - 9 * DIA }), chat()]);
  await aparte([chat({ id: 301, name: 'Lead #301' }), chat()]);
  await aparte([chat({ id: 301, name: 'Lead #301', ...tags('formulario-enviado') }), chat(tags('formulario-enviado'))]);
  // Ya había cotizado flotas en el sitio: la nota va ahí, como siempre, y la conversación no se toca.
  const x = await junta([chat(), web()], 200);
  assert.match(x.cuerpo('POST /leads/notes')[0].params.text, /^Volvió a enviar/);
  // Cotizó otro seguro en el sitio y ahora escribe por este: la conversación recibe el formulario.
  await junta([chat(), web({ custom_fields_values: [campo('ramo', 'Incendio')] })]);
});

test('dos formularios desde la misma conversación: el primero cae ahí y el segundo tiene su lead', async () => {
  // Así queda el lead después del primero (prueba de arriba): con «web», ramo y título.
  const despues = chat({ name: 'Cotización Flotas · Empresa Prueba SpA', status_id: INICIAL, custom_fields_values: [campo('ramo', 'Flotas')], ...tags('web', 'flotas') });
  assert.equal(esperaFormulario(despues), false);
  await aparte([despues], envio({ titulo: 'Cotización Incendio · Empresa Prueba SpA', etiquetas: ['web', 'incendio'], campos: { ramo: RAMOS.incendio } }));
  // El mismo formulario otra vez: nota en ese lead.
  await junta([despues]);
});

test('dato que identifica lo asegurado y no calza con lo que anotó el agente: lead aparte', async () => {
  const auto = envio({ empresa: '', etiquetas: ['web', 'auto'], campos: { ramo: RAMOS.auto, vehiculo: 'ABCD12' } });
  await junta([chat({ custom_fields_values: [campo('ramo', 'Auto'), campo('vehiculo', 'abcd12')] })], 300, auto);
  await aparte([chat({ custom_fields_values: [campo('ramo', 'Auto'), campo('vehiculo', 'WXYZ99')] })], auto);
});

test('transporte: la conversación reciente recibe el formulario; una antigua puede ser de otro embarque', async () => {
  const carga = envio({ etiquetas: ['web', 'transporte'], campos: { ramo: RAMOS.transporte } });
  const ramo = { custom_fields_values: [campo('ramo', 'Transporte')], created_at: AHORA - 20 * DIA };
  await junta([chat({ ...ramo, updated_at: AHORA - 2 * DIA })], 300, carga);
  await aparte([chat({ ...ramo, updated_at: AHORA - 5 * DIA })], carga);
});

test('desgravamen fuera de alcance también queda en su conversación', async () => {
  const fuera = envio({ empresa: '', etiquetas: ['web', 'desgravamen', 'fuera-de-alcance'], campos: { ramo: RAMOS.desgravamen, fuera_de_alcance: true } });
  await junta([chat({ custom_fields_values: [campo('ramo', 'Desgravamen')] })], 300, fuera);
});

test('otro celular que el del WhatsApp: no se encuentra y se crea lead y contacto como siempre', async () => {
  const { r, rutas } = await probar([chat()], envio(), { celular: '+56960000001' });
  assert.equal(r.leadId, 777);
  assert.deepEqual(rutas, ['POST /leads/complex', 'POST /leads/notes']);
});

test('si Kommo falla en cualquier paso, el lead no se pierde', async () => {
  const nuevo = async falla => { const { r, rutas } = await probar([chat()], envio(), { falla }); assert.equal(r.leadId, 778); assert.ok(rutas.includes('POST /leads')); return rutas; };
  for (const status of [400, 403, 500]) await nuevo(q => (q === 'PATCH /leads/300' ? [status, {}] : null));
  let notas = 0;
  await nuevo(q => (q === 'POST /leads/notes' && ++notas === 1 ? [500, {}] : null));
  // Sin etapas no se sabe si ya lo trabaja una persona: aparte. Con el link enviado no hace falta saberlo.
  const sinEtapas = q => (q.startsWith('GET /leads/pipelines') ? [500, {}] : null);
  await nuevo(sinEtapas);
  await junta([chat(tags('formulario-enviado'))], 300, envio(), { falla: sinEtapas });
  // No se pudo aceptar, pero sí llenar: se junta igual.
  await junta([chat()], 300, envio(), { falla: q => (q.includes('unsorted') ? [404, {}] : null) });
  // Kommo rechaza un campo: título, etiquetas y nota quedan igual en la conversación.
  const x = await junta([chat()], 300, envio(), { falla: (q, c) => (q === 'PATCH /leads/300' && c.custom_fields_values ? [400, {}] : null) });
  assert.equal(x.rutas.filter(r => r === 'PATCH /leads/300').length, 2);
  // No responde la búsqueda: lead y contacto nuevos.
  assert.equal((await probar([chat()], envio(), { falla: q => (q.startsWith('GET /contacts') ? [500, {}] : null) })).r.leadId, 777);
});
