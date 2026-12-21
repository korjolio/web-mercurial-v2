// Preguntas de los formularios por pasos de flotas, responsabilidad civil y seguros para el equipo (21-12-2026).
// Listas cerradas, validación y resumen. Archivo de servidor, no público (BLOCKED_STATIC_FILES en server.js). En las
// páginas lo maneja src/js/cotizar-pasos.js; tests/cotizar-pasos.test.js vigila que los valores de los HTML sean estos.
//
// Las claves son las de CAMPOS en kommo.js (cada respuesta llega a su campo del lead) y las definidas aquí para cada
// seguro son las que van en CLAVES_FORMULARIO.
//
// Un envío sin ninguna de estas claves sigue siendo válido: la barra de la portada pide solo seguro, empresa y celular,
// y una pestaña abierta desde antes del cambio manda lo mismo. Ese lead no se pierde.

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre', 'No lo sé'];
const SEGURO_ACTUAL = ['Sí', 'No', 'No lo sé'];

const texto = max => v => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
const uno = lista => v => lista.includes(v);
const varios = lista => v => Array.isArray(v) && v.length > 0 && v.length <= lista.length
    && new Set(v).size === v.length && v.every(x => lista.includes(x));
// Monto en UF: «5.000», «5000» o «No lo sé».
const ufNumero = v => Number(String(v).replace(/[.\s]/g, ''));
const montoUf = v => v === 'No lo sé' || (typeof v === 'string' && /^[\d.\s]{1,12}$/.test(v) && ufNumero(v) >= 1 && ufNumero(v) <= 1000000);
// Fecha AAAA-MM-DD real, entre ayer (por el cambio de día entre Chile y el servidor) y dos años más.
const DIA = 24 * 60 * 60 * 1000;
const fechaFutura = v => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const t = Date.parse(v + 'T12:00:00Z');
    return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === v && t > Date.now() - 2 * DIA && t < Date.now() + 730 * DIA;
};

const VEHICULOS = ['1 a 4', '5 a 9', '10 a 29', '30 o más'];
const TIPOS_VEHICULOS = ['Autos y camionetas', 'Camiones y pesados', 'Ambos'];
// Estos usos no los toma la Mini Flota de Zurich (folleto MINIFLOTAS): se reciben igual y se avisa en el resumen.
const USOS_ESPECIALES = ['Arriendo', 'Pasajeros', 'Combustibles o residuos'];
const USOS = ['Uso propio de la empresa', 'Carga de terceros', ...USOS_ESPECIALES, 'Otro uso'];
const MOTIVOS_RC = ['Contrato o licitación', 'Proteger la operación', 'Obra', 'Evento', 'Comunidad o edificio', 'No lo sé'];
const SEGUROS_EQUIPO = ['Salud', 'Vida', 'Dental', 'Accidentes personales', 'Protección financiera'];
const TRABAJADORES = ['Menos de 5', '5 a 9', '10 a 49', '50 o más'];

const ACTUAL = [
    { clave: 'seguro_actual', rotulo: '¿Tiene seguro hoy?', ok: uno(SEGURO_ACTUAL) },
    { clave: 'mes_vencimiento', rotulo: 'Mes en que vence', ok: uno(MESES), si: b => b.seguro_actual === 'Sí' }
];
const ACTIVIDAD = { clave: 'actividad', rotulo: 'Actividad', ok: texto(160) };

// `seguro` de la cotización → sus preguntas, en el orden del formulario. `si`: la pregunta solo corresponde en ese caso.
const PREGUNTAS = {
    Flotas: [
        { clave: 'cantidad_vehiculos', rotulo: 'Cantidad de vehículos', ok: uno(VEHICULOS) },
        { clave: 'tipo_vehiculos', rotulo: 'Tipo de vehículos', ok: uno(TIPOS_VEHICULOS) },
        { clave: 'uso_vehiculos', rotulo: 'Uso', ok: varios(USOS) },
        ...ACTUAL
    ],
    'Responsabilidad civil': [
        { clave: 'motivo', rotulo: 'Por qué lo necesita', ok: uno(MOTIVOS_RC) },
        ACTIVIDAD,
        { clave: 'monto_rc', rotulo: 'Monto que necesita', ok: montoUf },
        { clave: 'fecha_limite', rotulo: 'Para cuándo lo necesita', ok: fechaFutura, opcional: true }
    ],
    'Colectivo de salud': [
        { clave: 'seguros_busca', rotulo: 'Qué seguros busca', ok: varios(SEGUROS_EQUIPO) },
        { clave: 'trabajadores', rotulo: 'Número de trabajadores', ok: uno(TRABAJADORES) },
        ACTIVIDAD,
        ...ACTUAL
    ]
};
const CLAVES = Object.fromEntries(Object.entries(PREGUNTAS).map(([seguro, ps]) => [seguro, ps.map(p => p.clave)]));

