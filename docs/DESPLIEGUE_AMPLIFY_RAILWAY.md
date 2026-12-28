# Guía de despliegue: AWS Amplify Basic + Railway Hobby

**Preparado; no ejecutado.** Esta guía no crea cuentas/servicios, despliega,
ejecuta migraciones, siembra datos ni habilita pagos/notificaciones. Primero
se debe completar staging; producción usa servicios, UUID y secretos separados.

## Arquitectura

- Dos apps Next.js SSR en AWS Amplify Basic:
  - Comensal: `packages/web-customer`
  - Restaurante: `packages/web-restaurant`
- En Railway Hobby, para cada entorno: servicio API, PostgreSQL y Redis en el
  mismo proyecto/región. El API expone HTTPS/WSS; Postgres y Redis solo usan
  sus hostnames privados `*.railway.internal`.
- Socket.IO conecta navegador → API Railway directamente por WSS, con JWT en
  `auth.token`. CORS acepta solo los dos orígenes web declarados.
- Cloudinary sigue guardando imágenes; Firebase mantiene autenticación; Mercado
  Pago solo acepta TEST en staging; Google Maps conserva su endpoint runtime.
- `railway.json` compila el monorepo, configura el arranque, reinicios y el
  health check `/health`. La configuración no aplica migraciones al desplegar.

## Servicios que debes crear al recibir autorización

### Staging (primero)

1. **AWS Amplify app Comensal**, conectado al repositorio Git y rama de staging,
   con raíz `packages/web-customer`.
2. **AWS Amplify app Restaurante**, conectado a la misma rama, con raíz
   `packages/web-restaurant`. Ambas usan el `amplify.yml` del repositorio.
3. **Un proyecto Railway Hobby** en una sola región.
4. Dentro del proyecto Railway:
   - Un servicio PostgreSQL vacío y dedicado a WingsLab staging.
   - Un servicio Redis dedicado, con persistencia activada y volumen `/data`
     si la plantilla permite configurar Redis AOF.
   - Un servicio temporal `wingslab-ops-staging` desde este repositorio, sin dominio.

No reutilices bases existentes ni compartas un Redis con otras apps. No habilites
TCP público para el uso normal de Postgres/Redis.

### Producción

Solo después de aceptar staging: crear dos apps Amplify/ramas/dominios de
producción y otro juego separado de API, PostgreSQL y Redis. No apuntar producción
a los datos, UUID, secretos ni credenciales de staging.

## Dominios

Reserva tres hostnames HTTPS, sin rutas:

- `https://<comensal-staging>` — Comensal y las rutas PWA de reparto.
- `https://<restaurante-staging>` — panel del Restaurante.
- `https://<api-staging>` — API y Socket.IO.

Añade los dos dominios web en Amplify y el dominio API en Railway; completa el
DNS que cada proveedor indique y espera a que los certificados queden activos.
Después usa `wss://<api-staging>` para Socket.IO. No uses URLs de preview de
Amplify como URL canónica. La CSP del frontend incluye esos orígenes y los
proveedores de terceros que ya utiliza WingsLab.

## Variables del servicio backend Railway

Configúralas en **Variables** del servicio API. Marca secretos como sensibles;
no las guardes en archivos del repositorio ni reutilices los secretos locales.

### Perfil y red

| Variable | Valor |
| --- | --- |
| `WINGSLAB_DEPLOYMENT_TARGET` | `railway` |
| `WINGSLAB_PROFILE` | `railway` |
| `WINGSLAB_ENVIRONMENT` | `staging` |
| `WINGSLAB_INSTANCE_ID` | UUID v4 nuevo, compartido solo por el Postgres y Redis de este entorno |
| `PORT` | Railway lo inyecta; no fijarlo manualmente |
| `WINGSLAB_CUSTOMER_WEB_URL` | Origen HTTPS canónico de Comensal |
| `WINGSLAB_RESTAURANT_PANEL_URL` | Origen HTTPS del panel |
| `WINGSLAB_DRIVER_APP_URL` | Origen HTTPS de la PWA de reparto; en producción usa el host del API para aislarla de la PWA del comensal |
| `WINGSLAB_CORS_ORIGINS` | Los dos orígenes exactos, separados por coma, sin `*` |
| `WINGSLAB_EXTERNAL_SERVICES_ENABLED` | Omitir o `false` en el primer arranque; `true` solo tras aprobación explícita en staging |
| `WINGSLAB_EXTERNAL_SERVICES_CONFIRM` | `staging` solo junto con el opt-in anterior |

### PostgreSQL, Redis y claves

