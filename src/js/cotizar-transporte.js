/**
 * Cotizador de transporte con stepper (/cotizar-transporte, 16-12-2026). Un formulario, cuatro ramas:
 *   anual        póliza anual terrestre (responsabilidad máxima): tipo → carga → camiones → contratante
 *   viaje        un viaje o envío puntual en Chile:                tipo → carga → viaje → contratante
 *   importacion  carga de importación:                             tipo → mercadería → embarque → contratante
 *   exportacion  igual, con país de destino e Incoterm
 *   contacto     salida corta «prefiero que me escriban» (revisión UX, 16-12-2026): tipo → razón social, RUT y celular
 * → POST /api/contacto con tipo «carga» y ref POLIZA-ANUAL | VIAJE-ESPECIFICO | IMPORTACION | EXPORTACION | TRANSPORTE-CONTACTO
 * (server.js valida con transporte-terrestre.js y transporte-cotizar.js, manda al motor de leads con respaldo por
 * correo y Telegram). Solo la póliza anual responde una clasificación (en línea / suscripción).
 *
 * Preselección: ?tipo=anual|viaje|importacion|exportacion|contacto abre directo el paso 2 (Volver o «Cambiar» llevan a
 * elegir otro tipo); ?tipo=comex muestra solo Importación / Exportación (y «No estoy seguro»). Sin ?tipo, una
 * utm_campaign/utm_content/utm_term que lo sugiera solo marca la tarjeta.
 *
 * Único formulario de carga desde el 21-12-2026: /seguros/transporte/certificado redirige aquí (server.js). Con un solo
 * viaje o embarque el correo es opcional (el servidor usa la misma regla: transporte-cotizar.js, unSoloEnvio).
 *
 * «¿Qué transportas?» y «Embalaje» usan el buscador con selector múltiple de src/js/buscador.js (16-12-2026): mismo
 * payload que con los chips (materias = lista, materia_otra = texto libre); embalaje viaja como texto con los elegidos
 * separados por «, » y el libre como «Otro: …». La póliza anual ya no pregunta «Máximo por viaje»: monto_viaje_uf es
 * la mayor «Carga máxima por camión» de las unidades (un viaje = un camión).
 *
 * Se carga ANTES de sitio.js (y después de buscador.js): arma las filas de camiones desde <template id="tpl-unidad">
 * para que sitio.js les ponga el desplegable del sitio. El form no lleva data-envio (sitio.js no lo maneja). Medición: dataLayer
 * «formulario_enviado» con form_tipo «carga» e insurance_type = ref de la rama, Lead de Meta y lead_created de OpenAI
 * con el id de envío.
 */
