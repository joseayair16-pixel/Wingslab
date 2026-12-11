# Diagnóstico acotado de latencia local — 2026-12-10

## Alcance

Solo lecturas de `/menu`, comparación de ruta directa y edge, medición de Docker y verificación del timeout del cliente HTTP. Sin escrituras comerciales, cambios de arquitectura ni despliegue.

## Evidencia

### Directo al backend frente al edge publicado

Diez solicitudes secuenciales por ruta, mismo equipo y endpoint `GET /menu`; todas respondieron `200` con 41,671 bytes:

| Ruta | p50 | p95/máximo observado |
|---|---:|---:|
| Dentro del contenedor backend → `127.0.0.1:3101` | 23.36 ms | 135.78 ms |
| Host local → `127.0.0.1:3101` (publicado por edge) | 60.91 ms | 105.43 ms |

En esta muestra, el edge añade decenas de milisegundos, no explica la cola de 3 s. El relay es TCP fijo hacia el backend y su timeout de 10 s solo limita el establecimiento de la conexión; después deja fluir la sesión, como requieren WebSocket y conexiones de datos.

### Tiempo bloqueante de la instrumentación

`docker stats --no-stream` tardó **2.00–2.18 s por llamada** en ocho mediciones. El harness anterior ejecutaba ese comando mediante `execFileSync` desde el mismo event loop que medía `fetch`, y lo invocaba aproximadamente cada cinco segundos. Ese bloqueo podía retrasar lectura de respuestas y callbacks de `AbortSignal`, contaminando el tiempo de la solicitud. La cadencia de las respuestas lentas previas (~cada 7 s) también es compatible con ese intervalo de muestreo.

Se modificó únicamente el harness existente (`scripts/wingslab-local-perf.cjs`) para tomar muestras de Docker con `execFile` asíncrono y un límite de 10 s. No se cambió código del producto, topología ni configuración de servicios.

### Verificación tras el cambio

Una rampa de 45 s, 1 VU, solo `/menu`: 42 respuestas, cero errores; p50 162 ms, p95 1.06 s, p99 2.09 s, máximo 2.09 s. Antes, las rampas anteriores de 120 s con el monitor síncrono mostraban p95 de 3.15–3.17 s. La comparación no es perfectamente equivalente por duración/ventana, pero junto al coste medido del bloqueo confirma que la instrumentación inflaba una parte sustancial de la latencia de ~3 s.

El timeout se verificó contra un servidor HTTP local que demora 1 s: `AbortSignal.timeout(100)` abortó en 106.83 ms. Por tanto, el API de timeout funciona cuando el event loop puede procesarlo. El límite por etapa del harness no cancela una solicitud ya iniciada al llegar al deadline; espera a que el worker termine, por lo que la duración total puede superar la duración nominal.

## Conclusión y pendiente

- **Causa demostrada para una parte sustancial de los ~3 s:** bloqueo síncrono del event loop por `docker stats`. El harness ya quedó corregido y la medición posterior bajó el p95 a 1.06 s.
- **No apunta al edge, Docker como capacidad agotada, ni a PostgreSQL como cuello probado:** el acceso directo y vía edge fue rápido; CPU/memoria local no se saturaron. No hay instrumentación de duración por consulta Prisma, de modo que no se atribuye ningún residuo a una consulta concreta de Postgres.
- **La solicitud de 63 s no se pudo aislar de forma concluyente.** No se reprodujo en la comprobación posterior ni en el muestreo directo/vía edge. Puede haber sido una pausa excepcional de Docker Desktop/host o un retraso adicional del event loop; el informe histórico no midió la duración de cada llamada a `docker stats`, así que no es posible atribuirla retrospectivamente. Queda pendiente observarla en staging con métricas independientes del proceso que atiende solicitudes.
- La muestra posterior conserva un p99 de 2.09 s; no es suficiente para declarar estable la latencia ni fijar un SLO. No se justifica optimizar backend/SQL con la evidencia disponible.

## Evidencia reproducible

- `tmp/wingslab-menu-diagnostic-repeat-20261210.json`: 1 VU, harness anterior.
- `tmp/wingslab-menu-harness-async-20261210.json`: 1 VU, harness con muestreo asíncrono.
- Las diez muestras directo/edge y las ocho duraciones de `docker stats` se resumieron arriba; no contienen credenciales ni datos de pedidos.
