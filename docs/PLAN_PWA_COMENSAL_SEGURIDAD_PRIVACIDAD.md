# Plan de preparación de la PWA del comensal

Estado: auditoría inicial y plan de trabajo, no aprobación de producción.
Alcance de tiendas: únicamente la aplicación del comensal. Restaurante y
repartidor conservan sus canales actuales hasta que se tome otra decisión.

## Límites de esta revisión

La revisión es estática y con pruebas automatizadas aisladas. No verifica
configuración ni credenciales de producción, no sustituye una revisión legal
o un pentest y no demuestra la recepción de notificaciones o pagos reales.
No crear pedidos ni enviar notificaciones reales sin autorización. Todas las
pruebas de transacciones deben usar infraestructura y cuentas aisladas.

## Prioridades y hallazgos

| Prioridad | Hallazgo | Evidencia y siguiente acción |
| --- | --- | --- |
| P0 | Los documentos legales son de demostración, no del negocio real. | `packages/web-customer/src/app/privacidad/page.tsx` y `terminos/page.tsx`: recopilar datos reales y preparar textos sujetos a revisión legal antes de operar con datos reales. |
| P0 | No se identificó un flujo completo de eliminación de cuenta del comensal. | Definir verificación de identidad, tratamiento de pedidos y cobros, retención, revocación y acceso web externo; buscar de nuevo en todos los proveedores antes de implementar. |
| P1 | Access y refresh tokens están en `localStorage`. | `packages/shared/src/web.ts`: una inyección JavaScript podría acceder a ellos. Diseñar migración compatible a cookies `HttpOnly` o alternativa evaluada; considerar CSRF, múltiples pestañas, sesiones existentes y clientes nativos. No cambiarlo sin pruebas de concurrencia y migración. |
| P1 | JWT general configurado con vida de 7 días. | `packages/backend/src/app.ts`: revisar por separado emisión de cada tipo de token, revocación, cierre de sesión y sockets. El middleware de autenticación consulta y cachea el estado del usuario durante 30 segundos; validar otros puntos de entrada y múltiples procesos. |
| P1 | Política CORS y CSP necesitan auditoría por entorno. | `packages/backend/src/app.ts` permite CORS `*` como fallback y CSP con `unsafe-inline`, `unsafe-eval` y orígenes amplios. No asumir que esos encabezados protegen el HTML web: comprobar proxy, Next y respuestas reales de ensayo. No modificar el entorno local a ciegas. |
| P1 | Push web depende de instalación, permisos, navegador y proveedor. | `packages/web-customer/src/hooks/usePushNotifications.ts` y `public/sw.js`: verificar entrega real, cambio de cuenta, apertura y revocación en dispositivos con proveedor de prueba autorizado. |
| P1 | El flujo de pagos tiene pruebas unitarias, no evidencia completa de extremo a extremo. | Probar en sandbox idempotencia, reintentos, cierre durante pago, webhooks, conciliación y reembolso sin cobros reales. |
| P1 | Experiencia offline puede mostrar información vieja. | El service worker usa caché y navegación; verificar explícitamente red intermitente, carrito y estados de pedido, sin permitir que un dato cacheado se presente como confirmación vigente. |
| P2 | Accesibilidad móvil no está certificada. | Probar tamaños de texto, contraste, teclado, TalkBack y VoiceOver en dispositivos reales. |

La política de retención, el tratamiento de historial de pedidos y cualquier
eliminación o anonimización necesitan una decisión de negocio y revisión legal.
No se debe prometer el borrado integral de datos que deban conservarse ni borrar
pedidos o registros financieros sin diseñar sus consecuencias.

## Plan de eliminación de cuenta

1. Inventariar datos y relaciones: usuario, clientes, direcciones, pedidos,
   transacciones, fidelidad, chat, notificaciones, tokens, archivos, auditoría,
   respaldos y proveedores (autenticación y pagos incluidos).
2. Acordar con el responsable qué se elimina, anonimiza o conserva, por qué,
   durante cuánto tiempo y cómo se comunica. Definir una política para pedidos
   activos, pagos pendientes, reembolsos y recompensas.
