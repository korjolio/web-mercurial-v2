// Aviso por Telegram de los traspasos del agente de Kommo (avisos-kommo.js). Kommo y Telegram falsos en esta máquina y
// datos inventados: no sale nada a internet. Las últimas pruebas levantan server.js para probar la ruta real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { crearAvisos, motivoDe, tareasDe, quienEs, MOTIVOS, MOTIVO_GENERICO } = require('../avisos-kommo.js');

const SECRETO = 'secretodeprueba0123456789abcdefgh';
const RECLAMO = 'Reclamo por WhatsApp. Revisar el resumen y contactar al cliente.';
const ahora = () => Math.floor(Date.now() / 1000);
const plazo = ms => new Promise(ok => setTimeout(ok, ms));

// Cuerpo como lo manda Kommo (developers.kommo.com/docs/webhooks-general): todo texto, en un formulario.
const formulario = (...tareas) => {
  const p = new URLSearchParams();
  tareas.forEach((t, i) => Object.entries({ id: 501, element_id: 900, element_type: 2, created_user_id: 0, text: RECLAMO, created_at: ahora(), ...t })
    .forEach(([k, v]) => p.append(`task[add][${i}][${k}]`, String(v))));
  p.append('account[subdomain]', 'prueba');
  return p.toString();
};
const cuerpo = (...tareas) => ({ task: { add: tareas.map(t => ({ id: '501', element_id: '900', element_type: '2', created_user_id: '0', text: RECLAMO, created_at: String(ahora()), ...t })) } });

const servidor = responder => new Promise(ok => {
  const llamadas = [];
  const srv = http.createServer((req, res) => {
    let c = '';
    req.on('data', d => { c += d; });
    req.on('end', () => {
      const l = { ruta: req.url, metodo: req.method, cuerpo: c && JSON.parse(c) };
      llamadas.push(l);
      const [estado, data] = responder(l, llamadas.length);
      res.writeHead(estado, { 'Content-Type': 'application/json' }).end(estado === 204 ? undefined : JSON.stringify(data || {}));
    });
  });
  srv.listen(0, '127.0.0.1', () => ok({ srv, llamadas, url: `http://127.0.0.1:${srv.address().port}` }));
});

// Kommo falso: la tarea, su lead y su contacto. Un valor que es número es un estado de error.
const datosKommo = ({ tarea = {}, lead = {}, contacto = {} } = {}) => ruta => {
  const dar = (extra, base) => (typeof extra === 'number' ? { ok: extra < 300, status: extra, data: null } : { ok: true, status: 200, data: { ...base, ...extra } });
  if (ruta.startsWith('/tasks/')) return dar(tarea, { id: 501, created_by: 0, entity_type: 'leads', entity_id: 900, text: RECLAMO, created_at: ahora() });
  if (ruta.startsWith('/leads/')) return dar(lead, { id: 900, name: 'Lead #900', _embedded: { contacts: [{ id: 70, is_main: true }] } });
  return dar(contacto, { id: 70, name: 'Clienta Prueba' });
};

async function probar({ kommo, telegram = () => [200, { ok: true }], env = {}, envios = [cuerpo({})] } = {}) {
  const tg = await servidor(telegram);
  const leidas = [], registro = [];
  const anotar = m => registro.push(m);
  const responder = datosKommo(kommo);
  const a = crearAvisos({
    leer: async ruta => { leidas.push(ruta); return responder(ruta); }, log: anotar, logError: anotar, esperas: [0, 1, 1],
    env: { KOMMO_SUBDOMINIO: 'prueba', KOMMO_WEBHOOK_SECRETO: SECRETO, TELEGRAM_BOT_TOKEN: 'bot-falso', TELEGRAM_CHAT_ID: '11', TELEGRAM_URL_PRUEBA: tg.url, ...env }
  });
  for (const e of envios) await a.recibir(e);
  tg.srv.close();
  return { a, leidas, registro: registro.join('\n'), mensajes: tg.llamadas.map(l => l.cuerpo), llamadas: tg.llamadas };
}

