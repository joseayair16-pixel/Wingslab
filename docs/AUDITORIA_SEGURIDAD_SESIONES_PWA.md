# Auditoría inicial de seguridad, sesiones y permisos

Fecha: 2026-12-09. Alcance: revisión de código y pruebas herméticas con datos
sintéticos; no es un pentest ni una certificación de seguridad. No se inspeccionó
configuración real de producción, ni se hicieron pedidos, pagos o notificaciones.

## Correcciones realizadas

1. **Privacidad de registros:** `packages/backend/src/utils/request-context.ts`
   ya no incluye el teléfono del actor y oculta las cadenas de consulta; también
   oculta el token del enlace de entrega cuando no existe plantilla de ruta.
   Esto no elimina información de logs históricos ni garantiza que otros
   componentes no registren datos sensibles.
2. **Perfil:** `GET /auth/perfil` exige autenticación, rol válido y estado de
   cuenta; rechaza grants de recuperación y el scope de repartidor específico
   que no pasa la validación de sesión propia.
3. **Chat:** para un usuario ajeno, pedidos inexistentes, activos y cerrados
   responden de la misma forma antes de revelar el estado del chat.
4. **Checkout:** se separa la persistencia de dirección por cuenta; la clave
   anterior global se elimina sin leer ni migrar y se omiten notas, instrucciones
   y cupón de los datos persistidos. Falta prueba visual e integrada en navegador
   con cambio de cuenta.
5. **Recuperación por SMS:** los nuevos comprobantes se vinculan a la versión de
   la contraseña; el cambio y la revocación de refresh existentes se realizan en
   una transacción con comparación condicional. Comprobantes anteriores dejan de
   funcionar. Las pruebas de concurrencia y rollback usan mocks, no PostgreSQL.
6. **Cambio autenticado de contraseña:** cliente y restaurante actualizan la
   contraseña y revocan en la misma transacción condicional todas las sesiones
   `AccountSession` y refresh existentes. Los access tokens quedan rechazados en
   la siguiente petición porque su `sid` ya no verifica. Permanece la carrera con
   un login iniciado antes del bloqueo, que se resuelve con el bloqueo por usuario
   y la comprobación de la versión de contraseña.

## Sesiones revocables implementadas

El motor `packages/backend/src/services/account-session.service.ts` crea sesiones
con expiración absoluta (30 días) y refresh opacos de un solo uso. Login,
registro, renovación y logout están conectados en `auth.routes.ts`; los access
JWT de comensal y restaurante incluyen `sid` y vencen en 15 minutos. Toda ruta que
use `authenticate`/`tryAuthenticate` verifica en servidor que la sesión siga viva,
que la cuenta exista, que el rol actual coincida y que no esté `INACTIVE`. Un
fallo de base de datos devuelve `503`, nunca un cierre de sesión.

Las escrituras de contraseña (cambio autenticado y reset SMS) bloquean por
usuario y revocan sesiones y refresh en la misma transacción. Registro crea
usuario, perfil y sesión atómicamente. Los grants de recuperación conservan su
validación específica y el repartidor mantiene su modelo de sesión independiente.
Los tokens legacy sin `sid` se rechazan, por decisión explícita: exigen un nuevo
inicio de sesión.

**Límites conocidos:** la revocación HTTP es inmediata para peticiones nuevas,
pero una petición ya autorizada puede terminar; no existe bloqueo transaccional
de operaciones en curso. La revalidación Socket.IO es periódica (30 s) y su
ventana puede alargarse si la base de datos no responde. El historial de refresh
se conserva hasta la expiración de la sesión; no hay limpieza programada del
historial. Una respuesta de refresh perdida tras la rotación obliga a iniciar
sesión de nuevo. No se probó en dispositivos ni con varias instancias del
backend; el adaptador Redis propaga eventos, pero la revocación no es instantánea
entre instancias.

### Socket.IO

El handshake valida JWT, cuenta, rol, alcance comercial y sesión. Cada 30 s se
revalida la sesión y se programa el vencimiento del access token; antes de
desconectar se emite `auth:session` con `reason: "expired" | "revoked"`. El
cliente renueva y reconecta explícitamente ante `expired`, y cierra la sesión
ante `revoked`; el evento no tiene entrega garantizada. Los usuarios `SUSPENDED`
siguen admitidos y un fallo transitorio de base de datos no se interpreta como
logout.

