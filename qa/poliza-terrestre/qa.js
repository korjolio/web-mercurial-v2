// QA en navegador (Playwright) del formulario de póliza anual de transporte terrestre en 3 pasos.
// Contra server.js local en simulación (MAIL_DRY_RUN=1, MOTOR_LEADS_DRY_RUN=1); analítica y píxeles bloqueados.
// Nunca contra mercurial.cl. Un caso intercepta el POST (route.fulfill) para probar el error del servidor.
//   PORT=3994 MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1 node server.js &
//   node qa/poliza-terrestre/qa.js http://localhost:3994
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:3994';
const OUT = __dirname + '/capturas/';
const R = { fallas: [], envios: [], capa: [] };
const falla = m => { R.fallas.push(m); console.log('FALLA:', m); };

(async () => {
  const b = await chromium.launch();
  let n = 0;
  const nuevo = async (vp, mob) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob, locale: 'es-CL', extraHTTPHeaders: { 'X-Forwarded-For': `10.6.${++n}.1` } });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
    const p = await ctx.newPage();
    p.errores = [];
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) p.errores.push(m.text()); });
    p.on('pageerror', e => p.errores.push(String(e)));
    p.on('request', r => { if (/\/api\/contacto/.test(r.url()) && r.method() === 'POST') R.envios.push(JSON.parse(r.postData() || '{}')); });
    return p;
  };
  const desborde = p => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const tarjeta = p => p.locator('#contacto .tarjeta-form');
  const foto = async (p, nombre, tag) => {
    await p.waitForTimeout(450);
    // Página completa recortada a la tarjeta: la captura de un elemento más alto que la pantalla repite la cabecera fija.
    // Solo para la captura: sin cabecera fija ni enlace «Saltar al contenido» (Chromium los repite al unir la página larga).
    const estilo = await p.addStyleTag({ content: '.saltar{display:none!important} header.nav,.util{position:static!important}' });
    const caja = await tarjeta(p).evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; });
    await p.screenshot({ path: `${OUT}${nombre}-${tag}.png`, fullPage: true, clip: { x: Math.max(0, caja.x - 8), y: Math.max(0, caja.y - 8), width: caja.width + 16, height: caja.height + 16 } });
    await estilo.evaluate(e => e.remove());
    const d = await desborde(p); if (d > 0) falla(`${nombre} ${tag}: desborde horizontal ${d} px`);
  };

  for (const [vp, tag, mob] of [[{ width: 1440, height: 900 }, 'desktop', false], [{ width: 390, height: 844 }, 'movil', true]]) {
    const elegir = async (p, sel, v) => {
      const bt = p.locator(`${sel} + .sel-btn`);
      if (!mob && await bt.count()) { await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); }
      else await p.selectOption(sel, { label: v });
    };
    const continuar = p => p.click('#form-terrestre button[type=submit]');

    // ---------- Caso 1: en línea (dos unidades, errores de cada paso) ----------
    let p = await nuevo(vp, mob);
    await p.goto(BASE + '/seguros/transporte/poliza-anual?utm_source=google&utm_medium=cpc&utm_campaign=terrestre-qa&gclid=Cj0KCQiAqa12345', { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${OUT}00-heroe-${tag}.png` });
    await p.locator('#contacto').scrollIntoViewIfNeeded();
    await foto(p, '01-paso1-vacio', tag);
    await continuar(p);
    await foto(p, '02-paso1-errores', tag);
    if (!await p.locator('#g-materias.is-error').count() || !await p.locator('#g-robo.is-error').count()) falla(`${tag}: paso 1 vacío no marca materias y robo`);
    if (await p.locator('.pt-paso[data-paso="2"]').isVisible()) falla(`${tag}: avanzó al paso 2 sin datos`);
    await p.check('input[name=materias][value="Alimentos"]');
    await p.check('input[name=materias][value="Textiles"]');
    await elegir(p, '#c-embalaje', 'Pallets');
    await p.check('input[name=robo][value="No"]');
    await p.check('input[name=coberturas][value="Bamboleo / soltura de amarras"]');
    await foto(p, '03-paso1-lleno', tag);
    await continuar(p);
    if (!await p.locator('.pt-paso[data-paso="2"]').isVisible()) falla(`${tag}: no pasó al paso 2`);
    await foto(p, '04-paso2-vacio', tag);
    const inicio = await p.inputValue('#c-inicio');
    const hoy = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    if (inicio !== hoy) falla(`${tag}: la vigencia no parte hoy (${inicio})`);
    await continuar(p);
    await foto(p, '05-paso2-errores', tag);
    await elegir(p, '#u_tipo_0', 'Camión');
    await p.fill('#u_marca_0', 'Volvo'); await p.fill('#u_anio_0', '2019'); await p.fill('#u_cantidad_0', '2');
    await elegir(p, '#u_monto_0', 'UF 1.500');
    await p.click('#agregar-unidad');
    await elegir(p, '#u_tipo_1', 'Rampla');
    await p.fill('#u_marca_1', 'Randon'); await p.fill('#u_anio_1', '2015');
    await elegir(p, '#u_monto_1', 'UF 1.000');
    await p.click('#agregar-unidad');
    await p.locator('.pt-unidad[data-i="2"] .pt-quitar').click();
    if (await p.locator('.pt-unidad:not([hidden])').count() !== 2) falla(`${tag}: quitar unidad no dejó 2`);
    await p.fill('#c-viaje', '3000'); await p.fill('#c-anual', '1000');
    await continuar(p);
    if (!/menor que el monto máximo/.test(await p.textContent('#c-anual ~ .t-error-msg'))) falla(`${tag}: anual < viaje no avisa`);
    await p.fill('#c-anual', '120000'); await p.locator('#c-anual').blur();
    if (await p.inputValue('#c-anual') !== '120.000') falla(`${tag}: el monto anual no queda con punto de miles`);
    await foto(p, '06-paso2-lleno', tag);
    await continuar(p);
    if (!await p.locator('.pt-paso[data-paso="3"]').isVisible()) falla(`${tag}: no pasó al paso 3`);
    if ((await p.textContent('#form-terrestre button[type=submit]')).trim() !== 'Cotizar') falla(`${tag}: el botón final no dice «Cotizar»`);
    await foto(p, '07-paso3-vacio', tag);
    await p.fill('#c-rut', '76.826.322-2'); await p.fill('#c-empresa', 'Transportes Prueba SpA'); await p.fill('#c-nombre', 'Cliente Prueba');
    await p.fill('#c-correo', 'prueba@example.com'); await p.fill('#c-tel', '22 123 4567');
    await continuar(p);
    await foto(p, '08-paso3-errores', tag);
    if (!await p.locator('#c-rut[aria-invalid=true]').count() || !await p.locator('#c-tel[aria-invalid=true]').count()) falla(`${tag}: RUT o celular malos no se marcan`);
    // Volver y regresar conserva lo escrito
    await p.click('.pt-volver');
    if (await p.inputValue('#u_marca_1') !== 'Randon') falla(`${tag}: volver perdió los datos del paso 2`);
    await continuar(p);
    await p.fill('#c-rut', '768263221'); await p.locator('#c-rut').blur();
    if (await p.inputValue('#c-rut') !== '76.826.322-1') falla(`${tag}: el RUT no queda con formato`);
    await p.fill('#c-tel', '+56 9 1234 5678');
    await foto(p, '09-paso3-lleno', tag);
    await continuar(p);
    await p.waitForSelector('.exito:not([hidden])', { timeout: 8000 }).catch(() => falla(`${tag}: no aparece el éxito (en línea)`));
    await foto(p, '10-exito-en-linea', tag);
    const txt = await p.textContent('.pt-exito-txt');
    if (txt !== 'Te enviamos tu cotización por WhatsApp hoy.') falla(`${tag}: texto de éxito en línea: ${txt}`);
    const capa = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'formulario_enviado'));
    R.capa.push({ tag, capa });
    if (capa.length !== 1 || capa[0].form_tipo !== 'carga' || capa[0].insurance_type !== 'POLIZA-ANUAL') falla(`${tag}: dataLayer ${JSON.stringify(capa)}`);
    await p.waitForTimeout(10000);
    if (!await p.locator('.exito').isVisible()) falla(`${tag}: el éxito desaparece a los 10 s`);
    await foto(p, '11-exito-10s', tag);
    if (p.errores.length) falla(`${tag} caso 1: consola ${p.errores.join(' | ')}`);
    await p.close();

    // ---------- Caso 2: «Otra» materia → suscripción ----------
    p = await nuevo(vp, mob);
    await p.goto(BASE + '/seguros/transporte/poliza-anual', { waitUntil: 'networkidle' });
    await p.locator('#contacto').scrollIntoViewIfNeeded();
    await p.check('input[name=materias][value="Herramientas"]');
    await p.check('#c-otra');
    await p.fill('#c-materia-otra', 'Insumos agrícolas');
    await p.check('input[name=robo][value="Sí"]');
    await foto(p, '12-paso1-otra', tag);
    await continuar(p);
    await elegir(p, '#u_tipo_0', 'Tractocamión');
    await p.fill('#u_marca_0', 'Scania'); await p.fill('#u_anio_0', '2021');
    await elegir(p, '#u_monto_0', 'UF 5.000');
    await p.fill('#c-viaje', '5.000'); await p.fill('#c-anual', '200.000');
    await continuar(p);
    await p.check('input[name=tipo_persona][value="natural"]');
    if ((await p.textContent('label[for="c-empresa"]')).trim() !== 'Nombre completo') falla(`${tag}: persona natural no cambia el rótulo`);
    await p.fill('#c-rut', '11.111.111-1'); await p.fill('#c-empresa', 'Persona Prueba'); await p.fill('#c-nombre', 'Persona Prueba');
    await p.fill('#c-correo', 'prueba2@example.com'); await p.fill('#c-tel', '+56 9 8765 4321');
    await foto(p, '13-paso3-natural', tag);
    await continuar(p);
    await p.waitForSelector('.exito:not([hidden])', { timeout: 8000 }).catch(() => falla(`${tag}: no aparece el éxito (suscripción)`));
    await foto(p, '14-exito-suscripcion', tag);
    const txt2 = await p.textContent('.pt-exito-txt');
    if (txt2 !== 'Tu carga requiere evaluación de la compañía; te escribimos por WhatsApp con los próximos pasos.') falla(`${tag}: texto de éxito suscripción: ${txt2}`);
    if (p.errores.length) falla(`${tag} caso 2: consola ${p.errores.join(' | ')}`);
    await p.close();

    // ---------- Caso 3: POST interceptado → el servidor rechaza un campo del paso 1 ----------
    p = await nuevo(vp, mob);
    await p.route('**/api/contacto', r => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Hay datos incompletos o inválidos. Revisa el formulario.', fields: ['embalaje'] }) }));
    await p.goto(BASE + '/seguros/transporte/poliza-anual', { waitUntil: 'networkidle' });
    await p.locator('#contacto').scrollIntoViewIfNeeded();
    await p.check('input[name=materias][value="Alimentos"]'); await p.check('input[name=robo][value="No"]');
    await elegir(p, '#c-embalaje', 'Sacos');
    await continuar(p);
    await elegir(p, '#u_tipo_0', 'Camión'); await p.fill('#u_marca_0', 'Mercedes-Benz'); await p.fill('#u_anio_0', '2020'); await elegir(p, '#u_monto_0', 'UF 2.000');
    await p.fill('#c-viaje', '2000'); await p.fill('#c-anual', '50000');
    await continuar(p);
    await p.fill('#c-rut', '76.826.322-1'); await p.fill('#c-empresa', 'Transportes Prueba SpA'); await p.fill('#c-nombre', 'Cliente Prueba');
    await p.fill('#c-correo', 'prueba@example.com'); await p.fill('#c-tel', '+56 9 1234 5678');
    await continuar(p);
    await p.waitForTimeout(600);
    if (!await p.locator('.pt-paso[data-paso="1"]').isVisible()) falla(`${tag}: error del servidor en embalaje no vuelve al paso 1`);
    if (!await p.locator('.aviso:not([hidden])').count()) falla(`${tag}: no muestra el aviso del servidor`);
    await foto(p, '15-error-servidor', tag);
    p.errores = p.errores.filter(e => !/status of 400/.test(e)); // el 400 es el simulado
    if (p.errores.length) falla(`${tag} caso 3: consola ${p.errores.join(' | ')}`);
    await p.close();
  }
  await b.close();
  fs.writeFileSync(__dirname + '/qa-resultado.json', JSON.stringify(R, null, 2));
  console.log(R.fallas.length ? `${R.fallas.length} fallas` : 'OK sin fallas', `· ${R.envios.length} envíos`);
})();
