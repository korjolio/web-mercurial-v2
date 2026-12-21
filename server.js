require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;

// Railway entrega la IP real del visitante en X-Forwarded-For (la usa la API de conversiones).
app.set('trust proxy', true);

// Middleware
app.use(cors());
app.use(express.json({ limit: '50kb' }));
// JSON mal formado o demasiado grande: 400 genérico, sin registrar el cuerpo (puede traer datos personales).
app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
        return res.status(400).json({ success: false, message: 'Solicitud inválida.' });
    }
    next(err);
});

// Bloquear acceso público a archivos internos del servidor antes de servir estáticos.
// express.static(__dirname) sirve TODO el directorio por defecto (incluído él mismo), así
// que cualquier archivo que no sea un asset público debe listarse acá explícitamente.
const BLOCKED_STATIC_FILES = new Set(['server.js', 'package.json', 'package-lock.json', 'claude.md', 'product.md', 'skills-lock.json', 'atribucion.js', 'transporte-terrestre.js', 'transporte-cotizar.js', 'cotizar-preguntas.js', 'kommo.js']);
app.use((req, res, next) => {
    let requestedPath;
    try {
        requestedPath = decodeURIComponent(req.path).replace(/^\/+/, '');
    } catch (err) {
        return res.status(400).type('text/plain').send('Solicitud inválida.');
    }
    const lowerPath = requestedPath.toLowerCase();
    const isBlockedFile = BLOCKED_STATIC_FILES.has(lowerPath);
    // De instagram/ solo se exponen los JPG exportados por mes: la Content Publishing API los descarga por URL
    const isInstagramMedia = /^instagram\/\d{4}-\d{2}\/[a-z0-9-]+\.jpg$/.test(requestedPath);
    // qa/ guarda capturas y scripts de QA (no son parte del sitio).
    const isNodeModules = lowerPath.startsWith('node_modules/') || lowerPath.startsWith('docs/') || lowerPath.startsWith('tests/')
        || lowerPath.startsWith('qa/')
        || (lowerPath.startsWith('instagram/') && !isInstagramMedia);
    const isDotfile = requestedPath.split('/').some(segment => segment.startsWith('.'));
    if (isBlockedFile || isNodeModules || isDotfile) {
        return res.status(404).end();
    }
    next();
});

// --- www.mercurial.cl → 301 a mercurial.cl, con la misma ruta y query (UTM, gclid, fbclid) ---
// Los dos dominios llegan a este servicio y www respondía 200: Google veía dos copias del sitio.
// Solo GET y HEAD fuera de /api/: un formulario abierto en www antes del despliegue sigue enviando ahí mismo.
// Compara el host exacto, así que localhost, los dominios *.up.railway.app y las pruebas no se redirigen.
// Railway entrega el host pedido en X-Forwarded-Host (lo lee req.hostname por el trust proxy).
// Caché de 1 hora: un 301 sin plazo queda guardado en el navegador y no se podría corregir.
const HOST_WWW = 'www.mercurial.cl';
const ORIGEN_SITIO = 'https://mercurial.cl';
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (String(req.hostname || '').toLowerCase() !== HOST_WWW) return next();
    if (req.path.toLowerCase().startsWith('/api/') || !req.originalUrl.startsWith('/')) return next();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.redirect(301, ORIGEN_SITIO + req.originalUrl);
});

// --- Rutas limpias con mayúsculas o barra final (/Consultas-y-Reclamos, /terminos/) → 301 a minúsculas sin barra
// final, conservando la query: Google veía URL duplicadas con 200. Solo rutas sin extensión (los archivos se sirven
// tal cual) y fuera de /api/.
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path;
    if (p === '/' || p.startsWith('/api/') || path.extname(p) || !/^[A-Za-z0-9/_-]+$/.test(p)) return next();
    const destino = p.toLowerCase().replace(/\/+$/, '') || '/';
    if (destino === p) return next();
    const q = req.originalUrl.indexOf('?');
    res.redirect(301, destino + (q >= 0 ? req.originalUrl.slice(q) : ''));
});

// --- Los .html que tienen ruta limpia redirigen 301 a ella (evita URL duplicadas en Google); conserva la query ---
const RUTA_LIMPIA = {
    'index.html': '/',
    'seguro-flotas.html': '/seguros/flotas',
    'seguro-transporte.html': '/seguros/transporte',
    'seguro-incendio.html': '/seguros/incendio',
    'seguro-colectivos-salud.html': '/seguros/colectivos-de-salud',
    'seguro-accidentes-personales.html': '/seguros/accidentes-personales',
    'seguro-carga-comex.html': '/seguros/transporte/importaciones-exportaciones',
    'seguro-transporte-poliza-anual.html': '/seguros/transporte/poliza-anual',
    'preguntas-frecuentes-transporte.html': '/seguros/transporte/preguntas-frecuentes',
    'preguntas-frecuentes-auto.html': '/seguro-auto/preguntas-frecuentes',
    'desgravamen.html': '/desgravamen-rechazado',
    'consultas.html': '/consultas-y-reclamos',
    'siniestros.html': '/siniestros',
    'privacidad.html': '/politica-privacidad',
    'terminos.html': '/terminos',
    'quienes-somos.html': '/quienes-somos',
    'seguro-auto.html': '/seguro-auto',
    'seguro-responsabilidad-civil.html': '/seguros/responsabilidad-civil',
    'seguro-obras.html': '/seguros/construccion',
    'cotizar-incendio.html': '/cotizar-incendio',
    'cotizar-transporte.html': '/cotizar-transporte',
    // Formulario pyme renombrado a incendio el 15-12-2026: el .html viejo va directo a la ruta nueva.
    'cotizar-pyme.html': '/cotizar-incendio',
};
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const destino = RUTA_LIMPIA[req.path.replace(/^\/+/, '').toLowerCase()];
    if (!destino) return next();
    const q = req.originalUrl.indexOf('?');
    res.redirect(301, destino + (q >= 0 ? req.originalUrl.slice(q) : ''));
});

// --- Caché ---
// HTML: no-cache (el navegador y Cloudflare revalidan con ETag/Last-Modified en cada visita).
// /src/** con ?v=N: un año e immutable (al cambiar el archivo se sube el ?v=, así que nunca queda viejo).
// /src/** sin ?v=: imágenes y fuentes 30 días (si cambias una foto, cámbiale el nombre); css/js/datos 4 horas.
const CACHE_HTML = 'no-cache';
const CACHE_VERSIONADO = 'public, max-age=31536000, immutable';
const CACHE_MEDIOS = 'public, max-age=2592000';
const CACHE_SIN_VERSION = 'public, max-age=14400';
app.use((req, res, next) => {
    // Rutas limpias (sin extensión) y la 404: siempre revalidar. send/sendFile no pisan una cabecera ya puesta.
    if ((req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api/') && !path.extname(req.path)) {
        res.setHeader('Cache-Control', CACHE_HTML);
    }
    next();
});
// El mime de express 4 no conoce AVIF: sin esto se serviría como application/octet-stream.
express.static.mime.define({ 'image/avif': ['avif'] });
function cabecerasCache(res, filePath) {
    const rel = path.relative(__dirname, filePath).split(path.sep).join('/');
    if (rel.endsWith('.html')) return res.setHeader('Cache-Control', CACHE_HTML);
    if (!rel.startsWith('src/')) return;
    if (res.req && res.req.query && res.req.query.v) return res.setHeader('Cache-Control', CACHE_VERSIONADO);
    const medio = /\.(avif|webp|jpe?g|png|gif|svg|ico|woff2?)$/i.test(rel);
    res.setHeader('Cache-Control', medio ? CACHE_MEDIOS : CACHE_SIN_VERSION);
}

app.use(express.static(__dirname, { setHeaders: cabecerasCache })); // Servir archivos estáticos (index.html, etc.)

// --- Antiguas landings de Google Ads (eliminadas el 09-11-2026): redirigen para no romper links viejos ---
// Conservan la query string: los links viejos de anuncios traen UTM y gclid que el sitio necesita para marcar el lead.
const conQuery = (req, destino) => destino + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '');
app.get(['/condominio', '/condominio.html'], (req, res) => res.redirect(301, conQuery(req, '/')));
app.get(['/transporte', '/transporte.html'], (req, res) => res.redirect(301, conQuery(req, '/seguros/transporte')));
// Seguro de mascotas: retirado del sitio el 30-11-2026 (no hay página de personas, va a la portada).
app.get(['/seguro-mascotas', '/mascotas', '/mascotas.html'], (req, res) => res.redirect(301, conQuery(req, '/')));
// ai.txt se retiró el 21-12-2026: repetía el contenido de llms.txt, que queda como único archivo para asistentes de IA.
app.get('/ai.txt', (req, res) => res.redirect(301, '/llms.txt'));

