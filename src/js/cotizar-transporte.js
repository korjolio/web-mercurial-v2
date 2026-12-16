/**
 * Cotizador de transporte con stepper (/cotizar-transporte, 16-12-2026). Un formulario, cuatro ramas:
 *   anual        póliza anual terrestre (responsabilidad máxima): tipo → carga → camiones → contratante
 *   viaje        un viaje o envío puntual en Chile:                tipo → carga → viaje → contratante
 *   importacion  carga de importación:                             tipo → mercadería → embarque → contratante
 *   exportacion  igual, con país de destino e Incoterm
 * → POST /api/contacto con tipo «carga» y ref POLIZA-ANUAL | VIAJE-ESPECIFICO | IMPORTACION | EXPORTACION
 * (server.js valida con transporte-terrestre.js y transporte-cotizar.js, manda al motor de leads con respaldo por
 * correo y Telegram). Solo la póliza anual responde una clasificación (en línea / suscripción).
 *
 * Preselección: ?tipo=anual|viaje|importacion|exportacion abre directo el paso 2 (Volver lleva a elegir otro tipo);
 * sin ?tipo, una utm_campaign/utm_content/utm_term que lo sugiera solo marca la tarjeta.
 *
 * Se carga ANTES de sitio.js: arma las filas de camiones desde <template id="tpl-unidad"> para que sitio.js les ponga
 * el desplegable del sitio. El form no lleva data-envio (sitio.js no lo maneja). Medición: dataLayer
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
    exportacion: { ref: 'EXPORTACION', pasos: ['tipo', 'carga', 'embarque', 'contratante'], nacional: false }
  };
  const ROTULOS = { tipo: 'Tipo', camiones: 'Camiones', viaje: 'Viaje', embarque: 'Embarque', contratante: 'Contratante' };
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
    $('.t-error-msg', c).textContent = msg || el.dataset.msg || 'Revisa este campo.';
    sacudir(el.tagName === 'FIELDSET' ? ($('.pt-lista, .opciones, .ct-ramas', el) || el) : visibleDe(el));
  }
  function limpiar(el) {
    const c = el.closest('.t-input-wrap'); if (!c) return;
    c.classList.remove('is-error'); if (el.removeAttribute) el.removeAttribute('aria-invalid');
    $('.t-error-msg', c).textContent = '';
  }
  const CAMPOS = 'input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]):not([name="sitio_web"]), select';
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
  ['#g-rama', '#g-materias', '#g-robo', '#g-medio', '#g-frecuencia'].forEach(s => $(s, form).addEventListener('change', e => limpiar(e.currentTarget)));

  /* ---- Materias: 8 comunes a la vista; «Ver más tipos de carga» despliega el resto y «Otra» ---- */
  const verMas = $('#ver-mas', form), masMaterias = $('#mas-materias', form), verTxt = $('.pt-ver-txt', verMas);
  const pintarVerMas = () => {
    const abierto = !masMaterias.hidden;
    const ocultas = $$('input:checked', masMaterias).length;
    verMas.setAttribute('aria-expanded', String(abierto));
    verTxt.textContent = abierto ? 'Ver menos tipos de carga' : `Ver más tipos de carga${ocultas ? ` (${ocultas} elegida${ocultas > 1 ? 's' : ''})` : ''}`;
  };
  const abrirMas = abrir => { masMaterias.hidden = !abrir; pintarVerMas(); };
  verMas.addEventListener('click', () => abrirMas(masMaterias.hidden));
  pintarVerMas();
  const otra = $('#c-otra', form), wOtra = $('#w-otra', form), txtOtra = $('#c-materia-otra', form);
  const gMaterias = $('#g-materias', form);
  const pintarOtra = () => { wOtra.hidden = !otra.checked; txtOtra.required = otra.checked; if (!otra.checked) limpiar(txtOtra); };
  otra.addEventListener('change', () => { pintarOtra(); if (otra.checked) txtOtra.focus(); });
  pintarOtra();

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
  const pintarFrecuencia = () => {
    const f = frecuencia();
    $$('[data-frecuencia]', form).forEach(e => { e.hidden = e.dataset.frecuencia !== f; });
    $$('[data-uno]', form).forEach(e => { e.textContent = f === 'varios' ? e.dataset.varios : e.dataset.uno; });
  };
  $('#g-frecuencia', form).addEventListener('change', pintarFrecuencia);
  const aplicarRama = r => {
    rama = r;
    const cfg = RAMAS[r];
    pasos = cfg.pasos;
    form.elements.ref.value = cfg.ref;
    $$('[data-ramas]', form).forEach(e => { e.hidden = !e.dataset.ramas.split(' ').includes(r); });
    $$('[data-nacional]', form).forEach(e => { e.textContent = cfg.nacional ? e.dataset.nacional : e.dataset.internacional; });
    $$('[data-importacion]', form).forEach(e => { e.textContent = r === 'exportacion' ? e.dataset.exportacion : e.dataset.importacion; });
    txtOtra.dataset.msg = cfg.nacional ? 'Cuéntanos qué otra carga transportas.' : 'Cuéntanos qué otra mercadería es.';
    pintarFrecuencia();
    pintarStepper();
  };
  $('#g-rama', form).addEventListener('change', e => { if (e.target.name === 'rama') aplicarRama(e.target.value); });

  // Tipo de persona: cambia los rótulos de RUT y nombre.
  const pintarPersona = () => {
    const t = (form.elements.tipo_persona.value || 'juridica');
    $$('label[data-juridica]', form).forEach(l => { l.textContent = l.dataset[t]; });
    $('#c-empresa', form).autocomplete = t === 'juridica' ? 'organization' : 'name';
  };
  $('#g-persona', form).addEventListener('change', pintarPersona);
  pintarPersona();

  const revisarPaso = id => {
    const paso = pasoEl(id);
    const malos = controles(paso).filter(i => !i.disabled && !valido(i));
    malos.forEach(i => marcar(i));
    const grupos = [];
    const exigir = (sel, ok, msg) => { const g = $(sel, form); if (!ok) { marcar(g, msg); grupos.push(g); } };
    if (id === 'tipo') exigir('#g-rama', !!rama, 'Elige qué necesitas asegurar.');
    if (id === 'carga') {
      exigir('#g-materias', $$('input[name="materias"]:checked', form).length || otra.checked, 'Elige al menos una carga, o «Otra» y escríbela.');
      if (RAMAS[rama].nacional) exigir('#g-robo', form.elements.robo.value, 'Elige si necesitas cobertura de robo.');
    }
    if (id === 'camiones') {
      const viaje = $('#c-viaje', form), anual = $('#c-anual', form);
      if (valido(viaje) && valido(anual) && entero(anual.value) < entero(viaje.value)) {
        marcar(anual, 'El monto anual no puede ser menor que el monto máximo por viaje.'); malos.push(anual);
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
      const foco = primero.tagName === 'FIELDSET' ? $('input', primero) : visibleDe(primero);
      foco.focus();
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
    $$('[data-solo-paso]', form).forEach(e => { e.hidden = id !== e.dataset.soloPaso; });
    etiqueta.textContent = n === pasos.length - 1 ? 'Cotizar' : 'Continuar';
    if (aviso) aviso.hidden = true;
    if (!enfocar) return;
    const tit = $('.pt-tit', pasoEl(id));
    const arriba = caja.getBoundingClientRect().top;
    if (arriba < 0 || arriba > innerHeight * 0.4) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    tit.focus({ preventScroll: true });
    if (estado) estado.textContent = `Paso ${n + 1} de ${pasos.length}.`;
  };
  volver.addEventListener('click', () => ir(actual - 1));

  // Preselección: ?tipo= abre el paso 2; una UTM que sugiera la rama solo marca la tarjeta.
  const qs = new URLSearchParams(location.search);
  const ALIAS = { anual: 'anual', 'poliza-anual': 'anual', terrestre: 'anual', viaje: 'viaje', importacion: 'importacion', exportacion: 'exportacion' };
  const porTipo = ALIAS[(qs.get('tipo') || '').toLowerCase().trim()];
  const utm = ['utm_campaign', 'utm_content', 'utm_term'].map(k => qs.get(k) || '').join(' ').toLowerCase();
  const porUtm = /export/.test(utm) ? 'exportacion' : /import/.test(utm) ? 'importacion'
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
    const d = {
      tipo: 'carga',
      ref: RAMAS[rama].ref,
      materias: $$('input[name="materias"]:checked', form).map(c => c.value),
      materia_otra: otra.checked ? txtOtra.value.trim() : '',
      embalaje: el.embalaje.value
    };
    if (rama === 'anual') Object.assign(d, {
      robo: el.robo.value,
      coberturas: $$('input[name="coberturas"]:checked', form).map(c => c.value),
      unidades: visibles().map(f => {
        const i = f.dataset.i;
        return { tipo: el[`u_tipo_${i}`].value, marca: el[`u_marca_${i}`].value.trim(), anio: el[`u_anio_${i}`].value.trim(),
          cantidad: Number(el[`u_cantidad_${i}`].value.trim()), monto_uf: Number(el[`u_monto_${i}`].value) };
      }),
      monto_viaje_uf: entero(el.monto_viaje_uf.value),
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
      if (d.frecuencia === 'uno') d.fecha_embarque = el.fecha_embarque.value;
      else Object.assign(d, { embarques: el.embarques.value, valor_anual_usd: entero(el.valor_anual_usd.value) });
    }
    return Object.assign(d, {
      tipo_persona: el.tipo_persona.value,
      rut: rutValido(el.rut.value) ? rutConFormato(el.rut.value) : el.rut.value.trim(),
      empresa: el.empresa.value.trim(),
      nombre: el.nombre.value.trim(),
      correo: el.correo.value.trim(),
      telefono: el.telefono.value.trim(),
      asegura_hoy: el.asegura_hoy.value,
      sitio_web: el.sitio_web.value
    });
  };
  // Error del servidor en un campo: se marca y se vuelve al paso donde está.
  const GRUPOS = { materias: '#g-materias', robo: '#g-robo', tipo_persona: '#g-persona', medio: '#g-medio', frecuencia: '#g-frecuencia', ref: '#g-rama' };
  const campoServidor = nombre => {
    if (GRUPOS[nombre]) return $(GRUPOS[nombre], form);
    if (nombre === 'unidades') return pasoEl('camiones');
    // u_tipo_1 = segunda fila VISIBLE (el servidor numera las unidades enviadas).
    const m = /^(u_[a-z]+)_(\d)$/.exec(nombre);
    if (m) { const f = visibles()[Number(m[2])]; return f && form.elements[`${m[1]}_${f.dataset.i}`]; }
    return form.elements[nombre] instanceof HTMLElement ? form.elements[nombre] : null;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (aviso) aviso.hidden = true;
    if (!revisarPaso(pasos[actual])) return;
    if (actual < pasos.length - 1) { ir(actual + 1); return; }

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
      etiqueta.textContent = 'Cotizar';
      const marcados = campos.map(campoServidor).filter(Boolean);
      const primero = marcados.find(el => el.closest('.pt-paso'));
      if (primero) {
        const n = pasos.indexOf(primero.closest('.pt-paso').dataset.paso);
        if (n >= 0 && n !== actual) ir(n, false);
        marcados.forEach(el => { if (el.closest('.t-input-wrap')) marcar(el); });
        if ($('#mas-materias', form).contains(primero)) abrirMas(true);
      }
      if (aviso) { $('.aviso-txt', aviso).textContent = mensaje || 'No pudimos enviar tus datos.'; aviso.hidden = false; }
      if (primero) (primero.tagName === 'FIELDSET' || primero.classList.contains('pt-paso') ? $('input, select', primero) : visibleDe(primero)).focus();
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
    txt.textContent = rama !== 'anual' ? txt.dataset.otro : clasificacion === 'online' ? txt.dataset.online : txt.dataset.suscripcion;
    exito.dataset.clasificacion = rama === 'anual' ? (clasificacion || 'suscripcion') : '';
    form.hidden = true;
    stepper.hidden = true;
    exito.hidden = false;
    const check = $('.t-success-check', exito); if (check) check.dataset.state = 'in';
    if (caja.getBoundingClientRect().top < 0) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    $('h3', exito).focus({ preventScroll: true });
  });
})();
