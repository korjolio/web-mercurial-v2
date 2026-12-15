# CLAUDE.md — web-mercurial-v2

Sitio de **Mercurial Corredores de Seguros** (mercurial.cl), corredora chilena regulada por la CMF (Registro N° 8929). Sitio estático servido por un Express mínimo que además reenvía las cotizaciones pyme al CRM propio (`app.mercurial.cl`). **HubSpot ya no se usa** (retirado en octubre de 2026).

## Cómo correr

```bash
npm install
npm start          # http://localhost:3001
```

El formulario `/cotizar-pyme` necesita `CRM_URL` (p. ej. `https://app.mercurial.cl`) y `CRM_API_KEY` (misma clave que `PUBLIC_PROSPECTS_API_KEY` en el CRM). Sin ellas, `/api/cotizaciones/pyme` responde 503 y la página muestra el error con alternativa WhatsApp. Para probar en local sin CRM, levantar un servidor falso que acepte `POST /api/public/prospects`.

`npm run frontend` (puerto 3000) sirve archivos estáticos con `npx serve`, **pero ahí no existen las rutas limpias** (`/seguro-auto`, `/cotizar-pyme`, …). Para probar el sitio real, usar siempre `npm start`.

## Deploy

**Push a `main` → Railway despliega automático a producción (~1 min).** No hay paso manual. Verificar siempre contra la URL real (`https://mercurial.cl/...`) después de desplegar, no solo en local.

**Dónde se trabaja: en el Mac** (servidor de Orca "Macbook Pro M1 Pro"), checkout principal en `/Users/pepa/Proyectos/web-mercurial-v2`. Ahí están `node_modules`, Playwright (para `instagram/render.js`) y el `.env` con los tokens de Instagram y Meta; el PC con Windows ya no es el entorno de trabajo.

`main` suele estar tomado por el checkout principal, así que `git checkout main` falla desde los worktrees de trabajo. Para llevar cambios a producción:

```bash
git push origin HEAD:main
```

Después conviene `git pull` en el checkout principal del Mac para que no quede atrás.

## Estructura

| Ruta | Archivo | Notas |
|---|---|---|
| `/` | `index.html` | Portada (sitio nuevo, oct. 2026). Indexable. Barra de cotización y formulario de cotización → correo. |
| `/seguros/flotas`, `/seguros/transporte`, `/seguros/incendio`, `/seguros/colectivos-de-salud` | `seguro-*.html` | Páginas de cada línea. Indexables (en `sitemap.xml`). Flotas y Salud sin coberturas hasta que se confirmen. |
| `/seguros/transporte/importaciones-exportaciones` | `seguro-carga-comex.html` | Seguro de carga internacional (certificado por embarque, póliza flotante Zurich). Indexable (en `sitemap.xml`). **Sin formulario propio**: lleva a `/seguros/transporte/certificado` (landing con formulario `data-envio="certificado"`), a `/seguros/transporte/poliza-anual` (formulario `data-envio="carga"`) y a WhatsApp. **No publicar la tasa** (decisión de socios, 09-11-2026). Coberturas según cotización Zurich 06-11-2026. |
| `/condominio`, `/transporte` | — | Antiguas landings de Google Ads, **eliminadas el 09-11-2026** (no tenían contenido). Redirigen 301 a `/` y `/seguros/transporte`. |
| `/desgravamen-rechazado` | `desgravamen.html` | Página de producto: seguro de desgravamen rechazado (personas). **Indexable** (en `sitemap.xml`, desde el 09-11-2026). También recibe el tráfico de la campaña de Meta. |
| `/seguro-mascotas` | — | Seguro de mascotas (convenio BCI) **retirado del sitio el 30-11-2026** (pedido de Pepa): sin página, menú, pie ni sitemap. `/seguro-mascotas`, `/mascotas` y `/mascotas.html` redirigen 301 a `/` (no hay página de personas), conservando la query string. |
| `/seguro-auto/promocion` | — | Promoción de noviembre 2026 (hasta 40% + «2 cuotas gratis, 6 y 9»), **vencida el 30-11-2026 y retirada el 01-12-2026**. `/seguro-auto/promocion` y `/seguro-auto-promo.html` redirigen 301 a `/seguro-auto` conservando la query string. El «hasta 40% de descuento en Full Cobertura» sigue en la portada y en `/seguro-auto` como beneficio permanente, sin fecha (pendiente de confirmar redacción por Pepa). |
| `/cotizar-pyme` | `cotizar-pyme.html` | Formulario de antecedentes para Seguro Pyme (multiriesgo). `noindex`. El lead va al **CRM propio**. Estilos propios en `src/css/cotizar-pyme.css`. |
| `/consultas-y-reclamos` | `consultas.html` | Formulario de consultas y reclamos → correo. **WhatsApp obligatorio** (celular chileno, mismo criterio que el motor; desde el 02-12-2026). Responde «por WhatsApp o al correo que nos dejaste». Indexable (en `sitemap.xml`). `/#consultas` redirige aquí. |
| `/politica-privacidad` | `privacidad.html` | Requerida por Meta/WhatsApp Business API. `/privacidad` y `/privacidad.html` redirigen 301 aquí. |
| `/terminos` | `terminos.html` | Indexable (en `sitemap.xml`). `/terminos.html` redirige 301 aquí. |
| Cualquier ruta inexistente | `404.html` | `noindex`, responde 404. Carga `consent.js` y GTM, para medir los enlaces rotos. |
| Rutas con mayúsculas o barra final | — | 301 a la ruta en minúsculas y sin barra final, conservando la query (`/Consultas-y-Reclamos`, `/terminos/`). Solo rutas sin extensión y fuera de `/api/`. |

