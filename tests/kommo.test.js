// Copia de leads web a Kommo (kommo.js). Todo con un servidor falso y datos falsos: nunca se llama a Kommo real.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { crearKommo, armar, armarCampos, camposContacto, camposPyme, CAMPOS, RAMOS, CLAVES_FORMULARIO, baseKommo, telefonoE164, etiqueta, idLead } = require('../kommo.js');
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
    assert.equal(f.llamadas.length, 2);
    assert.equal(f.llamadas[0].url, '/api/v4/leads/complex');
    assert.equal(f.llamadas[0].auth, 'Bearer token-falso');
    assert.equal(f.llamadas[1].url, '/api/v4/leads/notes');
    assert.deepEqual(f.llamadas[1].cuerpo, [{ entity_id: 777, note_type: 'common', params: { text: 'Tipo: Cotización\nSeguro: Flotas' } }]);
  } finally { f.srv.close(); }
});

test('si Kommo rechaza, no lanza, no manda nota y el log no lleva datos personales', async () => {
  const f = await servidorFalso(() => [400, { title: 'Bad Request', 'validation-errors': [] }]);
  const errores = [];
  try {
    const r = await crearKommo(ENV, { log: () => {}, logError: m => errores.push(m), base: f.base }).enviar(leadFalso());
    assert.equal(r.enviado, false);
    assert.equal(r.status, 400);
    assert.equal(f.llamadas.length, 1);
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
    assert.equal(f.llamadas.length, 1);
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
    const lecturas = f.llamadas.filter(l => l.metodo === 'GET');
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
