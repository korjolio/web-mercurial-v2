// Alto de las páginas de transporte (móvil 390×844 y desktop 1440×900) y capturas de página completa.
// Solo lectura: no se envía nada (todo lo que no es localhost se aborta).
//   node qa/cotizar-transporte/paginas.js http://localhost:3995 despues
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const fs = require('fs');
const [BASE, TAG] = [process.argv[2] || 'http://localhost:3995', process.argv[3] || 'despues'];
const PAGINAS = { transporte: '/seguros/transporte', 'poliza-anual': '/seguros/transporte/poliza-anual', comex: '/seguros/transporte/importaciones-exportaciones', 'cotizar-transporte': '/cotizar-transporte' };
(async () => {
  const b = await chromium.launch();
  const res = {};
  for (const [vp, nom, mob] of [[{ width: 390, height: 844 }, 'movil', true], [{ width: 1440, height: 900 }, 'desktop', false]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mob, hasTouch: mob, locale: 'es-CL' });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
    const p = await ctx.newPage();
    for (const [k, ruta] of Object.entries(PAGINAS)) {
      const r = await p.goto(BASE + ruta, { waitUntil: 'networkidle' });
      if (r.status() !== 200) { res[`${nom} · ${k}`] = 'no existe'; continue; }
      await p.waitForTimeout(500);
      res[`${nom} · ${k}`] = await p.evaluate(() => {
        const main = document.querySelector('main');
        const cta = [...main.querySelectorAll('form, a.btn-azul, a[href^="/cotizar-transporte"]')].find(e => e.getBoundingClientRect().height > 0);
        return { total: document.documentElement.scrollHeight, primeraAccion: cta ? Math.round(cta.getBoundingClientRect().top + scrollY) : null };
      });
      await p.addStyleTag({ content: '.saltar{display:none!important} header.nav,.util{position:static!important}' });
      await p.screenshot({ path: `${__dirname}/capturas/pagina-${k}-${nom}-${TAG}.png`, fullPage: true });
    }
    await ctx.close();
  }
  fs.writeFileSync(`${__dirname}/paginas-${TAG}.json`, JSON.stringify(res, null, 2));
  console.log(JSON.stringify(res));
  await b.close();
})();
