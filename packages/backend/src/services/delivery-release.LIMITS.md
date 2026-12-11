# Liberación: exclusivamente laboratorio sintético

Las rutas HTTP están cerradas por defecto. Además del interlock de cuenta y sus
tres flags, requieren `WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB=1` y
`WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED=1`, con `NODE_ENV` distinto de
`production`. Son declaraciones explícitas del operador, no pruebas de
aislamiento: usarlas únicamente con proceso, base y escritores sintéticos
desechables exclusivos, sin binarios antiguos ni rollback concurrente. Nunca
habilitar en runtime compartido o producción ni aplicar migraciones allí.

El primitivo toma el advisory lock compartido, autoriza bajo locks, requiere
versión observada, PREPARING/READY y `pickedUpAt` nulo. Borra el token QR y el
claim e inserta auditoría en la misma transacción; un error revierte todo. La
liberación por restaurante admite un titular inactivo; la del conductor exige
que el titular esté activo. No emite notificaciones. La auditoría contiene
identificadores vinculables, restringe borrados y requiere política de retención
y protección contra SQL privilegiado.

## Bloqueo antes de exponer

Una acción antigua del mismo conductor podría esperar y ejecutarse después de
liberar y volver a asignar el pedido al mismo conductor (también A→B→A). El
código de acciones de cuenta ahora exige versión y la compara bajo el lock;
lista y detalle la devuelven. Esto aún no prueba el protocolo completo: hay que
coordinar clientes y revisar también bearer, escritores históricos,
revocación/rotación de token y binarios antiguos. El token podría recrearse por
un escritor no cooperante. El ledger de migraciones no garantiza integridad.
No abrir un interlock por configurar una bandera.

## Barrera account-only tras liberar

La migración aditiva `20261214000000_delivery_account_only_barrier` crea una
marca por pedido. El primitivo interno la inserta en la misma transacción que
revoca token, borra claim y audita. No se elimina al reclamar o renovar. El GET
y las cuatro acciones bearer consultan claim **y** marca bajo el advisory lock;
ante tabla inaccesible fallan cerrados. Un QR renovado sigue disponible para
`POST /wingslab/driver/delivery/claim` autenticado y el pedido sin claim sigue
apareciendo en disponibles por cuenta. El token anterior sigue revocado.

Auditoría de las rutas identificadas: la emisión en `prepareOwnDelivery` y
`delivery-token/renew` comparte lock; `readDeliveryToken` y el GET autenticado
del panel pueden devolver QR al restaurante, no autorizar bearer; el público usa
`readUnclaimedPublicTicket` y `unclaimedOwnDeliveryAction`; el claim por QR
comprueba cuenta y lock. `resolveOwnTicket` es un resolvedor interno sin la
barrera, no debe exponerse como autorización. Acciones históricas, jobs y
cancelaciones citados en `delivery-race-review.LIMITS.md` no están todos
integrados en el protocolo y pueden cambiar el pedido por otros caminos.

Las pruebas PostgreSQL aisladas cubren ambos órdenes renovación/liberación,
reclamo autenticado y rollback de la marca. Fastify.inject comprueba renovación
real, token anterior, GET/acciones bearer, disponibilidad y claim autenticado;
libera por HTTP. No prueban
todos los escritores, cambios de modo ni rollback de binario. La tabla no impide
DELETE por SQL privilegiado ni hace segura una versión vieja que la ignore.
Definir permisos, retención, despliegue y prohibición de rollback antes de abrir.
La marca restringe borrado del pedido y exige política de retención.

**No cargar este código en el backend operativo sin despliegue coordinado:**
incluso los bearer preexistentes consultan la tabla nueva; si no existe, fallan
cerrados. No aplicar la migración a la DB compartida desde esta tarea.

## Contrato HTTP y límites

El backend anterior puede ignorar la marca account-only y hay escritores
históricos que no siguen el protocolo. La migración y su ledger no cierran
esos caminos. El interlock es una declaración, no una prueba de aislamiento.

Las 62 pruebas de PostgreSQL desechable incluyen ahora para ambos actores:
identidad ajena, versión obsoleta, `pickedUpAt` no nulo, IN_TRANSIT, éxito y
repetición, sin escrituras ante rechazo. Otra prueba pone dos liberaciones
simultáneas a esperar el advisory lock y verifica una sola auditoría y barrera.
Son pruebas del servicio interno, no autenticación ni readiness HTTP.

- `GET /wingslab/restaurant/delivery/release-capability` y
  `GET /wingslab/driver/delivery/release-capability`: autenticación y rol/scope
  correspondiente, `no-store`, `enabled:false` ante error de readiness;
  comprobar propiedad/estado activo y sesión persistente del conductor.
- `POST /wingslab/{restaurant|driver}/delivery/orders/:id/release`: objeto
  estricto `{expectedVersion: UUID}`, sujeto exclusivamente de sesión;
  autenticación/alcance, locks y autorización revalidados en la transacción.
  Versión obsoleta, recogida o estado incompatible: 409 sin revelar titular.
  Identidad ajena debe fallar sin filtrar datos. Sin notificaciones implícitas.
- Las cuatro rutas requieren, además de los interlocks actuales, un interlock
  independiente cerrado por defecto y verificación fail-closed de
  `20261213000000_delivery_release_audit`,
  `20261214000000_delivery_account_only_barrier` y sus
  dependencias. Un ledger presente no demuestra integridad del esquema.
- Antes de cualquier despliegue real: coordinar el contrato incompatible de `claimVersion`
  con el cliente, asegurar el estado bearer frente a rollback y escritores
  antiguos, diseñar retención y
  privilegios de auditoría, y ensayar HTTP aislado con autenticación y propiedad,
  payload estricto, readiness ausente, 409, token anterior, rollback de token,
  claim y auditoría, y carreras contra todos los escritores relevantes.

Falta política de recuperación física. Las pruebas PostgreSQL desechables comprueban ambos
órdenes de start frente a liberación y rollback de revocación y auditoría, pero
no todas las combinaciones de escritores o fallos. Diseñar y verificar todo ello antes
de un despliegue real; no afirmar que este prototipo resuelve ABA.