// --- Páginas de cada seguro (sitio nuevo, octubre 2026) ---
app.get('/seguros/flotas', (req, res) => res.sendFile('seguro-flotas.html', { root: __dirname }));
app.get('/seguros/transporte', (req, res) => res.sendFile('seguro-transporte.html', { root: __dirname }));
app.get('/seguros/incendio', (req, res) => res.sendFile('seguro-incendio.html', { root: __dirname }));
app.get('/seguros/colectivos-de-salud', (req, res) => res.sendFile('seguro-colectivos-salud.html', { root: __dirname }));
// Accidentes personales para los trabajadores de una empresa (21-12-2026).
app.get('/seguros/accidentes-personales', (req, res) => res.sendFile('seguro-accidentes-personales.html', { root: __dirname }));
// Responsabilidad civil (15-12-2026): general, profesional, de productos y patronal. Formulario genérico de cotización.
app.get('/seguros/responsabilidad-civil', (req, res) => res.sendFile('seguro-responsabilidad-civil.html', { root: __dirname }));
// Obras (21-12-2026): todo riesgo construcción (TRC), con el formulario por pasos.
app.get('/seguros/construccion', (req, res) => res.sendFile('seguro-obras.html', { root: __dirname }));
// Seguro de carga para importaciones y exportaciones (certificado por embarque; indexable, en sitemap.xml).
app.get('/seguros/transporte/importaciones-exportaciones', (req, res) => res.sendFile('seguro-carga-comex.html', { root: __dirname }));
// Certificado por embarque: formulario retirado el 21-12-2026; el cotizador es el único formulario de carga. Los links
// viejos (anuncios, Google) van a la elección Importación / Exportación, o directo a la rama si traían ?operacion=.
// Conserva el resto de la query (UTM, gclid, fbclid, ref).
app.get(['/seguros/transporte/certificado', '/seguro-carga-certificado.html'], (req, res) => {
    const q = new URLSearchParams(conQuery(req, ''));
    const operacion = (q.get('operacion') || '').toLowerCase();
    q.delete('operacion');
    q.delete('tipo');
    const resto = q.toString();
    const tipo = /^import/.test(operacion) ? 'importacion' : /^export/.test(operacion) ? 'exportacion' : 'comex';
    res.redirect(301, `/cotizar-transporte?tipo=${tipo}${resto ? '&' + resto : ''}`);
});
// Página de póliza anual (límite máximo / STP).
app.get('/seguros/transporte/poliza-anual', (req, res) => res.sendFile('seguro-transporte-poliza-anual.html', { root: __dirname }));
// Preguntas frecuentes por línea (las páginas de producto muestran solo las 4 más decisivas)
app.get('/seguros/transporte/preguntas-frecuentes', (req, res) => res.sendFile('preguntas-frecuentes-transporte.html', { root: __dirname }));
app.get('/seguro-auto/preguntas-frecuentes', (req, res) => res.sendFile('preguntas-frecuentes-auto.html', { root: __dirname }));

// --- Página de producto: seguro de desgravamen rechazado (personas; indexable, en sitemap.xml) ---
app.get('/desgravamen-rechazado', (req, res) => res.sendFile('desgravamen.html', { root: __dirname }));

// --- Botón final del formulario instantáneo de Meta: Meta no acepta enlaces wa.me, así que pasa por aquí.
// El texto lleva "DH-META" para reconocer la campaña. Solo lo usa ese formulario: la página enlaza a wa.me directo, así
// no marca como campaña a quien llegó por otra vía. No afirma el rechazo: el visitante cuenta su caso.
app.get('/wa/desgravamen', (req, res) => res.redirect(302, 'https://wa.me/56934364934?text=' +
    encodeURIComponent('Hola Mercurial, quiero consultar por el seguro de desgravamen (ref: DH-META)')));

// --- Consultas y reclamos de clientes (formulario → correo) ---
app.get('/consultas-y-reclamos', (req, res) => res.sendFile('consultas.html', { root: __dirname }));

// --- Siniestros (21-12-2026): qué hacer después y aviso a Mercurial (tipo «siniestro» en /api/contacto) ---
app.get('/siniestros', (req, res) => res.sendFile('siniestros.html', { root: __dirname }));
app.get('/siniestro', (req, res) => res.redirect(301, conQuery(req, '/siniestros')));

// --- Ruta limpia para Política de Privacidad (requerida por Meta for Developers / WhatsApp Business API) ---
app.get('/politica-privacidad', (req, res) => res.sendFile('privacidad.html', { root: __dirname }));
app.get('/privacidad', (req, res) => res.redirect(301, conQuery(req, '/politica-privacidad')));

// --- Términos y condiciones ---
app.get('/terminos', (req, res) => res.sendFile('terminos.html', { root: __dirname }));

// --- Quiénes somos: datos de la empresa y registro CMF (indexable, en sitemap.xml) ---
app.get('/quienes-somos', (req, res) => res.sendFile('quienes-somos.html', { root: __dirname }));

// --- Seguro de auto para personas: página de producto (indexable) ---
app.get('/seguro-auto', (req, res) => res.sendFile('seguro-auto.html', { root: __dirname }));
// Promoción de noviembre 2026 (2 cuotas gratis): venció el 30-11-2026 y la página se retiró el 01-12-2026.
// Los links viejos (anuncios, WhatsApp) van a la página de producto conservando la query string.
app.get(['/seguro-auto/promocion', '/seguro-auto-promo.html'], (req, res) => res.redirect(301, conQuery(req, '/seguro-auto')));

// --- Formulario de seguro de incendio para pymes (antecedentes para cotizar; el lead va a Kommo) ---
// Hasta el 15-12-2026 estaba en /cotizar-pyme: los links viejos (anuncios con UTM) redirigen conservando la query.
// El endpoint (/api/cotizaciones/pyme) no cambia.
app.get('/cotizar-incendio', (req, res) => res.sendFile('cotizar-incendio.html', { root: __dirname }));
app.get('/cotizar-pyme', (req, res) => res.redirect(301, conQuery(req, '/cotizar-incendio')));

// --- Cotizador de transporte (16-12-2026): un formulario con stepper para póliza anual terrestre, viaje específico,
// importación y exportación (?tipo=anual|viaje|importacion|exportacion). Indexable, en sitemap.xml. Envía a /api/contacto.
app.get('/cotizar-transporte', (req, res) => res.sendFile('cotizar-transporte.html', { root: __dirname }));

// --- API de conversiones de Meta (copia de servidor de los eventos del píxel, src/js/meta.js) ---
// Sin META_CAPI_TOKEN el sitio funciona igual y solo queda el píxel del navegador.
// META_TEST_EVENT_CODE (opcional) manda los eventos a "Probar eventos" del Administrador de eventos.
const META_PIXEL_ID = process.env.META_PIXEL_ID || '1129934969998097';
const META_CAPI_TOKEN = process.env.META_CAPI_TOKEN;
const META_API_VERSION = process.env.META_API_VERSION || 'v24.0';
const META_TEST_EVENT_CODE = process.env.META_TEST_EVENT_CODE;

if (!META_CAPI_TOKEN) {
    console.warn('[AVISO] META_CAPI_TOKEN no definida: los eventos de Meta solo saldrán del píxel del navegador.');
}

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const metaNorm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

function metaPhone(v) {
    let digits = String(v || '').replace(/\D/g, '');
    if (digits.length === 9) digits = `56${digits}`; // celular chileno sin código de país
    return digits.length >= 10 ? digits : '';
}

function metaCookie(req, name) {
    const match = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : undefined;
}

// Datos del cliente: los de contacto van con hash SHA-256; IP, UA y cookies del píxel, en claro.
// fbc: sin cookie _fbc se usa el armado desde el fbclid de la URL de llegada (metaFbcDesdeClic).
function metaUserData(req, { email, phone, firstName, lastName, city, fbc } = {}) {
    const hashed = { em: metaNorm(email), ph: metaPhone(phone), fn: metaNorm(firstName), ln: metaNorm(lastName), ct: metaNorm(city).replace(/[^\p{L}]/gu, '') };
    const userData = {
        client_ip_address: req.ip,
        client_user_agent: req.get('user-agent'),
        fbp: metaCookie(req, '_fbp'),
        fbc: metaCookie(req, '_fbc') || fbc
    };
    Object.entries(hashed).forEach(([k, v]) => { if (v) userData[k] = [sha256(v)]; });
    if (userData.em || userData.ph) userData.country = [sha256('cl')];
    Object.keys(userData).forEach(k => userData[k] === undefined && delete userData[k]);
    return userData;
}

// Nunca bloquea ni rompe la respuesta al visitante: se llama sin await y solo deja log si falla.
async function enviarEventoMeta(req, { eventName, eventId, eventSourceUrl, userData, customData }) {
    if (!META_CAPI_TOKEN) return;
    const body = {
        data: [{
            event_name: eventName,
            event_time: Math.floor(Date.now() / 1000),
            event_id: eventId,
            event_source_url: eventSourceUrl || req.get('referer'),
            action_source: 'website',
            user_data: metaUserData(req, userData),
            custom_data: customData || {}
        }]
    };
    if (META_TEST_EVENT_CODE) body.test_event_code = META_TEST_EVENT_CODE;
    try {
        const { data } = await axios.post(`https://graph.facebook.com/${META_API_VERSION}/${META_PIXEL_ID}/events`, body, {
            params: { access_token: META_CAPI_TOKEN },
            timeout: 5000
        });
        // Una línea por evento: es la única forma de confirmar en los logs de Railway que Meta lo recibió.
        console.log(`[Meta] ${eventName} recibido por Meta (events_received=${data?.events_received}, event_id=${eventId})`);
    } catch (error) {
        console.error(`[Meta] No se pudo enviar ${eventName}:`, JSON.stringify(error.response?.data || error.message).slice(0, 500));
    }
}

const META_EVENTOS_NAVEGADOR = new Set(['ViewContent', 'Contact', 'CustomizeProduct']);
const metaEventIdValido = (v) => typeof v === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(v);

