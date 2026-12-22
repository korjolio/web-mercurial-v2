// Aviso por Telegram cuando el agente de WhatsApp de Kommo le pasa un cliente a una persona (Pepa, 22-12-2026: el correo
// de Kommo llega con un asunto genérico y no puede tener su app). No cambia el aviso de respaldo de los leads del sitio
// (avisarTelegramRespaldo en server.js), que sigue saliendo solo si un lead no llega a Kommo.
//
// Cómo se reconoce un traspaso: las acciones del agente que transfieren crean una tarea en el lead. Kommo la guarda con
// created_by 0 (leído en la API el 22-12-2026); la que crea una persona lleva el id de esa persona y no avisa. El
// texto de la tarea es fijo, está escrito en cada acción del agente, y de ahí sale el motivo (MOTIVOS). Si se cambia
// allá, cambiarlo aquí: mientras tanto el aviso sale igual, con el motivo genérico.
// Kommo no crea tarea cuando la conversación llega al tope de respuestas o de créditos: ese traspaso no avisa por aquí.
//
// Kommo llama a POST /api/kommo/tarea/<secreto> (webhook «tarea agregada», x-www-form-urlencoded, sin firma) y espera
// la respuesta 2 segundos: https://developers.kommo.com/docs/webhooks-general. Se contesta de inmediato y el resto va
// después. Del cuerpo se usa solo el id: la tarea se vuelve a leer en Kommo con el token del sitio, así que un aviso
// falso no llega a Telegram aunque alguien conozca el secreto. Si Kommo no deja leerla (token vencido, caída) se avisa
// igual con lo que mandó: motivo de la lista y link, nunca texto libre. Vale más un aviso escueto que perderlo.
//
// El mensaje lleva lo mínimo: nombre (o el final del celular si el contacto no tiene nombre), motivo y link al lead.
// Nunca el texto de la conversación, datos de salud ni detalles del siniestro.
//
// Variables (solo en Railway, nunca en el repo; sin las tres primeras, la ruta responde 404 y no hace nada):
//   KOMMO_WEBHOOK_SECRETO     al menos 32 letras o números al azar; va al final de la dirección que se pega en Kommo.
//   TELEGRAM_BOT_TOKEN        el mismo bot del respaldo.
//   TELEGRAM_CHAT_TRASPASOS   chat que recibe estos avisos; si falta, TELEGRAM_CHAT_ID (el del respaldo).
//   TELEGRAM_URL_PRUEBA       solo pruebas: un Telegram falso en http://127.0.0.1:PUERTO (otra dirección se ignora).
// Usa además KOMMO_SUBDOMINIO y KOMMO_TOKEN (kommo.js).

const crypto = require('crypto');
const { telefonoE164 } = require('./kommo.js');

// Comienzo del texto de la tarea en cada acción del agente → motivo. null: el agente crea la tarea pero sigue
// atendiendo, no es un traspaso.
const MOTIVOS = [
    ['Siniestro avisado por WhatsApp', 'Siniestro'],
    ['Reclamo por WhatsApp', 'Reclamo'],
    ['Cliente actual por WhatsApp', 'Consulta de un cliente actual'],
    ['Pidió hablar con una persona', 'Pidió hablar con una persona'],
    ['Consulta por WhatsApp sin respuesta', 'Preguntó algo que el agente no sabe'],
    ['Cotizar con los datos del chat', 'Dejó sus datos por chat para cotizar'],
    ['Caso por revisar: desgravamen', 'Desgravamen por revisar'],
    ['Caso por revisar: carga', 'Seguro de carga por revisar'],
    ['Está cotizando por chat', null],
    ['Caso urgente por WhatsApp', null]
];
const MOTIVO_GENERICO = 'Tarea del agente por revisar';

const RECIENTE_S = 3 * 60 * 60; // Kommo reintenta hasta cerca de 1 h 35 min después; algo más viejo no es noticia.
const RECORDAR_MS = 24 * 60 * 60 * 1000;
const PLAZO_TELEGRAM_MS = 5000;
const ESPERAS_MS = [0, 3000, 15000]; // Intentos de lectura en Kommo y de envío a Telegram.
const LARGO_SECRETO = 32;

const plano = v => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const escHtml = v => String(v).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
const idValido = v => (/^[1-9]\d{0,14}$/.test(String(v)) ? Number(v) : null);

