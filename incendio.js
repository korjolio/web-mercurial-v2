// Formulario de incendio por pasos (/seguros/incendio): validación, resúmenes y los dos endpoints. No es público.
//
//   POST /api/cotizaciones/incendio/paso  paso 1 (contacto): crea el lead en Kommo y manda el correo de aviso.
//                                         pasos 2 y 3: completan ese mismo lead (campos propios y una nota corta).
//   POST /api/cotizaciones/pyme           último paso: valida todo y completa el lead. Si no hay lead que completar
//                                         (el paso 1 no llegó, la cookie venció), crea uno con todo.
//
// Qué lead completar: el servidor deja el id cifrado (AES-256-GCM) en una cookie HttpOnly. La página no la puede leer,
// nadie más la recibe y no sirve sin la llave, que sale de KOMMO_TOKEN. Además tiene que calzar con el id de envío de
// esa pestaña, así dos personas en el mismo computador no mezclan sus leads. La respuesta nunca lleva el id del lead.
//
// Cliente que ya tiene un lead de incendio abierto (kommo.js, «Envíos repetidos», lo encuentra por el celular): en el paso 1
// todavía no se sabe si cotiza la misma propiedad u otra. El contacto queda como nota en ese lead y la cookie va sin
// lead («por decidir»). Con la dirección, en el paso 2, kommo.js decide: misma dirección y comuna, sigue en ese lead; otra,
// lead nuevo en el mismo contacto. Si el lead abierto no tenía dirección (alguien que abandonó en el paso 1), se sigue en él.
// En un lead que ya existía no se pisa lo que traía escrito: la nota lleva las respuestas nuevas.
//
// Los catálogos son las listas exactas del cotizador «Seguro de Pymes» de ANS (src/data/pyme-catalogos.js,
// docs/referencia/ans-pyme-campos.md). «No sé» NO es una opción de ANS: se acepta para no perder al visitante y el
// resumen lo lista en «Falta confirmar antes de cotizar».
const crypto = require('crypto');
const CAT = require('./src/data/pyme-catalogos.js');
const COMUNAS = new Set(require('./src/data/comunas.json').map(c => c.comuna));
const ACTIVIDADES = new Set(require('./src/data/ans-pyme-actividades.json'));

const NO_SE = 'No sé';
const PASOS = { 1: 'contacto', 2: 'local y construcción', 3: 'montos' };
const BIENES = [['building', 'Edificio'], ['contents', 'Instalaciones y contenido'], ['goods', 'Mercaderías'], ['electronics', 'Equipos electrónicos'], ['machinery', 'Maquinaria']];

// ---------- Validación ----------
const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
const optStr = (v, max) => v === undefined || v === null || v === '' || (typeof v === 'string' && v.length <= max);
const uint = (v, max = 100000000) => Number.isInteger(v) && v >= 0 && v <= max;
const optUint = (v, max) => v === undefined || v === null || uint(v, max);
const inList = (v, lista) => (typeof v === 'string' || typeof v === 'number') && lista.map(String).includes(String(v));
const objeto = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
// Regla heredada del CRM anterior (zod 3 .email()): sin tildes, ñ ni «..». La página usa la misma.
const correoOk = v => /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i.test(v);
const celOk = v => typeof v === 'string' && v.length <= 20 && /^9\d{8}$/.test(v.replace(/\D/g, '').replace(/^56(?=\d{9}$)/, ''));
const rutOk = v => {
    const c = typeof v === 'string' && v.length <= 20 ? v.replace(/[^0-9kK]/g, '').toUpperCase() : '';
    if (!/^\d{7,8}[0-9K]$/.test(c)) return false;
    let suma = 0, factor = 2;
    for (let i = c.length - 2; i >= 0; i--) { suma += Number(c[i]) * factor; factor = factor === 7 ? 2 : factor + 1; }
    const dv = 11 - (suma % 11);
    return c.slice(-1) === (dv === 11 ? '0' : dv === 10 ? 'K' : String(dv));
};

// Un campo de nombre completo. Una página abierta antes del despliegue todavía manda firstName y lastName.
const nombreDe = c => String(c.name || [c.firstName, c.lastName].filter(v => typeof v === 'string').join(' ')).trim();

