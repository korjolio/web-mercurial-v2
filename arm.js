// Copia de cada formulario del sitio al ARM (app.mercurial.cl, repo studio, docs/ARM.md). No es público.
//
// Va en paralelo con el correo. El ARM solo se espera si el correo falla: si lo recibió, el visitante ve su envío como
// recibido (31-12-2026, al dejar Kommo). Los reclamos no van.
//
//   ARM_FORMULARIO_URL    dirección completa: https://…/api/arm/formulario
//   ARM_FORMULARIO_TOKEN  la misma clave que tiene el ARM
//   Si falta una de las dos, no se envía nada.
//
// El ARM recibe todas las preguntas, también las que quedaron en blanco, y reconoce cada dato por el texto de la
// pregunta (studio, src/lib/arm/campos.ts). Por eso los textos de aquí son los de las páginas: si cambia uno, revisar allá.
// Excepción: el valor va como «Valor por embarque», porque «mercadería» en la pregunta el ARM lo toma por la carga y lo bota.
const crypto = require('crypto');
const preguntas = require('./cotizar-preguntas');
const BIENES = [['building', 'Edificio'], ['contents', 'Instalaciones y contenido'], ['goods', 'Mercaderías'], ['electronics', 'Equipos electrónicos'], ['machinery', 'Maquinaria']];

const PLAZO_MS = 8000;
const ESPERAS_MS = [2000, 15000]; // Reintentos si el ARM no responde o falla (5xx, 429).
const PLAZO_CONFIRMAR_MS = 4000; // Lo que se espera al ARM cuando falló el correo.
const VIGENCIA_MS = 24 * 60 * 60 * 1000;

// ---------- Textos ----------
const txt = v => (Array.isArray(v) ? v.map(txt).filter(Boolean).join(', ')
    : v === undefined || v === null ? '' : v === true ? 'Sí' : v === false ? 'No' : String(v).trim());
const fecha = v => (/^\d{4}-\d{2}-\d{2}$/.test(txt(v)) ? txt(v).split('-').reverse().join('-') : txt(v));
const numero = v => Number(String(v).replace(/[.\s]/g, ''));
const monto = (unidad, v) => (txt(v) === '' ? '' : numero(v) >= 0 ? `${unidad} ${numero(v).toLocaleString('es-CL')}` : txt(v));
const objeto = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const seccion = (titulo, respuestas) => ({ titulo, respuestas: respuestas.filter(Boolean).map(([p, r]) => [p.slice(0, 300), txt(r).slice(0, 5000)]) });

// ---------- /api/contacto ----------
// `seguro` de la cotización → título (el ARM reconoce el seguro por él) y texto de cada pregunta.
const COTIZACION = {
    Flotas: ['Formulario de flotas', 'Tu flota', {
        cantidad_vehiculos: '¿Cuántos vehículos son?', tipo_vehiculos: '¿Qué tipo de vehículos?', uso_vehiculos: '¿Para qué los usan?',
        seguro_actual: '¿Tienen seguro hoy?', mes_vencimiento: '¿En qué mes vence?'
    }],
    'Responsabilidad civil': ['Formulario de responsabilidad civil', 'Qué necesitas', {
        motivo: '¿Por qué lo necesitas?', actividad: '¿A qué se dedican?', monto_rc: '¿Qué monto te exigen o necesitas?', fecha_limite: '¿Para cuándo lo necesitas?'
    }],
    Obras: ['Formulario de obras', 'Tu obra', {
        actividad: '¿Qué se construye?', monto: 'Valor del contrato', comuna: 'Comuna de la obra', fecha_inicio: 'Inicio', fecha_termino: 'Término',
        quien_exige: '¿El mandante te exige responsabilidad civil?', monto_rc: '¿Por cuánto?'
    }],
    'Colectivo de salud': ['Formulario de colectivos, salud y vida', 'Qué necesitas', {
        seguros_busca: '¿Qué seguros buscan?', trabajadores: '¿Cuántos trabajadores son?', actividad: '¿A qué se dedica la empresa?',
        seguro_actual: '¿Tienen seguro colectivo hoy?', mes_vencimiento: '¿En qué mes vence?'
    }]
};
const TITULO_CARGA = {
    'POLIZA-ANUAL': 'Formulario de póliza anual', 'VIAJE-ESPECIFICO': 'Formulario de viaje de carga', IMPORTACION: 'Formulario de importación',
    EXPORTACION: 'Formulario de exportación', 'TRANSPORTE-CONTACTO': 'Formulario de transporte'
};
const OPERACION = { Importo: 'IMPORTACION', Exporto: 'EXPORTACION' };