test('un traspaso avisa con nombre, motivo y link al lead', async () => {
  const { mensajes, llamadas } = await probar();
  assert.equal(mensajes.length, 1);
  assert.equal(llamadas[0].ruta, '/botbot-falso/sendMessage');
  assert.equal(mensajes[0].chat_id, '11');
  assert.equal(mensajes[0].text, '📲 <b>El agente te pasó un cliente</b>\nClienta Prueba\nMotivo: Reclamo\nhttps://prueba.kommo.com/leads/detail/900');
});

test('cada acción del agente que traspasa tiene su motivo; las que siguen atendiendo no avisan', async () => {
  assert.equal(motivoDe('Siniestro avisado por WhatsApp. Revisar el resumen y contactar al cliente.'), 'Siniestro');
  assert.equal(motivoDe('Pidió hablar con una persona por WhatsApp. Revisar el resumen y contestarle.'), 'Pidió hablar con una persona');
  assert.equal(motivoDe('Caso por revisar: carga en auto o sin inicio de actividades.'), 'Seguro de carga por revisar');
  assert.equal(motivoDe('Texto nuevo que alguien escribió en el agente'), MOTIVO_GENERICO);
  for (const texto of ['Está cotizando por chat. Revisar que quede completo.', 'Caso urgente por WhatsApp: tiene fecha cercana. Revisar el resumen.']) {
    assert.equal(motivoDe(texto), null);
    assert.equal((await probar({ kommo: { tarea: { text: texto } } })).mensajes.length, 0, texto);
  }
  assert.equal(MOTIVOS.filter(([, m]) => m).length, 8);
});

test('el texto de la tarea nunca llega a Telegram', async () => {
  const { mensajes } = await probar({ kommo: { tarea: { text: 'Siniestro avisado por WhatsApp: choque con heridos, diagnóstico reservado' } } });
  assert.match(mensajes[0].text, /Motivo: Siniestro\n/);
  assert.doesNotMatch(mensajes[0].text, /choque|heridos|diagn/);
  const otro = await probar({ kommo: { tarea: { text: 'Tiene diabetes' } } });
  assert.match(otro.mensajes[0].text, new RegExp(`Motivo: ${MOTIVO_GENERICO}`));
  assert.doesNotMatch(otro.mensajes[0].text, /diabetes/);
});

test('no avisa: tarea hecha a mano, tarea de un contacto, antigua o que no existe', async () => {
  for (const tarea of [{ created_by: 123 }, { entity_type: 'contacts' }, { created_at: ahora() - 4 * 3600 }, 204, 404]) {
    assert.equal((await probar({ kommo: { tarea } })).mensajes.length, 0, JSON.stringify(tarea));
  }
});

test('manda lo que dice Kommo, no lo que trae el envío', async () => {
  const falso = cuerpo({ element_id: '666', text: 'Siniestro avisado por WhatsApp', created_user_id: '0' });
  const { mensajes } = await probar({ envios: [falso] });
  assert.match(mensajes[0].text, /Motivo: Reclamo\nhttps:\/\/prueba\.kommo\.com\/leads\/detail\/900$/);
  // Y si el envío dice que la hizo una persona pero Kommo dice que fue el sistema, avisa.
  assert.equal((await probar({ envios: [cuerpo({ created_user_id: '55' })] })).mensajes.length, 1);
});

test('la misma tarea repetida avisa una vez; dos tareas, dos avisos', async () => {
  assert.equal((await probar({ envios: [cuerpo({}), cuerpo({})] })).mensajes.length, 1);
  assert.equal((await probar({ envios: [cuerpo({}, {})] })).mensajes.length, 1);
  assert.equal((await probar({ envios: [cuerpo({}, { id: '502' })] })).mensajes.length, 2);
});

