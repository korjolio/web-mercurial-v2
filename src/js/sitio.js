/**
 * Comportamiento común de mercurial.cl: menú de seguros, panel móvil, formularios y movimiento.
 *
 * Formularios: todo <form data-envio="cotizacion|consulta"> se valida en el navegador y se envía a
 * POST /api/contacto (server.js), que lo reenvía por correo a contacto@mercurial.cl. En el form de
 * consultas el tipo (consulta o reclamo) sale del radio name="tipo".
 * Transiciones: tokens de transitions.dev (marco.css). GSAP solo anima si cargó y no hay
 * prefers-reduced-motion; sin él la página se ve completa.
 */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ms = n => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0;

  /* Atribución (de dónde llegó el visitante): src/js/atribucion.js, cargado antes en el <head>. Guarda primer y
     último toque (UTM, gclid/gbraid/wbraid/fbclid, sitio de referencia y página de llegada) y los formularios los
     mandan en `atribucion`; el servidor los valida y normaliza (server.js, leerAtribucion). */
  const atrib = window.mercurialAtribucion;
  const idEnvioNuevo = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));

  /* Con el menú abierto (desplegable o panel móvil) el aviso de cookies se esconde para no taparlo (marco.css). */
  const navAbierta = (quien, v) => {
    const r = document.documentElement;
    r.dataset.navAbierta = (r.dataset.navAbierta || '').split(' ').filter(x => x && x !== quien).concat(v ? [quien] : []).join(' ');
    r.classList.toggle('nav-abierta', !!r.dataset.navAbierta);
  };

  /* Menú de seguros (transitions.dev · menu dropdown) */
  const btn = $('#btn-seguros'), menu = $('#menu-seguros'), li = $('#li-seguros');
  if (btn && menu && li) {
    let cierre;
    const abierto = () => menu.classList.contains('is-open');
    const abrir = () => { clearTimeout(cierre); menu.classList.remove('is-closing'); menu.classList.add('is-open'); menu.inert = false; btn.setAttribute('aria-expanded', 'true'); navAbierta('menu', true); };
    const cerrar = () => {
      if (!abierto()) return;
      menu.classList.remove('is-open'); menu.classList.add('is-closing'); menu.inert = true; btn.setAttribute('aria-expanded', 'false'); navAbierta('menu', false);
      cierre = setTimeout(() => menu.classList.remove('is-closing'), ms('--dropdown-close-dur'));
    };
    btn.addEventListener('click', () => (abierto() ? cerrar() : abrir()));
    li.addEventListener('focusout', e => { if (!li.contains(e.relatedTarget)) cerrar(); });
    li.addEventListener('keydown', e => { if (e.key === 'Escape' && abierto()) { cerrar(); btn.focus(); } });
    menu.addEventListener('click', e => { if (e.target.closest('a')) cerrar(); });
    document.addEventListener('click', e => { if (!li.contains(e.target)) cerrar(); });
  }

  /* Panel móvil (transitions.dev · panel reveal) */
  const hamb = $('#hamb'), panel = $('#panel-movil'), nav = $('#nav');
  if (hamb && panel && nav) {
    let ocultar, inertes = [];
    // Mientras el panel está abierto, el resto de la página no recibe foco (Tab queda dentro del panel y la cabecera).
    // La lista se arma al abrir, no al cargar: así incluye lo que se agregó después (el aviso de cookies, listas de
    // los desplegables) y al cerrar se devuelve exactamente lo que se dejó inerte.
    const fijarInerte = v => {
      if (v) inertes = $$('body > :not(#nav):not(#panel-movil):not(script):not(style):not(svg):not(noscript)').filter(el => !el.inert);
      inertes.forEach(el => { el.inert = v; });
      if (!v) inertes = [];
    };
    const abrirPanel = () => {
      clearTimeout(ocultar);
      panel.style.setProperty('--cab-movil', Math.round(nav.getBoundingClientRect().bottom) + 'px');
      panel.hidden = false; void panel.offsetWidth; panel.classList.add('is-open');
      hamb.setAttribute('aria-expanded', 'true'); document.body.style.overflow = 'hidden';
      fijarInerte(true); navAbierta('panel', true);
      panel.querySelector('a').focus();
    };
    const cerrarPanel = (foco = true) => {
      if (hamb.getAttribute('aria-expanded') !== 'true') return;
      panel.classList.remove('is-open'); hamb.setAttribute('aria-expanded', 'false'); document.body.style.overflow = '';
      fijarInerte(false); navAbierta('panel', false);
      ocultar = setTimeout(() => { panel.hidden = true; }, ms('--duration-slow'));
      if (foco) hamb.focus();
    };
    hamb.addEventListener('click', () => (hamb.getAttribute('aria-expanded') === 'true' ? cerrarPanel() : abrirPanel()));
    panel.addEventListener('click', e => {
      const a = e.target.closest('a'); if (!a) return;
      cerrarPanel(false);
      // Ancla en la misma página: el foco pasa al destino para que no quede en un enlace oculto.
      const destino = a.hash && a.pathname === location.pathname && document.querySelector(a.hash);
      if (destino) { if (!destino.hasAttribute('tabindex')) destino.setAttribute('tabindex', '-1'); setTimeout(() => destino.focus({ preventScroll: true }), 0); }
    });
    // «Cotizar» y el logo de la cabecera fija también cierran el panel (el destino queda a la vista).
    $$('.acc a, .logo', nav).forEach(a => a.addEventListener('click', () => cerrarPanel(false)));
    // Tocar fuera del panel (en la cabecera, fuera de sus enlaces) lo cierra.
    nav.addEventListener('click', e => { if (!e.target.closest('a, button')) cerrarPanel(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarPanel(); });
    window.matchMedia('(min-width: 861px)').addEventListener('change', m => m.matches && cerrarPanel(false));
  }

  /* Celular: el «Cotizar» de la cabecera fija se esconde mientras su destino (el formulario) o un botón que lleva a él
     está a la vista, para que nunca haya dos llamados iguales en pantalla (marco.css, .cta-en-vista). */
  const cta = nav && $('.acc .btn-azul[href^="#"]', nav);
  if (cta && 'IntersectionObserver' in window) {
    const dest = cta.getAttribute('href');
    const objetivos = [$(dest), ...$$(`a[href="${dest}"]`).filter(a => !a.closest('#nav, #panel-movil'))].filter(Boolean);
    const visibles = new Set();
    const io = new IntersectionObserver(es => {
      es.forEach(e => (e.isIntersecting ? visibles.add(e.target) : visibles.delete(e.target)));
      nav.classList.toggle('cta-en-vista', visibles.size > 0);
    }, { rootMargin: '-68px 0px -20% 0px' });
    objetivos.forEach(o => io.observe(o));
  }

  /* Enlaces que dejan marcado el seguro en el formulario de cotización de la página */
  const marcarSeguro = valor => {
    const form = $('form[data-envio="cotizacion"][data-principal]') || $('form[data-envio="cotizacion"]');
    if (!form) return;
    const radio = $(`input[name="seguro"][value="${valor}"]`, form);
    const select = $('select[name="seguro"]', form);
    if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
    else if (select && [...select.options].some(o => o.value === valor)) { select.value = valor; select.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  $$('[data-interes]').forEach(a => a.addEventListener('click', () => marcarSeguro(a.dataset.interes)));

  /* Formularios → /api/contacto */
  // Celular chileno (todos los formularios responden por WhatsApp o llaman a ese número): 9 dígitos que empiezan con 9,
  // con o sin +56. Mismo criterio que el servidor (server.js, celOk) y que el motor de leads, que rechaza los fijos.
  const telValido = v => /^9\d{8}$/.test(v.replace(/\D/g, '').replace(/^56(?=\d{9}$)/, ''));
  const MSG_CEL = 'Revisa el celular: 9 dígitos que empiezan con 9, por ejemplo +56 9 1234 5678.';
  const WA = 'https://wa.me/56934364934';
  const correoValido = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  // RUT chileno: 7 u 8 dígitos más el dígito verificador (módulo 11). Se acepta con o sin puntos y guion.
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
  // Comuna: se elige de la lista oficial (src/data/comunas.json), sin distinguir mayúsculas ni tildes.
  // Mientras la lista no carga se acepta lo escrito y valida el servidor.
  const sinTildes = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  let comunas = null;
  const comunaOficial = v => (comunas ? comunas.get(sinTildes(v)) : v.trim());
  if ($('input[data-tipo="comuna"]')) {
    fetch('/src/data/comunas.json').then(r => r.json()).then(lista => {
      comunas = new Map(lista.map(c => [sinTildes(c.comuna), c.comuna]));
      $$('datalist[data-comunas]').forEach(d => d.append(...lista.map(c => new Option(c.comuna, c.comuna))));
    }).catch(() => {});
  }
  const sacudir = el => { el.classList.remove('is-shaking'); void el.offsetWidth; el.classList.add('is-shaking'); };
  document.addEventListener('animationend', e => e.target.classList && e.target.classList.remove('is-shaking'));
  const textoSuave = (el, t) => {
    if (!el) return;
    el.classList.add('sale');
    setTimeout(() => { el.textContent = t; el.classList.remove('sale'); el.classList.add('entra'); void el.offsetWidth; el.classList.remove('entra'); }, ms('--duration-quick'));
  };
  const valido = inp => {
    const v = inp.value.trim();
    if (!v) return !inp.required;
    if (inp.type === 'email') return correoValido(v);
    if (inp.dataset.tipo === 'tel' || inp.type === 'tel') return telValido(v);
    if (inp.dataset.tipo === 'rut') return rutValido(v);
    if (inp.dataset.tipo === 'comuna') return !!comunaOficial(v);
    // Patente: misma regla que el servidor (server.js, patenteOk): 5 o 6 letras y números, con al menos un número.
    if (inp.dataset.tipo === 'patente') return /^(?=.*\d)[A-Z0-9]{5,6}$/.test(v.toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (inp.dataset.tipo === 'anio') { const n = Number(v); return /^\d{4}$/.test(v) && n >= 2000 && n <= new Date().getFullYear() + 2; }
    return true;
  };
  // Cada campo vive en .t-input-wrap (formularios completos) o en .celda (barra de cotización).
  const contenedor = inp => inp.closest('.t-input-wrap, .celda');
  const marcar = (inp, msg) => {
    const c = contenedor(inp); if (!c) return;
    c.classList.add('is-error'); inp.setAttribute('aria-invalid', 'true');
    const m = $('.t-error-msg', c); if (m) m.textContent = msg || inp.dataset.msg || (inp.type === 'tel' ? MSG_CEL : 'Revisa este campo.');
    // Un <select> con el desplegable del sitio está oculto: se sacude el botón que lo reemplaza.
    const visible = inp.tagName === 'SELECT' && inp.nextElementSibling && inp.nextElementSibling.classList.contains('sel-btn') ? inp.nextElementSibling : inp;
    sacudir(inp.closest('.celda') || visible);
  };
  const limpiar = inp => {
    const c = contenedor(inp); if (!c) return;
    c.classList.remove('is-error'); inp.removeAttribute('aria-invalid');
    const m = $('.t-error-msg', c); if (m) m.textContent = '';
  };

  // Nombre del Lead en Meta; el servidor usa el mismo (server.js, nombreLeadMeta). Nada que sugiera datos de salud (el
  // conjunto de datos de Meta queda restringido): desgravamen va como «Seguro personas» y colectivos sin «de salud».
  const nombreLeadMeta = d => ({ auto: 'Seguro de Auto', carga: 'Seguro de Carga', certificado: 'Seguro de Carga', consulta: 'Consulta',
    desgravamen: 'Seguro personas' })[d.tipo] || ('Seguro ' + (d.seguro === 'Colectivo de salud' ? 'Colectivos' : d.seguro || 'empresas'));

  $$('form[data-envio]').forEach(form => {
    const caja = form.parentElement;
    const enviar = $('button[type="submit"]', form);
    const etiqueta = $('.letra', enviar);
    const textoBoton = etiqueta ? etiqueta.textContent : '';
    const aviso = $('.aviso', form);
    const errBarra = $('#' + (form.dataset.errores || '_'));
    const estado = $('.estado', caja);
    const exito = $('.exito', caja);
    const grupo = $('.grupo', form);
    // Los <select> obligatorios también se validan aquí (antes desgravamen y póliza anual tenían su propia validación,
    // que cortaba esta y mostraba los errores en dos rondas).
    const campos = $$('input:not([type="radio"]):not([type="hidden"]):not([name="sitio_web"]), textarea, select[required]', form);

    campos.forEach(i => {
      i.addEventListener('input', () => valido(i) && limpiar(i));
      i.addEventListener('blur', () => {
        if (i.dataset.tipo === 'rut' && rutValido(i.value)) i.value = rutConFormato(i.value);
        if (i.dataset.tipo === 'comuna' && comunaOficial(i.value)) i.value = comunaOficial(i.value);
        if (i.value.trim() && !valido(i)) marcar(i);
      });
    });
    // Seguro de auto: interruptor «Aún no tengo la patente». Apagado → patente (los datos del auto salen de la patente).
    // Encendido (sin patente) → marca, modelo y año en una fila.
    const swNuevo = $('input[data-auto-nuevo]', form);
    if (swNuevo) {
      const extras = ['marca', 'modelo', 'anio'].map(n => $(`input[name="${n}"]`, form));
      const pat = $('input[name="patente"]', form);
      const aplicar = enfocar => {
        const nuevo = swNuevo.checked;
        swNuevo.setAttribute('aria-checked', String(nuevo));
        $$('[data-si-usado]', form).forEach(c => { c.hidden = nuevo; });
        $$('[data-si-nuevo]', form).forEach(c => { c.hidden = !nuevo; });
        pat.required = !nuevo; pat.disabled = nuevo; limpiar(pat);
        extras.forEach(i => { i.required = nuevo; i.disabled = !nuevo; limpiar(i); });
        if (enfocar) (nuevo ? extras[0] : pat).focus();
      };
      // El foco pasa al campo siguiente solo con clic o toque; con teclado (Espacio) queda en el interruptor.
      let conPuntero = false;
      swNuevo.closest('label').addEventListener('pointerdown', () => { conPuntero = true; });
      swNuevo.addEventListener('change', () => { aplicar(conPuntero); conPuntero = false; });
      aplicar(false);
    }
    if (grupo) grupo.addEventListener('change', () => { grupo.classList.remove('is-error'); $('.t-error-msg', grupo).textContent = ''; });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (aviso) aviso.hidden = true;
      const malos = campos.filter(i => !i.disabled && !valido(i));
      malos.forEach(i => marcar(i));
      const sinSeguro = grupo && !$('input[name="seguro"]:checked', form);
      if (sinSeguro) { grupo.classList.add('is-error'); $('.t-error-msg', grupo).textContent = 'Elige el seguro que te interesa.'; sacudir($('.opciones', grupo)); }
      // Barras: el aviso nombra los campos y, si es el celular, explica el formato.
      if (errBarra) errBarra.textContent = malos.length ? 'Revisa los campos marcados: ' + malos.map(i => $(`label[for="${i.id}"]`).textContent.toLowerCase().replace('rut', 'RUT')).join(', ').replace(/, ([^,]*)$/, ' y $1') + '.'
        + (malos.some(i => i.dataset.tipo === 'rut' && i.value.trim()) ? ' ' + malos.find(i => i.dataset.tipo === 'rut').dataset.msg : '')
        + (malos.some(i => i.type === 'tel') ? ' ' + MSG_CEL : '') : '';
      if (malos.length || sinSeguro) {
        (malos[0] || $('input[name="seguro"]', form)).focus();
        if (estado) estado.textContent = 'Revisa los campos marcados.';
        return;
      }

      const fd = new FormData(form);
      const datos = Object.fromEntries(fd.entries());
      // Casillas de selección múltiple (cotizar-pasos.js): viajan en un arreglo.
      $$('input[data-varios]:checked', form).forEach(i => { datos[i.name] = fd.getAll(i.name); });
      datos.tipo = datos.tipo || form.dataset.envio;
      datos.pagina = location.origin + location.pathname;
      if (atrib) datos.atribucion = atrib.paraEnvio();
      // Id de envío: el mismo en cada reintento de este formulario (el servidor no duplica el lead ni el Lead de Meta);
      // se renueva solo después de un envío exitoso.
      if (!form.dataset.envioId) form.dataset.envioId = idEnvioNuevo();
      datos.envio_id = form.dataset.envioId;
      // Lead de Meta para toda cotización y consulta (los reclamos no son leads), con el id de envío como event_id
      // en el navegador y en el servidor. Sin consentimiento de cookies newEventId() no devuelve nada: no hay píxel y
      // el servidor solo manda el Lead de auto y carga (como antes, avisado en esos formularios).
      const midoMeta = datos.tipo !== 'reclamo' && datos.tipo !== 'siniestro';
      const idMeta = midoMeta && window.mercurialMeta && window.mercurialMeta.newEventId() ? datos.envio_id : undefined;
      if (idMeta) datos.meta_event_id = idMeta;
      enviar.disabled = true; textoSuave(etiqueta, 'Enviando…');
      if (estado) estado.textContent = 'Enviando.';

      let ok = false, mensaje = '', camposServidor = [], fueraDeAlcance = false;
      // Tope de 15 s: si la red se queda colgada, el botón vuelve y se ofrece WhatsApp.
      const corte = new AbortController();
      const reloj = setTimeout(() => corte.abort(), 15000);
      try {
        const r = await fetch('/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos), signal: corte.signal });
        const j = await r.json().catch(() => ({}));
        ok = r.ok && j.success; mensaje = j.message || ''; camposServidor = Array.isArray(j.fields) ? j.fields : [];
        fueraDeAlcance = j.fuera_de_alcance === true;
      } catch (err) {
        mensaje = err.name === 'AbortError' ? 'No pudimos confirmar el envío.' : '';
      } finally { clearTimeout(reloj); }
      // Errores por campo que devuelve el servidor: se marcan en el control correspondiente.
      enviar.disabled = false;
      // Solo controles individuales: los grupos de radios (RadioNodeList) y los ocultos no se marcan.
      const conError = camposServidor.map(c => form.elements[c]).filter(el => el instanceof HTMLElement && el.type !== 'hidden' && el.type !== 'radio');
      conError.forEach(el => marcar(el));
      if (conError.length) conError[0].focus();
      // Formularios por pasos: el error puede estar en un paso que ya no se ve (cotizar-pasos.js vuelve a él).
      if (camposServidor.length) form.dispatchEvent(new CustomEvent('campos-invalidos', { detail: camposServidor }));

      enviar.disabled = false;
      if (!ok) {
        textoSuave(etiqueta, textoBoton);
        // Solo la causa: el .aviso agrega «Intenta de nuevo o escríbenos por WhatsApp» y las barras, «Abrir WhatsApp».
        const txt = mensaje || 'No pudimos enviar tu mensaje.';
        if (aviso) { $('.aviso-txt', aviso).textContent = txt; aviso.hidden = false; }
        if (errBarra) {
          // Barras «Quiero que me contacten»: sin .aviso, así que el error ofrece WhatsApp con un enlace real, con el
          // seguro elegido en el texto (atribucion.js le agrega la referencia de campaña al hacer clic).
          errBarra.textContent = txt + ' Intenta de nuevo o ';
          const a = document.createElement('a');
          a.href = WA + '?text=' + encodeURIComponent(`Hola Mercurial, quiero cotizar un seguro de ${String(datos.seguro || 'empresa').toLowerCase()}${datos.empresa ? ' para ' + String(datos.empresa).trim().slice(0, 80) : ''}.`);
          a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'escríbenos por WhatsApp';
          errBarra.append(a, '.');
        }
        if (estado) estado.textContent = '';
        return;
      }
      window.dataLayer = window.dataLayer || [];
      // Desgravamen se mide solo como "personas": el tipo de caso sugiere datos de salud y no va a la analítica.
      const tipoMedido = datos.tipo === 'desgravamen' ? 'personas' : datos.tipo;
      // GTM dispara la conversión de Google Ads y el form_submission de GA4 con todo `formulario_enviado`: un reclamo
      // no es un lead, así que empuja su propio evento (no dispara nada). Igual un desgravamen fuera de alcance: se
      // recibe, pero no es una conversión calificada (ni Google Ads ni Meta). form_type, insurance_type, submission_method,
      // has_company y has_message son los parámetros que lee la etiqueta de GA4; form_tipo y form_seguro se mantienen.
      window.dataLayer.push({
        event: datos.tipo === 'siniestro' ? 'siniestro_enviado' : datos.tipo === 'reclamo' ? 'reclamo_enviado' : fueraDeAlcance ? 'fuera_de_alcance_enviado' : 'formulario_enviado',
        form_tipo: tipoMedido, form_seguro: datos.seguro || '',
        form_type: tipoMedido,
        insurance_type: datos.tipo === 'desgravamen' ? 'personas' : (datos.seguro || datos.ref || datos.tipo),
        submission_method: 'formulario', has_company: !!(datos.empresa || '').trim(), has_message: !!(datos.mensaje || '').trim()
      });
      if (idMeta && !fueraDeAlcance) window.mercurialMeta.trackBrowser('Lead', { content_name: nombreLeadMeta(datos) }, idMeta);
      // ChatGPT Ads (lead_created): los mismos envíos que el Lead de Meta, menos desgravamen (datos de salud).
      // Solo con consentimiento (openai.js lo verifica) y con el id de envío como event_id.
      if (midoMeta && datos.tipo !== 'desgravamen' && window.mercurialOpenAI) window.mercurialOpenAI.lead(datos.envio_id);
      delete form.dataset.envioId;
      if (estado) estado.textContent = '';
      if (form.dataset.envio === 'cotizacion' && caja.classList.contains('caja')) {
        caja.classList.add('enviado'); const okMsg = $('.ok', caja); okMsg.hidden = false; okMsg.focus();
        return;
      }
      form.hidden = true;
      if (exito) {
        // Seguro de auto: el botón de WhatsApp de la pantalla de gracias lleva nombre, patente y el enlace marcado,
        // para que la conversación llegue identificada a Chatwoot (el cliente escribe primero: ventana de 24 h).
        const wa = datos.tipo === 'auto' && $('a.wa-cotizacion', exito);
        if (wa) {
          const u = atrib ? atrib.ultimo() : {};
          const ref = ['utm_source', 'utm_content'].map(k => String(u[k] || '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60)).filter(Boolean).join('/');
          const txt = `Hola Mercurial, soy ${String(datos.nombre || '').trim().slice(0, 80)}. Ya dejé mis datos en el sitio y quiero recibir la cotización de mi seguro de auto`
            + (datos.auto_nuevo === 'si'
              ? `. Aún no tengo la patente: ${[datos.marca, datos.modelo, datos.anio].map(v => String(v || '').trim()).join(' ').slice(0, 100)}.`
              : `. Patente: ${String(datos.patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}.`) + (ref ? ` (ref: ${ref})` : '');
          wa.href = 'https://wa.me/56934364934?text=' + encodeURIComponent(txt);
        }
        exito.hidden = false;
        const check = $('.t-success-check', exito); if (check) check.dataset.state = 'in';
        $('h3', exito).focus();
      }
    });
  });

  /* Desplegables con el diseño del sitio. Con mouse, el <select> queda oculto y sigue siendo la fuente del valor
     (formularios y validaciones no cambian). En pantallas táctiles se deja el selector nativo del teléfono. */
  if (matchMedia('(pointer: fine)').matches) {
    let abierto = null;
    const nuevoId = (() => { let n = 0; return () => 'sel-op-' + (++n); })();
    $$('select').forEach(sel => {
      const btn = document.createElement('button');
      const lista = document.createElement('ul');
      const clases = [...sel.classList].filter(c => c !== 'is-placeholder').join(' ');
      btn.type = 'button';
      btn.className = ('sel-btn ' + clases).trim();
      btn.setAttribute('role', 'combobox');
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      lista.className = 'sel-lista';
      lista.setAttribute('role', 'listbox');
      lista.id = nuevoId();
      lista.hidden = true;
      btn.setAttribute('aria-controls', lista.id);
      const etiqueta = sel.id && $(`label[for="${sel.id}"]`);
      sel.classList.add('sel-oculto');
      sel.tabIndex = -1;
      sel.setAttribute('aria-hidden', 'true');
      sel.after(btn);
      document.body.appendChild(lista);

      const opciones = () => [...sel.options].filter(o => !o.disabled && !o.hidden && o.value !== '');
      const pintar = () => {
        const o = sel.options[sel.selectedIndex];
        btn.textContent = o ? o.textContent : '';
        btn.classList.toggle('is-ph', !sel.value);
        btn.disabled = sel.disabled;
        btn.setAttribute('aria-label', (etiqueta ? etiqueta.textContent.trim() + ': ' : '') + btn.textContent);
      };
      let activa = -1;
      const items = () => [...lista.children];
      const marcar = i => {
        activa = i;
        items().forEach((li, n) => li.classList.toggle('is-activa', n === i));
        const li = items()[i];
        if (li) { btn.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
      };
      const ubicar = () => {
        const r = btn.getBoundingClientRect();
        const caja = (btn.closest('.celda, .cp-uf') || btn).getBoundingClientRect();
        const abajo = innerHeight - r.bottom - 12, arriba = r.top - 12;
        const alto = Math.min(lista.scrollHeight, 300);
        lista.style.left = caja.left + 'px';
        lista.style.width = Math.max(caja.width, 220) + 'px';
        lista.style.maxHeight = Math.max(abajo >= alto || abajo >= arriba ? abajo : arriba, 140) + 'px';
        if (abajo >= alto || abajo >= arriba) { lista.style.top = (r.bottom + 8) + 'px'; lista.style.bottom = 'auto'; }
        else { lista.style.top = 'auto'; lista.style.bottom = (innerHeight - r.top + 8) + 'px'; }
      };
      const cerrar = () => {
        if (abierto !== cerrar) return;
        abierto = null;
        lista.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        btn.removeAttribute('aria-activedescendant');
      };
      const elegir = o => {
        if (sel.value !== o.value) {
          sel.value = o.value;
          sel.dispatchEvent(new Event('input', { bubbles: true }));
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        pintar();
        cerrar();
        btn.focus();
      };
      const abrir = () => {
        if (btn.disabled) return;
        if (abierto) abierto();
        lista.textContent = '';
        const ops = opciones();
        ops.forEach(o => {
          const li = document.createElement('li');
          li.id = nuevoId();
          li.setAttribute('role', 'option');
          li.setAttribute('aria-selected', String(o.value === sel.value));
          li.textContent = o.textContent;
          li.addEventListener('mousedown', e => e.preventDefault());
          li.addEventListener('click', () => elegir(o));
          li.addEventListener('mousemove', () => { const i = items().indexOf(li); if (i !== activa) marcar(i); });
          lista.appendChild(li);
        });
        lista.hidden = false;
        abierto = cerrar;
        btn.setAttribute('aria-expanded', 'true');
        ubicar();
        marcar(Math.max(ops.findIndex(o => o.value === sel.value), 0));
      };
      btn.addEventListener('click', () => (abierto === cerrar ? cerrar() : abrir()));
      btn.addEventListener('keydown', e => {
        const estaAbierto = abierto === cerrar;
        if (!estaAbierto) {
          if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); abrir(); }
          return;
        }
        const n = items().length;
        if (e.key === 'ArrowDown') { e.preventDefault(); marcar((activa + 1) % n); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); marcar((activa - 1 + n) % n); }
        else if (e.key === 'Home') { e.preventDefault(); marcar(0); }
        else if (e.key === 'End') { e.preventDefault(); marcar(n - 1); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); elegir(opciones()[activa]); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
        else if (e.key === 'Tab') cerrar();
        else if (e.key.length === 1) {
          const i = opciones().findIndex(o => o.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
          if (i >= 0) marcar(i);
        }
      });
      sel.addEventListener('focus', () => btn.focus());
      sel.addEventListener('change', pintar);
      if (sel.form) sel.form.addEventListener('reset', () => setTimeout(pintar));
      new MutationObserver(pintar).observe(sel, { childList: true, attributes: true, attributeFilter: ['disabled'] });
      document.addEventListener('mousedown', e => { if (!lista.contains(e.target) && !btn.contains(e.target)) cerrar(); });
      addEventListener('scroll', () => { if (abierto === cerrar) ubicar(); }, { passive: true, capture: true });
      addEventListener('resize', cerrar);
      pintar();
    });
  }

  /* GSAP: entrada sobria y revelados al bajar y al subir */
  if (!window.gsap || !window.ScrollTrigger) return;
  gsap.registerPlugin(ScrollTrigger);
  gsap.matchMedia().add({ mover: '(prefers-reduced-motion: no-preference)', angosto: '(max-width: 560px)' }, ctx => {
    const { mover, angosto } = ctx.conditions;
    if (!mover) return;
    if ($('.panel')) {
      const entrada = gsap.timeline({ defaults: { ease: 'power3.out' } });
      const foto = $$('.panel > img, .panel > picture > img'), txt = $$('.panel .txt > *'), caja = $('.barra .caja');
      if (foto.length) entrada.from(foto, { scale: 1.08, duration: 1.4, ease: 'power2.out' }, 0);
      if (txt.length) entrada.from(txt, { y: 18, autoAlpha: 0, duration: 0.7, stagger: 0.07 }, 0.1);
      if (caja) entrada.from(caja, { y: 24, duration: 0.7 }, 0.3);
      ScrollTrigger.create({ trigger: '.panel', start: 'top bottom', end: 'bottom top', onEnterBack: () => entrada.restart() });
    }
    const revelar = $$('.rapido, .tarjeta, .dato, .paso, .cabeza > *, .contacto .lado > *, .bloque, .pregunta');
    // Al bajar entran desde abajo y al subir desde arriba. Se ocultan solo cuando salen por abajo: así el
    // revelado siguiente no muestra el elemento completo un instante antes de animarlo.
    const entrar = (els, desde) => gsap.fromTo(els, { autoAlpha: 0, y: desde }, { autoAlpha: 1, y: 0, duration: 0.7, ease: 'power3.out', stagger: 0.06, overwrite: true });
    if (revelar.length) ScrollTrigger.batch(revelar, {
      start: 'top 90%', end: 'bottom top',
      onEnter: els => entrar(els, 24),
      onEnterBack: els => entrar([...els].reverse(), -24),
      onLeaveBack: els => { gsap.killTweensOf(els); gsap.set(els, { autoAlpha: 0 }); }
    });
    if ($('.trazo')) gsap.from('.trazo', { [angosto ? 'scaleY' : 'scaleX']: 0, duration: 1.1, ease: 'power2.inOut', scrollTrigger: { trigger: '.pasos-caja', start: 'top 80%', end: 'bottom top', toggleActions: 'play none restart reverse' } });
  });
})();
