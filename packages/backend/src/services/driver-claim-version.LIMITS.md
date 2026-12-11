# Versión de asignación: cambio incompatible pendiente de coordinación

No desplegar ni reiniciar el backend operativo con este cambio hasta coordinar
el cliente. No se ha cambiado el cliente ni el interlock. El proceso existente
no adquiere estos cambios hasta cargar el código nuevo.

`GET /wingslab/driver/delivery/orders` devuelve `{id, claimVersion}` y
`GET /wingslab/driver/delivery/orders/:id` agrega `claimVersion`. Las cuatro
acciones `POST /wingslab/driver/delivery/orders/:id/{start,arrive,location,deliver}`
requieren `claimVersion` UUID en el cuerpo junto a sus datos habituales.
Faltante o inválida: 400 `CLAIM_VERSION_REQUIRED`; titular autenticado con
versión antigua: 409 `CLAIM_CHANGED`; sin titularidad: 404. La validación se
repite en el servicio, compara bajo el advisory lock y locks de filas, incluso
para acciones idempotentes. No hay fallback a la versión actual.

En `packages/web-customer/src/lib/driver-delivery-account.ts` habrá que
incorporar y validar la versión en lista y detalle, propagarla desde la vista
observada a `actOnDriverDelivery`, incluirla en todos los cuerpos, y ante 409
detener reintentos y ubicación, invalidar la vista y solicitar nueva lectura y
decisión del usuario. No actualizar silenciosamente la versión de una acción ya
encolada ni reutilizar acciones al cambiar asignación. Revisar persistencia,
reintentos, pestañas y service worker, y pruebas de interfaz y cliente móvil.
Clientes anteriores recibirán 400 al mutar; no hay compatibilidad silenciosa
segura. Las lecturas adicionales son compatibles solo si el consumidor tolera
campos nuevos.

Las pruebas PostgreSQL desechables de `qr-delivery-claim.postgres.test.ts`
verifican A→B→A, incluida una acción ya bloqueada, y ambos órdenes de start
contra el primitivo interno de liberación; comprueban también rollback de
claim, token y auditoría. `restaurant-reassignment-http.postgres.test.ts`
verifica versión en lecturas y rechazo HTTP sin versión u obsoleta. Se ejecutan
con `bash scripts/wingslab-test-driver-delivery.sh assignment` y
`bash scripts/wingslab-test-driver-delivery.sh reassignment-http`.
No prueban todas las carreras de bearer, escritores históricos, binarios
antiguos ni el despliegue coordinado. La
liberación sigue sin exponer; tampoco se garantiza aislamiento frente a SQL o
procesos antiguos que no respetan este protocolo.
