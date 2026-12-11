# API de cuenta de reparto: laboratorio sintético local

Las rutas `/wingslab/driver/delivery` permanecen cerradas salvo en el
laboratorio sintético explícito: `accountDeliverySecurityInterlockSatisfied()`
exige `WINGSLAB_DRIVER_DELIVERY_LAB=1`, entorno local, perfil container, runtime
autorizado y los tres flags QR. El flujo público consulta siempre los reclamos
bajo el lock compartido, incluso con el flag bearer apagado o tras reiniciar. Si
falta la tabla o falla la BD, falla cerrado; no existe fallback legacy. Por
tanto, en instalaciones sin la migración el QR público queda temporalmente
indisponible: desplegar primero la migración de forma coordinada. Ningún flag
aplica migraciones. El orden, condiciones de rollback y verificaciones aisladas
se detallan en `../../../../docs/DESPLIEGUE_SEGURO_RECLAMOS_QR.md`.

Esto no protege binarios antiguos que sigan sirviendo tráfico o se reinstalen
en un rollback: no conocen este interlock. Antes de habilitar reclamos en un
entorno persistente hay que retirarlos de todas las instancias y prohibir el
rollback a dichas versiones, además de verificar las carreras en PostgreSQL
aislado y los demás escritores. El laboratorio local no es una autorización de
producción.

Fuera del laboratorio, las rutas solo se habilitarán al registrar el servidor si
`WINGSLAB_DRIVER_DELIVERY_API_ENABLED=1`,
`WINGSLAB_QR_CLAIM_BEARER_PROTECTION=1` y
`WINGSLAB_QR_CLAIM_MIGRATION_ENABLED=1`. Cada solicitud autenticada exige también
una entrada finalizada y no revertida para `20261202000000_qr_delivery_claim` en
`_prisma_migrations`. Una tabla ausente o error de BD no activa un fallback.
Estas variables no aplican migraciones.

La sesión debe tener rol DRIVER y scope exacto `wingslab-driver-account`. Los
servicios validan el usuario, restaurante, titular y estado actuales en BD; el
listado devuelve solo identificadores, y el detalle vuelve a validar bajo lock.
La entrega recibe el PIN del cliente cuando corresponda, pero nunca lo devuelve.
Las acciones emiten los mismos eventos y push que el flujo público solo tras un
cambio confirmado.

Además de las pruebas herméticas, `driver-delivery-login.postgres.test.ts`
ejercita login por teléfono/contraseña, JWT emitido por la API, middleware global,
PostgreSQL y Redis dedicados. El interlock se sustituye solo dentro de Jest y las
notificaciones son simuladas. Las pruebas de concurrencia también usan PostgreSQL
desechable; no sustituyen una barrera externa contra binarios/escritores antiguos
en un runtime persistente. No se probó el umbral del rate limit ni el login
integrado con una instancia local compartida.

Antes de habilitar en un entorno persistente, revisar
`../services/qr-delivery-claim.LIMITS.md`, incluidos escritores rivales,
revocación, desactivación, cancelación, emergencia y rollback. Los sockets y push
se emiten después del commit, sin outbox: un fallo de proceso puede perderlos.
Cámara y GPS físicos requieren validación manual.
