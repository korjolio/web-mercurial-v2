// Cotizador de transporte (/cotizar-transporte, 16-12-2026): un formulario con 4 ramas.
//   POLIZA-ANUAL      póliza anual terrestre «responsabilidad máxima» → transporte-terrestre.js (sin cambios)
//   VIAJE-ESPECIFICO  un viaje o envío puntual dentro de Chile (BCI «Viaje Específico»)
//   IMPORTACION       seguro de carga de importación (un embarque o póliza flotante)
//   EXPORTACION       igual, con país de destino e Incoterm
//   TRANSPORTE-CONTACTO salida corta (revisión UX, 16-12-2026): razón social, RUT y celular, más «qué necesitas» opcional,
//                     para quien no sabe qué póliza elegir o despacha con transportistas externos. La valida server.js.
// Todas llegan a /api/contacto con tipo «carga» y la ref de la rama; aquí se validan y resumen las tres nuevas.
// Archivo del servidor (bloqueado en BLOCKED_STATIC_FILES). Las listas deben calzar con cotizar-transporte.html
// (tests/cotizar-transporte.test.js lo verifica). No inventar opciones.
const ter = require('./transporte-terrestre');

const RAMAS = {
    'POLIZA-ANUAL': { tipo: 'anual', titulo: 'Póliza anual transporte terrestre' },
    'VIAJE-ESPECIFICO': { tipo: 'viaje', titulo: 'Seguro de transporte por viaje' },
    IMPORTACION: { tipo: 'importacion', titulo: 'Seguro de carga de importación' },
    EXPORTACION: { tipo: 'exportacion', titulo: 'Seguro de carga de exportación' },
    'TRANSPORTE-CONTACTO': { tipo: 'contacto', titulo: 'Seguro de transporte: pidió que le escribamos' }
};
// «¿Qué te gustaría asegurar?» (opcional) de la salida corta. Describe el caso del cliente; no son opciones de una compañía.
const NECESIDADES = ['Despacho seguido con transportistas externos', 'La carga de mis camiones', 'Un viaje o envío puntual',
    'Importación o exportación', 'No estoy seguro'];
// Regiones de Chile (origen y destino del viaje).
const REGIONES = ['Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso', 'Metropolitana',
    "O'Higgins", 'Maule', 'Ñuble', 'Biobío', 'La Araucanía', 'Los Ríos', 'Los Lagos', 'Aysén', 'Magallanes'];
