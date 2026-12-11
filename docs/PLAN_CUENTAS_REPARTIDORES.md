# Plan de cuentas de repartidores

Estado: análisis y diseño; todavía no implementado.

## Dirección independiente

La decisión de producto es usar un subdominio HTTPS propio para el repartidor,
separado de los dominios de restaurante y comensal. El nombre concreto, DNS y
certificado están pendientes; no debe asumirse ni activarse un dominio público
sin verificarlo. En desarrollo, la entrada provisional sigue siendo
`http://localhost:3103/reparto/`.

Hoy el QR lo construye `packages/backend/src/utils/customer-web.ts` con el
origen del comensal. Antes de cambiarlo hay que tener disponible la aplicación
en el nuevo origen, configurar CORS y proveedores autorizados, y mantener los
enlaces ya emitidos durante su vigencia. Como los navegadores separan el
almacenamiento por origen, las entregas guardadas en el dominio del comensal
no aparecerán automáticamente en el subdominio: su recuperación debe depender
del servidor y la cuenta autenticada, no de copiar tokens locales.

## Objetivo

El restaurante administra las cuentas y entrega las credenciales al
repartidor directamente. El repartidor inicia sesión en su PWA o APK, accede a
la interfaz de reparto actual y escanea QR para agregar entregas. La vista de
reparto existente debe conservar su apariencia y sus funciones.

## Plan de ejecución

1. Diseñar el ciclo de cuenta y las autorizaciones de WingsLab. El acceso de un
   repartidor debe comprobar su relación con el restaurante y el estado
   vigente, no solo un rol incluido en el token. La baja debe impedir nuevas
   operaciones sin borrar historial ni perder pedidos activos.
2. Añadir al restaurante la gestión necesaria para dar de alta, consultar,
   desactivar y recuperar el acceso de sus repartidores. Guardar únicamente
   contraseñas derivadas con un algoritmo apropiado y limitar los intentos de
   acceso. No enviar credenciales ni notificaciones automáticamente.
3. Añadir inicio y cierre de sesión específicos de repartidor. Revisar
   expiración, renovación y revocación, así como la desconexión de sesiones
   activas al desactivar una cuenta.
4. Vincular de forma transaccional el QR escaneado con el repartidor
   autenticado. Evitar que dos repartidores reclamen simultáneamente una
   entrega y validar propiedad, estado y restaurante en el servidor.
5. Adaptar la entrada para mostrar la interfaz de reparto existente sin exigir
   un QR inicial, conservando su diseño. El QR agrega entregas al panel.
6. Probar permisos entre repartidores, desactivación, duplicados, concurrencia,
   expiración de QR, cambios de dispositivo y regresiones de pedidos activos.
   No crear pedidos reales ni enviar notificaciones para estas pruebas.

## Restricciones técnicas comprobadas

- El flujo actual usa tokens de capacidad en rutas públicas; añadir login solo
  en la interfaz no protege esas rutas. La transición debe contemplar enlaces
  ya emitidos sin dejar una vía permanente que evite las nuevas autorizaciones.
- Las rutas y principales DRIVER están bloqueados deliberadamente. No se debe
  reactivar el módulo histórico completo ni las funciones de marketplace.
- El servicio de reparto propio exige actualmente `driverId` nulo. Cambiar esa
  condición sin adaptar las transiciones y sus pruebas rompería el flujo.
- Las cuentas y perfiles tienen estados separados y las comprobaciones de
  usuario existentes incluyen una caché local; la desactivación debe revisarse
  de extremo a extremo antes de asegurar revocación inmediata.
- El modelo `User` actual requiere correo único. La estrategia de identidad no
  debe inventar direcciones tratadas como correos reales ni causar colisiones.

No ejecutar migraciones ni modificar datos reales sin revisar el alcance, los
respaldos y el procedimiento para preservar las entregas existentes.