// fbc a partir del fbclid con que llegó el visitante (src/js/atribucion.js lo guarda 90 días), para atribuir el
// Lead al anuncio aunque no haya cookie _fbc. Formato de Meta: fb.1.<ms del clic>.<fbclid>.
// La hora de llegada solo se acepta si es de los últimos 90 días; si no, se usa la actual.
function metaFbcDesdeClic(fbclid, llegada) {
    if (typeof fbclid !== 'string' || !/^[A-Za-z0-9_-]{10,500}$/.test(fbclid)) return undefined;
    const ahora = Date.now(), t = Number(llegada);
    const ms = Number.isInteger(t) && t <= ahora && ahora - t < 90 * 24 * 3600 * 1000 ? t : ahora;
    return `fb.1.${ms}.${fbclid}`;
}

// Copia de servidor de los eventos sin formulario (los Lead salen de sus propios endpoints).
// sendBeacon manda el cuerpo como text/plain en algunos navegadores; express.json lo ignora.
app.post('/api/meta/evento', express.text({ type: 'text/plain', limit: '4kb' }), (req, res) => {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const { eventName, eventId, eventSourceUrl, customData } = body || {};
    if (!META_EVENTOS_NAVEGADOR.has(eventName) || !metaEventIdValido(eventId)) return res.status(400).end();
    if (!metaPermitido(ipCliente(req))) return res.status(429).end();
    const custom = {};
    if (customData && typeof customData.content_name === 'string') custom.content_name = customData.content_name.slice(0, 100);
    if (customData && typeof customData.contact_channel === 'string') custom.contact_channel = customData.contact_channel.slice(0, 20);
    enviarEventoMeta(req, {
        eventName, eventId,
        eventSourceUrl: typeof eventSourceUrl === 'string' ? eventSourceUrl.slice(0, 500) : undefined,
        customData: custom
    });
    res.status(204).end();
});

// --- Endpoint: formularios de la portada (cotización, consulta, reclamo) -> correo ---
// Se envían por SMTP: Resend (SMTP_HOST=smtp.resend.com, SMTP_USER=resend, SMTP_PASS=clave de Resend)
// o Google Workspace (contraseña de aplicación). MAIL_FROM fija el remitente (ej. avisos@mercurial.cl);
// sin MAIL_FROM se usa SMTP_USER.
// Sin SMTP_USER/SMTP_PASS el endpoint responde 503 y la página ofrece WhatsApp.
// MAIL_DRY_RUN=1 arma el correo sin enviarlo (pruebas locales): nunca usarlo en producción.
const nodemailer = require('nodemailer');
const MAIL_TO = process.env.MAIL_TO || 'contacto@mercurial.cl';
// Los contactos de seguro de auto van directo a la casilla de quien los atiende; el resto, a MAIL_TO.
const MAIL_TO_AUTO = process.env.MAIL_TO_AUTO || 'ppbugueno@mercurial.cl';
// Reclamos de clientes (Circular CMF N° 2131): desde el 03-12-2026 van a contacto@mercurial.cl (reclamos@ se eliminó).
const MAIL_TO_RECLAMOS = process.env.MAIL_TO_RECLAMOS || 'contacto@mercurial.cl';
// Avisos de siniestro: casilla propia si se define; si no, la misma de los demás formularios.
const MAIL_TO_SINIESTROS = process.env.MAIL_TO_SINIESTROS || MAIL_TO;
const MAIL_DRY_RUN = process.env.MAIL_DRY_RUN === '1';
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const MAIL_FROM = process.env.MAIL_FROM || SMTP_USER || MAIL_TO;
const mailer = MAIL_DRY_RUN
    ? nodemailer.createTransport({ jsonTransport: true })
    : (SMTP_USER && SMTP_PASS)
        ? nodemailer.createTransport({
            host: process.env.SMTP_HOST || 'smtp.gmail.com',
            port: Number(process.env.SMTP_PORT || 465),
            secure: Number(process.env.SMTP_PORT || 465) === 465,
            auth: { user: SMTP_USER, pass: SMTP_PASS }
        })
        : null;

if (!mailer) {
    console.warn('[AVISO] SMTP_USER/SMTP_PASS no definidas: /api/contacto responderá 503.');
} else if (MAIL_DRY_RUN) {
    // Solo en pruebas locales: deja en el log a quién iría y el asunto (sin el cuerpo), para verificar los respaldos.
    const enviarReal = mailer.sendMail.bind(mailer);
    mailer.sendMail = opts => { console.log(`[Correo DRY-RUN] → ${opts.to} · ${opts.subject}`); return enviarReal(opts); };
}

// Leads web → Kommo (kommo.js), desde el 21-12-2026 el destino de todos los leads (Pepa: «manda todos los leads a
// Kommo»). Se quitaron el motor de leads (motor.js) y Chatwoot (chatwoot.js): Chatwoot ya no existe.
// Sin KOMMO_SUBDOMINIO/KOMMO_TOKEN los leads siguen solo por correo; si Kommo falla, sale el correo de respaldo.
const { crearKommo, camposContacto, camposPyme } = require('./kommo.js');
const kommo = crearKommo();
if (!kommo.configurado && !kommo.dryRun) {
    console.warn('[AVISO] KOMMO_SUBDOMINIO/KOMMO_TOKEN no definidas: los leads web van solo por correo.');
}
// Los avisos de siniestro son de clientes, no ventas: pueden ir a su propio embudo (KOMMO_PIPELINE_SINIESTROS y, si se
// quiere, KOMMO_STATUS_SINIESTROS). Sin esas variables entran al embudo de siempre, separados solo por la etiqueta.
const kommoSiniestros = !process.env.KOMMO_PIPELINE_SINIESTROS ? kommo : require('./kommo.js').crearKommo({
    ...process.env, KOMMO_PIPELINE_ID: process.env.KOMMO_PIPELINE_SINIESTROS, KOMMO_STATUS_ID: process.env.KOMMO_STATUS_SINIESTROS || ''
});
// Etiquetas de Kommo por formulario: «web», el ramo y la fuente de la visita (utm_source o la deducida).
function etiquetasKommo(b, otroRamo, fuente) {
    // Siniestro: sin la etiqueta del ramo, para que no aparezca al filtrar las ventas de ese ramo.
    if (b.tipo === 'siniestro') return ['web', 'siniestro', `siniestro-${SEGUROS_SINIESTRO[b.seguro]}`];
    const ramo = b.tipo === 'auto' ? 'auto'
        : b.tipo === 'carga' || b.tipo === 'certificado' ? 'transporte'
        : otroRamo || b.tipo;
    const sub = b.tipo === 'certificado' ? 'certificado' : b.tipo === 'carga' && typeof b.ref === 'string' ? b.ref : '';
    // Campaña de Meta de desgravamen (lista blanca), como antes en el motor.
    const campana = b.tipo === 'desgravamen' && b.ref === 'DH-META' ? 'dh-meta' : '';
    // Desgravamen que no cumple los requisitos: el lead se guarda igual, separado con esta etiqueta.
    const alcance = b.tipo === 'desgravamen' && fueraDeAlcanceDesgravamen(b) ? 'fuera-de-alcance' : '';
    return ['web', ramo, sub, campana, alcance, fuente].filter(Boolean);
}

