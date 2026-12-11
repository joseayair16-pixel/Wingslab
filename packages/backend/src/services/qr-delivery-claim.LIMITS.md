# Reclamos QR: estado y límites de activación

## Estado

La implementación de cuenta y la protección del QR público están preparadas,
pero **no están habilitadas en el runtime local compartido**. El interlock
`accountDeliverySecurityInterlockSatisfied()` sigue cerrado. Los flags de API,
protección bearer y migración son necesarios, pero no abren ese interlock ni
aplican migraciones.

El backend actual trata `QrDeliveryClaim` como autoridad durable: las rutas
públicas consultan los reclamos siempre y fallan cerradas si falta la tabla o la
base de datos no está disponible. No desplegar este backend sobre una base sin el
esquema requerido: se interrumpiría el QR anterior. No volver a un binario viejo
una vez que se creen reclamos; esos binarios no conocen la protección.

Las comprobaciones de historial se centralizan en
`delivery-migration-readiness.ts`. Verifican entradas finalizadas y no revertidas
para los requisitos de cada operación. **No comprueban la estructura efectiva,
permisos, identidad del destino ni impiden rollback**; son únicamente readiness.

## Autorización y concurrencia

- `claimQrDelivery` exige sesión DRIVER autenticada; el subject nunca proviene
  del cuerpo. El claim tiene identidad UUID inmutable y la operación por ID
  vuelve a comprobar titularidad y estado bajo lock.
- La lectura y las acciones bearer públicas fallan si el pedido ya tiene claim.
  La protección consulta la tabla bajo la misma frontera de sincronización usada
  por el claim. La API autenticada requiere además rol y scope exactos.
- Los reclamos antiguos sin atribución verificable no se asignan
  retroactivamente. Desactivar una cuenta no permite que otro repartidor tome
  una entrega que ya esté en camino.
- La tabla/índice y las pruebas no sustituyen el inventario de escritores
  competidores. Antes de habilitar en un entorno que contenga datos persistentes,
  revisar revocación, desactivación, cancelación, entrega de emergencia, rollback
  transaccional y orden de locks.

## Migraciones y laboratorio

La migración de reclamos es `20261202000000_qr_delivery_claim`. La versión de
claims requiere además auditoría de entrega y versión inmutable. No ejecutar
`prisma migrate deploy` sobre el directorio completo para aplicar solo una de
ellas: Prisma aplicaría también cualquier otra migración pendiente.

Las pruebas PostgreSQL previas usaron instancias desechables, datos sintéticos,
notificaciones simuladas y apertura del interlock dentro de Jest. No demuestran
aislamiento anti-rollback del runtime ni autorizan abrir el interlock compartido.
La base local compartida no se debe tocar desde estas pruebas.

## Pruebas requeridas antes de habilitar

En un laboratorio separado y desechable: verificar identidad del destino,
migraciones y objetos efectivos; login real por teléfono/contraseña; claim,
listado/detalle y acciones; propietario frente a tercero; QR bearer rechazado
tras claim; sesiones vencidas/desactivadas; cash y PIN; carreras concurrentes y
rollback; y bloqueo externo de binarios/escritores antiguos. Usar solamente
pedidos sintéticos y desactivar integraciones y notificaciones externas.

La cámara y el GPS físicos requieren validación manual en el navegador/dispositivo
local; las pruebas HTTP o visuales sintéticas no prueban esos periféricos.
