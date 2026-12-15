// Capturas «antes» (main sin cambios): /cotizar-pyme, /seguros/incendio y la portada, a 1440x900 y 390x844.
// Uso: node qa/rc-incendio/antes.js http://localhost:3997
const { chromium } = require('/Users/pepa/Proyectos/web-mercurial-v2/node_modules/playwright');
const BASE = process.argv[2] || 'http://localhost:3997';
const OUT = __dirname + '/capturas/';
(async () => {
  const b = await chromium.launch();
  for (const [vp, tag, mob] of [[{ width: 1440, height: 900 }, 'desktop', false], [{ width: 390, height: 844 }, 'movil', true]]) {
    const ctx = await b.newContext({ viewport: vp, isMobile: mob, hasTouch: mob, locale: 'es-CL' });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
    const p = await ctx.newPage();
    for (const [ruta, nombre] of [['/cotizar-pyme', 'pyme'], ['/seguros/incendio', 'incendio'], ['/', 'portada']]) {
      await p.goto(BASE + ruta, { waitUntil: 'networkidle' });
      await p.waitForTimeout(800);
      await p.screenshot({ path: `${OUT}antes-${nombre}-${tag}.png`, fullPage: nombre !== 'portada' });
    }
    await ctx.close();
  }
  await b.close();
})();