const SEGUROS_CONTACTO = ['Flotas', 'Transporte', 'Incendio', 'Responsabilidad civil', 'Obras', 'Colectivo de salud', 'Condominio', 'Otro'];
// Ramo de cada seguro del formulario genérico: etiqueta del lead en Kommo (etiquetasKommo).
const PRODUCTO_RAMO = { Flotas: 'flotas', Transporte: 'transporte', Incendio: 'incendio', 'Responsabilidad civil': 'responsabilidad_civil', Obras: 'obras', 'Colectivo de salud': 'colectivos', Condominio: 'condominio', Otro: 'otro' };
const TIPOS_CONTACTO = { cotizacion: 'Cotización', consulta: 'Consulta', reclamo: 'Reclamo', desgravamen: 'Desgravamen hipotecario', carga: 'Seguro de carga internacional', certificado: 'Certificado de carga (anuncio)', auto: 'Seguro de auto', siniestro: 'Aviso de siniestro' };
// Aviso de siniestro (/siniestros): seguros del formulario → final de la etiqueta en Kommo. Deben calzar con siniestros.html.
const SEGUROS_SINIESTRO = { 'Vehículo o flota': 'vehiculo', 'Transporte de carga': 'transporte', 'Incendio o daño en un local': 'incendio', 'Responsabilidad civil (daño a terceros)': 'rc', 'Accidentes personales': 'accidentes', 'Otro o no sé': 'otro' };
// Fecha AAAA-MM-DD que existe y no es posterior a hoy en Chile.
const fechaPasadaOk = v => {
    if (typeof v !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(v + 'T12:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === v && v <= new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
};
// Patente chilena sin puntos ni guiones: 6 caracteres en autos (ABCD12 o AB1234), 5 en motos.
const patenteLimpia = v => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const patenteOk = v => /^(?=.*\d)[A-Z0-9]{5,6}$/.test(patenteLimpia(v));
// Auto nuevo (0 km, sin patente): año de 4 dígitos, entre 2000 y el año siguiente al próximo.
const anioOk = v => /^\d{4}$/.test(String(v || '').trim()) && Number(v) >= 2000 && Number(v) <= new Date().getFullYear() + 2;
const autoNuevoTxt = b => [b.marca, b.modelo, b.anio].map(v => String(v || '').trim()).join(' ');
// RUT chileno: 7 u 8 dígitos más el dígito verificador (módulo 11). Llega con o sin puntos y guion.
const rutLimpio = v => (typeof v === 'string' && v.length <= 20 ? v.replace(/[^0-9kK]/g, '').toUpperCase() : '');
const rutOk = v => {
    const c = rutLimpio(v);
    if (!/^\d{7,8}[0-9K]$/.test(c)) return false;
    let suma = 0, factor = 2;
    for (let i = c.length - 2; i >= 0; i--) { suma += Number(c[i]) * factor; factor = factor === 7 ? 2 : factor + 1; }
    const dv = 11 - (suma % 11);
    return c.slice(-1) === (dv === 11 ? '0' : dv === 10 ? 'K' : String(dv));
};
// Comuna de la lista oficial (la misma que carga el navegador), sin distinguir mayúsculas ni tildes.
const sinTildes = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const COMUNAS_CL = new Map(require('./src/data/comunas.json').map(c => [sinTildes(c.comuna), c.comuna]));
const comunaOficial = v => (typeof v === 'string' && v.length <= 80 ? COMUNAS_CL.get(sinTildes(v)) : undefined);
const rutConFormato = v => { const c = rutLimpio(v); return c.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + c.slice(-1); };
// Formularios de carga (tipo «carga»): /seguros/transporte/importaciones-exportaciones (Importo/Exporto) y
// /seguros/transporte/poliza-anual (Importo/Exporto/Nacional). Listas cerradas: deben calzar con esos HTML.
const OPERACIONES_CARGA = ['Importo', 'Exporto', 'Nacional'];
const EMBARQUES_CARGA = ['1 a 5', '6 a 12', '13 a 30', 'Más de 30'];
const VALORES_CARGA = ['Hasta US$20.000', 'US$20.000 a 100.000', 'US$100.000 a 300.000', 'Más de US$300.000'];
const ASEGURA_HOY_CARGA = ['Agente de aduana', 'Forwarder', 'Lo incluye mi proveedor', 'No aseguro'];
const FUENTES_CARGA = ['Google (búsqueda)', 'Google (respuesta de IA)', 'ChatGPT u otra IA', 'Facebook o Instagram', 'LinkedIn', 'Recomendación', 'Otro'];
// Situación del crédito en el formulario de desgravamen (sin datos de salud).
const SITUACIONES_CREDITO = ['Compra con crédito hipotecario nuevo', 'Refinanciamiento o portabilidad', 'Cambiar solo el seguro, sin refinanciar', 'Cobrar o reclamar un seguro'];
const RECHAZOS_DESGRAVAMEN = ['Sí, me lo rechazaron', 'Todavía no lo solicito', 'No, me lo aprobaron'];
// Banco donde rechazaron el seguro. Pepa, 21-12-2026: es únicamente para desgravámenes hipotecarios rechazados en estos bancos.
const BANCOS_DESGRAVAMEN = ['Santander', 'Banco de Chile', 'Itaú', 'BancoEstado', 'Banco Internacional', 'Consorcio', 'Otro'];
// Capital asegurado = monto del crédito (confirmado por Pepa); mínimo UF 2.000 según la ficha. "No lo sé" pasa a revisión humana.
const CAPITALES_DESGRAVAMEN = ['Menos de UF 2.000', 'Desde UF 2.000', 'No lo sé, necesito orientación'];
// Tramo de edad y plazo del crédito, según los rangos de ingreso de la presentación de la compañía (21-12-2026): 18 a 70
// años con plazo de 10, 15 o 20; hasta 60 con 25; hasta 55 con 30. "Otro plazo" y "No lo sé" pasan a revisión humana.
const EDADES_DESGRAVAMEN = ['18 a 55 años', '56 a 60 años', '61 a 70 años', '71 años o más'];
const PLAZOS_DESGRAVAMEN = ['10 años', '15 años', '20 años', '25 años', '30 años', 'Otro plazo', 'No lo sé, necesito orientación'];
// Casos fuera del alcance: se reciben igual (Kommo con la etiqueta «fuera-de-alcance» y correo), pero no cuentan como
// Lead en Meta. Devuelve los motivos; vacío = dentro del alcance. Misma regla que el aviso de desgravamen.html.
const motivosFueraDesgravamen = b => [
    ['Cambiar solo el seguro, sin refinanciar', 'Cobrar o reclamar un seguro'].includes(b.situacion) && 'no es compra ni refinanciamiento',
    b.rechazo !== 'Sí, me lo rechazaron' && 'sin rechazo previo',
    b.banco === 'Otro' && 'banco no indicado',
    b.capital === 'Menos de UF 2.000' && 'crédito menor a UF 2.000',
    b.edad === '71 años o más' && 'mayor de 70 años',
    ((b.edad === '56 a 60 años' && b.plazo_credito === '30 años')
        || (b.edad === '61 a 70 años' && ['25 años', '30 años'].includes(b.plazo_credito))) && 'plazo mayor al permitido para su edad'
].filter(Boolean);
const fueraDeAlcanceDesgravamen = b => motivosFueraDesgravamen(b).length > 0;

// Límite simple por IP para frenar envíos automáticos (5 por 10 minutos).
const contactoPorIp = new Map();
const VENTANA_CONTACTO = 10 * 60 * 1000;
// IP para el límite: la última entrada de X-Forwarded-For es la que agrega el proxy de Railway;
// las anteriores las puede escribir el propio cliente.
const ipCliente = req => (req.ips && req.ips.length ? req.ips[req.ips.length - 1] : req.ip) || 'desconocida';
// Límites separados para el formulario pyme (reenvía al CRM) y los eventos de Meta.
function crearLimite(maximo, ventana) {
    const porIp = new Map();
    return ip => {
        const ahora = Date.now();
        if (porIp.size > 5000) for (const [k, ts] of porIp) if (!ts.some(t => ahora - t < ventana)) porIp.delete(k);
        const recientes = (porIp.get(ip) || []).filter(t => ahora - t < ventana);
        if (recientes.length >= maximo) { porIp.set(ip, recientes); return false; }
        recientes.push(ahora);
        porIp.set(ip, recientes);
        return true;
    };
}
const pymePermitido = crearLimite(5, VENTANA_CONTACTO);
const metaPermitido = crearLimite(60, VENTANA_CONTACTO);

// Listas cerradas del formulario de certificado por embarque (/seguros/transporte/certificado), retirado el 21-12-2026.
// Se sigue aceptando el envío para no perder el lead de quien tenía la página abierta; se puede borrar en unas semanas.
// Desde el 21-12-2026 ya no hay precio automático (Pepa: «sin precio, desconecta las automatizaciones, lo haremos en
// Kommo»): se quitaron la tarifa, el dólar observado y el correo con la cotización al cliente.
const OPERACIONES_CERTIFICADO = ['Importación', 'Exportación', 'Nacional'];
const MEDIOS_CARGA = ['Marítimo', 'Aéreo', 'Terrestre'];
const EMBALAJES_CARGA = ['Contenedor completo (FCL)', 'Contenedor consolidado (LCL)', 'Cajas o pallets', 'Camión cerrado', 'Otro'];
const numCl = (x, dec = 0) => Number(x).toLocaleString('es-CL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const valorUsd = v => { const n = Number(String(v ?? '').replace(/[^\d]/g, '')); return Number.isFinite(n) ? n : 0; };
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
let ultimaLimpiezaContacto = 0;
function contactoPermitido(ip) {
    const ahora = Date.now();
    // Limpieza acotada (como máximo una vez por minuto): se borran solo las IP sin envíos en la ventana.
    if (contactoPorIp.size > 5000 && ahora - ultimaLimpiezaContacto > 60 * 1000) {
        ultimaLimpiezaContacto = ahora;
        for (const [k, ts] of contactoPorIp) if (!ts.some(t => ahora - t < VENTANA_CONTACTO)) contactoPorIp.delete(k);
    }
    const recientes = (contactoPorIp.get(ip) || []).filter(t => ahora - t < VENTANA_CONTACTO);
    // Se guardan como máximo 5 envíos por IP; los intentos rechazados no se acumulan.
    if (recientes.length >= 5) { contactoPorIp.set(ip, recientes); return false; }
    recientes.push(ahora);
    contactoPorIp.set(ip, recientes);
    return true;
}

// Atribución (UTM, clics de anuncios, referencia, llegada): validación y textos en atribucion.js.
const atribucion = require('./atribucion');
// Póliza anual de transporte terrestre: listas de ANS/BCI, validación y clasificación en línea / suscripción.
const terrestre = require('./transporte-terrestre');
// Cotizador de transporte (/cotizar-transporte): ramas viaje específico, importación y exportación.
const cotTransporte = require('./transporte-cotizar');
// Formularios por pasos de flotas, responsabilidad civil, obras y colectivos.
const preguntas = require('./cotizar-preguntas');
const { paginaLimpia } = atribucion;

// Celular chileno: 9 dígitos que parten con 9, con o sin 56. Todos los formularios lo exigen (QA 15-12-2026), porque
// la respuesta va por WhatsApp (antes, además, el motor de leads rechazaba los fijos).
const celOk = v => typeof v === 'string' && v.length <= 20 && /^9\d{8}$/.test(v.replace(/\D/g, '').replace(/^56(?=\d{9}$)/, ''));

function validarContacto(b) {
    const errors = [];
    const txt = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
    const optTxt = (v, max) => v === undefined || v === '' || (typeof v === 'string' && v.length <= max);
    const correoOk = v => typeof v === 'string' && v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

    if (!b || typeof b !== 'object' || !TIPOS_CONTACTO[b.tipo]) return ['tipo'];
    if (b.tipo === 'cotizacion') {
        if (!SEGUROS_CONTACTO.includes(b.seguro)) errors.push('seguro');
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!celOk(b.telefono)) errors.push('telefono');
        // La barra de la portada pide solo seguro, empresa y teléfono; el formulario completo suma nombre y correo.
        if (!optTxt(b.nombre, 120)) errors.push('nombre');
        if (b.correo && !correoOk(b.correo)) errors.push('correo');
        // Formularios por pasos (flotas, RC, colectivos). Sin respuestas (barra de la portada) no agrega errores.
        errors.push(...preguntas.validar(b));
    } else if (b.tipo === 'carga' && b.ref === 'POLIZA-ANUAL') {
        // Póliza anual de transporte terrestre (16-12-2026): carga, camiones y contratante (transporte-terrestre.js).
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (!correoOk(b.correo)) errors.push('correo');
        if (!rutOk(b.rut)) errors.push('rut');
        if (!cotTransporte.aseguraHoyOk(b.asegura_hoy)) errors.push('asegura_hoy');
        errors.push(...terrestre.validar(b));
    } else if (b.tipo === 'carga' && b.ref === 'TRANSPORTE-CONTACTO') {
        // Salida corta del cotizador (revisión UX, 16-12-2026): empresa y celular; nombre y «qué necesitas» opcionales.
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (b.correo && !correoOk(b.correo)) errors.push('correo');
        errors.push(...cotTransporte.validarContacto(b));
    } else if (b.tipo === 'carga' && cotTransporte.RAMAS[b.ref]) {
        // Cotizador de transporte (/cotizar-transporte): viaje específico, importación y exportación.
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
        // Un solo viaje o embarque: correo y RUT opcionales; si vienen, tienen que ser válidos.
        const opcional = v => cotTransporte.unSoloEnvio(b) && (v === undefined || v === '');
        if (!opcional(b.correo) && !correoOk(b.correo)) errors.push('correo');
        if (!opcional(b.rut) && !rutOk(b.rut)) errors.push('rut');
        if (!cotTransporte.aseguraHoyOk(b.asegura_hoy)) errors.push('asegura_hoy');
        errors.push(...cotTransporte.validar(b));
    } else if (b.tipo === 'carga') {
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (b.correo && !correoOk(b.correo)) errors.push('correo');
        if (!OPERACIONES_CARGA.includes(b.operacion)) errors.push('operacion');
        if (!EMBARQUES_CARGA.includes(b.embarques)) errors.push('embarques');
        if (!VALORES_CARGA.includes(b.valor)) errors.push('valor');
        if (!ASEGURA_HOY_CARGA.includes(b.asegura_hoy)) errors.push('asegura_hoy');
        if (!optTxt(b.mercaderia, 160)) errors.push('mercaderia');
        if (!optTxt(b.origen, 80)) errors.push('origen');
        if (b.fuente && !FUENTES_CARGA.includes(b.fuente)) errors.push('fuente');
    } else if (b.tipo === 'certificado') {
        // Landing corta del anuncio: solo lo necesario para escribirle por WhatsApp.
        if (!txt(b.empresa, 160)) errors.push('empresa');
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (!OPERACIONES_CERTIFICADO.includes(b.operacion)) errors.push('operacion');
        if (!correoOk(b.correo)) errors.push('correo');
        const v = valorUsd(b.valor_mercaderia);
        if (!v || v > 50000000) errors.push('valor_mercaderia');
        if (!MEDIOS_CARGA.includes(b.medio)) errors.push('medio');
        if (!EMBALAJES_CARGA.includes(b.embalaje)) errors.push('embalaje');
        if (!['No', 'Sí'].includes(b.transbordo)) errors.push('transbordo');
        if (!txt(b.mercaderia, 160)) errors.push('mercaderia');
    } else if (b.tipo === 'auto') {
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!rutOk(b.rut)) errors.push('rut');
        if (!comunaOficial(b.comuna)) errors.push('comuna');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (b.auto_nuevo === 'si') {
            if (!txt(b.marca, 40)) errors.push('marca');
            if (!txt(b.modelo, 60)) errors.push('modelo');
            if (!anioOk(b.anio)) errors.push('anio');
        } else if (!patenteOk(b.patente)) errors.push('patente');
        if (!correoOk(b.correo)) errors.push('correo');
    } else if (b.tipo === 'siniestro') {
        if (!Object.hasOwn(SEGUROS_SINIESTRO, String(b.seguro))) errors.push('seguro');
        if (!['Sí', 'No'].includes(b.heridos)) errors.push('heridos');
        if (!txt(b.que_paso, 2000)) errors.push('que_paso');
        if (!txt(b.lugar, 200)) errors.push('lugar');
        if (!fechaPasadaOk(b.fecha)) errors.push('fecha');
        if (!optTxt(b.identificador, 60)) errors.push('identificador');
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
    } else if (b.tipo === 'desgravamen') {
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!celOk(b.telefono)) errors.push('telefono');
        if (b.correo && !correoOk(b.correo)) errors.push('correo');
        if (!SITUACIONES_CREDITO.includes(b.situacion)) errors.push('situacion');
        if (!RECHAZOS_DESGRAVAMEN.includes(b.rechazo)) errors.push('rechazo');
        if (!BANCOS_DESGRAVAMEN.includes(b.banco)) errors.push('banco');
        if (!CAPITALES_DESGRAVAMEN.includes(b.capital)) errors.push('capital');
        // La página los exige. Sin el campo (pestaña abierta desde antes del 21-12-2026) el lead no se pierde.
        if (b.edad !== undefined && !EDADES_DESGRAVAMEN.includes(b.edad)) errors.push('edad');
        if (b.plazo_credito !== undefined && !PLAZOS_DESGRAVAMEN.includes(b.plazo_credito)) errors.push('plazo_credito');
    } else {
        if (!txt(b.nombre, 120)) errors.push('nombre');
        if (!correoOk(b.correo)) errors.push('correo');
        // WhatsApp obligatorio (02-12-2026): la respuesta va por WhatsApp.
        if (!celOk(b.telefono)) errors.push('telefono');
        if (!txt(b.mensaje, 3000)) errors.push('mensaje');
    }
    if (!optTxt(b.mensaje, 3000)) errors.push('mensaje');
    return errors;
}

