# Pedidos programados y pagos en revisión: alcance y límites

Esta nota complementa [`MERCADO_PAGO_CHECKOUT_API.md`](./MERCADO_PAGO_CHECKOUT_API.md). La configuración general de sandbox, el checkout y las pruebas previas del proveedor se documentan allí; aquí se registra únicamente el comportamiento específico de pedidos programados y pagos en revisión manual.

## Pedidos programados

Los pedidos programados con efectivo se validan contra el horario del restaurante, se muestran como programados y no entran al modal FIFO antes de su liberación. Para tarjeta, la interfaz y el backend conservan compuertas sandbox independientes. El contrato reserva y conserva `scheduledDeliveryAt` en el snapshot; si el pago se acredita después de la hora acordada, no se crea un pedido operativo.

La fecha permitida está limitada a hoy o al siguiente día con turno de apertura, al horario configurado y a un mínimo de 15 minutos de anticipación. La aplicación valida usando `America/Mexico_City`.

## Pago acreditado fuera de hora

La finalización de una reserva programada tardía la deja en `MANUAL_REVIEW`, sin crear un pedido operativo. El cliente recibe un error que le indica que no pague de nuevo. Es necesario confirmar el estado y la resolución en un entorno de prueba antes de considerar el proceso operativo.

La bandeja autenticada de restaurante permite marcar un caso como resuelto o solicitar un reembolso. Un reembolso solicitado queda **pendiente de confirmación del proveedor**; no debe comunicarse como reembolsado hasta que el backend lo confirme. Pasan las pruebas herméticas de idempotencia, leases y recuperación; no se ha probado concurrencia contra PostgreSQL ni con el proveedor.

## Migración y despliegue

La migración `20261220000000_manual_review_refund_outbox` debe revisarse y aplicarse mediante el procedimiento autorizado antes de cualquier despliegue. Se verificó en modo de solo lectura que aparece aplicada en PostgreSQL local. No se aplicó a ningún otro entorno.

No se modifican los límites de despliegue ni de pagos reales descritos en la guía de Mercado Pago. No ejecutar `migrate deploy` en otro entorno como parte de esta tarea.

## Límites conocidos

- La liberación y el rechazo automático registran sus efectos en el outbox dentro de la transacción. El worker se inicia únicamente con el job autorizado `restaurantHours`; requiere aplicar antes la migración `20261223000000_scheduled_effect_outbox` y generar el cliente Prisma mediante el procedimiento autorizado. No se aplicó aquí.
- La entrega se reintenta al menos una vez: sockets pueden perderse o duplicarse y push puede duplicarse tras éxito parcial o una caída antes de confirmar. El identificador/tag estable mitiga duplicados, no demuestra recepción. Los datos legacy sin apertura o historial suficiente quedan para revisión.
- Redis y PostgreSQL no son atómicos. Se comprueba el estado después de encolar y las transiciones de restaurante registran una retirada durable, pero una caída entre encolar y esa comprobación, después de haberse completado una retirada concurrente, puede dejar una entrada obsoleta. Otras vías de cambio de estado también requieren revisión; no se garantiza reconciliación completa ni exactly-once.
- El reembolso soportado es total; no hay reembolsos parciales.
- Los endpoints requieren rol `RESTAURANT`; aún no hay permisos granulares por empleado.
- PostgreSQL, Redis, sockets y push no comparten una transacción. Una interrupción puede producir avisos tardíos o perdidos; no se garantiza entrega exactamente una vez.
- No se ha validado contra Mercado Pago el recorrido específico de pedido programado tardío, revisión manual y resolución/reembolso.

## Verificación local de esta ronda

La suite hermética de backend pasó: **117 suites, 789 pruebas**. También pasaron los chequeos TypeScript de backend, `web-customer` y `web-restaurant`, y los builds de ambos frontends con webpack dentro del runner offline aprobado. La integración QR con PostgreSQL sintético efímero pasó en los modos de asignación (64 pruebas), login de repartidor (1 prueba) y reasignación HTTP (3 pruebas). El backend local se recompiló y `/menu` respondió HTTP 200. No se probó la integración contra un proveedor de pagos ni en staging. No se crearon pedidos, no se realizaron cobros ni reembolsos, y no se enviaron notificaciones reales.
