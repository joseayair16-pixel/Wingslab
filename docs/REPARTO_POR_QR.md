# Reparto WingsLab: enlace/QR sin cuentas de repartidor

> **Nuevo objetivo de producto, aún no implementado:** el restaurante dará de
> alta y administrará las cuentas de sus repartidores y les entregará sus
> credenciales directamente. Cada repartidor iniciará sesión en su panel y
> usará el QR para agregar entregas. Hasta implementar y validar ese cambio,
> el funcionamiento efectivo sigue siendo el descrito a continuación: el QR
> concede acceso mediante un token, sin inicio de sesión de repartidor.

> **Decisión de diciembre de 2026.** Esta interfaz con token es la app del
> repartidor (PWA instalable y, en una fase posterior, APK), conservando el
> modelo sin cuentas descrito aquí. Ver
> [`DISTRIBUCION_MOVIL.md`](DISTRIBUCION_MOVIL.md).

La pantalla de entrada de la PWA es `packages/web-customer/src/app/reparto/page.tsx`.
El enlace con token abre la interfaz activa en
`packages/web-customer/src/app/reparto/ver/[token]/page.tsx`.
El restaurante genera el enlace y el repartidor confirma recogida, llegada y
entrega. La ubicación se comparte mediante la capacidad limitada del token.

Se retiraron `web-driver`, su inicio de sesión, las rutas `driver-panel`, la
gestión/asignación/pagos de repartidores del panel y su servicio Docker.
Las sesiones con rol DRIVER no son principales autorizados de WingsLab.

## Estructura heredada pendiente

No se han eliminado los modelos Prisma, tablas ni enums históricos de Driver,
DriverEarning y DriverPayout, ni todas las referencias heredadas a repartidores
en servicios generales. Su eliminación física requiere una migración y una
revisión transversal; no debe confundirse con la retirada funcional del módulo.
Las migraciones históricas y los documentos de fases previas se conservan.

La comprobación local del 22 de noviembre de 2026 encontró cero repartidores,
ganancias, pagos y pedidos con driverId asignado. No se borraron pedidos.

## Verificación realizada

- TypeScript: backend, restaurante y comensal.
- 42 pruebas: own-delivery y single-restaurant.
- Backend compilado y reiniciado mediante wingslab-dev.sh.
- Comprobado rechazo de `/driver-panel/perfil` en el servidor local.

No se creó un pedido ni se ejecutó una entrega de prueba.
