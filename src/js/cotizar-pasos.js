/**
 * Formularios por pasos de flotas, responsabilidad civil, obras y seguros para el equipo: <form data-envio data-pasos>.
 * Se carga ANTES de sitio.js. Aquí se validan las preguntas y se cambia de paso; el último paso (empresa, nombre y
 * celular), el envío a /api/contacto, la medición y el mensaje final siguen en sitio.js, igual que en los demás formularios.
 *
 * Marcado: [data-paso] cada paso · fieldset[data-pregunta][data-msg] grupo obligatorio de radios o casillas ·
 * [data-varios] casilla que viaja en un arreglo (sitio.js) · [data-si="clave=A|B;otra=C"] se ve solo si se cumple todo
 * (sus controles quedan desactivados mientras no se ve) · [data-no-se="id"] casilla que reemplaza a ese campo.
 * Para usarlo en otra página basta copiar el formulario; una casilla puede venir marcada con `checked`.
 */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const hoy = (mas = 0) => { const d = new Date(); d.setFullYear(d.getFullYear() + mas); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };

  $$('form[data-pasos]').forEach(form => {
    const pasos = $$('[data-paso]', form);
    const marcas = $$('.pt-pasos li', form);
    const caja = form.parentElement;
    let actual = 0;

    const elegidos = clave => $$(`[name="${clave}"]`, form).filter(i => i.checked).map(i => i.value);
    const cumple = regla => regla.split(';').every(r => {
      const [clave, valores] = r.split('=');
      return elegidos(clave).some(v => valores.split('|').includes(v));
    });
    const aplicar = () => {
      $$('[data-si]', form).forEach(el => {
        const ver = cumple(el.dataset.si);
        el.hidden = !ver;
        $$('input, select', el).forEach(c => { if (c.disabled === ver) c.disabled = !ver; });
      });
      $$('[data-no-se]', form).forEach(c => { document.getElementById(c.dataset.noSe).disabled = c.checked; });
    };

    const error = (el, msg) => {
      const c = el.closest('.t-input-wrap');
      c.classList.toggle('is-error', !!msg);
      const ctl = el.matches('fieldset') ? null : el;
      if (ctl) { if (msg) ctl.setAttribute('aria-invalid', 'true'); else ctl.removeAttribute('aria-invalid'); }
      $('.t-error-msg', c).textContent = msg || '';
    };
    const montoOk = v => { const n = Number(v.replace(/[.\s]/g, '')); return /^[\d.\s]+$/.test(v) && n >= 1 && n <= 1000000; };
    const grupoOk = g => {
      const monto = $('[data-monto]', g);
      return monto && !monto.disabled ? montoOk(monto.value.trim()) : $$('input', g).some(i => i.checked);
    };
    // Campo con <datalist> (comuna): si la lista cargó, lo escrito tiene que estar en ella, sin importar tildes ni mayúsculas.
    const plano = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
    const enLista = (i, v) => !i.list || !i.list.options.length || [...i.list.options].some(o => plano(o.value) === plano(v));
    const campoOk = i => {
      const v = i.value.trim();
      if (!v) return !i.required && !(i.validity && i.validity.badInput);
      if (!enLista(i, v)) return false;
      return !('fechaFutura' in i.dataset) || (v >= hoy() && v <= hoy(2));
    };
    // Devuelve los controles con error del paso, en el orden en que se ven.
    const revisar = paso => $$('fieldset[data-pregunta], input.t-input:not([data-monto]), select', paso).filter(el => {
      if (el.disabled || el.closest('[hidden]')) return false;
      const ok = el.matches('fieldset') ? grupoOk(el) : campoOk(el);
      error(el, ok ? '' : el.dataset.msg);
      return !ok;
    });
    const enfocar = el => {
      let c = el.matches('fieldset') ? $('input:not(:disabled)', el) : el;
      // Con mouse, sitio.js reemplaza el <select> por un botón propio.
      if (c.matches('select') && c.nextElementSibling && c.nextElementSibling.matches('.sel-btn')) c = c.nextElementSibling;
      c.focus({ preventScroll: true });
      el.closest('.t-input-wrap').scrollIntoView({ block: 'center' });
    };
    const ir = (n, conFoco = true) => {
      actual = n;
      pasos.forEach((p, i) => { p.hidden = i !== n; });
      marcas.forEach((m, i) => { m.classList.toggle('hecho', i < n); if (i === n) m.setAttribute('aria-current', 'step'); else m.removeAttribute('aria-current'); });
      if (!conFoco) return;
      $('h3', pasos[n]).focus({ preventScroll: true });
      const y = caja.getBoundingClientRect().top;
      if (y < 0 || y > innerHeight / 2) caja.scrollIntoView({ block: 'start' });
    };
    const avanzar = () => {
      const malos = revisar(pasos[actual]);
      if (malos.length) { enfocar(malos[0]); return; }
      ir(actual + 1);
    };

    form.addEventListener('change', e => {
      aplicar();
      const g = e.target.closest('fieldset[data-pregunta]');
      if (g && grupoOk(g)) error(g, '');
      else if (e.target.matches('.t-input') && !g && campoOk(e.target)) error(e.target, '');
    });
    form.addEventListener('input', e => { const g = e.target.matches('[data-monto]') && e.target.closest('fieldset'); if (g && grupoOk(g)) error(g, ''); });
    $$('[data-siguiente]', form).forEach(b => b.addEventListener('click', avanzar));
    $$('[data-volver]', form).forEach(b => b.addEventListener('click', () => ir(actual - 1)));
    // Enter en un paso intermedio avanza en vez de enviar (este listener corre antes que el de sitio.js).
    form.addEventListener('submit', e => {
      if (actual < pasos.length - 1) { e.preventDefault(); e.stopImmediatePropagation(); avanzar(); }
    }, true);
    // El servidor rechazó respuestas de un paso anterior: se vuelve a ese paso y se marcan.
    form.addEventListener('campos-invalidos', e => {
      const malos = $$('fieldset[data-pregunta], .t-input', form).filter(el => e.detail.includes(el.dataset.pregunta || el.name) && !(el.matches('.t-input') && el.closest('fieldset[data-pregunta]')));
      const primero = malos[0] && pasos.indexOf(malos[0].closest('[data-paso]'));
      if (!malos.length || primero === actual) return;
      ir(primero, false);
      malos.forEach(el => error(el, el.dataset.msg));
      enfocar(malos[0]);
    });

    $$('[data-fecha-futura]', form).forEach(i => { i.min = hoy(); i.max = hoy(2); });
    aplicar();
    ir(0, false);
    // Al volver con «Atrás» el navegador puede restaurar lo elegido sin avisar.
    addEventListener('pageshow', aplicar);
  });
})();
