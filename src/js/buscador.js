/**
 * Buscador con selector de selección múltiple (combobox ARIA + listbox aria-multiselectable), sin librerías
 * (16-12-2026). Lo usa /cotizar-transporte para «¿Qué transportas?» y «Embalaje»; sirve para cualquier lista.
 *
 * Marcado (las opciones van en el HTML, así los tests comparan la lista con el módulo del servidor):
 *   <div class="bs" data-libre="otra carga" data-libre-pre="Otra">
 *     <div class="bs-campo"><input class="t-input bs-input" role="combobox" aria-expanded="false" aria-controls="L" …>
 *       <svg class="ico bs-chev">…</svg>
 *     <ul class="bs-lista" id="L" role="listbox" aria-multiselectable="true" hidden>
 *       <li class="bs-sep" role="presentation">Más comunes</li>
 *       <li role="option" aria-selected="false" data-valor="Alimentos">Alimentos</li> …
 *       <li role="option" class="bs-libre" aria-selected="false" hidden><span>Usar «<b></b>» como <i>otra carga</i></span></li>
 *     </ul></div>
 *     <ul class="bs-tags"></ul><p class="sr" aria-live="polite"></p>
 *   </div>
 *
 * Al enfocar se abre la lista; al escribir filtra (sin tildes ni mayúsculas, todas las palabras); flechas, Enter y
 * Escape; cada opción tiene casilla y se marca o desmarca; las elegidas quedan como etiquetas removibles debajo. Si lo
 * escrito no coincide con nada, ofrece «Usar «texto» como otra carga» (un solo texto libre: uno nuevo reemplaza al
 * anterior). Cierra al tocar fuera o al salir con Tab. En pantallas táctiles sube el campo al borde superior para que
 * el teclado no tape la lista, y la lista se ajusta al alto visible (visualViewport).
 *
 * window.mercurialBuscador(raiz, { alCambiar }) → { valores(), libre(), input, enfocar(), cerrar(), vaciar() } (también en raiz.buscador)
 */