function carga(b) {
    const mercaderia = ['¿Qué transportas?', [...(Array.isArray(b.materias) ? b.materias : []), txt(b.materia_otra) && `Otra: ${txt(b.materia_otra)}`]];
    const embalaje = ['Embalaje', b.embalaje], robo = ['¿Necesitas cobertura de robo?', b.robo];
    if (b.ref === 'TRANSPORTE-CONTACTO') return [TITULO_CARGA[b.ref], seccion('Qué necesitas', [['¿Qué te gustaría asegurar?', b.necesidad]])];
    if (b.ref === 'POLIZA-ANUAL') return [TITULO_CARGA[b.ref],
        seccion('Tu carga', [mercaderia, robo, embalaje, ['Coberturas adicionales', b.coberturas]]),
        seccion('Tus camiones', [
            ['Unidades', (Array.isArray(b.unidades) ? b.unidades : []).map(u => `${txt(u.cantidad)} × ${txt(u.tipo)} ${txt(u.marca)} ${txt(u.anio)}, ${monto('UF', u.monto_uf)} cada uno`).join('; ')],
            ['Carga máxima por camión', monto('UF', b.monto_viaje_uf)], ['Total en el año', monto('UF', b.monto_anual_uf)], ['Inicio de vigencia', fecha(b.vigencia_inicio)]
        ])];
    if (b.ref === 'VIAJE-ESPECIFICO') return [TITULO_CARGA[b.ref],
        seccion('Tu carga', [mercaderia, embalaje, robo]),
        seccion('El viaje', [
            ['Origen', [b.origen_ciudad, b.origen_region]], ['Destino', [b.destino_ciudad, b.destino_region]], ['Fecha estimada', fecha(b.fecha_viaje)],
            ['Tipo de vehículo', b.vehiculo], ['Monto del envío', monto('UF', b.monto_uf)]
        ])];
    if (b.ref === 'IMPORTACION' || b.ref === 'EXPORTACION') {
        const exporta = b.ref === 'EXPORTACION', varios = b.frecuencia === 'varios';
        return [TITULO_CARGA[b.ref],
            seccion('Tu carga', [mercaderia, embalaje]),
            seccion('El embarque', [
                ['Medio de transporte', b.medio], [exporta ? 'País de destino' : 'País de origen', b.pais], exporta && ['Condición de venta (Incoterm)', b.incoterm],
                ['¿Un embarque o varios al año?', varios ? 'Varios al año' : 'Un embarque'], ['Valor por embarque', monto('US$', b.valor_usd)],
                ...(varios ? [['Embarques al año', b.embarques], ['Total estimado al año', monto('US$', b.valor_anual_usd)]]
                    : [['Fecha estimada', fecha(b.fecha_embarque)], ['¿Hace transbordo?', b.transbordo]])
            ])];
    }
    // Formularios de carga anteriores (pestañas abiertas) y certificado por embarque.
    return [TITULO_CARGA[OPERACION[b.operacion]] || 'Formulario de transporte', seccion('Tu carga', [
        ['¿Qué transportas?', b.mercaderia], b.tipo === 'certificado' && embalaje, b.tipo === 'certificado' && ['Medio de transporte', b.medio],
        ['Origen o destino principal', b.origen], ['Valor por embarque', b.tipo === 'certificado' ? monto('US$', b.valor_mercaderia) : b.valor],
        ['Embarques al año', b.embarques], b.tipo === 'certificado' && ['¿Hace transbordo?', b.transbordo], ['Operación', b.operacion]
    ])];
}

