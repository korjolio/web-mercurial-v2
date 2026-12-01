// Formulario /cotizar-pyme → DeskcommCRM piloto (escritura doble, además del CRM propio app.mercurial.cl).
// Contrato: CONTRATO-FORM-PYME.md del piloto (webhook de entrada firmado con HMAC-SHA256, JSON plano de un nivel).
//
// Variables: FORM_PYME_WEBHOOK_URL y FORM_PYME_WEBHOOK_SECRET (solo en .env/Railway, nunca en el repositorio).
// Si falta alguna, no hace nada. Nunca lanza ni bloquea: plazo de PLAZO_MS y, si falla, una línea en el log
// (`[Pyme→Deskcomm] <status>`) sin datos personales. No le escribe nada al cliente (ni WhatsApp ni correo).
const crypto = require('crypto');

const PLAZO_MS = 3000;

// E.164 chileno: el piloto normaliza como Brasil lo que no empiece con «+».
function telefonoChile(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length === 9 && d.startsWith('9')) return '+56' + d;
    if (d.length === 11 && d.startsWith('569')) return '+' + d;
    return String(v || '').trim();
}

const unir = (...partes) => partes.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim()).join(' ');

// body: el cuerpo ya validado de /api/cotizaciones/pyme. tracking: atribucion.trackingCrm(...). fbclid opcional.
function aplanar(body, { externalId, tracking = {}, fbclid } = {}) {
    const { contact = {}, holder = {}, location = {}, building = {}, amounts = {}, extras = {}, security = {} } = body || {};
    const juridica = holder.personType === 'juridica';
    const lista = v => (Array.isArray(v) ? v.join('; ') : undefined);
    const d = {
        external_id: externalId,
        contacto_nombre: unir(contact.firstName, contact.lastName),
        contacto_telefono: telefonoChile(contact.phone),
        contacto_correo: contact.email,
        tipo_persona: holder.personType,
        razon_social: juridica ? holder.businessName : undefined,
        titular_nombre: holder.personType === 'natural' ? unir(holder.firstName, holder.lastName, holder.secondLastName) : undefined,
        rut: holder.rut,
        tipo_ubicacion: location.locationType,
        direccion: location.address,
        unidad: location.unit,
        comuna: location.comuna,
        region: location.region,
        muro: building.wallMaterial,
        techo: building.roofMaterial,
        antiguedad: building.buildingAge,
        pisos: building.floors,
        actividad: building.activity,
        actividad_otra: building.activityOther,
        cerca_mar: building.nearSea,
        cerca_rio: building.nearRiver,
        monto_edificio_uf: amounts.building,
        monto_contenido_uf: amounts.contents,
        monto_mercaderias_uf: amounts.goods,
        monto_electronicos_uf: amounts.electronics,
        monto_maquinaria_uf: amounts.machinery,
        rc_uf: amounts.liability,
        cristales_uf: amounts.glass,
        trabajadores: amounts.workers,
        muerte_invalidez_uf: amounts.accidentalDeath,
        dinero_caja_uf: extras.cashInSafe,
        remesa_valores_uf: extras.valuesTransit,
        riesgos_politicos: extras.politicalRisks,
        periodo_indemnizable: extras.indemnityPeriod,
        perdida_utilidades_anual_uf: extras.businessInterruptionAnnual,
        rc_alimentos: extras.foodLiability,
        averia_maquinaria: extras.machineryBreakdown,
        terrorismo: extras.terrorism,
        mejoras_inmueble_uf: extras.tenantImprovements,
        seguridad_incendio: lista(security.fire),
        seguridad_robo: lista(security.theft),
        comentarios: body && body.comments,
        pagina: tracking.pageUrl,
        utm_source: tracking.utm_source,
        utm_medium: tracking.utm_medium,
        utm_campaign: tracking.utm_campaign,
        utm_content: tracking.utm_content,
        utm_term: tracking.utm_term,
        gclid: tracking.gclid,
        fbclid
    };
    // Plano y sin vacíos: solo texto, número o booleano.
    Object.keys(d).forEach(k => {
        const v = d[k];
        const ok = typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '');
        if (!ok) delete d[k];
    });
    return d;
}

const firmar = (cuerpo, secreto) => crypto.createHmac('sha256', secreto).update(cuerpo).digest('hex');

function crearDeskcommPyme(env = process.env, { log = console.error, plazoMs = PLAZO_MS } = {}) {
    const url = (env.FORM_PYME_WEBHOOK_URL || '').trim();
    const secreto = env.FORM_PYME_WEBHOOK_SECRET || '';
    const configurado = Boolean(url && secreto);

    // Devuelve una promesa que nunca rechaza: { enviado, status } para pruebas; server.js no la espera.
    async function enviar(datos) {
        if (!configurado) return { enviado: false, status: 'sin-configurar' };
        const control = new AbortController();
        const reloj = setTimeout(() => control.abort(), plazoMs);
        try {
            const cuerpo = JSON.stringify(datos);
            const r = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Deskcomm-Signature': firmar(cuerpo, secreto) },
                body: cuerpo,
                signal: control.signal
            });
            if (!r.ok) {
                log(`[Pyme→Deskcomm] ${r.status}`);
                return { enviado: false, status: r.status };
            }
            return { enviado: true, status: r.status };
        } catch (e) {
            const status = e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || 'error-red';
            log(`[Pyme→Deskcomm] ${status}`);
            return { enviado: false, status };
        } finally {
            clearTimeout(reloj);
        }
    }

    return { configurado, enviar };
}

module.exports = { crearDeskcommPyme, aplanar, telefonoChile, firmar, PLAZO_MS };