/** Motivo del traspaso según el texto de la tarea; null si esa tarea no es un traspaso. */
function motivoDe(texto) {
    const t = plano(texto);
    const fila = MOTIVOS.find(([inicio]) => t.startsWith(plano(inicio)));
    return fila ? fila[1] : MOTIVO_GENERICO;
}

/** Tareas agregadas que trae el cuerpo de Kommo, ya normalizadas. Lo que no calza se descarta. */
function tareasDe(cuerpo) {
    const lista = cuerpo && cuerpo.task && cuerpo.task.add;
    // Con más de 20 elementos el lector de formularios entrega un objeto en vez de un arreglo.
    return Object.values(lista && typeof lista === 'object' ? lista : {}).slice(0, 20).map(t => t && typeof t === 'object' && idValido(t.id) && {
        id: idValido(t.id),
        lead: String(t.element_type) === '2' ? idValido(t.element_id) : null, // 2 = lead
        creador: String(t.created_user_id),
        texto: typeof t.text === 'string' ? t.text : '',
        creada: Number(t.created_at) || 0
    }).filter(Boolean);
}

/** Quién escribió: el nombre del contacto o, si no tiene (entró por WhatsApp), el final de su celular. */
function quienEs(contacto) {
    const nombre = String((contacto && contacto.name) || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80);
    if (/[\p{L}\p{N}]/u.test(nombre) && !/^\+?[\d\s-]{8,}$/.test(nombre)) return nombre;
    const campo = ((contacto && contacto.custom_fields_values) || []).find(f => f && f.field_code === 'PHONE');
    const celular = telefonoE164(campo && campo.values && campo.values[0] && campo.values[0].value).replace(/\D/g, '');
    return celular.length >= 8 ? `Sin nombre, celular terminado en ${celular.slice(-4)}` : 'Sin nombre todavía';
}

function armarMensaje({ quien, motivo, lead, subdominio }) {
    return ['📲 <b>El agente te pasó un cliente</b>', escHtml(quien), `Motivo: ${escHtml(motivo)}`,
        `https://${subdominio}.kommo.com/leads/detail/${lead}`].join('\n');
}

const mismoSecreto = (a, b) => {
    const h = v => crypto.createHash('sha256').update(String(v)).digest();
    return crypto.timingSafeEqual(h(a), h(b));
};

/**
 * `leer(ruta)` es kommo.leer: { ok, status, data }. `esperas` y los registros se cambian solo en las pruebas.
 * recibir(cuerpo) devuelve una promesa que nunca rechaza (un rechazo sin atender botaría el sitio).
 */
