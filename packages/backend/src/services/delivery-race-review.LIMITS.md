# Revisión de carreras de reparto y QR

Esta revisión no autoriza habilitar reparto por cuenta ni sustituye pruebas de
concurrencia en PostgreSQL aislado. Los tests unitarios simulan resultados de
escrituras; no demuestran el orden de locks del motor.

- Preparar QR ahora condiciona la escritura del pedido a READY, versión y modo
  antes de crear o rotar el token. Una cancelación o cambio de modo que gane la
  escritura provoca conflicto; si gana la preparación, el lock de fila dura
  hasta el commit. No garantiza que otros escritores posteriores respeten el QR.
- Asignación por cuenta y claim QR comparten advisory lock por pedido y usan la
  unicidad de `QrDeliveryClaim`. No existe aquí una reasignación de claim: otro
  repartidor recibe conflicto. La desactivación actualiza Driver y User en una
  transacción; las acciones y claims vuelven a comprobar y bloquear esas filas.
  Un claim anterior puede quedar asociado a la cuenta desactivada: no se libera
  automáticamente, incluso en PREPARING. Es una decisión de seguridad, pero
  requiere un procedimiento de recuperación antes de habilitar.
- Cancelaciones del restaurante y aprobación de solicitud usan escrituras
  condicionales y el advisory lock compartido por pedido. Una
  cancelación posterior a una asignación PREPARING puede dejar claim histórico.
  La aprobación lee datos del conductor y pago antes de la transacción; deben
  revisarse sus efectos laterales ante cambios concurrentes.
- `quitar-repartidor` del panel compara ahora conductor, llegada y `updatedAt`
  observados al quitar la asignación histórica; si cambiaron, responde conflicto
  antes de liberar disponibilidad o notificar. Esto no serializa esos efectos
  posteriores ni integra este escritor en el protocolo `QrDeliveryClaim`.
- La lectura y acciones bearer cooperantes toman el advisory lock y comprueban
  que no exista claim; binarios antiguos o escritores que ignoren ese protocolo
  no quedan protegidos. La rotación/revocación, emergencias, bloqueo de filas
  cruzadas y rollback requieren probarse con transacciones reales y ambos
  órdenes de carrera. El interlock de laboratorio no prueba aislamiento de base
ni protege contra rollback de binario.

## Auditoría adicional: cancelación histórica y recuperación

La aprobación de solicitud y `cancelOrderByRestaurant` ahora comparan
`updatedAt` con la lectura usada para los efectos de conductor y reembolso.
Si una escritura Prisma concurrente modifica el pedido, responden conflicto
antes de tracking, disponibilidad, stock y reembolso. Esto no serializa
escrituras SQL que no actualicen `updatedAt`, ni protege una modificación
aislada del claim. Los tests `cancellation-snapshot.unit.test.ts` simulan
conflicto; no ejecutan transacciones PostgreSQL ni prueban rollback.

Inventario de rutas relevantes, sin considerar resuelto el protocolo:

- `updateOrderStatusByRestaurant`, `respondToCancellationRequest` y
  `cancelOrderByRestaurant` toman el advisory lock antes de escribir; los dos
  últimos pueden liberar conductor histórico. No retiran el claim durable.
  Un claim terminal se conserva; no debe tratarse como reclamable de nuevo.
  PostgreSQL aislado probó ambos órdenes de cancelación directa frente a
  release; no demuestra seguridad de los efectos externos ni de otros escritores.
- `order.routes.ts` cancela al rechazar un horario; `order-timeout.job.ts` y
  `own-delivery-timeout.job.ts` procesan vencimientos. El último puede cancelar
  un reparto propio IN_TRANSIT con claim. Ahora toma el advisory lock y relee
  pago dentro de la transacción, condicionando la cancelación a esos datos.
  Conserva el claim terminal; requiere pruebas PostgreSQL específicas, política
  explícita y revisión de efectos antes de habilitar.
- `restaurant-orders.routes.ts` quitar-repartidor, la asignación y acciones
  históricas de `order-workflow.service.ts` y los jobs de asignación pueden
  escribir `driverId` o estado sin participar en el protocolo de claims.
  Los filtros de modo/estado no constituyen aislamiento frente a cambios
  concurrentes de modo ni a binarios anteriores.
  En particular, quitar-repartidor sigue contando pedidos y actualizando
  disponibilidad fuera de la escritura condicional; una asignación posterior
  puede competir con esos efectos. El test aislado del filtro usa mocks, no
  demuestra transacciones ni órdenes de locks de PostgreSQL.
- La recuperación/deuda propia no está registrada como endpoint público; las
  acciones de cuenta tampoco exponen safe-place/no-show. El handover histórico
  y la confirmación de efectivo tienen comparaciones de estado comprobadas por
  tests simulados, no pruebas de locks reales. La entrega de emergencia y la
  entrega por cuenta comparten advisory lock, pero los escritores históricos
  anteriores no necesariamente lo toman.

No abrir el interlock de runtime compartido ni activar recuperación por este
cambio. Antes de habilitar: definir conservación y visibilidad del claim
terminal, serializar todos los escritores y sus efectos de pago/conductor,
impedir rollback de binarios, y probar ambos órdenes de carrera y rollback con
PostgreSQL desechable, sin integraciones externas. La apertura sintética del
interlock es solo para laboratorio declarado, no constituye autorización de
producción ni garantía de aislamiento de la base.
