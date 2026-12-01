/**
 * Píxel de OpenAI (anuncios en ChatGPT). Mismo patrón que meta.js: nada se carga sin
 * consentimiento (src/js/consent.js, que va antes en el <head>).
 *
 * Es el snippet oficial de OpenAI, solo que se ejecuta al aceptar las cookies.
 * Modo depuración (debug: true, mensajes en la consola): solo en localhost o al abrir
 * cualquier página con ?oaiq_debug=1. En producción va en false.
 *
 * Conversión: window.mercurialOpenAI.lead(idEnvio) manda el evento estándar `lead_created`
 * (https://developers.openai.com/ads/measurement-pixel) con el id de envío del formulario como
 * `event_id` (OpenAI deduplica por píxel + evento + event_id, así un reintento no cuenta dos veces).
 * Lo llaman sitio.js y cotizar-pyme.js tras un envío exitoso. Sin consentimiento no hace nada.
 */
(function () {
  var PIXEL_ID = 'CZHRJYHEQCciDYpmcFB2K4';

  function modoDebug() {
    var h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || /[?&]oaiq_debug=1(&|$)/.test(window.location.search);
  }

  function iniciar() {
    /* Código base del píxel de OpenAI */
    !function (w, d, s, u) {
      if (w.oaiq) return; var q = function () { q.q.push(arguments) }; q.q = []; w.oaiq = q;
      var j = d.createElement(s); j.async = 1; j.src = u;
      var f = d.getElementsByTagName(s)[0]; f.parentNode.insertBefore(j, f);
    }(window, document, 'script', 'https://bzrcdn.openai.com/sdk/oaiq.min.js');

    oaiq('init', { pixelId: PIXEL_ID, debug: modoDebug() });
  }

  window.mercurialOpenAI = {
    lead: function (idEnvio) {
      // Sin consentimiento el píxel no se inició: no hay oaiq y no se manda nada.
      if (!window.mercurialConsent || !window.mercurialConsent.aceptado() || typeof window.oaiq !== 'function') return;
      var opciones = idEnvio ? { event_id: String(idEnvio) } : undefined;
      window.oaiq('measure', 'lead_created', { type: 'customer_action' }, opciones);
    }
  };

  // Sin consent.js (no cargó) no se mide: el valor por defecto es no medir.
  if (window.mercurialConsent) window.mercurialConsent.alAceptar(iniciar);
})();
