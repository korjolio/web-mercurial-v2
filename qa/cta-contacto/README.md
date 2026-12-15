# QA: CTA de las barras (llamada → WhatsApp), 15-12-2026

- `capturas.js antes|despues [base]`: captura la barra `#cotizar` de portada, flotas, transporte, incendio, colectivos de salud y responsabilidad civil a 1440x900 y 390x844. En «despues» también prueba el flujo completo (error 502 simulado y luego éxito) interceptando `/api/contacto` con `page.route`: no se envía nada real.
- `capturas/`: `antes-*`, `despues-*`, `despues-*-error`, `despues-*-exito`.
- `resultado-antes.json`, `resultado-despues.json`: textos del botón, texto de apoyo, éxito, error, desborde horizontal y errores de consola (el único es el 502 simulado).
- `/seguros/transporte/importaciones-exportaciones` tiene una barra distinta (`#comparar`, botón a WhatsApp): no prometía llamada, no se tocó.
