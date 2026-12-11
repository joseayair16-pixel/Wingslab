# Rendimiento local y dimensionamiento inicial — 2026-12-10

## Alcance y método

Pruebas locales contra los servicios existentes; no se desplegó. Las solicitudes HTTP fueron `GET`, y las únicas sesiones se obtuvieron con el login oficial de las cuentas sintéticas de seed. Socket.IO solo autenticó y se unió a la sala; no emitió acciones comerciales. No se crearon pedidos adicionales ni se enviaron notificaciones.

Resultados brutos (en `tmp/`, ignorados por Git):

- `wingslab-menu-diagnostic-repeat-20261210.json`
- `wingslab-auth-reads-20261210.json`
- `wingslab-auth-soak-20261210.json`
- `wingslab-socket-20261210.json`

## Resultados

| Escenario | Resultado | CPU/memoria observada | Decisión |
|---|---|---|---|
| `/menu`, 1 VU, 120 s | 75 respuestas, 0 errores; p50 396 ms, p95 3.17 s, p99 3.22 s; 0.61 req/s | Backend promedio 0.39% CPU, pico 1.42%; 150 MiB pico | No escalar carga: p95 supera 1 s ya con 1 VU. |
| Lecturas autenticadas, 1 VU | 35 respuestas, 0 errores; p50 global 506 ms, p95 3.33 s. Por ruta: historial cliente p50 27 ms; perfil 1.88 s; pedidos restaurante 59 ms; reporte restaurante 3.23 s | Backend promedio 0.44% CPU, pico 1.09%; 150 MiB pico | Las rutas completaron, pero perfil e informe presentan cola alta. |
| Lecturas autenticadas, 2 VU | 24 solicitudes; 2 fallos/timeouts con duración medida ~175 s; p95 observado 174.9 s | Backend pico 0.62% CPU; Postgres pico 7.7%; memoria sin crecimiento material | Rampa detenida conforme al umbral de error/latencia. No se ejecutó el nivel de 4 VU. |
| Soak autenticado, 1 VU, 5 min nominales | 123 respuestas, 0 HTTP fallidas; p50 333 ms, p95 3.17 s, p99 63.1 s; una solicitud tardó 63 s. La ejecución tardó 381 s en total | Backend pico 18.64% CPU y 150 MiB; Postgres pico 24.82% CPU y 50 MiB | El soak no demuestra estabilidad de latencia, aunque no hubo respuestas HTTP fallidas. |
| Socket.IO autenticado, 1 y 2 conexiones, 30 s por escalón | 1/1 y 2/2 conectadas; cero rechazos, cero desconexiones inesperadas; handshakes p50/p95 de 52.7 ms para 1 conexión y 6.4/19.2 ms para el escalón de 2 | Sin aumento material de memoria/CPU | Solo valida el camino básico a dos conexiones; no permite estimar concurrencia de producción. |

Las cifras de CPU/memoria son muestras de los contenedores locales y no equivalen a recursos equivalentes en un proveedor. Las estadísticas globales de Postgres no se atribuyen a una ruta específica. El resultado HTTP anómalo (timeouts medidos en 63–175 s, pese a `AbortSignal.timeout`) y las pausas entre ventanas también hacen que el throughput del harness no sea una medida fiable de RPS sostenible.

### Conclusión operativa

- **Capacidad máxima no determinada.** No extrapolar estos datos a usuarios concurrentes ni fijar una promesa de RPS.
- El problema visible es de **latencia variable**, no falta demostrada de CPU o memoria. No se hizo una optimización especulativa ni una comparación antes/después.
- La validación funcional CASH sigue cerrada. Los hallazgos de agregados/dashboard están en [`RESULTADO_E2E_CASH_Y_CONTADORES_20261210.md`](RESULTADO_E2E_CASH_Y_CONTADORES_20261210.md).
- La etapa local queda documentada, pero antes de anunciar SLO o dimensionamiento de escala, repetir únicamente la medición de latencia desde una instancia estable cercana al despliegue. No es una nueva auditoría funcional.

## Estimación mensual para empezar

USD, antes de impuestos, dominio, correo, mapas, Cloudinary, pasarelas de pago y servicios externos. Son órdenes de magnitud para un único restaurante y tráfico inicial; el rendimiento medido no justifica una cifra de capacidad. Revisar precios y consumo real antes de contratar.

| Opción | Presupuesto inicial orientativo | Incluye / límites |
|---|---:|---|
| **Railway** | **~$30–80/mes** | Plan Pro $20/mes con $20 de uso incluido; los recursos facturables de contenedores —CPU $20/vCPU-mes, RAM $10/GB-mes— y egreso pueden llevar el uso total por encima del crédito. Para una estimación conservadora, reservar margen para backend, frontends SSR, Postgres/Redis, workers y edge; no es una cotización basada en consumo real. Evitar Free para producción con WebSocket/servicios siempre activos. |
| **AWS Amplify + backend independiente** | **~$40–100/mes** | Amplify Pro publicado a $20/mes; contempla 100 vCPU-h de hosting, 1,000 GB-h RAM, 1 TB de transferencia y 1 M de requests, con overages opt-in. Añadir aproximadamente $20–80 para backend/DB/cache independientes (por ejemplo, un servicio Railway con su crédito y recursos). Revisar si las rutas Next.js son estáticas o SSR: SSR puede consumir las cuotas de hosting. No sumar el backend integrado de Amplify si no se usa. |
| **VPS (referencia AWS Lightsail)** | **desde ~$54/mes** | Una instancia Linux de 4 GB/2 vCPU cuesta $24/mes; DB gestionada PostgreSQL cifrada de 2 GB cuesta $30/mes. Redis, edge, backups y monitorización se autooperan o añaden por separado. Un balanceador cuesta $18/mes adicional. Un único VPS es punto único de fallo; presupuestar operación, parches, restauración y pruebas de backup. |
| **Vultr como VPS** | **No cotizado para producción** | Compute anuncia entrada desde $2.50/mes y PostgreSQL gestionado desde $15/mes, pero esos mínimos no dimensionan WingsLab. Confirmar la tarifa de la instancia elegida, almacenamiento, cifrado y transferencia antes de tratarlo como alternativa equivalente. |

### Recomendación

Para priorizar facilidad operativa en el primer despliegue, **Railway Pro** es el camino más simple; presupuestar inicialmente alrededor de **$50–80/mes** y revisar el primer ciclo de facturación. **Amplify + backend independiente** puede ser competitivo si el frontend cabe en las cuotas y su modelo SSR es compatible; añade dos planos de operación. El VPS ofrece el menor costo predecible solo aceptando que el equipo asume mantenimiento, redundancia y recuperación. Ninguna opción queda dimensionada para alta disponibilidad por esta prueba local.

## Precios consultados

Consultados el 10 de diciembre de 2026; precios publicados en USD:

- [Railway Pricing](https://railway.com/pricing) — Pro, créditos incluidos y tarifas por CPU/RAM/egreso.
- [AWS Amplify Pricing](https://aws.amazon.com/amplify/pricing/) — planes y cuotas Pro; overages opcionales.
- [Amazon Lightsail Pricing](https://aws.amazon.com/lightsail/pricing/) — bundles Linux, PostgreSQL gestionado, snapshots y load balancer.
- [Vultr Cloud Compute](https://www.vultr.com/products/cloud-compute/) y [Managed PostgreSQL](https://www.vultr.com/products/managed-databases/postgresql/) — precio de entrada; no se tomó el mínimo como dimensionamiento de producción.