`server.js` sirve **todo el directorio** con `express.static(__dirname)`. Cualquier archivo interno que no deba quedar público debe listarse en `BLOCKED_STATIC_FILES` (hoy: `server.js`, `chatwoot.js`, `motor.js`, `atribucion.js`, `deskcomm-pyme.js`, `package.json`, `package-lock.json`, `CLAUDE.md`, `PRODUCT.md`, `.env*`). Los dotfiles, `node_modules/`, `docs/`, `tests/`, `qa/` (capturas y scripts de QA) e `instagram/` ya están bloqueados por el middleware (sin distinguir mayúsculas).

`instagram/` guarda el contenido de redes, no forma parte del sitio: posts generados desde `plantilla.html` + `posts.js` con `render.js`, captions y calendario en `captions.md`. Mismas reglas de contenido que el sitio. **Excepción al bloqueo**: los JPG de `instagram/<año-mes>/` son públicos, porque la Content Publishing API los descarga por URL. `src/data/` es público a propósito (catálogos que carga el navegador).

### Publicar en Instagram (Content Publishing API)

`node instagram/publicar.js verificar | calendario | preparar <id> | publicar <id> --si | pendientes --si`. Publica en **@mercurial.corredores** (IG id `17841415815501470`) a través de la página de Facebook "Mercurial Corredores de Seguros" (`128713307782112`) y la app de Meta **Mercurial** (`1573048407609004`, producto Instagram agregado). `preparar` crea el contenedor sin publicar (caduca en 24 h): úsalo para probar. Publicar es público e irreversible: exige `--si`, y el script se niega si `IG_USER_ID` no corresponde a `@mercurial.corredores`.

- `.env` (no versionado): `IG_ACCESS_TOKEN` (token de **página**, no caduca) e `IG_USER_ID`.
- **El acceso a datos del token vence el 2027-01-26.** Para renovarlo: Explorador de la API Graph con la app Mercurial → permisos `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement` → Generate Access Token → Depurador de tokens → "Ampliar token de acceso" → ese token en `IG_ACCESS_TOKEN` → `node instagram/publicar.js token`.
- La página de Mercurial se administra desde el portfolio comercial y **no aparece en `/me/accounts`**: el script la pide por ID. Ese mismo usuario administra otras páginas con Instagram (p. ej. Monkey Car Wash); nunca tomar "la primera".
- La API no programa: hay que correr `pendientes --si` cada día (cron) para seguir el calendario de `captions.md`.

