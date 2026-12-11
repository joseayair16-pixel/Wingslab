# Continuidad: sesiones y carrito

Estado de cierre de jornada, 9 de diciembre de 2026. Este documento es un
punto de reanudación, no una aprobación para producción ni para tiendas.

## Precauciones

- No aplicar ni revertir migraciones en bases de la aplicación sin autorización
  expresa. Durante la sesión anterior se aplicaron manualmente a la base local,
  sin autorización explícita, `20261215000000_account_sessions_prepare` y
  `20261215000001_account_sessions_grants`. Se registraron manualmente en
  `_prisma_migrations`. No se aplicaron a producción. No asumir que el
  procedimiento manual sea el procedimiento aprobado de despliegue.
- Hay numerosos cambios locales, archivos sin seguimiento y eliminaciones
  preexistentes. No revertirlos, limpiarlos ni hacer commit o push sin permiso.
- No crear pedidos, pagos ni notificaciones reales. Las pruebas con PostgreSQL
  deben usar exclusivamente los scripts de bases desechables.
- La publicación en tiendas corresponde solo a la app de comensal; restaurante
  y repartidor continúan como PWA/APK.

## Estado implementado

- Backend: sesiones `AccountSession` con `sid`, access de 15 minutos, refresh
  rotatorio, cierre remoto y revocación por cambio o restablecimiento de
  contraseña. Los access legacy de comensal/restaurante sin `sid` se rechazan.
  Socket.IO revalida periódicamente y comunica vencimiento o revocación.
- Clientes: helpers compartidos de renovación, cierre remoto y socket;
  integración en comensal y restaurante. Se corrigió la ruta de cierre desde
  la navegación principal del comensal para llamar al servidor.
- Carrito: espacios locales separados por visitante y cuenta; ante conflicto
  se pide elegir, sin fusionar. El carrito antiguo de dueño ambiguo no se lee
  ni se borra. Se añadió una prueba para detectar de nuevo el conflicto tras
  recargar. No se ha demostrado aún la corrección integral entre pestañas.
- Fidelidad personalizable e icono oficial del comensal están implementados
  en el trabajo local previo. Consultar el historial y las pruebas antes de
  modificarlos.

## Prioridades para retomar

1. **Notificaciones al cerrar sesión:** revisar la desvinculación push/FCM
   cuando el servidor ya revocó el access token, sin red, ante cambio de
   identidad y con respuestas tardías. No enviar notificaciones reales.
2. **Compatibilidad de Web Locks:** `packages/shared/src/web.ts` requiere
   `navigator.locks` para serializar refresh/logout; sin esta API no renueva
   ni confirma cierre remoto. Diseñar y probar una alternativa segura o una
   política compatible con los navegadores y contenedores móviles soportados;
   no quitar la serialización sin resolver las carreras.
3. **Carrito y sesiones entre pestañas:** probar flujos completos con navegador:
   login/logout y cambio de cuenta simultáneos, recarga durante conflicto,
   cambios de carrito en otra pestaña, almacenamiento bloqueado, respuestas
   tardías de checkout/pago y cambios de identidad. Corregir cualquier fuga o
   pérdida; conservar la elección explícita sin fusión silenciosa.
4. **Socket.IO:** verificar conexiones, renovación, revocación y fallos de
   red en navegador y dispositivos, incluidas varias instancias. La
   revalidación de 30 segundos puede retrasarse si falla la base de datos.
5. **Antes de publicación:** eliminación de cuenta, política de privacidad y
   términos reales, retención de datos y limpieza del historial de sesiones,
   cabeceras efectivas, auditoría restante y validación Android/iOS. Los datos
   legales y cualquier activación requieren información o autorización del
   negocio. No declarar la aplicación libre de vulnerabilidades.

## Últimas verificaciones registradas

- Backend hermético: 612 pruebas en 90 suites aprobadas antes de los últimos
  cambios de cliente. Restaurante: 93 pruebas aprobadas.
- Comensal: 243 pruebas en 34 suites y TypeScript sin errores, tras los
  últimos cambios funcionales del cliente.
- PostgreSQL desechable: 7 pruebas de concurrencia del motor registradas
  anteriormente; ciclo HTTP migrado, 3 pruebas aprobadas. Este último
  comprueba permisos del rol de aplicación, pero ejecuta handlers como dueño
  de la base desechable.
- No se han completado pruebas integradas de navegador, dispositivos ni
  varias instancias. No extrapolar los resultados a producción.

Comandos útiles desde la raíz:

```sh
npx jest --config packages/web-customer/jest.config.js --runInBand
npx jest --config packages/web-restaurant/jest.config.js --runInBand
npx tsc --noEmit --incremental false -p packages/web-customer/tsconfig.json
bash scripts/wingslab-test-account-session-postgres.sh
bash scripts/wingslab-test-account-session-http-postgres.sh
```

Para backend hermético: `npm run test:unit` en `packages/backend`.
El arranque local y la compilación del backend siguen las instrucciones de
`AGENTS.md` y `docs/DESARROLLO_WEB_LOCAL.md`; no reconstruir imágenes ni
modificar configuración de ejecución por estos cambios.

Detalles adicionales: `docs/AUDITORIA_SEGURIDAD_SESIONES_PWA.md` y
`docs/CONTRATO_SESIONES_CUENTAS_PENDIENTE.md`. Verificar las afirmaciones de
estos documentos contra el código antes de tomar decisiones de despliegue.