function erroresContacto(b) {
    const e = [], c = objeto(b.contact);
    if (!str(nombreDe(c), 160)) e.push('contact.name');
    if (!str(c.email, 120) || !correoOk(c.email.trim())) e.push('contact.email');
    if (!celOk(c.phone)) e.push('contact.phone');
    if (!optStr(b.company, 160)) e.push('company');
    return e;
}

function erroresLocal(b) {
    const e = [], l = objeto(b.location), k = objeto(b.building);
    if (!inList(l.locationType, CAT.tipoUbicacion)) e.push('location.locationType');
    if (!str(l.address, 200)) e.push('location.address');
    if (!optStr(l.unit, 80)) e.push('location.unit');
    if (!str(l.comuna, 80) || !COMUNAS.has(l.comuna)) e.push('location.comuna');
    if (!inList(k.wallMaterial, [...CAT.muro, NO_SE])) e.push('building.wallMaterial');
    if (!inList(k.roofMaterial, [...CAT.techo, NO_SE])) e.push('building.roofMaterial');
    if (!inList(k.buildingAge, [...CAT.antiguedad, NO_SE])) e.push('building.buildingAge');
    if (!uint(k.floors, 99) || k.floors < 1) e.push('building.floors');
    const otra = k.activity === CAT.actividadOtra;
    if (!str(k.activity, 160) || (!otra && !ACTIVIDADES.has(k.activity))) e.push('building.activity');
    if (otra && !str(k.activityOther, 160)) e.push('building.activityOther');
    for (const x of ['nearSea', 'nearRiver']) if (typeof k[x] !== 'boolean' && k[x] !== NO_SE) e.push(`building.${x}`);
    return e;
}

function erroresMontos(b) {
    const e = [], a = objeto(b.amounts);
    BIENES.forEach(([k]) => { if (!optUint(a[k])) e.push(`amounts.${k}`); });
    if (a.unknown !== undefined && typeof a.unknown !== 'boolean') e.push('amounts.unknown');
    if (a.unknown !== true && !BIENES.some(([k]) => Number.isInteger(a[k]) && a[k] > 0)) e.push('amounts.alguno');
    if (!inList(a.liability, CAT.rcUF)) e.push('amounts.liability');
    if (!inList(a.glass, CAT.cristalesUF)) e.push('amounts.glass');
    if (!optUint(a.workers, 9999)) e.push('amounts.workers');
    if (!inList(a.accidentalDeath, CAT.muerteInvalidezUF)) e.push('amounts.accidentalDeath');
    return e;
}

// Contratante: se pide en el paso 1 desde el 28-12-2026 (antes, en el último).
function erroresContratante(b) {
    const e = [], h = objeto(b.holder);
    if (!inList(h.personType, CAT.tipoPersona)) e.push('holder.personType');
    if (!rutOk(h.rut)) e.push('holder.rut');
    if (h.personType === 'juridica' && !str(h.businessName, 160)) e.push('holder.businessName');
    if (h.personType === 'natural' && !str(h.firstName, 80)) e.push('holder.firstName');
    if (h.personType === 'natural' && !str(h.lastName, 80)) e.push('holder.lastName');
    if (!optStr(h.secondLastName, 80)) e.push('holder.secondLastName');
    return e;
}
// Una página abierta antes del cambio no manda el contratante en el paso 1: el contacto no se pierde.
const erroresPaso1 = b => erroresContacto(b).concat(b.holder === undefined ? [] : erroresContratante(b));

function erroresCierre(b) {
    const e = [], x = objeto(b.extras), s = objeto(b.security);
    if (x.cashInSafe !== undefined && !inList(x.cashInSafe, CAT.dineroEnCajaUF)) e.push('extras.cashInSafe');
    if (x.valuesTransit !== undefined && !inList(x.valuesTransit, CAT.remesaValoresUF)) e.push('extras.valuesTransit');
    if (x.indemnityPeriod !== undefined && !inList(x.indemnityPeriod, CAT.periodoIndemnizable)) e.push('extras.indemnityPeriod');
    ['politicalRisks', 'foodLiability', 'machineryBreakdown', 'terrorism'].forEach(k => { if (x[k] !== undefined && !inList(x[k], CAT.siNo)) e.push(`extras.${k}`); });
    if (!optUint(x.businessInterruptionAnnual)) e.push('extras.businessInterruptionAnnual');
    if (!optUint(x.tenantImprovements)) e.push('extras.tenantImprovements');

    const listaOk = (v, cat) => v === undefined || (Array.isArray(v) && v.every(i => cat.includes(i)));
    if (!listaOk(s.fire, CAT.seguridadIncendio)) e.push('security.fire');
    if (!listaOk(s.theft, CAT.seguridadRobo)) e.push('security.theft');
    // Siniestros: una página abierta antes del despliegue no los pregunta, así que su ausencia no rechaza el envío.
    if (b.claims !== undefined) {
        const c = objeto(b.claims);
        if (!['Sí', 'No', NO_SE].includes(c.last5Years)) e.push('claims.last5Years');
        if (!optStr(c.detail, 600) || (c.last5Years === 'Sí' && !str(c.detail, 600))) e.push('claims.detail');
    }
    if (!optStr(b.comments, 1500)) e.push('comments');
    return e;
}

