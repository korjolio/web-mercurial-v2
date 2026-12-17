// QA en navegador (Playwright) del buscador con selector de /cotizar-transporte (16-12-2026): «¿Qué transportas?» y
// «Embalaje», más el paso de camiones sin «Máximo por viaje» y «¿Cómo aseguras hoy?». Móvil 390×844 y desktop 1440×900.
// El POST a /api/contacto se INTERCEPTA con route.fulfill (nunca sale un lead); todo lo que no es localhost se aborta.
//   PORT=3995 node server.js &
//   node qa/cotizar-transporte/buscador.js http://localhost:3995            # capturas y chequeos (después)
//   node qa/cotizar-transporte/buscador.js http://localhost:3996 antes      # solo alturas, contra main (chips)
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:3995';
const MODO = process.argv[3] || 'despues';
const OUT = __dirname + '/capturas/';
const R = { modo: MODO, fallas: [], alturas: {}, chequeos: {}, envios: [] };
const falla = m => { R.fallas.push(m); console.log('FALLA:', m); };

(async () => {
  const b = await chromium.launch();
  for (const [vp, tag, mob] of [[{ width: 390, height: 844 }, 'movil', true], [{ width: 1440, height: 900 }, 'desktop', false]]) {
    const nuevo = async (url, respuesta = () => ({ status: 200, body: { success: true, clasificacion: 'suscripcion' } })) => {
      const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob, locale: 'es-CL' });
      await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
      await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
      await ctx.route('**/api/contacto', r => {
        const cuerpo = JSON.parse(r.request().postData() || '{}');
        R.envios.push({ tag, cuerpo });
        const { status, body } = respuesta(cuerpo);
        return r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      });
      const p = await ctx.newPage();
      p.errores = [];
      p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) p.errores.push(m.text()); });
      p.on('pageerror', e => p.errores.push(String(e)));
      await p.goto(BASE + url, { waitUntil: 'networkidle' });
      await p.addStyleTag({ content: '.saltar{display:none!important}' });
      return p;
    };
    const alto = p => p.evaluate(() => Math.round([...document.querySelectorAll('.pt-paso')].find(x => !x.hidden).getBoundingClientRect().height));
    const medir = async (p, k) => { R.alturas[`${tag} · ${k}`] = await alto(p); };
    const desborde = async (p, k) => { const d = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (d > 0) falla(`${tag} ${k}: desborde horizontal ${d} px`); };
    // Tarjeta completa (paso cerrado) o la pantalla tal cual la ve la persona (lista abierta).
    const fotoTarjeta = async (p, nombre) => {
      await p.waitForTimeout(300);
      const estilo = await p.addStyleTag({ content: 'header.nav,.util{position:static!important}' });
      const caja = await p.locator('#contacto').evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; });
      await p.screenshot({ path: `${OUT}bs-${tag}-${nombre}.png`, fullPage: true, clip: { x: Math.max(0, caja.x - 8), y: Math.max(0, caja.y - 8), width: caja.width + 16, height: caja.height + 16 } });
      await estilo.evaluate(e => e.remove());
      await desborde(p, nombre);
    };
    const fotoPantalla = async (p, nombre) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}bs-${tag}-${nombre}.png` }); await desborde(p, nombre); };
    const continuar = p => p.click('#form-transporte button[type=submit]');

    if (MODO === 'antes') {
      // main (chips + «Ver más»): alturas del paso de carga y de camiones.
      for (const rama of ['anual', 'importacion']) {
        const p = await nuevo(`/cotizar-transporte?tipo=${rama}`);
        await medir(p, `${rama} · carga vacío`);
        await p.check('input[name=materias][value="Alimentos"]', { force: true }); await p.check('input[name=materias][value="Textiles"]', { force: true });
        await medir(p, `${rama} · carga 2 elegidas`);
        await p.click('#ver-mas');
        await medir(p, `${rama} · carga «Ver más» abierto`);
        if (rama === 'anual') {
          await p.click('#ver-mas');
          await p.check('input[name=robo][value="No"]', { force: true });
          await continuar(p);
          await p.selectOption('#u_tipo_0', { label: 'Camión' }); await p.fill('#u_marca_0', 'Volvo'); await p.fill('#u_anio_0', '2019'); await p.selectOption('#u_monto_0', '1500');
          await p.click('#agregar-unidad');
          await p.selectOption('#u_tipo_1', { label: 'Rampla' }); await p.fill('#u_marca_1', 'Randon'); await p.fill('#u_anio_1', '2015'); await p.selectOption('#u_monto_1', '1000');
          await p.fill('#c-viaje', '3000'); await p.fill('#c-anual', '120000');
          await medir(p, 'anual · camiones (2 unidades)');
        }
        await p.context().close();
      }
      continue;
    }

    /* ---------- «¿Qué transportas?» (póliza anual) ---------- */
    {
      const p = await nuevo('/cotizar-transporte?tipo=anual');
      const input = p.locator('#c-materias'), lista = p.locator('#lista-materias');
      await medir(p, 'anual · carga vacío');
      await fotoTarjeta(p, '1-vacio');
      if (await input.getAttribute('aria-expanded') !== 'false' || await lista.isVisible()) falla(`${tag}: la lista no parte cerrada`);

      // Al enfocar se abre; en móvil el campo sube bajo la cabecera para que la lista quepa sobre el teclado.
      await input.click();
      await p.waitForTimeout(700);
      if (await input.getAttribute('aria-expanded') !== 'true' || !await lista.isVisible()) falla(`${tag}: al enfocar no se abre la lista`);
      const pos = await p.evaluate(() => { const c = document.querySelector('#bs-materias .bs-campo').getBoundingClientRect(), l = document.querySelector('#lista-materias').getBoundingClientRect(); return { campo: Math.round(c.top), listaAbajo: Math.round(l.bottom), alto: Math.round(l.height), vh: innerHeight }; });
      R.chequeos[`${tag} · posición al abrir`] = pos;
      if (mob && (pos.campo < 60 || pos.campo > 150)) falla(`${tag}: el campo no subió bajo la cabecera (${pos.campo})`);
      if (pos.listaAbajo > pos.vh) falla(`${tag}: la lista queda bajo el borde de la pantalla (${pos.listaAbajo} > ${pos.vh})`);
      // Teclado en pantalla simulado (≈ 45 % de alto): la lista se ajusta al alto visible restante.
      if (mob) {
        const conTeclado = await p.evaluate(() => {
          const c = document.querySelector('#bs-materias .bs-campo').getBoundingClientRect();
          const visible = innerHeight * 0.55;
          return { quedaVisible: Math.round(visible - c.bottom), maxLista: 300 };
        });
        R.chequeos[`${tag} · espacio sobre el teclado`] = conTeclado;
        if (conTeclado.quedaVisible < 168) falla(`${tag}: con teclado quedan solo ${conTeclado.quedaVisible} px para la lista`);
      }
      const opts = await p.evaluate(() => [...document.querySelectorAll('#lista-materias [role=option]:not([hidden])')].map(o => Math.round(o.getBoundingClientRect().height)));
      if (Math.min(...opts) < 40) falla(`${tag}: opción de ${Math.min(...opts)} px (< 40)`);
      R.chequeos[`${tag} · alto mínimo de opción`] = Math.min(...opts);
      const sep = await p.evaluate(() => [...document.querySelectorAll('#lista-materias > li')].slice(0, 10).map(l => l.textContent.trim()));
      if (sep[0] !== 'Más comunes' || sep[1] !== 'Alimentos' || sep[9] !== 'Todos los tipos') falla(`${tag}: orden de la lista ${sep}`);
      await medir(p, 'anual · carga lista abierta');
      await fotoPantalla(p, '2-lista-abierta');

      // Filtrar «alim»: sin tildes ni mayúsculas.
      await input.fill('ALIM');
      const vis = await p.evaluate(() => [...document.querySelectorAll('#lista-materias [role=option]:not([hidden])')].map(o => o.textContent.trim()));
      if (vis.join('|') !== 'Alimentos|Alimentos congelados|Alimentos frescos|Alimentos a granel') falla(`${tag}: filtro «alim» → ${vis}`);
      await input.fill('alim');
      await fotoPantalla(p, '3-filtrando-alim');
      await input.fill('electronicos');
      if ((await p.evaluate(() => [...document.querySelectorAll('#lista-materias [role=option]:not([hidden])')].map(o => o.textContent.trim()))).join() !== 'Aparatos electrónicos') falla(`${tag}: «electronicos» no encuentra «Aparatos electrónicos»`);

      // Teclado: ↓ ↓ Enter elige la 2.ª coincidencia; aria-activedescendant; Escape cierra.
      await input.fill('alim');
      await p.keyboard.press('ArrowDown');
      const act = await input.getAttribute('aria-activedescendant');
      if (!act || await p.locator(`#${act}`).textContent() !== 'Alimentos congelados') falla(`${tag}: ↓ no activa la 2.ª opción (${act})`);
      await p.keyboard.press('Enter');
      if (await p.locator('#lista-materias [data-valor="Alimentos Congelados"]').getAttribute('aria-selected') !== 'true') falla(`${tag}: Enter no marca la opción`);
      if (await input.inputValue() !== '') falla(`${tag}: tras elegir no se limpia la búsqueda`);
      if (!await lista.isVisible()) falla(`${tag}: tras elegir se cerró la lista (debe seguir abierta para elegir otra)`);
      // Clic en otra opción (casilla).
      await p.locator('#lista-materias [data-valor="Textiles"]').click();
      await p.keyboard.press('Escape');
      if (await lista.isVisible() || await input.getAttribute('aria-expanded') !== 'false') falla(`${tag}: Escape no cierra`);
      const tags = await p.locator('#bs-materias .bs-tag span').allTextContents();
      if (tags.join('|') !== 'Alimentos congelados|Textiles') falla(`${tag}: etiquetas ${tags}`);
      await medir(p, 'anual · carga 2 elegidas');
      await fotoTarjeta(p, '4-dos-elegidas');
      // Área de toque de la x: 44 px de alto (se prueba el punto 4 px sobre la x visible).
      const toque = await p.evaluate(() => {
        const x = document.querySelector('#bs-materias .bs-x'), r = x.getBoundingClientRect();
        const arriba = document.elementFromPoint(r.left + r.width / 2, r.top - 4), abajo = document.elementFromPoint(r.left + r.width / 2, r.bottom + 4);
        return { visible: [Math.round(r.width), Math.round(r.height)], extendida: x.contains(arriba) && x.contains(abajo) };
      });
      R.chequeos[`${tag} · x de la etiqueta`] = toque;
      if (!toque.extendida) falla(`${tag}: la x no tiene área de toque extendida`);

      // Clic fuera cierra; Tab cierra.
      await input.click();
      await p.mouse.click(5, 5);
      if (await lista.isVisible()) falla(`${tag}: clic fuera no cierra`);
      await input.focus();
      if (!await lista.isVisible()) falla(`${tag}: foco no abre`);
      await p.keyboard.press('Tab');
      if (await lista.isVisible()) falla(`${tag}: Tab no cierra`);

      // Texto libre «otra».
      await input.click();
      await input.fill('otra');
      const libre = p.locator('#lista-materias .bs-libre');
      if (!await libre.isVisible() || (await libre.textContent()).trim() !== 'Usar «otra» como otra carga') falla(`${tag}: oferta de texto libre: ${await libre.textContent()}`);
      await fotoPantalla(p, '5-texto-libre-otra');
      await p.keyboard.press('Enter');
      await p.keyboard.press('Escape');
      const tags2 = await p.locator('#bs-materias .bs-tag span').allTextContents();
      if (tags2.join('|') !== 'Alimentos congelados|Textiles|Otra: otra') falla(`${tag}: etiquetas con libre ${tags2}`);
      await medir(p, 'anual · carga 2 + texto libre');
      await fotoTarjeta(p, '6-texto-libre-elegido');
      // Quitar con la x: el foco pasa a la etiqueta siguiente.
      await p.locator('#bs-materias .bs-x[aria-label="Quitar Textiles"]').click();
      const foco = await p.evaluate(() => document.activeElement.getAttribute('aria-label'));
      if (foco !== 'Quitar Otra: otra') falla(`${tag}: tras quitar, el foco quedó en ${foco}`);
      if (await p.locator('#lista-materias [data-valor="Textiles"]').getAttribute('aria-selected') !== 'false') falla(`${tag}: quitar no desmarca la opción`);

      // Error: sin ninguna materia no avanza; el foco va al campo sin abrir la lista.
      for (const x of await p.locator('#bs-materias .bs-x').all()) await p.locator('#bs-materias .bs-x').first().click();
      await continuar(p);
      await p.waitForTimeout(400);
      const err = await p.evaluate(() => ({ paso: [...document.querySelectorAll('.pt-paso')].find(x => !x.hidden).dataset.paso, msg: document.querySelector('#g-materias > .t-error-msg').textContent,
        foco: document.activeElement.id, abierta: !document.querySelector('#lista-materias').hidden, invalido: document.querySelector('#c-materias').getAttribute('aria-invalid') }));
      R.chequeos[`${tag} · error`] = err;
      if (err.paso !== 'carga' || !/al menos una carga/.test(err.msg) || err.foco !== 'c-materias' || err.abierta || err.invalido !== 'true') falla(`${tag}: error sin materias ${JSON.stringify(err)}`);
      await medir(p, 'anual · carga error');
      await fotoTarjeta(p, '7-error');
      // Al elegir, el error se va.
      await input.fill('herram'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
      if (await p.locator('#g-materias.is-error').count()) falla(`${tag}: elegir no limpia el error`);

      /* ---------- Embalaje (en «Más detalles»), selección múltiple + libre ---------- */
      await p.check('input[name=robo][value="No"]', { force: true });
      await p.click('#mas-carga summary');
      const emb = p.locator('#c-embalaje');
      await emb.click();
      await p.waitForTimeout(500);
      await fotoPantalla(p, '8-embalaje-abierto');
      await emb.fill('caj');
      const ve = await p.evaluate(() => [...document.querySelectorAll('#lista-embalaje [role=option]:not([hidden])')].map(o => o.textContent.trim()));
      if (ve.join('|') !== 'Cajas de cartón|Cajas de madera') falla(`${tag}: filtro embalaje «caj» → ${ve}`);
      await p.keyboard.press('Enter');
      await emb.fill('pallet'); await p.keyboard.press('Enter');
      await emb.fill('maxisacos, big bags');
      if ((await p.locator('#lista-embalaje .bs-libre').textContent()).trim() !== 'Usar «maxisacos big bags» como otro embalaje') falla(`${tag}: libre de embalaje ${await p.locator('#lista-embalaje .bs-libre').textContent()}`);
      await fotoPantalla(p, '9-embalaje-libre');
      await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
      await medir(p, 'anual · carga lleno (materia + embalaje)');
      await fotoTarjeta(p, '10-carga-lleno');
      // Paso del tiempo: nada cambia solo (1 s y 10 s).
      const antes = await p.evaluate(() => document.querySelector('#contacto').innerHTML.length);
      await p.waitForTimeout(1000);
      const a1 = await p.evaluate(() => document.querySelector('#contacto').innerHTML.length);
      await p.waitForTimeout(9000);
      const a10 = await p.evaluate(() => document.querySelector('#contacto').innerHTML.length);
      if (antes !== a1 || antes !== a10) falla(`${tag}: el paso cambió solo con el tiempo (${antes}/${a1}/${a10})`);

      /* ---------- Camiones sin «Máximo por viaje» ---------- */
      await continuar(p);
      const elegir = async (sel, v) => {
        const bt = p.locator(`${sel} + .sel-btn`);
        if (!mob && await bt.count()) { await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); }
        else await p.selectOption(sel, { label: v });
      };
      if (await p.locator('#c-viaje').count()) falla(`${tag}: sigue el campo «Máximo por viaje»`);
      await elegir('#u_tipo_0', 'Camión'); await p.fill('#u_marca_0', 'Volvo'); await p.fill('#u_anio_0', '2019'); await elegir('#u_monto_0', 'UF 1.500');
      await p.click('#agregar-unidad');
      await elegir('#u_tipo_1', 'Rampla'); await p.fill('#u_marca_1', 'Randon'); await p.fill('#u_anio_1', '2015'); await elegir('#u_monto_1', 'UF 2.500');
      await p.fill('#c-anual', '2000');
      await continuar(p);
      const msgAnual = await p.locator('#c-anual').locator('xpath=..').locator('.t-error-msg').textContent();
      if (!/no puede ser menor que la carga máxima de un camión \(UF 2\.500\)/.test(msgAnual)) falla(`${tag}: mensaje anual < camión: ${msgAnual}`);
      await fotoTarjeta(p, '11-camiones-error');
      await p.fill('#c-anual', '120000');
      await medir(p, 'anual · camiones (2 unidades)');
      await fotoTarjeta(p, '12-camiones-lleno');
      await continuar(p);
      // «¿Cómo aseguras hoy?»
      await p.check('input[name=tipo_persona][value="juridica"]', { force: true });
      await p.fill('#c-rut', '76826322-1'); await p.fill('#c-empresa', 'Empresa Prueba SpA');
      await p.fill('#c-nombre', 'Cliente Prueba'); await p.fill('#c-tel', '+56 9 6000 0001'); await p.fill('#c-correo', 'prueba@example.com');
      const textos = await p.evaluate(() => [...document.querySelectorAll('#c-aseg option')].map(o => o.textContent));
      if (textos.join('|') !== 'Elegir|Tengo mi propia póliza|Lo ve mi agente de aduana|Lo ve mi forwarder|Lo incluye mi proveedor|No tengo seguro') falla(`${tag}: opciones de «¿Cómo aseguras hoy?» ${textos}`);
      if (!mob) { const bt = p.locator('#c-aseg + .sel-btn'); await bt.scrollIntoViewIfNeeded(); await bt.click(); await fotoPantalla(p, '13-como-aseguras'); await p.keyboard.press('Escape'); }
      await elegir('#c-aseg', 'No tengo seguro');
      await fotoTarjeta(p, '14-tus-datos');
      await continuar(p);
      await p.locator('.exito:not([hidden])').waitFor({ timeout: 5000 });
      const c = R.envios.filter(e => e.tag === tag).pop().cuerpo;
      R.chequeos[`${tag} · payload anual`] = { materias: c.materias, materia_otra: c.materia_otra, embalaje: c.embalaje, monto_viaje_uf: c.monto_viaje_uf, monto_anual_uf: c.monto_anual_uf, asegura_hoy: c.asegura_hoy };
      if (JSON.stringify(c.materias) !== '["Herramientas"]' || c.materia_otra !== '' || c.embalaje !== 'Cajas de cartón, Pallets, Otro: maxisacos big bags'
        || c.monto_viaje_uf !== 2500 || c.monto_anual_uf !== 120000 || c.asegura_hoy !== 'No aseguro') falla(`${tag}: payload ${JSON.stringify(c)}`);
      const capa = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'formulario_enviado'));
      if (capa.length !== 1 || capa[0].insurance_type !== 'POLIZA-ANUAL' || capa[0].form_tipo !== 'carga') falla(`${tag}: dataLayer ${JSON.stringify(capa)}`);
      if (p.errores.length) falla(`${tag}: errores de consola ${p.errores.slice(0, 3)}`);
      await p.context().close();
    }

    /* ---------- Importación: textos de mercadería y texto libre como materia_otra ---------- */
    {
      const p = await nuevo('/cotizar-transporte?tipo=importacion');
      await medir(p, 'importacion · carga vacío');
      if (await p.getAttribute('#c-materias', 'placeholder') !== 'Busca o elige la mercadería') falla(`${tag}: placeholder de importación`);
      await p.click('#c-materias'); await p.fill('#c-materias', 'paneles solares');
      if ((await p.locator('#lista-materias .bs-libre').textContent()).trim() !== 'Usar «paneles solares» como otra mercadería') falla(`${tag}: libre importación`);
      await p.keyboard.press('Enter');
      await p.fill('#c-materias', 'alim'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
      await medir(p, 'importacion · carga 1 + texto libre');
      await fotoTarjeta(p, '15-importacion-carga');
      await continuar(p);
      if (await p.evaluate(() => [...document.querySelectorAll('.pt-paso')].find(x => !x.hidden).dataset.paso) !== 'embarque') falla(`${tag}: importación no avanzó con texto libre`);
      if (p.errores.length) falla(`${tag}: errores de consola ${p.errores.slice(0, 3)}`);
      await p.context().close();
    }
  }
  fs.writeFileSync(`${__dirname}/buscador-${MODO}.json`, JSON.stringify(R, null, 2));
  console.log(JSON.stringify({ alturas: R.alturas, chequeos: R.chequeos }, null, 2));
  console.log('fallas:', R.fallas.length ? R.fallas : 'ninguna', '· envíos interceptados:', R.envios.length);
  await b.close();
})();
