// Leads de la web → Kommo (CRM en prueba, dic. 2026). Desde el 21-12-2026 es el destino de todos los leads de
// /api/contacto (server.js espera la respuesta para marcar el correo) y recibe también los pasos del formulario de incendio (incendio.js).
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
// Envíos repetidos: antes de crear se busca el celular en los contactos (GET /api/v4/contacts?query=). El control de
// duplicados de Kommo no sirve aquí: marca esta integración como fuente que no lo admite (probado el 21-12-2026).
//   - Mismo ramo y lead abierto (y no cotiza otra cosa, ver esRepetido): nota en ese lead y se llenan sus campos vacíos.
//   - Lead que abrió una conversación de WhatsApp y todavía no recibe un formulario: el envío cae ahí (ver calceWhatsapp).
//   - Otro ramo u otra cosa: lead nuevo en el mismo contacto (POST /api/v4/leads, .../reference/adding-leads).
//   - Aviso de siniestro: siempre lead propio, nunca se junta con una venta ni con otro siniestro.
//   - El contacto que ya existía se completa: nombre, correo y empresa, solo lo que esté vacío (ver completarContacto).
//   - Sin contacto, o si algo de esto falla: se crea lead y contacto como siempre. Ante la duda se crea: un lead
//     repetido se borra, uno perdido no se recupera.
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

const { CLAVES } = require('./cotizar-preguntas');

const PLAZO_MS = 8000;
// Lectura de los campos de Kommo: plazo corto (si falla, el lead sale sin campos) y se recuerda 10 minutos.
const PLAZO_CAMPOS_MS = 3000;
const VIGENCIA_CAMPOS_MS = 10 * 60 * 1000;
// Búsqueda del celular en Kommo: plazo de cada lectura (son dos, a la par de la de los campos, porque el
// navegador espera 15 s en total). Si falla, el lead se crea como siempre.
const PLAZO_BUSQUEDA_MS = 2000;
// Aceptar un lead entrante de WhatsApp y llenarlo: plazo de cada llamada. Si no se puede, se crea lead como siempre.
const PLAZO_WHATSAPP_MS = 3000;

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
    colectivos: 'Colectivos', obras: 'Obras (TRC)', auto: 'Auto', desgravamen: 'Desgravamen', otro: 'Otro'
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
    fecha_termino: { nombre: 'Fecha de término', tipo: 'date' },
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
    // Los cuatro primeros salen de las preguntas de sus formularios por pasos (cotizar-preguntas.js).
    Flotas: CLAVES.Flotas,
    'Responsabilidad civil': CLAVES['Responsabilidad civil'],
    'Colectivo de salud': CLAVES['Colectivo de salud'],
    Obras: CLAVES.Obras,
    desgravamen: ['edad', 'plazo_credito']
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

// --- Envíos repetidos ---
const CERRADOS = [142, 143]; // Etapas fijas de Kommo en todos los embudos: ganado y perdido.
// Respuestas que dicen QUÉ se asegura: si una cambia respecto del lead abierto, es otra cotización.
const IDENTIDAD = ['rut', 'vehiculo', 'direccion', 'operacion', 'mercaderia', 'origen', 'destino', 'fecha_inicio'];
// En incendio la comuna también: la misma calle y número existen en varias.
const IDENTIDAD_INCENDIO = ['comuna'];
// Obras: una constructora cotiza varias. Otro tipo, comuna, valor o término es otra obra; «No lo sé» no distingue.
const IDENTIDAD_OBRAS = ['actividad', 'comuna', 'monto', 'fecha_termino'];
const DIA_S = 24 * 60 * 60;
const plano = v => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const primero = f => { const v = f && Array.isArray(f.values) && f.values[0]; return v ? (v.enum_id ?? v.value) : undefined; };
// Las fechas de Kommo vuelven como segundos y pueden venir a otra hora del mismo día.
const mismoValor = (a, b) => (typeof a === 'number' && typeof b === 'number' && a > 1e9 && b > 1e9 ? Math.abs(a - b) < DIA_S : plano(a) === plano(b));

/**
 * ¿El envío repite este lead abierto de Kommo? `valores` son los campos ya armados del envío y `existentes`, los campos
 * de la cuenta. Transporte solo se junta dentro del mismo día: un cliente pide un certificado por cada embarque.
 */