/** Envío de /api/contacto ya validado y normalizado → lo que espera el ARM. null: no corresponde (reclamo). */
function armarContacto(b) {
    if (b.tipo === 'reclamo') return null;
    const contacto = ({ nombre = 'Tu nombre', telefono = 'Celular' } = {}, extra = []) => seccion('Tus datos', [
        ...(b.empresa !== undefined ? [['Razón social', b.empresa]] : []), ...(b.rut !== undefined ? [['RUT', b.rut]] : []),
        [nombre, b.nombre], [telefono, b.telefono], ...(b.correo !== undefined ? [['Correo', b.correo]] : []), ...extra
    ]);
    const persona = { nombre: 'Nombre y apellido' };
    let titulo, secciones;
    if (b.tipo === 'cotizacion') {
        const [t, s, textos] = COTIZACION[b.seguro] || [`Formulario de ${txt(b.seguro).toLowerCase() || 'cotización'}`];
        // Solo accidentes personales: el ARM lo cotiza aparte.
        titulo = b.seguro === 'Colectivo de salud' && txt(b.seguros_busca) === 'Accidentes personales' ? 'Formulario de accidentes personales' : t;
        // La barra de la portada no hace estas preguntas: no van como «en blanco».
        const ps = preguntas.conRespuestas(b) ? preguntas.PREGUNTAS[b.seguro].filter(p => !p.si || p.si(b)) : [];
        secciones = [ps.length && seccion(s, ps.map(p => [textos[p.clave] || p.rotulo, fecha(b[p.clave])])), contacto()];
    } else if (b.tipo === 'carga' || b.tipo === 'certificado') {
        [titulo, ...secciones] = carga(b);
        const corto = b.ref === 'TRANSPORTE-CONTACTO';
        secciones.push(contacto({ nombre: 'Nombre de contacto' }, corto || b.tipo === 'certificado' ? [] : [['¿Cómo aseguras hoy?', b.asegura_hoy]]));
    } else if (b.tipo === 'auto') {
        const nuevo = b.auto_nuevo === 'si';
        titulo = 'Formulario de seguro de auto';
        secciones = [contacto(persona, [['Comuna', b.comuna]]), seccion('Tu auto', nuevo
            ? [['Patente', 'Auto nuevo, todavía sin patente'], ['Marca', b.marca], ['Modelo', b.modelo], ['Año', b.anio]] : [['Patente', b.patente]])];
    } else if (b.tipo === 'desgravamen') {
        titulo = 'Formulario de desgravamen';
        secciones = [seccion('Tu crédito', [
            ['¿Para qué necesitas el seguro de desgravamen?', b.situacion], ['¿La compañía de seguros del banco rechazó tu seguro de desgravamen?', b.rechazo],
            ['Monto del crédito a asegurar', b.capital], ['Banco donde te rechazaron el seguro', b.banco], ['Tu edad', b.edad], ['Plazo del crédito', b.plazo_credito]
        ]), contacto(persona)];
    } else if (b.tipo === 'siniestro') {
        titulo = 'Aviso de siniestro';
        secciones = [seccion('El siniestro', [
            ['¿Hubo personas heridas?', b.heridos], ['¿Qué seguro es?', b.seguro], ['¿Qué pasó?', b.que_paso], ['¿Dónde?', b.lugar],
            ['¿Qué día?', fecha(b.fecha)], ['Patente o número de póliza', b.identificador]
        ]), contacto({ telefono: 'Tu WhatsApp' })];
    } else {
        titulo = 'Consulta desde el sitio';
        secciones = [contacto({ telefono: 'WhatsApp' })];
    }
    if (b.mensaje !== undefined) secciones.push(seccion('Mensaje', [['Mensaje', b.mensaje]]));
    return { titulo, nombre: b.nombre, telefono: b.telefono, correo: b.correo, empresa: b.empresa, secciones: secciones.filter(Boolean) };
}

