// QA del PR 1 (C1, C2, C3, C4, A1, A2) contra el servidor local en modo simulación (servidor.sh).
// Uso: node qa/fix/scripts/pr1.js antes|despues  → capturas en qa/fix/pr1/ y resultado en qa/fix/pr1/<modo>.json
const { chromium } = require('playwright');
const fs = require('fs');
const MODO = process.argv[2] || 'antes';
const OUT = __dirname + '/../pr1/';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3999';
const R = { consola: [] };
const crmModo = m => fs.writeFileSync('/tmp/qa-fix/crm-modo', m);
const VPS = [['desktop', { width: 1440, height: 900 }, false], ['movil', { width: 390, height: 844 }, true]];
(async () => {
  const b = await chromium.launch();
  const nuevo = async (vp, mobile) => {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mobile ? 3 : 1, isMobile: mobile, hasTouch: mobile, locale: 'es-CL',
      extraHTTPHeaders: { 'X-Forwarded-For': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
    await ctx.addInitScript(() => localStorage.setItem('mercurial_cookie_consent', JSON.stringify({ estado: 'rechazado', fecha: new Date().toISOString() })));
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return (u.hostname === 'localhost' || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) ? r.continue() : r.abort(); });
    const p = await ctx.newPage(); p.reqs = [];
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) R.consola.push(m.text()); });
    p.on('pageerror', e => R.consola.push('pageerror: ' + e.message));
    p.on('request', r => { if (r.url().includes('/api/')) { try { p.reqs.push(JSON.parse(r.postData() || '{}')); } catch (e) {} } });
    return p;
  };
  const desborde = p => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  // ── A1: selector «Tipo de persona» ──
  R.A1 = {};
  for (const [tag, vp, mob] of [['desktop', { width: 1336, height: 900 }, false], ...VPS.slice(1)]) {
    const p = await nuevo(vp, mob);
    await p.goto(BASE + '/cotizar-pyme', { waitUntil: 'networkidle' });
    await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent')?.remove());
    await p.locator('#sec-contratante .cp-seg label', { hasText: 'Persona natural' }).click();
    await p.mouse.move(0, 0); await p.waitForTimeout(600);
    R.A1[tag] = await p.evaluate(() => {
      const s = document.querySelector('#sec-contratante .cp-seg'); const ls = [...s.querySelectorAll('label')];
      const r = e => e.getBoundingClientRect();
      return { contenedor: Math.round(r(s).width), botones: Math.round(ls.reduce((a, l) => a + r(l).width, 0)), alto: +r(s).height.toFixed(1), altoRut: +r(document.getElementById('rut')).height.toFixed(1) };
    });
    R.A1[tag].desborde = await desborde(p);
    await p.locator('#sec-contratante').screenshot({ path: `${OUT}A1-selector-${MODO}-${tag}.png` });
    await p.context().close();
  }

  // ── C1 + C2 + C3: flujo pyme completo ──
  for (const [tag, vp, mob] of VPS) {
    const p = await nuevo(vp, mob);
    await p.goto(BASE + '/cotizar-pyme', { waitUntil: 'networkidle' });
    await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent')?.remove());
    const elegir = async (id, v) => { if (!mob) { const bt = p.locator(`#${id} + .sel-btn`); await bt.scrollIntoViewIfNeeded(); await bt.click(); await p.locator('.sel-lista:not([hidden]) li', { hasText: v }).first().click(); } else await p.selectOption(`#${id}`, v); };
    const combo = async (id, t) => { await p.locator(`#${id}`).scrollIntoViewIfNeeded(); await p.fill(`#${id}`, ''); await p.click(`#${id}`); await p.type(`#${id}`, t, { delay: 15 }); await p.waitForTimeout(150); await p.locator(`#${id}_list li[role=option]`).first().click(); };
    const llenar = async (correo) => {
      await p.fill('#c_nombre', 'Revisor'); await p.fill('#c_apellido', 'QA'); await p.fill('#c_email', correo); await p.fill('#c_telefono', '+56 9 1234 5678');
      await p.fill('#rut', '76.826.322-1'); await p.fill('#razon_social', 'Prueba SpA');
      await elegir('tipo_ubicacion', 'Urbano');
      await p.fill('#direccion', 'Calle 1'); await combo('comuna', 'Providencia');
      await p.fill('#pisos', '1'); await elegir('muro', 'Concreto'); await elegir('techo', 'Concreto'); await elegir('antiguedad', 'Hasta 15 años');
      await combo('actividad', 'ferret');
      // C1: montos con punto de miles, como se escriben en Chile
      await p.click('#m_edificio'); await p.keyboard.type('2.000.000');
      await p.click('#m_contenido'); await p.keyboard.type('15.000');
    };
    const enviar = async () => {
      await p.click('#pyme_submit_btn');
      await p.waitForSelector('#responseModal.active', { timeout: 15000 }).catch(() => {});
      await p.waitForTimeout(500);
      return { modal: await p.textContent('#modalTitle').catch(() => null), error: await p.isVisible('#formError') ? await p.textContent('#formError') : null };
    };
    crmModo('201');
    await llenar('qa@example.com');
    await p.locator('#m_contenido').scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}C1-montos-${MODO}-${tag}.png` });
    R['C1-' + tag] = { valores: await p.evaluate(() => [m_edificio.value, m_contenido.value]) };
    const r1 = await enviar();
    const env1 = p.reqs.filter(x => x.product === 'pyme').at(-1);
    R['C1-' + tag].envio = r1; R['C1-' + tag].amounts = env1 && env1.amounts;
    await p.click('#closeModalBtn').catch(() => {});
    await p.waitForTimeout(400);
    // C2: estado del formulario tras el envío exitoso (sin recargar)
    R['C2-' + tag] = await p.evaluate(() => ({
      selects: Object.fromEntries([...document.querySelectorAll('select[data-catalogo]')].map(s => [s.id, s.value])),
      comuna: document.getElementById('comuna').value, coberturasAbiertas: document.getElementById('detalles_coberturas').open
    }));
    await p.locator('#sec-ubicacion, #tipo_ubicacion').first().evaluate(e => (e.closest('section') || e).scrollIntoView({ block: 'start' }));
    await p.screenshot({ path: `${OUT}C2-tras-envio-${MODO}-${tag}.png` });
    // Segundo envío sin tocar nada: ¿qué pasa? (antes: valida comuna y actividad «fantasma» del primer envío)
    const n = p.reqs.length;
    await p.click('#pyme_submit_btn'); await p.waitForTimeout(800);
    R['C2-' + tag].segundoEnvioSinDatosSalio = p.reqs.length > n;
    R['C2-' + tag].errorVisible = await p.isVisible('#formError');
    // C3: correo con tilde (el CRM lo rechaza) y CRM caído
    await p.goto(BASE + '/cotizar-pyme', { waitUntil: 'networkidle' });
    await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent')?.remove());
    crmModo('400');
    await llenar('josé@empresa.cl');
    const r3 = await enviar();
    R['C3-correo-tilde-' + tag] = { ...r3, campoCorreoMarcado: await p.evaluate(() => c_email.closest('.cp-field').classList.contains('has-error')), mensajeCorreo: await p.evaluate(() => c_email.closest('.cp-field').querySelector('.cp-error').textContent) };
    await p.screenshot({ path: `${OUT}C3-correo-tilde-${MODO}-${tag}.png` });
    await p.click('#closeModalBtn').catch(() => {});
    await p.fill('#c_email', 'qa@example.com');
    crmModo('500');
    const r4 = await enviar();
    R['C3-crm-caido-' + tag] = r4;
    await p.screenshot({ path: `${OUT}C3-crm-caido-${MODO}-${tag}.png` });
    R['desborde-pyme-' + tag] = await desborde(p);
    await p.context().close();
  }
  crmModo('201');

  // ── C4: el reclamo no debe empujar formulario_enviado; la consulta sí, con form_type e insurance_type ──
  for (const [tag, vp, mob] of VPS) {
    const p = await nuevo(vp, mob);
    for (const tipo of ['reclamo', 'consulta']) {
      await p.goto(BASE + '/consultas-y-reclamos', { waitUntil: 'networkidle' });
      await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent')?.remove());
      await p.locator(`input[name="tipo"][value="${tipo}"]`).check({ force: true });
      const form = p.locator('form[data-envio]');
      await form.locator('input[name="nombre"]').fill('Revisor QA');
      await form.locator('input[name="correo"]').fill('qa@example.com');
      await form.locator('input[name="telefono"]').fill('+56 9 1234 5678');
      await form.locator('textarea[name="mensaje"]').fill('Prueba de QA, no responder.');
      await form.locator('button[type="submit"]').click();
      await p.waitForTimeout(1500);
      R[`C4-${tipo}-${tag}`] = await p.evaluate(() => (window.dataLayer || []).filter(e => e && e.event && !/^gtm\./.test(e.event) && e.event !== 'cookie_consent_default'));
      if (tipo === 'reclamo') await p.screenshot({ path: `${OUT}C4-reclamo-${MODO}-${tag}.png` });
    }
    await p.context().close();
  }

  // ── A2: 5 envíos con error (patente inválida) y el 6.º válido, misma IP ──
  const ip = '10.200.1.' + Math.floor(Math.random() * 250);
  const auto = patente => ({ tipo: 'auto', nombre: 'Revisor QA', rut: '11.111.111-1', comuna: 'Providencia', telefono: '+56 9 1234 5678', correo: 'qa@example.com', patente });
  const estados = [];
  for (let i = 0; i < 6; i++) {
    const r = await fetch(BASE + '/api/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(auto(i < 5 ? 'XX' : 'ABCD12')) });
    estados.push(r.status);
  }
  R.A2 = { estados };
  // Patente inválida en el navegador: ¿la marca antes de ir al servidor?
  for (const [tag, vp, mob] of VPS) {
    const p = await nuevo(vp, mob);
    await p.goto(BASE + '/seguro-auto', { waitUntil: 'networkidle' });
    await p.evaluate(() => document.querySelector('#cookie-banner, .cookie-banner, .consent')?.remove());
    const f = p.locator('form[data-envio="auto"]');
    await f.locator('#a-pat').fill('XX');
    await f.locator('input[name="nombre"]').fill('Revisor QA');
    await f.locator('input[name="rut"]').fill('11.111.111-1');
    await f.locator('input[name="comuna"]').fill('Providencia');
    await f.locator('input[name="telefono"]').fill('+56 9 1234 5678');
    await f.locator('input[name="correo"]').fill('qa@example.com');
    const n = p.reqs.length;
    await f.locator('button[type="submit"]').click(); await p.waitForTimeout(1200);
    R['A2-patente-' + tag] = { llegoAlServidor: p.reqs.length > n, mensaje: await p.textContent('#ae-pat') };
    await f.locator('#a-pat').scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}A2-patente-${MODO}-${tag}.png` });
    await p.context().close();
  }
  fs.writeFileSync(`${OUT}${MODO}.json`, JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R, null, 1));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
