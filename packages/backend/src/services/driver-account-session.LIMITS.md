# Sesiones de repartidor: contrato y límites

No aplicar las migraciones ni desplegar este cambio sin probar backend y cliente
conjuntamente en PostgreSQL aislado.
Las sesiones anteriores, sin `sid`, dejan de autorizarse. La desactivación
desde el restaurante también necesita la nueva tabla.

- `POST /auth/wingslab-driver/login`: devuelve `token`, `expiresIn` (900
  segundos), `refreshToken` y `refreshExpiresAt` (vencimiento absoluto de
  30 días). Conservar el refresh fuera de URL, logs y cachés.
- `POST /auth/wingslab-driver/refresh`: JSON estricto `{refreshToken}`;
  devuelve nuevo `token`, `expiresIn` y `refreshToken`. El anterior deja de
  funcionar. El vencimiento absoluto no se extiende.
- `POST /auth/wingslab-driver/logout`: bearer de acceso vigente, o JSON
  `{refreshToken}` si ya venció. Un refresh anterior también revoca toda la
  familia, aunque haya ocurrido una renovación simultánea; no sirve para renovar.
- 401 indica credencial inválida; 503 indica fallo transitorio de verificación.
  No borrar automáticamente credenciales ante 503.

El cliente debe serializar renovaciones y cierre entre pestañas/procesos, y
persistir atómicamente el nuevo refresh antes de continuar. Un resultado de
renovación perdido tras el commit no se puede recuperar: el usuario debe
iniciar sesión otra vez. No hay detección de robo por reutilización ni ventana de
gracia. Un refresh antiguo robado puede cerrar la familia (denegación de
servicio), pero no renovarla. Un cierre no cancela operaciones que ya superaron
su guarda.

El backfill de la segunda migración conserva el refresh vigente; no puede
recuperar tokens ya rotados antes de su aplicación. Deben aplicarse ambas
migraciones antes de activar este backend. Mantener versiones antiguas del
backend escribiendo durante o después del cambio rompería la garantía de
historial: el despliegue debe estar coordinado, sin escritores antiguos.

## Compatibilidad durante transición

El cliente nuevo acepta la respuesta antigua de login sin refresh como sesión
legacy: no se renueva y su cierre es solo local, sin revocación remota. No debe
presentarse como sesión persistente renovable. El backend nuevo rechaza las
sesiones antiguas sin `sid`: requieren nuevo login. Un backend antiguo puede
ignorar `sid` y aceptar un JWT revocado hasta que venza, por lo que no es seguro
mezclar versiones de backend ni volver al binario anterior mientras existan
sesiones del contrato nuevo. Mantener el acceso de repartidor cerrado durante
la transición y verificar permisos del rol de aplicación antes de habilitarlo.
Si las tablas fueron creadas por otro propietario y no hay privilegios
predeterminados, las migraciones de sesión no conceden acceso explícito al rol
de aplicación. Verificar `SELECT`, `INSERT` y `UPDATE` para la tabla de sesión,
y `SELECT` e `INSERT` para el historial, según el modelo real de propietarios.

La prueba `driver-session-flow.postgres.test.ts` usa Fastify inject, cliente de
sesión frontend y un PostgreSQL local desechable con el historial real de
migraciones. Redis, interlock y notificaciones se sustituyen; no es una prueba
de navegador, infraestructura de red ni despliegue productivo.

Las comprobaciones herméticas usan mocks. La prueba PostgreSQL aislada cubre
ambas migraciones y carreras de rotación/cierre con tablas mínimas, no un
despliegue integral ni todas las operaciones de reparto. También
deben revisarse todos los caminos externos que desactiven y reactiven cuentas:
la ruta de desactivación de restaurante revoca explícitamente; cambios directos
en la base no conservan un historial de desactivación.
