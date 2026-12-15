# QA: responsabilidad civil + formulario pyme → incendio (15-12-2026)

Local, en simulación (nada sale afuera): `MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1`, CRM falso (`crm-falso.js`),
analítica y píxeles bloqueados. Playwright a 1440×900 y 390×844.

    node qa/rc-incendio/crm-falso.js /tmp/rc-qa-crm.jsonl 3996 &
    PORT=3995 MAIL_DRY_RUN=1 MOTOR_LEADS_DRY_RUN=1 CRM_URL=http://127.0.0.1:3996 CRM_API_KEY=qa node server.js &
    node qa/rc-incendio/qa.js http://localhost:3995

- `antes.js`: capturas de main sin cambios (`capturas/antes-*`).
- `qa.js`: página nueva paso a paso (`rc-01…10`, con el paso del tiempo a 10 y 30 s), portada (`portada-*`),
  CTA de incendio (`incendio-01`) y el formulario de incendio entrando por la URL vieja con UTM (`incendio-02…11`,
  `despues-*`). Resultado: `qa-resultado.json` (`fallas: []`, sin errores de consola ni desborde horizontal).