| Variable | Valor |
| --- | --- |
| `WINGSLAB_DATABASE_URL` | URL completa con el usuario runtime limitado, contraseña nueva y hostname privado Postgres |
| `WINGSLAB_DATABASE_POOL_SIZE` | Opcional; por defecto `5`, rango `1`–`10`. Es el máximo por instancia API; no aumentarlo al escalar réplicas sin revisar el límite total de Postgres |
| `WINGSLAB_REDIS_URL` | URL completa con credenciales y hostname privado Redis |
| `WINGSLAB_JWT_SECRET` | Secreto nuevo aleatorio, mínimo 32 caracteres |
| `WINGSLAB_DATABASE_ENCRYPTION_KEY` | Clave aleatoria distinta del JWT, mínimo 32 caracteres |
| `WINGSLAB_DATABASE_ENCRYPTION_KEYS` | Opcional; claves históricas de cifrado, solo si se necesitan para datos cifrados previos |

El servicio temporal de operaciones staging necesita además:

| Variable temporal | Valor |
| --- | --- |
| `WINGSLAB_IDENTITY_DATABASE_URL` | URL privada de administrador de la base staging vacía |
| `WINGSLAB_APP_DB_PASSWORD` | La contraseña runtime sin URL-encoding, igual a la de `WINGSLAB_DATABASE_URL` |

Formatos de conexión:

```text
postgresql://wingslab_runtime:<contraseña-URL-encoded>@<host>.railway.internal:5432/<base>
redis://default:<contraseña-URL-encoded>@<host>.railway.internal:6379/0
```

Se admite `rediss://` para Redis y `?sslmode=require` para Postgres. El código
rechaza hostnames públicos, loopback, puertos distintos, credenciales cortas y
parámetros de URL inesperados. No pegues las URLs en logs o tickets.

### Proveedores existentes

| Variable | Valor |
| --- | --- |
| `WINGSLAB_STORAGE_PROVIDER` | `cloudinary` |
| `CLOUDINARY_CLOUD_NAME` | Cloud name actual |
| `CLOUDINARY_API_KEY` | API key actual |
| `CLOUDINARY_API_SECRET` | API secret actual |
| `CLOUDINARY_PUBLIC_FOLDER` | Opcional; por defecto `wingslab/public` |
| `CLOUDINARY_PRIVATE_FOLDER` | Opcional; por defecto `wingslab/private` |
| `WINGSLAB_FIREBASE_AUTH_PROJECT_ID` | ID de proyecto Firebase |
| `WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL` | Email de la cuenta de servicio Firebase Admin |
| `WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY` | PEM privado Firebase Admin; puede guardarse con `\n` escapados |

Cloudinary y el juego completo de credenciales Firebase Admin son obligatorios
en el perfil Railway. Las credenciales Firebase Admin van solo en Railway;
las credenciales web públicas Firebase y Google Maps se configuran en Amplify.

### Solo si se autoriza una prueba de pagos

| Variable | Valor |
| --- | --- |
| `WINGSLAB_MP_SANDBOX_ACCESS_TOKEN` | Token de prueba (`TEST-`) o de una cuenta vendedora `test_user` verificada (`APP_USR-`) |
| `WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET` | Secreto de webhook de prueba |
| `WINGSLAB_MP_PUBLIC_KEY` | Clave pública de la misma aplicación de prueba |
| `WINGSLAB_MP_SANDBOX_PLATFORM_ID` | Opcional, ID de plataforma sandbox |
| `WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM` | `production` únicamente en el servicio Railway de producción |

En Railway staging solo se aceptan credenciales `TEST-` completas. En producción,
un `APP_USR-` solo se acepta con la confirmación exacta
`WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM=production` y el arranque verifica contra
Mercado Pago que la cuenta tenga la etiqueta `test_user`; unas credenciales reales
del restaurante hacen fallar el arranque. Las variables de pago de prueba deben
configurarse completas o se rechazan. Los cobros reales no se habilitan con este
perfil.

La app de Comensal obtiene la disponibilidad y la clave pública desde
`GET /checkout/config`, que solo las expone cuando las compuertas privadas del
backend están activas. Por eso no hace falta copiar la clave pública ni la bandera
de sandbox a Amplify para habilitar las pruebas.

### Mensajería (apagada por defecto)

Email, SMS y FCM no se activan solo por tener secretos cargados. **No configures
este bloque para el primer arranque.** Web Push tiene una autorización separada
para que pueda funcionar en producción sin habilitar los otros proveedores:

