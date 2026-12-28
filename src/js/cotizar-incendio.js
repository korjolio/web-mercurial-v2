/**
 * Formulario de incendio por pasos (/seguros/incendio#cotizar, 21-12-2026). Une la barra «Quiero que me contacten» y el
 * formulario largo que estaba en /cotizar-incendio (y antes en /cotizar-pyme): los dos redirigen aquí.
 *
 *   Paso 1  contacto            → POST /api/cotizaciones/incendio/paso: crea el lead. Desde aquí nadie se pierde.
 *   Paso 2  local, 3 montos     → el mismo endpoint completa ese lead, sin hacer esperar al visitante.
 *           Si el cliente ya tenía una cotización de incendio abierta, con la dirección el servidor decide si es la misma
 *           propiedad o un lead nuevo; por eso cada paso lleva también el contacto.
 *   Paso 4  seguridad, adicionales y contratante → POST /api/cotizaciones/pyme con todo. Si algún paso no llegó, no importa.
 *
 * El servidor (incendio.js) recuerda qué lead completar en una cookie HttpOnly cifrada: esta página nunca ve el id.
 * Las listas salen de src/data/pyme-catalogos.js (las exactas de ANS). «No sé» se agrega aquí donde el dato es difícil.
 *
 * Lo escrito se guarda en sessionStorage (esta pestaña, 24 h) para no perderlo al recargar, menos el RUT. Se borra al enviar.
 *
 * Medición: una sola conversión por persona. `cotizacion_pyme_submit` (el nombre que buscan GTM y Google Ads), el Lead de
 * Meta y el de OpenAI salen al guardar el contacto, o al final si el paso 1 no llegó. `incendio_paso` e `incendio_completo`
 * sirven para ver dónde abandonan y no disparan nada en GTM.
 *
 * Se carga ANTES de sitio.js: llena los <select> para que sitio.js les ponga el desplegable del sitio.
 */