### Almacenamiento de credenciales

El cliente guarda access y refresh tokens en `localStorage`, y existe un JWT en
IndexedDB para push. Esto aumenta el impacto de una inyección JavaScript, pero
esta auditoría **no demuestra un XSS explotable**. Evaluar cookies HttpOnly,
Secure y SameSite junto con CSRF, push, aplicaciones nativas y migración de
sesiones; no asumir que cambiar almacenamiento resuelve todo el riesgo.

### Datos del carrito y cuentas

El carrito se guarda por identidad en `sadel-cart-storage-v2.<dueño>`: un espacio
para el visitante y uno por cuenta. Al iniciar sesión con productos en ambos se
muestra un diálogo que obliga a elegir uno; nunca se combinan. Elegir el del
visitante lo traslada a la cuenta y elimina la copia de visitante; elegir el de
la cuenta descarta el del visitante. Al cerrar sesión se restaura el carrito de
visitante y el de la cuenta queda guardado, sin quedar visible para el siguiente
visitante del dispositivo. El carrito legado `sadel-cart-storage` tiene dueño
ambiguo: no se lee ni se borra. Las respuestas tardías del pago con tarjeta solo
vacían el carrito exacto que inició el cobro y de la misma cuenta.

**Límite:** la elección se pregunta cuando ambas copias existen en este
dispositivo; tras recargar, se vuelve a detectar el carrito de visitante.
El carrito no se sincroniza entre dispositivos: la copia de la cuenta es local a
este navegador. Falta prueba visual en navegador y en dispositivo compartido.

La eliminación de cuenta sigue sin implementación integral identificada y
requiere una política de retención aprobada y tratamiento de proveedores.

## Otros puntos por verificar

- Comprobar en entorno de ensayo las cabeceras reales de HTML, API, proxy y CDN;
  CSP y CORS declaradas en código no demuestran la configuración final.
- Validar destinos de enlaces sociales y de actualización en frontend y backend.
- Revisar el uso y retención de datos personales en logs fuera del contexto
  modificado, incluyendo logs históricos y consultas.
- Verificar logout y baja de suscripciones push sin red y con cambio de usuario.
- Revisar recuperación por correo: se detectó una posible incompatibilidad de
  grants; confirmar si dicho canal está habilitado antes de cambiar su política.
- Completar trazado de autorización y propiedad en rutas y servicios restantes,
  pruebas con base aislada y pruebas de dispositivos. Las rutas revisadas no
  demuestran que el resto esté libre de problemas.

## Dependencias: revisión local del 10 de diciembre de 2026

Se ejecutó `npm audit --omit=dev` sobre el lockfile del monorepo. Antes de
actualizar, npm reportó 28 avisos: 3 críticos, 15 altos y 10 moderados.
Una actualización compatible del lockfile y dependencias locales llevó Next.js
de 16.3.4 a 16.5.1, Firebase de 13.4.0 a 13.5.0 y sharp de 0.35.4 a 0.35.6.
El primer informe tras la actualización reportó 20 avisos: 0 críticos,
10 altos y 10 moderados.
Son alertas del árbol de dependencias, no pruebas de explotación en WingsLab.

Una segunda actualización compatible de dependencias transitivas y la
actualización de Nodemailer a 10.6.6 dejaron 14 avisos: 0 críticos, 4 altos y
10 moderados. Posteriormente se actualizó Zod a 4.6.7, se adaptaron los tipos
y los valores por defecto de paginación, y se actualizaron los clientes
Socket.IO a 4.8.4. El informe actual reporta 13 avisos: 0 críticos, 3 altos y
10 moderados. Los tres altos son la cadena del cliente Socket.IO
(`socket.io-client`, `engine.io-client` y `ws`): `engine.io-client` aún fija
`ws` a una versión afectada. No se consiguió aplicar de forma reproducible un
override limitado en el lockfile existente; no se debe presentar como resuelto.
La conexión WebSocket sintética entre cliente y servidor actualizado pasó localmente.
El transporte JSON sintético de Nodemailer pasó en memoria, sin enviar correo;
la compatibilidad con el proveedor SMTP real no se ha verificado.

