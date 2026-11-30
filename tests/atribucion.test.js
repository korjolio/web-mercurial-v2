// Pruebas de la atribución de leads: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const nav = require('../src/js/atribucion.js');
const srv = require('../atribucion.js');

const DIA = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 10, 30, 15, 0, 0);
const almacen = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
const visita = (a, search, referrer, pagina, ahora) => nav.crear({ search, referrer, pagina: 'https://mercurial.cl' + pagina, ahora, almacen: a });

test('deduce la fuente: gclid → google/cpc; Google orgánico; Instagram; fbclid sin referrer', () => {
  assert.deepEqual(
    [nav.toqueDe('?gclid=Cj0KCQiA1234567890', 'https://www.google.com/', 'x', T0)].map(t => [t.utm_source, t.utm_medium, t.deducido, t.nivel])[0],
    ['google', 'cpc', true, 2]);
  const org = nav.toqueDe('', 'https://www.google.cl/', 'x', T0);
  assert.deepEqual([org.utm_source, org.utm_medium, org.nivel, org.referrer], ['google', 'organic', 1, 'www.google.cl']);
  assert.equal(nav.toqueDe('', 'https://l.instagram.com/', 'x', T0).utm_source, 'instagram');
  const fb = nav.toqueDe('?fbclid=IwAR0abcdefghijk', '', 'x', T0);
  assert.deepEqual([fb.utm_source, fb.utm_medium, fb.fbclid], ['facebook', 'social', 'IwAR0abcdefghijk']);
  const directo = nav.toqueDe('', 'https://mercurial.cl/seguro-auto', 'x', T0);
  assert.deepEqual([directo.utm_source, directo.referrer, directo.nivel], [undefined, undefined, 0]);
  const conUtm = nav.toqueDe('?utm_source=meta&utm_campaign=auto_nov', 'https://l.facebook.com/', 'x', T0);
  assert.deepEqual([conUtm.utm_source, conUtm.deducido], ['meta', undefined]);
});

test('primer y último toque: la visita directa no pisa; otra campaña sí; vence a los 90 días', () => {
  const a = almacen();
  visita(a, '?utm_source=meta&utm_campaign=auto_nov&fbclid=IwAR0abcdefghijk', 'https://l.facebook.com/', '/seguro-auto', T0);
  let at = visita(a, '', '', '/', T0 + 2 * DIA).paraEnvio();
  assert.equal(at.ultimo.utm_campaign, 'auto_nov');
  assert.equal(at.ultimo.llegada, 'https://mercurial.cl/seguro-auto');
  assert.equal(at.primero, undefined); // mismo toque: solo va `ultimo`
  // Google orgánico (nivel 1) no pisa un toque con parámetros (nivel 2)
  at = visita(a, '', 'https://www.google.com/', '/', T0 + 3 * DIA).paraEnvio();
  assert.equal(at.ultimo.utm_source, 'meta');
  // Otra campaña sí: el primero se conserva
  at = visita(a, '?gclid=Cj0KCQiA1234567890', 'https://www.google.com/', '/seguros/flotas', T0 + 4 * DIA).paraEnvio();
  assert.deepEqual([at.ultimo.utm_source, at.ultimo.utm_medium, at.primero.utm_campaign], ['google', 'cpc', 'auto_nov']);
  // 92 días después del primero: el primero venció y pasa a ser el último (88 días, vigente)
  at = visita(a, '', '', '/', T0 + 92 * DIA).paraEnvio();
  assert.equal(at.ultimo.gclid, 'Cj0KCQiA1234567890');
  assert.equal(at.primero, undefined);
});

test('visita directa sin nada guardado queda como toque (para la página de llegada) y luego la pisa un referido', () => {
  const a = almacen();
  let at = visita(a, '', '', '/seguros/incendio', T0).paraEnvio();
  assert.equal(at.ultimo.llegada, 'https://mercurial.cl/seguros/incendio');
  assert.equal(at.ultimo.utm_source, undefined);
  at = visita(a, '', 'https://www.linkedin.com/', '/', T0 + DIA).paraEnvio();
  assert.deepEqual([at.ultimo.utm_source, at.primero.llegada], ['linkedin', 'https://mercurial.cl/seguros/incendio']);
});