// Las de los formularios de carga anteriores (server.js: MEDIOS_CARGA, EMBARQUES_CARGA).
const MEDIOS = ['Marítimo', 'Aéreo', 'Terrestre'];
const EMBARQUES = ['1 a 5', '6 a 12', '13 a 30', 'Más de 30'];
const INCOTERMS = ['EXW', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP', 'No sé'];
const FRECUENCIAS = { uno: 'Un embarque', varios: 'Varios al año (póliza flotante)' };
// «¿Cómo aseguras hoy?» (opcional, último paso de todas las ramas): las del formulario de carga anterior + póliza propia.
const ASEGURA_HOY = ['Tengo póliza propia', 'Agente de aduana', 'Forwarder', 'Lo incluye mi proveedor', 'No aseguro'];
const MAX_USD = 50000000;
const MAX_USD_ANUAL = 1000000000;

const texto = v => (typeof v === 'string' ? v.trim() : '');
const lista = v => (Array.isArray(v) ? v : []);
const numCl = n => Number(n).toLocaleString('es-CL');
const fechaValida = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T12:00:00Z'))
    && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
const sumarDias = (iso, d) => { const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
// Fecha estimada: desde ayer (diferencia de hora) hasta `dias` adelante.
const fechaEnRango = (v, dias, ahora) => fechaValida(v) && v >= sumarDias(ter.hoyChile(ahora), -1) && v <= sumarDias(ter.hoyChile(ahora), dias);
const fechaCl = iso => iso.split('-').reverse().join('-');
const corto = (v, n = 300) => (v.length > n ? v.slice(0, n - 1) + '…' : v);

const vacio = v => v === undefined || v === '';
/**
 * Un solo viaje o embarque: el correo es opcional (21-12-2026), porque la respuesta va por WhatsApp. La póliza anual y
 * «Varios al año» lo siguen exigiendo. Si viene, server.js lo valida. El RUT es obligatorio siempre (28-12-2026).
 */
const unSoloEnvio = b => b.ref === 'VIAJE-ESPECIFICO' || ((b.ref === 'IMPORTACION' || b.ref === 'EXPORTACION') && b.frecuencia === 'uno');

/** Materias (misma lista y reglas que la póliza anual): de la lista y/o «Otra» con texto. */
function validarMaterias(b, errors) {
    const materias = lista(b.materias);
    if (!Array.isArray(b.materias) || materias.length > ter.MATERIAS.length || new Set(materias).size !== materias.length
        || materias.some(m => !ter.MATERIAS.includes(m))) errors.push('materias');
    if ((b.materia_otra !== undefined && typeof b.materia_otra !== 'string') || texto(b.materia_otra).length > 160) errors.push('materia_otra');
    if (!materias.length && !texto(b.materia_otra) && !errors.includes('materias')) errors.push('materias');
    if (!ter.embalajeOk(b.embalaje)) errors.push('embalaje');
}
const materiasTxt = b => [...lista(b.materias), ...(texto(b.materia_otra) ? [`Otra: ${texto(b.materia_otra)}`] : [])].join('; ');

/** Errores por campo de las ramas nuevas (VIAJE-ESPECIFICO, IMPORTACION, EXPORTACION). Contacto y RUT: server.js. */
function validar(b, ahora = new Date()) {
    const errors = [];
    const rama = RAMAS[b.ref] && RAMAS[b.ref].tipo;
    if (!rama || rama === 'anual' || rama === 'contacto') return ['ref'];
    validarMaterias(b, errors);
    if (rama === 'viaje') {
        if (!REGIONES.includes(b.origen_region)) errors.push('origen_region');
        if (!REGIONES.includes(b.destino_region)) errors.push('destino_region');
        for (const k of ['origen_ciudad', 'destino_ciudad']) if ((b[k] !== undefined && typeof b[k] !== 'string') || texto(b[k]).length > 60) errors.push(k);
        if (!fechaEnRango(b.fecha_viaje, 183, ahora)) errors.push('fecha_viaje');
        if (!ter.TIPOS_UNIDAD.includes(b.vehiculo)) errors.push('vehiculo');
        if (!(ter.uf(b.monto_uf) <= 10000000)) errors.push('monto_uf');
        if (!['Sí', 'No'].includes(b.robo)) errors.push('robo');
    } else {
        if (!MEDIOS.includes(b.medio)) errors.push('medio');
        const pais = texto(b.pais);
        if (pais.length < 2 || pais.length > 60) errors.push('pais');
        if (rama === 'exportacion' && !INCOTERMS.includes(b.incoterm)) errors.push('incoterm');
        const valor = ter.uf(b.valor_usd);
        if (!(valor <= MAX_USD)) errors.push('valor_usd');
        if (!FRECUENCIAS[b.frecuencia]) errors.push('frecuencia');
        else if (b.frecuencia === 'uno') {
            if (!fechaEnRango(b.fecha_embarque, 365, ahora)) errors.push('fecha_embarque');
            if (!vacio(b.transbordo) && !['Sí', 'No'].includes(b.transbordo)) errors.push('transbordo');
        } else {
            if (!EMBARQUES.includes(b.embarques)) errors.push('embarques');
            const anual = ter.uf(b.valor_anual_usd);
            if (!(anual <= MAX_USD_ANUAL) || (valor <= MAX_USD && anual < valor)) errors.push('valor_anual_usd');
        }
    }
    if (!ter.TIPOS_PERSONA[b.tipo_persona]) errors.push('tipo_persona');
    return errors;
}

/** Salida corta (TRANSPORTE-CONTACTO): razón social, RUT y celular los valida server.js; aquí, lo opcional. */
function validarContacto(b) {
    const errors = [];
    if (b.necesidad !== undefined && b.necesidad !== '' && !NECESIDADES.includes(b.necesidad)) errors.push('necesidad');
    if (b.nombre !== undefined && (typeof b.nombre !== 'string' || b.nombre.trim().length > 120)) errors.push('nombre');
    return errors;
}

/** Campo común opcional de todas las ramas (último paso). */
const aseguraHoyOk = v => v === undefined || v === '' || ASEGURA_HOY.includes(v);

/**
 * Resumen de un envío ya validado de las ramas nuevas: líneas del correo y `datos` del motor (todo texto, ≤ 300).
 * Viaje: clasificación solo REFERENCIAL para el equipo (columna BCI de la tabla de responsabilidad máxima); al
 * visitante no se le promete cotización en línea.
 */
function resumen(b) {
    const rama = RAMAS[b.ref].tipo;
    if (rama === 'contacto') {
        const necesidad = NECESIDADES.includes(b.necesidad) ? b.necesidad : '';
        return {
            lineas: ['Pidió que le escribamos (salida corta del cotizador, sin elegir póliza).', `Qué le gustaría asegurar: ${necesidad || 'no indicó'}`],
            datos: necesidad ? { necesidad } : {},
            operacion: 'Por definir (pidió que le escribamos)', mercaderia: '', etiqueta: necesidad ? necesidad.toLowerCase() : 'no indicó qué necesita'
        };
    }
    const mats = materiasTxt(b);
    const persona = ter.TIPOS_PERSONA[b.tipo_persona];
    if (rama === 'viaje') {
        const robo = b.robo === 'Sí';
        const c = ter.clasificar({ materias: lista(b.materias), otra: !!texto(b.materia_otra), robo });
        const bci = c.companias.includes('BCI');
        const lugar = (r, ciudad) => (texto(ciudad) ? `${texto(ciudad)}, ${r}` : r);
        const origen = lugar(b.origen_region, b.origen_ciudad), destino = lugar(b.destino_region, b.destino_ciudad);
        const referencia = bci ? 'BCI la acepta en su tabla en línea (referencial)' : `requiere evaluación${robo ? ' (BCI no da robo)' : ''}`;
        const datos = {
            materias: corto(mats), embalaje: b.embalaje || '', robo: robo ? 'Sí' : 'No',
            origen: corto(origen), destino: corto(destino), fecha_viaje: fechaCl(b.fecha_viaje), vehiculo: b.vehiculo,
            monto_envio: `UF ${numCl(ter.uf(b.monto_uf))}`, referencia_bci: referencia, tipo_persona: persona
        };
        return {
            lineas: [
                `Materias: ${mats}`, `Embalaje: ${b.embalaje || 'no indicó'}`, `Cobertura de robo: ${robo ? 'Sí' : 'No'}`,
                `Origen: ${origen}`, `Destino: ${destino}`, `Fecha estimada del viaje: ${fechaCl(b.fecha_viaje)}`,
                `Vehículo: ${b.vehiculo}`, `Monto asegurado del envío: UF ${numCl(ter.uf(b.monto_uf))}`,
                `Referencia: ${referencia}`, `Contratante: ${persona}`
            ],
            datos: Object.fromEntries(Object.entries(datos).filter(([, v]) => v)),
            operacion: 'Nacional terrestre (viaje específico)', mercaderia: corto(mats), etiqueta: 'viaje específico'
        };
    }
    const exporta = rama === 'exportacion';
    const valor = ter.uf(b.valor_usd);
    const varios = b.frecuencia === 'varios';
    const datos = {
        medio: b.medio, [exporta ? 'pais_destino' : 'pais_origen']: corto(texto(b.pais), 60),
        ...(exporta ? { incoterm: b.incoterm } : {}),
        materias: corto(mats), embalaje: b.embalaje || '',
        valor_embarque: `US$${numCl(valor)}`, frecuencia: FRECUENCIAS[b.frecuencia],
        ...(varios ? { embarques: b.embarques, valor_anual: `US$${numCl(ter.uf(b.valor_anual_usd))}` } : { fecha_embarque: fechaCl(b.fecha_embarque), transbordo: b.transbordo || '' }),
        tipo_persona: persona
    };
    return {
        lineas: [
            `Medio: ${b.medio}`, `País de ${exporta ? 'destino' : 'origen'}: ${texto(b.pais)}`,
            exporta && `Incoterm: ${b.incoterm}`,
            `Mercadería: ${mats}`, `Embalaje: ${b.embalaje || 'no indicó'}`,
            `Valor aproximado por embarque (CIF o FOB): US$${numCl(valor)}`,
            `Embarques: ${FRECUENCIAS[b.frecuencia]}`,
            varios ? `Embarques al año: ${b.embarques}` : `Fecha estimada del embarque: ${fechaCl(b.fecha_embarque)}`,
            !varios && `Transbordo: ${b.transbordo || 'no indicó'}`,
            varios && `Valor anual estimado: US$${numCl(ter.uf(b.valor_anual_usd))}`,
            `Contratante: ${persona}`
        ].filter(Boolean),
        datos: Object.fromEntries(Object.entries(datos).filter(([, v]) => v)),
        operacion: exporta ? 'Exportación' : 'Importación', mercaderia: corto(mats),
        etiqueta: `${exporta ? 'exportación' : 'importación'}, ${varios ? 'varios embarques' : 'un embarque'}`
    };
}

module.exports = { RAMAS, REGIONES, MEDIOS, EMBARQUES, INCOTERMS, FRECUENCIAS, ASEGURA_HOY, NECESIDADES, validar, validarContacto, resumen, aseguraHoyOk, unSoloEnvio };
