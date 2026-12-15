/**
 * Atribución de leads (30-11-2026): de dónde llegó cada visitante, para que todo lead del sitio llegue marcado.
 *
 * Al cargar cada página lee de la URL utm_source/medium/campaign/content/term y los identificadores de clic
 * de anuncios (gclid, gbraid, wbraid de Google; fbclid de Meta), el sitio de referencia externo (solo el
 * dominio) y la página de llegada. Si no hay utm_source, la fuente se deduce del clic o del sitio de
 * referencia (google/organic, instagram/social, …) y el toque queda con `deducido: true`.
 *
 * Guarda primer y último toque en localStorage ('mercurial_atribucion'), cada uno vence a los 90 días.
 * El último toque solo lo reemplaza una visita de igual o mayor nivel: con parámetros (2) > con sitio de
 * referencia externo (1) > directa (0). Una visita directa nunca pisa nada (solo se guarda si no hay nada).
 * Sin almacenamiento (modo privado estricto) vale solo la página actual.
 *
 * window.mercurialAtribucion:
 *   - paraEnvio(): { ultimo, primero } para mandar con los formularios (server.js valida y normaliza).
 *   - ultimo(): el último toque (o {}).
 *   - ref(): referencia corta «ref: fuente/campaña · /ruta» que se agrega a los enlaces de WhatsApp y correo.
 * Además, al hacer clic en un enlace wa.me o mailto: simple, le agrega esa referencia (si no trae una), y cada clic a
 * WhatsApp empuja el evento whatsapp_contact al dataLayer (GTM/GA4).
 *
 * Va en el <head> de todas las páginas, antes de sitio.js y cotizar-pyme.js. No usa cookies de terceros ni
 * manda nada por sí mismo: los datos solo salen con un formulario o un mensaje que la persona envía.
 */
