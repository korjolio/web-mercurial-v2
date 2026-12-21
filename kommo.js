// Leads de la web → Kommo (CRM en prueba, dic. 2026). Desde el 21-12-2026 es el destino de todos los leads de
// /api/contacto (server.js espera la respuesta para marcar el correo) y recibe una copia de /cotizar-incendio.
// Si Kommo falla, el correo sale marcado como respaldo.
//
// Crea en una sola llamada el lead, su contacto (nombre, celular, correo) y la empresa, con etiquetas por ramo
// (POST /api/v4/leads/complex), y después deja el resumen del formulario como nota del lead
// (POST /api/v4/leads/notes, tipo «common»). Docs: https://developers.kommo.com/reference/complex-leads y
// https://developers.kommo.com/reference/add-notes
//
// Las respuestas del formulario van además como campos propios del lead (CAMPOS, más abajo), para filtrar en Kommo y
// que quien siga la conversación no las pregunte de nuevo. Los campos se crean a mano en Kommo con el nombre exacto de
// CAMPOS; aquí se leen sus ids (GET /api/v4/leads/custom_fields), así que no hay variables por campo. Un campo que
// no existe, o cuyo tipo u opción no calza, se omite; si Kommo rechaza el lead con campos, se reintenta sin ellos. La
// nota lleva siempre todo. Docs: https://developers.kommo.com/reference/custom-fields
//
// Variables (solo en Railway, nunca en el repo):
//   KOMMO_SUBDOMINIO  el de la cuenta: «mercurial» si se entra por https://mercurial.kommo.com
//   KOMMO_TOKEN       token de larga duración de una integración privada (Ajustes → Integraciones → Crear integración
//                     → privada → Llaves y alcances → Generar token de larga duración). Va como «Authorization: Bearer».
//   KOMMO_PIPELINE_ID, KOMMO_STATUS_ID  opcionales: embudo y etapa. Sin ellos Kommo usa la primera etapa del embudo principal.
//   KOMMO_DRY_RUN=1   imprime lo que mandaría sin llamar a Kommo (solo local: el log lleva datos personales).
//   KOMMO_URL_PRUEBA  solo pruebas: un Kommo falso en http://127.0.0.1:PUERTO o http://localhost:PUERTO (otra URL se ignora).
// Si falta KOMMO_SUBDOMINIO o KOMMO_TOKEN no hace nada. Nunca lanza: server.js no lo espera y si Kommo falla o tarda
// más de PLAZO_MS solo queda «[Kommo] …» en el log, sin datos personales.

const PLAZO_MS = 8000;
// Lectura de los campos de Kommo: plazo corto (si falla, el lead sale sin campos) y se recuerda 10 minutos.
const PLAZO_CAMPOS_MS = 3000;
const VIGENCIA_CAMPOS_MS = 10 * 60 * 1000;

// Celular chileno en E.164 (+569XXXXXXXX), así Kommo lo cruza con el chat de WhatsApp. Si no calza, va tal cual.
const telefonoE164 = v => {
    const crudo = String(v || '').trim();
    const d = crudo.replace(/\D/g, '').replace(/^56(?=9\d{8}$)/, '');
    return /^9\d{8}$/.test(d) ? '+56' + d : crudo;
};

const texto = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
// Etiqueta: minúsculas, sin tildes, números y guion.
const etiqueta = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

