# Sesiones de cuenta HTTP: contrato implementado y límites

Login, registro y refresh emiten access JWT con `sid` (15 minutos) y refresh
opaco de un solo uso. Registro crea usuario, perfil y sesión en una transacción.
Refresh rota una sola vez; logout acepta un refresh anterior de la misma familia
y es idempotente. La pérdida de respuesta de refresh requiere iniciar sesión de
nuevo. El cierre sin conexión no confirma la revocación y el cliente conserva la
sesión local. Las contraseñas cambiadas o restablecidas invalidan todas las
familias y refresh legacy bajo el bloqueo de usuario.

Los access de comensal/restaurante sin `sid` ya no se aceptan. Un error al
consultar sesión devuelve 503 y no debe interpretarse como cierre de sesión.
SUSPENDED mantiene las restricciones específicas de cada operación. Los grants
solo se aceptan en sus endpoints; repartidor usa su autenticación independiente.
`single-restaurant` y notificaciones delegan en `authenticate`, por lo que la
verificación de sesión también aplica ahí.

Requiere la migración `20261215000000_account_sessions_prepare`. Sin ella la
autenticación de cuentas falla cerrada con 503. Antes de desplegar hay que
aplicarla con el procedimiento aprobado en todas las instancias y verificar el
cierre entre nodos. El historial de refresh se conserva hasta la expiración de
la sesión y todavía no tiene limpieza programada. Una respuesta de refresh
perdida tras la rotación obliga a iniciar sesión de nuevo.

La consulta de identidad, autorización de negocio y firma del access se preparan
dentro de la transacción de rotación: si fallan antes del commit, se revierte el
consumo. Esto no resuelve desconexiones ni resultados ambiguos del commit. No se
permite una ventana de gracia basada solo en el refresh anterior: un atacante
que lo haya copiado también podría recuperar la credencial sucesora. La
recuperación segura requeriría un protocolo de cliente con prueba independiente
de posesión y tratamiento explícito de concurrencia y claves; no está implementado.