Logos (versión 2026): `src/img/logo/` (el ícono de iOS también está en la raíz como `apple-touch-icon.png`); cabecera con `mercurial-horizontal-color.svg` y pie con `mercurial-horizontal-blanco.svg`. Logos de aseguradoras de la portada: `src/img/companias/`.

Estilos del sitio nuevo: `src/css/marco.css` (tokens, cabecera de dos niveles, panel móvil, pie; lo cargan todas las páginas) + `src/css/sitio.css` (componentes de página). Albert Sans, azul marino `#0d2340` y azul Mercurial `#1a7ca4`. `src/js/sitio.js` maneja menú, panel móvil, formularios y movimiento (GSAP en `src/vendor/`, respeta `prefers-reduced-motion`). `styles.css` queda solo para el cuerpo de `/cotizar-pyme`; Fotos de Wikimedia Commons en `src/img/fotos/` (CC BY / CC BY-SA): **los créditos del pie son obligatorios**.

## Captura de leads

**WhatsApp de atención: +56 9 3931 9546** (`wa.me/56939319546`), atendido en Chatwoot (https://chat.mercurial.cl; Railway, proyecto `chatwoot`, cuenta 2). Todos los botones de WhatsApp del sitio, `llms.txt`, `ai.txt` y el perfil de Instagram usan ese número. **El canal digital es solo formularios y WhatsApp (decisión de Pepa, 01-12-2026)**: `contacto@mercurial.cl` no se muestra como canal de contacto general (ni pie, ni JSON-LD), porque esos correos no los procesa nadie; sigue siendo la casilla interna que recibe los formularios y los respaldos. **Excepción (03-12-2026):** la casilla `reclamos@mercurial.cl` se eliminó, y `contacto@mercurial.cl` aparece como correo de reclamos (canal CMF) en `/consultas-y-reclamos`, `terminos.html`, `llms.txt` y `ai.txt`.

Dos caminos, según la página:

1. **Portada, páginas de seguro, consultas y reclamos y desgravamen**: `<form data-envio="cotizacion|consulta">` → `src/js/sitio.js` → `POST /api/contacto` → correo a `contacto@mercurial.cl` por el SMTP de Google Workspace (`SMTP_USER`, `SMTP_PASS` con contraseña de aplicación; `MAIL_TO` opcional). **Excepción:** los contactos de seguro de auto (`tipo: "auto"`) van a `MAIL_TO_AUTO` (por defecto `ppbugueno@mercurial.cl`, desde el 12-11-2026). Sin SMTP responde 503 y la página ofrece WhatsApp.
   - **Todos los ramos → Chatwoot (desde el 24-11-2026):** las cotizaciones del formulario genérico (portada, flotas, transporte, incendio, colectivos, condominio, otro), las consultas y desgravamen también van al motor de leads (`motor.js`) con `producto` por ramo (`PRODUCTO_RAMO` en `server.js`; consulta → `consulta`, desgravamen → `desgravamen`). El correo a `MAIL_TO` sale siempre: «· ya está en Chatwoot» si el motor lo dejó allí, «[RESPALDO: no llegó a Chatwoot]» si no, y en ese caso además avisa a Telegram si existen `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`. Los reclamos siguen solo por correo. Motivo: lead de transporte del 23-11-2026 que quedó solo en el correo.
   - **Auto → Chatwoot** (`chatwoot.js`): después de que sale el correo de auto, `server.js` crea o actualiza el contacto en Chatwoot (busca por teléfono E.164 y luego por correo) con los atributos `patente`, `rut`, `comuna`, `origen` (utm_source/utm_content o «directo»), `campana` (utm_campaign) y `procedencia`, y abre una conversación en el inbox API **«Formulario web»** (no en el de WhatsApp: escribir primero exige plantilla de Meta) con un mensaje entrante de resumen y las etiquetas `auto`, `nuevo` y la del utm_source (o `directo`). Chatwoot es donde se siguen los leads de auto; el correo a `MAIL_TO_AUTO` queda como respaldo. Variables: `CHATWOOT_URL`, `CHATWOOT_ACCOUNT_ID`, `CHATWOOT_API_TOKEN` (token de un agente, solo en `.env`/Railway) y `CHATWOOT_INBOX_ID`; si falta alguna, se salta Chatwoot. Se llama sin `await`, con un plazo total de 5 s: si Chatwoot falla o tarda, queda `[Chatwoot] No se pudo registrar…` en el log y el formulario igual responde OK. `CHATWOOT_DRY_RUN=1` imprime lo que mandaría sin llamar a Chatwoot (solo local). Los atributos personalizados de contacto y las etiquetas deben existir en Chatwoot. `MAIL_DRY_RUN=1` arma el correo sin enviarlo (solo local). Campo trampa `sitio_web` y límite de 5 envíos válidos por IP cada 10 min (los que fallan la validación no cuentan). **Celular obligatorio en todos los formularios** (desde el 15-12-2026, también en las barras «Te llamamos» y en pyme): 9 dígitos que empiezan con 9, con o sin +56; misma regla en `sitio.js` (`telValido`), `cotizar-pyme.js` y `server.js` (`celOk`), porque el motor rechaza los fijos. Con `?ref=DH-META`, desgravamen manda `ref: DH-META` al motor y lo suma a la procedencia. HubSpot se retiró; el paso siguiente es mandar estas consultas al CRM (`product: "consulta"`). WhatsApp de leads: Chatwoot "Mercurial WABA", +56 9 3931 9546.
2. **Pyme (`/cotizar-pyme`)**: `src/js/cotizar-pyme.js` → `POST /api/cotizaciones/pyme` (server.js valida contra `src/data/pyme-catalogos.js`, `comunas.json` y `ans-pyme-actividades.json`) → `POST {CRM_URL}/api/public/prospects` con header `x-api-key` e `Idempotency-Key` → prospecto en etapa "Nuevo" del CRM (`app.mercurial.cl`, repo `korjolio/studio`) con ramo "Multiriesgo Pyme", el resumen del riesgo en Notas y el JSON completo en `rawData`. **El esquema del CRM es estricto** (zod `.strict()`): una clave que no conozca → 400 y el lead se pierde. Por eso `server.js` arma `tracking` solo con `utm_source/medium/campaign/content/term`, `gclid`, `pageUrl` y `receivedAt` (`atribucion.trackingCrm`) y no reenvía `atribucion` ni `tracking.metaConsent` (hasta el 30-11-2026 sí reenviaba `metaConsent` y el CRM rechazaba todo envío). Para guardar gbraid/wbraid/fbclid, referencia y llegada hay que ampliar primero `pymeTrackingSchema` en el CRM. **Respaldo (desde el 15-12-2026):** si el CRM responde error o no responde, `server.js` manda el lead por correo a `MAIL_TO` con el asunto «[RESPALDO: no llegó al CRM]», avisa por Telegram y responde OK al visitante; solo si tampoco sale el correo responde 400/502. El correo se valida con la misma regla que el CRM (zod `.email()`: sin tildes, ñ ni «..») en el navegador y en el servidor. Los montos en UF son `type="text" inputmode="numeric"` y aceptan punto de miles («15.000» = 15000). Las listas del formulario son las exactas del cotizador "Seguro de Pymes" de ANS; la referencia está en `docs/referencia/ans-pyme-campos.md`. **No inventar opciones**: si el portal cambia, actualizar catálogo en la web y en el CRM a la vez.
   - **Copia al CRM piloto DeskcommCRM (escritura doble, desde dic. 2026, pendiente de activar):** solo si el CRM propio respondió OK y **después** de responder al navegador, `deskcomm-pyme.js` manda el lead aplanado (JSON de un nivel, teléfono `+569…`, `external_id` = `Idempotency-Key`) a `FORM_PYME_WEBHOOK_URL` con la cabecera `X-Deskcomm-Signature` = HMAC-SHA256 hex del cuerpo crudo con `FORM_PYME_WEBHOOK_SECRET`. Sin esperar la respuesta, plazo 3 s; si falla solo deja `[Pyme→Deskcomm] <status>` en el log (sin datos personales) y el usuario no nota nada. **Si falta alguna de las dos variables, no se envía.** No le escribe al cliente (ni WhatsApp ni correo). Las dos variables van solo en Railway (servicio del sitio), copiadas del servicio `app` del proyecto `deskcomm-piloto`; nunca en el repositorio (la URL lleva un token). Contrato: `CONTRATO-FORM-PYME.md` del repo del piloto. Pruebas en `tests/deskcomm-pyme.test.js`.

## Analítica

Todas las páginas cargan Google Tag Manager `GTM-K4SL5KSF` (snippet en `<head>` + `<noscript>`). Pageviews, fuente y UTMs se registran solos.

`cotizar-pyme.html` emite `cotizacion_pyme_submit` (con `form_cluster: 'pyme'`) al enviar con éxito.

`sitio.js` empuja `formulario_enviado` en cada cotización y consulta enviada (GTM lo usa para la conversión de Google Ads y el `form_submission` de GA4), con `form_type`, `insurance_type`, `submission_method`, `has_company` y `has_message` (los que lee la etiqueta de GA4) además de `form_tipo`/`form_seguro`. **Los reclamos empujan `reclamo_enviado`**, que no dispara nada: no son leads (desde el 15-12-2026). Cada clic a WhatsApp (`wa.me` o `/wa/…`) empuja `whatsapp_contact` (`atribucion.js`), el evento que espera la etiqueta GA4 `whatsapp_contact` de GTM; si cuenta como conversión de Ads se decide en GTM/Ads.

**Caché**: los `.js` y `.css` se sirven con `max-age=14400` (Cloudflare + navegador), el HTML con `max-age=0`. Al cambiar un script, subir su `?v=N` en los HTML que lo cargan; si no, hasta 4 horas de visitantes corren la versión vieja.

### Consentimiento de cookies

`src/js/consent.js` va en el `<head>` **antes de GTM y de `meta.js`** (orden obligatorio). Muestra el banner hasta que el visitante elige, guarda la elección en `localStorage` (`mercurial_cookie_consent`) y fija Google Consent Mode v2 en denegado por defecto; al aceptar, emite `cookie_consent_update`. `privacidad.html` lo carga solo para el enlace "Configurar cookies" (`mercurialConsent.open()`).

- GA4 respeta Consent Mode solo. **Las demás etiquetas de GTM no**: toda etiqueta de terceros debe tener en GTM "La etiqueta requiere consentimiento adicional" (`ad_storage`), o se dispara aunque el visitante rechace. LinkedIn Insight ya lo tiene (GTM versión 8) y además se activa con el evento `cookie_consent_update` (activador "CE - Cookie Consent Update", versión 9), así también mide la página donde el visitante acepta. Verificado en producción: con rechazo, 0 solicitudes a LinkedIn; al aceptar en la misma página, se activa. Ojo al probar: el navegador guarda `gtm.js` 15 min (`max-age=900`), así que justo después de publicar puede correr la versión anterior.
- Sin consentimiento, `meta.js` no carga el píxel y `mercurialMeta.newEventId()` devuelve `undefined`, así que el formulario no manda `meta_event_id` y el servidor no manda el Lead a Meta (salvo auto y carga, ver abajo); el formulario pyme marca `tracking.metaConsent` y el servidor lo exige.

### OpenAI (píxel de anuncios en ChatGPT)

`src/js/openai.js`, cargado después de `meta.js` en las mismas páginas. Píxel `CZHRJYHEQCciDYpmcFB2K4`. Igual que Meta, solo se carga si el visitante acepta las cookies. Además de `init`, manda la conversión estándar `lead_created` (`window.mercurialOpenAI.lead(envio_id)`, desde el 01-12-2026) tras cada envío exitoso de los mismos formularios que mandan el Lead a Meta (toda cotización y consulta de `sitio.js`, más pyme), **salvo desgravamen** (datos de salud); los reclamos tampoco. Solo con consentimiento (sin él no hay píxel y no se manda nada, también para auto y carga). El `event_id` es el `envio_id` (en pyme, el `Idempotency-Key`), así OpenAI deduplica reintentos. Formato según https://developers.openai.com/ads/measurement-pixel. `debug` va en `false` en producción; se activa en localhost o con `?oaiq_debug=1` en la URL.

### Meta (píxel + API de conversiones)

`src/js/meta.js` (navegador) + `enviarEventoMeta` en `server.js` (servidor) mandan cada evento dos veces con el mismo `event_id` para que Meta deduplique. Conjunto de datos `1129934969998097` ("API de Eventos mercurial.cl"). Variables: `META_CAPI_TOKEN` (sin ella solo queda el navegador), `META_TEST_EVENT_CODE` (solo para pruebas, nunca en Railway). Eventos: `ViewContent` (landings), `Contact` (WhatsApp/correo), `Lead` (formularios).

**Lead (desde el 30-11-2026): toda cotización y consulta** de `/api/contacto` (los reclamos no). Auto y carga lo mandan siempre desde el servidor, con o sin cookies (avisado en esos formularios y en la política de privacidad); el resto, solo con consentimiento (el navegador manda `meta_event_id`). El `event_id` es el id de envío del formulario (`envio_id`), el mismo en el píxel, el servidor y cada reintento. `fbc` sale de la cookie `_fbc` o del último `fbclid` guardado por `atribucion.js`. `content_name` sin nada que sugiera salud: desgravamen va como «Seguro personas» y colectivos como «Seguro Colectivos» (`nombreLeadMeta`, igual en `sitio.js` y `server.js`).

**Categoría del conjunto de datos: solo "Servicio financiero".** Al crearlo (28-10-2026) quedó marcado con las 12 categorías sensibles de Meta (salud, raza, religión, política, vulnerabilidad económica, etc.), según el Historial del conjunto de datos, y Meta activó restricciones automáticas: aceptaba `Lead`, `Contact` y `CustomizeProduct` (`events_received` correcto) pero solo mostraba y contaba `ViewContent`/`PageView`. Al dejar solo "Servicio financiero" (Configuración → Categorías de conjuntos de datos → Editar), `Lead` y `Contact` pasaron a aparecer como *Procesado* en "Probar eventos". **No volver a marcar otras categorías**; si algún día se venden seguros de salud, revisar si corresponde "Salud y bienestar: otros" sabiendo que restringe eventos. La Configuración de Core sigue activada (recorta URLs y parámetros personalizados). Un evento personalizado de diagnóstico, `SolicitudCotizacion`, quedó "Bloqueado por Meta" en "Administrar bloqueo de eventos": no se usa.

Los logs de Railway registran cada envío exitoso (`[Meta] <evento> recibido por Meta`) y cada fallo (`[Meta] No se pudo enviar`). Además, un Signals Gateway (`signals.birch.click`) ya reenvía los eventos del píxel por servidor.

Convención de campañas: cada persona identifica sus links con `utm_campaign`. Alejandro usa sus iniciales, p. ej. `mercurial.cl/seguro-auto?utm_campaign=as`.

**Atribución de leads (desde el 30-11-2026)**: `src/js/atribucion.js` va en el `<head>` de todas las páginas (antes de `sitio.js` y `cotizar-pyme.js`). Lee `utm_source/medium/campaign/content/term`, `gclid`, `gbraid`, `wbraid`, `fbclid`, el sitio de referencia externo (solo el dominio) y la página de llegada; sin `utm_source` deduce la fuente (gclid → google/cpc, google.* → google/organic, instagram → instagram/social, fbclid sin referencia → facebook/social, otro dominio → dominio/referral) y marca el toque como `deducido`. Guarda **primer y último toque** en `localStorage` (`mercurial_atribucion`), cada uno vigente 90 días; el último solo lo reemplaza una visita de igual o mayor nivel (con parámetros > con referencia externa > directa), así que una visita directa nunca pisa una campaña. Todos los formularios mandan `atribucion: { ultimo, primero }`; `atribucion.js` de la raíz (servidor) los valida y **normaliza** (tildes fuera, espacios y signos → guion, máx. 60) en vez de descartarlos, y deja `[Atribución] Normalizado/Descartado …` en el log. Llegan al correo («Enlace marcado: …», «Origen (último toque): … llegó a … desde … clic de anuncio …», «Primer toque: …», `gclid:`/`fbclid:`), al motor (`fuente/medio/campana/contenido` arriba y el resto en `datos.origen_*`, `gclid`, `fbclid`…), a Chatwoot directo (mensaje) y al CRM (ver Pyme). **WhatsApp y correo**: al hacer clic en cualquier enlace `wa.me` o `mailto:` simple, `atribucion.js` agrega al texto o asunto `(ref: fuente/campaña · /ruta)`, p. ej. `(ref: meta/auto_nov · /seguro-auto)` o `(ref: directo · /)`; no toca enlaces que ya traen `(ref: …)` (DH-META de desgravamen, botón de gracias de auto, que sigue con `(ref: utm_source/utm_content)`). **Id de envío**: `sitio.js` manda `envio_id`, el mismo en cada reintento del formulario; `server.js` lo recuerda 30 min y un reintento no duplica correo, lead ni Lead de Meta. `/condominio` y `/transporte` redirigen conservando la query string. Pruebas: `npm test`.

## Seguro de mascotas (retirado el 30-11-2026)

Hasta el 30-11-2026 el sitio tenía `/seguro-mascotas` (convenio BCI "Mascotas S20", planes Esencial / Pro / Infinite) con el cotizador de BCI abierto en pestaña nueva; el lead quedaba en `sau.bciseguros.cl`. Se quitó del sitio a pedido de Pepa. Si se retoma: **no embeber el cotizador de BCI en un iframe** (en Safari responde «Id desconocido» por las cookies de terceros) y no intentar un cotizador propio con precios (la API de BCI exige token y reCAPTCHA ligado a su dominio): pedir la integración oficial a BCI. La página borrada está en el historial de git (`git log -- mascotas.html`); `src/img/mascota.jpeg` queda porque la usa el post `06-mascotas-familia` de `instagram/`.

## Cómo trabajar en este repo

- **QA en navegador obligatorio** para cambios de UI, antes de dar algo por terminado. Debe cubrir: desktop y móvil (390px), errores de consola, desborde horizontal, **el flujo completo** (no solo la primera pantalla) y **el paso del tiempo** (muestrear a 10s, 30s, 60s, 80s cuando haya lógica diferida o temporizadores). Confirmar en producción tras desplegar.
- **Definir lo visual antes de codear** landings o rediseños: mockups aprobados primero, implementación después.
- Contenido en **español de Chile**. En textos visibles se escribe «compañía de seguros», no «aseguradora» (salvo «no aseguradora» en el pie). Nada de cifras, coberturas ni beneficios inventados: son un producto financiero regulado.
- Las páginas de producto son indexables y deben sumarse a `sitemap.xml`; solo las landings exclusivas de anuncios irían `noindex` (hoy no hay ninguna). **Pendiente**: páginas indexables de seguro de condominio y seguro pyme (hoy no aparecen en Google).