// --- Campos propios del lead ---
// clave (la que usa el código y los formularios nuevos) → nombre y tipo del campo en Kommo. El nombre se compara sin
// tildes ni mayúsculas. Casi todo es texto a propósito: los formularios mandan tramos («5 a 9») y «No sé».
// Un campo más: agregarlo aquí y crearlo en Kommo con el mismo nombre. Kommo acepta hasta 40 valores por lead.
const RAMOS = {
    flotas: 'Flotas', transporte: 'Transporte', incendio: 'Incendio', responsabilidad_civil: 'Responsabilidad civil',
    colectivos: 'Colectivos', obras: 'Obras (TRC)', auto: 'Auto', desgravamen: 'Desgravamen', condominio: 'Condominio', otro: 'Otro'
};
const CAMPOS = {
    // Comunes
    ramo: { nombre: 'Ramo', tipo: 'select', opciones: Object.values(RAMOS) },
    motivo: { nombre: 'Motivo', tipo: 'text' },
    fecha_limite: { nombre: 'Fecha límite', tipo: 'date' },
    mes_vencimiento: { nombre: 'Mes de vencimiento', tipo: 'text' },
    seguro_actual: { nombre: 'Seguro actual', tipo: 'text' },
    monto: { nombre: 'Monto a asegurar', tipo: 'text' },
    actividad: { nombre: 'Actividad', tipo: 'text' },
    rut: { nombre: 'RUT', tipo: 'text' },
    comuna: { nombre: 'Comuna', tipo: 'text' },
    fecha_inicio: { nombre: 'Fecha de inicio', tipo: 'date' },
    // Flota (y camiones de la póliza anual de transporte)
    cantidad_vehiculos: { nombre: 'Cantidad de vehículos', tipo: 'text' },
    tipo_vehiculos: { nombre: 'Tipo de vehículos', tipo: 'text' },
    uso_vehiculos: { nombre: 'Uso de los vehículos', tipo: 'text' },
    // Responsabilidad civil y obras
    monto_rc: { nombre: 'Monto de RC', tipo: 'text' },
    quien_exige: { nombre: 'Quién lo exige', tipo: 'text' },
    // Equipo
    seguros_busca: { nombre: 'Seguros que busca', tipo: 'text' },
    trabajadores: { nombre: 'Número de trabajadores', tipo: 'text' },
    // Desgravamen
    edad: { nombre: 'Edad', tipo: 'text' },
    plazo_credito: { nombre: 'Plazo del crédito', tipo: 'text' },
    banco: { nombre: 'Banco', tipo: 'text' },
    rechazo_previo: { nombre: 'Rechazo previo', tipo: 'text' },
    fuera_de_alcance: { nombre: 'Fuera de alcance', tipo: 'checkbox' },
    // Transporte
    operacion: { nombre: 'Operación', tipo: 'text' },
    mercaderia: { nombre: 'Mercadería', tipo: 'text' },
    medio: { nombre: 'Medio de transporte', tipo: 'text' },
    origen: { nombre: 'Origen', tipo: 'text' },
    destino: { nombre: 'Destino', tipo: 'text' },
    embarques: { nombre: 'Embarques al año', tipo: 'text' },
    // Auto
    vehiculo: { nombre: 'Patente o vehículo', tipo: 'text' },
    // Incendio
    direccion: { nombre: 'Dirección', tipo: 'text' },
    construccion: { nombre: 'Construcción', tipo: 'text' }
};

// Formularios nuevos: basta que el navegador mande la respuesta con la misma clave de CAMPOS (texto, o arreglo si es de
// selección múltiple; fechas AAAA-MM-DD), que validarContacto (server.js) la valide y que se agregue aquí, en la
// línea de su formulario (el `seguro` de las cotizaciones; en el resto, el `tipo`). Solo claves YA validadas en
// server.js: lo que no está en la lista no se manda como campo.
const CLAVES_FORMULARIO = {
    Flotas: [],
    'Responsabilidad civil': [],
    'Colectivo de salud': [],
    Obras: [],
    Condominio: [],
    desgravamen: []
};

const numCl = n => Number(n).toLocaleString('es-CL');
const unir = (partes, sep = ', ') => partes.filter(Boolean).join(sep);

/**
 * Campos de un envío ya validado de /api/contacto. `extra` trae lo que server.js ya calculó:
 *   ramo (clave de RAMOS), ter (resumen de transporte), rut, comuna, vehiculo, fueraDeAlcance.
 */
