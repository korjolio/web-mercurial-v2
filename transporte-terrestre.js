// Póliza anual de transporte terrestre «responsabilidad máxima» (/seguros/transporte/poliza-anual, 16-12-2026).
// Listas de los cotizadores de ANS (TransporteTerrestre) y BCI (Oficina Virtual), leídas el 16-12-2026; detalle en
// docs/referencia/transporte-terrestre-campos.md. No inventar opciones: si un portal cambia, actualizar aquí Y en el
// HTML (tests/poliza-terrestre.test.js verifica que calcen).
//
// Archivo del servidor (bloqueado en BLOCKED_STATIC_FILES): la tabla de compañías por materia NO se muestra al cliente.
// El navegador solo conoce los nombres de las materias; la clasificación la hace server.js y responde el resultado.

// Materias aseguradas de ANS y si cada compañía la cotiza en línea (Chubb, Zurich, BCI).
// Pepa: lo que está como SI se cotiza en línea con emisión automática; el resto va a suscripción. BCI no da robo.
const COMPANIAS = ['Chubb', 'Zurich', 'BCI'];
const TABLA = [
    ['Alimentos', 1, 1, 1],
    ['Alimentos a granel', 0, 1, 0],
    ['Alimentos Congelados', 1, 1, 1],
    ['Alimentos Frescos', 0, 1, 1],
    ['Aparatos Electrónicos', 1, 0, 0],
    ['Armas y municiones', 0, 0, 0],
    ['Artículos de cosmética', 0, 0, 1],
    ['Aviones y helicópteros', 1, 0, 0],
    ['Carga Viva', 0, 1, 0],
    ['Cargas peligrosas, explosivos', 0, 1, 0],
    ['Combustibles', 0, 1, 1],
    ['Dinero en efectivo', 0, 0, 0],
    ['Efectos personales y mudanzas', 0, 1, 0],
    ['Elementos de publicidad', 1, 1, 1],
    ['Herramientas', 1, 1, 1],
    ['Instrumentos financieros', 0, 0, 0],
    ['Joyas', 0, 0, 0],
    ['Maquinarias, repuestos o partes y piezas', 1, 1, 1],
    ['Materiales de Construcción y metalurgia', 0, 1, 1],
    ['Metales preciosos y semi preciosos', 0, 0, 0],
    ['Obras de arte, antigüedades y/u objetos valiosos', 0, 0, 0],
    ['Perfumes', 0, 0, 0],
    ['Piedras preciosas o semi preciosas', 0, 0, 0],
    ['Productos Farmacéuticos', 0, 0, 0],
    ['Tabaco, cigarros, cigarrillos y puros', 0, 0, 0],
    ['Textiles', 1, 1, 1],
    ['Vehículos Motorizados', 0, 1, 0],
    ['Vidrios y Cristales', 0, 0, 0],
    ['Yates y lanchas', 0, 0, 0]
];
const MATERIAS = TABLA.map(f => f[0]);
const ACEPTA = new Map(TABLA.map(([m, ...si]) => [m, COMPANIAS.filter((_, i) => si[i])]));

// Embalaje (lista de BCI).
const EMBALAJES = ['Atados', 'Bajo cubierta', 'Bobinas', 'Bolsas', 'Bolsas de polietileno', 'Bultos', 'Cajas de cartón',
    'Cajas de madera', 'Camión cerrado', 'Camión encarpado', 'Container consolidado', 'Container refrigerado', 'Fardos',
    'Full container', 'Graneles', 'Jabas', 'Pallets', 'Rollos', 'Sacos', 'Según detalle', 'Sobre camión', 'Sobre cubierta',
    'Tambores'];
/**
 * Embalaje (opcional). Desde el buscador del cotizador (16-12-2026) puede ser varios: los de la lista separados por
 * «, » y a lo más un texto libre «Otro: …» (sin comas, máx. 60). Un solo valor de la lista sigue siendo válido.
 */
function embalajeOk(v) {
    if (v === undefined || v === null || v === '') return true;
    if (typeof v !== 'string' || v.length > 700) return false;
    const partes = v.split(', ');
    if (new Set(partes).size !== partes.length) return false;
    const libres = partes.filter(p => !EMBALAJES.includes(p));
    return libres.length <= 1 && libres.every(p => /^Otro: [^,;\s][^,;]{0,59}$/.test(p) && p.trim() === p);
}
// Unidad transportadora: unión de las listas de ANS y BCI («Furgón de carga» = «Furgón de Carga» de ANS y «Furgones» de BCI).
const TIPOS_UNIDAD = ['Camión', 'Tractocamión', 'Acoplado', 'Rampla', 'Furgón de carga', 'Remolque', 'Semirremolque',
    'Batea', 'Semitrailer', 'Camioneta', 'Todo terreno'];
