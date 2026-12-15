// QA del PR 3 (M11, B1, B2, B7-B13, B15a, B16) contra el servidor local en simulación (servidor.sh).
// Uso: node qa/fix/scripts/pr3.js antes|despues → capturas en qa/fix/pr3/ y resultado en qa/fix/pr3/<modo>.json
const { chromium } = require('playwright');
const fs = require('fs');
const MODO = process.argv[2] || 'antes';
const OUT = __dirname + '/../pr3/';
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
      if (opts.error && u.pathname === '/api/contacto') return r.fulfill({ status: opts.error, contentType: 'application/json', body: JSON.stringify(opts.cuerpo) });
      return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort();
    });
    const p = await ctx.newPage(); p.reqs = []; p.avisos = [];
    p.on('console', m => { if (m.type() === 'warning' || /GSAP/.test(m.text())) p.avisos.push(m.text()); if (m.type() === 'error' && !/ERR_FAILED|net::|status of (400|422|429|503)/.test(m.text())) R.consola.push(m.text()); });
    p.on('pageerror', e => R.consola.push('pageerror: ' + e.message));
    p.on('request', r => { if (r.url().includes('/api/') && r.method() === 'POST') p.reqs.push(r.url()); });
    p.ir = async ruta => { await p.goto(BASE + ruta, { waitUntil: 'networkidle' }); await p.evaluate(() => document.querySelector('[class*="cookie"]')?.remove()); };
    return p;
  };
  for (const [tag, vp, mob] of VPS) {
    // B2: avisos de GSAP en consola (portada y auto)
    let p = await nuevo(vp, mob);
    await p.ir('/'); await p.waitForTimeout(800); await p.ir('/seguro-auto'); await p.waitForTimeout(800);
    R[`B2-${tag}`] = p.avisos.filter(t => /GSAP/.test(t));
    // B8 + B15a + B11 + B12
    R[`B8-${tag}`] = await p.evaluate(() => ({ meta: document.querySelector('meta[name="description"]').content, paso1: document.querySelector('.paso p').textContent }));
    R[`B15a-${tag}`] = await p.evaluate(() => [...document.querySelectorAll('a[href="/desgravamen-rechazado"]')].map(a => a.textContent.trim().replace(/\s+/g, ' ')).slice(0, 3));
    // B9: interruptor «Aún no tengo la patente» con teclado y su alto en celular
    await p.locator('input[data-auto-nuevo]').focus(); await p.keyboard.press('Space'); await p.waitForTimeout(200);
    R[`B9-${tag}`] = await p.evaluate(() => ({ foco: document.activeElement.name || document.activeElement.id, altoSwitch: Math.round(document.querySelector('.switch').getBoundingClientRect().height) }));
    await p.locator('.fila-patente').screenshot({ path: `${OUT}B9-switch-${MODO}-${tag}.png` });
    await p.context().close();
    // B1: mensaje del 503 en el formulario de auto
    p = await nuevo(vp, mob, { error: 503, cuerpo: MODO === 'antes' ? { success: false, message: 'El formulario no está disponible en este momento. Escríbenos por WhatsApp.' } : { success: false, message: 'El formulario no está disponible en este momento.' } });
    await p.ir('/seguro-auto');
    const f = p.locator('form[data-envio="auto"]');
    await f.locator('#a-pat').fill('ABCD12'); await f.locator('input[name="nombre"]').fill('Revisor QA'); await f.locator('input[name="rut"]').fill('11.111.111-1');
    await f.locator('input[name="comuna"]').fill('Providencia'); await f.locator('input[name="telefono"]').fill('+56 9 1234 5678'); await f.locator('input[name="correo"]').fill('qa@example.com');
    await f.locator('button[type="submit"]').click(); await p.waitForTimeout(1200);
    R[`B1-${tag}`] = await p.textContent('form[data-envio="auto"] .aviso');
    await p.locator('form[data-envio="auto"] .aviso').screenshot({ path: `${OUT}B1-aviso-503-${MODO}-${tag}.png` });
    await p.context().close();
    // B11: WhatsApp de «¿Prefieres escribirnos?» en las páginas con barra
    p = await nuevo(vp, mob);
    R[`B11-${tag}`] = {};
    for (const ruta of ['/', '/seguros/flotas', '/seguros/transporte', '/seguros/incendio', '/seguros/colectivos-de-salud']) {
      await p.ir(ruta);
      R[`B11-${tag}`][ruta] = await p.evaluate(() => { const a = document.querySelector('#contacto a[href*="wa.me"]'); return a ? decodeURIComponent((a.getAttribute('href').split('text=')[1] || '(sin texto)')) : null; });
      R[`B12-titulo${ruta}`] = await p.title();
    }
    // B16: blanco antes del pie en comex
    await p.ir('/seguros/transporte/importaciones-exportaciones');
    R[`B16-${tag}`] = await p.evaluate(() => { const f = document.querySelector('p.firma'); const pie = document.querySelector('footer'); return Math.round(pie.getBoundingClientRect().top - f.getBoundingClientRect().bottom); });
    await p.evaluate(() => scrollTo(0, document.querySelector('footer').offsetTop - innerHeight + 200));
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}B16-comex-pie-${MODO}-${tag}.png` });
    R.desborde['comex-' + tag] = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    // B13: página 404
    await p.ir('/no-existe-qa');
    R[`B13-${tag}`] = await p.evaluate(() => ({ gtm: !!document.querySelector('script[src*="consent.js"]') && /GTM-K4SL5KSF/.test(document.head.innerHTML) }));
    await p.context().close();
    // M11 + B7: combobox de comuna con teclado y pasos de la intro
    p = await nuevo(vp, mob);
    await p.ir('/cotizar-pyme');
    R[`B7-${tag}`] = await p.$$eval('.cp-steps li', l => l.length);
    await p.click('#comuna'); await p.type('#comuna', 'provi', { delay: 10 }); await p.waitForTimeout(200);
    const n = await p.evaluate(() => document.querySelectorAll('#formError.show').length);
    await p.keyboard.press('Enter'); await p.waitForTimeout(400);
    R[`M11-enter-${tag}`] = { errorDeEnvio: await p.isVisible('#formError'), comuna: await p.inputValue('#comuna') };
    await p.fill('#comuna', ''); await p.type('#comuna', 'san', { delay: 10 }); await p.waitForTimeout(200);
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    R[`M11-aria-${tag}`] = await p.evaluate(() => { const id = comuna.getAttribute('aria-activedescendant'); return { activedescendant: id, opcion: id && document.getElementById(id) ? document.getElementById(id).firstChild.textContent : null }; });
    await p.context().close();
  }
  // B12: rutas con mayúsculas o barra final, y B13 apple-touch-icon (sin seguir redirecciones)
  for (const ruta of ['/terminos/', '/Consultas-y-Reclamos', '/SEGUROS/Flotas?utm_source=qa', '/apple-touch-icon.png']) {
    const r = await fetch(BASE + ruta, { redirect: 'manual' });
    R[`B12-B13 ${ruta}`] = `${r.status}${r.headers.get('location') ? ' → ' + r.headers.get('location') : ''}`;
  }
  fs.writeFileSync(`${OUT}${MODO}.json`, JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