(function () {
  var CLAVE = 'mercurial_atribucion';
  var VIGENCIA = 90 * 24 * 3600 * 1000;
  var UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  var CLICS = ['gclid', 'gbraid', 'wbraid', 'fbclid'];
  var CLIC_OK = /^[A-Za-z0-9_-]{10,500}$/;
  var PROPIO = /(^|\.)mercurial\.cl$|^localhost$|^127\.0\.0\.1$/i;
  // Sitio de referencia → fuente y medio (en orden; el primero que calce).
  var REFERENTES = [
    [/(^|\.)google\.[a-z.]+$|googlequicksearchbox/, 'google', 'organic'],
    [/(^|\.)bing\.com$/, 'bing', 'organic'],
    [/(^|\.)yahoo\.[a-z.]+$/, 'yahoo', 'organic'],
    [/(^|\.)duckduckgo\.com$/, 'duckduckgo', 'organic'],
    [/(^|\.)instagram\.com$|^com\.instagram\./, 'instagram', 'social'],
    [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$|^com\.facebook\./, 'facebook', 'social'],
    [/(^|\.)(linkedin\.com|lnkd\.in)$|^com\.linkedin\./, 'linkedin', 'social'],
    [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'x', 'social'],
    [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube', 'social'],
    [/(^|\.)tiktok\.com$/, 'tiktok', 'social'],
    [/(^|\.)(whatsapp\.com|wa\.me)$|^com\.whatsapp/, 'whatsapp', 'social'],
    [/(^|\.)(chatgpt\.com|openai\.com)$/, 'chatgpt', 'referral'],
    [/(^|\.)perplexity\.ai$/, 'perplexity', 'referral'],
    [/(^|\.)gemini\.google\.com$/, 'gemini', 'referral']
  ];

  function hostDe(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
  }

  function deducir(t) {
    var fuente = '', medio = '';
    if (t.gclid || t.gbraid || t.wbraid) { fuente = 'google'; medio = 'cpc'; }
    else if (t.referrer) {
      for (var i = 0; i < REFERENTES.length; i++) {
        if (REFERENTES[i][0].test(t.referrer)) { fuente = REFERENTES[i][1]; medio = REFERENTES[i][2]; break; }
      }
      if (!fuente) { fuente = t.referrer.replace(/^www\./, ''); medio = 'referral'; }
    } else if (t.fbclid) { fuente = 'facebook'; medio = 'social'; } // navegador de Facebook/Instagram sin referrer
    if (!fuente) return;
    t.utm_source = fuente;
    if (!t.utm_medium) t.utm_medium = medio;
    t.deducido = true;
  }

  // Toque de esta página. nivel: 2 con parámetros, 1 con sitio de referencia externo, 0 directa.
  function toqueDe(search, referrer, pagina, ahora) {
    var q = new URLSearchParams(search), t = { t: ahora, llegada: pagina }, nivel = 0;
    UTM.forEach(function (k) { var v = (q.get(k) || '').trim(); if (v) { t[k] = v.slice(0, 100); nivel = 2; } });
    CLICS.forEach(function (k) { var v = q.get(k); if (v && CLIC_OK.test(v)) { t[k] = v; nivel = 2; } });
    var host = hostDe(referrer);
    if (host && !PROPIO.test(host)) { t.referrer = host.slice(0, 120); if (!nivel) nivel = 1; }
    if (!t.utm_source) deducir(t);
    t.nivel = nivel;
    return t;
  }

  function vigente(t, ahora) {
    return t && typeof t === 'object' && typeof t.t === 'number' && ahora - t.t < VIGENCIA && t.t <= ahora + 60000 ? t : null;
  }

  // Calcula el estado nuevo a partir del guardado y el toque de esta página (sin efectos: se prueba aparte).
  function combinar(guardado, toque, ahora) {
    var g = guardado || {};
    var ultimo = vigente(g.ultimo, ahora), primeroPrevio = vigente(g.primero, ahora);
    var cambia = !ultimo || (toque.nivel > 0 && toque.nivel >= (ultimo.nivel || 0));
    if (cambia) ultimo = toque;
    var primero = primeroPrevio || ultimo;
    return { primero: primero, ultimo: ultimo, cambio: cambia || primero !== primeroPrevio };
  }

  function crear(entorno) {
    var ahora = entorno.ahora;
    var toque = toqueDe(entorno.search, entorno.referrer, entorno.pagina, ahora);
    var guardado = null;
    try { guardado = JSON.parse(entorno.almacen.getItem(CLAVE) || 'null'); } catch (e) { guardado = null; }
    var estado = combinar(guardado, toque, ahora);
    if (estado.cambio) {
      try { entorno.almacen.setItem(CLAVE, JSON.stringify({ primero: estado.primero, ultimo: estado.ultimo })); } catch (e) { /* sin almacenamiento vale solo esta página */ }
    }
    var limpio = function (t) {
      if (!t) return undefined;
      var o = {};
      Object.keys(t).forEach(function (k) { if (k !== 'nivel' && t[k] !== '' && t[k] != null) o[k] = t[k]; });
      return o;
    };
    var corto = function (v) { return String(v || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); };
    return {
      paraEnvio: function () {
        var u = limpio(estado.ultimo), p = limpio(estado.primero);
        return p && u && p.t === u.t ? { ultimo: u } : { ultimo: u, primero: p };
      },
      ultimo: function () { return limpio(estado.ultimo) || {}; },
      ref: function (ruta) {
        var u = estado.ultimo || {};
        var origen = [corto(u.utm_source) || 'directo', corto(u.utm_campaign)].filter(Boolean).join('/');
        return 'ref: ' + origen + ' · ' + String(ruta || '/').slice(0, 60);
      }
    };
  }

  // Agrega la referencia a un enlace de WhatsApp (en el texto) o mailto: simple (en el asunto), una sola vez.
  function marcarEnlace(a, ref) {
    var href = a.getAttribute('href') || '';
    if (/^https:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(href)) {
      var u;
      try { u = new URL(href); } catch (e) { return; }
      var texto = u.searchParams.get('text') || 'Hola Mercurial';
      if (/\(ref: /.test(texto)) return;
      var otros = [];
      u.searchParams.forEach(function (v, k) { if (k !== 'text') otros.push(encodeURIComponent(k) + '=' + encodeURIComponent(v)); });
      otros.push('text=' + encodeURIComponent(texto + ' (' + ref + ')'));
      a.setAttribute('href', u.origin + u.pathname + '?' + otros.join('&'));
    } else if (/^mailto:[^?]+(\?subject=[^&]*)?$/i.test(href)) {
      var partes = href.split('?subject=');
      var asunto = partes[1] ? decodeURIComponent(partes[1]) : 'Consulta desde mercurial.cl';
      if (/\(ref: /.test(asunto)) return;
      a.setAttribute('href', partes[0] + '?subject=' + encodeURIComponent(asunto + ' (' + ref + ')'));
    }
  }

  var api = { crear: crear, marcarEnlace: marcarEnlace, toqueDe: toqueDe, combinar: combinar };
  if (typeof module === 'object' && module.exports) module.exports = api; // pruebas (node --test)
  if (typeof window === 'undefined') return;

  var almacen;
  try { almacen = window.localStorage; } catch (e) { almacen = null; }
  var atrib = crear({
    search: location.search,
    referrer: document.referrer,
    pagina: location.origin + location.pathname,
    ahora: Date.now(),
    almacen: almacen || { getItem: function () { return null; }, setItem: function () {} }
  });
  window.mercurialAtribucion = atrib;

  // Clic (también con la rueda o el menú contextual, para «copiar enlace») en WhatsApp o correo.
  ['click', 'auxclick', 'contextmenu'].forEach(function (tipo) {
    document.addEventListener(tipo, function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      marcarEnlace(a, atrib.ref(location.pathname));
      // WhatsApp es el canal principal: cada clic (no el menú contextual) empuja whatsapp_contact, que GTM ya espera
      // para la etiqueta GA4 del mismo nombre. /wa/desgravamen es la redirección a wa.me de la campaña de Meta.
      if (tipo !== 'contextmenu' && /^(https:\/\/(wa\.me|api\.whatsapp\.com)\/|\/wa\/)/i.test(a.getAttribute('href') || '')) {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ event: 'whatsapp_contact', contact_method: 'whatsapp', conversion_type: 'contact', page_path: location.pathname });
      }
    }, true);
  });
})();
