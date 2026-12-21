// QA de los arreglos de la revisión UX del PR #19 (16-12-2026): salida corta (TRANSPORTE-CONTACTO), «No estoy seguro»,
// ?tipo=comex y rama visible arriba, «Ver precio al instante» (un embarque) con UTM, persona natural sin nombre repetido,
// mensajes de vacío, aria-describedby, red caída (WhatsApp con datos y foco) y los enlaces de las otras páginas.
// El POST a /api/contacto se INTERCEPTA con route.fulfill (nunca sale un lead); todo lo que no es localhost se aborta.
//   PORT=3995 node server.js &
//   node qa/cotizar-transporte/qa-ux.js http://localhost:3995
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
      await ctx.route('**/api/contacto', r => {
        const cuerpo = JSON.parse(r.request().postData() || '{}');
        R.envios.push({ tag, cuerpo });
        const res = respuesta(cuerpo);
        if (res === 'abort') return r.abort();
        return r.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify(res.body) });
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
    const paso = p => p.evaluate(() => { const v = [...document.querySelectorAll('.pt-paso')].find(x => !x.hidden); return { id: v.dataset.paso, alto: Math.round(v.getBoundingClientRect().height) }; });
    const medir = async (p, nombre) => {
      const m = await paso(p);
      R.alturas[`${tag} · ${nombre}`] = m.alto;
      if (mob && m.alto > 900) falla(`${tag} · ${nombre}: el paso mide ${m.alto} px (> 900)`);
    };
    const desborde = async (p, nombre) => {
      const d = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (d > 0) falla(`${tag} ${nombre}: desborde horizontal ${d} px`);
    };
    const foto = async (p, nombre, sel = '#contacto') => {
      await p.waitForTimeout(350);
      const estilo = await p.addStyleTag({ content: '.saltar{display:none!important} header.nav,.util{position:static!important}' });
      const caja = await p.locator(sel).first().evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; });
      await p.screenshot({ path: `${OUT}ux-${tag}-${nombre}.png`, fullPage: true, clip: { x: Math.max(0, caja.x - 8), y: Math.max(0, caja.y - 8), width: caja.width + 16, height: caja.height + 16 } });
      await estilo.evaluate(e => e.remove());
      await desborde(p, nombre);
    };
    const consola = (p, n) => { if (p.errores.length) falla(`${tag} ${n}: errores de consola ${p.errores.slice(0, 3)}`); };

    // 1. Paso 1: «No estoy seguro» y la salida corta; error de vacío y envío mínimo (TRANSPORTE-CONTACTO).
    {
      const p = await nuevo();
      await p.goto(`${BASE}/cotizar-transporte?utm_source=google&utm_medium=cpc&utm_campaign=qa-corto`, { waitUntil: 'networkidle' });
      await medir(p, '1-tipo');
      await foto(p, '1-tipo');
      if (!await p.locator('#ct-corto:visible').count()) falla(`${tag}: la salida corta no se ve en el paso 1`);
      await p.click('#ct-corto-btn');
      if ((await paso(p)).id !== 'contacto') falla(`${tag}: «Deja empresa y celular» no abrió el paso corto`);
      if (await p.locator('#ct-elegida-txt').textContent() !== 'Que te escribamos') falla(`${tag}: la rama elegida no se ve arriba`);
      if (await p.locator('#ct-corto:visible').count()) falla(`${tag}: la salida corta sigue visible en su propio paso`);
      if (!/Quiero que me contacten/.test(await p.locator('#form-transporte button[type=submit]').textContent())) falla(`${tag}: el botón del paso corto no dice «Quiero que me contacten»`);
      await continuar(p);
      const msgTel = await p.locator('#k-tel ~ .t-error-msg').textContent();
      if (msgTel !== 'Escribe tu celular.') falla(`${tag}: celular vacío dice «${msgTel}»`);
      const desc = await p.getAttribute('#k-tel', 'aria-describedby');
      const descId = desc && desc.split(' ').pop();
      if (!descId || await p.locator(`#${descId}`).textContent() !== msgTel) falla(`${tag}: aria-describedby del celular no apunta al error (${desc})`);
      await medir(p, 'corto-errores');
      await foto(p, 'corto-errores');
      await p.fill('#k-empresa', 'Transportes Prueba SpA'); await p.fill('#k-tel', '+56 9 6000 0009');
      await elegir(p, '#k-necesidad', 'Despacho seguido con transportistas externos');
      await medir(p, 'corto-lleno');
      await foto(p, 'corto-lleno');
      await continuar(p);
      await p.locator('.exito:not([hidden])').waitFor({ timeout: 5000 });
      await foto(p, 'corto-exito');
      const txt = await p.locator('.exito').textContent();
      if (!/de lunes a viernes de 9:00 a 18:30/.test(txt) || !/terminado en 0009/.test(txt) || /hoy/.test(txt)) falla(`${tag}: éxito corto ${txt}`);
      const env = R.envios.filter(e => e.tag === tag).pop();
      const c = env && env.cuerpo;
      if (!c || c.ref !== 'TRANSPORTE-CONTACTO' || c.tipo !== 'carga' || c.empresa !== 'Transportes Prueba SpA' || c.telefono !== '+56 9 6000 0009'
        || c.necesidad !== 'Despacho seguido con transportistas externos' || 'rut' in c || !c.atribucion || !c.envio_id) falla(`${tag}: payload corto ${JSON.stringify(c)}`);
      const capa = await p.evaluate(() => (window.dataLayer || []).filter(e => e.event === 'formulario_enviado'));
      R.capa.push({ tag, caso: 'corto', capa });
      if (capa.length !== 1 || capa[0].insurance_type !== 'TRANSPORTE-CONTACTO' || capa[0].form_tipo !== 'carga') falla(`${tag}: dataLayer corto ${JSON.stringify(capa)}`);
      consola(p, 'corto');
      await p.context().close();
    }
    // 1b. Tarjeta «No estoy seguro» → paso corto; ?tipo=contacto abre directo.
    {
      const p = await nuevo();
      await p.goto(`${BASE}/cotizar-transporte`, { waitUntil: 'networkidle' });
      await p.check('input[name=rama][value="contacto"]', { force: true });
      await continuar(p);
      if ((await paso(p)).id !== 'contacto') falla(`${tag}: «No estoy seguro» no lleva al paso corto`);
      await p.goto(`${BASE}/cotizar-transporte?tipo=contacto`, { waitUntil: 'networkidle' });
      if ((await paso(p)).id !== 'contacto') falla(`${tag}: ?tipo=contacto no abre el paso corto`);
      await p.click('.pt-volver');
      if ((await paso(p)).id !== 'tipo') falla(`${tag}: Volver desde el paso corto no lleva al tipo`);
      consola(p, 'no-se');
      await p.context().close();
    }

    // 2. ?tipo=comex: solo Importación / Exportación (+ No estoy seguro); con un embarque se pregunta el transbordo y RUT y correo son opcionales.
    {
      const p = await nuevo();
      await p.goto(`${BASE}/cotizar-transporte?tipo=comex&utm_source=meta&utm_campaign=comex_dic&fbclid=abc123`, { waitUntil: 'networkidle' });
      const visibles = await p.$$eval('.ct-rama:not([hidden]) input', xs => xs.filter(x => x.offsetParent).map(x => x.value));
      if (visibles.join() !== 'importacion,exportacion,contacto') falla(`${tag}: ?tipo=comex muestra ${visibles}`);
      if (!/importas o exportas/i.test(await p.locator('#ct-sub').textContent())) falla(`${tag}: subtítulo de comex`);
      await foto(p, 'comex-1-tipo');
      await p.check('input[name=rama][value="exportacion"]', { force: true });
      await continuar(p);
      if (await p.locator('#ct-elegida-txt').textContent() !== 'Exportación') falla(`${tag}: no se ve «Exportación» arriba`);
      if (!/exportación/.test(await p.locator('#ct-sub').textContent())) falla(`${tag}: el subtítulo no nombra la exportación`);
      await p.click('#c-materias'); await p.fill('#c-materias', 'alim'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
      await foto(p, 'exportacion-2-carga-rama');
      await continuar(p);
      await p.check('input[name=medio][value="Aéreo"]', { force: true });
      await p.fill('#c-pais', 'Perú');
      await elegir(p, '#c-incoterm', 'FOB');
      if (await p.locator('#g-transbordo:visible').count()) falla(`${tag}: el transbordo aparece antes de elegir «Un embarque»`);
      await p.check('input[name=frecuencia][value="uno"]', { force: true });
      if (!await p.locator('#g-transbordo:visible').count()) falla(`${tag}: «Un embarque» no pregunta el transbordo`);
      await p.fill('#c-valor', '25000'); await p.fill('#c-fecha-emb', hoyMas(20));
      await medir(p, 'exportacion-3-embarque-uno');
      await foto(p, 'exportacion-3-embarque-uno');
      await p.check('input[name=frecuencia][value="varios"]', { force: true });
      if (await p.locator('#g-transbordo:visible').count()) falla(`${tag}: «Varios al año» sigue preguntando el transbordo`);
      await p.check('input[name=frecuencia][value="uno"]', { force: true });
      // «Cambiar» vuelve al paso 1 y conserva lo escrito.
      await p.click('#ct-cambiar');
      if ((await paso(p)).id !== 'tipo') falla(`${tag}: «Cambiar» no vuelve al paso 1`);
      await p.check('input[name=rama][value="importacion"]', { force: true });
      await continuar(p); await continuar(p);
      if ((await paso(p)).id !== 'embarque' || await p.inputValue('#c-valor') !== '25.000') falla(`${tag}: cambiar de rama perdió los datos`);
      // Un embarque: RUT y correo dicen «(opcional)». Varios al año: obligatorios.
      await p.fill('#c-fecha-emb', hoyMas(20));
      await continuar(p);
      if (await p.locator('[data-opcional]:visible').count() !== 2 || await p.locator('#c-rut[required], #c-correo[required]').count()) falla(`${tag}: con un embarque, RUT y correo no son opcionales`);
      await medir(p, 'importacion-4-datos-un-embarque');
      await foto(p, 'importacion-4-datos-un-embarque');
      await p.click('.pt-volver');
      await p.check('input[name=frecuencia][value="varios"]', { force: true });
      if (await p.locator('#c-rut[required], #c-correo[required]').count() !== 2) falla(`${tag}: con varios al año, RUT y correo no quedaron obligatorios`);
      consola(p, 'comex');
      await p.context().close();
    }
    // 2b. El certificado retirado redirige al cotizador con la campaña.
    {
      const p = await nuevo();
      await p.goto(`${BASE}/seguros/transporte/certificado?operacion=exportacion&utm_campaign=carga_dic&fbclid=abc123`, { waitUntil: 'networkidle' });
      const u = new URL(p.url());
      if (u.pathname !== '/cotizar-transporte' || u.searchParams.get('tipo') !== 'exportacion' || u.searchParams.get('utm_campaign') !== 'carga_dic' || u.searchParams.get('fbclid') !== 'abc123') falla(`${tag}: redirección del certificado ${p.url()}`);
      if ((await paso(p)).id !== 'carga') falla(`${tag}: el certificado con operación no abre el paso 2`);
      consola(p, 'certificado');
      await p.context().close();
    }

    // 3. Persona natural: sin «Nombre de contacto»; mensajes de vacío; red caída → aviso con foco y WhatsApp con datos.
    {
      let intento = 0;
      const p = await nuevo(() => (++intento === 1 ? 'abort' : { status: 200, body: { success: true } }));
      await p.goto(`${BASE}/cotizar-transporte?tipo=importacion`, { waitUntil: 'networkidle' });
      if (await p.locator('#ct-elegida-txt').textContent() !== 'Importación' || !await p.locator('#ct-elegida:visible').count()) falla(`${tag}: ?tipo=importacion no muestra la rama arriba`);
      await foto(p, 'importacion-2-tipo-param');
      await p.click('#c-materias'); await p.fill('#c-materias', 'texti'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
      await continuar(p);
      await p.check('input[name=medio][value="Marítimo"]', { force: true });
      await p.fill('#c-pais', 'China');
      await p.check('input[name=frecuencia][value="varios"]', { force: true });
      await p.fill('#c-valor', '40000'); await elegir(p, '#c-embarques', '6 a 12'); await p.fill('#c-valor-anual', '300000');
      await continuar(p);
      if ((await paso(p)).id !== 'contratante') falla(`${tag}: no llegó a «Tus datos»`);
      if (!/Tus datos/.test(await p.locator('.pt-paso[data-paso="contratante"] .pt-tit').textContent())) falla(`${tag}: el paso no se llama «Tus datos»`);
      await continuar(p);
      const msgRut = await p.locator('#c-rut ~ .t-error-msg').textContent(), msgCorreo = await p.locator('#c-correo ~ .t-error-msg').textContent();
      if (msgRut !== 'Escribe el RUT.' || msgCorreo !== 'Escribe tu correo.') falla(`${tag}: mensajes de vacío «${msgRut}» / «${msgCorreo}»`);
      await medir(p, 'importacion-4-datos-errores');
      await foto(p, 'importacion-4-datos-errores');
      await p.fill('#c-rut', '7682632'); await p.locator('#c-rut').blur();
      if (!/dígito verificador/.test(await p.locator('#c-rut ~ .t-error-msg').textContent())) falla(`${tag}: RUT inválido no dice «dígito verificador»`);
      await p.check('input[name=tipo_persona][value="natural"]', { force: true });
      if (await p.locator('#w-nombre:visible').count()) falla(`${tag}: persona natural sigue pidiendo «Nombre de contacto»`);
      if (await p.locator('label[for="c-empresa"]').textContent() !== 'Nombre completo' || !/a tu nombre/.test(await p.locator('#c-rut ~ .pt-ayuda').textContent())) falla(`${tag}: rótulos de persona natural`);
      await p.fill('#c-rut', '22.222.222-2'); await p.fill('#c-empresa', 'Ana Pérez Soto'); await p.fill('#c-tel', '960000003'); await p.fill('#c-correo', 'prueba@example.com');
      await medir(p, 'importacion-4-datos-natural');
      await foto(p, 'importacion-4-datos-natural');
      await continuar(p);
      await p.locator('.aviso:not([hidden])').waitFor({ timeout: 8000 });
      await p.waitForTimeout(200);
      const foco = await p.evaluate(() => document.activeElement && document.activeElement.className);
      if (!/aviso/.test(foco)) falla(`${tag}: con la red caída el foco quedó en «${foco}»`);
      const wa = decodeURIComponent((await p.getAttribute('.aviso-wa', 'href')).split('text=')[1] || '');
      if (!/importación/.test(wa) || !/Ana Pérez Soto/.test(wa) || !/Textiles/.test(wa) || !/US\$40\.000/.test(wa)) falla(`${tag}: WhatsApp del aviso sin datos: ${wa}`);
      await foto(p, 'importacion-red-caida');
      await continuar(p);
      await p.locator('.exito:not([hidden])').waitFor({ timeout: 5000 });
      const c = R.envios.filter(e => e.tag === tag && e.cuerpo.ref === 'IMPORTACION').pop().cuerpo;
      if (c.nombre !== 'Ana Pérez Soto' || c.tipo_persona !== 'natural' || c.rut !== '22.222.222-2') falla(`${tag}: payload persona natural ${JSON.stringify(c)}`);
      const txt = await p.locator('.pt-exito-txt').textContent();
      if (!/de lunes a viernes de 9:00 a 18:30/.test(txt)) falla(`${tag}: éxito importación ${txt}`);
      // Paso del tiempo: el éxito sigue igual a los 10 s.
      if (!mob) { await p.waitForTimeout(10000); if (!await p.locator('.exito:not([hidden])').count()) falla(`${tag}: el éxito desapareció a los 10 s`); }
      await foto(p, 'importacion-5-exito');
      consola(p, 'natural');
      await p.context().close();
    }

    // 4. Otras páginas: comex (Cotizar → ?tipo=comex), portada, transporte y póliza anual.
    {
      const p = await nuevo();
      await p.goto(`${BASE}/seguros/transporte/importaciones-exportaciones`, { waitUntil: 'networkidle' });
      if (await p.locator('a[href*="/seguros/transporte/certificado"]').count()) falla(`${tag}: comex sigue enlazando el certificado`);
      await foto(p, 'comex-barra', '#comparar');
      await foto(p, 'comex-cierre', '#contacto');
      await p.goto(`${BASE}/`, { waitUntil: 'networkidle' });
      await p.evaluate(() => { const a = document.querySelector('.bn [href="/cotizar-transporte?tipo=comex"]'); const bn = a.closest('.bn'); document.querySelectorAll('.bn').forEach(x => { x.hidden = x !== bn; }); bn.classList.add('is-activo'); });
      await p.goto(`${BASE}/seguros/transporte`, { waitUntil: 'networkidle' });
      if (!await p.locator('.cta-tr a[href="/cotizar-transporte?tipo=contacto"]').count()) falla(`${tag}: /seguros/transporte sin la salida corta`);
      await foto(p, 'transporte-bloque', '.cta-tr');
      await p.goto(`${BASE}/seguros/transporte/poliza-anual`, { waitUntil: 'networkidle' });
      if (/el mismo día/.test(await p.textContent('main'))) falla(`${tag}: póliza anual sigue prometiendo «el mismo día»`);
      await foto(p, 'poliza-puntos', '.puntos-tr');
      consola(p, 'paginas');
      await p.context().close();
    }
  }
  fs.writeFileSync(__dirname + '/qa-ux-resultado.json', JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R.alturas, null, 2));
  console.log('fallas:', R.fallas.length ? R.fallas : 'ninguna', '· envíos interceptados:', R.envios.length);
  await b.close();
})();