// Aviso a Telegram cuando un lead web NO quedó en Chatwoot. Nunca lanza ni demora la respuesta (sin await, 5 s).
function avisarTelegramRespaldo(asunto, lineas, titulo = 'Lead web que NO llegó a Chatwoot') {
    const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
    if (!token || !chat) return;
    const text = `🚨 <b>${escHtml(titulo)}</b>\n${escHtml(asunto)}\n\n${escHtml(lineas.join('\n'))}`.slice(0, 4000);
    require('axios').post(`https://api.telegram.org/bot${token}/sendMessage`, { chat_id: chat, text, parse_mode: 'HTML' }, { timeout: 5000 })
        .catch(e => console.error('[Telegram] No se pudo avisar el respaldo:', e.response?.status || e.code || e.message));
}

const respuesta = (status, body) => ({ status, body });

// Nombre del Lead en Meta; el navegador usa el mismo (src/js/sitio.js). Nada que sugiera datos de salud: el
// conjunto de datos de Meta restringe eventos con categorías sensibles (ver CLAUDE.md).
function nombreLeadMeta(b) {
    const fijos = { auto: 'Seguro de Auto', carga: 'Seguro de Carga', certificado: 'Seguro de Carga', consulta: 'Consulta', desgravamen: 'Seguro personas' };
    return fijos[b.tipo] || `Seguro ${b.seguro === 'Colectivo de salud' ? 'Colectivos' : b.seguro || 'empresas'}`;
}

// Id de envío (envio_id, src/js/sitio.js): un reintento del mismo formulario (corte de red a los 15 s, doble clic)
// no duplica el correo, el lead en Chatwoot ni el Lead de Meta. Mientras el primero sigue en curso, el reintento
// espera su resultado; si terminó bien, responde lo mismo; si falló, se procesa de nuevo. Se recuerda 30 minutos.
const ENVIOS_VIGENCIA = 30 * 60 * 1000;
const envios = new Map();
const envioIdValido = v => typeof v === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(v);

app.post('/api/contacto', async (req, res) => {
    const b = req.body || {};
    const id = envioIdValido(b.envio_id) ? b.envio_id : null;
    const ahora = Date.now();
    if (envios.size > 2000) for (const [k, v] of envios) if (ahora - v.t > ENVIOS_VIGENCIA) envios.delete(k);
    const previo = id && envios.get(id);
    if (previo && ahora - previo.t < ENVIOS_VIGENCIA) {
        const r = await previo.resultado;
        if (r.status === 200) {
            console.log(`[Contacto] Reintento del envío ${id}: ya estaba recibido, no se duplica.`);
            return res.status(200).json(r.body);
        }
    }
    const at = atribucion.leerAtribucion(b);
    const resultado = procesarContacto(req, b, at).catch(err => {
        console.error('[Contacto] Error inesperado:', err.message);
        return respuesta(500, { success: false, message: 'No pudimos procesar la solicitud.' });
    });
    if (id) envios.set(id, { t: ahora, resultado });
    const r = await resultado;
    if (id && r.status !== 200) envios.delete(id);
    return res.status(r.status).json(r.body);
});

