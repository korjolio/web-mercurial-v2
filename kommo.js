// Leads de la web → Kommo (CRM en prueba, dic. 2026). Desde el 21-12-2026 es el destino de todos los leads de
// /api/contacto (server.js espera la respuesta para marcar el correo) y recibe una copia de /cotizar-incendio.
// Si Kommo falla, el correo sale marcado como respaldo.
//
// Crea en una sola llamada el lead, su contacto (nombre, celular, correo) y la empresa, con etiquetas por ramo
// (POST /api/v4/leads/complex), y después deja el resumen del formulario como nota del lead
// (POST /api/v4/leads/notes, tipo «common»). Docs: https://developers.kommo.com/reference/complex-leads y
// https://developers.kommo.com/reference/add-notes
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

// lead: { titulo, nombre, telefono, correo, empresa, etiquetas: [..], nota }
// Devuelve el cuerpo de /api/v4/leads/complex (un arreglo con un lead) y el texto de la nota.
function armar(lead, env = process.env) {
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

    async function llamar(ruta, cuerpo) {
        const control = new AbortController();
        const reloj = setTimeout(() => control.abort(), plazoMs);
        try {
            const r = await fetch(base + ruta, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(cuerpo),
                signal: control.signal
            });
            const data = await r.json().catch(() => null);
            return { ok: r.ok, status: r.status, data };
        } finally {
            clearTimeout(reloj);
        }
    }

    // Devuelve una promesa que nunca rechaza: { enviado, leadId, status } (para pruebas; server.js no la espera).
    async function enviar(lead) {
        let armado;
        try { armado = armar(lead, env); } catch (e) { logError('[Kommo] No se pudo armar el lead'); return { enviado: false, status: 'armar' }; }
        if (dryRun) {
            log('[Kommo] DRY RUN, no se llama a Kommo. Se mandaría:\n' + JSON.stringify(armado, null, 2));
            return { enviado: true, dryRun: true };
        }
        if (!configurado) return { enviado: false, status: 'sin-configurar' };
        try {
            const r = await llamar('/leads/complex', armado.cuerpo);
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
            log(`[Kommo] Lead ${id} creado`);
            return { enviado: true, leadId: id, status: r.status };
        } catch (e) {
            const status = e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || 'error-red';
            logError(`[Kommo] No se pudo crear el lead: ${status}`);
            return { enviado: false, status };
        }
    }

    return { configurado, dryRun, enviar };
}

module.exports = { crearKommo, armar, baseKommo, telefonoE164, etiqueta, idLead, PLAZO_MS };
