// Capturas de las barras de cotización rápida, antes y después del cambio de CTA (llamada → WhatsApp).
// Uso: node qa/cta-contacto/capturas.js <antes|despues> [http://localhost:3998]
// Nunca envía nada real: /api/contacto se intercepta con page.route (respuesta falsa) y todo lo externo se bloquea.
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const ETAPA = process.argv[2] || 'antes';
const BASE = process.argv[3] || 'http://localhost:3998';
const OUT = __dirname + '/capturas/';
const PAGINAS = [['/', 'portada'], ['/seguros/flotas', 'flotas'], ['/seguros/transporte', 'transporte'], ['/seguros/incendio', 'incendio'],
  ['/seguros/colectivos-de-salud', 'colectivos'], ['/seguros/responsabilidad-civil', 'responsabilidad-civil']];
const resultado = [];
(async () => {
  const b = await chromium.launch();
  for (const [vp, tag, mob] of [[{ width: 1440, height: 900 }, 'desktop', false], [{ width: 390, height: 844 }, 'movil', true]]) {
    const ctx = await b.newContext({ viewport: vp, isMobile: mob, hasTouch: mob, locale: 'es-CL' });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    let modo = 'ok';
    await ctx.route('**/*', r => {
      const u = new URL(r.request().url());
      if (u.pathname === '/api/contacto') {
        return modo === 'ok'
          ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) })
          : r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'No pudimos enviar tu mensaje.' }) });
      }
      return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort();
    });
    const p = await ctx.newPage();
    const errores = [];
    p.on('pageerror', e => errores.push(e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errores.push(m.text()); });
    for (const [ruta, nombre] of PAGINAS) {
      errores.length = 0;
      await p.goto(BASE + ruta, { waitUntil: 'networkidle' });
      await p.waitForTimeout(600);
      const barra = p.locator('section.barra#cotizar');
      await barra.scrollIntoViewIfNeeded();
      await p.waitForTimeout(600);
      await barra.screenshot({ path: `${OUT}${ETAPA}-${nombre}-${tag}.png` });
      const fila = { etapa: ETAPA, pagina: ruta, vista: tag,
        boton: (await barra.locator('button[type=submit]').innerText()).trim(),
        apoyo: (await barra.locator('.pie-barra span').first().innerText()).trim(),
        desborde: await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth) };
      if (ETAPA === 'despues') {
        // Error primero (formulario vacío del servidor), después éxito.
        await barra.locator('input[name=empresa]').fill('Empresa de Prueba QA');
        await barra.locator('input[name=telefono]').fill('+56 9 1234 5678');
        modo = 'error';
        await barra.locator('button[type=submit]').click();
        await p.waitForTimeout(800);
        fila.error = (await barra.locator('.err').innerText()).trim();
        await barra.screenshot({ path: `${OUT}${ETAPA}-${nombre}-${tag}-error.png` });
        modo = 'ok';
        await barra.locator('button[type=submit]').click();
        await p.waitForTimeout(1000);
        fila.exito = (await barra.locator('.ok').innerText()).trim();
        await barra.screenshot({ path: `${OUT}${ETAPA}-${nombre}-${tag}-exito.png` });
      }
      fila.erroresConsola = [...errores];
      resultado.push(fila);
    }
    await ctx.close();
  }
  await b.close();
  require('fs').writeFileSync(`${__dirname}/resultado-${ETAPA}.json`, JSON.stringify(resultado, null, 2));
  console.log(JSON.stringify(resultado, null, 1));
})();
