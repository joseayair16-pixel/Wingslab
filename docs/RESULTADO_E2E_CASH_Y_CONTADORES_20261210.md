# Resultado E2E CASH y revisión de contadores — 2026-12-10

## Pedido completado

- Se creó una sola vez la clave `wl-final-cash-run-20261210-01` (ID truncado `cmxi5pnk…`).
- Estado final `DELIVERED`; pago `CASH / COMPLETED`.
- Siete eventos de tracking: `PENDING` ×2, `PREPARING`, `READY`, `IN_TRANSIT` ×2 y `DELIVERED`.
- `QrDeliveryClaim` conserva el claim del driver sintético y su `claimVersion`; `DeliveryConfirmationAudit` registra `AUTHENTICATED_DRIVER`.
- `Customer.totalOrders` pasó de 0 a 1. El pedido aparece una vez en el historial del cliente.
- Una unidad de “Clásico”; sin cupón ni descuento. `Product.trackStock=false`, por lo que no aplica decremento de inventario.
- El driver sintético quedó `ACTIVE / OFFLINE`; no hubo otro pedido activo con esa clave.
- La creación y entrega se ejecutaron con egress del backend aislado. No hubo cargo real ni notificación externa.

## Contadores y uso por los dashboards

- El dashboard del cliente usa `GET /customer/profile`, que devuelve `Customer.totalOrders`; este contador sí refleja el pedido.
- El dashboard actual del restaurante usa `GET /restaurant-panel/reportes`, que consulta `Order` y calcula sus indicadores mediante `buildRestaurantInsights`. No lee `RestaurantStats` ni `DailyStats`.
- La búsqueda de referencias en rutas y aplicaciones no encontró consumidores actuales de `RestaurantStats` o `DailyStats`; sus tipos compartidos/modelos permanecen, pero los dashboards actuales no dependen de ellos.
- La entrega propia por claim registra tracking y `DeliveryConfirmationAudit`, pero deja `Driver.totalDeliveries=0` y no crea `DriverStats`. Actualmente las aplicaciones tampoco consumen esos contadores en sus dashboards. El flujo de entregas genérico sí contiene su propio incremento de `Driver.totalDeliveries`/`DriverStats`.

## Conclusión

No se observó una discrepancia visible en los dashboards actuales: cliente y restaurante calculan/leen sus datos desde las fuentes que usan hoy. `RestaurantStats` y `DailyStats` son estructuras sin consumidores actuales identificados; `DriverStats` y el contador del driver no se mantienen en el flujo de entrega propia, pero tampoco son consumidos por las aplicaciones actuales. No se modificaron contadores ni lógica de negocio para este E2E.
