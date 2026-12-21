// Copia de leads web a Kommo (kommo.js). Todo con un servidor falso y datos falsos: nunca se llama a Kommo real.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { crearKommo, armar, armarCampos, esRepetido, faltaEnContacto, camposContacto, camposPyme, CAMPOS, RAMOS, CLAVES_FORMULARIO, baseKommo, telefonoE164, etiqueta, idLead } = require('../kommo.js');
const cotTransporte = require('../transporte-cotizar.js');
const terrestre = require('../transporte-terrestre.js');

const ENV = { KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'token-falso' };
const leadFalso = (extra = {}) => ({
  titulo: 'Cotización Flotas · Empresa Prueba SpA', nombre: 'Cliente Prueba', telefono: '9 6000 0009',
  correo: 'Cliente.Prueba@example.com', empresa: 'Empresa Prueba SpA', etiquetas: ['web', 'flotas', 'Google Ads'],
  nota: 'Tipo: Cotización\nSeguro: Flotas', ...extra
});
const silencio = { log: () => {}, logError: () => {} };

function servidorFalso(responder) {
  const llamadas = [];
  const srv = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', c => { cuerpo += c; });
    req.on('end', () => {
      llamadas.push({ url: req.url, auth: req.headers.authorization, metodo: req.method, cuerpo: cuerpo ? JSON.parse(cuerpo) : null });
      const [status, data] = responder(req.url, llamadas.length);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ srv, llamadas, base: `http://127.0.0.1:${srv.address().port}/api/v4` })));
}

// Las lecturas (campos, y búsqueda del celular) van aparte de lo que se escribe en Kommo.
const escritas = f => f.llamadas.filter(l => l.metodo !== 'GET');

test('teléfono en E.164 y etiquetas limpias', () => {
  assert.equal(telefonoE164('9 6000 0009'), '+56960000009');
  assert.equal(telefonoE164('+56 9 6000 0009'), '+56960000009');
  assert.equal(telefonoE164('22 123 4567'), '22 123 4567');
  assert.equal(etiqueta('Google Ads'), 'google-ads');
  assert.equal(etiqueta('Responsabilidad civil'), 'responsabilidad-civil');
});

test('armar: lead con contacto, empresa, etiquetas y embudo opcional', () => {
  const { cuerpo, nota } = armar(leadFalso(), { ...ENV, KOMMO_PIPELINE_ID: '123', KOMMO_STATUS_ID: '456' });
  assert.equal(cuerpo.length, 1);
  const l = cuerpo[0];
  assert.equal(l.name, 'Cotización Flotas · Empresa Prueba SpA');
  assert.equal(l.pipeline_id, 123);
  assert.equal(l.status_id, 456);
  assert.deepEqual(l._embedded.contacts[0], {
    name: 'Cliente Prueba',
    custom_fields_values: [
      { field_code: 'PHONE', values: [{ value: '+56960000009', enum_code: 'MOB' }] },
      { field_code: 'EMAIL', values: [{ value: 'cliente.prueba@example.com', enum_code: 'WORK' }] }
    ]
  });
  assert.deepEqual(l._embedded.companies, [{ name: 'Empresa Prueba SpA' }]);
  assert.deepEqual(l._embedded.tags, [{ name: 'web' }, { name: 'flotas' }, { name: 'google-ads' }]);
  assert.equal(nota, 'Tipo: Cotización\nSeguro: Flotas');
});

test('armar: sin embudo ni empresa ni correo no manda esas claves', () => {
  const { cuerpo } = armar(leadFalso({ empresa: '', correo: '' }), ENV);
  const l = cuerpo[0];
  assert.equal('pipeline_id' in l, false);
  assert.equal('status_id' in l, false);
  assert.equal('companies' in l._embedded, false);
  assert.equal(l._embedded.contacts[0].custom_fields_values.length, 1);
});

test('idLead acepta arreglo y forma HAL', () => {
  assert.equal(idLead([{ id: 9774766, contact_id: 1 }]), 9774766);
  assert.equal(idLead({ _embedded: { leads: [{ id: 5 }] } }), 5);
  assert.equal(idLead({}), null);
});

test('sin variables no llama a nada', async () => {
  const k = crearKommo({}, silencio);
  assert.equal(k.configurado, false);
  assert.deepEqual(await k.enviar(leadFalso()), { enviado: false, status: 'sin-configurar' });
  assert.equal(crearKommo({ KOMMO_SUBDOMINIO: 'otro.host/x', KOMMO_TOKEN: 't' }, silencio).configurado, false);
});

test('crea el lead y después la nota, con el token como Bearer', async () => {
  const f = await servidorFalso(url => (url.endsWith('/leads/complex') ? [200, [{ id: 777, contact_id: 1, company_id: 2, merged: false }]] : [200, { _embedded: { notes: [{ id: 1 }] } }]));
  try {
    const r = await crearKommo(ENV, { ...silencio, base: f.base }).enviar(leadFalso());
    assert.deepEqual(r, { enviado: true, leadId: 777, status: 200 });
    const [lead, nota] = escritas(f);
    assert.equal(escritas(f).length, 2);
    assert.equal(lead.url, '/api/v4/leads/complex');
    assert.ok(f.llamadas.every(l => l.auth === 'Bearer token-falso'));
    assert.equal(nota.url, '/api/v4/leads/notes');
    assert.deepEqual(nota.cuerpo, [{ entity_id: 777, note_type: 'common', params: { text: 'Tipo: Cotización\nSeguro: Flotas' } }]);
  } finally { f.srv.close(); }
});

