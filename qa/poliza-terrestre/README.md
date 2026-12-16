# QA: póliza anual de transporte terrestre en 3 pasos (16-12-2026)

Local, en simulación (nada sale afuera): `MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1`, analítica y píxeles bloqueados.
Playwright a 1440×900 y 390×844.

    PORT=3994 MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1 node server.js &
    node qa/poliza-terrestre/qa.js http://localhost:3994

- Caso 1 (en línea): cada paso vacío, con errores y lleno (`01…09`), agregar y quitar unidades, anual < por viaje,
  RUT y celular malos, volver sin perder datos, éxito en línea (`10`) y a los 10 s (`11`).
- Caso 2 (suscripción): «Otra» materia + robo, persona natural (`12…14`).
- Caso 3: POST interceptado con `route.fulfill` (400 en `embalaje`): vuelve al paso 1 con el aviso (`15`).

Resultado en `qa-resultado.json` (`fallas: []`, envíos y `dataLayer`).