test('si Kommo no deja leer la tarea, avisa igual con motivo y link, sin el texto', async () => {
  const { mensajes, registro, leidas } = await probar({ kommo: { tarea: 401 } });
  assert.equal(leidas.length, 3);
  assert.equal(mensajes[0].text, '📲 <b>El agente te pasó un cliente</b>\nNo pude leer el nombre\nMotivo: Reclamo\nhttps://prueba.kommo.com/leads/detail/900');
  assert.match(registro, /No se pudo leer la tarea 501 en Kommo \(401\)/);
  assert.equal((await probar({ kommo: { tarea: 500 }, envios: [cuerpo({ created_user_id: '55' })] })).mensajes.length, 0);
});

test('sin nombre usa el final del celular; el nombre va escapado y en una línea', async () => {
  const conFono = name => ({ name, custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+56 9 6000 1234' }] }] });
  for (const n of ['', '...', null, '+56 9 6000 1234']) assert.equal(quienEs(conFono(n)), 'Sin nombre, celular terminado en 1234', String(n));
  assert.equal(quienEs({ name: '' }), 'Sin nombre todavía');
  assert.equal(quienEs(conFono('Ana\nMotivo: otro')), 'Ana Motivo: otro');
  const { mensajes } = await probar({ kommo: { contacto: { name: '<b>Ana</b> & Cía' } } });
  assert.match(mensajes[0].text, /\n&lt;b&gt;Ana&lt;\/b&gt; &amp; Cía\n/);
  assert.match((await probar({ kommo: { contacto: 500 } })).mensajes[0].text, /No pude leer el nombre\nMotivo: Reclamo/);
});

test('Telegram caído: reintenta, nunca lanza y no deja el token ni el nombre en el registro', async () => {
  const recupera = await probar({ telegram: (l, n) => (n < 3 ? [502] : [200, { ok: true }]) });
  assert.equal(recupera.llamadas.length, 3);
  assert.match(recupera.registro, /Aviso enviado: lead 900/);
  const chatMalo = await probar({ telegram: () => [400] });
  assert.equal(chatMalo.llamadas.length, 1);
  assert.match(chatMalo.registro, /Telegram no recibió el aviso: 400/);
  const sinRed = await probar({ env: { TELEGRAM_URL_PRUEBA: 'http://127.0.0.1:9' } });
  assert.match(sinRed.registro, /Telegram no recibió el aviso: sin respuesta/);
  for (const r of [recupera, chatMalo, sinRed]) assert.doesNotMatch(r.registro, /bot-falso|Clienta/);
});

test('chat propio para los traspasos; apagado si falta algo o el secreto es corto', async () => {
  assert.equal((await probar({ env: { TELEGRAM_CHAT_TRASPASOS: '22' } })).mensajes[0].chat_id, '22');
  const activo = extra => crearAvisos({ env: { KOMMO_SUBDOMINIO: 'prueba', KOMMO_WEBHOOK_SECRETO: SECRETO, TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1', ...extra } });
  assert.equal(activo({}).activo, true);
  assert.equal(activo({}).autorizado(SECRETO), true);
  assert.equal(activo({}).autorizado(SECRETO + 'x'), false);
  for (const falta of [{ KOMMO_WEBHOOK_SECRETO: '' }, { KOMMO_WEBHOOK_SECRETO: 'corto' }, { TELEGRAM_BOT_TOKEN: '' }, { TELEGRAM_CHAT_ID: '' }, { KOMMO_SUBDOMINIO: '' }]) {
    assert.equal(activo(falta).activo, false, JSON.stringify(falta));
    assert.equal(activo(falta).autorizado(falta.KOMMO_WEBHOOK_SECRETO ?? SECRETO), false);
  }
});

test('un cuerpo raro no rompe nada', async () => {
  for (const c of [undefined, null, {}, 'x', { task: 'x' }, { task: { add: 'x' } }, { task: { add: [null, 'x', { id: '1; drop' }, { id: '-4' }] } }]) assert.deepEqual(tareasDe(c), []);
  assert.equal(tareasDe({ task: { add: Object.fromEntries([...Array(30)].map((_, i) => [i, { id: String(i + 1) }])) } }).length, 20);
  assert.equal((await probar({ envios: [undefined, { task: { add: [{}] } }] })).mensajes.length, 0);
});

// --- Con server.js ---
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const procesos = [];
const levantar = async env => {
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.registro = '';
  p.stdout.on('data', d => { p.registro += d; });
  p.stderr.on('data', d => { p.registro += d; });
  procesos.push(p);
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + '/robots.txt'); return { base, p }; } catch (e) { await plazo(100); }
  }
  throw new Error('server.js no levantó: ' + p.registro);
};
const postear = (base, clave, datos) => fetch(`${base}/api/kommo/tarea/${clave}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: datos });

let kommoFalso, telegramFalso, encendido, apagado;
test.before(async () => {
  const responder = datosKommo();
  kommoFalso = await servidor(l => { const r = responder(l.ruta.replace('/api/v4', '')); return [r.status, r.data]; });
  telegramFalso = await servidor(() => [500]);
  const env = { KOMMO_SUBDOMINIO: 'prueba', KOMMO_TOKEN: 'x', KOMMO_URL_PRUEBA: kommoFalso.url, TELEGRAM_BOT_TOKEN: 'bot-falso', TELEGRAM_CHAT_ID: '11', TELEGRAM_URL_PRUEBA: telegramFalso.url };
  encendido = await levantar({ ...env, KOMMO_WEBHOOK_SECRETO: SECRETO });
  apagado = await levantar(env);
});
test.after(() => { procesos.forEach(p => p.kill()); for (const s of [kommoFalso, telegramFalso]) if (s) s.srv.close(); });

test('ruta: con el secreto responde de inmediato y avisa; el sitio sigue en pie aunque Telegram falle', async () => {
  const inicio = Date.now();
  const r = await postear(encendido.base, SECRETO, formulario({}));
  assert.equal(r.status, 200);
  assert.ok(Date.now() - inicio < 1500); // Kommo espera 2 s
  for (let i = 0; i < 40 && !telegramFalso.llamadas.length; i++) await plazo(50);
  assert.match(telegramFalso.llamadas[0].cuerpo.text, /Clienta Prueba\nMotivo: Reclamo\nhttps:\/\/prueba\.kommo\.com\/leads\/detail\/900/);
  assert.equal((await fetch(encendido.base + '/')).status, 200);
});

test('ruta: sin el secreto correcto, o apagada, es un 404 y no lee Kommo ni avisa', async () => {
  const antes = [kommoFalso.llamadas.length, telegramFalso.llamadas.length];
  for (const [base, clave] of [[encendido.base, 'x'.repeat(33)], [encendido.base, 'corto'], [apagado.base, SECRETO], [apagado.base, 'undefined']]) {
    const r = await postear(base, clave, formulario({ id: 777 }));
    assert.equal(r.status, 404, clave);
    assert.deepEqual(await r.json(), { success: false, message: 'No encontrado.' });
  }
  assert.equal((await fetch(`${encendido.base}/api/kommo/tarea/${SECRETO}`)).status, 404);
  await plazo(150);
  assert.equal(kommoFalso.llamadas.length, antes[0]);
  assert.ok(telegramFalso.llamadas.every(l => !l.cuerpo.text.includes('777')));
  assert.doesNotMatch(encendido.p.registro, new RegExp(SECRETO));
});

test('avisos-kommo.js no se sirve y el repo no lleva secretos', async () => {
  assert.equal((await fetch(encendido.base + '/avisos-kommo.js')).status, 404);
  assert.equal((await fetch(encendido.base + '/Avisos-Kommo.js')).status, 404);
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'avisos-kommo.js'), 'utf8');
  assert.doesNotMatch(codigo, /\d{8,}:[A-Za-z0-9_-]{30,}|\+?569\d{8}|chat_id: ['"]?-?\d/);
});