function esRepetido(lead, valores, existentes, abierto, ahoraS = Date.now() / 1000) {
    // Un aviso de siniestro nunca se junta con nada: ni con una venta, ni con otro siniestro, ni una venta con él (aunque
    // después alguien le ponga el Ramo a mano en Kommo).
    const etiquetasAbierto = ((abierto._embedded || {}).tags || []).map(t => etiqueta(t && t.name));
    if ((lead.etiquetas || []).includes('siniestro') || etiquetasAbierto.includes('siniestro') || plano(abierto.name).startsWith('siniestro ')) return false;
    const ramo = (lead.campos || {}).ramo;
    if (!ramo || ramo === RAMOS.otro || abierto.is_deleted || CERRADOS.includes(abierto.status_id)) return false;
    const idCampo = clave => ((existentes || []).find(f => f && etiqueta(f.name) === etiqueta(CAMPOS[clave].nombre)) || {}).id;
    const nuevo = clave => primero(valores.find(v => v.field_id === idCampo(clave)));
    const previo = clave => primero((abierto.custom_fields_values || []).find(v => v.field_id === idCampo(clave)));
    if (nuevo('ramo') === undefined || nuevo('ramo') !== previo('ramo')) return false;
    // Desgravamen: si antes no calificaba y ahora sí (o al revés) es un lead nuevo. Como nota, quien ahora califica quedaría
    // escondido en un lead «fuera de alcance».
    if ((nuevo('fuera_de_alcance') === true) !== (previo('fuera_de_alcance') === true)) return false;
    if (ramo === RAMOS.transporte && !(ahoraS - abierto.created_at < DIA_S)) return false;
    // El título del lead lleva la empresa: otra empresa con el mismo celular (un contador, por ejemplo) es otra cotización.
    if (lead.empresa && !plano(abierto.name).includes(plano(lead.empresa))) return false;
    const sinDato = v => v === undefined || plano(v) === 'no lo se';
    const claves = [...IDENTIDAD, ...(ramo === RAMOS.obras ? IDENTIDAD_OBRAS : ramo === RAMOS.incendio ? IDENTIDAD_INCENDIO : [])];
    return claves.every(k => sinDato(nuevo(k)) || sinDato(previo(k)) || mismoValor(nuevo(k), previo(k)));
}

// --- Lead que abrió una conversación de WhatsApp ---
// Kommo lo crea con el título «Lead #<id>», sin campos ni etiquetas, creado por el sistema (created_by 0) y en la etapa de
// entrada «Incoming leads»; updated_at se mueve con cada mensaje (leído en la API el 21-12-2026).
const RECIENTE_S = 3 * DIA_S; // Sin seguro marcado, la conversación tiene que ser de estos días.
const ENVIADO_S = 30 * DIA_S; // Con el link mandado desde ahí se espera más.
// Etiqueta que pone el agente de WhatsApp al mandar el link. Al recibir el formulario se quita, así no manda el recordatorio.
const ENVIADO = 'formulario-enviado';
// Conversaciones que atiende una persona por otro motivo (las etiqueta el agente de WhatsApp): nunca reciben una cotización.
const OTRO_MOTIVO = ['siniestro', 'reclamo', 'cliente-actual'];
const etiquetasDe = l => ((l._embedded || {}).tags || []).map(t => etiqueta(t && t.name));
const tituloAutomatico = l => /^lead #\d+$/i.test(String(l.name || '').trim());

/** ¿Es un lead abierto por una conversación y que todavía no recibe un formulario del sitio (que siempre deja «web»)? */
function esperaFormulario(abierto) {
    const tags = etiquetasDe(abierto);
    return abierto.created_by === 0 && !abierto.is_deleted && !CERRADOS.includes(abierto.status_id) && !tags.includes('web')
        && !tags.some(t => OTRO_MOTIVO.includes(t)) && !plano(abierto.name).startsWith('siniestro ');
}

/**
 * ¿El envío responde a la conversación que abrió este lead?
 *   'seguro': el lead ya tiene marcado ese mismo seguro, o el agente mandó el link del formulario desde ahí.
 *   'posible': no dice qué seguro es, pero la conversación es reciente. Vale solo si es la única (ver elegirWhatsapp).
 *   null: es de otra cosa.
 */