// ---------- Incendio, por pasos ----------
/** Lo que se sabe hasta ahora del formulario de incendio. Solo lleva las secciones de los pasos ya contestados. */
function armarIncendio(b) {
    const c = objeto(b.contact), h = objeto(b.holder), l = objeto(b.location), k = objeto(b.building), a = objeto(b.amounts), s = objeto(b.claims), g = objeto(b.security), x = objeto(b.extras);
    const nombre = txt(c.name) || [c.firstName, c.lastName].map(txt).filter(Boolean).join(' ');
    const natural = [h.firstName, h.lastName, h.secondLastName].map(txt).filter(Boolean).join(' ');
    const empresa = txt(h.businessName) || txt(b.company);
    const uf = v => (Number(v) > 0 ? monto('UF', v) : '');
    const interesa = v => (v === 'SI' ? 'Sí' : v === 'NO' ? 'No' : '');
    return {
        titulo: 'Formulario de incendio', nombre, telefono: c.phone, correo: c.email, empresa,
        secciones: [
            seccion('Contacto', [
                ['Nombre y apellido', nombre], ['Celular', c.phone], ['Correo', c.email], ['Razón social', empresa], ['RUT', h.rut], natural && ['Contratante (persona natural)', natural]
            ]),
            b.location && seccion('Local y construcción', [
                ['Dirección', l.address], ['Oficina, bodega u otro', l.unit], ['Comuna', l.comuna], ['Tipo de ubicación', l.locationType],
                ['Actividad del negocio', txt(k.activityOther) || k.activity], ['Material de los muros', k.wallMaterial], ['Material del techo', k.roofMaterial],
                ['Antigüedad de la construcción', k.buildingAge], ['Número de pisos', k.floors],
                ['¿Está a menos de 3 cuadras del mar, o a menos de 15 metros de altura sobre su nivel?', k.nearSea],
                ['¿Está a menos de 3 cuadras de un río, o a menos de 15 metros de altura sobre su nivel?', k.nearRiver]
            ]),
            b.amounts && seccion('Montos', [
                a.unknown === true && ['Montos a asegurar', 'No sé'], ...BIENES.map(([clave, t]) => [t, uf(a[clave])]),
                ['Número de trabajadores', a.workers], ['Responsabilidad civil', uf(a.liability)], ['Cristales', uf(a.glass)], ['Muerte e invalidez accidental', uf(a.accidentalDeath)]
            ]),
            b.claims && seccion('Seguridad y siniestros', [
                ['¿Tuvo siniestros en los últimos 5 años?', [s.last5Years, s.last5Years === 'Sí' && s.detail].map(v => txt(v || '')).filter(Boolean).join('. ')],
                ['Medidas contra incendio', (g.fire || []).join('; ')], ['Medidas contra robo', (g.theft || []).join('; ')]
            ]),
            b.extras && seccion('También me interesa', [
                ['Dinero en caja fuerte', uf(x.cashInSafe)], ['Remesa de valores', uf(x.valuesTransit)], ['Riesgos políticos', interesa(x.politicalRisks)],
                ['Pérdida de utilidades al año', uf(x.businessInterruptionAnnual)], ['Periodo de la pérdida de utilidades', Number(x.businessInterruptionAnnual) > 0 ? x.indemnityPeriod : ''],
                ['RC de alimentos', interesa(x.foodLiability)], ['Avería de maquinaria', interesa(x.machineryBreakdown)], ['Terrorismo', interesa(x.terrorism)],
                ['Mejoras al inmueble', uf(x.tenantImprovements)]
            ]),
            b.extras && seccion('Comentarios', [['Comentarios', b.comments]])
        ].filter(Boolean)
    };
}

// ---------- Envío ----------
// Solo https, o este mismo computador en las pruebas: la clave y los datos del cliente no viajan sin cifrar.
const urlOk = v => { try { const u = new URL(v); return u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)); } catch (e) { return false; } };
const dormir = ms => new Promise(r => setTimeout(r, ms));

