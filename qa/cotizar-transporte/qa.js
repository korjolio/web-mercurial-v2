// QA en navegador (Playwright) del cotizador de transporte /cotizar-transporte (16-12-2026): las 4 ramas, cada paso,
// en móvil (390×844) y desktop (1440×900). El POST a /api/contacto se INTERCEPTA con route.fulfill: nunca llega al
// servidor ni sale un lead. Analítica y píxeles bloqueados (todo lo que no es localhost se aborta).
//   PORT=3995 node server.js &
//   node qa/cotizar-transporte/qa.js http://localhost:3995
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:3995';
const OUT = __dirname + '/capturas/';
const R = { fallas: [], alturas: {}, envios: [], capa: [] };
const falla = m => { R.fallas.push(m); console.log('FALLA:', m); };
const hoyMas = d => { const t = new Date(); t.setDate(t.getDate() + d); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };

(async () => {
  const b = await chromium.launch();
  for (const [vp, tag, mob] of [[{ width: 390, height: 844 }, 'movil', true], [{ width: 1440, height: 900 }, 'desktop', false]]) {
    const nuevo = async (respuesta = () => ({ status: 200, body: { success: true } })) => {
      const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob, locale: 'es-CL' });
      await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
      await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
      // POST interceptado: nunca llega a server.js.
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
      return p;
    };
    const elegir = async (p, sel, v) => {
      const bt = p.locator(`${sel} + .sel-btn`);
      if (!mob && await bt.count()) { await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); }
      else await p.selectOption(sel, { label: v });
    };
    const continuar = p => p.click('#form-transporte button[type=submit]');
    const buscar = async (p, sel, texto) => { await p.click(sel); await p.fill(sel, texto); await p.keyboard.press('Enter'); };
    const paso = p => p.evaluate(() => { const v = [...document.querySelectorAll('.pt-paso')].find(x => !x.hidden); return { id: v.dataset.paso, alto: Math.round(v.getBoundingClientRect().height) }; });
    const medir = async (p, rama, nombre) => {
      const m = await paso(p);
      const k = `${tag} · ${rama} · ${nombre}`;
      R.alturas[k] = m.alto;
      if (mob && m.alto > 900) falla(`${k}: el paso mide ${m.alto} px (> 900)`);
      return m;
    };
    const foto = async (p, nombre) => {
      await p.waitForTimeout(350);
      const estilo = await p.addStyleTag({ content: '.saltar{display:none!important} header.nav,.util{position:static!important}' });
      const caja = await p.locator('#contacto').evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; });
      await p.screenshot({ path: `${OUT}${tag}-${nombre}.png`, fullPage: true, clip: { x: Math.max(0, caja.x - 8), y: Math.max(0, caja.y - 8), width: caja.width + 16, height: caja.height + 16 } });
      await estilo.evaluate(e => e.remove());
      const d = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (d > 0) falla(`${tag} ${nombre}: desborde horizontal ${d} px`);
    };
    const contratante = async (p, rama) => {
      await medir(p, rama, '4-contratante-vacio');
      await foto(p, `${rama}-4-contratante-vacio`);
      await p.check('input[name=tipo_persona][value="juridica"]', { force: true });
      await p.fill('#c-rut', '76826322-1'); await p.fill('#c-empresa', 'Empresa Prueba SpA');
      await p.fill('#c-nombre', 'Cliente Prueba'); await p.fill('#c-tel', '+56 9 6000 0001'); await p.fill('#c-correo', 'prueba@example.com');
      await elegir(p, '#c-aseg', 'No tengo seguro');
      await medir(p, rama, '4-contratante-lleno');
      await foto(p, `${rama}-4-contratante-lleno`);
    };
    const cargaComun = async (p, rama, nacional) => {
      await medir(p, rama, '2-carga-vacio');
      await foto(p, `${rama}-2-carga-vacio`);
      // Buscador (16-12-2026): escribir y Enter elige la primera coincidencia; sin coincidencias, el texto libre.
      await buscar(p, '#c-materias', 'alim');
      await buscar(p, '#c-materias', 'texti');
      if (rama === 'importacion') await buscar(p, '#c-materias', 'Paneles solares');
      await p.keyboard.press('Escape');
      await medir(p, rama, '2-carga-elegidas');
      if (nacional) await p.check('input[name=robo][value="No"]', { force: true });
      await p.click('#mas-carga summary');
      await buscar(p, '#c-embalaje', nacional ? 'pallet' : 'full');
      if (rama === 'anual') { await buscar(p, '#c-embalaje', 'carton'); await buscar(p, '#c-embalaje', 'maxisacos'); }
      await p.keyboard.press('Escape');
      if (rama === 'anual') await p.check('input[name=coberturas][value="Bamboleo / soltura de amarras"]', { force: true });
      await medir(p, rama, '2-carga-lleno');
      await foto(p, `${rama}-2-carga-lleno`);
      await continuar(p);
    };

    for (const rama of ['anual', 'viaje', 'importacion', 'exportacion']) {
      const p = await nuevo(c => ({ status: 200, body: c.ref === 'POLIZA-ANUAL' ? { success: true, clasificacion: 'online' } : { success: true } }));
      await p.goto(`${BASE}/cotizar-transporte?utm_source=google&utm_medium=cpc&utm_campaign=qa-${rama}`, { waitUntil: 'networkidle' });
      const pag = await p.evaluate(() => ({ total: document.documentElement.scrollHeight, topTarjeta: Math.round(document.querySelector('#contacto').getBoundingClientRect().top + scrollY) }));
      R.alturas[`${tag} · página (total)`] = pag.total; R.alturas[`${tag} · inicio de la tarjeta`] = pag.topTarjeta;
      if (rama === 'anual') await p.screenshot({ path: `${OUT}${tag}-0-pantalla.png` });
      // Paso 1 vacío → error; la UTM ya marcó la tarjeta de la rama (salvo «qa-anual»: anual sí lo sugiere).
      const marcada = await p.locator('input[name=rama]:checked').getAttribute('value').catch(() => null);
      if (marcada !== rama) falla(`${tag}: la UTM qa-${rama} no preseleccionó la tarjeta (${marcada})`);
      await medir(p, rama, '1-tipo');
      await p.check(`input[name=rama][value="${rama}"]`, { force: true });
      await foto(p, `${rama}-1-tipo`);
      await continuar(p);
      if ((await paso(p)).id !== 'carga') falla(`${tag} ${rama}: no pasó a carga`);
      // Carga: vacío → errores, no avanza.
      await continuar(p);
      if ((await paso(p)).id !== 'carga' || !await p.locator('#g-materias.is-error').count()) falla(`${tag} ${rama}: carga vacía no marca error`);
      await foto(p, `${rama}-2-carga-errores`);
      await cargaComun(p, rama, rama === 'anual' || rama === 'viaje');
      const id3 = (await paso(p)).id;
      if (id3 !== { anual: 'camiones', viaje: 'viaje', importacion: 'embarque', exportacion: 'embarque' }[rama]) falla(`${tag} ${rama}: paso 3 inesperado ${id3}`);
      await medir(p, rama, `3-${id3}-vacio`);
      await continuar(p);
      await foto(p, `${rama}-3-${id3}-errores`);
      if (rama === 'anual') {
        await elegir(p, '#u_tipo_0', 'Camión'); await p.fill('#u_marca_0', 'Volvo'); await p.fill('#u_anio_0', '2019'); await p.fill('#u_cantidad_0', '2');
        await elegir(p, '#u_monto_0', 'UF 1.500');
        await p.click('#agregar-unidad');
        await elegir(p, '#u_tipo_1', 'Rampla'); await p.fill('#u_marca_1', 'Randon'); await p.fill('#u_anio_1', '2015'); await elegir(p, '#u_monto_1', 'UF 1.000');
        await p.fill('#c-anual', '1000');
        await continuar(p);
        if (!/menor que la carga máxima de un camión \(UF 1\.500\)/.test(await p.locator('#c-anual').locator('xpath=..').textContent())) falla(`${tag}: anual < carga máxima por camión no se marca`);
        await p.fill('#c-anual', '120000');
      } else if (rama === 'viaje') {
        await elegir(p, '#c-o-region', 'Metropolitana'); await p.fill('#c-o-ciudad', 'Quilicura');
        await elegir(p, '#c-d-region', 'Los Lagos'); await p.fill('#c-d-ciudad', 'Puerto Montt');
        await p.fill('#c-fecha-viaje', hoyMas(7)); await p.fill('#c-monto', '1500');
        await elegir(p, '#c-vehiculo', 'Camión');
      } else {
        await p.check('input[name=medio][value="Marítimo"]', { force: true });
        await p.fill('#c-pais', rama === 'importacion' ? 'China' : 'Corea del Sur');
        if (rama === 'exportacion') await elegir(p, '#c-incoterm', 'CIF');
        const varios = rama === 'exportacion';
        await p.check(`input[name=frecuencia][value="${varios ? 'varios' : 'uno'}"]`, { force: true });
        await p.fill('#c-valor', '80000');
        if (varios) { await elegir(p, '#c-embarques', '6 a 12'); await p.fill('#c-valor-anual', '700000'); }
        else await p.fill('#c-fecha-emb', hoyMas(30));
      }
      await medir(p, rama, `3-${id3}-lleno`);
      await foto(p, `${rama}-3-${id3}-lleno`);
      await continuar(p);
      if ((await paso(p)).id !== 'contratante') falla(`${tag} ${rama}: no pasó a contratante`);
      // Volver mantiene el estado.
      await p.click('.pt-volver');
      const conserva = rama === 'anual' ? await p.inputValue('#c-anual') : rama === 'viaje' ? await p.inputValue('#c-monto') : await p.inputValue('#c-valor');
      if (!conserva) falla(`${tag} ${rama}: Volver perdió los datos`);
      await continuar(p);
      await contratante(p, rama);
      await continuar(p);
      await p.locator('.exito:not([hidden])').waitFor({ timeout: 5000 });
      await p.waitForTimeout(500);
      await foto(p, `${rama}-5-exito`);
      const capa = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'formulario_enviado'));
      R.capa.push({ tag, rama, capa });
      const ref = { anual: 'POLIZA-ANUAL', viaje: 'VIAJE-ESPECIFICO', importacion: 'IMPORTACION', exportacion: 'EXPORTACION' }[rama];
      if (capa.length !== 1 || capa[0].insurance_type !== ref || capa[0].form_tipo !== 'carga') falla(`${tag} ${rama}: dataLayer inesperado ${JSON.stringify(capa)}`);
      const env = R.envios.filter(e => e.tag === tag && e.cuerpo.ref === ref).pop();
      if (!env) falla(`${tag} ${rama}: no hubo POST`);
      else {
        const c = env.cuerpo;
        if (c.tipo !== 'carga' || c.telefono !== '+56 9 6000 0001' || c.rut !== '76.826.322-1' || c.asegura_hoy !== 'No aseguro') falla(`${tag} ${rama}: contacto del payload ${JSON.stringify(c)}`);
        if (JSON.stringify(c.materias) !== '["Alimentos","Textiles"]') falla(`${tag} ${rama}: materias ${JSON.stringify(c.materias)}`);
        if (rama === 'anual' && (c.unidades.length !== 2 || c.monto_anual_uf !== 120000 || c.monto_viaje_uf !== 1500 || c.robo !== 'No' || c.coberturas.length !== 1
          || c.embalaje !== 'Cajas de cartón, Pallets, Otro: maxisacos' || c.materia_otra !== '')) falla(`${tag}: payload anual ${JSON.stringify(c)}`);
        if (rama === 'importacion' && c.embalaje !== 'Full container') falla(`${tag}: embalaje importación ${c.embalaje}`);
        if (rama === 'viaje' && (c.destino_region !== 'Los Lagos' || c.monto_uf !== 1500 || c.vehiculo !== 'Camión' || 'unidades' in c)) falla(`${tag}: payload viaje ${JSON.stringify(c)}`);
        if (rama === 'importacion' && (c.frecuencia !== 'uno' || !c.fecha_embarque || 'incoterm' in c || c.materia_otra !== 'Paneles solares' || 'robo' in c)) falla(`${tag}: payload importación ${JSON.stringify(c)}`);
        if (rama === 'exportacion' && (c.incoterm !== 'CIF' || c.valor_anual_usd !== 700000 || c.embarques !== '6 a 12' || 'fecha_embarque' in c)) falla(`${tag}: payload exportación ${JSON.stringify(c)}`);
      }
      const txt = await p.locator('.pt-exito-txt').textContent();
      if (rama === 'anual' ? !/de lunes a viernes de 9:00 a 18:30/.test(txt) : !/Recibimos tus datos/.test(txt)) falla(`${tag} ${rama}: texto de éxito ${txt}`);
      // Paso del tiempo: el éxito sigue igual a los 10 s.
      if (rama === 'anual') { await p.waitForTimeout(10000); if (!await p.locator('.exito:not([hidden])').count()) falla(`${tag}: el éxito desapareció a los 10 s`); }
      if (p.errores.length) falla(`${tag} ${rama}: errores de consola ${p.errores.slice(0, 3)}`);
      await p.context().close();
    }

    // ?tipo= abre directo el paso 2; error del servidor en «embalaje» vuelve al paso de carga y abre «Más detalles».
    {
      const p = await nuevo(() => ({ status: 400, body: { success: false, message: 'Hay datos incompletos o inválidos. Revisa el formulario.', fields: ['embalaje'] } }));
      await p.goto(`${BASE}/cotizar-transporte?tipo=viaje`, { waitUntil: 'networkidle' });
      if ((await paso(p)).id !== 'carga') falla(`${tag}: ?tipo=viaje no abrió el paso 2`);
      await buscar(p, '#c-materias', 'herram'); await p.keyboard.press('Escape');
      await p.check('input[name=robo][value="Sí"]', { force: true });
      await continuar(p);
      await elegir(p, '#c-o-region', 'Valparaíso'); await elegir(p, '#c-d-region', 'Biobío');
      await p.fill('#c-fecha-viaje', hoyMas(3)); await p.fill('#c-monto', '800'); await elegir(p, '#c-vehiculo', 'Rampla');
      await continuar(p);
      await p.fill('#c-rut', '22.222.222-2'); await p.check('input[name=tipo_persona][value="natural"]', { force: true });
      // Persona natural: sin «Nombre de contacto» (se copia del nombre completo).
      await p.fill('#c-empresa', 'Cliente Prueba'); await p.fill('#c-tel', '960000002'); await p.fill('#c-correo', 'prueba@example.com');
      await continuar(p);
      await p.locator('.aviso:not([hidden])').waitFor({ timeout: 5000 });
      if ((await paso(p)).id !== 'carga' || !await p.locator('#mas-carga[open]').count()) falla(`${tag}: error del servidor no volvió a carga ni abrió «Más detalles»`);
      await foto(p, 'error-servidor');
      // Volver desde el paso 2 lleva a elegir otro tipo.
      await p.click('.pt-volver');
      if ((await paso(p)).id !== 'tipo') falla(`${tag}: Volver desde el paso 2 no lleva al tipo`);
      await p.context().close();
    }
  }
  fs.writeFileSync(__dirname + '/qa-resultado.json', JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R.alturas, null, 2));
  console.log('fallas:', R.fallas.length ? R.fallas : 'ninguna', '· envíos interceptados:', R.envios.length);
  await b.close();
})();