| Variable | Valor |
| --- | --- |
| `WINGSLAB_EXTERNAL_SERVICES_ENABLED` | `true` |
| `WINGSLAB_EXTERNAL_SERVICES_CONFIRM` | `staging` |
| `WINGSLAB_SMS_360NRS_USER` / `WINGSLAB_SMS_360NRS_PASSWORD` | Credenciales 360NRS, ambas o ninguna |
| `WINGSLAB_SMS_360NRS_FROM` | Remitente autorizado, opcional |
| `WINGSLAB_SMTP_HOST` / `WINGSLAB_SMTP_USER` / `WINGSLAB_SMTP_PASSWORD` | Credenciales SMTP, todas juntas |
| `WINGSLAB_SMTP_PORT` / `WINGSLAB_SMTP_FROM` | Puerto y remitente, opcionales |
| `WINGSLAB_RESEND_API_KEY` / `WINGSLAB_RESEND_FROM` | Credenciales Resend, ambas juntas |
| `WINGSLAB_WEB_PUSH_ENABLED` | `true` |
| `WINGSLAB_WEB_PUSH_PUBLIC_KEY` / `WINGSLAB_WEB_PUSH_PRIVATE_KEY` / `WINGSLAB_WEB_PUSH_CONTACT` | Par VAPID completo y contacto `mailto:` |
| `WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM` | `production` únicamente en el servicio Railway de producción; omitir en staging |

El gate externo sigue rechazando `production`. Web Push solo se habilita en
producción cuando coinciden el perfil Railway, el entorno Railway real
`RAILWAY_ENVIRONMENT_NAME=production`, el opt-in
`WINGSLAB_WEB_PUSH_ENABLED=true`, la confirmación exacta
`WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM=production` y el par/contacto VAPID
completo. La habilitación específica de Push no requiere cambiar
`WINGSLAB_ENVIRONMENT` ni abre los demás gates del runtime. El opt-in de staging
no habilita producción y viceversa. Variables VAPID cargadas sin
`WINGSLAB_WEB_PUSH_ENABLED=true` hacen fallar el arranque, para evitar que
secretos cargados por accidente habiliten funciones.

Las claves VAPID deben ser un par único estable y compartido por todas las
réplicas y builds que atienden el mismo dominio; no se deben regenerar en cada
despliegue. Los navegadores suscritos a una clave pública distinta deben
registrarse de nuevo desde el dispositivo.

### Rutas QR y reparto propio (cerradas por defecto)

No actives esta función durante el primer arranque. Solo tras revisar y autorizar
por separado el flujo de reparto en staging, configura en Railway:

| Variable | Valor |
| --- | --- |
| `WINGSLAB_DRIVER_DELIVERY_ENABLED` | `true` |
| `WINGSLAB_DRIVER_DELIVERY_CONFIRM` | `staging` |

El backend activa entonces los guards de API, bearer QR y migración; producción
rechaza el opt-in. Antes de habilitarlo, confirma manualmente que las migraciones
de reparto ya están aplicadas en esa base. Esto no habilita funciones en
Amplify ni cambia la protección del entorno local.

## Variables de cada app Amplify

Configura en **cada app**, para su entorno/branch:

| Variable | Valor |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Origen HTTPS de la API Railway |
| `NEXT_PUBLIC_SOCKET_URL` | Origen WSS de la API Railway |
| `NEXT_PUBLIC_CUSTOMER_URL` | Origen canónico HTTPS de Comensal |
| `NEXT_PUBLIC_SITE_URL` | Origen HTTPS de la app actual |
| `WINGSLAB_ENVIRONMENT` | `staging` o `production`, correspondiente a la branch |
| `NEXT_PUBLIC_MP_PUBLIC_KEY` | Opcional para el diagnóstico local; el checkout usa `GET /checkout/config` |
| `NEXT_PUBLIC_WINGSLAB_MP_SANDBOX` | Opcional para el diagnóstico local; las compuertas de cobro viven en el backend |
| `WINGSLAB_FIREBASE_WEB_API_KEY` | Firebase Web API key |
| `WINGSLAB_FIREBASE_WEB_AUTH_DOMAIN` | Firebase `authDomain` |
| `WINGSLAB_FIREBASE_WEB_PROJECT_ID` | ID de proyecto |
| `WINGSLAB_FIREBASE_WEB_APP_ID` | ID de app web |
| `WINGSLAB_GOOGLE_MAPS_ENABLED` | `true` si se activa Maps |
| `WINGSLAB_GOOGLE_MAPS_API_KEY` | Clave Maps restringida por HTTP referrer a ambos dominios web |