function crearAvisos({ leer, env = process.env, log = console.log, logError = console.error, esperas = ESPERAS_MS } = {}) {
    const secreto = String(env.KOMMO_WEBHOOK_SECRETO || '').trim();
    const token = env.TELEGRAM_BOT_TOKEN;
    const chat = env.TELEGRAM_CHAT_TRASPASOS || env.TELEGRAM_CHAT_ID;
    const subdominio = String(env.KOMMO_SUBDOMINIO || '').trim().toLowerCase();
    const urlPrueba = String(env.TELEGRAM_URL_PRUEBA || '').trim();
    const telegram = /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(urlPrueba) ? urlPrueba : 'https://api.telegram.org';
    const secretoOk = new RegExp(`^[A-Za-z0-9_-]{${LARGO_SECRETO},200}$`).test(secreto);
    const activo = Boolean(secretoOk && token && chat && /^[a-z0-9][a-z0-9-]{0,62}$/.test(subdominio));

    const vistas = new Map(); // id de tarea → cuándo se recibió. Evita el doble aviso si Kommo repite el envío.
    const esperar = ms => new Promise(ok => { const r = setTimeout(ok, ms); if (r.unref) r.unref(); });

    // Lectura con reintentos. Devuelve { data } o { noExiste } o { fallo: estado }.
    async function leerKommo(ruta, intentos = esperas) {
        let estado = 'sin respuesta';
        for (const ms of intentos) {
            if (ms) await esperar(ms);
            try {
                const r = await leer(ruta);
                if (r.ok && r.data && r.data.id) return { data: r.data };
                estado = r.status;
            } catch (e) { estado = 'sin respuesta'; }
        }
        return estado === 204 || estado === 404 ? { noExiste: true } : { fallo: estado };
    }

    async function mandar(texto) {
        let estado;
        for (const ms of esperas) {
            if (ms) await esperar(ms);
            const control = new AbortController();
            const reloj = setTimeout(() => control.abort(), PLAZO_TELEGRAM_MS);
            try {
                const r = await fetch(`${telegram}/bot${token}/sendMessage`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: control.signal,
                    body: JSON.stringify({ chat_id: chat, text: texto, parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
                });
                if (r.ok) return true;
                estado = r.status;
                // 400, 401, 403 y 404 no se arreglan repitiendo (chat, token o permiso mal puestos).
                if (estado !== 429 && estado < 500) break;
            } catch (e) { estado = 'sin respuesta'; } // Nunca el mensaje del error: podría traer la dirección con el token.
            finally { clearTimeout(reloj); }
        }
        logError(`[Traspaso] Telegram no recibió el aviso: ${estado}`);
        return false;
    }

    async function avisar(t) {
        const leida = await leerKommo(`/tasks/${t.id}`);
        if (leida.noExiste) return logError(`[Traspaso] La tarea ${t.id} no existe en Kommo; no se avisa`);
        if (leida.fallo) logError(`[Traspaso] No se pudo leer la tarea ${t.id} en Kommo (${leida.fallo}); se avisa con lo que mandó`);
        const d = leida.data;
        const tarea = d ? { lead: d.entity_type === 'leads' ? idValido(d.entity_id) : null, creador: String(d.created_by), texto: d.text, creada: Number(d.created_at) || 0 } : t;
        if (!tarea.lead || tarea.creador !== '0') return; // De una persona, o no es de un lead.
        if (Math.abs(Date.now() / 1000 - tarea.creada) > RECIENTE_S) return;
        const motivo = motivoDe(tarea.texto);
        if (!motivo) return;
        // El nombre es un extra: un solo intento, y si no se puede leer el aviso sale igual.
        const lead = d ? (await leerKommo(`/leads/${tarea.lead}?with=contacts`, [0])).data : null;
        const contactos = (lead && lead._embedded && lead._embedded.contacts) || [];
        const idContacto = idValido((contactos.find(c => c.is_main) || contactos[0] || {}).id);
        const contacto = idContacto ? (await leerKommo(`/contacts/${idContacto}`, [0])).data : null;
        const enviado = await mandar(armarMensaje({ quien: contacto ? quienEs(contacto) : 'No pude leer el nombre', motivo, lead: tarea.lead, subdominio }));
        if (enviado) log(`[Traspaso] Aviso enviado: lead ${tarea.lead}`);
    }

    async function recibir(cuerpo) {
        const ahora = Date.now();
        for (const [id, t] of vistas) if (ahora - t > RECORDAR_MS) vistas.delete(id);
        const nuevas = tareasDe(cuerpo).filter(t => !vistas.has(t.id) && vistas.set(t.id, ahora));
        await Promise.all(nuevas.map(t => avisar(t).catch(() => logError(`[Traspaso] No se pudo avisar la tarea ${t.id}`))));
    }

    return { activo, secretoOk, autorizado: clave => activo && mismoSecreto(clave, secreto), recibir };
}

/** Ruta del webhook. Un secreto malo responde el mismo 404 que cualquier ruta de API que no existe, sin leer el cuerpo. */
function montar(app, { leer, formulario, env = process.env }) {
    const avisos = crearAvisos({ leer, env });
    if (!avisos.activo && env.KOMMO_WEBHOOK_SECRETO) {
        console.warn(`[AVISO] Traspasos por Telegram apagados: ${avisos.secretoOk ? 'falta TELEGRAM_BOT_TOKEN, el chat o KOMMO_SUBDOMINIO' : `KOMMO_WEBHOOK_SECRETO necesita al menos ${LARGO_SECRETO} letras o números`}.`);
    }
    app.post('/api/kommo/tarea/:clave', (req, res, next) => (avisos.autorizado(req.params.clave) ? next() : next('route')), formulario, (req, res) => {
        res.status(200).json({ success: true });
        avisos.recibir(req.body);
    });
    return avisos;
}

module.exports = { crearAvisos, montar, motivoDe, tareasDe, quienEs, armarMensaje, MOTIVOS, MOTIVO_GENERICO };
