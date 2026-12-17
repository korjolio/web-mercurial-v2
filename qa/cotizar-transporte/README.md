# QA: cotizador de transporte /cotizar-transporte (16-12-2026)

Local; el POST a `/api/contacto` se **intercepta** con `route.fulfill` (nunca llega al servidor ni sale un lead),
analítica y píxeles bloqueados. Playwright a 390×844 (móvil) y 1440×900 (desktop).

    PORT=3995 node server.js &
    node qa/cotizar-transporte/qa.js http://localhost:3995        # 4 ramas, cada paso, alturas, payload y dataLayer
    node qa/cotizar-transporte/paginas.js http://localhost:3995 despues   # alto de las páginas de transporte
    node qa/cotizar-transporte/qa-ux.js http://localhost:3995     # arreglos de la revisión UX (salida corta, comex, precio al instante…)
    node qa/cotizar-transporte/buscador.js http://localhost:3995  # buscador de materias y embalaje, camiones, «¿Cómo aseguras hoy?»
    node qa/cotizar-transporte/buscador.js http://localhost:3996 antes   # solo alturas, contra un server.js de main (chips)

- `capturas/<movil|desktop>-<rama>-<paso>.png`: cada paso vacío/lleno, con errores y éxito.
- `capturas/<movil|desktop>-error-servidor.png`: 400 en `embalaje` → vuelve al paso de carga y abre «Más detalles».
- `capturas/pagina-<página>-<movil|desktop>-<antes|despues>.png`: páginas completas (antes = `main` al 16-12-2026).
- `capturas/ux-<movil|desktop>-*.png` (revisión UX del PR #19, 16-12-2026): paso 1 con «No estoy seguro» y la salida
  corta, paso corto (errores, lleno, éxito), `?tipo=comex`, exportación con «Ver precio al instante», «Tus datos» con
  errores de vacío y persona natural, red caída, certificado con `?operacion=exportacion` y los bloques de comex,
  `/seguros/transporte` y póliza anual. Resultado en `qa-ux-resultado.json`.
- Resultado en `qa-resultado.json` (alturas por paso, envíos interceptados, `dataLayer`, `fallas: []`) y
  `paginas-antes.json` / `paginas-despues.json`.
- `capturas/bs-<movil|desktop>-*.png` (buscador con selector, 16-12-2026): 1 campo vacío, 2 lista abierta, 3 filtrando
  «alim», 4 dos elegidas, 5 texto libre «otra» ofrecido, 6 texto libre elegido, 7 error sin materias, 8–9 embalaje
  abierto y con texto libre, 10 carga completa, 11–12 camiones sin «Máximo por viaje» (error y lleno), 13 «¿Cómo
  aseguras hoy?» (desktop), 14 tus datos, 15 importación con texto libre. Las de lista abierta son la pantalla tal cual
  (en móvil el campo sube bajo la cabecera). Alturas y chequeos en `buscador-antes.json` / `buscador-despues.json`.
