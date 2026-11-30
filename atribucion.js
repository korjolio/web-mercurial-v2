// Atribución de leads, lado servidor (30-11-2026). El navegador (src/js/atribucion.js) manda en cada formulario
// `atribucion: { ultimo, primero }` con UTM, identificadores de clic (gclid, gbraid, wbraid, fbclid), sitio de
// referencia y página de llegada. Aquí se valida y normaliza: un valor UTM con espacios, tildes o puntos se
// convierte (p. ej. «Campaña Auto.v2» → «Campana-Auto-v2») en vez de descartarse, y todo lo que se cambia o se
// descarta queda en el log con el prefijo [Atribución]. Formularios abiertos con el sitio.js anterior mandan los
// utm_* y fbclid sueltos: también se aceptan.
//
// Ninguna salida lleva texto libre del visitante: solo [A-Za-z0-9_-], dominios y rutas de mercurial.cl.

const UTM = [['utm_source', 'fuente'], ['utm_medium', 'medio'], ['utm_campaign', 'campana'], ['utm_content', 'contenido'], ['utm_term', 'termino']];
const CLICS = ['gclid', 'gbraid', 'wbraid', 'fbclid'];
const VIGENCIA_MS = 90 * 24 * 3600 * 1000;

const sinControl = v => String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 80);

function normalizarUtm(v, campo, log) {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v !== 'string') { log(`[Atribución] Descartado ${campo}: no es texto`); return ''; }
    const n = v.normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
        .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!n) log(`[Atribución] Descartado ${campo}: «${sinControl(v)}» no tiene letras ni números`);
    else if (n !== v) log(`[Atribución] Normalizado ${campo}: «${sinControl(v)}» → «${n}»`);
    return n;
}

function clicValido(v, campo, log) {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v === 'string' && /^[A-Za-z0-9_-]{10,500}$/.test(v)) return v;
    log(`[Atribución] Descartado ${campo}: formato inválido (${typeof v === 'string' ? v.length + ' caracteres' : typeof v})`);
    return '';
}

// Solo origen y ruta de mercurial.cl (sin query string).
function paginaLimpia(v) {
    try {
        const u = new URL(String(v));
        return /(^|\.)mercurial\.cl$|^localhost$/.test(u.hostname) ? (u.origin + u.pathname).slice(0, 200) : '';
    } catch (e) { return ''; }
}

function toque(t, nombre, log, ahora) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
    const o = {};
    UTM.forEach(([k, corto]) => { o[corto] = normalizarUtm(t[k], `${nombre}.${k}`, log); });
    CLICS.forEach(k => { o[k] = clicValido(t[k], `${nombre}.${k}`, log); });
    if (typeof t.referrer === 'string' && t.referrer) {
        const r = t.referrer.toLowerCase();
        if (/^[a-z0-9.-]{1,120}$/.test(r) && !/(^|\.)mercurial\.cl$/.test(r)) o.referrer = r;
        else log(`[Atribución] Descartado ${nombre}.referrer: «${sinControl(t.referrer)}»`);
    }
    o.llegada = paginaLimpia(t.llegada);
    const ms = Number(t.t);
    o.t = Number.isInteger(ms) && ms <= ahora + 60000 && ahora - ms < VIGENCIA_MS ? ms : undefined;
    o.deducido = t.deducido === true;
    const algo = Object.entries(o).some(([k, v]) => k !== 't' && k !== 'deducido' && v);
    return algo ? o : null;
}

// → { ultimo, primero } normalizados (cada uno puede ser null). `log` recibe una línea por cada cambio o descarte.
function leerAtribucion(b, log = console.log, ahora = Date.now()) {
    const a = b && b.atribucion;
    if (a && typeof a === 'object') {
        const ultimo = toque(a.ultimo, 'ultimo', log, ahora);
        const primero = toque(a.primero, 'primero', log, ahora);
        return { ultimo, primero: primero || ultimo };
    }
    // sitio.js anterior: utm_* y fbclid/fbclid_t sueltos (solo valen para el último toque).
    const legado = b && typeof b === 'object' ? toque({
        ...Object.fromEntries(UTM.map(([k]) => [k, b[k]])), fbclid: b.fbclid, t: b.fbclid_t
    }, 'legado', log, ahora) : null;
    return { ultimo: legado, primero: legado };
}