El registro Web Push en la sesión V2 usa la tabla `PushRegistrationFence`.
Aplica y verifica primero la migración
`20261217000000_push_registration_fence`; despliega el backend y espera a que
esté estable; después reconstruye/despliega Amplify con
`NEXT_PUBLIC_RESTAURANT_SESSION_V2=true`. No habilites V2 con un backend anterior
ni sin la tabla.

No copies Firebase Admin, claves privadas, contraseñas de proveedores ni tokens
de Mercado Pago a Amplify. La clave pública de Mercado Pago se configura solo en
el backend (`WINGSLAB_MP_PUBLIC_KEY`) y se entrega al navegador únicamente desde
`GET /checkout/config` cuando las compuertas de cobro están activas.
Para habilitar las acciones externas de la UI en staging, añade también
`WINGSLAB_EXTERNAL_SERVICES_ENABLED=true` y
`WINGSLAB_EXTERNAL_SERVICES_CONFIRM=staging` en Amplify y Railway. Sin ambos
gates, la UI y la API mantienen las integraciones externas desactivadas. No se
permite activar el gate en producción.

## Bootstrap de staging (manual, después de autorizar y crear los servicios)

1. Genera un UUID v4 y contraseñas nuevas para Postgres y Redis. Configura las
   variables de Railway y comprueba que las URLs usan hostnames privados.
2. En el servicio temporal `wingslab-ops-staging`, configura las variables
   privadas necesarias para build/operación, `WINGSLAB_IDENTITY_DATABASE_URL`
   y `WINGSLAB_APP_DB_PASSWORD`. Sobrescribe el inicio con
   `node scripts/wingslab-railway-ops-server.cjs` y añade temporalmente
   `WINGSLAB_OPS_ONLY_CONFIRM=staging`. El servicio solo devuelve un health
   básico y 404 en las demás rutas; no le añadas dominio. Entra mediante
   `railway ssh`.
3. Ejecuta `WINGSLAB_POSTGRES_BOOTSTRAP_CONFIRM=staging npm run
   railway:postgres-bootstrap`. Exige una base realmente vacía, conexión privada
   y usuario administrador con `CREATEROLE`; crea el rol runtime, marcador de
   identidad y permisos de migración. No crea tablas de negocio. El SQL
   equivalente para revisión manual está en
   [`infrastructure/railway/bootstrap-postgres.sql`](../infrastructure/railway/bootstrap-postgres.sql).
4. Inicializa el marcador Redis solo si la base seleccionada está vacía. El
   script staging-only `npm run railway:redis-bootstrap` exige
   `WINGSLAB_REDIS_BOOTSTRAP_CONFIRM=staging`, verifica el hostname privado y
   se niega a adoptar claves preexistentes.
5. Haz un backup/snapshot antes de cada migración. En una ejecución manual,
   establece temporalmente `WINGSLAB_MIGRATION_CONFIRM=staging` y ejecuta
   `npm run railway:migrate`. El script verifica la identidad Postgres y Redis
   antes de correr `prisma migrate deploy`. No forma parte del build ni del
   arranque.
6. Prepara cuentas y restaurante ficticios para probar la UI con
   `WINGSLAB_SEED_CONFIRM=staging` y una clave temporal
   `WINGSLAB_SEED_PASSWORD` de 20+ caracteres; ejecuta
   `npm run railway:seed`. El seeder no admite producción y **no crea pedidos
   en staging por defecto**. Para habilitar sus fixtures de pedidos sintéticos
   requiere además `WINGSLAB_SEED_ORDERS=true` y
   `WINGSLAB_SEED_ORDERS_CONFIRM=staging`; no lo uses para crear pedidos reales.
   Retira las variables temporales después.
7. Elimina el servicio temporal de operaciones y sus secretos admin. Crea ahora
   `wingslab-api-staging` desde el mismo repo, con las variables runtime pero
   **sin** las variables administrativas/de confirmación. Arranca la API con
   `npm run railway:start`. Railway consulta `/health`, que devuelve 200
   solo cuando Postgres y Redis responden; durante fallos devuelve 503. La API
   requiere que la identidad Postgres, la identidad Redis y el restaurante
   configurado sean válidos.

Postgres debe conservar volumen y backups automáticos con retención acordada.
Redis debe usar volumen/persistencia AOF y estar aislado por entorno; el
marcador de identidad no sustituye backups. No se ejecuta ninguna migración ni
siembra automáticamente al reiniciar.

## Límites de seguridad vigentes

