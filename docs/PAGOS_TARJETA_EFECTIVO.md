# Pagos admitidos y retiro de la transferencia manual

## Contrato vigente

Para pedidos nuevos el backend admite únicamente:

- `CASH`: efectivo, cobrado al entregar o recoger.
- `CREDIT_CARD`: tarjeta mediante el flujo de checkout de Mercado Pago.

El endpoint tradicional de creación de pedido es solo para efectivo; los pedidos con tarjeta deben reservar y completar el checkout protegido. Ambos esquemas rechazan propiedades desconocidas, incluida cualquier referencia a comprobantes. `POST /customer/deuda/pagar`, la descarga de comprobantes, la subida `payment-proof` y la vista de comprobantes del panel ya no forman parte del API activo.

## Datos históricos y modelo financiero

- Se conserva `CustomerBillingSettlement` y los importes/estados de deuda generados por pedidos en efectivo no recibidos. No es un método de pago: continúa representando una obligación financiera y la suspensión asociada.
- Se conserva el enum Prisma de métodos con sus valores históricos para poder leer pedidos antiguos sin reclasificarlos. El contrato de escrituras nuevas está limitado en los esquemas API y en el servicio de pedidos.
- Los campos URL de comprobantes de pedidos y liquidaciones, la configuración bancaria de restaurantes/repartidores y los registros de `FeaturedPurchase` no tienen consumidores de producto vigentes. La migración preparada copia sus valores a `RetiredPaymentDataArchive` y después retira esas columnas/tablas del esquema activo. El archivo está fuera del cliente Prisma (`@@ignore`), no tiene endpoint y revoca permisos a `PUBLIC`; quien ejecute la migración como propietario de la tabla conserva acceso administrativo. La política de roles/retención del entorno debe validarse antes de aplicarla.
- Los registros antiguos de `FeaturedPurchase` se archivan completos. Los importes, estados y métodos de pago de pedidos permanecen intactos.

## Operación de la migración — requiere autorización

La migración `20261218000000_retire_manual_transfer_artifacts` **no se ejecutó**.

Antes de programarla:

1. Confirmar respaldo recuperable y que la versión desplegada rechaza ya escrituras de transferencia.
2. En una copia aislada, contar filas afectadas por cada tabla (`Order`, `CustomerBillingSettlement`, `RestaurantBillingSettlement`, `DriverBillingSettlement`, `Restaurant`, `Driver`, `FeaturedPurchase`) y registrar conteos y sumas financieras.
3. Aplicar la migración en esa copia. Validar que cada comprobante/configuración/registro retirado tiene una fila de archivo con `sourceTable`, `sourceId` y `payload`; comparar conteos, métodos históricos, estados e importes antes y después.
4. Verificar que las consultas nuevas, historial, reembolsos, conciliación Mercado Pago, cobros de efectivo y subidas legítimas de imágenes siguen operando. Confirmar que ningún endpoint del producto puede consultar el archivo.
5. Solo tras aprobación de ventana, respaldo y retención, aplicar la migración en el entorno objetivo. No ejecutar Cloudinary ni borrar objetos desde este procedimiento.

### Reversión

El DDL y el archivado se ejecutan en una transacción PostgreSQL. Si falla antes del `COMMIT`, PostgreSQL revierte el lote. Después de confirmar, la recuperación requiere restaurar el respaldo o una migración de recuperación revisada que reconstruya las columnas/tablas desde `RetiredPaymentDataArchive`; no se debe convertir ningún método histórico en tarjeta o efectivo.

## Activos externos

Las referencias históricas de comprobantes quedan en el archivo de datos; sus objetos de Cloudinary no son modificados por código ni por la migración SQL. Antes de decidir retención o eliminación, exportar en modo lectura un inventario de las referencias archivadas y conciliar public IDs mediante Cloudinary Admin API/Media Library con acceso restringido. No abrir ni borrar activos hasta acordar retención y autorización explícitas.