(() => {
  const form = document.getElementById('form-incendio');
  const CAT = window.PYME_CATALOGOS;
  if (!form || !CAT) return;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const el = form.elements;
  const caja = form.parentElement;
  const enviar = $('button[type="submit"]', form), etiqueta = $('.letra', enviar), volver = $('.pt-volver', form);
  const aviso = $('.aviso', form), estado = $('.estado', caja), exito = $('.exito', caja), recibido = $('#inc-recibido');
  const pasosLi = $$('#inc-pasos li');
  const ULTIMO = 4;
  const NO_SE = 'No sé';
  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conMiles = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sinTildes = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');

  /* ---- Listas de ANS ---- */
  $$('select[data-catalogo]', form).forEach(sel => {
    const def = sel.dataset.default;
    CAT[sel.dataset.catalogo].forEach(v => {
      const texto = sel.dataset.uf !== undefined ? (Number(v) ? `UF ${conMiles(v)}` : 'No incluir') : String(v);
      sel.append(new Option(texto, String(v), String(v) === def, String(v) === def));
    });
    if (sel.dataset.nose !== undefined) sel.append(new Option(NO_SE, NO_SE));
  });
  $$('[data-casillas]', form).forEach(caja => {
    CAT[caja.dataset.casillas].forEach(v => {
      const l = document.createElement('label'), i = document.createElement('input'), t = document.createElement('span');
      l.className = 'inc-chk'; i.type = 'checkbox'; i.name = caja.dataset.name; i.value = v; t.textContent = v;
      l.append(i, t); caja.append(l);
    });
  });
  // Cada control anuncia su ayuda y su error.
  $$('.t-input-wrap', form).forEach((w, k) => {
    const err = $(':scope > .t-error-msg', w), ayuda = $(':scope > .pt-ayuda', w);
    err.id = `inc-err-${k}`; if (ayuda) ayuda.id = `inc-ayuda-${k}`;
    const c = w.tagName === 'FIELDSET' ? w : $('input, select, textarea', w);
    c.setAttribute('aria-describedby', [ayuda && ayuda.id, err.id].filter(Boolean).join(' '));
  });

  /* ---- Validación (la misma del servidor) ---- */
  const telValido = v => /^9\d{8}$/.test(v.replace(/\D/g, '').replace(/^56(?=\d{9}$)/, ''));
  const correoValido = v => /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i.test(v);
  const rutLimpio = v => v.replace(/[^0-9kK]/g, '').toUpperCase();
  const rutValido = v => {
    const c = rutLimpio(v);
    if (!/^\d{7,8}[0-9K]$/.test(c)) return false;
    let suma = 0, factor = 2;
    for (let i = c.length - 2; i >= 0; i--) { suma += Number(c[i]) * factor; factor = factor === 7 ? 2 : factor + 1; }
    const dv = 11 - (suma % 11);
    return c.slice(-1) === (dv === 11 ? '0' : dv === 10 ? 'K' : String(dv));
  };
  const rutConFormato = v => { const c = rutLimpio(v); return conMiles(c.slice(0, -1)) + '-' + c.slice(-1); };
  // «15.000» = 15000: en Chile el punto separa miles. Vacío = undefined; mal escrito = NaN.
  const entero = v => {
    const s = v.replace(/\s/g, '');
    if (!s) return undefined;
    if (!/^(\d{1,3}(\.\d{3})+|\d+)$/.test(s)) return NaN;
    const n = Number(s.replace(/\./g, ''));
    return n <= 100000000 ? n : NaN;
  };

  /* ---- Comuna y actividad: buscador de una sola elección ---- */
  function combo(input, { otra } = {}) {
    const lista = $('#' + input.id + '-lista');
    let todas = null, vistas = [], activa = -1;
    const exacta = v => (todas || []).find(o => sinTildes(o.valor) === sinTildes(v)) || (otra && sinTildes(v) === sinTildes(otra) ? { valor: otra } : null);
    const cerrar = () => { lista.hidden = true; activa = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const elegir = o => { input.value = o.valor; cerrar(); input.dispatchEvent(new Event('change', { bubbles: true })); };
    const resaltar = i => {
      activa = i;
      $$('[role="option"]', lista).forEach((li, n) => { li.classList.toggle('is-activa', n === i); li.setAttribute('aria-selected', String(n === i)); });
      const li = $$('[role="option"]', lista)[i];
      if (li) { input.setAttribute('aria-activedescendant', li.id); if (li.scrollIntoView) li.scrollIntoView({ block: 'nearest' }); }
    };
    const pintar = () => {
      const q = sinTildes(input.value);
      // Primero las que empiezan igual, después las que lo contienen y al final las que solo calzan por región.
      const rango = o => { const n = sinTildes(o.valor); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : o.busca.includes(q) ? 3 : 9; };
      vistas = (todas || []).map((o, i) => [q ? rango(o) : 0, i, o]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 12).map(x => x[2]);
      const nada = !vistas.length;
      if (otra) vistas.push({ valor: otra, otra: true });
      lista.replaceChildren(...vistas.map((o, i) => {
        const li = document.createElement('li');
        li.id = `${lista.id}-${i}`; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false');
        if (o.otra) li.className = 'inc-otra';
        li.textContent = o.valor;
        if (o.detalle) { const s = document.createElement('small'); s.textContent = o.detalle; li.append(s); }
        li.addEventListener('mousedown', e => { e.preventDefault(); elegir(o); });
        return li;
      }));
      if (nada) {
        const li = document.createElement('li');
        li.className = 'inc-vacio'; li.setAttribute('role', 'presentation'); li.textContent = todas ? 'Sin coincidencias' : 'Cargando la lista…';
        lista.prepend(li);
      }
      activa = -1; input.removeAttribute('aria-activedescendant');
      lista.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    input.addEventListener('focus', () => { if (!exacta(input.value)) pintar(); });
    input.addEventListener('click', () => { if (lista.hidden) pintar(); });
    input.addEventListener('input', pintar);
    input.addEventListener('blur', () => { cerrar(); const o = exacta(input.value); if (o) input.value = o.valor; });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (lista.hidden) pintar();
        resaltar(e.key === 'ArrowDown' ? Math.min(activa + 1, vistas.length - 1) : Math.max(activa - 1, 0));
      } else if (e.key === 'Enter' && !lista.hidden) {
        // Con la lista abierta Enter elige y no envía el formulario.
        e.preventDefault();
        const unica = vistas.filter(o => !o.otra);
        if (vistas[activa]) elegir(vistas[activa]); else if (unica.length === 1) elegir(unica[0]);
      } else if (e.key === 'Escape') cerrar();
    });
    return {
      cargar: opciones => { todas = opciones; if (document.activeElement === input && !lista.hidden) pintar(); },
      // Si la lista no cargó, se acepta lo escrito y decide el servidor.
      valida: v => (todas ? !!exacta(v) : !!v.trim()),
      esOtra: () => !!otra && sinTildes(input.value) === sinTildes(otra),
      region: () => { const o = exacta(input.value); return o && o.region; }
    };
  }
  const comuna = combo(el.comuna), actividad = combo(el.actividad, { otra: CAT.actividadOtra });
  const traer = (url, armar, c) => fetch(url).then(r => r.json()).then(l => c.cargar(l.map(armar))).catch(() => console.error('[incendio] No se pudo cargar', url));
  traer('/src/data/comunas.json', x => ({ valor: x.comuna, detalle: `${x.provincia}, ${x.region}`, region: x.region, busca: sinTildes(`${x.comuna} ${x.region}`) }), comuna);
  traer('/src/data/ans-pyme-actividades.json', x => ({ valor: x, busca: sinTildes(x) }), actividad);

  const valido = i => {
    const v = i.value.trim(), t = i.dataset.tipo;
    if (!v) return !i.required;
    if (i.type === 'email') return correoValido(v);
    if (t === 'tel') return telValido(v);
    if (t === 'rut') return rutValido(v);
    if (t === 'uf') return !Number.isNaN(entero(v));
    if (t === 'pisos') return /^[1-9]\d?$/.test(v);
    if (t === 'trabajadores') return /^\d{1,4}$/.test(v);
    if (i === el.comuna) return comuna.valida(v);
    if (i === el.actividad) return actividad.valida(v);
    return true;
  };
  const visibleDe = i => (i.tagName === 'SELECT' && i.nextElementSibling && i.nextElementSibling.classList.contains('sel-btn') ? i.nextElementSibling : i);
  const marcar = (i, msg) => {
    const w = i.closest('.t-input-wrap'), plegado = i.closest('details');
    if (plegado) plegado.open = true;
    w.classList.add('is-error');
    if (i !== w) i.setAttribute('aria-invalid', 'true');
    $(':scope > .t-error-msg', w).textContent = msg || (i !== w && !i.value.trim() && i.dataset.vacio) || i.dataset.msg || 'Revisa este campo.';
    if (i !== w) { const v = visibleDe(i); v.classList.remove('is-shaking'); void v.offsetWidth; v.classList.add('is-shaking'); }
  };
  const limpiar = i => {
    const w = i.closest('.t-input-wrap'); if (!w) return;
    w.classList.remove('is-error'); i.removeAttribute('aria-invalid');
    $(':scope > .t-error-msg', w).textContent = '';
  };
  const CAMPOS = 'input:not([type="radio"]):not([type="checkbox"]):not([name="sitio_web"]), select, textarea';
  $$(CAMPOS, form).forEach(i => {
    ['input', 'change'].forEach(ev => i.addEventListener(ev, () => valido(i) && limpiar(i)));
    i.addEventListener('blur', () => {
      if (!i.value.trim()) return;
      if (!valido(i)) { marcar(i); return; }
      if (i.dataset.tipo === 'rut') i.value = rutConFormato(i.value);
      if (i.dataset.tipo === 'uf') i.value = conMiles(entero(i.value));
    });
  });

  /* ---- Campos que aparecen según la respuesta ---- */
  const BIENES = ['m_edificio', 'm_contenido', 'm_mercaderias', 'm_electronicos', 'm_maquinaria'];
  const mostrar = () => {
    $('#w-act-otra').hidden = !actividad.esOtra();
    $('#w-siniestros').hidden = el.siniestros.value !== 'Sí';
    $$('[data-persona]', form).forEach(w => { w.hidden = w.dataset.persona !== el.tipo_persona.value; });
    if (el.montos_nose.checked) limpiar($('#g-montos'));
  };
  form.addEventListener('change', e => {
    if (e.target.type === 'radio') limpiar(e.target.closest('fieldset'));
    if (BIENES.includes(e.target.name)) limpiar($('#g-montos'));
    mostrar(); guardar();
  });

  /* ---- Estado: qué paso, qué se guardó. Sobrevive a una recarga; el RUT no se guarda. ---- */
  const LLAVE = 'mercurial_incendio', VIGENCIA = 24 * 60 * 60 * 1000;
  const NO_GUARDAR = new Set(['rut', 'sitio_web']);
  const idNuevo = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  let est = { id: idNuevo(), paso: 1, enviado: {}, medido: false };
  let guardarOn = true;
  function guardar() {
    if (!guardarOn) return;
    const valores = {};
    [...el].forEach(c => {
      if (!c.name || NO_GUARDAR.has(c.name)) return;
      if (c.type === 'radio') { if (c.checked) valores[c.name] = c.value; }
      else if (c.type === 'checkbox') { if (c.checked) (valores[c.name] = valores[c.name] || []).push(c.value); }
      else if (c.value !== '') valores[c.name] = c.value;
    });
    try { sessionStorage.setItem(LLAVE, JSON.stringify({ ...est, t: Date.now(), valores })); } catch (e) { /* sin almacenamiento: funciona igual */ }
  }
  function restaurar() {
    let g = null;
    try { g = JSON.parse(sessionStorage.getItem(LLAVE)); } catch (e) { /* nada guardado */ }
    if (!g || !g.id || !g.valores || Date.now() - g.t > VIGENCIA) return;
    const { valores, t, ...resto } = g;
    est = { ...est, ...resto };
    [...el].forEach(c => {
      const v = valores[c.name];
      if (!c.name || NO_GUARDAR.has(c.name)) return;
      if (c.type === 'radio') c.checked = v === undefined ? c.defaultChecked : c.value === v;
      else if (c.type === 'checkbox') c.checked = Array.isArray(v) && v.includes(c.value);
      else if (v !== undefined) c.value = v;
    });
    // Un valor de un paso que ya no existe en las listas deja el select vacío: se vuelve a pedir.
  }
  form.addEventListener('input', guardar);

  /* ---- Datos que se envían ---- */
  const v = n => el[n].value.trim();
  const opc = n => v(n) || undefined;
  const cercania = n => (el[n].value === NO_SE ? NO_SE : el[n].value === 'Sí');
  const marcadas = n => $$(`input[name="${n}"]:checked`, form).map(i => i.value);
  const PARTES = {
    1: () => ({
      contact: { name: v('nombre'), email: v('correo'), phone: v('telefono') },
      holder: el.tipo_persona.value === 'natural'
        ? { personType: 'natural', rut: rutConFormato(v('rut')), firstName: v('p_nombres'), lastName: v('p_apellido1'), secondLastName: opc('p_apellido2') }
        : { personType: 'juridica', rut: rutConFormato(v('rut')), businessName: v('razon_social') }
    }),
    2: () => ({
      location: { locationType: v('tipo_ubicacion'), address: v('direccion'), unit: opc('unidad'), comuna: v('comuna'), region: comuna.region() || undefined },
      building: {
        wallMaterial: v('muro'), roofMaterial: v('techo'), buildingAge: v('antiguedad'), floors: Number(v('pisos')),
        activity: v('actividad'), activityOther: actividad.esOtra() ? v('actividad_otra') : undefined,
        nearSea: cercania('cerca_mar'), nearRiver: cercania('cerca_rio')
      }
    }),
    3: () => ({
      amounts: {
        building: entero(v('m_edificio')), contents: entero(v('m_contenido')), goods: entero(v('m_mercaderias')),
        electronics: entero(v('m_electronicos')), machinery: entero(v('m_maquinaria')), unknown: el.montos_nose.checked || undefined,
        liability: Number(v('m_rc')), glass: Number(v('m_cristales')), accidentalDeath: Number(v('m_accidentes')),
        workers: v('trabajadores') ? Number(v('trabajadores')) : undefined
      }
    }),
    4: () => {
      const interesa = n => (el[n].checked ? 'SI' : 'NO');
      return {
        claims: { last5Years: el.siniestros.value, detail: el.siniestros.value === 'Sí' ? v('siniestros_detalle') : undefined },
        security: { fire: marcadas('seg_incendio'), theft: marcadas('seg_robo') },
        extras: {
          cashInSafe: Number(v('x_dinero')), valuesTransit: Number(v('x_remesa')), politicalRisks: interesa('x_politicos'),
          indemnityPeriod: v('x_periodo'), businessInterruptionAnnual: entero(v('x_pxp')), foodLiability: interesa('x_alimentos'),
          machineryBreakdown: interesa('x_averia'), terrorism: interesa('x_terrorismo'), tenantImprovements: entero(v('x_mejoras'))
        },
        comments: opc('comentarios')
      };
    }
  };
  const origen = () => ({
    sitio_web: el.sitio_web.value,
    tracking: { pageUrl: location.origin + location.pathname, metaConsent: !!(window.mercurialConsent && window.mercurialConsent.aceptado()) },
    atribucion: window.mercurialAtribucion ? window.mercurialAtribucion.paraEnvio() : undefined
  });
  async function mandar(url, cuerpo, plazo) {
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), plazo);
    try {
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': est.id }, body: JSON.stringify(cuerpo), signal: corte.signal });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok && j.success === true, guardado: j.guardado === true, mensaje: j.message || '', campos: Array.isArray(j.fields) ? j.fields : [] };
    } catch (e) {
      return { ok: false, guardado: false, mensaje: e.name === 'AbortError' ? 'No pudimos confirmar el envío.' : '', campos: [] };
    } finally { clearTimeout(reloj); }
  }

  /* ---- Medición ---- */
  const empujar = o => { window.dataLayer = window.dataLayer || []; window.dataLayer.push(o); };
  const medir = () => {
    if (est.medido) return;
    est.medido = true;
    empujar({ event: 'cotizacion_pyme_submit', form_cluster: 'pyme', form_type: 'cotizacion', insurance_type: 'Incendio' });
    if (window.mercurialMeta) window.mercurialMeta.trackBrowser('Lead', { content_name: 'Seguro Incendio' }, est.id);
    if (window.mercurialOpenAI) window.mercurialOpenAI.lead(est.id);
  };

  /* ---- Guardado de los pasos 1 a 3 ----
     Van en fila (cada uno espera al anterior), porque los pasos 2 y 3 necesitan el lead que crea el 1. Un paso sin cambios no
     se manda de nuevo. Si uno falla se sigue adelante: el último paso manda todo. */
  let fila = Promise.resolve(), rutEnviado = '';
  const guardarPaso = n => {
    // La firma queda en sessionStorage: va sin el RUT, que se compara aparte y solo en memoria.
    const parte = PARTES[n](), rut = n === 1 ? parte.holder.rut : '';
    const firma = JSON.stringify(parte, (k, x) => (k === 'rut' ? undefined : x));
    if (est.enviado[n] === firma && (n !== 1 || rutEnviado === rut)) return Promise.resolve();
    const tarea = fila.then(async () => {
      const r = await mandar('/api/cotizaciones/incendio/paso', { paso: n, envio_id: est.id, ...PARTES[1](), ...parte, ...origen() }, 20000);
      if (!r.guardado) return;
      est.enviado[n] = firma;
      if (n === 1) { rutEnviado = rut; recibido.hidden = est.paso === 1; medir(); }
      guardar();
    });
    fila = tarea;
    return tarea;
  };
  const espera = ms => new Promise(ok => setTimeout(ok, ms));

  /* ---- Navegación ---- */
  const revisar = n => {
    const paso = $(`.pt-paso[data-paso="${n}"]`, form);
    const malos = $$(CAMPOS, paso).filter(i => !i.closest('[hidden]') && !valido(i));
    malos.forEach(i => marcar(i));
    const exigir = (id, ok, msg) => { if (!ok) { const w = $(id); marcar(w, msg); malos.push(w); } };
    if (n === 2) {
      exigir('#g-mar', el.cerca_mar.value, 'Elige una opción.');
      exigir('#g-rio', el.cerca_rio.value, 'Elige una opción.');
    }
    if (n === 3 && !malos.length) exigir('#g-montos', el.montos_nose.checked || BIENES.some(b => entero(v(b)) > 0), 'Escribe al menos un monto, o marca que necesitas ayuda.');
    if (n === 4) exigir('#g-siniestros', el.siniestros.value, 'Elige una opción.');
    if (malos.length) enfocarError(malos);
    return !malos.length;
  };
  const enfocarError = malos => {
    const primero = malos.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
    (/^(INPUT|SELECT|TEXTAREA)$/.test(primero.tagName) ? visibleDe(primero) : $('input', primero)).focus();
    estado.textContent = 'Revisa los campos marcados.';
  };
  const ir = (n, enfocar = true) => {
    est.paso = n;
    $$('.pt-paso', form).forEach(p => { p.hidden = p.dataset.paso !== String(n); });
    pasosLi.forEach((li, i) => {
      if (i === n - 1) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      li.classList.toggle('hecho', i < n - 1);
    });
    volver.hidden = n === 1;
    etiqueta.textContent = n === ULTIMO ? 'Enviar y cotizar' : 'Continuar';
    $$('[data-solo-paso]', form).forEach(p => { p.hidden = p.dataset.soloPaso !== String(n); });
    recibido.hidden = n === 1 || !est.enviado[1];
    aviso.hidden = true;
    guardar();
    if (!enfocar) return;
    if (caja.getBoundingClientRect().top < 0) $('#cotizar').scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    $(`.pt-paso[data-paso="${n}"] .pt-tit`, form).focus({ preventScroll: true });
    estado.textContent = `Paso ${n} de ${ULTIMO}.`;
  };
  volver.addEventListener('click', () => ir(est.paso - 1));

  const ocupado = (si, texto) => { enviar.disabled = si; volver.disabled = si; if (texto) etiqueta.textContent = texto; };
  // Campo del servidor → control de la página, para marcarlo y volver a su paso.
  const CONTROL = {
    'contact.name': 'nombre', 'contact.email': 'correo', 'contact.phone': 'telefono', 'location.locationType': 'tipo_ubicacion',
    'location.address': 'direccion', 'location.unit': 'unidad', 'location.comuna': 'comuna', 'building.wallMaterial': 'muro', 'building.roofMaterial': 'techo',
    'building.buildingAge': 'antiguedad', 'building.floors': 'pisos', 'building.activity': 'actividad', 'building.activityOther': 'actividad_otra',
    'amounts.building': 'm_edificio', 'amounts.contents': 'm_contenido', 'amounts.goods': 'm_mercaderias', 'amounts.electronics': 'm_electronicos',
    'amounts.machinery': 'm_maquinaria', 'amounts.workers': 'trabajadores', 'holder.rut': 'rut', 'holder.businessName': 'razon_social',
    'holder.firstName': 'p_nombres', 'holder.lastName': 'p_apellido1', 'claims.detail': 'siniestros_detalle', comments: 'comentarios'
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const n = est.paso;
    if (enviar.disabled || !revisar(n)) return;
    aviso.hidden = true;

    if (n < ULTIMO) {
      const tarea = guardarPaso(n);
      // El paso 1 espera un momento para poder decir «ya recibimos tus datos»; si la red va lenta, no retiene a nadie.
      if (n === 1) { ocupado(true, 'Guardando…'); await Promise.race([tarea, espera(4000)]); ocupado(false); }
      empujar({ event: 'incendio_paso', paso: n });
      ir(n + 1);
      return;
    }

    ocupado(true, 'Enviando…'); estado.textContent = 'Enviando.';
    await fila;
    const r = await mandar('/api/cotizaciones/pyme', { product: 'pyme', ...PARTES[1](), ...PARTES[2](), ...PARTES[3](), ...PARTES[4](), ...origen() }, 25000);
    ocupado(false, 'Enviar y cotizar'); estado.textContent = '';
    if (!r.ok) {
      const malos = r.campos.map(c => el[CONTROL[c]]).filter(Boolean);
      if (malos.length) {
        const paso = Math.min(...malos.map(i => Number(i.closest('.pt-paso').dataset.paso)));
        if (paso !== n) ir(paso, false);
        malos.forEach(i => marcar(i));
        enfocarError(malos.filter(i => Number(i.closest('.pt-paso').dataset.paso) === paso));
      }
      $('.aviso-txt', aviso).textContent = r.mensaje || 'No pudimos enviar tus datos.';
      aviso.hidden = false;
      if (!malos.length) aviso.focus();
      return;
    }
    medir();
    empujar({ event: 'incendio_completo' });
    guardarOn = false;
    try { sessionStorage.removeItem(LLAVE); } catch (err) { /* nada que borrar */ }
    form.hidden = true; recibido.hidden = true; $('#inc-pasos').hidden = true; exito.hidden = false;
    const check = $('.t-success-check', exito); if (check) check.dataset.state = 'in';
    if (caja.getBoundingClientRect().top < 0) $('#cotizar').scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    $('h3', exito).focus({ preventScroll: true });
  });

  restaurar();
  // El RUT se pide en el paso 1 y no queda guardado: tras recargar se parte de ahí, con el resto ya escrito.
  if (!v('rut')) est.paso = 1;
  mostrar();
  ir(est.paso, false);
})();
