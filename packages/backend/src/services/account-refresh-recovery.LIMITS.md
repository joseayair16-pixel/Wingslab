# Recuperación de refresh de cuentas: preparación parcial

La ruta acepta opcionalmente `operation`: 32 bytes aleatorios codificados como
base64url canónico sin padding. Es un secreto, no un identificador público:
debe guardarse de forma durable junto con la operación pendiente, no registrarse
en logs ni enviarse a terceros. Repetir el mismo par refresh/operation durante
24 horas puede recuperar el mismo sucesor siempre que siga vigente la sesión y
el sucesor no haya sido consumido. Otra operación no puede recuperar ese
sucesor. La posesión del refresh vigente por sí sola sigue permitiendo rotarlo:
este protocolo no protege contra el robo de un refresh todavía vigente.

`WINGSLAB_REFRESH_RECOVERY_KEY` debe contener exactamente 32 bytes aleatorios
codificados en base64url canónico sin padding. Es independiente de otras claves,
debe mantenerse secreta, compartirse entre todas las instancias y conservarse
estable. No hay keyring ni rotación automática: cambiarla impide recuperar las
operaciones anteriores; una versión nueva requiere un keyring y despliegue
coordinado. Nunca incluirla en logs ni en el repositorio. Sin clave, las
peticiones con operation fallan con 503; las antiguas no dependen de ella.
En el lanzador local, la clave independiente se proporciona mediante
`backend.refreshRecoveryKey` en la configuración local autorizada; el lanzador
la transmite solo al backend. No imprimir ni versionar esa configuración.

Antes de usar operation debe aplicarse la migración aditiva
`20261216000000_account_refresh_recovery` mediante un despliegue autorizado.
La rotación legacy no utiliza las columnas nuevas. El servidor almacena el hash
de la operación y deriva el sucesor con HMAC-SHA-384, sujeto al secreto de
servidor, refresh anterior y operación; no almacena el sucesor en claro. El
plazo de recuperación no amplía la expiración de la sesión. No se incluye aún
una limpieza activa de metadatos vencidos.

**No activar aún:** el cliente no implementa coordinación durable en IndexedDB.
Tampoco se han resuelto atómicamente las escrituras de sesión en localStorage
frente a login/logout en otras pestañas. Los clientes antiguos compitiendo con
los nuevos pueden consumir el refresh sin una operación recuperable. Una
respuesta perdida con clientes antiguos continúa siendo irrecuperable.
La compatibilidad sin Web Locks y el despliegue mixto no están garantizados.