// Último identificador de clic de Meta, con su hora, para armar el fbc de la API de conversiones.
function clicMeta(at) {
    const t = [at.ultimo, at.primero].find(x => x && x.fbclid);
    return t ? { fbclid: t.fbclid, t: t.t } : {};
}

function hora(ms) {
    return ms ? new Date(ms).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' }) : '';
}

// «fuente google · medio cpc · campaña x · contenido y · término z»
function textoOrigen(t) {
    if (!t) return '';
    return [['fuente', t.fuente], ['medio', t.medio], ['campaña', t.campana], ['contenido', t.contenido], ['término', t.termino]]
        .filter(([, v]) => v).map(([n, v]) => `${n} ${v}`).join(' · ');
}

function textoToque(t) {
    if (!t) return 'directo (sin marca)';
    const origen = textoOrigen(t) || 'directo';
    const clics = CLICS.filter(k => t[k]).join(', ');
    return [
        origen + (t.deducido ? ' (deducido del sitio de referencia o del clic)' : ''),
        t.llegada && `llegó a ${t.llegada.replace(/^https?:\/\/[^/]+/, '') || '/'}`,
        t.referrer && `desde ${t.referrer}`,
        clics && `clic de anuncio: ${clics}`,
        t.t && hora(t.t)
    ].filter(Boolean).join(' · ');
}

const mismoToque = (a, b) => a === b || (a && b && a.t && a.t === b.t);

// Líneas para el correo (y el mensaje de Chatwoot). «Enlace marcado» se mantiene: hay filtros de correo que lo usan.
function lineasCorreo(at) {
    const u = at.ultimo;
    const lineas = [
        `Enlace marcado: ${textoOrigen(u) || 'sin marcar (directo)'}${u && u.deducido ? ' (deducido)' : ''}`,
        `Origen (último toque): ${textoToque(u)}`
    ];
    if (at.primero && !mismoToque(at.primero, u)) lineas.push(`Primer toque: ${textoToque(at.primero)}`);
    const t = [u, at.primero].filter(Boolean);
    CLICS.forEach(k => { const x = t.find(v => v[k]); if (x) lineas.push(`${k}: ${x[k]}`); });
    return lineas;
}

// Campos para el motor de leads: los de siempre (fuente, medio, campana, contenido) arriba, el resto en `datos`
// (el motor los deja en la nota de Chatwoot). Strings, sin vacíos.
function camposMotor(at) {
    const u = at.ultimo || {};
    const p = at.primero && !mismoToque(at.primero, at.ultimo) ? at.primero : null;
    const clic = k => (u[k] || (p && p[k]) || '');
    const datos = Object.fromEntries(Object.entries({
        origen_termino: u.termino || '',
        origen_llegada: u.llegada || '',
        origen_referencia: u.referrer || '',
        origen_deducido: u.deducido ? 'sí' : '',
        origen_primer_toque: p ? textoToque(p) : '',
        gclid: clic('gclid'), gbraid: clic('gbraid'), wbraid: clic('wbraid'), fbclid: clic('fbclid')
    }).filter(([, v]) => v));
    return {
        arriba: { fuente: u.fuente || '', medio: u.medio || '', campana: u.campana || '', contenido: u.contenido || '' },
        datos
    };
}

// `tracking` del CRM (app.mercurial.cl). Su esquema es estricto (zod .strict()): solo estas claves, o rechaza el
// prospecto con 400. gbraid/wbraid/fbclid, referrer y llegada no caben hasta que el CRM los acepte.
function trackingCrm(at, pageUrl, receivedAt) {
    const u = at.ultimo || {};
    const gclid = (u.gclid || (at.primero && at.primero.gclid) || '');
    const t = {
        utm_source: u.fuente, utm_medium: u.medio, utm_campaign: u.campana, utm_content: u.contenido, utm_term: u.termino,
        gclid, pageUrl: typeof pageUrl === 'string' ? pageUrl.slice(0, 500) : undefined, receivedAt
    };
    Object.keys(t).forEach(k => { if (!t[k]) delete t[k]; });
    return t;
}

module.exports = { leerAtribucion, normalizarUtm, clicMeta, textoToque, lineasCorreo, camposMotor, trackingCrm, paginaLimpia };
