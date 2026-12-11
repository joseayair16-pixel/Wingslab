# Router preparatorio de sesiones de cuenta

No está registrado ni listo para producción. La factory recibe `rotateAccountSession`
y `revokeAccountSession` de `account-session.service.ts` y un firmador inyectado;
montado bajo `/auth` ofrece `POST /refresh` y `POST /logout`. No implementa login,
registro ni compatibilidad con refresh legacy o sesiones de repartidor.

El firmador debe cargar identidad, rol y estado actuales, emitir un JWT enlazado
al `id` de sesión (`sid`) y respetar las políticas existentes; no se proporciona
una implementación porque los consumidores actuales aún no verifican esa sesión.
La rotación ya se habrá confirmado antes de firmar: si falla el firmador o se
pierde la respuesta, el refresh anterior queda consumido y se requiere nuevo login.
Los fallos de servicio o firma responden 503 sin detalles; no se registran secretos
en este módulo. La configuración del servidor, proxies y observabilidad también
debe impedir registrar cuerpos o respuestas con credenciales. Exigir TLS, límites
de tamaño y frecuencia, y controles apropiados de origen antes de cualquier uso.

Logout acepta tokens históricos bien formados y es idempotente incluso si no
existen; depende de conservar su historial hasta expirar la familia. La limpieza
legacy, cambio/reset de contraseña, registro atómico, validación HTTP y sockets,
concurrencia y migración deben resolverse antes de activar, como se detalla en
`../services/account-session.LIMITS.md` y `docs/CONTRATO_SESIONES_CUENTAS_PENDIENTE.md`.
Las pruebas HTTP usan dependencias simuladas y no demuestran semántica PostgreSQL.