// Los mensajes de error llevan solo la causa: cada página agrega «Intenta de nuevo o escríbenos por WhatsApp» con
// el enlace (.aviso en los formularios completos, «Abrir WhatsApp» en las barras y el botón del modal en pyme).
async function procesarContacto(req, b, at) {
    // Campo trampa: los humanos no lo ven; si viene con algo, se responde éxito sin enviar.
    if (typeof b.sitio_web === 'string' && b.sitio_web.trim()) return respuesta(200, { success: true });
    if (!mailer) {
        return respuesta(503, { success: false, message: 'El formulario no está disponible en este momento.' });
    }
    const errors = validarContacto(b);
    if (errors.length) {
        return respuesta(400, { success: false, message: 'Hay datos incompletos o inválidos. Revisa el formulario.', fields: errors });
    }
    const motivosFuera = b.tipo === 'desgravamen' ? motivosFueraDesgravamen(b) : [];
    // El límite por IP va después de validar: un envío con error no gasta el cupo (antes, 5 errores dejaban fuera
    // el 6.º envío válido, y con IP compartida en redes móviles el cupo es de varias personas).
    if (!contactoPermitido(ipCliente(req))) {
        return respuesta(429, { success: false, message: 'Recibimos varios envíos seguidos. Espera unos minutos.' });
    }

    // Respuestas de los formularios por pasos, ya validadas: monto con su unidad y textos en una línea.
    Object.assign(b, preguntas.normalizar(b));

    // Cotizador de transporte: ref de la rama (lista blanca). POLIZA-ANUAL viene también de la página vieja en caché.
    const rama = b.tipo === 'carga' && cotTransporte.RAMAS[b.ref] ? cotTransporte.RAMAS[b.ref] : null;
    const tipo = rama ? 'Seguro de transporte' : TIPOS_CONTACTO[b.tipo];
    // Referencia fija de la página de póliza anual (lista blanca); cualquier otro valor se ignora.
    const polizaAnual = b.tipo === 'carga' && b.ref === 'POLIZA-ANUAL';
    // Póliza anual terrestre: clasificación (en línea o suscripción) y resumen para el correo y Kommo.
    // Viaje, importación y exportación: resumen de transporte-cotizar.js (sin clasificación para el visitante).
    const ter = polizaAnual ? terrestre.resumen(b) : rama ? cotTransporte.resumen(b) : null;
    const esCarga = b.tipo === 'carga' || b.tipo === 'certificado';
    const desdeCotizador = rama && /\/cotizar-transporte(\?|$)/.test(paginaLimpia(b.pagina) || '');
    const procedenciaCarga = b.tipo === 'certificado'
        ? 'Landing del anuncio de certificados (/seguros/transporte/certificado)'
        : desdeCotizador || (rama && !polizaAnual) ? `Cotizador de transporte (/cotizar-transporte): ${rama.titulo.toLowerCase()}`
        : polizaAnual ? 'Página de póliza anual de transporte (/seguros/transporte/poliza-anual)'
        : 'Página de carga comex (/seguros/transporte/importaciones-exportaciones)';
    // Aviso de siniestro: es un cliente con un problema, no un lead. Nunca va a Meta, aunque llegue un meta_event_id.
    const esSiniestro = b.tipo === 'siniestro';
    if (esSiniestro) delete b.meta_event_id;
    const limpio = v => (typeof v === 'string' ? v.trim() : '');
    // El asunto lleva texto del visitante: sin saltos de línea ni caracteres de control.
    const enLinea = v => limpio(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 120);
    const asunto = b.tipo === 'cotizacion'
        ? `[Web] Cotización ${preguntas.nombreSeguro(b)} · ${enLinea(b.empresa)}`
        : ter
            ? `[Web] ${rama.titulo} (${ter.etiqueta}) · ${enLinea(b.empresa)}`
        : esSiniestro
            ? `[Web] SINIESTRO${b.heridos === 'Sí' ? ' con personas heridas' : ''} · ${b.seguro} · ${enLinea(b.nombre)}`
        : b.tipo === 'carga'
            ? `[Web] ${polizaAnual ? 'Póliza anual de transporte' : 'Seguro de carga'} (${b.operacion}, ${b.embarques} embarques/año) · ${enLinea(b.empresa)}`
        : b.tipo === 'certificado'
            ? `[Web] Certificado de carga – ${b.operacion}, US$${numCl(valorUsd(b.valor_mercaderia))} · ${enLinea(b.empresa)}`
            : `[Web] ${tipo}${motivosFuera.length ? ' (fuera de alcance)' : ''} · ${enLinea(b.nombre)}`;
    const lineas = [
        `Tipo: ${tipo}`,
        b.seguro && `Seguro: ${b.seguro}`,
        b.empresa && `Empresa: ${limpio(b.empresa)}`,
        b.nombre && `Nombre: ${limpio(b.nombre)}`,
        (b.tipo === 'auto' || (ter && b.rut)) && `RUT: ${rutConFormato(b.rut)}`,
        b.tipo === 'auto' && `Comuna: ${comunaOficial(b.comuna)}`,
        b.correo && `Correo: ${limpio(b.correo)}`,
        b.telefono && `Teléfono: ${limpio(b.telefono)}`,
        ...preguntas.lineas(b),
        b.tipo === 'auto' && (b.auto_nuevo === 'si'
            ? `Auto nuevo 0 km (sin patente): ${autoNuevoTxt(b)}`
            : `Patente: ${patenteLimpia(b.patente)}`),
        b.banco && `Banco donde lo rechazaron: ${limpio(b.banco)}`,
        b.situacion && `Para qué necesita el seguro: ${b.situacion}`,
        // Referencia fija de la campaña de Meta (lista blanca); cualquier otro valor se ignora.
        b.tipo === 'desgravamen' && b.ref === 'DH-META' && 'Procedencia: anuncio de Meta, formulario V2 (ref: DH-META)',
        b.rechazo && `¿Rechazo previo?: ${b.rechazo}`,
        b.tipo === 'desgravamen' && `Tramo de edad: ${b.edad || 'no indicado'}`,
        b.tipo === 'desgravamen' && `Plazo del crédito: ${b.plazo_credito || 'no indicado'}${/^(Otro|No lo sé)/.test(b.plazo_credito || '') ? ' (revisión humana)' : ''}`,
        motivosFuera.length && `Fuera de alcance: ${motivosFuera.join(', ')}`,
        esCarga && !ter && `Operación: ${b.operacion}`,
        esCarga && `Procedencia: ${procedenciaCarga}`,
        b.tipo === 'certificado' && `Mercadería: ${limpio(b.mercaderia)}`,
        b.tipo === 'certificado' && `Valor de la mercadería: US$${numCl(valorUsd(b.valor_mercaderia))}`,
        b.tipo === 'certificado' && `Medio: ${b.medio} · Embalaje: ${b.embalaje} · Transbordo: ${b.transbordo}`,
        ...(ter ? ['', ...ter.lineas] : []),
        ter && b.asegura_hoy && `Cómo asegura hoy: ${b.asegura_hoy}`,
        b.tipo === 'carga' && !ter && b.mercaderia && `Mercadería: ${limpio(b.mercaderia)}`,
        b.tipo === 'carga' && !ter && b.origen && `Origen o destino principal: ${limpio(b.origen)}`,
        b.tipo === 'carga' && !ter && `Embarques al año: ${b.embarques}`,
        b.tipo === 'carga' && !ter && `Valor típico por embarque: ${b.valor}`,
        b.tipo === 'carga' && !ter && `Cómo asegura hoy: ${b.asegura_hoy}`,
        b.tipo === 'carga' && !ter && b.fuente && `Cómo nos encontró: ${b.fuente}`,
        ...(esSiniestro ? [
            `¿Hubo personas heridas?: ${b.heridos}`,
            `Cuándo: ${b.fecha.split('-').reverse().join('-')}`,
            `Dónde: ${limpio(b.lugar)}`,
            `Patente o número de póliza: ${limpio(b.identificador) || 'no lo indicó'}`,
            `\nQué pasó:\n${limpio(b.que_paso)}`,
            '\nEs solo un aviso a Mercurial: falta confirmar si el cliente ya denunció a la compañía de seguros.'
        ] : []),
        b.capital && `Monto del crédito a asegurar: ${b.capital}${b.capital.startsWith('No lo sé') ? ' (revisión humana)' : ''}`,
        b.mensaje && `\nMensaje:\n${limpio(b.mensaje)}`,
        `\nEnviado desde: ${paginaLimpia(b.pagina) || 'mercurial.cl'}`,
        ...atribucion.lineasCorreo(at),
        `Fecha: ${new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`
    ].filter(Boolean);

    const origen = atribucion.camposMotor(at);
    try {
        // Kommo es el destino de todos los leads web (Pepa, 21-12-2026: «manda todos los leads a Kommo»). El motor de
        // leads y Chatwoot se quitaron. Se espera a Kommo (plazo 8 s; kommo.js nunca lanza) para marcar el correo:
        // «· ya está en Kommo» o «[RESPALDO: no llegó a Kommo]» + Telegram. Los reclamos no son leads: solo correo (CMF).
        const otroRamo = b.tipo === 'cotizacion' ? (PRODUCTO_RAMO[b.seguro] || 'otro')
            : b.tipo === 'desgravamen' ? 'desgravamen' : b.tipo === 'consulta' ? 'consulta' : '';
        const conKommo = b.tipo !== 'reclamo' && (kommo.configurado || kommo.dryRun);
        const enKommo = conKommo ? (await (esSiniestro ? kommoSiniestros : kommo).enviar({
            titulo: asunto.replace(/^\[Web\]\s*/, ''),
            // La salida corta del cotizador de transporte (TRANSPORTE-CONTACTO) no pide nombre: va la empresa.
            nombre: limpio(b.nombre) || limpio(b.empresa),
            telefono: limpio(b.telefono),
            correo: limpio(b.correo),
            empresa: limpio(b.empresa),
            etiquetas: etiquetasKommo(b, otroRamo, origen.arriba.fuente),
            // Respuestas como campos propios del lead (kommo.js, CAMPOS); la nota lleva todo igual.
            campos: camposContacto(b, {
                ramo: esCarga ? 'transporte' : b.tipo === 'auto' ? 'auto' : otroRamo,
                ter,
                rut: (b.tipo === 'auto' || (ter && b.rut)) ? rutConFormato(b.rut) : '',
                comuna: b.tipo === 'auto' ? comunaOficial(b.comuna) : '',
                vehiculo: b.tipo !== 'auto' ? '' : b.auto_nuevo === 'si' ? `${autoNuevoTxt(b)} (0 km)` : patenteLimpia(b.patente),
                fueraDeAlcance: b.tipo === 'desgravamen' && fueraDeAlcanceDesgravamen(b)
            }),
            nota: lineas.join('\n')
        })).enviado : false;
        // Auto con el lead en Kommo: el correo sobra (igual que antes con el motor). El resto manda siempre el correo,
        // porque nadie los cotiza en automático y el aviso es lo que hace responder rápido.
        if (!enKommo || b.tipo !== 'auto') {
            await mailer.sendMail({
                from: `"Sitio Mercurial" <${MAIL_FROM}>`,
                to: b.tipo === 'auto' ? MAIL_TO_AUTO : b.tipo === 'reclamo' ? MAIL_TO_RECLAMOS : esSiniestro ? MAIL_TO_SINIESTROS : MAIL_TO,
                replyTo: b.correo ? limpio(b.correo) : undefined,
                subject: conKommo && !enKommo ? `[RESPALDO: no llegó a Kommo] ${asunto}`
                    : enKommo ? `${asunto} · ya está en Kommo` : asunto,
                text: lineas.join('\n')
            });
        }
        // Respaldo también por Telegram. Sin variables no hace nada.
        if (conKommo && !enKommo) avisarTelegramRespaldo(asunto, lineas, `${esSiniestro ? 'Aviso de siniestro' : 'Lead web'} que NO llegó a Kommo`);
        // Lead hacia Meta (API de conversiones) para toda cotización y consulta; los reclamos no son leads.
        // - Auto y carga: SIEMPRE, con o sin cookies: el formulario lo avisa bajo el botón y la política de privacidad
        //   lo explica (decisión de Pepa, nov 2026; carga desde el 19-nov).
        // - El resto (cotizaciones de cada ramo, consultas, desgravamen): solo con consentimiento de cookies, que el
        //   navegador indica mandando meta_event_id (sin consentimiento newEventId() no devuelve nada).
        // - Desgravamen fuera de alcance: nunca (no es una conversión calificada; sitio.js tampoco lo mide).
        // El event_id es el id de envío (el mismo en el píxel y en cada reintento): Meta deduplica.
        const siempreMeta = b.tipo === 'auto' || esCarga;
        const conConsentimiento = metaEventIdValido(b.meta_event_id);
        if (b.tipo !== 'reclamo' && !motivosFuera.length && (siempreMeta || conConsentimiento)) {
            const partes = limpio(b.nombre).split(/\s+/);
            const clic = atribucion.clicMeta(at);
            enviarEventoMeta(req, {
                eventName: 'Lead',
                eventId: conConsentimiento ? b.meta_event_id : metaEventIdValido(b.envio_id) ? b.envio_id : crypto.randomUUID(),
                eventSourceUrl: paginaLimpia(b.pagina) || undefined,
                userData: {
                    email: limpio(b.correo), phone: limpio(b.telefono), firstName: partes[0], lastName: partes.slice(1).join(' '),
                    fbc: metaFbcDesdeClic(clic.fbclid, clic.t)
                },
                customData: { content_name: nombreLeadMeta(b) }
            });
        }
        // Póliza anual terrestre: la página muestra un mensaje distinto si se cotiza en línea o va a suscripción.
        // Las otras ramas del cotizador no se clasifican para el visitante.
        if (motivosFuera.length) return respuesta(200, { success: true, fuera_de_alcance: true });
        return respuesta(200, polizaAnual ? { success: true, clasificacion: ter.clasificacion } : { success: true });
    } catch (error) {
        // Sin datos personales en el log: solo el tipo y el código del error.
        console.error(`[Contacto] No se pudo enviar (${b.tipo}):`, error.code || error.responseCode || 'ERROR_SMTP');
        return respuesta(502, { success: false, message: 'No pudimos enviar tu mensaje en este momento.' });
    }
}

