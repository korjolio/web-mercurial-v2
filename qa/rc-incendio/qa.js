// QA en navegador (Playwright) de la página de responsabilidad civil y del formulario de incendio (ex pyme).
// Contra server.js local en simulación: MAIL_DRY_RUN=1, MOTOR_LEADS_DRY_RUN=1 y CRM falso (qa/rc-incendio/crm-falso.js).
// Analítica y píxeles bloqueados. Nunca contra mercurial.cl.
//   node qa/rc-incendio/qa.js http://localhost:3995
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:3995';
const OUT = __dirname + '/capturas/';
const R = { fallas: [] };
const falla = m => { R.fallas.push(m); console.log('FALLA:', m); };

(async () => {
  const b = await chromium.launch();
  let n = 0;
  const nuevo = async (vp, mob) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob, locale: 'es-CL', extraHTTPHeaders: { 'X-Forwarded-For': `10.8.${++n}.1` } });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
    const p = await ctx.newPage();
    p.errores = []; p.envios = []; p.capa = [];
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) p.errores.push(m.text()); });
    p.on('pageerror', e => p.errores.push(String(e)));
    p.on('request', r => { if (/\/api\//.test(r.url()) && r.method() === 'POST') p.envios.push({ url: r.url(), cuerpo: JSON.parse(r.postData() || '{}') }); });
    return p;
  };
  const desborde = p => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  for (const [vp, tag, mob] of [[{ width: 1440, height: 900 }, 'desktop', false], [{ width: 390, height: 844 }, 'movil', true]]) {
    // ---------- 1. Página de responsabilidad civil ----------
    let p = await nuevo(vp, mob);
    await p.goto(BASE + '/seguros/responsabilidad-civil?utm_source=google&utm_medium=cpc&utm_campaign=rc-qa&gclid=Cj0KCQiAqa12345', { waitUntil: 'networkidle' });
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${OUT}rc-01-heroe-${tag}.png` });
    await p.screenshot({ path: `${OUT}rc-02-pagina-completa-${tag}.png`, fullPage: true });
    if (await desborde(p) > 0) falla(`rc ${tag}: desborde horizontal ${await desborde(p)} px`);
    // Menú con la página nueva
    if (!mob) {
      await p.click('#btn-seguros'); await p.waitForTimeout(500);
      await p.screenshot({ path: `${OUT}rc-03-menu-${tag}.png` });
      const enMenu = await p.isVisible('#menu-seguros a[href="/seguros/responsabilidad-civil"]');
      if (!enMenu) falla('rc desktop: no se ve en el menú');
      await p.keyboard.press('Escape');
    } else {
      await p.click('#hamb'); await p.waitForTimeout(500);
      await p.screenshot({ path: `${OUT}rc-03-menu-${tag}.png` });
      if (!await p.isVisible('#panel-movil a[href="/seguros/responsabilidad-civil"]')) falla('rc móvil: no se ve en el panel');
      await p.click('#hamb'); await p.waitForTimeout(400);
    }
    // Coberturas, para quién es y preguntas
    await p.locator('#coberturas').scrollIntoViewIfNeeded(); await p.waitForTimeout(700);
    await p.locator('#coberturas').screenshot({ path: `${OUT}rc-04-coberturas-${tag}.png` });
    await p.locator('#preguntas').scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
    await p.locator('#preguntas details').first().locator('summary').click(); await p.waitForTimeout(400);
    await p.locator('#preguntas').screenshot({ path: `${OUT}rc-05-preguntas-${tag}.png` });
    // Formulario: vacío → errores
    await p.locator('#cotizar').scrollIntoViewIfNeeded();
    await p.click('#cotizar button[type=submit]'); await p.waitForTimeout(500);
    const err = (await p.textContent('#b-err')).trim();
    if (!err) falla(`rc ${tag}: el envío vacío no muestra error`);
    await p.locator('#cotizar').screenshot({ path: `${OUT}rc-06-form-errores-${tag}.png` });
    // Celular fijo → error
    await p.fill('#b-empresa', 'Constructora QA SpA'); await p.fill('#b-tel', '22 345 6789');
    await p.click('#cotizar button[type=submit]'); await p.waitForTimeout(400);
    if (!/9 dígitos/.test(await p.textContent('#b-err'))) falla(`rc ${tag}: el fijo no muestra el error de celular`);
    await p.locator('#cotizar').screenshot({ path: `${OUT}rc-07-form-fijo-${tag}.png` });
    // Envío válido (simulación)
    await p.fill('#b-tel', '+56 9 8765 4321');
    await p.locator('#cotizar').screenshot({ path: `${OUT}rc-08-form-lleno-${tag}.png` });
    await p.click('#cotizar button[type=submit]');
    await p.waitForSelector('#cotizar .ok:not([hidden])', { timeout: 8000 }).catch(() => falla(`rc ${tag}: no aparece el «Listo»`));
    await p.waitForTimeout(500);
    await p.locator('#cotizar').screenshot({ path: `${OUT}rc-09-form-enviado-${tag}.png` });
    const env = p.envios.find(e => e.url.endsWith('/api/contacto'));
    R['rc-envio-' + tag] = env && { tipo: env.cuerpo.tipo, seguro: env.cuerpo.seguro, empresa: env.cuerpo.empresa, envio_id: !!env.cuerpo.envio_id, ultimo: env.cuerpo.atribucion && env.cuerpo.atribucion.ultimo };
    const capa = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'formulario_enviado'));
    R['rc-dataLayer-' + tag] = capa;
    if (!capa.length || capa[0].insurance_type !== 'Responsabilidad civil') falla(`rc ${tag}: dataLayer sin formulario_enviado de RC`);
    // Paso del tiempo: 10 s y 30 s después del envío la página sigue igual (sin errores ni saltos)
    for (const s of [10, 30]) {
      await p.waitForTimeout(s === 10 ? 10000 : 20000);
      await p.screenshot({ path: `${OUT}rc-10-tiempo-${s}s-${tag}.png` });
    }
    R['rc-errores-consola-' + tag] = p.errores;
    if (p.errores.length) falla(`rc ${tag}: errores de consola ${p.errores.join(' | ')}`);
    await p.context().close();

    // ---------- 2. Portada: tarjetas y selector ----------
    p = await nuevo(vp, mob);
    await p.goto(BASE + '/', { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
    await p.locator('#seguros').scrollIntoViewIfNeeded(); await p.waitForTimeout(900);
    await p.locator('#seguros').screenshot({ path: `${OUT}portada-01-cinco-seguros-${tag}.png` });
    if (await desborde(p) > 0) falla(`portada ${tag}: desborde ${await desborde(p)} px`);
    const opc = await p.$$eval('#b-seguro option', os => os.map(o => o.value));
    if (!opc.includes('Responsabilidad civil')) falla('portada: falta la opción RC');
    await p.locator('footer').screenshot({ path: `${OUT}portada-02-pie-${tag}.png` });
    if (p.errores.length) falla(`portada ${tag}: errores de consola ${p.errores.join(' | ')}`);
    await p.context().close();

    // ---------- 3. Incendio: CTA al formulario ----------
    p = await nuevo(vp, mob);
    await p.goto(BASE + '/seguros/incendio', { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
    const cta = p.locator('.aviso-pyme:not(.cierre) a[href="/cotizar-incendio"]');
    await cta.scrollIntoViewIfNeeded(); await p.waitForTimeout(600);
    await p.locator('.aviso-pyme:not(.cierre)').screenshot({ path: `${OUT}incendio-01-cta-${tag}.png` });
    await p.screenshot({ path: `${OUT}despues-incendio-${tag}.png`, fullPage: true });
    await cta.click(); await p.waitForURL('**/cotizar-incendio'); await p.waitForTimeout(600);
    if (p.errores.length) falla(`incendio ${tag}: errores de consola ${p.errores.join(' | ')}`);
    await p.context().close();

    // ---------- 4. Formulario de incendio (ex /cotizar-pyme) ----------
    p = await nuevo(vp, mob);
    // Entra por la URL vieja de un anuncio: debe terminar en /cotizar-incendio con la query intacta.
    await p.goto(BASE + '/cotizar-pyme?utm_source=meta&utm_medium=cpc&utm_campaign=incendio-qa&fbclid=IwAR0qa123456', { waitUntil: 'networkidle' });
    R['incendio-url-' + tag] = p.url();
    if (!p.url().endsWith('/cotizar-incendio?utm_source=meta&utm_medium=cpc&utm_campaign=incendio-qa&fbclid=IwAR0qa123456')) falla(`incendio ${tag}: la 301 no conservó la query (${p.url()})`);
    await p.waitForTimeout(700);
    R['incendio-fuente-' + tag] = await p.evaluate(() => [getComputedStyle(document.querySelector('.cp-title')).fontFamily, getComputedStyle(document.querySelector('#c_nombre')).fontFamily, [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family)]);
    if (!/Albert Sans/.test(R['incendio-fuente-' + tag][0]) || !/Albert Sans/.test(R['incendio-fuente-' + tag][1])) falla(`incendio ${tag}: la fuente no es Albert Sans`);
    if (R['incendio-fuente-' + tag][2].some(f => /Inter/.test(f))) falla(`incendio ${tag}: todavía carga Inter`);
    await p.screenshot({ path: `${OUT}incendio-02-inicio-${tag}.png` });
    await p.screenshot({ path: `${OUT}despues-incendio-form-completo-${tag}.png`, fullPage: true });
    if (await desborde(p) > 0) falla(`incendio form ${tag}: desborde ${await desborde(p)} px`);
    const elegir = async (id, v) => {
      const bt = p.locator(`#${id} + .sel-btn`);
      if (!mob && await bt.count()) { await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); }
      else await p.selectOption(`#${id}`, { label: v }).catch(() => p.selectOption(`#${id}`, v));
    };
    const combo = async (id, t) => { await p.locator(`#${id}`).scrollIntoViewIfNeeded(); await p.fill(`#${id}`, ''); await p.click(`#${id}`); await p.type(`#${id}`, t, { delay: 15 }); await p.waitForTimeout(200); };
    // Envío vacío → errores
    await p.click('#pyme_submit_btn'); await p.waitForTimeout(900);
    await p.screenshot({ path: `${OUT}incendio-03-errores-${tag}.png` });
    // Paso 1: contacto
    await p.fill('#c_nombre', 'Revisora'); await p.fill('#c_apellido', 'QA'); await p.fill('#c_email', 'qa@example.com'); await p.fill('#c_telefono', '+56 9 8765 4321');
    await p.locator('#sec-contacto').scrollIntoViewIfNeeded(); await p.locator('#sec-contacto').screenshot({ path: `${OUT}incendio-04-paso1-contacto-${tag}.png` });
    // Paso 2: contratante
    await p.fill('#rut', '76.826.322-1'); await p.fill('#razon_social', 'Ferretería QA SpA');
    await p.locator('#sec-contratante').screenshot({ path: `${OUT}incendio-05-paso2-contratante-${tag}.png` });
    // Paso 3: ubicación
    await elegir('tipo_ubicacion', 'Urbano');
    await p.fill('#direccion', 'Av. Prueba 123');
    await combo('comuna', 'providencia'); await p.locator('#comuna_list li[role=option]').first().click();
    await p.fill('#pisos', '2'); await elegir('muro', 'Concreto'); await elegir('techo', 'Concreto'); await elegir('antiguedad', 'Hasta 15 años');
    await combo('actividad', 'ferret'); await p.locator('#actividad_list li[role=option]').first().click();
    await p.locator('#sec-ubicacion').screenshot({ path: `${OUT}incendio-06-paso3-ubicacion-${tag}.png` });
    // Paso 4: montos
    await p.fill('#m_contenido', '1.500'); await p.fill('#m_mercaderias', '800');
    await p.locator('#sec-montos').screenshot({ path: `${OUT}incendio-07-paso4-montos-${tag}.png` });
    // Paso 5: adicionales
    await p.locator('#detalles_coberturas summary').click(); await p.waitForTimeout(400);
    await p.locator('#sec-coberturas').screenshot({ path: `${OUT}incendio-08-paso5-adicionales-${tag}.png` });
    // Paso 6: seguridad
    await p.locator('#checks_incendio input[type=checkbox]').first().check();
    await p.locator('#sec-seguridad').screenshot({ path: `${OUT}incendio-09-paso6-seguridad-${tag}.png` });
    // Paso 7: comentarios y envío
    await p.fill('#comentarios', 'Prueba de QA local (simulación).');
    await p.locator('.cp-submit').scrollIntoViewIfNeeded();
    await p.locator('#sec-comentarios').screenshot({ path: `${OUT}incendio-10-paso7-comentarios-${tag}.png` });
    await p.click('#pyme_submit_btn');
    await p.waitForSelector('#responseModal.active', { timeout: 10000 }).catch(() => falla(`incendio ${tag}: no apareció el modal`));
    await p.waitForTimeout(500);
    R['incendio-modal-' + tag] = await p.textContent('#modalTitle').catch(() => null);
    if (R['incendio-modal-' + tag] !== 'Antecedentes recibidos') falla(`incendio ${tag}: modal «${R['incendio-modal-' + tag]}»`);
    await p.screenshot({ path: `${OUT}incendio-11-enviado-${tag}.png` });
    const envP = p.envios.find(e => e.url.endsWith('/api/cotizaciones/pyme'));
    R['incendio-payload-' + tag] = envP && { product: envP.cuerpo.product, pageUrl: envP.cuerpo.tracking && envP.cuerpo.tracking.pageUrl, ultimo: envP.cuerpo.atribucion && envP.cuerpo.atribucion.ultimo };
    R['incendio-dataLayer-' + tag] = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'cotizacion_pyme_submit'));
    R['incendio-errores-consola-' + tag] = p.errores;
    if (p.errores.length) falla(`incendio ${tag}: errores de consola ${p.errores.join(' | ')}`);
    await p.context().close();
  }
  fs.writeFileSync(__dirname + '/qa-resultado.json', JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R, null, 1));
  await b.close();
  process.exit(R.fallas.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