test('ref y enlaces: WhatsApp con y sin texto, ya marcado, mailto simple', () => {
  const at = visita(almacen(), '?utm_source=meta&utm_campaign=Auto Nov', '', '/seguro-auto', T0);
  assert.equal(at.ref('/seguro-auto'), 'ref: meta/Auto-Nov · /seguro-auto');
  const a = href => ({ h: href, getAttribute() { return this.h; }, setAttribute(_, v) { this.h = v; } });
  const wa = a('https://wa.me/56939319546?text=Hola%20Mercurial%2C%20tengo%20una%20consulta.');
  nav.marcarEnlace(wa, 'ref: meta/x · /'); nav.marcarEnlace(wa, 'ref: otra · /');
  assert.equal(new URL(wa.h).searchParams.get('text'), 'Hola Mercurial, tengo una consulta. (ref: meta/x · /)');
  const vacio = a('https://wa.me/56939319546');
  nav.marcarEnlace(vacio, 'ref: directo · /');
  assert.equal(new URL(vacio.h).searchParams.get('text'), 'Hola Mercurial (ref: directo · /)');
  const dh = a('https://wa.me/56939319546?text=' + encodeURIComponent('Hola (ref: DH-META)'));
  nav.marcarEnlace(dh, 'ref: meta · /'); assert.ok(dh.h.endsWith(encodeURIComponent('Hola (ref: DH-META)')));
  const m = a('mailto:contacto@mercurial.cl');
  nav.marcarEnlace(m, 'ref: google/x · /');
  assert.equal(m.h, 'mailto:contacto@mercurial.cl?subject=' + encodeURIComponent('Consulta desde mercurial.cl (ref: google/x · /)'));
  const conCuerpo = a('mailto:contacto@mercurial.cl?subject=a&body=b');
  nav.marcarEnlace(conCuerpo, 'ref: x · /'); assert.equal(conCuerpo.h, 'mailto:contacto@mercurial.cl?subject=a&body=b');
});

test('servidor: normaliza UTM en vez de descartarlas y deja log', () => {
  const log = [];
  const at = srv.leerAtribucion({ atribucion: { ultimo: {
    utm_source: 'l.facebook.com', utm_campaign: 'Campaña Auto | Nov', utm_content: '¿?', gclid: 'malo!', fbclid: 'IwAR0abcdefghijk',
    referrer: 'evil<script>', llegada: 'https://otro.cl/x', t: T0 - DIA, deducido: true
  } } }, l => log.push(l), T0);
  assert.equal(at.ultimo.fuente, 'l-facebook-com');
  assert.equal(at.ultimo.campana, 'Campana-Auto-Nov');
  assert.equal(at.ultimo.contenido, '');
  assert.equal(at.ultimo.gclid, '');
  assert.equal(at.ultimo.referrer, undefined);
  assert.equal(at.ultimo.llegada, '');
  assert.equal(at.primero, at.ultimo);
  assert.ok(log.some(l => l.includes('Normalizado ultimo.utm_campaign')));
  assert.ok(log.some(l => l.includes('Descartado ultimo.utm_content')));
  assert.ok(log.some(l => l.includes('Descartado ultimo.gclid')));
  assert.deepEqual(srv.clicMeta(at), { fbclid: 'IwAR0abcdefghijk', t: T0 - DIA });
});

test('servidor: formato anterior (utm sueltos), correo, motor y tracking del CRM', () => {
  const legado = srv.leerAtribucion({ utm_source: 'as', fbclid: 'IwAR0abcdefghijk', fbclid_t: T0 }, () => {}, T0 + 1000);
  assert.deepEqual([legado.ultimo.fuente, legado.ultimo.fbclid], ['as', 'IwAR0abcdefghijk']);
  assert.equal(srv.leerAtribucion({}, () => {}).ultimo, null);
  assert.deepEqual(srv.lineasCorreo(srv.leerAtribucion({}, () => {})), ['Enlace marcado: sin marcar (directo)', 'Origen (último toque): directo (sin marca)']);

  const at = srv.leerAtribucion({ atribucion: {
    ultimo: { utm_source: 'google', utm_medium: 'cpc', gclid: 'Cj0KCQiA1234567890', llegada: 'https://mercurial.cl/seguros/flotas', referrer: 'www.google.com', t: T0, deducido: true },
    primero: { utm_source: 'meta', utm_campaign: 'auto_nov', fbclid: 'IwAR0abcdefghijk', t: T0 - 5 * DIA }
  } }, () => {}, T0);
  const lineas = srv.lineasCorreo(at);
  assert.equal(lineas[0], 'Enlace marcado: fuente google · medio cpc (deducido)');
  assert.ok(lineas[1].includes('llegó a /seguros/flotas') && lineas[1].includes('desde www.google.com'));
  assert.ok(lineas.some(l => l.startsWith('Primer toque: fuente meta · campaña auto_nov')));
  assert.ok(lineas.includes('gclid: Cj0KCQiA1234567890') && lineas.includes('fbclid: IwAR0abcdefghijk'));

  const m = srv.camposMotor(at);
  assert.deepEqual(m.arriba, { fuente: 'google', medio: 'cpc', campana: '', contenido: '' });
  assert.equal(m.datos.gclid, 'Cj0KCQiA1234567890');
  assert.equal(m.datos.fbclid, 'IwAR0abcdefghijk');
  assert.equal(m.datos.origen_deducido, 'sí');

  const t = srv.trackingCrm(at, 'https://mercurial.cl/cotizar-pyme', '2026-11-30T15:00:00.000Z');
  assert.deepEqual(Object.keys(t).sort(), ['gclid', 'pageUrl', 'receivedAt', 'utm_medium', 'utm_source']);
});