function camposContacto(b, { ramo, ter, rut, comuna, vehiculo, fueraDeAlcance } = {}) {
    const c = { ramo: RAMOS[ramo], rut, comuna, vehiculo };
    if (b.tipo === 'consulta') c.motivo = 'Consulta';
    if (b.tipo === 'desgravamen') Object.assign(c, {
        motivo: b.situacion, rechazo_previo: b.rechazo, banco: b.banco, monto: b.capital, fuera_de_alcance: Boolean(fueraDeAlcance)
    });
    if (b.tipo === 'certificado' || (b.tipo === 'carga' && !ter)) Object.assign(c, {
        operacion: b.operacion, mercaderia: b.mercaderia, medio: b.medio, origen: b.origen, embarques: b.embarques, seguro_actual: b.asegura_hoy,
        monto: b.tipo === 'certificado' ? `US$${numCl(String(b.valor_mercaderia).replace(/\D/g, ''))}` : `${b.valor} por embarque`
    });
    if (ter && b.ref === 'TRANSPORTE-CONTACTO') c.motivo = ter.datos.necesidad;
    else if (ter) {
        const d = ter.datos;
        Object.assign(c, {
            operacion: ter.operacion, mercaderia: ter.mercaderia, medio: d.medio || d.vehiculo,
            origen: d.origen || d.pais_origen, destino: d.destino || d.pais_destino,
            embarques: d.embarques || d.frecuencia, seguro_actual: b.asegura_hoy,
            fecha_inicio: b.fecha_viaje || b.fecha_embarque || b.vigencia_inicio,
            monto: d.monto_envio || unir([
                d.valor_embarque && `${d.valor_embarque} por embarque`, d.monto_viaje && `${d.monto_viaje} por viaje`,
                (d.valor_anual || d.monto_anual) && `${d.valor_anual || d.monto_anual} al año`
            ])
        });
        if (Array.isArray(b.unidades)) {
            c.cantidad_vehiculos = b.unidades.reduce((s, u) => s + Number(u.cantidad), 0);
            c.tipo_vehiculos = d.unidades;
        }
    }
    for (const clave of CLAVES_FORMULARIO[b.tipo === 'cotizacion' ? b.seguro : b.tipo] || []) c[clave] = b[clave];
    return c;
}

/**
 * Campos del formulario de incendio (incendio.js), completos o de un solo paso: lo que no viene no se manda y no borra lo
 * que ya está en el lead. El monto es la suma de lo asegurado en incendio, en UF.
 */
function camposPyme({ holder = {}, location = {}, building = {}, amounts = {} }) {
    const total = ['building', 'contents', 'goods', 'electronics', 'machinery'].reduce((s, k) => s + (Number(amounts[k]) || 0), 0);
    return {
        ramo: RAMOS.incendio, rut: holder.rut, comuna: location.comuna, direccion: unir([location.address, location.unit]),
        actividad: building.activityOther || building.activity,
        construccion: building.wallMaterial && unir([`Muros ${building.wallMaterial}`, `techo ${building.roofMaterial}`, building.buildingAge === 'No sé' ? 'antigüedad No sé' : building.buildingAge, `${building.floors} piso(s)`]),
        monto: total ? `UF ${numCl(total)}` : amounts.unknown ? 'No sé' : '', monto_rc: Number(amounts.liability) ? `UF ${numCl(amounts.liability)}` : '',
        trabajadores: amounts.workers
    };
}

const fechaIso = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T12:00:00Z')) ? v : null);
const vacio = v => v === undefined || v === null || v === false || (Array.isArray(v) ? !v.length : String(v).trim() === '');

// Un valor en el formato que pide Kommo según el tipo del campo; null si no calza (ese campo se omite).
function valoresKommo(tipo, opciones, valor) {
    const partes = (Array.isArray(valor) ? valor : [valor]).map(v => (v === true ? 'Sí' : String(v).trim()));
    const uno = partes.join(', ');
    switch (tipo) {
        case 'text': case 'textarea':
            return [{ value: (fechaIso(uno) ? uno.split('-').reverse().join('-') : uno).slice(0, tipo === 'text' ? 250 : 2000) }];
        case 'numeric':
            return /^\d+(\.\d+)?$/.test(uno) ? [{ value: uno }] : null;
        case 'checkbox':
            return ['si', 'no'].includes(etiqueta(uno)) ? [{ value: etiqueta(uno) === 'si' }] : null;
        case 'date': // Mediodía UTC: el mismo día en Chile.
            return fechaIso(uno) ? [{ value: Date.parse(uno + 'T12:00:00Z') / 1000 }] : null;
        case 'select': case 'radiobutton': case 'multiselect': {
            const ids = partes.map(p => (opciones || []).find(o => etiqueta(o.value) === etiqueta(p))).filter(Boolean).map(o => ({ enum_id: o.id }));
            return ids.length === partes.length && (tipo === 'multiselect' || ids.length === 1) ? ids : null;
        }
        default: return null;
    }
}