const erroresTodo = b => (b.product !== 'pyme' ? ['product'] : []).concat(erroresContacto(b), erroresLocal(b), erroresMontos(b), erroresContratante(b), erroresCierre(b));
const ERRORES_PASO = { 1: erroresPaso1, 2: erroresLocal, 3: erroresMontos };

// ---------- Resúmenes para la nota de Kommo y el correo ----------
const limpio = v => (typeof v === 'string' ? v.trim() : '');
const uf = v => `UF ${Number(v).toLocaleString('es-CL')}`;
const siNo = v => (v === NO_SE ? NO_SE : v ? 'Sí' : 'No');

function lineasContacto(b) {
    const c = objeto(b.contact);
    return [`Contacto: ${nombreDe(c)}`, limpio(b.company) && `Empresa: ${limpio(b.company)}`, `Celular: ${limpio(c.phone)}`, `Correo: ${limpio(c.email)}`];
}

const lineaContratante = b => {
    const h = objeto(b.holder);
    return h.rut ? `Contratante: ${h.personType === 'juridica' ? `${limpio(h.businessName)} (empresa)` : [h.firstName, h.lastName, h.secondLastName].map(limpio).filter(Boolean).join(' ')} · RUT ${limpio(h.rut)}` : '';
};

function lineasLocal(b) {
    const l = objeto(b.location), k = objeto(b.building);
    return [
        `Dirección: ${limpio(l.address)}${limpio(l.unit) ? ', ' + limpio(l.unit) : ''}, ${l.comuna} (${l.locationType})`,
        `Actividad: ${k.activity}${limpio(k.activityOther) ? ': ' + limpio(k.activityOther) : ''}`,
        `Construcción: muros ${k.wallMaterial}, techo ${k.roofMaterial}, antigüedad ${k.buildingAge}, ${k.floors} piso(s)`,
        `Cerca del mar: ${siNo(k.nearSea)} · Cerca de un río: ${siNo(k.nearRiver)}`
    ];
}

function lineasMontos(b) {
    const a = objeto(b.amounts);
    return [
        ...BIENES.filter(([k]) => a[k] > 0).map(([k, t]) => `${t}: ${uf(a[k])}`),
        a.unknown === true && 'Montos: pidió ayuda para calcularlos',
        `Responsabilidad civil: ${uf(a.liability)} · Cristales: ${uf(a.glass)} · Muerte e invalidez accidental: ${uf(a.accidentalDeath)}`,
        Number.isInteger(a.workers) && `Trabajadores: ${a.workers}`
    ];
}

function lineasCierre(b) {
    const x = objeto(b.extras), s = objeto(b.security), c = objeto(b.claims);
    const adicionales = [
        Number(x.cashInSafe) > 0 && `dinero en caja fuerte ${uf(x.cashInSafe)}`,
        Number(x.valuesTransit) > 0 && `remesa de valores ${uf(x.valuesTransit)}`,
        x.politicalRisks === 'SI' && 'riesgos políticos',
        x.businessInterruptionAnnual > 0 && `pérdida de utilidades ${uf(x.businessInterruptionAnnual)} al año, ${x.indemnityPeriod || 'sin periodo'}`,
        x.foodLiability === 'SI' && 'RC de alimentos',
        x.machineryBreakdown === 'SI' && 'avería de maquinaria',
        x.terrorism === 'SI' && 'terrorismo',
        x.tenantImprovements > 0 && `mejoras al inmueble ${uf(x.tenantImprovements)}`
    ].filter(Boolean);
    const lista = v => (Array.isArray(v) && v.length ? v.join('; ') : 'no marcó ninguna');
    return [
        lineaContratante(b),
        `Siniestros en los últimos 5 años: ${c.last5Years || 'no se le preguntó'}${limpio(c.detail) && c.last5Years === 'Sí' ? '. ' + limpio(c.detail) : ''}`,
        `Seguridad contra incendio: ${lista(s.fire)}`,
        `Seguridad contra robo: ${lista(s.theft)}`,
        `Coberturas adicionales: ${adicionales.join(', ') || 'no pidió'}`,
        limpio(b.comments) && `Comentarios: ${limpio(b.comments)}`
    ];
}

