# Sesiones de cuentas: contrato implementado

Este documento describe el contrato activo para comensal y restaurante. La
migración `20261215000000_account_sessions_prepare` es aditiva y está aplicada
solo en la base local de desarrollo; producción requiere aplicarla con el
procedimiento aprobado antes de desplegar este código.

## HTTP

- `POST /auth/login`, `POST /auth/restaurant-login` y
  `POST /auth/complete-register` mantienen el cuerpo actual y devuelven
  `success: true` con `data.token`, `data.refreshToken` y `data.user`.
- `POST /auth/refresh`: cuerpo `{ "refreshToken": "<credencial>" }`; éxito
  `200` con `{ "success": true, "data": { "token": "...",
  "refreshToken": "..." } }`. Una credencial inválida, usada, revocada o
  expirada devuelve `401` con `error.code: "INVALID_REFRESH_TOKEN"`;
  entrada inválida devuelve `400 INVALID_PAYLOAD`; un fallo de base de datos
  devuelve `503`.
- `POST /auth/logout`: cuerpo `{ "refreshToken": "<credencial>" }`; acepta un
  refresh anterior de la misma familia para revocar la sesión completa.
  Respuesta idempotente `200 { "success": true }` para credenciales bien
  formadas, también cuando ya se revocó o no existe; `400 INVALID_PAYLOAD` para
  entrada inválida y `503` si no pudo confirmarse la revocación. No requiere
  access token vigente. El secreto presentado solo autoriza revocar su propia
  familia y nunca se registra.
- Los access JWT de estas cuentas incluyen `sid` con expiración de 15 minutos,
  enlazado a una sesión con expiración absoluta de 30 días. Las rutas protegidas
  verifican en servidor sesión, identidad, rol y estado actuales; un fallo de
  base de datos es `503`, no autenticación exitosa ni `401`. `SUSPENDED` conserva
  los permisos específicos existentes; `INACTIVE` no obtiene acceso.
- Los access y refresh legacy sin sesión ya no funcionan. Los grants de registro
  y recuperación no son access tokens y se validan exclusivamente en sus
  endpoints. Repartidor mantiene su flujo de sesión independiente.

## Concurrencia y operación

La rotación es de un solo uso y atómica con bloqueo por usuario y por sesión. Las
pestañas serializan refresh y logout con Web Locks y comparten el resultado; una
respuesta de rotación perdida no es recuperable y exige nuevo inicio de sesión.
Un logout sin red no confirma la revocación: el cliente conserva la sesión local
y avisa al usuario, sin afirmar que el servidor revocó.

El historial de hashes de refresh se conserva hasta expirar la sesión para que
un logout con un token anterior llegue a la familia. Rechazar un refresh ya
utilizado no revoca automáticamente la familia, porque dos pestañas o una
respuesta perdida serían indistinguibles de una reutilización maliciosa.

Creación, rotación, cambio de contraseña y reset se serializan con el mismo
bloqueo por usuario: login comprueba la contraseña verificada dentro de la
transacción, refresh vuelve a comprobar usuario y sesión, y cambio/reset
actualizan la contraseña y revocan todas las sesiones y refresh legacy.

La activación ya está aplicada en HTTP y Socket.IO. Antes de desplegar hay que
aplicar la migración con el procedimiento aprobado, verificar la revalidación de
sockets en todas las instancias y medir la ventana real de revocación. Las
pruebas de concurrencia en PostgreSQL aislado están en
`src/services/account-session.postgres.test.ts`.
