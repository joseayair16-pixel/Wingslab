# Asignación por cuenta: límites de laboratorio

Las rutas nuevas usan el mismo interlock cerrado de reparto por cuenta, las
tres banderas QR y la verificación de migraciones. No habilitarlas en
producción: el interlock es una declaración de laboratorio, no una auditoría.

La autoridad es `QrDeliveryClaim`, no `Order.driverId`. La asignación bloquea
el pedido con el advisory lock compartido y bloqueos de filas, comprueba
identidades activas, y compite atómicamente con el reclamo QR. No reasigna un
reclamo existente; repetir el mismo reclamo es idempotente. En preparación el
repartidor puede consultar su pedido, pero no ejecutar acciones hasta READY.

La cancelación y otras transiciones históricas no comparten necesariamente el
advisory lock. La fila serializa sus escrituras, pero una transición posterior
puede cancelar un pedido ya reclamado y dejar un reclamo histórico. Se requiere
auditar y probar todos los escritores, rollback, recuperación y operaciones
concurrentes en una base sintética aislada antes de cualquier apertura.
Las pruebas PostgreSQL opt-in requieren una base dedicada vacía ya migrada;
no apuntarlas a la base compartida.

## Recuperación explícita

La reasignación exige además `WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB=1` al
iniciar el proceso; está cerrada por defecto y no reemplaza ningún interlock
existente. Solo para una base sintética aislada.
La interfaz puede consultar autenticada como restaurante
`GET /wingslab/restaurant/delivery/reassignment-capability`, que devuelve
`{success: true, data: {enabled: boolean}}` con `Cache-Control: no-store`.
Solo devuelve `true` con todos los interlocks, restaurante propietario activo
con reparto propio y migraciones requeridas verificadas. Un error de consulta
devuelve `false`; sesión inválida o rol incorrecto devuelve error de autenticación.
La interfaz debe ocultar la opción ante `false`, error o respuesta inesperada.
La capacidad es informativa y no garantiza que una operación posterior tenga
éxito: la ruta de mutación vuelve a autorizar y validar estado y versión.
`GET /wingslab/restaurant/delivery/assignments` incluye `claimVersion`.
`POST /wingslab/restaurant/delivery/orders/:id/reassign` acepta exclusivamente
`{driverId, expectedVersion}` y devuelve `{orderId, claimVersion}`. La versión
observada se consume y rota; una repetición obsoleta devuelve 409 `CLAIM_CHANGED`.
El restaurante y destino deben estar activos; el titular anterior puede estar
inactivo. Solo PREPARING y READY son recuperables. IN_TRANSIT se rechaza incluso
si la cuenta está inactiva: falta una política para custodia física y pagos.
No se elimina el reclamo ni se habilita el bearer; no se envían notificaciones.
Cancelaciones posteriores pueden dejar reclamos históricos, no reasignables.
La lista omite cancelados y no constituye auditoría histórica. El registro de
confirmación de entrega identifica a quien confirmó, no al autor de una
reasignación.

Desde `20261209000000_qr_reassignment_audit`, las reasignaciones exitosas de
esta API guardan atómicamente actor autenticado, restaurante, pedido, titulares,
versiones y hora UTC en `DeliveryReassignmentAudit`. No guarda nombres,
teléfonos ni direcciones, pero los identificadores son vinculables y deben
tratarse como datos sensibles. No se expone una ruta de lectura. Si falla la
inserción se revierte la reasignación; los intentos fallidos no se registran.
No se reconstruyen cambios anteriores ni cambios de otros escritores.
Las claves foráneas restringen el borrado de entidades referenciadas, por lo
que se requiere una política de retención/borrado antes de producción.
La tabla no es inmutable frente a SQL privilegiado: se requiere separación de
roles, permisos mínimos y protección externa de auditoría antes de confiar en
ella contra manipulación. La migración no concede permisos de ejecución;
verificar que el rol autorizado pueda insertar sin concederle privilegios extra.

Solo la ruta de reasignación y su capability exigen además las migraciones
`20261208000000_qr_claim_reassignment` y `20261209000000_qr_reassignment_audit`.
El trigger rota la versión en cada
cambio de conductor, impide especificar/restaurar la versión o cambiar pedido
y fecha por separado; mantiene el upsert idempotente. Una reasignación al mismo
conductor devuelve 409. UUID aleatorio ofrece protección anti-ABA probabilística,
no una secuencia histórica ni garantía matemática contra colisiones. La
migración de versión no restringe por sí sola cambios directos
de conductor mediante SQL, que tampoco generan auditoría: se necesita control de privilegios y escritores
cooperantes. La verificación del ledger no comprueba integridad del esquema.

Las pruebas PostgreSQL sintéticas cubren carreras seleccionadas contra
cancelación, desactivación y acciones; no demuestran seguridad frente a todos
los escritores históricos, rollback de binarios o intervención SQL privilegiada.
No habilitar en producción sin auditoría, política de recuperación física,
restricción de privilegios y plan de despliegue/rollback compatible.

## Ensayo HTTP desechable

Con Docker disponible, dependencias instaladas y la imagen ya presente del
contenedor `wingslab-2b-postgres-1`, ejecutar desde la raíz:

```sh
bash scripts/wingslab-test-driver-delivery.sh reassignment-http
```

El script obtiene únicamente el identificador de imagen del contenedor existente,
crea otro PostgreSQL efímero con usuario/base `qr_claim_test`, puerto aleatorio
en loopback y contraseña aleatoria, y aplica migraciones exclusivamente allí.
Jest usa un entorno limpio y verifica identidad y base vacía antes de insertar
datos sintéticos; el interlock real se evalúa con variables configuradas dentro
del proceso de prueba. `Fastify.inject` recorre la aplicación y frontera HTTP
sin abrir un servidor de red. Al terminar se eliminan solo el contenedor y
directorio temporal creados por el script. No se inicia ni modifica el runtime
local compartido ni se envían notificaciones.

Se prueban capacidad cerrada/abierta, autenticación, asignación, reclamación,
reasignación y auditoría, versión obsoleta, destinatario, `IN_TRANSIT` y fallo
de readiness. La base sintética usa el propietario de la base, no demuestra los
permisos mínimos de un rol de producción. No es una autorización de despliegue;
el interlock es una declaración, no una verificación de aislamiento real.