// Lo que ANS exige y el visitante no supo: hay que preguntárselo antes de cotizar.
function porConfirmar(b) {
    const k = objeto(b.building), a = objeto(b.amounts), c = objeto(b.claims);
    return [
        k.wallMaterial === NO_SE && 'material de los muros', k.roofMaterial === NO_SE && 'material del techo',
        k.buildingAge === NO_SE && 'antigüedad de la construcción', k.nearSea === NO_SE && 'cercanía al mar', k.nearRiver === NO_SE && 'cercanía a un río',
        a.unknown === true && 'montos a asegurar', c.last5Years === NO_SE && 'siniestros de los últimos 5 años'
    ].filter(Boolean);
}
const lineaPorConfirmar = b => { const f = porConfirmar(b); return f.length ? `FALTA CONFIRMAR ANTES DE COTIZAR: ${f.join(', ')}` : ''; };

// ---------- Cookie con el lead en curso ----------
const COOKIE = 'mercurial_incendio';
const RUTA_COOKIE = '/api/cotizaciones';
const VIGENCIA_MS = 24 * 60 * 60 * 1000;
const huella = v => crypto.createHash('sha256').update(String(v)).digest('hex');
// Sin KOMMO_TOKEN (solo correo) la llave dura lo que el proceso: la cookie solo evita repetir el aviso.
const llaveDe = token => (token ? Buffer.from(crypto.hkdfSync('sha256', token, '', 'mercurial-incendio-lead-v1', 32)) : crypto.randomBytes(32));

function sellar(datos, llave) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', llave, iv);
    const cuerpo = Buffer.concat([c.update(JSON.stringify(datos), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), cuerpo]).toString('base64url');
}
function abrir(sello, llave, ahora = Date.now()) {
    try {
        const b = Buffer.from(String(sello), 'base64url');
        const d = crypto.createDecipheriv('aes-256-gcm', llave, b.subarray(0, 12), { authTagLength: 16 });
        d.setAuthTag(b.subarray(12, 28));
        const datos = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
        return ahora - datos.t < VIGENCIA_MS ? datos : null;
    } catch (e) { return null; }
}

