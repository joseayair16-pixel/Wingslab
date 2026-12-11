# Revalidación de sesiones Socket.IO

El handshake verifica JWT, usuario, alcance comercial y siempre
`verifyAccountSession(sid, sub)` para comensal/restaurante. Los JWT legacy sin
`sid` se rechazan: exigen un nuevo inicio de sesión. Un fallo de base de datos
rechaza el handshake con `AUTH_VALIDATION_ERROR`, no como sesión revocada.

Se consulta cada 30 segundos después de finalizar la consulta anterior; en
condiciones normales la ventana de revocación es hasta 30 segundos más la
duración de la consulta y el retraso del event loop. Una consulta bloqueada o
una caída de BD puede alargarla sin límite: las conexiones abiertas se conservan
y se reintenta tras los errores, sin atribuirlos a logout. No es revocación
instantánea ni un bloqueo transaccional de las emisiones.

El vencimiento JWT tiene temporizador independiente de la BD. Antes de cerrar el
servidor emite `auth:session` con `{ reason: 'expired' | 'revoked' }`.
El cliente debe renovar y reconectar explícitamente ante `expired`: Socket.IO
no reconecta automáticamente tras `io server disconnect`. El evento no tiene
entrega garantizada; un cierre inesperado tampoco demuestra logout. Los usuarios
SUSPENDED siguen admitidos; INACTIVE, eliminación, cambio de rol, pérdida de
alcance o sesión inválida provocan cierre en la siguiente comprobación.

Con el adaptador Redis, una revocación tarda como máximo la ventana anterior en
cada instancia; el evento `auth:session` no se difunde por sí mismo entre nodos.