function calceWhatsapp(lead, valores, existentes, abierto, ahoraS = Date.now() / 1000) {
    const ramo = (lead.campos || {}).ramo;
    if (!ramo || ramo === RAMOS.otro || (lead.etiquetas || []).includes('siniestro') || !esperaFormulario(abierto)) return null;
    const idCampo = clave => ((existentes || []).find(f => f && etiqueta(f.name) === etiqueta(CAMPOS[clave].nombre)) || {}).id;
    const valor = (lista, clave) => { const id = idCampo(clave); return id === undefined ? undefined : primero((lista || []).find(v => v.field_id === id)); };
    const previo = clave => valor(abierto.custom_fields_values, clave), nuevo = clave => valor(valores, clave);
    // El seguro marcado en el lead: el campo Ramo o, si está vacío, una etiqueta con el nombre de un ramo.
    const tags = etiquetasDe(abierto);
    const porEtiqueta = Object.entries(RAMOS).filter(([k, v]) => tags.includes(etiqueta(k)) || tags.includes(etiqueta(v))).map(([, v]) => v);
    const conRamo = previo('ramo') !== undefined;
    const mismoRamo = conRamo ? previo('ramo') === nuevo('ramo') : porEtiqueta.length === 1 && porEtiqueta[0] === ramo;
    if (!mismoRamo && (conRamo || porEtiqueta.length)) return null;
    // Un título que alguien escribió a mano y no nombra a esta empresa puede ser de otra.
    if (!tituloAutomatico(abierto) && lead.empresa && !plano(abierto.name).includes(plano(lead.empresa))) return null;
    const sinDato = v => v === undefined || plano(v) === 'no lo se';
    const claves = [...IDENTIDAD, ...(ramo === RAMOS.obras ? IDENTIDAD_OBRAS : ramo === RAMOS.incendio ? IDENTIDAD_INCENDIO : [])];
    if (!claves.every(k => sinDato(nuevo(k)) || sinDato(previo(k)) || mismoValor(nuevo(k), previo(k)))) return null;
    const sinMoverse = ahoraS - Math.max(abierto.updated_at || 0, abierto.created_at || 0);
    if (tags.includes(ENVIADO) && sinMoverse < ENVIADO_S) return 'seguro';
    const reciente = sinMoverse < RECIENTE_S;
    // Transporte: un cliente pide un certificado por embarque, así que una conversación antigua puede ser de otro.
    if (mismoRamo) return ramo !== RAMOS.transporte || reciente ? 'seguro' : null;
    return reciente ? 'posible' : null;
}

/**
 * El lead de WhatsApp que recibe el envío, o undefined si no está claro. `inicial(lead)` dice si sigue en las primeras
 * etapas del embudo: más adelante ya lo está trabajando una persona, y sin seguro marcado no se sabe por qué tema.
 */
function elegirWhatsapp(lead, valores, existentes, leads, inicial, ahoraS) {
    const con = calce => leads.filter(l => calceWhatsapp(lead, valores, existentes, l, ahoraS) === calce);
    const seguros = con('seguro');
    if (seguros.length) return seguros.length === 1 ? seguros[0] : undefined;
    const posibles = con('posible');
    return posibles.length === 1 && inicial(posibles[0]) ? posibles[0] : undefined;
}

// Embudos de Kommo → etapas de entrada (type 1) e iniciales (la de entrada y las dos que siguen).
function leerEtapas(embudos) {
    const entrada = new Set(), iniciales = new Set();
    for (const e of embudos || []) {
        const etapas = ((e._embedded || {}).statuses || []).filter(s => !CERRADOS.includes(s.id)).sort((a, b) => a.sort - b.sort);
        etapas.filter(s => s.type === 1).forEach(s => { entrada.add(s.id); iniciales.add(s.id); });
        etapas.filter(s => s.type !== 1).slice(0, 2).forEach(s => iniciales.add(s.id));
    }
    return { entrada, iniciales };
}