function crearArm({ env = process.env, pedir = fetch, esperas = ESPERAS_MS, avisar = () => {} } = {}) {
    const url = txt(env.ARM_FORMULARIO_URL), token = txt(env.ARM_FORMULARIO_TOKEN);
    const configurado = Boolean(token) && urlOk(url);
    if (url && !configurado) console.warn('[ARM] ARM_FORMULARIO_URL o ARM_FORMULARIO_TOKEN no sirven: los formularios no van al ARM.');
    // Los pasos de un mismo envío salen en orden: un paso viejo no puede llegar después y borrar respuestas.
    const colas = new Map();
    const parciales = new Map();

    async function intentar(cuerpo) {
        for (let n = 0; ; n++) {
            let status = 0;
            try {
                const r = await pedir(url, {
                    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify(cuerpo), redirect: 'error', signal: AbortSignal.timeout(PLAZO_MS)
                });
                status = r.status;
                if (r.ok) return status;
            } catch (e) { /* sin respuesta: se reintenta */ }
            if ((status && status < 500 && status !== 429) || n >= esperas.length) return status;
            await dormir(esperas[n]);
        }
    }

    async function mandar(envioId, armar) {
        const f = armar();
        if (!f) return false; // Reclamo: no va al ARM.
        const telefono = txt(f.telefono).slice(0, 40), nombre = (txt(f.nombre) || txt(f.empresa) || 'Sin nombre').slice(0, 120);
        const cuerpo = {
            envioId, titulo: f.titulo.slice(0, 200), nombre, telefono, correo: txt(f.correo).slice(0, 254) || null, empresa: txt(f.empresa).slice(0, 120) || null,
            secciones: f.secciones, enviadoEn: new Date().toISOString()
        };
        let status = await intentar(cuerpo);
        // El mismo envío con otro celular (incendio: volvió al paso 1 y lo corrigió) es otro chat en el ARM.
        if (status === 409) status = await intentar({ ...cuerpo, envioId: `${envioId.slice(0, 60)}-${crypto.createHash('sha256').update(telefono).digest('hex').slice(0, 12)}` });
        const ok = status >= 200 && status < 300;
        // Sin datos personales en el log.
        if (ok) console.log(`[ARM] Formulario recibido: ${f.titulo}`);
        else {
            console.error(`[ARM] No llegó el formulario (${f.titulo}): ${status || 'sin respuesta'}`);
            avisar(f.titulo);
        }
        return ok;
    }

    /** `armar` devuelve el formulario; un error ahí tampoco llega al visitante. Nunca lanza. No hace falta esperarla. */
    function enviar(envioId, armar) {
        if (!configurado) return Promise.resolve(false);
        const id = envioId || crypto.randomUUID();
        const p = (colas.get(id) || Promise.resolve()).then(() => mandar(id, armar)).catch(e => {
            console.error('[ARM] Error inesperado:', e.name);
            return false;
        });
        colas.set(id, p);
        p.then(() => { if (colas.get(id) === p) colas.delete(id); });
        return p;
    }

    /**
     * Un paso de incendio. El ARM reemplaza el envío entero, así que cada paso sale con todo lo anterior. Si el sitio
     * se reinició y ya no tiene los pasos previos, se salta: el último paso trae el formulario completo.
     */
    function pasoIncendio(envioId, paso, parte) {
        if (!configurado) return Promise.resolve(false);
        const ahora = Date.now();
        for (const [k, v] of parciales) if (ahora - v.t > VIGENCIA_MS) parciales.delete(k);
        const previo = parciales.get(envioId);
        const datos = { ...(previo ? previo.datos : {}), ...parte };
        if (!datos.contact || (paso === 3 && !datos.location)) return Promise.resolve(false);
        parciales.set(envioId, { t: ahora, datos });
        return enviar(envioId, () => armarIncendio(datos));
    }
    function incendioCompleto(envioId, b) {
        parciales.delete(envioId);
        return enviar(envioId, () => armarIncendio(b));
    }

    /** ¿Llegó al ARM? Con plazo, porque el visitante está esperando. `envio` es lo que devolvió enviar(). Nunca lanza. */
    function recibido(envio) {
        let reloj;
        return Promise.race([envio, new Promise(r => { reloj = setTimeout(r, PLAZO_CONFIRMAR_MS, false); })]).finally(() => clearTimeout(reloj));
    }

    return { configurado, recibido, enviar, pasoIncendio, incendioCompleto };
}

module.exports = { crearArm, armarContacto, armarIncendio };