// --- Endpoint: Formulario Seguro Pyme (/cotizar-incendio) -> Kommo ---
// Desde el 21-12-2026 va solo a Kommo, con correo y Telegram de respaldo (Pepa: «deja solo el correo de aviso y
// Telegram»). Se quitaron el CRM propio (app.mercurial.cl) y la copia a Deskcomm. Los catálogos son los mismos que usa
// el formulario (src/data/pyme-catalogos.js): las listas exactas del cotizador de ANS.
const PYME_CATALOGOS = require('./src/data/pyme-catalogos.js');
const PYME_COMUNAS = new Set(require('./src/data/comunas.json').map(c => c.comuna));
const PYME_ACTIVIDADES = new Set(require('./src/data/ans-pyme-actividades.json'));

// Regla de correo heredada del CRM propio (zod 3 .email()): sin tildes, ñ ni «..». Se mantiene para no cambiar la
// validación del formulario (cotizar-pyme.js usa la misma).
const correoCrmOk = v => /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i.test(v);

// Resumen del lead pyme para el correo de respaldo (cuando el CRM no lo recibió).
function lineasPyme(b, tracking) {
    const { contact = {}, holder = {}, location = {}, building = {}, amounts = {}, extras = {}, security = {} } = b;
    const uf = v => (Number.isInteger(v) ? `UF ${numCl(v)}` : '');
    return [
        'Tipo: Cotización Seguro Pyme (multiriesgo)',
        `Contacto: ${contact.firstName} ${contact.lastName}`,
        `Correo: ${contact.email}`,
        `Teléfono: ${contact.phone}`,
        `Contratante: ${holder.personType === 'juridica' ? `${holder.businessName} (empresa)` : [holder.firstName, holder.lastName, holder.secondLastName].filter(Boolean).join(' ')} · RUT ${holder.rut}`,
        `Ubicación: ${location.address}${location.unit ? ', ' + location.unit : ''}, ${location.comuna} (${location.locationType})`,
        `Construcción: muros ${building.wallMaterial}, techo ${building.roofMaterial}, ${building.buildingAge}, ${building.floors} piso(s)`,
        `Actividad: ${building.activity}${building.activityOther ? ': ' + building.activityOther : ''}`,
        `Cerca del mar: ${building.nearSea ? 'Sí' : 'No'} · Cerca de un río: ${building.nearRiver ? 'Sí' : 'No'}`,
        ...[['Edificio', 'building'], ['Instalaciones y contenido', 'contents'], ['Mercaderías', 'goods'], ['Equipos electrónicos', 'electronics'], ['Maquinaria', 'machinery']]
            .filter(([, k]) => uf(amounts[k])).map(([t, k]) => `${t}: ${uf(amounts[k])}`),
        `Responsabilidad civil: UF ${amounts.liability} · Cristales: UF ${amounts.glass} · Muerte e invalidez: UF ${amounts.accidentalDeath}`,
        Number.isInteger(amounts.workers) && `Trabajadores: ${amounts.workers}`,
        `Adicionales: ${Object.entries(extras).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join(', ')}`,
        security.fire && security.fire.length && `Seguridad incendio: ${security.fire.join('; ')}`,
        security.theft && security.theft.length && `Seguridad robo: ${security.theft.join('; ')}`,
        b.comments && `\nComentarios:\n${String(b.comments).trim()}`,
        `\nEnviado desde: ${tracking.pageUrl || 'mercurial.cl/cotizar-incendio'}`,
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'gclid'].filter(k => tracking[k]).map(k => `${k}: ${tracking[k]}`).join(' · '),
        `Fecha: ${new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`
    ].filter(Boolean);
}