// Monto asegurado por unidad (UF): opciones de ANS.
const MONTOS_UNIDAD = [500, 750, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
// Coberturas adicionales de ANS (sin precios en la página).
const COBERTURAS = ["Contenedor dry 20'/40'", 'Contenedor reefer con gen set', 'Bamboleo / soltura de amarras'];
const TIPOS_PERSONA = { natural: 'Persona natural', juridica: 'Persona jurídica' };
const MAX_UNIDADES = 6;
const MAX_UF = 10000000;

/**
 * «online» si al menos una compañía cotiza en línea TODAS las materias elegidas (BCI queda fuera si pide robo);
 * «suscripcion» si ninguna, si eligió «Otra» o si no eligió ninguna materia de la lista.
 * companias: las que aceptan todas las materias de la lista elegidas (con «Otra», solo como referencia).
 */
function clasificar({ materias = [], otra = false, robo = false } = {}) {
    const conocidas = materias.filter(m => ACEPTA.has(m));
    const companias = conocidas.length
        ? COMPANIAS.filter(c => !(robo && c === 'BCI') && conocidas.every(m => ACEPTA.get(m).includes(c)))
        : [];
    const motivo = otra ? 'otra' : !conocidas.length ? 'sin_materias' : !companias.length ? 'materias' : '';
    return { clasificacion: motivo ? 'suscripcion' : 'online', companias, motivo };
}

// Montos en UF: «15.000» o 15000 → 15000 (los puntos son de miles). Devuelve NaN si no es un entero positivo.
const uf = v => {
    if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : NaN;
    const s = String(v ?? '').trim().replace(/\s/g, '');
    if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(s)) return NaN;
    const n = Number(s.replace(/\./g, ''));
    return n > 0 ? n : NaN;
};
const numCl = n => Number(n).toLocaleString('es-CL');
const hoyChile = (ahora = new Date()) => ahora.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const sumarDias = (iso, d) => { const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const sumarMeses = (iso, m) => { const [a, me, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(a, me - 1 + m, d, 12)); return t.toISOString().slice(0, 10); };
const fechaCl = iso => iso.split('-').reverse().join('-');
const fechaOk = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T12:00:00Z')) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
// Vigencia: desde ayer (diferencia de hora) hasta 6 meses adelante.
const vigenciaOk = (v, ahora) => fechaOk(v) && v >= sumarDias(hoyChile(ahora), -1) && v <= sumarDias(hoyChile(ahora), 183);

const lista = v => (Array.isArray(v) ? v : []);
const texto = v => (typeof v === 'string' ? v.trim() : '');

/** Errores por campo (nombres de los controles del formulario). Los datos de contacto y el RUT los valida server.js. */
function validar(b, ahora = new Date()) {
    const errors = [];
    const materias = lista(b.materias);
    if (!Array.isArray(b.materias) || materias.length > MATERIAS.length || new Set(materias).size !== materias.length
        || materias.some(m => !MATERIAS.includes(m))) errors.push('materias');
    const otra = texto(b.materia_otra);
    if (typeof b.materia_otra !== 'undefined' && typeof b.materia_otra !== 'string' || otra.length > 160) errors.push('materia_otra');
    if (!materias.length && !otra && !errors.includes('materias')) errors.push('materias');
    if (!embalajeOk(b.embalaje)) errors.push('embalaje');
    if (!['Sí', 'No'].includes(b.robo)) errors.push('robo');
    const cob = lista(b.coberturas);
    if ((b.coberturas !== undefined && !Array.isArray(b.coberturas)) || cob.some(c => !COBERTURAS.includes(c)) || new Set(cob).size !== cob.length) errors.push('coberturas');

    const unidades = lista(b.unidades);
    if (!unidades.length || unidades.length > MAX_UNIDADES) errors.push('unidades');
    const anioMax = new Date(ahora).getFullYear() + 1;
    unidades.slice(0, MAX_UNIDADES).forEach((u, i) => {
        if (!u || typeof u !== 'object') { errors.push(`u_tipo_${i}`); return; }
        if (!TIPOS_UNIDAD.includes(u.tipo)) errors.push(`u_tipo_${i}`);
        const marca = texto(u.marca);
        if (!marca || marca.length > 40) errors.push(`u_marca_${i}`);
        const anio = Number(u.anio);
        if (!/^\d{4}$/.test(String(u.anio ?? '').trim()) || anio < 1950 || anio > anioMax) errors.push(`u_anio_${i}`);
        const cant = Number(u.cantidad);
        if (!Number.isInteger(cant) || cant < 1 || cant > 99 || !/^\d{1,2}$/.test(String(u.cantidad ?? '').trim())) errors.push(`u_cantidad_${i}`);
        if (!MONTOS_UNIDAD.includes(Number(u.monto_uf))) errors.push(`u_monto_${i}`);
    });
    const viaje = uf(b.monto_viaje_uf), anual = uf(b.monto_anual_uf);
    if (!(viaje <= MAX_UF)) errors.push('monto_viaje_uf');
    if (!(anual <= MAX_UF) || (viaje <= MAX_UF && anual < viaje)) errors.push('monto_anual_uf');
    if (!vigenciaOk(b.vigencia_inicio, ahora)) errors.push('vigencia_inicio');
    if (!TIPOS_PERSONA[b.tipo_persona]) errors.push('tipo_persona');
    return errors;
}

/** Resumen de un envío ya validado: clasificación, líneas del correo, asunto y `datos` del motor (todo texto). */
function resumen(b) {
    const materias = lista(b.materias);
    const otra = texto(b.materia_otra);
    const robo = b.robo === 'Sí';
    const c = clasificar({ materias, otra: !!otra, robo });
    const cob = lista(b.coberturas);
    const unidades = lista(b.unidades).map(u => ({
        tipo: u.tipo, marca: texto(u.marca), anio: String(u.anio).trim(), cantidad: Number(u.cantidad), monto: Number(u.monto_uf)
    }));
    const totalUnidades = unidades.reduce((s, u) => s + u.cantidad, 0);
    const unidadTxt = u => `${u.cantidad} × ${u.tipo} ${u.marca} ${u.anio}, UF ${numCl(u.monto)} c/u`;
    const materiasTxt = [...materias, ...(otra ? [`Otra: ${otra}`] : [])].join('; ');
    const inicio = b.vigencia_inicio, termino = sumarMeses(inicio, 12);
    const vigencia = `${fechaCl(inicio)} al ${fechaCl(termino)} (12 meses)`;
    const clasifTxt = c.clasificacion === 'online' ? 'En línea (cotización automática)' : 'Suscripción (evaluación de la compañía)';
    const motivoTxt = { otra: 'eligió «Otra» materia', sin_materias: 'sin materias de la lista', materias: 'ninguna compañía acepta todas las materias en línea' }[c.motivo];
    const companiasTxt = c.companias.length ? c.companias.join(', ') : 'ninguna';
    const viaje = uf(b.monto_viaje_uf), anual = uf(b.monto_anual_uf);
    const lineas = [
        `Clasificación: ${clasifTxt}${motivoTxt ? ` · ${motivoTxt}` : ''}`,
        `Compañías que lo cotizan en línea: ${companiasTxt}${robo ? ' (con robo: BCI no da robo)' : ''}${c.motivo === 'otra' && c.companias.length ? ' (sin contar «Otra»)' : ''}`,
        `Materias aseguradas: ${materiasTxt}`,
        `Embalaje: ${b.embalaje || 'no indicó'}`,
        `Cobertura de robo: ${robo ? 'Sí' : 'No'}`,
        `Coberturas adicionales: ${cob.length ? cob.join('; ') : 'ninguna'}`,
        `Unidades transportadoras (${totalUnidades}):`,
        ...unidades.map(u => `  · ${unidadTxt(u)}`),
        `Monto máximo por viaje: UF ${numCl(viaje)}`,
        `Monto estimado anual movilizado: UF ${numCl(anual)}`,
        `Vigencia: ${vigencia}`,
        `Contratante: ${TIPOS_PERSONA[b.tipo_persona]}`
    ];
    // El motor guarda cada dato como texto y lo corta en 300 caracteres (servicio/app.py, LARGO_DATO).
    const corto = (v, n = 300) => (v.length > n ? v.slice(0, n - 1) + '…' : v);
    const datos = {
        clasificacion: c.clasificacion === 'online' ? 'online' : 'suscripcion',
        companias: companiasTxt,
        materias: corto(materiasTxt),
        embalaje: b.embalaje || '',
        robo: robo ? 'Sí' : 'No',
        coberturas: cob.join('; '),
        unidades: corto(unidades.map(unidadTxt).join('; ')),
        monto_viaje: `UF ${numCl(viaje)}`,
        monto_anual: `UF ${numCl(anual)}`,
        vigencia,
        tipo_persona: TIPOS_PERSONA[b.tipo_persona]
    };
    return {
        ...c, lineas, datos: Object.fromEntries(Object.entries(datos).filter(([, v]) => v)),
        etiqueta: c.clasificacion === 'online' ? 'en línea' : 'suscripción',
        // Para el motor: operación + mercadería distinguen un lead de transporte de otro del mismo teléfono (24 h).
        operacion: 'Nacional terrestre (póliza anual)',
        mercaderia: corto(materiasTxt)
    };
}

module.exports = {
    COMPANIAS, TABLA, MATERIAS, EMBALAJES, embalajeOk, TIPOS_UNIDAD, MONTOS_UNIDAD, COBERTURAS, TIPOS_PERSONA, MAX_UNIDADES,
    clasificar, validar, resumen, uf, hoyChile, sumarMeses
};