(() => {
  const form = document.getElementById('form-transporte');
  if (!form) return;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const caja = form.parentElement;
  const stepper = $('#ct-pasos', caja);
  const enviar = $('button[type="submit"]', form);
  const etiqueta = $('.letra', enviar);
  const volver = $('.pt-volver', form);
  const aviso = $('.aviso', form);
  const estado = $('.estado', caja);
  const exito = $('.exito', caja);
  const MAX = 6;
  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const RAMAS = {
    anual: { ref: 'POLIZA-ANUAL', pasos: ['tipo', 'carga', 'camiones', 'contratante'], nacional: true },
    viaje: { ref: 'VIAJE-ESPECIFICO', pasos: ['tipo', 'carga', 'viaje', 'contratante'], nacional: true },
    importacion: { ref: 'IMPORTACION', pasos: ['tipo', 'carga', 'embarque', 'contratante'], nacional: false },
    exportacion: { ref: 'EXPORTACION', pasos: ['tipo', 'carga', 'embarque', 'contratante'], nacional: false },
    contacto: { ref: 'TRANSPORTE-CONTACTO', pasos: ['tipo', 'contacto'], nacional: true }
  };
  const ROTULOS = { tipo: 'Tipo', camiones: 'Camiones', viaje: 'Viaje', embarque: 'Embarque', contratante: 'Tus datos', contacto: 'Tus datos' };
  // Rama elegida, visible arriba del paso («Cotizando: Importación · Cambiar») y en el subtítulo de la página.
  const NOMBRES = { anual: 'Póliza anual terrestre', viaje: 'Un viaje en Chile', importacion: 'Importación',
    exportacion: 'Exportación', contacto: 'Que te escribamos' };
  const SUBS = {
    anual: 'Cotiza tu póliza anual de transporte terrestre en 4 pasos. Te respondemos por WhatsApp.',
    viaje: 'Cotiza el seguro de tu viaje en 4 pasos. Te respondemos por WhatsApp.',
    importacion: 'Cotiza el seguro de tu importación en 4 pasos. Te respondemos por WhatsApp.',
    exportacion: 'Cotiza el seguro de tu exportación en 4 pasos. Te respondemos por WhatsApp.',
    contacto: 'Déjanos tus datos y te ayudamos a elegir el seguro.',
    comex: '¿Importas o exportas? Elige y cotiza en 4 pasos. Te respondemos por WhatsApp.'
  };
  const rotulo = (id, r) => (id === 'carga' ? (r && !RAMAS[r].nacional ? 'Mercadería' : 'Carga') : ROTULOS[id]);
  const pasoEl = id => $(`.pt-paso[data-paso="${id}"]`, form);
  let rama = '';
  let pasos = ['tipo', 'carga', '', 'contratante'];
  let actual = 0;

  /* ---- Filas de camiones (6 armadas de una vez; se muestran a pedido) ---- */
  const cont = $('#unidades', form);
  const tpl = $('#tpl-unidad');
  for (let i = 0; i < MAX; i++) {
    const fila = tpl.content.firstElementChild.cloneNode(true);
    fila.dataset.i = i;
    fila.hidden = i > 0;
    $('.pt-u-n', fila).textContent = i + 1;
    $$('.campo', fila).forEach(c => {
      const ctl = $('input, select', c);
      ctl.id = `${ctl.name}_${i}`;
      ctl.name = `${ctl.name}_${i}`;
      $('label', c).htmlFor = ctl.id;
    });
    $('.pt-quitar', fila).setAttribute('aria-label', `Quitar unidad ${i + 1}`);
    cont.append(fila);
  }
  const filas = $$('.pt-unidad', cont);
  const visibles = () => filas.filter(f => !f.hidden);
  // «Máximo por viaje» ya no se pregunta: es la mayor carga máxima por camión (un viaje = un camión).
  const maxCamion = () => Math.max(0, ...visibles().map(f => Number($('select[name^="u_monto"]', f).value) || 0));
  const agregar = $('#agregar-unidad', form);
  const ctlFila = f => $$('input, select', f);
  const pintarFilas = () => {
    const n = visibles().length;
    filas.forEach(f => { $('.pt-quitar', f).hidden = n < 2; });
    agregar.hidden = n >= MAX;
  };
  agregar.addEventListener('click', () => {
    const f = filas.find(x => x.hidden);
    if (!f) return;
    f.hidden = false;
    pintarFilas();
    const primero = ctlFila(f)[0];
    (primero.nextElementSibling && primero.nextElementSibling.classList.contains('sel-btn') ? primero.nextElementSibling : primero).focus();
  });
  // Quitar una fila: las siguientes suben un lugar y se esconde la última (los ids y nombres no cambian).
  cont.addEventListener('click', e => {
    const b = e.target.closest('.pt-quitar');
    if (!b) return;
    const vis = visibles();
    const desde = vis.indexOf(b.closest('.pt-unidad'));
    for (let i = desde; i < vis.length; i++) {
      const sig = vis[i + 1];
      ctlFila(vis[i]).forEach((c, k) => {
        c.value = sig ? ctlFila(sig)[k].value : (c.name.startsWith('u_cantidad') ? '1' : '');
        limpiar(c);
        if (c.tagName === 'SELECT') c.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    vis[vis.length - 1].hidden = true;
    pintarFilas();
    agregar.focus();
  });
  pintarFilas();

  // Cada control anuncia su ayuda y su mensaje de error (aria-describedby); en los grupos, el fieldset.
  $$('.t-input-wrap', form).forEach((w, k) => {
    const err = $(':scope > .t-error-msg', w);
    if (!err) return;
    err.id = err.id || `ct-err-${k}`;
    const ayuda = $(':scope > .pt-ayuda', w);
    if (ayuda) ayuda.id = ayuda.id || `ct-ayuda-${k}`;
    const ctl = w.tagName === 'FIELDSET' ? w : $(':scope > input, :scope > select', w);
    if (ctl) ctl.setAttribute('aria-describedby', [ayuda && ayuda.id, err.id].filter(Boolean).join(' '));
    // Buscador: el campo de texto también anuncia el error del grupo.
    const combo = w.tagName === 'FIELDSET' && $('[role="combobox"]', w);
    if (combo) combo.setAttribute('aria-describedby', err.id);
  });

  /* ---- Validación ---- */
  const telValido = v => /^9\d{8}$/.test(v.replace(/\D/g, '').replace(/^56(?=\d{9}$)/, ''));
  const correoValido = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  const rutLimpio = v => v.replace(/[^0-9kK]/g, '').toUpperCase();
  const rutValido = v => {
    const c = rutLimpio(v);
    if (!/^\d{7,8}[0-9K]$/.test(c)) return false;
    let suma = 0, factor = 2;
    for (let i = c.length - 2; i >= 0; i--) { suma += Number(c[i]) * factor; factor = factor === 7 ? 2 : factor + 1; }
    const dv = 11 - (suma % 11);
    return c.slice(-1) === (dv === 11 ? '0' : dv === 10 ? 'K' : String(dv));
  };
  const rutConFormato = v => { const c = rutLimpio(v); return c.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + c.slice(-1); };
  // Enteros con o sin punto de miles: «15.000» = 15000 (misma regla que transporte-terrestre.js, uf()).
  const entero = v => { const s = v.trim().replace(/\s/g, ''); return /^\d{1,3}(\.\d{3})*$|^\d+$/.test(s) && Number(s.replace(/\./g, '')) > 0 ? Number(s.replace(/\./g, '')) : NaN; };
  const conMiles = n => n.toLocaleString('es-CL');
  const TOPES = { uf: 10000000, usd: 50000000, 'usd-anual': 1000000000 };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const masDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const hoy = new Date();
  $$('input[type="date"][data-dias]', form).forEach(f => { f.min = iso(hoy); f.max = iso(masDias(hoy, Number(f.dataset.dias))); });
  const inicio = $('#c-inicio', form);
  inicio.value = iso(hoy);
  const termino = $('#c-termino', form);
  const pintarTermino = () => {
    const [a, m, d] = inicio.value.split('-').map(Number);
    if (!a) { termino.textContent = ''; return; }
    const t = new Date(a, m - 1 + 12, d);
    termino.textContent = `Vigencia de 12 meses: hasta el ${String(t.getDate()).padStart(2, '0')}-${String(t.getMonth() + 1).padStart(2, '0')}-${t.getFullYear()}.`;
  };
  inicio.addEventListener('change', pintarTermino);
  pintarTermino();

  const valido = inp => {
    const v = inp.value.trim();
    if (!v) return !inp.required;
    const t = inp.dataset.tipo;
    if (inp.type === 'email') return correoValido(v);
    if (t === 'tel') return telValido(v);
    if (t === 'rut') return rutValido(v);
    if (TOPES[t]) return entero(v) <= TOPES[t];
    if (t === 'anio-u') { const n = Number(v); return /^\d{4}$/.test(v) && n >= 1950 && n <= new Date().getFullYear() + 1; }
    if (t === 'cantidad') return /^\d{1,2}$/.test(v) && Number(v) >= 1;
    if (inp.type === 'date') return v >= inp.min && v <= inp.max;
    if (inp.dataset.minimo) return v.length >= Number(inp.dataset.minimo);
    return true;
  };
  const sacudir = el => { el.classList.remove('is-shaking'); void el.offsetWidth; el.classList.add('is-shaking'); };
  const visibleDe = inp => (inp.tagName === 'SELECT' && inp.nextElementSibling && inp.nextElementSibling.classList.contains('sel-btn') ? inp.nextElementSibling : inp);
  function marcar(el, msg) {
    const c = el.closest('.t-input-wrap'); if (!c) return;
    const plegado = el.closest('details'); if (plegado) plegado.open = true;
    c.classList.add('is-error');
    if (el.setAttribute && el.tagName !== 'FIELDSET') el.setAttribute('aria-invalid', 'true');
    const combo = el.tagName === 'FIELDSET' && $('[role="combobox"]', el);
    if (combo) combo.setAttribute('aria-invalid', 'true');
    const vacio = el.tagName !== 'FIELDSET' && typeof el.value === 'string' && !el.value.trim() && el.dataset.vacio;
    $(':scope > .t-error-msg', c).textContent = msg || vacio || el.dataset.msg || 'Revisa este campo.';
    sacudir(el.tagName === 'FIELDSET' ? ($('.pt-lista, .opciones, .ct-ramas, .bs-campo', el) || el) : visibleDe(el));
  }
  function limpiar(el) {
    const c = el.closest('.t-input-wrap'); if (!c) return;
    c.classList.remove('is-error'); if (el.removeAttribute) el.removeAttribute('aria-invalid');
    const combo = el.tagName === 'FIELDSET' && $('[role="combobox"]', el);
    if (combo) combo.removeAttribute('aria-invalid');
    $(':scope > .t-error-msg', c).textContent = '';
  }
  const CAMPOS = 'input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]):not([name="sitio_web"]):not([role="combobox"]), select';
  const controles = paso => $$(CAMPOS, paso).filter(c => !c.closest('[hidden]'));
  // Todos los campos de texto y desplegables (también los de pasos y filas que aún están ocultos).
  $$(CAMPOS, form).forEach(i => {
    i.addEventListener('input', () => valido(i) && limpiar(i));
    i.addEventListener('change', () => valido(i) && limpiar(i));
    i.addEventListener('blur', () => {
      if (i.dataset.tipo === 'rut' && rutValido(i.value)) i.value = rutConFormato(i.value);
      if (TOPES[i.dataset.tipo] && valido(i) && i.value.trim()) i.value = conMiles(entero(i.value));
      if (i.value.trim() && !valido(i)) marcar(i);
    });
  });
  // Grupos de opciones: al elegir, se limpia el error.
  ['#g-rama', '#g-robo', '#g-medio', '#g-frecuencia', '#g-transbordo'].forEach(s => $(s, form).addEventListener('change', e => limpiar(e.currentTarget)));

  /* ---- Materias y embalaje: buscador con selector múltiple (src/js/buscador.js) ---- */
  const gMaterias = $('#g-materias', form);
  const bsMaterias = window.mercurialBuscador($('#bs-materias', form), { alCambiar: () => limpiar(gMaterias) });
  const bsEmbalaje = window.mercurialBuscador($('#bs-embalaje', form), { alCambiar: () => limpiar($('#g-embalaje', form)) });
  const hayMaterias = () => bsMaterias.valores().length > 0 || !!bsMaterias.libre();
  // Embalaje en el mismo campo de siempre: los elegidos separados por «, » y el libre como «Otro: …».
  const embalajeTxt = () => [...bsEmbalaje.valores(), ...(bsEmbalaje.libre() ? [`Otro: ${bsEmbalaje.libre()}`] : [])].join(', ');
  // Foco por error: en el buscador, sin abrir la lista (así se lee el mensaje).
  const enfocar = el => { const bs = el.closest && el.closest('.bs'); if (bs && bs.buscador) bs.buscador.enfocar(); else el.focus(); };
  const focoDe = el => (el.tagName === 'FIELDSET' || el.classList.contains('pt-paso') ? $('input, select', el) : visibleDe(el));

  /* ---- Rama elegida: pasos, campos y textos que cambian ---- */
  const pintarStepper = () => {
    stepper.replaceChildren(...pasos.map((id, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="n"></span><span class="t"></span>';
      li.firstChild.textContent = i + 1;
      li.lastChild.textContent = id ? rotulo(id, rama) : 'Detalle';
      if (i === actual) li.setAttribute('aria-current', 'step');
      li.classList.toggle('hecho', i < actual);
      return li;
    }));
    $$('.pt-paso', form).forEach(p => { const n = pasos.indexOf(p.dataset.paso); $('.pt-n', p).textContent = n >= 0 ? `Paso ${n + 1} de ${pasos.length}` : ''; });
  };
  const frecuencia = () => (form.elements.frecuencia.value || '');
  // Un solo viaje o embarque: correo opcional (si lo escriben, se valida igual). El RUT es obligatorio en todas las ramas
  // desde el 28-12-2026.
  const unSoloEnvio = () => rama === 'viaje' || (!!rama && !RAMAS[rama].nacional && frecuencia() === 'uno');
  const pintarOpcionales = () => {
    const opcional = unSoloEnvio();
    const i = $('#c-correo', form); i.required = !opcional; if (valido(i)) limpiar(i);
    $$('[data-opcional]', form).forEach(e => { e.hidden = !opcional; });
  };
  const pintarFrecuencia = () => {
    const f = frecuencia();
    $$('[data-frecuencia]', form).forEach(e => { e.hidden = e.dataset.frecuencia !== f; });
    $$('[data-uno]', form).forEach(e => { e.textContent = f === 'varios' ? e.dataset.varios : e.dataset.uno; });
    pintarOpcionales();
  };
  const elegida = $('#ct-elegida'), elegidaTxt = $('#ct-elegida-txt'), sub = $('#ct-sub');
  $('#g-frecuencia', form).addEventListener('change', pintarFrecuencia);
  // La salida corta tiene sus propios campos: al pasar de ella a otra rama, o al revés, lo ya escrito se copia para no
  // pedir dos veces razón social, RUT y celular.
  const traspasar = r => {
    if (!rama || rama === r || (rama !== 'contacto' && r !== 'contacto')) return;
    ['empresa', 'rut', 'telefono'].forEach(n => {
      const [de, a] = r === 'contacto' ? [n, `k_${n}`] : [`k_${n}`, n];
      const v = form.elements[de].value.trim(), destino = form.elements[a];
      if (v) { destino.value = v; if (valido(destino)) limpiar(destino); }
    });
  };
  const aplicarRama = r => {
    traspasar(r);
    rama = r;
    const cfg = RAMAS[r];
    pasos = cfg.pasos;
    form.elements.ref.value = cfg.ref;
    $$('[data-ramas]', form).forEach(e => { e.hidden = !e.dataset.ramas.split(' ').includes(r); });
    $$('[data-nacional]', form).forEach(e => { e.textContent = cfg.nacional ? e.dataset.nacional : e.dataset.internacional; });
    $$('[data-importacion]', form).forEach(e => { e.textContent = r === 'exportacion' ? e.dataset.exportacion : e.dataset.importacion; });
    bsMaterias.input.placeholder = cfg.nacional ? 'Busca o elige qué transportas' : 'Busca o elige la mercadería';
    $('#bs-materias', form).dataset.libre = cfg.nacional ? 'otra carga' : 'otra mercadería';
    elegidaTxt.textContent = NOMBRES[r];
    if (sub) sub.textContent = SUBS[r];
    pintarFrecuencia();
    pintarStepper();
  };
  $('#g-rama', form).addEventListener('change', e => { if (e.target.name === 'rama') aplicarRama(e.target.value); });

  // Tipo de persona: cambia los rótulos de RUT y nombre.
  // Persona natural: «Nombre completo» y sin «Nombre de contacto» (se copia del nombre completo al enviar).
  const natural = () => form.elements.tipo_persona.value === 'natural';
  const pintarPersona = () => {
    const t = (form.elements.tipo_persona.value || 'juridica');
    $$('[data-juridica]', form).forEach(l => { l.textContent = l.dataset[t]; });
    $('#c-empresa', form).autocomplete = t === 'juridica' ? 'organization' : 'name';
    $('#w-nombre', form).hidden = t === 'natural';
    if (t === 'natural') limpiar($('#c-nombre', form));
  };
  $('#g-persona', form).addEventListener('change', pintarPersona);
  pintarPersona();

  const revisarPaso = id => {
    const paso = pasoEl(id);
    const malos = controles(paso).filter(i => !i.disabled && !valido(i));
    malos.forEach(i => marcar(i));
    const grupos = [];
    const exigir = (sel, ok, msg) => { const g = $(sel, form); if (!ok) { marcar(g, msg); grupos.push(g); } };
    if (id === 'tipo') exigir('#g-rama', !!rama, 'Elige el tipo de seguro de transporte.');
    if (id === 'carga') {
      exigir('#g-materias', hayMaterias(), RAMAS[rama].nacional ? 'Elige al menos una carga, o escribe cuál es.' : 'Elige al menos una mercadería, o escribe cuál es.');
      if (RAMAS[rama].nacional) exigir('#g-robo', form.elements.robo.value, 'Elige si necesitas cobertura de robo.');
    }
    if (id === 'camiones') {
      const anual = $('#c-anual', form), maximo = maxCamion();
      if (maximo && valido(anual) && entero(anual.value) < maximo) {
        marcar(anual, `El total en el año no puede ser menor que la carga máxima de un camión (UF ${conMiles(maximo)}).`); malos.push(anual);
      }
    }
    if (id === 'embarque') {
      exigir('#g-medio', form.elements.medio.value, 'Elige el medio de transporte.');
      exigir('#g-frecuencia', frecuencia(), 'Elige si es un embarque o varios al año.');
      const valor = $('#c-valor', form), anual = $('#c-valor-anual', form);
      if (frecuencia() === 'varios' && valido(valor) && valido(anual) && entero(anual.value) < entero(valor.value)) {
        marcar(anual, 'El valor anual no puede ser menor que el valor por embarque.'); malos.push(anual);
      }
    }
    const primero = [...grupos, ...malos].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
    if (primero) {
      enfocar(focoDe(primero));
      if (estado) estado.textContent = 'Revisa los campos marcados.';
    }
    return !primero;
  };

  /* ---- Navegación entre pasos (el estado se mantiene al volver) ---- */
  const ir = (n, enfocar = true) => {
    actual = n;
    const id = pasos[n];
    $$('.pt-paso', form).forEach(p => { p.hidden = p.dataset.paso !== id; });
    pintarStepper();
    volver.hidden = n === 0;
    $$('[data-solo-paso]', form).forEach(e => { e.hidden = !e.dataset.soloPaso.split(' ').includes(id); });
    etiqueta.textContent = n === pasos.length - 1 ? 'Cotizar' : 'Continuar';
    if (rama === 'contacto' && n === pasos.length - 1) etiqueta.textContent = 'Quiero que me contacten';
    elegida.hidden = n === 0 || !rama;
    corto.hidden = rama === 'contacto' && n > 0 || n === pasos.length - 1;
    if (aviso) aviso.hidden = true;
    if (!enfocar) return;
    const tit = $('.pt-tit', pasoEl(id));
    const arriba = caja.getBoundingClientRect().top;
    if (arriba < 0 || arriba > innerHeight * 0.4) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    tit.focus({ preventScroll: true });
    if (estado) estado.textContent = `Paso ${n + 1} de ${pasos.length}.`;
  };
  volver.addEventListener('click', () => ir(actual - 1));
  $('#ct-cambiar').addEventListener('click', () => ir(0));

  // Salida corta: desde cualquier paso, «Deja tus datos» (lo ya escrito se aprovecha).
  const corto = $('#ct-corto', form);
  const elegirRama = r => { $(`input[name="rama"][value="${r}"]`, form).checked = true; aplicarRama(r); limpiar($('#g-rama', form)); };
  $('#ct-corto-btn', form).addEventListener('click', () => {
    elegirRama('contacto');
    ir(1);
  });
  // ?tipo=comex: solo Importación / Exportación (y «No estoy seguro»); un botón muestra los demás.
  const verTodos = $('#ct-ver-todos', form);
  const soloComex = on => {
    ['anual', 'viaje'].forEach(r => { $(`input[name="rama"][value="${r}"]`, form).closest('.ct-rama').hidden = on; });
    verTodos.hidden = !on;
  };
  verTodos.addEventListener('click', () => { soloComex(false); $('input[name="rama"]', form).focus(); });

  // Preselección: ?tipo= abre el paso 2; una UTM que sugiera la rama solo marca la tarjeta.
  const qs = new URLSearchParams(location.search);
  const ALIAS = { anual: 'anual', 'poliza-anual': 'anual', terrestre: 'anual', viaje: 'viaje', importacion: 'importacion', exportacion: 'exportacion', contacto: 'contacto' };
  const tipoQs = (qs.get('tipo') || '').toLowerCase().trim();
  const porTipo = ALIAS[tipoQs];
  if (tipoQs === 'comex') { soloComex(true); if (sub) sub.textContent = SUBS.comex; }
  const utm = ['utm_campaign', 'utm_content', 'utm_term'].map(k => qs.get(k) || '').join(' ').toLowerCase();
  const porUtm = tipoQs === 'comex' && !/export|import/.test(utm) ? '' : /export/.test(utm) ? 'exportacion' : /import/.test(utm) ? 'importacion'
    : /viaje|envio/.test(utm) ? 'viaje' : /anual|terrestre|poliza/.test(utm) ? 'anual' : '';
  const inicial = porTipo || porUtm;
  if (inicial) {
    $(`input[name="rama"][value="${inicial}"]`, form).checked = true;
    aplicarRama(inicial);
  }
  ir(porTipo ? 1 : 0, false);

  /* ---- Envío ---- */
  const atrib = window.mercurialAtribucion;
  const idEnvioNuevo = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
  const datosForm = () => {
    const el = form.elements;
    if (rama === 'contacto') return {
      tipo: 'carga', ref: RAMAS.contacto.ref, empresa: el.k_empresa.value.trim(), telefono: el.k_telefono.value.trim(),
      rut: rutValido(el.k_rut.value) ? rutConFormato(el.k_rut.value) : el.k_rut.value.trim(),
      necesidad: el.necesidad.value, sitio_web: el.sitio_web.value
    };
    const d = {
      tipo: 'carga',
      ref: RAMAS[rama].ref,
      materias: bsMaterias.valores(),
      materia_otra: bsMaterias.libre(),
      embalaje: embalajeTxt()
    };
    if (rama === 'anual') Object.assign(d, {
      robo: el.robo.value,
      coberturas: $$('input[name="coberturas"]:checked', form).map(c => c.value),
      unidades: visibles().map(f => {
        const i = f.dataset.i;
        return { tipo: el[`u_tipo_${i}`].value, marca: el[`u_marca_${i}`].value.trim(), anio: el[`u_anio_${i}`].value.trim(),
          cantidad: Number(el[`u_cantidad_${i}`].value.trim()), monto_uf: Number(el[`u_monto_${i}`].value) };
      }),
      monto_viaje_uf: maxCamion(),
      monto_anual_uf: entero(el.monto_anual_uf.value),
      vigencia_inicio: el.vigencia_inicio.value
    });
    if (rama === 'viaje') Object.assign(d, {
      robo: el.robo.value,
      origen_region: el.origen_region.value, origen_ciudad: el.origen_ciudad.value.trim(),
      destino_region: el.destino_region.value, destino_ciudad: el.destino_ciudad.value.trim(),
      fecha_viaje: el.fecha_viaje.value, vehiculo: el.vehiculo.value, monto_uf: entero(el.monto_uf.value)
    });
    if (!RAMAS[rama].nacional) {
      Object.assign(d, { medio: el.medio.value, pais: el.pais.value.trim(), valor_usd: entero(el.valor_usd.value), frecuencia: frecuencia() });
      if (rama === 'exportacion') d.incoterm = el.incoterm.value;
      if (d.frecuencia === 'uno') Object.assign(d, { fecha_embarque: el.fecha_embarque.value, transbordo: el.transbordo.value });
      else Object.assign(d, { embarques: el.embarques.value, valor_anual_usd: entero(el.valor_anual_usd.value) });
    }
    return Object.assign(d, {
      tipo_persona: el.tipo_persona.value,
      rut: rutValido(el.rut.value) ? rutConFormato(el.rut.value) : el.rut.value.trim(),
      empresa: el.empresa.value.trim(),
      nombre: (natural() ? el.empresa : el.nombre).value.trim(),
      correo: el.correo.value.trim(),
      telefono: el.telefono.value.trim(),
      asegura_hoy: el.asegura_hoy.value,
      sitio_web: el.sitio_web.value
    });
  };
  // Error del servidor en un campo: se marca y se vuelve al paso donde está.
  const GRUPOS = { materias: '#g-materias', materia_otra: '#g-materias', embalaje: '#g-embalaje', robo: '#g-robo', tipo_persona: '#g-persona', medio: '#g-medio', frecuencia: '#g-frecuencia', transbordo: '#g-transbordo', ref: '#g-rama' };
  const campoServidor = nombre => {
    if (rama === 'contacto' && ['empresa', 'rut', 'telefono'].includes(nombre)) return form.elements[`k_${nombre}`];
    if (nombre === 'nombre' && natural()) return form.elements.empresa;
    if (GRUPOS[nombre]) return $(GRUPOS[nombre], form);
    if (nombre === 'unidades' || nombre === 'monto_viaje_uf') return pasoEl('camiones');
    // u_tipo_1 = segunda fila VISIBLE (el servidor numera las unidades enviadas).
    const m = /^(u_[a-z]+)_(\d)$/.exec(nombre);
    if (m) { const f = visibles()[Number(m[2])]; return f && form.elements[`${m[1]}_${f.dataset.i}`]; }
    return form.elements[nombre] instanceof HTMLElement ? form.elements[nombre] : null;
  };

  // Si el envío falla, el WhatsApp del aviso lleva lo esencial para no escribir todo de nuevo (atribucion.js le suma la ref).
  const textoWhatsApp = d => {
    const partes = [`Hola Mercurial, quiero cotizar un seguro de transporte (${NOMBRES[rama].toLowerCase()})`];
    if (d.empresa) partes.push(`para ${d.empresa}`);
    const carga = [...(d.materias || []), d.materia_otra].filter(Boolean).join(', ');
    if (carga) partes.push(`Carga: ${carga}`);
    if (d.valor_usd) partes.push(`Valor: US$${conMiles(d.valor_usd)}`);
    if (d.monto_uf) partes.push(`Monto: UF ${conMiles(d.monto_uf)}`);
    if (d.monto_viaje_uf) partes.push(`Máximo por viaje: UF ${conMiles(d.monto_viaje_uf)}`);
    return partes.join('. ').replace(/\. para/, ' para') + '. El formulario no se pudo enviar.';
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (aviso) aviso.hidden = true;
    if (!revisarPaso(pasos[actual])) return;
    if (actual < pasos.length - 1) { ir(actual + 1); return; }

    // Ya se revisaron todos los pasos: se limpian los errores que el servidor marcó en un intento anterior.
    $$('.t-input-wrap.is-error', form).forEach(w => limpiar(w.tagName === 'FIELDSET' ? w : $(':scope > input, :scope > select', w) || w));
    const datos = datosForm();
    datos.pagina = location.origin + location.pathname;
    if (atrib) datos.atribucion = atrib.paraEnvio();
    if (!form.dataset.envioId) form.dataset.envioId = idEnvioNuevo();
    datos.envio_id = form.dataset.envioId;
    const idMeta = window.mercurialMeta && window.mercurialMeta.newEventId() ? datos.envio_id : undefined;
    if (idMeta) datos.meta_event_id = idMeta;
    enviar.disabled = true; volver.disabled = true; etiqueta.textContent = 'Enviando…';
    if (estado) estado.textContent = 'Enviando.';

    let ok = false, mensaje = '', campos = [], clasificacion = '';
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), 15000);
    try {
      const r = await fetch('/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos), signal: corte.signal });
      const j = await r.json().catch(() => ({}));
      ok = r.ok && j.success; mensaje = j.message || ''; campos = Array.isArray(j.fields) ? j.fields : []; clasificacion = j.clasificacion || '';
    } catch (err) {
      mensaje = err.name === 'AbortError' ? 'No pudimos confirmar el envío.' : '';
    } finally { clearTimeout(reloj); }
    enviar.disabled = false; volver.disabled = false;

    if (!ok) {
      etiqueta.textContent = rama === 'contacto' ? 'Quiero que me contacten' : 'Cotizar';
      const marcados = campos.map(campoServidor).filter(Boolean);
      const primero = marcados.find(el => el.closest('.pt-paso'));
      if (primero) {
        const n = pasos.indexOf(primero.closest('.pt-paso').dataset.paso);
        if (n >= 0 && n !== actual) ir(n, false);
        marcados.forEach(el => { if (el.closest('.t-input-wrap')) marcar(el); });
      }
      if (aviso) {
        $('.aviso-txt', aviso).textContent = mensaje || 'No pudimos enviar tus datos.';
        $('.aviso-wa', aviso).href = `https://wa.me/56934364934?text=${encodeURIComponent(textoWhatsApp(datos))}`;
        aviso.hidden = false;
      }
      if (primero) enfocar(focoDe(primero));
      else if (aviso) aviso.focus();
      if (estado) estado.textContent = '';
      return;
    }

    // Medición: los nombres de siempre (formulario de carga), con la ref de la rama como insurance_type.
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: 'formulario_enviado',
      form_tipo: 'carga', form_seguro: '',
      form_type: 'carga',
      insurance_type: datos.ref,
      submission_method: 'formulario', has_company: !!datos.empresa, has_message: false
    });
    if (idMeta) window.mercurialMeta.trackBrowser('Lead', { content_name: 'Seguro de Carga' }, idMeta);
    if (window.mercurialOpenAI) window.mercurialOpenAI.lead(datos.envio_id);
    delete form.dataset.envioId;
    if (estado) estado.textContent = '';

    const txt = $('.pt-exito-txt', exito);
    txt.textContent = rama === 'contacto' ? txt.dataset.contacto : rama !== 'anual' ? txt.dataset.otro
      : clasificacion === 'online' ? txt.dataset.online : txt.dataset.suscripcion;
    const num = $('.pt-exito-num', exito), digitos = datos.telefono.replace(/\D/g, '');
    num.textContent = digitos.length >= 4 ? `Te escribiremos al celular terminado en ${digitos.slice(-4)}.` : '';
    num.hidden = !num.textContent;
    exito.dataset.clasificacion = rama === 'anual' ? (clasificacion || 'suscripcion') : '';
    form.hidden = true;
    stepper.hidden = true;
    exito.hidden = false;
    const check = $('.t-success-check', exito); if (check) check.dataset.state = 'in';
    if (caja.getBoundingClientRect().top < 0) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    $('h3', exito).focus({ preventScroll: true });
  });
})();