- **Jobs comerciales de Railway producción (opt-in por lista):** para habilitar
  las tareas necesarias del ciclo comercial configura:

  | Variable | Valor |
  | --- | --- |
  | `WINGSLAB_PRODUCTION_JOBS` | `orderTimeout,orderReviewTimeout,restaurantHours,pickupReady,ownDeliveryTimeout,driverPickupAlert,stuckOrder,customerPickupReminder,customerArrivalReminder,overduePreparation,scheduledDeliveryReminder,orderRing` |
  | `WINGSLAB_PRODUCTION_JOBS_CONFIRM` | `production` |

  Requiere además el perfil ya documentado del servicio API: `WINGSLAB_DEPLOYMENT_TARGET=railway`,
  `WINGSLAB_PROFILE=railway` y `WINGSLAB_ENVIRONMENT=production`. La autorización
  interna del runtime se deriva de la configuración Railway validada.
  El grupo cubre vencimientos y revisión de pedidos, horarios del restaurante,
  preparación/recogida/reparto y sus recordatorios/alarmas para cliente y
  repartidor.
  La lista es exacta, sin duplicados y solo acepta esos jobs. Si ambas variables
  se omiten, no arranca ningún job de esta lista. Si se configura una sola o la
  confirmación no coincide exactamente, el backend falla al arrancar. No copies
  estas variables a local ni staging. El `enableJobs` global no habilita trabajos.
  Una vez desplegada y con estas variables presentes, las tareas sí modificarán
  pedidos reales y emitirán eventos internos según corresponda; configurarlas
  requiere aprobación operativa y esquema/datos listos. Esta implementación y
  sus pruebas unitarias no las ejecutan.
- **Vencimiento de revisión en Railway producción con perfil staging:** los
  servicios que conservan `WINGSLAB_ENVIRONMENT=staging` para mantener activos
  los gates de reparto QR pueden habilitar únicamente el vencimiento de cinco
  minutos con `WINGSLAB_ORDER_REVIEW_TIMEOUT_ENABLED=true`. Solo surte efecto
  con `WINGSLAB_DEPLOYMENT_TARGET=railway`, `WINGSLAB_PROFILE=railway`,
  `WINGSLAB_RUNTIME_AUTHORIZED=railway` y `RAILWAY_ENVIRONMENT_NAME=production`;
  no reemplaza la lista comercial ni enciende otros jobs.
- La lista excluye `cleanupPushSubscriptions` (sondas externas), `cleanupOrphanMedia`
  (borrado en Cloudinary) y `notificationRetry` (puede reproducir notificaciones
  externas). Esos trabajos requieren una autorización y configuración separadas.
  El barrido de checkout/pagos también es independiente y no se activa con esta
  lista; no habilitarlo sin aprobar el proveedor y sus credenciales de producción.
- En Railway staging los reintentos de Web Push mantienen su opt-in staging.
  La autorización de Web Push en producción no habilita el job de reintentos ni
  otros proveedores; las notificaciones transaccionales realizan su envío
  inmediato y las colas externas siguen apagadas. El entorno local conserva sus
  autorizaciones actuales.
- Prisma conserva sus verificaciones de identidad y aplica un pool máximo
  explícito de 5 conexiones por proceso (configurable dentro del rango validado).
- La caché Redis nueva cubre solo el contenido editorial público del menú:
  una clave pequeña, TTL de 15 s, coalescing de lecturas simultáneas por proceso
  e invalidación después de guardar. Audiencia y ventanas horarias se filtran
  en cada petición. Catálogo, precios, inventario, disponibilidad, envío y
  pedidos no se cachean.
- En producción se omiten logs rutinarios de inicio/respuesta exitosa HTTP;
  se conservan 4xx/5xx y todos los logs de dominio, seguridad y auditoría.

- No se aceptan CORS wildcard; Fastify y Socket.IO comparten la lista exacta
  Comensal/Restaurante y mantienen `credentials: true`.
- Los procesos locales continúan bajo el launcher, la allowlist y las
  verificaciones actuales; el perfil `railway` requiere opt-in explícito.
- Email, SMS y FCM requieren el gate staging explícito y sus credenciales.
  Web Push también requiere su opt-in VAPID completo; ninguno se habilita por
  defecto y producción los rechaza en este perfil.
- No se inicia checkout real, no se envían notificaciones desde este trabajo y
  no se cargan datos de producción.
- El health check es de disponibilidad básica, no una autorización para
  invitar usuarios.

## Costos y cuentas

Amplify Basic y Railway Hobby dependen de cuotas, región, transferencia,
almacenamiento y uso; el objetivo de US$5–10/mes no está garantizado. Antes de
crear recursos, activa MFA, alertas y límites de gasto disponibles, revisa el
precio de Railway Hobby y confirma el tope mensual. No se ha contratado ni
creado ningún servicio.