/** campos {clave: valor} + campos que existen en Kommo → custom_fields_values, más los nombres que quedaron fuera. */
function armarCampos(campos, existentes) {
    const porNombre = new Map();
    for (const f of existentes || []) if (f && f.id && !porNombre.has(etiqueta(f.name))) porNombre.set(etiqueta(f.name), f);
    const valores = [], omitidos = [];
    for (const [clave, valor] of Object.entries(campos || {})) {
        const def = CAMPOS[clave];
        if (!def || vacio(valor)) continue;
        const f = porNombre.get(etiqueta(def.nombre));
        // El tipo real manda: si en Kommo quedó como otro tipo, se manda solo si el valor sirve para ese tipo.
        const values = f && valoresKommo(typeof f.type === 'string' ? f.type : def.tipo, f.enums, valor);
        if (values) valores.push({ field_id: f.id, values });
        else omitidos.push(def.nombre);
    }
    return { valores, omitidos };
}

// lead: { titulo, nombre, telefono, correo, empresa, etiquetas: [..], campos: {clave: valor}, nota }
// Devuelve el cuerpo de /api/v4/leads/complex (un arreglo con un lead) y el texto de la nota.
function armar(lead, env = process.env, valoresCampos = []) {
    const pipeline = Number(env.KOMMO_PIPELINE_ID);
    const etapa = Number(env.KOMMO_STATUS_ID);
    const telefono = telefonoE164(lead.telefono);
    const correo = texto(lead.correo, 120).toLowerCase();
    const campos = [];
    if (telefono) campos.push({ field_code: 'PHONE', values: [{ value: telefono, enum_code: 'MOB' }] });
    if (correo) campos.push({ field_code: 'EMAIL', values: [{ value: correo, enum_code: 'WORK' }] });
    const contacto = { name: texto(lead.nombre || lead.empresa || telefono, 200) };
    if (campos.length) contacto.custom_fields_values = campos;
    const etiquetas = [...new Set((lead.etiquetas || []).map(etiqueta).filter(Boolean))];
    const empresa = texto(lead.empresa, 200);
    const l = {
        name: texto(lead.titulo, 250) || 'Lead web',
        ...(Number.isInteger(pipeline) && pipeline > 0 ? { pipeline_id: pipeline } : {}),
        ...(Number.isInteger(etapa) && etapa > 0 ? { status_id: etapa } : {}),
        ...(valoresCampos.length ? { custom_fields_values: valoresCampos } : {}),
        _embedded: {
            contacts: [contacto],
            ...(empresa ? { companies: [{ name: empresa }] } : {}),
            ...(etiquetas.length ? { tags: etiquetas.map(name => ({ name })) } : {})
        }
    };
    return { cuerpo: [l], nota: texto(lead.nota, 8000) };
}

// El id del lead creado: la doc muestra un arreglo [{ id, contact_id, company_id, merged }]; por si acaso también
// se acepta la forma HAL ({ _embedded: { leads: [...] } }).
const idLead = data => {
    const fila = Array.isArray(data) ? data[0] : data && data._embedded && Array.isArray(data._embedded.leads) ? data._embedded.leads[0] : null;
    return fila && Number.isInteger(fila.id) ? fila.id : null;
};

