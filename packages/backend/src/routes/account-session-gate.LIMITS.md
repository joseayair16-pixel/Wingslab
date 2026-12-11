# Barrera preparatoria para sesiones de cuentas

`account-session-gate.ts` es un diseño aislado, sin conexión a rutas ni lectura
de configuración. Por defecto devuelve `disabled`; cualquier solicitud de
activación o valor inesperado devuelve `blocked`. No existe un estado habilitado:
cambiar una variable de entorno no puede activar la tabla no migrada. El flujo
legacy actual queda intacto. No se incorpora un endpoint de logout nuevo.

La integración futura debe evaluar la barrera una vez al arrancar: `disabled`
conserva todas las rutas legacy; `blocked` debe impedir el arranque, sin caer
silenciosamente al flujo legacy. Solo después de completar y revisar las
dependencias siguientes se debe agregar explícitamente un estado habilitado y
conectar conjuntamente login de cliente/restaurante, registro, refresh y logout.
Nunca registrar refresh ni contraseñas.

Antes de abrir la barrera: migración aplicada y verificada en el entorno
correspondiente; creación atómica de usuario, perfil y sesión en registro;
bloqueo común y revocación transaccional en todos los escritores de contraseña;
retención del historial de refresh hasta vencer la sesión; validación de sesión
e identidad actual en todos los caminos HTTP y Socket.IO; coordinación con
clientes y tratamiento explícito de credenciales legacy. Son imprescindibles
pruebas herméticas y de concurrencia/rollback en PostgreSQL aislado, además de
propagación entre instancias. Ver `docs/CONTRATO_SESIONES_CUENTAS_PENDIENTE.md`
y `../services/account-session.LIMITS.md`.

El gate no demuestra ni proporciona revocación, no comprueba preparación de base
de datos y no sustituye esas integraciones. Cualquier activación parcial sería
insegura; un error de base de datos en el contrato futuro debe devolver 503, no
confundirse con credenciales inválidas.