Tras actualizar pasaron TypeScript de los tres proyectos, 622 pruebas
herméticas backend, 285 de comensal, 93 de restaurante y 15 pruebas adicionales
de perfiles, iconos y service workers. La actualización local se hizo con
`--ignore-scripts`; no se hizo un build de distribución ni una verificación
completa de binarios nativos. No se reconstruyeron imágenes ni se desplegó:
las dependencias de imágenes o entornos existentes no se consideran actualizadas
hasta un procedimiento de instalación y despliegue autorizado y verificado.
El backend local de desarrollo se reinició posteriormente con montajes de
Zod 4.6.7, Nodemailer 10.6.6 y ws 8.23.2 desde el host, y se recompiló mediante
el flujo local documentado, sin reconstruir imágenes. Los contenedores web
locales conservan sus versiones de Next.js y otras dependencias de imagen; no
debe interpretarse esta sincronización parcial como una actualización de esas
imágenes ni de producción.

En una comprobación HTTP local, `/` del comensal devolvió 200 y una CSP de
desarrollo que permite `unsafe-inline` y `unsafe-eval`; la respuesta local
no demuestra las cabeceras que recibirá el usuario mediante HTTPS. El menú
local de la API devolvió 200 con CSP, HSTS, `nosniff`, `SAMEORIGIN` y
`Referrer-Policy: no-referrer`. Se deben comprobar las cabeceras reales del
proxy y CDN en el entorno de ensayo antes de publicar. El directorio público
del comensal ocupa aproximadamente 2 MB en disco; esto no equivale al tamaño
transferido ni a una medición de rendimiento en móvil.

## Verificación de esta fase

- Suite hermética completa del backend: **612 pruebas en 90 suites**, todas
  aprobadas, incluidos `account-session.unit.test.ts`,
  `middleware/account-session-auth.unit.test.ts`
  y `socket-auth.unit.test.ts`.
- Concurrencia real en PostgreSQL desechable
  (`scripts/wingslab-test-account-session-postgres.sh`): **7 de 7** casos
  (rotate/logout en ambos órdenes, rotaciones simultáneas, reset/creación,
  rollback y aislamiento entre sesiones). Contenedor sin volúmenes ni
  credenciales de la aplicación.
- Ciclo HTTP real en PostgreSQL desechable y migrado desde cero
  (`scripts/wingslab-test-account-session-http-postgres.sh`): login de comensal
  y restaurante, `/auth/perfil`, refresh de un solo uso, rechazo de
  reutilización, logout revocatorio, tokens legacy sin `sid` y validación de
  cuerpos. **3 de 3** pruebas. La cadena de migraciones incluye
  `20261215000000_account_sessions_prepare` y
  `20261215000001_account_sessions_grants`. La prueba verifica explícitamente
  los permisos SELECT, INSERT y UPDATE del rol de aplicación; los handlers
  se ejecutan como dueño de la base desechable.
- Cliente del comensal: **243 pruebas en 34 suites**, incluidas
  `account-session-remote.test.ts`, `session-refresh.test.ts`,
  `cart-owner.test.ts` y `cartStore.owner.test.ts` (logout remoto, carreras
  entre pestañas, reconexión de socket, carrito separado y conflicto explícito).
- Panel del restaurante: **93 pruebas** aprobadas.
- TypeScript de backend, comensal y restaurante: correcto.
- Backend de desarrollo recompilado con el flujo local documentado.

Quedan pendientes pruebas integradas de navegador y herramientas de
accesibilidad, pruebas en dispositivos, medición del retraso real de revocación
con varias instancias y la limpieza programada del historial de refresh. La
migración `20261215000000_account_sessions_prepare` y la migración de permisos
`20261215000001_account_sessions_grants` se aplicaron manualmente a la base
local de desarrollo durante la sesión anterior, sin autorización explícita;
no se aplicaron a producción. No se autoriza despliegue ni
publicación con base en este informe.

Posteriormente, con autorización expresa para la base local, se aplicó
transaccionalmente `20261216000000_push_binding_generation` y se verificaron
las dos columnas y los permisos del rol de aplicación. No se aplicaron las
migraciones preparatorias de recuperación de refresh ni de fencing push.