3. Diseñar solicitud accesible desde cuenta y un recurso web público para
   solicitarla sin reinstalar la app. Debe verificar identidad de forma segura,
   prevenir abusos, confirmar recepción y explicar estado y plazos acordados.
4. Diseñar proceso auditable e idempotente: bloqueo/revocación de sesiones y
   dispositivos, relaciones y claves, proveedores, reintentos y fallos parciales.
   Revisar el tratamiento de sockets y cachés de autorización entre procesos.
5. Probar en base de datos aislada: cuenta ajena, solicitud repetida, doble
   solicitud, reintentos, pedidos activos, pagos pendientes, restauración y
   conservación legítima. No afirmar que una solicitud equivale a borrado
   completo hasta que el proceso realmente lo cumpla.
6. Revisar textos, UX y cumplimiento con asesoría legal y políticas vigentes
   antes de activarlo para personas reales.

## Información necesaria para los textos reales

- Nombre legal del responsable, medio de contacto y territorio de operación.
- Canales de privacidad, soporte, cancelaciones y solicitudes de eliminación.
- Proveedores reales de identidad, hosting, mapas, notificaciones, pagos,
  analítica y soporte, y sus funciones efectivamente habilitadas.
- Plazos y fundamentos de conservación de pedidos, facturación, seguridad y
  respaldos, sujetos a asesoría legal.
- Políticas reales de pagos, reembolsos, cancelaciones y fidelidad.

No sustituir las páginas de demostración por datos inventados o textos que
afirmen un cumplimiento o tratamiento que aún no exista.

## Matriz de pruebas de PWA

Registrar por caso fecha, versión, entorno, modelo, SO, navegador, pasos,
resultado, evidencia sin datos personales y responsable. Ejecutar al menos en
Android Chrome y iPhone Safari y en ambas PWA instaladas; añadir otros
navegadores y versiones según usuarios objetivo.

| Flujo | Casos mínimos |
| --- | --- |
| Instalación | Instalar, abrir desde inicio, actualizar, cerrar y reabrir. |
| Acceso | Inicio con OTP de prueba, sesión renovada, expiración, cierre y cambio de cuenta; pestañas simultáneas. |
| Carrito | Agregar, modificar, regalo con y sin opciones, extras, descuentos y reanudación tras recarga. |
| Pedidos | Solo en ensayo aislado: efectivo simulado, cambios de estado, rechazo, cancelación y recuperación de conexión. |
| Pago | Solo sandbox: aprobado, rechazado, interrumpido, reintento, proveedor lento y conciliación sin duplicados. |
| Push | Permitir, denegar, revocar, recibir y abrir con app visible, en segundo plano y cerrada; usuarios distintos. |
| Ubicación | Permiso concedido, denegado y aproximado; dirección manual y reinicio. |
| Red | Sin conexión al iniciar y durante pedido/pago, reconexión y actualización de service worker. |
| Accesibilidad | Zoom de texto, lector de pantalla, foco, teclado, contraste y orientación. |

La aceptación del proveedor push no demuestra recepción. Una pantalla de éxito
no demuestra cobro ni persistencia: verificar el estado del servidor de ensayo.
No marcar estos casos como aprobados sin evidencia por plataforma.

## Pruebas automatizadas de esta revisión

- `node --test packages/web-customer/src/lib/customer-service-worker.unit.test.cjs`: 7 aprobadas.
- Jest de `session-refresh`, `orderIntent` y `orderIntentKey`: 51 aprobadas.
- Jest backend de checkout intent, finalización y conciliación: 16 aprobadas.

Estas pruebas no prueban dispositivos, integración real con PostgreSQL, entrega
push, proveedor de pago ni eliminación de cuenta.

## Puertas de salida

1. **Preparación:** responsables y políticas aprobados; inventario y modelo de
   datos completos; amenazas y diseño de implementación revisados.
2. **Ensayo:** eliminación y controles probados en datos aislados; pruebas de
   PWA en dispositivos y sandbox documentadas; riesgos críticos resueltos.
3. **Operación real:** respaldo y restauración probados, observabilidad, soporte,
   seguridad, políticas y permisos revisados. Aprobación explícita del negocio.
4. **Tiendas:** proyecto y firma de Android/iOS, declaraciones y evidencias
   propias de tienda; verificar requisitos vigentes nuevamente al publicar.