function validarCotizacionPyme(body) {
    const errors = [];
    const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
    const optStr = (v, max) => v === undefined || v === null || v === '' || (typeof v === 'string' && v.length <= max);
    const uint = (v, max = 100000000) => Number.isInteger(v) && v >= 0 && v <= max;
    const optUint = (v, max) => v === undefined || v === null || uint(v, max);
    const inList = (v, list) => list.map(String).includes(String(v));

    if (!body || typeof body !== 'object') return ['Cuerpo inválido'];
    const { contact = {}, holder = {}, location = {}, building = {}, amounts = {}, extras = {}, security = {} } = body;

    if (body.product !== 'pyme') errors.push('product');
    if (!str(contact.firstName, 80)) errors.push('contact.firstName');
    if (!str(contact.lastName, 80)) errors.push('contact.lastName');
    if (!str(contact.email, 120) || !correoCrmOk(contact.email.trim())) errors.push('contact.email');
    if (!str(contact.phone, 20) || !celOk(contact.phone)) errors.push('contact.phone');

    if (!inList(holder.personType, PYME_CATALOGOS.tipoPersona)) errors.push('holder.personType');
    if (!str(holder.rut, 12) || !/^[0-9.]{7,11}-[0-9kK]$/.test(holder.rut.trim())) errors.push('holder.rut');
    if (holder.personType === 'juridica' && !str(holder.businessName, 160)) errors.push('holder.businessName');
    if (holder.personType === 'natural' && (!str(holder.firstName, 80) || !str(holder.lastName, 80))) errors.push('holder.name');
    if (!optStr(holder.secondLastName, 80)) errors.push('holder.secondLastName');

    if (!inList(location.locationType, PYME_CATALOGOS.tipoUbicacion)) errors.push('location.locationType');
    if (!str(location.address, 200)) errors.push('location.address');
    if (!optStr(location.unit, 80)) errors.push('location.unit');
    if (!str(location.comuna, 80) || !PYME_COMUNAS.has(location.comuna)) errors.push('location.comuna');
    if (!optStr(location.region, 80)) errors.push('location.region');

    if (!inList(building.wallMaterial, PYME_CATALOGOS.muro)) errors.push('building.wallMaterial');
    if (!inList(building.roofMaterial, PYME_CATALOGOS.techo)) errors.push('building.roofMaterial');
    if (!inList(building.buildingAge, PYME_CATALOGOS.antiguedad)) errors.push('building.buildingAge');
    if (!uint(building.floors, 99) || building.floors < 1) errors.push('building.floors');
    const esOtra = building.activity === PYME_CATALOGOS.actividadOtra;
    if (!str(building.activity, 160) || (!esOtra && !PYME_ACTIVIDADES.has(building.activity))) errors.push('building.activity');
    if (esOtra && !str(building.activityOther, 160)) errors.push('building.activityOther');
    if (typeof building.nearSea !== 'boolean') errors.push('building.nearSea');
    if (typeof building.nearRiver !== 'boolean') errors.push('building.nearRiver');

    ['building', 'contents', 'goods', 'electronics', 'machinery'].forEach(k => { if (!optUint(amounts[k])) errors.push(`amounts.${k}`); });
    if (!['building', 'contents', 'goods', 'electronics', 'machinery'].some(k => Number.isInteger(amounts[k]) && amounts[k] > 0)) errors.push('amounts.alguno');
    if (!inList(amounts.liability, PYME_CATALOGOS.rcUF)) errors.push('amounts.liability');
    if (!inList(amounts.glass, PYME_CATALOGOS.cristalesUF)) errors.push('amounts.glass');
    if (!optUint(amounts.workers, 9999)) errors.push('amounts.workers');
    if (!inList(amounts.accidentalDeath, PYME_CATALOGOS.muerteInvalidezUF)) errors.push('amounts.accidentalDeath');

    if (extras.cashInSafe !== undefined && !inList(extras.cashInSafe, PYME_CATALOGOS.dineroEnCajaUF)) errors.push('extras.cashInSafe');
    if (extras.valuesTransit !== undefined && !inList(extras.valuesTransit, PYME_CATALOGOS.remesaValoresUF)) errors.push('extras.valuesTransit');
    if (extras.indemnityPeriod !== undefined && !inList(extras.indemnityPeriod, PYME_CATALOGOS.periodoIndemnizable)) errors.push('extras.indemnityPeriod');
    ['politicalRisks', 'foodLiability', 'machineryBreakdown', 'terrorism'].forEach(k => { if (extras[k] !== undefined && !inList(extras[k], PYME_CATALOGOS.siNo)) errors.push(`extras.${k}`); });
    if (!optUint(extras.businessInterruptionAnnual)) errors.push('extras.businessInterruptionAnnual');
    if (!optUint(extras.tenantImprovements)) errors.push('extras.tenantImprovements');

    const listOk = (arr, cat) => arr === undefined || (Array.isArray(arr) && arr.every(v => cat.includes(v)));
    if (!listOk(security.fire, PYME_CATALOGOS.seguridadIncendio)) errors.push('security.fire');
    if (!listOk(security.theft, PYME_CATALOGOS.seguridadRobo)) errors.push('security.theft');
    if (!optStr(body.comments, 1500)) errors.push('comments');
    return errors;
}

app.post('/api/cotizaciones/pyme', async (req, res) => {
    // Sin ningún destino (Kommo, CRM propio ni correo) no hay dónde dejar el lead.
    if (!kommo.configurado && !kommo.dryRun && !mailer) {
        return res.status(503).json({ success: false, message: 'El formulario no está disponible en este momento.' });
    }
    const idempotencyKey = (req.get('Idempotency-Key') || '').trim();
    if (!/^[A-Za-z0-9-]{8,80}$/.test(idempotencyKey)) {
        return res.status(400).json({ success: false, message: 'Solicitud inválida (falta identificador de envío).' });
    }
    const errors = validarCotizacionPyme(req.body);
    if (errors.length) {
        return res.status(400).json({ success: false, message: 'Hay datos incompletos o inválidos. Revisa el formulario.', fields: errors });
    }
    if (!pymePermitido(ipCliente(req))) {
        return res.status(429).json({ success: false, message: 'Recibimos varios envíos seguidos. Espera unos minutos.' });
    }

    // `tracking` (UTM, gclid, página y hora) para el resumen del lead; se arma igual que cuando iba al CRM propio.
    const at = atribucion.leerAtribucion(req.body);
    const tracking = atribucion.trackingCrm(at, paginaLimpia(req.body.tracking?.pageUrl) || undefined, new Date().toISOString());

    // El Idempotency-Key es también el event_id: un reintento del mismo envío no cuenta doble en Meta.
    // Solo con consentimiento de cookies (tracking.metaConsent lo marca cotizar-pyme.js).
    const leadMeta = () => {
        const { contact, location, tracking } = req.body;
        if (tracking?.metaConsent === true) enviarEventoMeta(req, {
            eventName: 'Lead',
            eventId: idempotencyKey,
            eventSourceUrl: typeof tracking?.pageUrl === 'string' ? tracking.pageUrl.slice(0, 500) : undefined,
            userData: {
                email: contact.email, phone: contact.phone, firstName: contact.firstName, lastName: contact.lastName, city: location.comuna,
                fbc: metaFbcDesdeClic(atribucion.clicMeta(at).fbclid, atribucion.clicMeta(at).t)
            },
            customData: { content_name: 'Seguro Pyme' }
        });
    };

    // Destino: Kommo (Pepa, 21-12-2026). Se espera la respuesta (plazo 8 s; kommo.js nunca lanza). Si no lo recibió,
    // el lead sale por correo a MAIL_TO como respaldo y se avisa por Telegram.
    const { contact = {}, holder = {} } = req.body;
    const nombre = `${contact.firstName || ''} ${contact.lastName || ''}`.trim();
    const asunto = `[Web] Cotización Seguro Pyme · ${String(holder.businessName || nombre).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 120)}`;
    const lineas = lineasPyme(req.body, tracking);
    const conKommo = kommo.configurado || kommo.dryRun;
    const enKommo = conKommo ? (await kommo.enviar({
        titulo: asunto.replace(/^\[Web\]\s*/, '').replace('Seguro Pyme', 'Seguro Pyme (incendio)'),
        nombre,
        telefono: contact.phone,
        correo: contact.email,
        empresa: holder.businessName,
        etiquetas: ['web', 'incendio', 'pyme', at && at.ultimo && at.ultimo.fuente],
        campos: camposPyme(req.body),
        nota: lineas.join('\n')
    })).enviado : false;
    if (enKommo) {
        leadMeta();
        return res.status(200).json({ success: true, message: 'Antecedentes recibidos' });
    }

    // Respaldo: el correo va a MAIL_TO y se avisa por Telegram; si el correo sale, el visitante ve el envío como recibido.
    if (conKommo) avisarTelegramRespaldo(asunto, lineas, 'Lead pyme que NO llegó a Kommo');
    if (mailer) {
        try {
            await mailer.sendMail({
                from: `"Sitio Mercurial" <${MAIL_FROM}>`, to: MAIL_TO, replyTo: contact.email,
                subject: conKommo ? `[RESPALDO: no llegó a Kommo] ${asunto}` : asunto,
                text: lineas.concat(`\nIdempotency-Key: ${idempotencyKey}`).join('\n')
            });
            leadMeta();
            return res.status(200).json({ success: true, message: 'Antecedentes recibidos' });
        } catch (e) {
            console.error('[Pyme] Tampoco salió el correo de respaldo:', e.code || e.responseCode || 'ERROR_SMTP');
        }
    }
    return res.status(502).json({ success: false, message: 'No pudimos registrar tus antecedentes en este momento.' });
});

// Página 404 del sitio; las rutas de la API conservan una respuesta sin HTML
app.use((req, res) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && req.accepts('html')) {
        return res.status(404).sendFile('404.html', { root: __dirname });
    }
    res.status(404).json({ success: false, message: 'No encontrado.' });
});

// Errores de una solicitud: respuesta genérica, sin detalles internos
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error('[Error]', err.message);
    res.status(err.status >= 400 && err.status < 600 ? err.status : 500).json({ success: false, message: 'No pudimos procesar la solicitud.' });
});

// Un error no controlado deja el proceso en estado incierto: se registra y Railway lo reinicia
process.on('uncaughtException', (err) => {
    console.error('[Error no controlado]', err.message);
    process.exit(1);
});

app.listen(PORT, () => {
    console.log(`\n[OK] Backend Mercurial corriendo en http://localhost:${PORT}`);
});