// URL de la API: https://{subdominio}.kommo.com/api/v4. KOMMO_URL_PRUEBA (Kommo falso de las pruebas de server.js) solo
// vale en esta máquina, así el token nunca sale a otro host.
function baseKommo(env = process.env) {
    const sub = String(env.KOMMO_SUBDOMINIO || '').trim().toLowerCase();
    const urlPrueba = String(env.KOMMO_URL_PRUEBA || '').trim();
    if (/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(urlPrueba)) return `${urlPrueba}/api/v4`;
    return `https://${sub}.kommo.com/api/v4`;
}

// `base` solo para pruebas (servidor falso local); en producción la URL sale siempre del subdominio.
function crearKommo(env = process.env, { log = console.log, logError = console.error, plazoMs = PLAZO_MS, base: baseFalsa } = {}) {
    const sub = String(env.KOMMO_SUBDOMINIO || '').trim().toLowerCase();
    const token = env.KOMMO_TOKEN;
    const dryRun = env.KOMMO_DRY_RUN === '1';
    // Solo el subdominio (letras, números y guion): la URL la arma el sitio, así el token no viaja a otro host.
    const subOk = /^[a-z0-9][a-z0-9-]{0,62}$/.test(sub);
    const configurado = Boolean(subOk && token);
    const base = baseFalsa || baseKommo(env);

    async function llamar(ruta, cuerpo, plazo = plazoMs, metodo = cuerpo ? 'POST' : 'GET') {
        const control = new AbortController();
        const reloj = setTimeout(() => control.abort(), plazo);
        try {
            const r = await fetch(base + ruta, {
                method: metodo,
                headers: { Authorization: `Bearer ${token}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
                body: cuerpo ? JSON.stringify(cuerpo) : undefined,
                signal: control.signal
            });
            const data = await r.json().catch(() => null);
            return { ok: r.ok, status: r.status, data };
        } finally {
            clearTimeout(reloj);
        }
    }

    // Campos de lead que existen en la cuenta. Nunca lanza: si no se pueden leer, el lead sale sin campos.
    let leidos = { t: 0, lista: [] };
    async function camposExistentes() {
        if (leidos.t && Date.now() - leidos.t < VIGENCIA_CAMPOS_MS) return leidos.lista;
        try {
            const r = await llamar('/leads/custom_fields?limit=250', null, Math.min(plazoMs, PLAZO_CAMPOS_MS));
            const lista = r.data && r.data._embedded && r.data._embedded.custom_fields;
            if (r.ok && Array.isArray(lista)) {
                leidos = { t: Date.now(), lista };
                return lista;
            }
            logError(`[Kommo] No se pudieron leer los campos del lead: ${r.status}`);
        } catch (e) {
            logError('[Kommo] No se pudieron leer los campos del lead: sin respuesta');
        }
        return [];
    }

    // Devuelve una promesa que nunca rechaza: { enviado, leadId, status } (para pruebas; server.js no la espera).
    async function enviar(lead) {
        let armado;
        try { armado = armar(lead, env); } catch (e) { logError('[Kommo] No se pudo armar el lead'); return { enviado: false, status: 'armar' }; }
        if (dryRun) {
            log('[Kommo] DRY RUN, no se llama a Kommo. Se mandaría:\n' + JSON.stringify({ ...armado, campos: lead.campos }, null, 2));
            return { enviado: true, dryRun: true };
        }
        if (!configurado) return { enviado: false, status: 'sin-configurar' };
        try {
            const pedidos = Object.entries(lead.campos || {}).some(([k, v]) => CAMPOS[k] && !vacio(v));
            const existentes = pedidos ? await camposExistentes() : [];
            const { valores, omitidos } = armarCampos(lead.campos, existentes);
            // Solo nombres de campos, nunca respuestas.
            if (existentes.length && omitidos.length) log(`[Kommo] Campos que no existen en Kommo o no calzan (van solo en la nota): ${omitidos.join(', ')}`);
            let r = await llamar('/leads/complex', armar(lead, env, valores).cuerpo);
            // Rechazo por datos (no por plazo ni caída, que podría duplicar el lead): otra vez, sin los campos propios.
            if (valores.length && (r.status === 400 || r.status === 422)) {
                logError(`[Kommo] Rechazó el lead con campos propios (${r.status}); se reintenta sin ellos`);
                leidos = { t: 0, lista: [] };
                r = await llamar('/leads/complex', armado.cuerpo);
            }
            const id = r.ok ? idLead(r.data) : null;
            if (!id) {
                // Sin datos personales: estado y la respuesta de Kommo, recortada.
                logError(`[Kommo] No se pudo crear el lead: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
                return { enviado: false, status: r.status };
            }
            if (armado.nota) {
                const n = await llamar('/leads/notes', [{ entity_id: id, note_type: 'common', params: { text: armado.nota } }]);
                if (!n.ok) logError(`[Kommo] Lead ${id} creado, pero la nota falló: ${n.status}`);
            }
            const unido = Array.isArray(r.data) && r.data[0] && r.data[0].merged === true;
            log(`[Kommo] Lead ${id} ${unido ? 'unido a uno que ya existía' : 'creado'}`);
            return { enviado: true, leadId: id, status: r.status };
        } catch (e) {
            const status = e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || 'error-red';
            logError(`[Kommo] No se pudo crear el lead: ${status}`);
            return { enviado: false, status };
        }
    }

    // Completa un lead que ya existe (formularios que guardan el contacto en el primer paso): campos propios y etiquetas
    // (PATCH /api/v4/leads/{id}, https://developers.kommo.com/reference/updating-single-lead) más una nota con el resumen.
    // cambios: { campos: {clave: valor}, etiquetas: [..], nota }. No toca el nombre, la etapa ni el contacto. Nunca lanza.
    // `enviado` es verdadero si la nota quedó, porque lleva todo; `perdido`, si Kommo rechazó las dos llamadas (no lo encuentra).
    async function actualizar(leadId, { campos, etiquetas = [], nota } = {}) {
        if (dryRun) {
            log(`[Kommo] DRY RUN, no se llama a Kommo. Se completaría el lead ${leadId}:\n` + JSON.stringify({ campos, etiquetas, nota }, null, 2));
            return { enviado: true, dryRun: true };
        }
        if (!configurado || !Number.isInteger(leadId)) return { enviado: false, status: 'sin-configurar' };
        const rechazo = r => r.status === 400 || r.status === 404 || r.status === 422;
        try {
            const pedidos = Object.entries(campos || {}).some(([k, v]) => CAMPOS[k] && !vacio(v));
            const { valores } = armarCampos(campos, pedidos ? await camposExistentes() : []);
            const tags = [...new Set(etiquetas.map(etiqueta).filter(Boolean))].map(name => ({ name }));
            const conTags = tags.length ? { tags_to_add: tags } : {};
            let p = { ok: true };
            if (valores.length || tags.length) {
                p = await llamar(`/leads/${leadId}`, { ...(valores.length ? { custom_fields_values: valores } : {}), ...conTags }, plazoMs, 'PATCH');
                if (valores.length && tags.length && rechazo(p)) p = await llamar(`/leads/${leadId}`, conTags, plazoMs, 'PATCH');
                if (!p.ok) logError(`[Kommo] Lead ${leadId}: no se pudieron completar los campos: ${p.status}`);
            }
            const n = await llamar('/leads/notes', [{ entity_id: leadId, note_type: 'common', params: { text: texto(nota, 8000) } }]);
            if (!n.ok) logError(`[Kommo] Lead ${leadId}: la nota falló: ${n.status}`);
            else log(`[Kommo] Lead ${leadId} completado`);
            return { enviado: n.ok, status: n.status, perdido: rechazo(n) && (!p.status || rechazo(p)) };
        } catch (e) {
            const status = e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || 'error-red';
            logError(`[Kommo] No se pudo completar el lead ${leadId}: ${status}`);
            return { enviado: false, status };
        }
    }

    return { configurado, dryRun, enviar, actualizar };
}

module.exports = { crearKommo, armar, armarCampos, camposContacto, camposPyme, CAMPOS, RAMOS, CLAVES_FORMULARIO, baseKommo, telefonoE164, etiqueta, idLead, PLAZO_MS };
