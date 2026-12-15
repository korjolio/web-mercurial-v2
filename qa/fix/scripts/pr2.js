// QA del PR 2 (A3-A6, M1-M4, M6-M9) contra el servidor local en simulación (servidor.sh).
// Uso: node qa/fix/scripts/pr2.js antes|despues → capturas en qa/fix/pr2/ y resultado en qa/fix/pr2/<modo>.json
const { chromium } = require('playwright');
const fs = require('fs');
const MODO = process.argv[2] || 'antes';
const OUT = __dirname + '/../pr2/';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3999';
const R = { consola: [], desborde: {} };
const VPS = [['desktop', { width: 1440, height: 900 }, false], ['movil', { width: 390, height: 844 }, true]];
(async () => {
  const b = await chromium.launch();
  const nuevo = async (vp, mobile, opts = {}) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'es-CL',
      extraHTTPHeaders: { 'X-Forwarded-For': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => {
      const u = new URL(r.request().url());
      if (opts.error && u.pathname === '/api/contacto') return r.fulfill({ status: opts.error, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'El formulario no está disponible en este momento.' }) });
      return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort();
    });
    const p = await ctx.newPage(); p.reqs = [];
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|status of (400|422|429|503)/.test(m.text())) R.consola.push(m.text()); });
    p.on('pageerror', e => R.consola.push('pageerror: ' + e.message));
    p.on('request', r => { if (r.url().includes('/api/') && r.method() === 'POST') p.reqs.push(r.url()); });
    p.ir = async ruta => { await p.goto(BASE + ruta, { waitUntil: 'networkidle' }); await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent, [class*="cookie"]')?.remove()); };
    p.elegir = async (sel, v) => { if (!mobile) { const bt = p.locator(`${sel} + .sel-btn`); await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); } else await p.selectOption(sel, { label: v }); };
    return p;
  };
  const desborde = async (p, k) => { R.desborde[k] = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); };

  for (const [tag, vp, mob] of VPS) {
    // A3 + M9: barra de la portada con un fijo
    let p = await nuevo(vp, mob);
    await p.ir('/');
    await p.fill('#b-empresa', 'Prueba SpA'); await p.fill('#b-tel', '22 345 6789');
    let n = p.reqs.length; await p.click('.barra button[type="submit"]'); await p.waitForTimeout(900);
    R[`A3-barra-${tag}`] = { llegoAlServidor: p.reqs.length > n, error: await p.textContent('#b-err') };
    await p.locator('.barra').screenshot({ path: `${OUT}A3-M9-barra-fijo-${MODO}-${tag}.png` });
    await desborde(p, 'portada-' + tag);
    await p.context().close();
    // A6: barra con el servidor caído (503)
    p = await nuevo(vp, mob, { error: 503 });
    await p.ir('/seguros/flotas');
    await p.fill('#b-empresa', 'Prueba SpA'); await p.fill('#b-tel', '+56 9 1234 5678');
    await p.click('.barra button[type="submit"]'); await p.waitForTimeout(1200);
    R[`A6-${tag}`] = { error: await p.textContent('#b-err'), enlace: await p.evaluate(() => { const a = document.querySelector('#b-err a'); return a ? a.href : null; }) };
    await p.locator('.barra').screenshot({ path: `${OUT}A6-barra-503-${MODO}-${tag}.png` });
    await p.context().close();
    // A3: auto con fijo
    p = await nuevo(vp, mob);
    await p.ir('/seguro-auto');
    const f = p.locator('form[data-envio="auto"]');
    await f.locator('#a-pat').fill('ABCD12'); await f.locator('input[name="nombre"]').fill('Revisor QA'); await f.locator('input[name="rut"]').fill('11.111.111-1');
    await f.locator('input[name="comuna"]').fill('Providencia'); await f.locator('input[name="telefono"]').fill('22 345 6789'); await f.locator('input[name="correo"]').fill('qa@example.com');
    n = p.reqs.length; await f.locator('button[type="submit"]').click(); await p.waitForTimeout(1200);
    R[`A3-auto-${tag}`] = { llegoAlServidor: p.reqs.length > n, exito: await p.isVisible('.exito'), mensaje: await p.textContent('#ae-tel') };
    await f.locator('xpath=..').screenshot({ path: `${OUT}A3-auto-fijo-${MODO}-${tag}.png` });
    // A4: héroe de auto en móvil
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(1500);
    R[`A4-${tag}`] = await p.evaluate(() => { const pn = document.querySelector('.panel.foto-auto'); const im = pn.querySelector('img'); const a = pn.getBoundingClientRect(), c = im.getBoundingClientRect(); return { panelAlto: Math.round(a.height), imgArriba: Math.round(c.top - a.top), imgAbajo: Math.round(a.bottom - c.bottom), imgAlto: Math.round(c.height) }; });
    await p.locator('.panel.foto-auto').screenshot({ path: `${OUT}A4-auto-heroe-${MODO}-${tag}.png` });
    await desborde(p, 'auto-' + tag);
    await p.context().close();
    // A3: certificado con fijo (landing de Google Ads)
    p = await nuevo(vp, mob);
    await p.ir('/seguros/transporte/certificado');
    const fc = p.locator('form[data-envio]');
    await fc.locator('input[name="telefono"]').fill('22 345 6789'); await fc.locator('input[name="telefono"]').blur(); await p.waitForTimeout(300);
    R[`A3-certificado-${tag}`] = { marcado: await fc.locator('input[name="telefono"]').evaluate(i => i.closest('.t-input-wrap').classList.contains('is-error')) };
    await p.context().close();
    // M2 + M1 + M4: desgravamen
    p = await nuevo(vp, mob);
    await p.ir('/desgravamen-rechazado');
    const fd = p.locator('form[data-envio="desgravamen"]');
    await fd.locator('button[type="submit"]').click(); await p.waitForTimeout(500);
    R[`M2-desgravamen-${tag}`] = { marcados: await p.$$eval('form[data-envio="desgravamen"] .is-error', e => e.length), nota: await p.textContent('form[data-envio="desgravamen"] .fuera') };
    await fd.scrollIntoViewIfNeeded(); await p.locator('.tarjeta-form').screenshot({ path: `${OUT}M2-desgravamen-vacio-${MODO}-${tag}.png` });
    await p.elegir('#d-sit', 'Cobrar o reclamar un seguro'); await p.waitForTimeout(300);
    R[`M1-${tag}`] = { nota: await p.textContent('.fuera'), enlace: await p.evaluate(() => { const a = document.querySelector('.fuera a'); return a ? a.getAttribute('href') : null; }) };
    await p.locator('.tarjeta-form').screenshot({ path: `${OUT}M1-desgravamen-fuera-${MODO}-${tag}.png` });
    await p.elegir('#d-sit', 'Compra con crédito hipotecario nuevo'); await p.elegir('#d-rech', 'Sí, me lo rechazaron'); await p.elegir('#d-cap', 'Desde UF 2.000'); await p.elegir('#d-banco', 'Santander');
    await p.fill('#d-nombre', 'Revisor QA'); await p.fill('#d-tel', '+56 9 1234 5678');
    await fd.locator('button[type="submit"]').click(); await p.waitForTimeout(1500);
    R[`M4-desgravamen-${tag}`] = { exito: await p.isVisible('.exito'), boton: await p.evaluate(() => { const a = document.querySelector('.exito a.wa-cotizacion'); return a ? a.textContent.trim() : null; }) };
    await p.locator('.tarjeta-form').screenshot({ path: `${OUT}M4-desgravamen-exito-${MODO}-${tag}.png` });
    await desborde(p, 'desgravamen-' + tag);
    await p.context().close();
    // M2 + M4: póliza anual
    p = await nuevo(vp, mob);
    await p.ir('/seguros/transporte/poliza-anual');
    const fp = p.locator('form[data-envio="carga"]');
    await fp.locator('button[type="submit"]').click(); await p.waitForTimeout(500);
    R[`M2-poliza-${tag}`] = { marcados: await p.$$eval('form[data-envio="carga"] .is-error', e => e.length) };
    await p.locator('#contacto .tarjeta-form').screenshot({ path: `${OUT}M2-poliza-vacio-${MODO}-${tag}.png` });
    await p.fill('#c-empresa', 'Prueba SpA'); await p.fill('#c-nombre', 'Revisor QA'); await p.fill('#c-tel', '+56 9 1234 5678'); await p.elegir('#c-aseg', 'No aseguro');
    await fp.locator('button[type="submit"]').click(); await p.waitForTimeout(1500);
    R[`M4-poliza-${tag}`] = { exito: await p.isVisible('#contacto .exito'), boton: await p.evaluate(() => { const a = document.querySelector('#contacto .exito a.wa-cotizacion'); return a ? a.textContent.trim() : null; }) };
    await p.locator('#contacto .tarjeta-form').screenshot({ path: `${OUT}M4-poliza-exito-${MODO}-${tag}.png` });
    await desborde(p, 'poliza-' + tag);
    await p.context().close();
    // A5 + M3 + A3 (pyme)
    p = await nuevo(vp, mob);
    await p.ir('/cotizar-pyme');
    for (const q of ['santiago', 'valparaíso']) {
      await p.fill('#comuna', ''); await p.click('#comuna'); await p.type('#comuna', q, { delay: 10 }); await p.waitForTimeout(200);
      R[`A5-${q}-${tag}`] = await p.$$eval('#comuna_list li[role=option]', ls => ls.slice(0, 4).map(l => l.firstChild.textContent.trim()));
      if (q === 'santiago') { await p.locator('#comuna').evaluate(e => e.closest('.cp-field').scrollIntoView({ block: 'start' })); await p.screenshot({ path: `${OUT}A5-comuna-santiago-${MODO}-${tag}.png` }); }
    }
    await p.keyboard.press('Escape'); await p.fill('#comuna', '');
    await p.fill('#c_telefono', '22345678');
    await p.click('#pyme_submit_btn'); await p.waitForTimeout(700);
    R[`A3-pyme-${tag}`] = { marcado: await p.evaluate(() => c_telefono.closest('.cp-field').classList.contains('has-error')), mensaje: await p.evaluate(() => c_telefono.closest('.cp-field').querySelector('.cp-error').textContent) };
    await p.elegir('#tipo_ubicacion', 'Urbano'); await p.waitForTimeout(300);
    R[`M3-${tag}`] = { errorSigue: await p.evaluate(() => document.getElementById('tipo_ubicacion').closest('.cp-field').classList.contains('has-error')) };
    await p.locator('#tipo_ubicacion').evaluate(e => e.closest('.cp-field').scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: `${OUT}M3-pyme-error-corregido-${MODO}-${tag}.png` });
    await p.context().close();
    // M6: clic en WhatsApp → whatsapp_contact
    p = await nuevo(vp, mob);
    await p.ir('/seguros/flotas');
    await p.evaluate(() => document.querySelectorAll('a[target="_blank"]').forEach(a => a.removeAttribute('target')));
    await p.evaluate(() => { const a = document.querySelector('#contacto a[href*="wa.me"]'); a.addEventListener('click', e => e.preventDefault()); a.click(); });
    R[`M6-${tag}`] = await p.evaluate(() => (window.dataLayer || []).filter(e => e && e.event === 'whatsapp_contact'));
    // M8: íconos en preguntas
    R[`M8-flotas-${tag}`] = await p.$$eval('details.pregunta summary', s => `${s.filter(x => x.querySelector('svg')).length}/${s.length}`);
    await p.locator('details.pregunta').first().scrollIntoViewIfNeeded(); await p.locator('.preguntas').screenshot({ path: `${OUT}M8-flotas-preguntas-${MODO}-${tag}.png` });
    await p.ir('/seguros/colectivos-de-salud');
    R[`M8-colectivos-${tag}`] = await p.$$eval('details.pregunta summary', s => `${s.filter(x => x.querySelector('svg')).length}/${s.length}`);
    // M7: textos de consultas
    await p.ir('/consultas-y-reclamos');
    R[`M7-${tag}`] = await p.evaluate(() => [document.querySelector('.consultas .lado p').textContent, document.querySelector('.consultas .nota').textContent.split('.')[0], document.querySelector('.consultas .exito p').textContent]);
    await p.context().close();
  }
  fs.writeFileSync(`${OUT}${MODO}.json`, JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