// ---------- Rutas ----------
/** deps: lo que ya existe en server.js. */
function montar(app, { kommo, arm, camposPyme, atribucion, paginaLimpia, mailer, correoDesde, correoPara, crearLimite, ipCliente,
    avisarTelegramRespaldo, enviarEventoMeta, metaFbcDesdeClic, llave = llaveDe(process.env.KOMMO_TOKEN) }) {
    const VENTANA = 10 * 60 * 1000;
    const contactoPermitido = crearLimite(5, VENTANA);
    const avancePermitido = crearLimite(30, VENTANA);
    const finalPermitido = crearLimite(5, VENTANA);
    const conKommo = () => kommo.configurado || kommo.dryRun;
    const idOk = v => typeof v === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(v);
    const OCUPADO = { success: false, message: 'Recibimos varios envíos seguidos. Espera unos minutos.' };
    const INCOMPLETO = fields => ({ success: false, message: 'Hay datos incompletos o inválidos. Revisa el formulario.', fields });

    const leerCookie = (req, envio) => {
        const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
        const d = m && abrir(m[1], llave);
        return d && d.e === huella(envio) ? d : null;
    };
    const opciones = req => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: RUTA_COOKIE });
    const dejarCookie = (req, res, d) => res.cookie(COOKIE, sellar({ ...d, t: Date.now() }, llave), { ...opciones(req), maxAge: VIGENCIA_MS });

    // Un reintento idéntico (corte de red, doble clic) espera el primer resultado y no duplica nada. La llave incluye el
    // contenido: el id de envío solo no basta para recuperar el lead de otra persona.
    const enCurso = new Map();
    function unaVez(envio, cuerpo, hacer) {
        const k = huella(envio + JSON.stringify(cuerpo)), ahora = Date.now();
        if (enCurso.size > 2000) for (const [c, v] of enCurso) if (ahora - v.t > 30 * 60 * 1000) enCurso.delete(c);
        const previo = enCurso.get(k);
        if (previo && ahora - previo.t < 30 * 60 * 1000) return previo.p;
        const p = hacer().then(r => { if (r.status !== 200) enCurso.delete(k); return r; }, err => { enCurso.delete(k); throw err; });
        enCurso.set(k, { t: ahora, p });
        return p;
    }

    // En un lead que ya existía antes de esta visita no se cambia lo que traía escrito (cookie.x).
    const sinPisar = (campos, previo) => Object.fromEntries(Object.entries(campos).filter(([k]) => !(previo.x || []).includes(k)));
    const enLinea = v => limpio(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 120);
    const quien = b => enLinea(limpio(objeto(b.holder).businessName) || limpio(b.company) || nombreDe(objeto(b.contact)));
    const pie = (b, at) => [
        `\nEnviado desde: ${paginaLimpia(objeto(b.tracking).pageUrl) || 'mercurial.cl/seguros/incendio'}`,
        ...atribucion.lineasCorreo(at),
        `Fecha: ${new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`
    ];
    const nuevoLead = (b, at, lineas, etiquetas = []) => ({
        titulo: `Cotización Incendio · ${quien(b)}`,
        nombre: nombreDe(objeto(b.contact)), telefono: b.contact.phone, correo: b.contact.email,
        empresa: limpio(objeto(b.holder).businessName) || limpio(b.company),
        etiquetas: ['web', 'incendio', 'pyme', at && at.ultimo && at.ultimo.fuente, ...etiquetas],
        campos: camposPyme(b), nota: lineas.join('\n')
    });
    const correo = async (b, asunto, lineas) => {
        if (!mailer) return false;
        try {
            await mailer.sendMail({ from: correoDesde, to: correoPara, replyTo: limpio(b.contact.email), subject: asunto, text: lineas.join('\n') });
            return true;
        } catch (e) {
            console.error('[Incendio] No salió el correo:', e.code || e.responseCode || 'ERROR_SMTP');
            return false;
        }
    };
    // Lead de Meta: solo con consentimiento de cookies. El event_id es el id de envío (el mismo en el píxel).
    const leadMeta = (req, b, at, envio) => {
        const t = objeto(b.tracking);
        if (t.metaConsent !== true) return;
        const [nombre, ...resto] = nombreDe(b.contact).split(/\s+/), clic = atribucion.clicMeta(at);
        enviarEventoMeta(req, {
            eventName: 'Lead', eventId: envio, eventSourceUrl: paginaLimpia(t.pageUrl) || undefined,
            userData: { email: b.contact.email, phone: b.contact.phone, firstName: nombre, lastName: resto.join(' '), city: objeto(b.location).comuna, fbc: metaFbcDesdeClic(clic.fbclid, clic.t) },
            customData: { content_name: 'Seguro Incendio' }
        });
    };

    const paso1 = b => ({ contact: b.contact, company: b.company, holder: b.holder });
    // El ARM (arm.js) recibe una copia de cada paso. Solo se espera si falló el correo. Si no está configurado, no hace nada.
    async function guardarContacto(req, b, envio, previo) {
        const at = atribucion.leerAtribucion(b);
        const contacto = [...lineasContacto(b), lineaContratante(b)].filter(Boolean);
        // Volvió al paso 1 y corrigió sus datos: se avisa en el mismo lead. El contacto de Kommo no se toca, porque
        // puede ser uno que ya existía con otras conversaciones.
        if (previo && previo.l) {
            const r = await kommo.actualizar(previo.l, { campos: sinPisar({ rut: limpio(objeto(b.holder).rut) }, previo), nota: ['CONTACTO CORREGIDO por el visitante. Usar estos datos:', ...contacto].join('\n') });
            if (r.enviado) {
                arm.pasoIncendio(envio, 1, paso1(b));
                return { status: 200, lead: previo.l, llenas: previo.x };
            }
        }
        const lineas = ['Tipo: Cotización Incendio, paso 1 de 4 (contacto)', ...contacto,
            'Todavía está completando el formulario. Si no lo termina, este es su contacto. Si cotiza otra propiedad, queda en un lead aparte.', ...pie(b, at)].filter(Boolean);
        const r = conKommo() ? await kommo.enviar(nuevoLead(b, at, lineas)) : { enviado: false };
        // Ya tenía un lead de incendio con dirección: puede ser esa propiedad u otra. Se decide en el paso 2.
        const porDecidir = Boolean(r.repetido && r.llenas.includes('direccion'));
        const asunto = `[Web] Cotización Incendio · ${quien(b)}`;
        const enArm = arm.pasoIncendio(envio, 1, paso1(b));
        const salio = await correo(b, r.enviado ? `${asunto} · ya está en Kommo` : conKommo() ? `[RESPALDO: no llegó a Kommo] ${asunto}` : asunto, lineas);
        if (conKommo() && !r.enviado) avisarTelegramRespaldo(asunto, lineas, 'Lead de incendio que NO llegó a Kommo');
        if (!r.enviado && !salio && !await arm.recibido(enArm)) return { status: 502 };
        leadMeta(req, b, at, envio);
        return { status: 200, lead: porDecidir ? null : r.leadId || null, porDecidir, llenas: r.llenas };
    }

    app.post('/api/cotizaciones/incendio/paso', async (req, res, next) => {
        try {
            const b = objeto(req.body), paso = b.paso, envio = b.envio_id;
            // Campo trampa: se responde éxito sin guardar nada.
            if (limpio(b.sitio_web)) return res.json({ success: true, guardado: false });
            if (!ERRORES_PASO[paso] || !idOk(envio)) return res.status(400).json({ success: false, message: 'Solicitud inválida.' });
            const errores = ERRORES_PASO[paso](b);
            if (errores.length) return res.status(400).json(INCOMPLETO(errores));
            const previo = leerCookie(req, envio);

            if (paso === 1) {
                if (!conKommo() && !mailer) return res.status(503).json({ success: false, message: 'El formulario no está disponible en este momento.' });
                const datos = [nombreDe(b.contact), b.contact.phone, b.contact.email, limpio(b.company), objeto(b.holder)];
                const c = huella(JSON.stringify(datos));
                if (previo && previo.c === c) return res.json({ success: true, guardado: true });
                if (!contactoPermitido(ipCliente(req))) return res.status(429).json(OCUPADO);
                const r = await unaVez(envio, [datos, previo && previo.c], () => guardarContacto(req, b, envio, previo));
                if (r.status !== 200) return res.status(r.status).json({ success: false, message: 'No pudimos guardar tus datos en este momento.' });
                dejarCookie(req, res, { l: r.lead, d: r.porDecidir, x: r.llenas, e: huella(envio), c });
                return res.json({ success: true, guardado: true });
            }

            // Paso 2 con el lead por decidir: con la dirección, kommo.js encuentra el de esa propiedad o crea uno nuevo.
            if (paso === 2 && previo && previo.d) {
                const falta = erroresPaso1(b);
                if (falta.length) return res.status(400).json(INCOMPLETO(falta));
                if (!avancePermitido(ipCliente(req))) return res.status(429).json(OCUPADO);
                const r = await unaVez(envio, [paso, b.contact, b.company, b.holder, b.location, b.building], async () => {
                    const at = atribucion.leerAtribucion(b);
                    const lineas = [`Tipo: Cotización Incendio, paso 2 de 4 (${PASOS[2]})`, ...lineasContacto(b), lineaContratante(b), ...lineasLocal(b), lineaPorConfirmar(b), ...pie(b, at)].filter(Boolean);
                    const k = await kommo.enviar(nuevoLead(b, at, lineas));
                    arm.pasoIncendio(envio, 2, { ...paso1(b), location: b.location, building: b.building });
                    return { status: k.enviado ? 200 : 502, lead: k.leadId, llenas: k.llenas };
                });
                if (r.status !== 200) return res.json({ success: true, guardado: false });
                dejarCookie(req, res, { l: r.lead, x: r.llenas, e: previo.e, c: previo.c });
                return res.json({ success: true, guardado: true });
            }
            // Pasos 2 y 3: completan lo que dejó el paso 1. Sin lead en Kommo van solo al ARM; el correo sale con el último.
            if (!previo) return res.json({ success: true, guardado: false });
            if (!avancePermitido(ipCliente(req))) return res.status(429).json(OCUPADO);
            const parcial = paso === 2 ? { location: b.location, building: b.building } : { amounts: b.amounts };
            if (!previo.l) {
                await unaVez(envio, [paso, parcial], async () => { arm.pasoIncendio(envio, paso, parcial); return { status: 200 }; });
                return res.json({ success: true, guardado: false });
            }
            const lineas = [`Incendio, paso ${paso} de 4 (${PASOS[paso]})`, ...(paso === 2 ? lineasLocal(b) : lineasMontos(b)), lineaPorConfirmar(parcial)].filter(Boolean);
            const r = await unaVez(envio, [paso, parcial], async () => {
                arm.pasoIncendio(envio, paso, parcial);
                const k = await kommo.actualizar(previo.l, { campos: sinPisar(camposPyme(parcial), previo), nota: lineas.join('\n') });
                return { status: k.enviado ? 200 : 502 };
            });
            return res.json({ success: true, guardado: r.status === 200 });
        } catch (e) { next(e); }
    });

    async function guardarTodo(req, b, envio, previo) {
        const at = atribucion.leerAtribucion(b);
        const lineas = ['Tipo: Cotización Incendio, formulario completo', lineaPorConfirmar(b), ...lineasContacto(b), ...lineasLocal(b),
            ...lineasMontos(b), ...lineasCierre(b), ...pie(b, at)].filter(Boolean);
        const asunto = `[Web] Cotización Incendio · ${quien(b)}`;
        let r = { enviado: false };
        if (previo && previo.l) r = await kommo.actualizar(previo.l, { campos: sinPisar(camposPyme(b), previo), nota: lineas.join('\n'), etiquetas: ['formulario-completo'] });
        // Se crea un lead nuevo si no había, o si Kommo dice que ese ya no existe (lo borraron). Si no respondió, no: podría
        // quedar duplicado, y el correo de respaldo ya lleva todo.
        if (!r.enviado && conKommo() && (!(previo && previo.l) || r.perdido)) {
            r = await kommo.enviar(nuevoLead(b, at, lineas, ['formulario-completo']));
            // Quedó como nota en un lead que ya existía: falta marcarlo como completo.
            if (r.repetido) await kommo.actualizar(r.leadId, { etiquetas: ['formulario-completo'] });
        }
        const enArm = arm.incendioCompleto(envio, b);
        if (!r.enviado) {
            if (conKommo()) avisarTelegramRespaldo(asunto, lineas, 'Formulario de incendio que NO llegó a Kommo');
            if (!await correo(b, conKommo() ? `[RESPALDO: no llegó a Kommo] ${asunto}` : `${asunto} · formulario completo`, lineas) && !await arm.recibido(enArm)) return { status: 502 };
        }
        // Con paso 1 guardado, el Lead de Meta ya salió ahí.
        if (!previo) leadMeta(req, b, at, envio);
        return { status: 200 };
    }

    app.post('/api/cotizaciones/pyme', async (req, res, next) => {
        try {
            if (!conKommo() && !mailer) return res.status(503).json({ success: false, message: 'El formulario no está disponible en este momento.' });
            const envio = (req.get('Idempotency-Key') || '').trim(), b = objeto(req.body);
            if (!idOk(envio)) return res.status(400).json({ success: false, message: 'Solicitud inválida (falta identificador de envío).' });
            if (limpio(b.sitio_web)) return res.json({ success: true, message: 'Antecedentes recibidos' });
            const errores = erroresTodo(b);
            if (errores.length) return res.status(400).json(INCOMPLETO(errores));
            if (!finalPermitido(ipCliente(req))) return res.status(429).json(OCUPADO);
            const { tracking, atribucion: _, ...contenido } = b;
            const r = await unaVez(envio, contenido, () => guardarTodo(req, b, envio, leerCookie(req, envio)));
            if (r.status !== 200) return res.status(502).json({ success: false, message: 'No pudimos registrar tus antecedentes en este momento.' });
            res.clearCookie(COOKIE, opciones(req));
            return res.json({ success: true, message: 'Antecedentes recibidos' });
        } catch (e) { next(e); }
    });
}

module.exports = { montar, sellar, abrir, llaveDe, erroresTodo, erroresContacto, erroresLocal, erroresMontos, porConfirmar, lineasCierre, NO_SE, COOKIE };