(() => {
  const normalizar = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  // Coincide si cada palabra escrita aparece en el texto de la opción («alim cong» → «Alimentos congelados»).
  const coincide = (texto, consulta) => { const t = normalizar(texto); return normalizar(consulta).split(' ').every(p => t.includes(p)); };
  // El texto libre viaja en listas separadas por coma: sin comas, sin espacios dobles, máx. 60.
  const limpiarLibre = s => String(s || '').replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();

  if (typeof module !== 'undefined' && module.exports) { module.exports = { normalizar, coincide, limpiarLibre }; return; }

  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tactil = () => matchMedia('(pointer: coarse)').matches || innerWidth < 600;
  let n = 0;

  window.mercurialBuscador = (raiz, { alCambiar = () => {} } = {}) => {
    const input = raiz.querySelector('.bs-input');
    const campo = raiz.querySelector('.bs-campo');
    const lista = raiz.querySelector('.bs-lista');
    const tags = raiz.querySelector('.bs-tags');
    const voz = raiz.querySelector('[aria-live]');
    const opciones = [...lista.querySelectorAll('[role="option"][data-valor]')];
    const seps = [...lista.querySelectorAll('.bs-sep')];
    const optLibre = lista.querySelector('.bs-libre');
    const k = ++n;
    opciones.forEach((o, i) => { o.id = o.id || `bs${k}-o${i}`; });
    optLibre.id = optLibre.id || `bs${k}-libre`;
    let libre = '';
    let activa = null;
    let sinAbrir = false;

    const visibles = () => [...opciones, optLibre].filter(o => !o.hidden);
    const elegidas = () => opciones.filter(o => o.getAttribute('aria-selected') === 'true');
    const abierta = () => !lista.hidden;
    const decir = t => { if (voz) { voz.textContent = ''; setTimeout(() => { voz.textContent = t; }, 30); } };

    const activar = o => {
      if (activa) activa.classList.remove('is-activa');
      activa = o || null;
      if (activa) {
        activa.classList.add('is-activa');
        input.setAttribute('aria-activedescendant', activa.id);
        // Solo dentro de la lista (block: 'nearest' no mueve la página si la opción ya se ve).
        const r = activa.getBoundingClientRect(), l = lista.getBoundingClientRect();
        if (r.top < l.top) lista.scrollTop -= l.top - r.top + 4;
        else if (r.bottom > l.bottom) lista.scrollTop += r.bottom - l.bottom + 4;
      } else input.removeAttribute('aria-activedescendant');
    };

    // Alto de la lista: lo que queda visible bajo el campo (con teclado en pantalla, visualViewport es más bajo).
    const ajustar = () => {
      if (!abierta()) return;
      const vv = window.visualViewport;
      const fondo = vv ? vv.offsetTop + vv.height : innerHeight;
      const libreAbajo = fondo - campo.getBoundingClientRect().bottom - 12;
      lista.style.maxHeight = `${Math.max(168, Math.min(tactil() ? 300 : 320, libreAbajo))}px`;
    };
    // En móvil, el campo sube al borde superior para que la lista quepa sobre el teclado.
    const acomodar = () => {
      if (!abierta()) return;
      const r = campo.getBoundingClientRect();
      const vv = window.visualViewport;
      const alto = vv ? vv.height : innerHeight;
      // (en móvil la cabecera fija ocupa ~68 px; scroll-padding-top de marco.css deja el campo justo bajo ella)
      // Se sube el grupo completo (con su pregunta), no solo el campo.
      if (tactil() ? (r.top < 60 || r.top > 150) : (lista.getBoundingClientRect().bottom > alto)) {
        (tactil() ? (raiz.closest('fieldset') || campo) : lista).scrollIntoView({ block: tactil() ? 'start' : 'nearest', behavior: reducido ? 'auto' : 'smooth' });
      }
      ajustar();
    };

    const filtrar = () => {
      const q = input.value;
      const hay = !!normalizar(q);
      opciones.forEach(o => { o.hidden = hay && !coincide(o.textContent, q); });
      seps.forEach(s => { s.hidden = hay; });
      const sinNada = hay && opciones.every(o => o.hidden);
      optLibre.hidden = !sinNada || !limpiarLibre(q);
      if (!optLibre.hidden) optLibre.querySelector('b').textContent = limpiarLibre(q);
      optLibre.querySelector('i').textContent = raiz.dataset.libre || 'otra opción';
      raiz.classList.toggle('bs-filtrando', hay);
      activar(hay ? visibles()[0] : null);
    };

    const abrir = () => {
      if (abierta()) return;
      lista.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      raiz.classList.add('bs-abierta');
      lista.scrollTop = 0;
      ajustar();
      requestAnimationFrame(acomodar);
      if (tactil()) setTimeout(acomodar, 350); // después de que aparece el teclado
    };
    const cerrar = () => {
      if (!abierta()) return;
      lista.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      raiz.classList.remove('bs-abierta');
      activar(null);
    };

    const pintarTags = () => {
      const items = elegidas().map(o => ({ valor: o.dataset.valor, texto: o.textContent.trim() }));
      if (libre) items.push({ valor: '', texto: `${raiz.dataset.librePre || 'Otra'}: ${libre}`, libre: true });
      tags.replaceChildren(...items.map(it => {
        const li = document.createElement('li');
        li.className = 'bs-tag' + (it.libre ? ' bs-tag-libre' : '');
        const t = document.createElement('span');
        t.textContent = it.texto;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'bs-x';
        x.setAttribute('aria-label', `Quitar ${it.texto}`);
        x.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#x"/></svg>';
        x.dataset.valor = it.valor;
        if (it.libre) x.dataset.libre = '1';
        li.append(t, x);
        return li;
      }));
      tags.hidden = !items.length;
      raiz.classList.toggle('bs-con-tags', !!items.length);
    };
    const cambio = () => { pintarTags(); alCambiar(); };

    const alternar = o => {
      const si = o.getAttribute('aria-selected') !== 'true';
      o.setAttribute('aria-selected', String(si));
      decir(`${o.textContent.trim()} ${si ? 'agregado' : 'quitado'}. ${elegidas().length + (libre ? 1 : 0)} elegidos.`);
      if (normalizar(input.value)) { input.value = ''; filtrar(); activar(o); }
      cambio();
    };
    const usarLibre = () => {
      const t = limpiarLibre(input.value);
      if (!t) return;
      libre = t;
      input.value = '';
      filtrar();
      decir(`${raiz.dataset.librePre || 'Otra'}: ${t}, agregado.`);
      cambio();
    };
    const elegir = o => (o === optLibre ? usarLibre() : alternar(o));

    input.addEventListener('focus', () => { if (!sinAbrir) abrir(); });
    input.addEventListener('click', abrir);
    input.addEventListener('input', () => { abrir(); filtrar(); });
    input.addEventListener('keydown', e => {
      const vis = visibles();
      const i = vis.indexOf(activa);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!abierta()) { abrir(); activar(vis[e.key === 'ArrowDown' ? 0 : vis.length - 1]); return; }
        const sig = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(vis.length - 1, i + 1)) : (i <= 0 ? 0 : i - 1);
        activar(vis[sig]);
      } else if (e.key === 'Enter') {
        // Enter nunca envía el formulario mientras se busca o la lista está abierta.
        if (abierta() && activa) { e.preventDefault(); elegir(activa); } else if (abierta() || input.value.trim()) { e.preventDefault(); abrir(); }
      } else if (e.key === 'Escape') {
        if (abierta()) { e.preventDefault(); cerrar(); } else if (input.value) { e.preventDefault(); input.value = ''; filtrar(); }
      } else if (e.key === 'Tab') cerrar();
    });

    // Al tocar o hacer clic en una opción el foco se queda en el campo (patrón combobox): se puede seguir escribiendo
    // y la lista ya está dimensionada para el alto visible sobre el teclado.
    lista.addEventListener('mousedown', e => e.preventDefault());
    lista.addEventListener('click', e => {
      const o = e.target.closest('[role="option"]');
      if (!o || o.hidden) return;
      activar(o);
      elegir(o);
    });
    tags.addEventListener('click', e => {
      const x = e.target.closest('.bs-x');
      if (!x) return;
      const idx = [...tags.children].indexOf(x.closest('li'));
      if (x.dataset.libre) { decir(`${raiz.dataset.librePre || 'Otra'}: ${libre}, quitado.`); libre = ''; }
      else { const o = opciones.find(op => op.dataset.valor === x.dataset.valor); o.setAttribute('aria-selected', 'false'); decir(`${o.textContent.trim()} quitado.`); }
      cambio();
      // El foco pasa a la etiqueta que quedó en ese lugar (o la anterior); sin etiquetas, al campo.
      const destino = tags.children[Math.min(idx, tags.children.length - 1)];
      if (destino) destino.querySelector('.bs-x').focus(); else { sinAbrir = true; input.focus({ preventScroll: true }); sinAbrir = false; }
    });
    // Cierra al tocar o enfocar fuera.
    document.addEventListener('pointerdown', e => { if (!raiz.contains(e.target)) cerrar(); });
    document.addEventListener('focusin', e => { if (!raiz.contains(e.target)) cerrar(); });
    if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (abierta() && tactil()) acomodar(); });
    addEventListener('resize', ajustar);

    filtrar();
    pintarTags();
    const api = {
      input,
      // Foco sin abrir la lista (al marcar un error, para que se lea el mensaje).
      enfocar: () => { sinAbrir = true; input.focus(); sinAbrir = false; },
      valores: () => elegidas().map(o => o.dataset.valor),
      libre: () => libre,
      cerrar,
      vaciar: () => { opciones.forEach(o => o.setAttribute('aria-selected', 'false')); libre = ''; input.value = ''; filtrar(); pintarTags(); }
    };
    raiz.buscador = api;
    return api;
  };
})();