test('si Kommo rechaza, no lanza, no manda nota y el log no lleva datos personales', async () => {
  const f = await servidorFalso(() => [400, { title: 'Bad Request', 'validation-errors': [] }]);
  const errores = [];
  try {
    const r = await crearKommo(ENV, { log: () => {}, logError: m => errores.push(m), base: f.base }).enviar(leadFalso());
    assert.equal(r.enviado, false);
    assert.equal(r.status, 400);
    assert.equal(escritas(f).length, 1);
    assert.ok(errores.every(m => !m.includes('Cliente') && !m.includes('6000')));
  } finally { f.srv.close(); }
});

test('si Kommo no responde a tiempo, devuelve timeout', async () => {
  const srv = http.createServer(() => {});
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    const r = await crearKommo(ENV, { ...silencio, plazoMs: 100, base: `http://127.0.0.1:${srv.address().port}/api/v4` }).enviar(leadFalso());
    assert.deepEqual(r, { enviado: false, status: 'timeout' });
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('KOMMO_URL_PRUEBA solo vale para un Kommo falso en esta máquina', async () => {
  const f = await servidorFalso(() => [200, [{ id: 9 }]]);
  try {
    const url = f.base.replace('/api/v4', '');
    const r = await crearKommo({ ...ENV, KOMMO_URL_PRUEBA: url }, silencio).enviar(leadFalso({ nota: '' }));
    assert.deepEqual(r, { enviado: true, leadId: 9, status: 200 });
    assert.equal(escritas(f).length, 1);
  } finally { f.srv.close(); }
  // Cualquier otra URL se ignora: el token solo viaja a {subdominio}.kommo.com.
  for (const otra of ['https://otro.example.com', 'http://10.0.0.5:8080', 'http://127.0.0.1.example.com:80', 'http://localhost:3000/x']) {
    assert.equal(baseKommo({ ...ENV, KOMMO_URL_PRUEBA: otra }), 'https://prueba.kommo.com/api/v4', otra);
  }
  assert.equal(baseKommo(ENV), 'https://prueba.kommo.com/api/v4');
});

// --- Campos propios del lead ---
// Un Kommo con todos los campos de CAMPOS creados: ids 1, 2, 3… y opciones 1000, 1001…
const KOMMO_COMPLETO = Object.values(CAMPOS).map((d, i) => ({
  id: i + 1, name: d.nombre, type: d.tipo, enums: d.opciones ? d.opciones.map((value, j) => ({ id: 1000 + j, value })) : null
}));
const idDe = clave => Object.keys(CAMPOS).indexOf(clave) + 1;
// { clave: valor mandado } para comparar fácil.
const porClave = valores => Object.fromEntries(valores.map(v => [Object.keys(CAMPOS)[v.field_id - 1], v.values[0].enum_id ?? v.values[0].value]));
const mandados = campos => { const { valores, omitidos } = armarCampos(campos, KOMMO_COMPLETO); assert.deepEqual(omitidos, []); return porClave(valores); };
const RAMO = nombre => 1000 + CAMPOS.ramo.opciones.indexOf(nombre);

test('catálogo de campos: nombres únicos, dentro del máximo de 40 de Kommo, y claves de formularios conocidas', () => {
  const nombres = Object.values(CAMPOS).map(d => etiqueta(d.nombre));
  assert.equal(new Set(nombres).size, nombres.length);
  assert.ok(nombres.length <= 40);
  for (const claves of Object.values(CLAVES_FORMULARIO)) for (const k of claves) assert.ok(CAMPOS[k], k);
});

test('campos: el nombre calza sin tildes ni mayúsculas; lo que no existe o no calza se omite', () => {
  const { valores, omitidos } = armarCampos(
    { ramo: RAMOS.flotas, fecha_limite: '2027-01-15', cantidad_vehiculos: '5 a 9', monto: 'No sé', banco: '', fuera_de_alcance: false, inventada: 'x' },
    [
      { id: 1, name: 'RAMO', type: 'select', enums: [{ id: 7, value: 'flotas' }] },
      { id: 2, name: 'fecha limite', type: 'date' },
      { id: 3, name: 'Cantidad de vehiculos', type: 'numeric' } // creado como número: «5 a 9» no sirve
    ]);
  assert.deepEqual(valores, [
    { field_id: 1, values: [{ enum_id: 7 }] },
    { field_id: 2, values: [{ value: Date.UTC(2027, 0, 15, 12) / 1000 }] }
  ]);
  assert.deepEqual(omitidos, ['Cantidad de vehículos', 'Monto a asegurar']);
  // Opción que no está en la lista: se omite, no se inventa. Selección múltiple: texto separado por comas.
  assert.deepEqual(armarCampos({ ramo: 'Otra cosa' }, KOMMO_COMPLETO), { valores: [], omitidos: ['Ramo'] });
  assert.deepEqual(mandados({ seguros_busca: ['Salud', 'Vida'], fuera_de_alcance: true }), { seguros_busca: 'Salud, Vida', fuera_de_alcance: true });
});

test('campos por formulario: auto, desgravamen, genérico, consulta y certificado', () => {
  assert.deepEqual(mandados(camposContacto({ tipo: 'auto' }, { ramo: 'auto', rut: '1-9', comuna: 'Ñuñoa', vehiculo: 'ABCD12' })),
    { ramo: RAMO('Auto'), rut: '1-9', comuna: 'Ñuñoa', vehiculo: 'ABCD12' });
  assert.deepEqual(mandados(camposContacto({ tipo: 'desgravamen', situacion: 'Refinanciamiento o portabilidad', rechazo: 'Sí, me lo rechazaron', banco: 'Itaú', capital: 'Desde UF 2.000' },
    { ramo: 'desgravamen', fueraDeAlcance: false })),
  { ramo: RAMO('Desgravamen'), motivo: 'Refinanciamiento o portabilidad', rechazo_previo: 'Sí, me lo rechazaron', banco: 'Itaú', monto: 'Desde UF 2.000' });
  // Edad y plazo (PR 28) llegan a su campo, y el caso fuera de alcance marca la casilla.
  const conEdad = mandados(camposContacto({ tipo: 'desgravamen', edad: '61 a 70 años', plazo_credito: '30 años' }, { ramo: 'desgravamen', fueraDeAlcance: true }));
  assert.deepEqual(conEdad, { ramo: RAMO('Desgravamen'), edad: '61 a 70 años', plazo_credito: '30 años', fuera_de_alcance: true });
  // Claves que el servidor todavía no valida: no se mandan aunque vengan.
  assert.deepEqual(mandados(camposContacto({ tipo: 'cotizacion', seguro: 'Otro', motivo: 'x', actividad: 'y' }, { ramo: 'otro' })), { ramo: RAMO('Otro') });
  assert.deepEqual(mandados(camposContacto({ tipo: 'consulta' }, { ramo: 'consulta' })), { motivo: 'Consulta' });
  assert.deepEqual(mandados(camposContacto({ tipo: 'certificado', operacion: 'Importación', mercaderia: 'Textiles', medio: 'Marítimo', valor_mercaderia: '25000' }, { ramo: 'transporte' })),
    { ramo: RAMO('Transporte'), operacion: 'Importación', mercaderia: 'Textiles', medio: 'Marítimo', monto: 'US$25.000' });
});

test('campos por formulario: ramas del cotizador de transporte', () => {
  const expo = { tipo: 'carga', ref: 'EXPORTACION', materias: ['Alimentos'], medio: 'Marítimo', pais: 'Perú', incoterm: 'CIF', valor_usd: '30000', frecuencia: 'varios',
    embarques: '6 a 12', valor_anual_usd: '300000', tipo_persona: 'juridica', asegura_hoy: 'Forwarder' };
  assert.deepEqual(mandados(camposContacto(expo, { ramo: 'transporte', ter: cotTransporte.resumen(expo) })), {
    ramo: RAMO('Transporte'), operacion: 'Exportación', mercaderia: 'Alimentos', medio: 'Marítimo', destino: 'Perú', embarques: '6 a 12',
    seguro_actual: 'Forwarder', monto: 'US$30.000 por embarque, US$300.000 al año' });
  const anual = { tipo: 'carga', ref: 'POLIZA-ANUAL', materias: ['Textiles'], robo: 'No', vigencia_inicio: '2027-01-10', tipo_persona: 'juridica',
    unidades: [{ tipo: 'Camión', marca: 'Volvo', anio: '2019', cantidad: 2, monto_uf: 1500 }, { tipo: 'Rampla', marca: 'Randon', anio: '2015', cantidad: '1', monto_uf: 1000 }],
    monto_viaje_uf: 1500, monto_anual_uf: 120000 };
  const c = mandados(camposContacto(anual, { ramo: 'transporte', ter: terrestre.resumen(anual) }));
  assert.equal(c.cantidad_vehiculos, '3');
  assert.match(c.tipo_vehiculos, /2 × Camión Volvo 2019/);
  assert.equal(c.monto, 'UF 1.500 por viaje, UF 120.000 al año');
  assert.equal(c.fecha_inicio, Date.UTC(2027, 0, 10, 12) / 1000);
  const corto = { tipo: 'carga', ref: 'TRANSPORTE-CONTACTO', necesidad: 'Un viaje o envío puntual' };
  assert.deepEqual(mandados(camposContacto(corto, { ramo: 'transporte', ter: cotTransporte.resumen(corto) })), { ramo: RAMO('Transporte'), motivo: 'Un viaje o envío puntual' });
});

test('campos de /cotizar-incendio', () => {
  assert.deepEqual(mandados(camposPyme({
    holder: { rut: '76.826.322-1' }, location: { address: 'Calle Prueba 123', unit: '', comuna: 'Santiago' },
    building: { wallMaterial: 'Concreto', roofMaterial: 'Concreto', buildingAge: 'Hasta 15 años', floors: 1, activity: 'Otra / no la encuentro', activityOther: 'Taller' },
    amounts: { building: 10000, contents: 5000, liability: 500, workers: 8 }
  })), {
    ramo: RAMO('Incendio'), rut: '76.826.322-1', comuna: 'Santiago', direccion: 'Calle Prueba 123', actividad: 'Taller',
    construccion: 'Muros Concreto, techo Concreto, Hasta 15 años, 1 piso(s)', monto: 'UF 15.000', monto_rc: 'UF 500', trabajadores: '8'
  });
});

const conCampos = leadFalso({ campos: { ramo: RAMOS.flotas, cantidad_vehiculos: '5 a 9' } });
const kommoFalso = ({ campos = [200, { _embedded: { custom_fields: KOMMO_COMPLETO } }], lead = () => [200, [{ id: 777 }]] } = {}) => {
  let n = 0;
  return servidorFalso(url => (url.includes('/custom_fields') ? campos : url.endsWith('/leads/complex') ? lead(++n) : [200, {}]));
};
const complejos = f => f.llamadas.filter(l => l.url === '/api/v4/leads/complex').map(l => l.cuerpo[0]);

test('manda los campos con su id, mantiene la nota y lee la lista de Kommo una sola vez', async () => {
  const f = await kommoFalso();
  try {
    const k = crearKommo(ENV, { ...silencio, base: f.base });
    await k.enviar(conCampos);
    assert.equal((await k.enviar(conCampos)).enviado, true);
    const lecturas = f.llamadas.filter(l => l.metodo === 'GET' && l.url.includes('/custom_fields'));
    assert.deepEqual(lecturas.map(l => [l.url, l.auth]), [['/api/v4/leads/custom_fields?limit=250', 'Bearer token-falso']]);
    for (const l of complejos(f)) assert.deepEqual(l.custom_fields_values, [
      { field_id: idDe('ramo'), values: [{ enum_id: 1000 }] }, { field_id: idDe('cantidad_vehiculos'), values: [{ value: '5 a 9' }] }]);
    assert.equal(f.llamadas.filter(l => l.url === '/api/v4/leads/notes').length, 2);
  } finally { f.srv.close(); }
});

test('sin campos creados, o si no se pueden leer, el lead entra igual y el log no lleva respuestas', async () => {
  for (const campos of [[200, { _embedded: { custom_fields: [{ id: 5, name: 'Ramo', type: 'select', enums: [] }] } }], [204, {}], [403, { title: 'Forbidden' }]]) {
    const f = await kommoFalso({ campos });
    const logs = [];
    try {
      const r = await crearKommo(ENV, { log: m => logs.push(m), logError: m => logs.push(m), base: f.base }).enviar(conCampos);
      assert.equal(r.leadId, 777);
      assert.equal('custom_fields_values' in complejos(f)[0], false);
      assert.ok(logs.every(m => !m.includes('5 a 9') && !m.includes('Cliente')), logs.join());
    } finally { f.srv.close(); }
  }
});

test('si Kommo rechaza los campos, se reintenta sin ellos y el lead entra con su nota', async () => {
  const f = await kommoFalso({ lead: n => (n === 1 ? [400, { title: 'Bad Request' }] : [200, [{ id: 778 }]]) });
  try {
    assert.deepEqual(await crearKommo(ENV, { ...silencio, base: f.base }).enviar(conCampos), { enviado: true, leadId: 778, status: 200 });
    const [primero, segundo] = complejos(f);
    assert.equal(primero.custom_fields_values.length, 2);
    assert.equal('custom_fields_values' in segundo, false);
    assert.equal(f.llamadas.at(-1).url, '/api/v4/leads/notes');
  } finally { f.srv.close(); }
});

test('un 500 con campos no se reintenta (podría duplicar el lead): sale el respaldo', async () => {
  const f = await kommoFalso({ lead: () => [500, {}] });
  try {
    assert.equal((await crearKommo(ENV, { ...silencio, base: f.base }).enviar(conCampos)).enviado, false);
    assert.equal(complejos(f).length, 1);
  } finally { f.srv.close(); }
});

// --- Envíos repetidos: se busca el celular antes de crear ---
const AHORA_S = Math.floor(Date.now() / 1000);
const campo = (clave, valor) => ({ field_id: idDe(clave), values: [clave === 'ramo' ? { value: valor, enum_id: RAMO(valor) } : { value: valor }] });
const contactoKommo = (extra = {}) => ({
  id: 50, name: 'Cliente Prueba', custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56960000009' }] }, { field_code: 'EMAIL', values: [{ value: 'ya@example.com' }] }],
  _embedded: { leads: [{ id: 300 }], companies: [{ id: 60 }] }, ...extra });
const leadKommo = (extra = {}) => ({
  id: 300, name: 'Cotización Flotas · Empresa Prueba SpA', status_id: 1, created_at: AHORA_S - 5 * 86400, is_deleted: false,
  custom_fields_values: [campo('ramo', 'Flotas')], ...extra });
// Kommo falso con contactos y leads ya guardados. `falla` cambia la respuesta de una ruta.
const kommoConDatos = ({ contactos = [contactoKommo()], leads = [leadKommo()], falla = () => null } = {}) => servidorFalso(url => {
  const f = falla(url);
  if (f) return f;
  if (url.includes('/custom_fields')) return [200, { _embedded: { custom_fields: KOMMO_COMPLETO } }];
  if (url.includes('/contacts?')) return [200, { _embedded: { contacts: contactos } }];
  if (url.includes('/leads?')) return [200, { _embedded: { leads: leads.filter(l => decodeURIComponent(url).includes(`filter[id][]=${l.id}`)) } }];
  if (url.endsWith('/leads/complex')) return [200, [{ id: 777, contact_id: 51 }]];
  if (url.endsWith('/leads')) return [200, { _embedded: { leads: [{ id: 778 }] } }];
  if (url.endsWith('/companies')) return [200, { _embedded: { companies: [{ id: 61 }] } }];
  return [200, {}];
});
const probar = async (opciones, lead = conCampos) => {
  const f = await kommoConDatos(opciones);
  const logs = [];
  try {
    const r = await crearKommo(ENV, { log: m => logs.push(m), logError: m => logs.push(m), base: f.base }).enviar(lead);
    assert.ok(logs.every(m => !m.includes('6000') && !m.includes('Cliente') && !m.includes('Empresa Prueba') && !m.includes('5 a 9')), logs.join());
    return { r, f, rutas: escritas(f).map(l => `${l.metodo} ${l.url.replace('/api/v4', '')}`), cuerpos: escritas(f).map(l => l.cuerpo) };
  } finally { f.srv.close(); }
};

test('repetido: mismo celular y ramo con el lead abierto → nota y campos vacíos en ese lead, sin crear otro', async () => {
  const { r, f, rutas, cuerpos } = await probar({ leads: [leadKommo({ custom_fields_values: [campo('ramo', 'Flotas'), campo('motivo', 'Lo que ya estaba')] })] },
    leadFalso({ campos: { ramo: RAMOS.flotas, motivo: 'Otro motivo', cantidad_vehiculos: '5 a 9' } }));
  assert.deepEqual(r, { enviado: true, leadId: 300, status: 200, repetido: true, llenas: ['ramo', 'motivo'] });
  assert.deepEqual(rutas, ['POST /leads/notes', 'PATCH /leads/300']);
  assert.ok(f.llamadas.some(l => l.url === '/api/v4/contacts?query=56960000009&with=leads&limit=50'));
  assert.equal(cuerpos[0][0].entity_id, 300);
  assert.match(cuerpos[0][0].params.text, /^Volvió a enviar un formulario del sitio\.\n\nTipo: Cotización\nSeguro: Flotas$/);
  assert.deepEqual(cuerpos[1], { custom_fields_values: [campo('cantidad_vehiculos', '5 a 9')] }); // el motivo escrito no se toca
});

test('otro ramo, lead cerrado u otra empresa → lead nuevo en el mismo contacto', async () => {
  for (const lead of [
    leadKommo({ custom_fields_values: [campo('ramo', 'Incendio')] }), leadKommo({ custom_fields_values: null }),
    leadKommo({ status_id: 142 }), leadKommo({ status_id: 143 }), leadKommo({ name: 'Cotización Flotas · Otra Empresa Ltda.' })
  ]) {
    const { r, rutas, cuerpos } = await probar({ leads: [lead] });
    assert.deepEqual(r, { enviado: true, leadId: 778, status: 200 });
    assert.deepEqual(rutas, ['POST /leads', 'POST /leads/notes']);
    assert.deepEqual(cuerpos[0][0]._embedded, { contacts: [{ id: 50, is_main: true }], companies: [{ id: 60 }], tags: [{ name: 'web' }, { name: 'flotas' }, { name: 'google-ads' }] });
    assert.equal(cuerpos[0][0].custom_fields_values.length, 2);
    assert.equal(cuerpos[1][0].entity_id, 778);
  }
});

test('esRepetido: otra patente, ruta o RUT es otra cotización; transporte solo el mismo día; «Otro» nunca', () => {
  const rep = (campos, previos, extra = {}) => esRepetido(leadFalso({ campos, empresa: '' }), armarCampos(campos, KOMMO_COMPLETO).valores, KOMMO_COMPLETO,
    leadKommo({ custom_fields_values: Object.entries(previos).map(([k, v]) => campo(k, v)), ...extra }), AHORA_S);
  assert.equal(rep({ ramo: 'Auto', vehiculo: 'ABCD12' }, { ramo: 'Auto', vehiculo: 'abcd12' }), true);
  assert.equal(rep({ ramo: 'Auto', vehiculo: 'ABCD12' }, { ramo: 'Auto', vehiculo: 'WXYZ99' }), false);
  assert.equal(rep({ ramo: 'Incendio', rut: '1-9' }, { ramo: 'Incendio' }), true); // antes no se sabía el RUT
  assert.equal(rep({ ramo: 'Incendio', direccion: 'Uno 1' }, { ramo: 'Incendio', direccion: 'Dos 2' }), false);
  assert.equal(rep({ ramo: 'Incendio', direccion: 'Uno 1', comuna: 'Maipú' }, { ramo: 'Incendio', direccion: 'Uno 1', comuna: 'Ñuñoa' }), false);
  // Corregir una respuesta que no identifica lo asegurado sigue siendo el mismo envío.
  assert.equal(rep({ ramo: 'Desgravamen', banco: 'Itaú' }, { ramo: 'Desgravamen', banco: 'Santander' }), true);
  // Si cambia si califica, es otro lead: quien ahora califica no puede quedar dentro de uno «fuera de alcance».
  assert.equal(rep({ ramo: 'Desgravamen', fuera_de_alcance: false }, { ramo: 'Desgravamen', fuera_de_alcance: true }), false);
  assert.equal(rep({ ramo: 'Desgravamen', fuera_de_alcance: true }, { ramo: 'Desgravamen' }), false);
  assert.equal(rep({ ramo: 'Desgravamen', fuera_de_alcance: true }, { ramo: 'Desgravamen', fuera_de_alcance: true }), true);
  const hoy = { created_at: AHORA_S - 3600 };
  assert.equal(rep({ ramo: 'Transporte', origen: 'Chile' }, { ramo: 'Transporte', origen: 'Chile' }), false);
  assert.equal(rep({ ramo: 'Transporte', origen: 'Chile' }, { ramo: 'Transporte', origen: 'Chile' }, hoy), true);
  assert.equal(rep({ ramo: 'Transporte', origen: 'Chile' }, { ramo: 'Transporte', origen: 'Perú' }, hoy), false);
  const dia = h => Date.UTC(2027, 0, 10, h) / 1000;
  assert.equal(rep({ ramo: 'Transporte', fecha_inicio: '2027-01-10' }, { ramo: 'Transporte', fecha_inicio: dia(3) }, hoy), true);
  assert.equal(rep({ ramo: 'Transporte', fecha_inicio: '2027-01-12' }, { ramo: 'Transporte', fecha_inicio: dia(3) }, hoy), false);
  assert.equal(rep({ ramo: 'Otro' }, { ramo: 'Otro' }), false);
  assert.equal(rep({ motivo: 'Consulta' }, { ramo: 'Auto' }), false);
});

test('siniestro: nunca se junta con una venta ni con otro siniestro, y va colgado del mismo contacto', async () => {
  const tags = (...n) => ({ _embedded: { tags: n.map(name => ({ name })) } });
  const aviso = leadFalso({ titulo: 'SINIESTRO · Vehículo o flota · Cliente Prueba', empresa: '', etiquetas: ['web', 'siniestro', 'siniestro-vehiculo'], campos: { ramo: undefined } });
  const venta = leadFalso({ empresa: '', campos: { ramo: RAMOS.flotas } });
  const siniestroAbierto = leadKommo({ name: 'SINIESTRO · Vehículo o flota · Cliente Prueba', ...tags('web', 'siniestro') });
  const casos = [
    [aviso, leadKommo(tags('web', 'flotas'))], // el cliente tiene una venta abierta
    [{ ...aviso, campos: { ramo: RAMOS.flotas } }, leadKommo(tags('web', 'flotas'))], // aunque un día el aviso lleve Ramo
    [aviso, siniestroAbierto], // segundo siniestro del mismo cliente
    [venta, leadKommo({ name: siniestroAbierto.name })], // sin etiquetas en la respuesta: se reconoce por el título
    [venta, siniestroAbierto] // cotiza con un siniestro abierto al que le pusieron el Ramo a mano
  ];
  for (const [envio, abierto] of casos) {
    const { r, rutas, cuerpos } = await probar({ leads: [abierto] }, envio);
    assert.deepEqual(r, { enviado: true, leadId: 778, status: 200 });
    assert.deepEqual(rutas, ['POST /leads', 'POST /leads/notes']);
    assert.deepEqual(cuerpos[0][0]._embedded.contacts, [{ id: 50, is_main: true }]);
    assert.deepEqual(cuerpos[0][0]._embedded.tags.map(t => t.name), envio.etiquetas.map(etiqueta));
    assert.equal(cuerpos[1][0].entity_id, 778);
  }
  // Sin la etiqueta, la misma venta sí se junta: la prueba de arriba mide la regla y no otra diferencia.
  assert.equal((await probar({ leads: [leadKommo(tags('web', 'flotas'))] }, venta)).r.repetido, true);
});

test('cotizador de transporte: el mismo embarque enviado dos veces el mismo día se junta; otro embarque es otro lead', () => {
  // Un solo embarque, sin RUT ni correo (opcionales desde el 21-12-2026).
  const impo = extra => ({ tipo: 'carga', ref: 'IMPORTACION', materias: ['Textiles'], materia_otra: '', embalaje: '', medio: 'Marítimo', pais: 'China',
    valor_usd: 25000, frecuencia: 'uno', fecha_embarque: '2027-01-10', transbordo: 'No', tipo_persona: 'juridica', rut: '', correo: '', ...extra });
  const campos = b => camposContacto(b, { ramo: 'transporte', ter: cotTransporte.resumen(b), rut: '' });
  const previo = leadKommo({ created_at: AHORA_S - 3600, custom_fields_values: armarCampos(campos(impo()), KOMMO_COMPLETO).valores });
  const rep = (extra, abierto = previo) => esRepetido(leadFalso({ campos: campos(impo(extra)), empresa: '' }), armarCampos(campos(impo(extra)), KOMMO_COMPLETO).valores, KOMMO_COMPLETO, abierto, AHORA_S);
  assert.equal(rep({}), true);
  assert.equal(rep({ transbordo: 'Sí', valor_usd: 26000 }), true, 'corregir una respuesta no crea otro lead');
  assert.equal(rep({ pais: 'Perú' }), false, 'otra ruta');
  assert.equal(rep({ fecha_embarque: '2027-01-20' }), false, 'otra fecha');
  assert.equal(rep({ materias: ['Herramientas'] }), false, 'otra mercadería');
  assert.equal(rep({}, { ...previo, created_at: AHORA_S - 2 * 24 * 3600 }), false, 'otro día');
});

test('el celular se compara exacto: un contacto que Kommo encontró por otro dato no cuenta', async () => {
  const otro = contactoKommo({ custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56960000008' }] }] });
  assert.deepEqual((await probar({ contactos: [otro] })).rutas, ['POST /leads/complex', 'POST /leads/notes']);
  // Celular que no es un celular chileno completo: ni se busca.
  const { f, rutas } = await probar({}, leadFalso({ telefono: '22 123 4567' }));
  assert.deepEqual(rutas, ['POST /leads/complex', 'POST /leads/notes']);
  assert.equal(f.llamadas.some(l => l.url.includes('/contacts')), false);
});

test('varios contactos con el mismo celular: se revisan los leads de todos', async () => {
  const { r } = await probar({
    contactos: [contactoKommo({ id: 90, _embedded: { leads: [] } }), contactoKommo({ id: 40, _embedded: { leads: [{ id: 299 }] } }), contactoKommo()],
    leads: [leadKommo({ status_id: 143 }), leadKommo({ id: 299 })]
  });
  assert.equal(r.leadId, 299);
  assert.equal(r.repetido, true);
});

test('si algo del control falla, el lead se crea como siempre', async () => {
  const siempre = ['POST /leads/complex', 'POST /leads/notes'];
  for (const status of [204, 401, 403, 500]) assert.deepEqual((await probar({ falla: u => (u.includes('/contacts?') ? [status, {}] : null) })).rutas, siempre, String(status));
  assert.deepEqual((await probar({ falla: u => (u.includes('/leads?') ? [500, {}] : null) })).rutas, siempre);
  // La nota en el lead abierto no quedó: se crea otro lead, en el mismo contacto.
  let notas = 0;
  assert.deepEqual((await probar({ falla: u => (u.endsWith('/leads/notes') && ++notas === 1 ? [500, {}] : null) })).rutas, ['POST /leads/notes', 'POST /leads', 'POST /leads/notes']);
  // Kommo rechaza colgarlo del contacto: lead y contacto nuevos.
  const { r, rutas } = await probar({ leads: [], falla: u => (u.endsWith('/leads') ? [400, {}] : null) });
  assert.deepEqual(rutas, ['POST /leads', ...siempre]);
  assert.equal(r.leadId, 777);
  // Los campos vacíos no se pudieron llenar: la nota ya lleva todo.
  assert.equal((await probar({ falla: u => (u.endsWith('/leads/300') ? [500, {}] : null) })).r.repetido, true);
});

test('la búsqueda que no responde no frena el lead', async () => {
  const srv = http.createServer((req, res) => {
    if (req.url.includes('/contacts?')) return; // nunca responde
    req.resume(); req.on('end', () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(req.url.endsWith('/complex') ? '[{"id":5}]' : '{}'));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    const r = await crearKommo(ENV, { ...silencio, plazoMs: 200, base: `http://127.0.0.1:${srv.address().port}/api/v4` }).enviar(conCampos);
    assert.deepEqual(r, { enviado: true, leadId: 5, status: 200 });
  } finally { srv.closeAllConnections(); srv.close(); }
});

// --- Completar el contacto que ya existía: solo lo vacío ---
const PHONE = { field_code: 'PHONE', values: [{ value: '+56960000009' }] };
const EMAIL = value => ({ field_code: 'EMAIL', values: [{ value, enum_code: 'WORK' }] });
// Como lo devuelve la API de Kommo para quien escribió por WhatsApp sin nombre (leído el 21-12-2026): la pantalla muestra «...».
const deWhatsApp = (extra = {}) => contactoKommo({ name: '', first_name: '', last_name: '', custom_fields_values: [PHONE], _embedded: { leads: [{ id: 300 }], companies: [] }, ...extra });
const otroRamo = [leadKommo({ custom_fields_values: [campo('ramo', 'Incendio')] })];
const CREA = ['POST /leads', 'POST /leads/notes'];
const EMPRESA = ['POST /companies', 'POST /contacts/50/link', 'POST /leads/778/link'];

test('contacto «...» de WhatsApp: se llenan nombre, correo y empresa, después de guardar el lead y la nota', async () => {
  const { r, rutas, cuerpos } = await probar({ contactos: [deWhatsApp()], leads: otroRamo });
  assert.deepEqual(r, { enviado: true, leadId: 778, status: 200 });
  assert.deepEqual(rutas, [...CREA, 'PATCH /contacts/50', ...EMPRESA]);
  assert.deepEqual(cuerpos[2], { name: 'Cliente Prueba', custom_fields_values: [EMAIL('cliente.prueba@example.com')] }); // el celular no se manda
  assert.deepEqual(cuerpos[3], [{ name: 'Empresa Prueba SpA' }]);
  assert.deepEqual(cuerpos[4], [{ to_entity_id: 61, to_entity_type: 'companies' }]);
  assert.deepEqual(cuerpos[5], cuerpos[4]);
});

test('también al repetir un envío, y en el contacto dueño de ese lead', async () => {
  const contactos = [deWhatsApp({ id: 90, _embedded: { leads: [{ id: 400 }], companies: [] } }), deWhatsApp()];
  const leads = [leadKommo({ id: 400, status_id: 143 }), leadKommo({ custom_fields_values: [campo('ramo', 'Flotas'), campo('cantidad_vehiculos', '5 a 9')] })];
  const { r, rutas } = await probar({ contactos, leads });
  assert.equal(r.repetido, true);
  assert.deepEqual(rutas, ['POST /leads/notes', 'PATCH /contacts/50', 'POST /companies', 'POST /contacts/50/link', 'POST /leads/300/link']);
  // Si ese lead ya tenía empresa, no se le cambia.
  const conEmpresa = await probar({ contactos: [deWhatsApp()], leads: [{ ...leads[1], _embedded: { companies: [{ id: 70 }] } }] });
  assert.equal(conEmpresa.rutas.includes('POST /leads/300/link'), false);
});

test('lo que el contacto ya tiene no se pisa', async () => {
  // Completo, con otros datos: ni se toca.
  assert.deepEqual((await probar({ contactos: [contactoKommo({ name: 'Nombre Real' })], leads: otroRamo })).rutas, CREA);
  // Nombre real, sin correo ni empresa.
  const a = await probar({ contactos: [deWhatsApp({ name: 'Nombre Real' })], leads: otroRamo });
  assert.deepEqual(a.rutas, [...CREA, 'PATCH /contacts/50', ...EMPRESA]);
  assert.deepEqual(a.cuerpos[2], { custom_fields_values: [EMAIL('cliente.prueba@example.com')] });
  // Con nombre y correo, sin empresa.
  assert.deepEqual((await probar({ contactos: [contactoKommo({ _embedded: { leads: [{ id: 300 }], companies: [] } })], leads: otroRamo })).rutas, [...CREA, ...EMPRESA]);
  // Con correo y empresa, sin nombre.
  const b = await probar({ contactos: [contactoKommo({ name: '' })], leads: otroRamo });
  assert.deepEqual(b.rutas, [...CREA, 'PATCH /contacts/50']);
  assert.deepEqual(b.cuerpos[2], { name: 'Cliente Prueba' });
});

test('faltaEnContacto: qué cuenta como vacío, y no manda lo que el formulario no pidió', () => {
  const nombre = (name, lead = {}) => faltaEnContacto(deWhatsApp({ name }), leadFalso(lead)).nombre;
  for (const v of ['', null, undefined, '  ', '...', '…']) assert.equal(nombre(v), 'Cliente Prueba', String(v));
  for (const v of ['Ana', 'J.', '🙂', '+56 9 6000 0009']) assert.equal(nombre(v), undefined, v);
  assert.equal(nombre('', { nombre: '' }), 'Empresa Prueba SpA'); // igual que al crear un contacto
  assert.deepEqual(faltaEnContacto(deWhatsApp(), leadFalso({ nombre: '', correo: '', empresa: '' })), {});
  assert.equal(faltaEnContacto(deWhatsApp({ custom_fields_values: [PHONE, { field_code: 'EMAIL', values: [{ value: '' }] }] }), leadFalso()).correo, 'cliente.prueba@example.com');
});

test('aviso de siniestro: también completa el contacto', async () => {
  const { rutas, cuerpos } = await probar({ contactos: [deWhatsApp()] }, leadFalso({ titulo: 'SINIESTRO · Vehículo o flota · Cliente Prueba', empresa: '', correo: '', etiquetas: ['web', 'siniestro'], campos: {} }));
  assert.deepEqual(rutas, [...CREA, 'PATCH /contacts/50']);
  assert.deepEqual(cuerpos[2], { name: 'Cliente Prueba' });
});

test('si Kommo falla al completar el contacto, el lead y la nota quedan y no se crea otro', async () => {
  const bien = { enviado: true, leadId: 778, status: 200 };
  const caso = async falla => { const { r, rutas } = await probar({ contactos: [deWhatsApp()], leads: otroRamo, falla }); assert.deepEqual(r, bien); assert.deepEqual(rutas.slice(0, 2), CREA); return rutas.slice(2); };
  for (const status of [401, 403, 404, 429, 500]) assert.deepEqual(await caso(u => (u.endsWith('/contacts/50') ? [status, {}] : null)), ['PATCH /contacts/50', ...EMPRESA], String(status));
  // Rechaza los datos: se intenta solo con el nombre.
  let veces = 0;
  assert.deepEqual(await caso(u => (u.endsWith('/contacts/50') && ++veces === 1 ? [400, {}] : null)), ['PATCH /contacts/50', 'PATCH /contacts/50', ...EMPRESA]);
  // No crea la empresa, o responde sin id: no se enlaza nada.
  for (const resp of [[403, {}], [200, {}]]) assert.deepEqual(await caso(u => (u.endsWith('/companies') ? resp : null)), ['PATCH /contacts/50', 'POST /companies']);
  assert.deepEqual(await caso(u => (u.endsWith('/link') ? [400, {}] : null)), ['PATCH /contacts/50', ...EMPRESA]);
});

test('si Kommo no responde al completar el contacto, se deja ahí y el lead cuenta como enviado', async () => {
  const rutas = [];
  const srv = http.createServer((req, res) => {
    if (req.method !== 'GET') rutas.push(`${req.method} ${req.url.replace('/api/v4', '')}`);
    if (req.method === 'PATCH') return; // nunca responde
    const data = req.url.includes('/contacts?') ? { _embedded: { contacts: [deWhatsApp({ _embedded: { leads: [], companies: [] } })] } } : { _embedded: { leads: [{ id: 778 }] } };
    req.resume(); req.on('end', () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    const r = await crearKommo(ENV, { ...silencio, plazoMs: 200, base: `http://127.0.0.1:${srv.address().port}/api/v4` }).enviar(leadFalso());
    assert.deepEqual(r, { enviado: true, leadId: 778, status: 200 });
    assert.deepEqual(rutas, [...CREA, 'PATCH /contacts/50']);
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('un contacto nuevo sigue igual: todo va en la misma llamada y no se completa nada', async () => {
  assert.deepEqual((await probar({ contactos: [] })).rutas, ['POST /leads/complex', 'POST /leads/notes']);
  // Kommo no dejó colgar el lead del contacto «...» y se creó uno nuevo con todo: el viejo no se toca.
  assert.deepEqual((await probar({ contactos: [deWhatsApp()], leads: [], falla: u => (u.endsWith('/leads') ? [400, {}] : null) })).rutas,
    ['POST /leads', 'POST /leads/complex', 'POST /leads/notes']);
});