const preguntasDe = b => (b && b.tipo === 'cotizacion' && Object.hasOwn(PREGUNTAS, b.seguro) ? PREGUNTAS[b.seguro] : []);
const falta = v => v === undefined || v === null || v === '';
/** ¿El envío trae respuestas de un formulario por pasos? */
const conRespuestas = b => preguntasDe(b).some(p => !falta(b[p.clave]));

/** Claves con error. Vacío si está bien o si el envío no trae respuestas (barra de la portada). */
function validar(b) {
    if (!conRespuestas(b)) return [];
    const errores = preguntasDe(b).filter(p => {
        const v = b[p.clave];
        if (p.si && !p.si(b)) return !falta(v);
        return falta(v) ? !p.opcional : !p.ok(v);
    }).map(p => p.clave);
    if (falta(b.nombre) || !String(b.nombre).trim()) errores.push('nombre');
    return errores;
}

/** Respuestas ya validadas, como se guardan en Kommo y en el correo (el monto con su unidad). */
function normalizar(b) {
    const r = {};
    if (!conRespuestas(b)) return r;
    for (const { clave } of preguntasDe(b)) {
        if (falta(b[clave])) continue;
        r[clave] = clave === 'monto_rc' && b[clave] !== 'No lo sé' ? `UF ${ufNumero(b[clave]).toLocaleString('es-CL')}`
            : typeof b[clave] === 'string' ? b[clave].replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : b[clave];
    }
    return r;
}

// Lo que conviene mirar antes de cotizar. Interno (correo y nota de Kommo): nadie queda fuera por esto.
function avisos(b) {
    const a = [];
    if (b.seguro === 'Flotas') {
        const especiales = (b.uso_vehiculos || []).filter(u => USOS_ESPECIALES.includes(u));
        if (especiales.length) a.push(`uso que no toman todas las compañías (${especiales.join(', ').toLowerCase()})`);
        if (b.cantidad_vehiculos === '1 a 4') a.push('menos de 5 vehículos: póliza individual para cada uno');
    }
    if (b.seguro === 'Colectivo de salud') {
        const busca = b.seguros_busca || [];
        if (busca.includes('Salud') && ['Menos de 5', '5 a 9'].includes(b.trabajadores)) a.push('salud se contrata desde 10 titulares');
        if (b.trabajadores === 'Menos de 5' && busca.some(s => ['Accidentes personales', 'Protección financiera'].includes(s))) a.push('accidentes personales y protección financiera suelen pedir 5 trabajadores');
    }
    return a;
}

/** Líneas para el correo y la nota de Kommo. `b` ya normalizado. */
function lineas(b) {
    if (!conRespuestas(b)) return [];
    const dmy = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('-') : v);
    const l = preguntasDe(b).filter(p => !falta(b[p.clave]))
        .map(p => `${p.rotulo}: ${Array.isArray(b[p.clave]) ? b[p.clave].join(', ') : dmy(b[p.clave])}`);
    const a = avisos(b);
    if (a.length) l.push(`Revisar: ${a.join('; ')}`);
    return l;
}

/** Nombre del seguro en el asunto y en el título del lead: quien solo busca vida o accidentes no queda como «salud». */
function nombreSeguro(b) {
    const busca = b.seguro === 'Colectivo de salud' && Array.isArray(b.seguros_busca) ? b.seguros_busca : [];
    return busca.length && !busca.includes('Salud') ? `Seguros para el equipo (${busca.join(', ')})` : b.seguro;
}

module.exports = { PREGUNTAS, CLAVES, MESES, SEGURO_ACTUAL, VEHICULOS, TIPOS_VEHICULOS, USOS, USOS_ESPECIALES, MOTIVOS_RC, SEGUROS_EQUIPO, TRABAJADORES,
    conRespuestas, validar, normalizar, lineas, nombreSeguro };