// Claves de CAMPOS que un lead de Kommo ya trae con valor.
const clavesLlenas = (abierto, existentes) => Object.keys(CAMPOS).filter(k => {
    const f = (existentes || []).find(x => x && etiqueta(x.name) === etiqueta(CAMPOS[k].nombre));
    return f && !vacio(primero((abierto.custom_fields_values || []).find(v => v.field_id === f.id)));
});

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

// El mismo lead, colgado de un contacto que ya está en Kommo (y de su empresa, si tiene). Cuerpo de POST /api/v4/leads,
// que solo acepta ids: el nombre, el correo y la empresa que escribió ahora los completa después completarContacto.
function armarEnContacto(lead, env, valoresCampos, contacto) {
    const l = armar(lead, env, valoresCampos).cuerpo[0];
    const empresa = ((contacto._embedded && contacto._embedded.companies) || [])[0];
    const { tags } = l._embedded;
    l._embedded = {
        contacts: [{ id: contacto.id, is_main: true }],
        ...(empresa && Number.isInteger(empresa.id) ? { companies: [{ id: empresa.id }] } : {}),
        ...(tags ? { tags } : {})
    };
    return [l];
}

// Lo que le falta a un contacto que ya está en Kommo y viene en el envío. Solo lo vacío: lo que ya tiene no se compara ni
// se pisa. Un contacto que entró por WhatsApp sin nombre viene con name: "" (la pantalla de Kommo lo muestra como «...»;
// leído en la API el 21-12-2026). Por si alguien guardó los puntos a mano, un nombre de solo puntos también es vacío.
const sinNombre = v => /^[\s.…]*$/.test(String(v == null ? '' : v));
function faltaEnContacto(contacto, lead) {
    const correo = texto(lead.correo, 120).toLowerCase();
    // Igual que al crear un contacto: si el formulario no pidió nombre, va la empresa.
    const nombre = texto(lead.nombre || lead.empresa, 200);
    const empresa = texto(lead.empresa, 200);
    const tieneCorreo = (contacto.custom_fields_values || []).some(f => f.field_code === 'EMAIL' && (f.values || []).some(v => !vacio(v.value)));
    const tieneEmpresa = Boolean(((contacto._embedded || {}).companies || []).length);
    return {
        ...(sinNombre(contacto.name) && !sinNombre(nombre) ? { nombre } : {}),
        ...(!tieneCorreo && correo ? { correo } : {}),
        ...(!tieneEmpresa && empresa ? { empresa } : {})
    };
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

    // Contactos de Kommo con ese celular y sus leads, del más nuevo al más antiguo. Solo celulares chilenos completos, y
    // se compara el número exacto porque la búsqueda de Kommo mira todos los campos. Nunca lanza: sin respuesta, nada.
    async function buscarPorCelular(telefono) {
        const nada = { contacto: null, contactos: [], leads: [] };
        const celular = telefonoE164(telefono);
        if (!/^\+569\d{8}$/.test(celular)) return nada;
        const plazo = Math.min(plazoMs, PLAZO_BUSQUEDA_MS);
        try {
            const c = await llamar(`/contacts?query=${celular.slice(1)}&with=leads&limit=50`, null, plazo);
            if (!c.ok) throw new Error(c.status);
            const contactos = ((c.data && c.data._embedded && c.data._embedded.contacts) || []).filter(x => Number.isInteger(x.id) && !x.is_deleted
                && (x.custom_fields_values || []).some(f => f.field_code === 'PHONE' && (f.values || []).some(v => telefonoE164(v.value) === celular)));
            if (!contactos.length) return nada;
            const susLeads = x => ((x._embedded && x._embedded.leads) || []).map(l => l.id).filter(Number.isInteger);
            // El contacto del lead más nuevo; si ninguno tiene leads, el último creado.
            const contacto = contactos.sort((a, b) => Math.max(0, ...susLeads(b)) - Math.max(0, ...susLeads(a)) || b.id - a.id)[0];
            const ids = [...new Set(contactos.flatMap(susLeads))].sort((a, b) => b - a).slice(0, 20);
            if (!ids.length) return { contacto, contactos, leads: [] };
            const l = await llamar(`/leads?${ids.map(id => `filter[id][]=${id}`).join('&')}`, null, plazo);
            if (!l.ok) throw new Error(l.status);
            const leads = ((l.data && l.data._embedded && l.data._embedded.leads) || []).filter(x => ids.includes(x.id)).sort((a, b) => b.id - a.id);
            return { contacto, contactos, leads };
        } catch (e) {
            // Sin el celular en el log.
            logError('[Kommo] No se pudo buscar el celular; el lead se crea como siempre');
            return nada;
        }
    }

    // Repite un lead abierto: el resumen queda como nota y se llenan los campos que estaban vacíos (lo ya escrito no se
    // toca). Falso si la nota no quedó: ahí se crea el lead.
    async function sumarALead(abierto, nota, valores) {
        const texto1 = 'Volvió a enviar un formulario del sitio.' + (nota ? '\n\n' + nota : '');
        try {
            const n = await llamar('/leads/notes', [{ entity_id: abierto.id, note_type: 'common', params: { text: texto1 } }]);
            if (!n.ok) throw new Error(n.status);
        } catch (e) {
            logError(`[Kommo] Lead ${abierto.id}: no se pudo agregar la nota del envío repetido; se crea otro lead`);
            return false;
        }
        const llenos = new Set((abierto.custom_fields_values || []).map(f => f.field_id));
        const vacios = valores.filter(v => !llenos.has(v.field_id));
        if (vacios.length) {
            const p = await llamar(`/leads/${abierto.id}`, { custom_fields_values: vacios }, plazoMs, 'PATCH').catch(() => ({ status: 'sin respuesta' }));
            if (!p.ok) logError(`[Kommo] Lead ${abierto.id}: no se pudieron llenar los campos vacíos: ${p.status}`);
        }
        return true;
    }

    // Etapas de los embudos. Nunca lanza: sin respuesta, ninguna.
    async function etapas() {
        try {
            const r = await llamar('/leads/pipelines', null, Math.min(plazoMs, PLAZO_BUSQUEDA_MS));
            if (!r.ok) throw new Error(r.status);
            return leerEtapas(r.data && r.data._embedded && r.data._embedded.pipelines);
        } catch (e) {
            logError('[Kommo] No se pudieron leer las etapas del embudo');
            return leerEtapas([]);
        }
    }

    // Un lead en la etapa de entrada hay que aceptarlo para trabajarlo: queda donde entran los leads del sitio.
    // https://developers.kommo.com/reference/accepting-incoming-leads. Si falla se sigue: decide el PATCH de sumarAWhatsapp.
    async function aceptarEntrante(id) {
        try {
            const r = await llamar('/leads/unsorted?limit=250&order[created_at]=desc', null, Math.min(plazoMs, PLAZO_BUSQUEDA_MS));
            const entrante = ((r.data && r.data._embedded && r.data._embedded.unsorted) || []).find(u => ((u._embedded || {}).leads || []).some(l => l.id === id));
            if (!entrante) throw new Error(r.status);
            const etapa = Number(env.KOMMO_STATUS_ID);
            const a = await llamar(`/leads/unsorted/${encodeURIComponent(entrante.uid)}/accept`, Number.isInteger(etapa) && etapa > 0 ? { status_id: etapa } : {}, Math.min(plazoMs, PLAZO_WHATSAPP_MS));
            if (!a.ok) throw new Error(a.status);
        } catch (e) {
            logError(`[Kommo] Lead ${id}: no se pudo aceptar el lead entrante de WhatsApp`);
        }
    }

    // Deja el envío en el lead que abrió la conversación: título del formulario (si tenía el automático), etiquetas, campos
    // vacíos y la nota. Falso si Kommo no dejó llenarlo o la nota no quedó: ahí se crea el lead como siempre.
    async function sumarAWhatsapp(abierto, armado, valores, entrante) {
        if (entrante) await aceptarEntrante(abierto.id);
        const plazo = Math.min(plazoMs, PLAZO_WHATSAPP_MS);
        const { name, _embedded: { tags } } = armado.cuerpo[0];
        const llenos = new Set((abierto.custom_fields_values || []).map(f => f.field_id));
        const vacios = valores.filter(v => !llenos.has(v.field_id));
        const enviado = ((abierto._embedded || {}).tags || []).filter(t => etiqueta(t && t.name) === ENVIADO).map(t => ({ name: t.name }));
        const datos = { ...(tituloAutomatico(abierto) ? { name } : {}), ...(tags ? { tags_to_add: tags } : {}), ...(enviado.length ? { tags_to_delete: enviado } : {}) };
        try {
            const ruta = `/leads/${abierto.id}`;
            let p = await llamar(ruta, { ...datos, ...(vacios.length ? { custom_fields_values: vacios } : {}) }, plazo, 'PATCH');
            if (vacios.length && (p.status === 400 || p.status === 422)) p = await llamar(ruta, datos, plazo, 'PATCH');
            if (!p.ok) throw new Error(p.status);
            const texto1 = 'Llenó el formulario del sitio después de escribir por WhatsApp.' + (armado.nota ? '\n\n' + armado.nota : '');
            const n = await llamar('/leads/notes', [{ entity_id: abierto.id, note_type: 'common', params: { text: texto1 } }], plazo);
            if (!n.ok) throw new Error(n.status);
            return true;
        } catch (e) {
            logError(`[Kommo] Lead ${abierto.id}: no se pudo sumar el formulario a la conversación de WhatsApp; se crea otro lead`);
            return false;
        }
    }

    // Llena en un contacto que ya existía lo que tenga vacío (faltaEnContacto). Va siempre después de guardar el lead y su
    // nota, con plazos cortos y sin lanzar: si falla, el lead y la nota ya están y los datos se leen ahí.
    //   nombre y correo: PATCH /api/v4/contacts/{id}, https://developers.kommo.com/reference/update-contact
    //   empresa: se crea (POST /api/v4/companies) y se enlaza al contacto y al lead (POST /api/v4/{entidad}/{id}/link,
    //   https://developers.kommo.com/reference/linking-entities)
    async function completarContacto(contacto, lead, leadId, leadConEmpresa) {
        const { nombre, correo, empresa } = faltaEnContacto(contacto, lead);
        const plazo = Math.min(plazoMs, PLAZO_BUSQUEDA_MS);
        const hecho = [];
        const pedir = async (que, ruta, cuerpo, metodo) => {
            const r = await llamar(ruta, cuerpo, plazo, metodo);
            // Solo qué falló, nunca los datos.
            if (!r.ok) logError(`[Kommo] Contacto ${contacto.id}: no se pudo completar ${que}: ${r.status}`);
            return r;
        };
        try {
            const ruta = `/contacts/${contacto.id}`;
            const conCorreo = correo ? { custom_fields_values: [{ field_code: 'EMAIL', values: [{ value: correo, enum_code: 'WORK' }] }] } : {};
            if (nombre || correo) {
                let r = await pedir(nombre && correo ? 'nombre y correo' : nombre ? 'el nombre' : 'el correo', ruta, { ...(nombre ? { name: nombre } : {}), ...conCorreo }, 'PATCH');
                if (r.ok) hecho.push(nombre && 'nombre', correo && 'correo');
                // Si Kommo rechaza los datos por el correo, que al menos quede el nombre.
                else if (nombre && correo && (r.status === 400 || r.status === 422)) {
                    r = await pedir('el nombre', ruta, { name: nombre }, 'PATCH');
                    if (r.ok) hecho.push('nombre');
                }
            }
            if (empresa) {
                const c = await pedir('la empresa', '/companies', [{ name: empresa }]);
                const id = c.ok && (((c.data && c.data._embedded && c.data._embedded.companies) || [])[0] || {}).id;
                if (Number.isInteger(id)) {
                    const enlace = [{ to_entity_id: id, to_entity_type: 'companies' }];
                    if ((await pedir('la empresa', `${ruta}/link`, enlace)).ok) hecho.push('empresa');
                    if (!leadConEmpresa) await pedir('la empresa en el lead', `/leads/${leadId}/link`, enlace);
                }
            }
        } catch (e) {
            logError(`[Kommo] Contacto ${contacto.id}: no se pudo completar: sin respuesta`);
        }
        if (hecho.filter(Boolean).length) log(`[Kommo] Contacto ${contacto.id} completado: ${hecho.filter(Boolean).join(', ')}`);
    }

    // Devuelve una promesa que nunca rechaza: { enviado, leadId, status } (para pruebas; server.js no la espera).
    // Con un envío repetido leadId es el del lead que ya existía y viene además repetido: true y `llenas`, las claves de
    // CAMPOS que ese lead ya traía (el formulario de incendio las usa para no pisarlas en los pasos siguientes).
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
            const [existentes, { contacto, contactos, leads }] = await Promise.all([pedidos ? camposExistentes() : [], buscarPorCelular(lead.telefono)]);
            const { valores, omitidos } = armarCampos(lead.campos, existentes);
            // Solo nombres de campos, nunca respuestas.
            if (existentes.length && omitidos.length) log(`[Kommo] Campos que no existen en Kommo o no calzan (van solo en la nota): ${omitidos.join(', ')}`);
            // Primero el que ya recibió un formulario del mismo seguro; si no, el que abrió la conversación de WhatsApp.
            let abierto = leads.find(l => !esperaFormulario(l) && esRepetido(lead, valores, existentes, l));
            let porWhatsapp = null;
            if (!abierto && leads.some(l => calceWhatsapp(lead, valores, existentes, l))) {
                porWhatsapp = await etapas();
                abierto = elegirWhatsapp(lead, valores, existentes, leads, l => porWhatsapp.iniciales.has(l.status_id));
            }
            if (abierto && await (porWhatsapp ? sumarAWhatsapp(abierto, armado, valores, porWhatsapp.entrada.has(abierto.status_id)) : sumarALead(abierto, armado.nota, valores))) {
                log(`[Kommo] ${porWhatsapp ? 'Formulario de una conversación de WhatsApp' : 'Envío repetido'}: nota en el lead ${abierto.id}`);
                // Con varios contactos del mismo celular, el que se completa es el dueño de ese lead.
                const suyo = contactos.find(c => ((c._embedded && c._embedded.leads) || []).some(l => l.id === abierto.id)) || contacto;
                await completarContacto(suyo, lead, abierto.id, Boolean(((abierto._embedded || {}).companies || []).length));
                return { enviado: true, leadId: abierto.id, status: 200, repetido: true, llenas: clavesLlenas(abierto, existentes) };
            }
            // Del intento más completo al más simple. Se pasa al siguiente solo si Kommo rechaza los datos (400/422), no por
            // plazo ni caída, que podría duplicar el lead.
            const intentos = [
                contacto && ['/leads', armarEnContacto(lead, env, valores, contacto), 'en el contacto que ya existía'],
                valores.length && ['/leads/complex', armar(lead, env, valores).cuerpo, 'con campos propios'],
                ['/leads/complex', armado.cuerpo, '']
            ].filter(Boolean);
            let r, enContacto = false;
            for (const [ruta, cuerpo, como] of intentos) {
                r = await llamar(ruta, cuerpo);
                enContacto = ruta === '/leads';
                if (r.status !== 400 && r.status !== 422) break;
                if (como) logError(`[Kommo] Rechazó el lead ${como} (${r.status}); se intenta de otra forma`);
                leidos = { t: 0, lista: [] };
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
            log(`[Kommo] Lead ${id} creado`);
            // Si el contacto ya tenía empresa, armarEnContacto la puso en el lead y aquí no se crea otra.
            if (enContacto) await completarContacto(contacto, lead, id, false);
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
            if (!nota) return { enviado: p.ok, status: p.status };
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

    // Para avisos-kommo.js: { ok, status, data }. Pueden lanzar (sin red o sin respuesta a tiempo).
    const leer = ruta => llamar(ruta, null, Math.min(plazoMs, PLAZO_BUSQUEDA_MS));
    const pedir = (metodo, ruta, cuerpo) => llamar(ruta, cuerpo, plazoMs, metodo);

    return { configurado, dryRun, enviar, actualizar, leer, pedir };
}

module.exports = { crearKommo, armar, armarEnContacto, armarCampos, esRepetido, esperaFormulario, calceWhatsapp, elegirWhatsapp, leerEtapas, faltaEnContacto, camposContacto, camposPyme, CAMPOS, RAMOS, CLAVES_FORMULARIO, baseKommo, telefonoE164, etiqueta, idLead, PLAZO_MS };
