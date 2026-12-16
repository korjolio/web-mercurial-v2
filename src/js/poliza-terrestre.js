/**
 * Formulario de póliza anual de transporte terrestre en 3 pasos (/seguros/transporte/poliza-anual, 16-12-2026).
 * Paso 1 carga · paso 2 camiones · paso 3 contratante → POST /api/contacto con tipo «carga» y ref POLIZA-ANUAL
 * (server.js + transporte-terrestre.js: valida, clasifica en línea / suscripción y lo manda al motor de leads con
 * respaldo por correo y Telegram, igual que el formulario anterior).
 *
 * Se carga ANTES de sitio.js: arma las filas de camiones desde <template id="tpl-unidad"> para que sitio.js les ponga el
 * desplegable del sitio. El form no lleva data-envio, así que sitio.js no lo maneja; la medición es la misma de antes
 * (dataLayer «formulario_enviado» con form_tipo «carga» e insurance_type «POLIZA-ANUAL», Lead de Meta y lead_created
 * de OpenAI con el id de envío).
 */
(() => {
  const form = document.getElementById('form-terrestre');
  if (!form) return;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const caja = form.parentElement;
  const pasos = $$('.pt-paso', form);
  const marcas = $$('.pt-pasos li', caja);
  const enviar = $('button[type="submit"]', form);
  const etiqueta = $('.letra', enviar);
  const volver = $('.pt-volver', form);
  const aviso = $('.aviso', form);
  const estado = $('.estado', caja);
  const exito = $('.exito', caja);
  const MAX = 6;
  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  // UF con o sin punto de miles: «15.000» = 15000 (misma regla que transporte-terrestre.js, uf()).
  const uf = v => { const s = v.trim().replace(/\s/g, ''); return /^\d{1,3}(\.\d{3})*$|^\d+$/.test(s) && Number(s.replace(/\./g, '')) > 0 ? Number(s.replace(/\./g, '')) : NaN; };
  const ufConFormato = n => n.toLocaleString('es-CL');
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const masDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const hoy = new Date();
  const inicio = $('#c-inicio', form);
  inicio.value = iso(hoy);
  inicio.min = iso(hoy);
  inicio.max = iso(masDias(hoy, 180));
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
    if (t === 'uf') return uf(v) <= 10000000;
    if (t === 'anio-u') { const n = Number(v); return /^\d{4}$/.test(v) && n >= 1950 && n <= new Date().getFullYear() + 1; }
    if (t === 'cantidad') return /^\d{1,2}$/.test(v) && Number(v) >= 1;
    if (inp.type === 'date') return v >= inp.min && v <= inp.max;
    return true;
  };
  const sacudir = el => { el.classList.remove('is-shaking'); void el.offsetWidth; el.classList.add('is-shaking'); };
  const visibleDe = inp => (inp.tagName === 'SELECT' && inp.nextElementSibling && inp.nextElementSibling.classList.contains('sel-btn') ? inp.nextElementSibling : inp);
  function marcar(el, msg) {
    const c = el.closest('.t-input-wrap'); if (!c) return;
    c.classList.add('is-error');
    if (el.setAttribute && el.tagName !== 'FIELDSET') el.setAttribute('aria-invalid', 'true');
    $('.t-error-msg', c).textContent = msg || el.dataset.msg || 'Revisa este campo.';
    sacudir(el.tagName === 'FIELDSET' ? ($('.pt-lista, .opciones', el) || el) : visibleDe(el));
  }
  function limpiar(el) {
    const c = el.closest('.t-input-wrap'); if (!c) return;
    c.classList.remove('is-error'); if (el.removeAttribute) el.removeAttribute('aria-invalid');
    $('.t-error-msg', c).textContent = '';
  }
  const controles = paso => $$('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]):not([name="sitio_web"]), select', paso)
    .filter(c => !c.closest('[hidden]'));
  // Todos los campos de texto y desplegables (también los de pasos y filas que aún están ocultos).
  $$('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]):not([name="sitio_web"]), select', form).forEach(i => {
    i.addEventListener('input', () => valido(i) && limpiar(i));
    i.addEventListener('change', () => valido(i) && limpiar(i));
    i.addEventListener('blur', () => {
      if (i.dataset.tipo === 'rut' && rutValido(i.value)) i.value = rutConFormato(i.value);
      if (i.dataset.tipo === 'uf' && valido(i) && i.value.trim()) i.value = ufConFormato(uf(i.value));
      if (i.value.trim() && !valido(i)) marcar(i);
    });
  });

  // «Otra» materia: muestra el campo de texto.
  const otra = $('#c-otra', form), wOtra = $('#w-otra', form), txtOtra = $('#c-materia-otra', form);
  const gMaterias = $('#g-materias', form);
  const pintarOtra = () => { wOtra.hidden = !otra.checked; txtOtra.required = otra.checked; if (!otra.checked) limpiar(txtOtra); };
  otra.addEventListener('change', () => { pintarOtra(); if (otra.checked) txtOtra.focus(); });
  pintarOtra();
  gMaterias.addEventListener('change', () => limpiar(gMaterias));
  $('#g-robo', form).addEventListener('change', e => limpiar(e.currentTarget));

  // Tipo de persona: cambia los rótulos de RUT y nombre.
  const pintarPersona = () => {
    const t = (form.elements.tipo_persona.value || 'juridica');
    $$('label[data-juridica]', form).forEach(l => { l.textContent = l.dataset[t]; });
    $('#c-empresa', form).autocomplete = t === 'juridica' ? 'organization' : 'name';
  };
  $('#g-persona', form).addEventListener('change', pintarPersona);
  pintarPersona();

  const revisarPaso = n => {
    const paso = pasos[n - 1];
    const malos = controles(paso).filter(i => !i.disabled && !valido(i));
    malos.forEach(i => marcar(i));
    const grupos = [];
    if (n === 1) {
      if (!$$('input[name="materias"]:checked', form).length && !otra.checked) {
        marcar(gMaterias, 'Elige al menos una carga, o «Otra» y escríbela.'); grupos.push(gMaterias);
      }
      if (!form.elements.robo.value) { const g = $('#g-robo', form); marcar(g, 'Elige si necesitas cobertura de robo.'); grupos.push(g); }
    }
    if (n === 2) {
      const viaje = $('#c-viaje', form), anual = $('#c-anual', form);
      if (valido(viaje) && valido(anual) && uf(anual.value) < uf(viaje.value)) {
        marcar(anual, 'El monto anual no puede ser menor que el monto máximo por viaje.'); malos.push(anual);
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

  /* ---- Navegación entre pasos ---- */
  let actual = 1;
  const TEXTOS = { 1: 'Continuar', 2: 'Continuar', 3: 'Cotizar' };
  const ir = (n, enfocar = true) => {
    actual = n;
    pasos.forEach((p, i) => { p.hidden = i !== n - 1; });
    marcas.forEach((m, i) => {
      if (i === n - 1) m.setAttribute('aria-current', 'step'); else m.removeAttribute('aria-current');
      m.classList.toggle('hecho', i < n - 1);
    });
    volver.hidden = n === 1;
    $$('[data-solo-paso]', form).forEach(e => { e.hidden = String(n) !== e.dataset.soloPaso; });
    etiqueta.textContent = TEXTOS[n];
    if (aviso) aviso.hidden = true;
    if (!enfocar) return;
    const tit = $('.pt-tit', pasos[n - 1]);
    const arriba = caja.getBoundingClientRect().top;
    if (arriba < 0 || arriba > innerHeight * 0.4) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    tit.focus({ preventScroll: true });
    if (estado) estado.textContent = `Paso ${n} de 3.`;
  };
  volver.addEventListener('click', () => ir(actual - 1));
  ir(1, false);

  /* ---- Envío ---- */
  const atrib = window.mercurialAtribucion;
  const idEnvioNuevo = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
  const datosForm = () => {
    const el = form.elements;
    return {
      tipo: 'carga',
      ref: 'POLIZA-ANUAL',
      materias: $$('input[name="materias"]:checked', form).map(c => c.value),
      materia_otra: otra.checked ? txtOtra.value.trim() : '',
      embalaje: el.embalaje.value,
      robo: el.robo.value,
      coberturas: $$('input[name="coberturas"]:checked', form).map(c => c.value),
      unidades: visibles().map(f => {
        const i = f.dataset.i;
        return { tipo: el[`u_tipo_${i}`].value, marca: el[`u_marca_${i}`].value.trim(), anio: el[`u_anio_${i}`].value.trim(),
          cantidad: Number(el[`u_cantidad_${i}`].value.trim()), monto_uf: Number(el[`u_monto_${i}`].value) };
      }),
      monto_viaje_uf: uf(el.monto_viaje_uf.value),
      monto_anual_uf: uf(el.monto_anual_uf.value),
      vigencia_inicio: el.vigencia_inicio.value,
      tipo_persona: el.tipo_persona.value,
      rut: rutValido(el.rut.value) ? rutConFormato(el.rut.value) : el.rut.value.trim(),
      empresa: el.empresa.value.trim(),
      nombre: el.nombre.value.trim(),
      correo: el.correo.value.trim(),
      telefono: el.telefono.value.trim(),
      sitio_web: el.sitio_web.value
    };
  };
  // Error del servidor en un campo: se marca y se vuelve al paso donde está.
  const campoServidor = nombre => {
    if (nombre === 'materias' || nombre === 'robo' || nombre === 'tipo_persona') return { el: $({ materias: '#g-materias', robo: '#g-robo', tipo_persona: '#g-persona' }[nombre], form) };
    if (nombre === 'unidades') return { el: $('#unidades', form).closest('.pt-paso') };
    // u_tipo_1 = segunda fila VISIBLE (el servidor numera las unidades enviadas).
    const m = /^(u_[a-z]+)_(\d)$/.exec(nombre);
    if (m) { const f = visibles()[Number(m[2])]; return { el: f && form.elements[`${m[1]}_${f.dataset.i}`] }; }
    return { el: form.elements[nombre] instanceof HTMLElement ? form.elements[nombre] : null };
  };

  const textoSuave = t => { etiqueta.textContent = t; };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (aviso) aviso.hidden = true;
    if (!revisarPaso(actual)) return;
    if (actual < 3) { ir(actual + 1); return; }

    const datos = datosForm();
    datos.pagina = location.origin + location.pathname;
    if (atrib) datos.atribucion = atrib.paraEnvio();
    if (!form.dataset.envioId) form.dataset.envioId = idEnvioNuevo();
    datos.envio_id = form.dataset.envioId;
    const idMeta = window.mercurialMeta && window.mercurialMeta.newEventId() ? datos.envio_id : undefined;
    if (idMeta) datos.meta_event_id = idMeta;
    enviar.disabled = true; volver.disabled = true; textoSuave('Enviando…');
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
      textoSuave(TEXTOS[actual]);
      const marcados = campos.map(campoServidor).map(x => x.el).filter(Boolean);
      const primero = marcados.find(el => el.closest('.pt-paso'));
      if (primero) {
        const n = Number(primero.closest('.pt-paso').dataset.paso);
        if (n !== actual) ir(n, false);
        marcados.forEach(el => { if (el.closest('.t-input-wrap')) marcar(el); });
      }
      if (aviso) { $('.aviso-txt', aviso).textContent = mensaje || 'No pudimos enviar tus datos.'; aviso.hidden = false; }
      if (primero) (primero.tagName === 'FIELDSET' || primero.classList.contains('pt-paso') ? $('input, select', primero) : visibleDe(primero)).focus();
      if (estado) estado.textContent = '';
      return;
    }

    // Medición: los mismos nombres que el formulario anterior (data-envio="carga" en sitio.js).
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: 'formulario_enviado',
      form_tipo: 'carga', form_seguro: '',
      form_type: 'carga',
      insurance_type: 'POLIZA-ANUAL',
      submission_method: 'formulario', has_company: !!datos.empresa, has_message: false
    });
    if (idMeta) window.mercurialMeta.trackBrowser('Lead', { content_name: 'Seguro de Carga' }, idMeta);
    if (window.mercurialOpenAI) window.mercurialOpenAI.lead(datos.envio_id);
    delete form.dataset.envioId;
    if (estado) estado.textContent = '';

    const txt = $('.pt-exito-txt', exito);
    txt.textContent = clasificacion === 'online' ? txt.dataset.online : txt.dataset.suscripcion;
    exito.dataset.clasificacion = clasificacion || 'suscripcion';
    form.hidden = true;
    $('.pt-pasos', caja).hidden = true;
    exito.hidden = false;
    const check = $('.t-success-check', exito); if (check) check.dataset.state = 'in';
    if (caja.getBoundingClientRect().top < 0) caja.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    $('h3', exito).focus({ preventScroll: true });
  });
})();
