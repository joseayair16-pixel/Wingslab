# Cliente aislado de reparto por cuenta

`driver-delivery-account.ts` está conectado al panel aislado de cuenta para
consultar, reclamar y realizar acciones; no habilita rutas del backend. Usa la URL API
configurada y una `DriverSession` existente en cada llamada. Envía
Bearer sin cookies, sin caché, sin referrer y sin seguir redirecciones. El servidor verifica firma, rol
`DRIVER`, scope `wingslab-driver-account`, vigencia y autorización; la sesión
en el navegador no es prueba de autorización. El cliente no guarda el QR, PIN,
sesión ni pedidos. No registrar argumentos, cuerpos ni cabeceras al integrarlo.

Rutas relativas a la base API:

| Operación | Método y ruta | Cuerpo / respuesta `data` |
| --- | --- | --- |
| Reclamar | POST `/wingslab/driver/delivery/claim` | `{token}` / `{orderId}` |
| Activos | GET `/wingslab/driver/delivery/orders` | `[{id}]`, sin filtro de fecha |
| Detalle | GET `/wingslab/driver/delivery/orders/:id` | datos autorizados del pedido, sin PIN |
| Iniciar / llegar | POST `/wingslab/driver/delivery/orders/:id/start` o `/arrive` | `{}` / `{id,status,paymentStatus}` |
| Ubicación | POST `/wingslab/driver/delivery/orders/:id/location` | `{coords:[lat,lng]}` / resultado de acción |
| Entregar | POST `/wingslab/driver/delivery/orders/:id/deliver` | `{pin}` para pago no efectivo o `{cashReceived:true}` / resultado de acción |

`DriverDeliveryError` distingue sesión inválida (401), conflicto (409), red,
recurso o servicio no disponible (404/503), otros HTTP, respuesta inválida y
datos inválidos. Un 404 no distingue ruta bloqueada de pedido inaccesible. Una
respuesta perdida tras una acción puede ocultar un cambio confirmado: consultar
el estado antes de repetirla. No hay reintentos automáticos ni éxito optimista.

El panel consulta los detalles de todos los IDs; si falla uno, no presenta la
lista como completa. Ante 401 limpia la sesión anterior y vuelve al acceso.
No utiliza rutas públicas ni almacena QR o PIN. Tras una acción confirmada
vuelve a consultar el listado; no actualiza el estado de forma optimista.
Ante 409 o una respuesta de acción perdida, bloquea acciones hasta que se
consulte de nuevo; una entrega podría haberse confirmado aunque se pierda la
respuesta. No hay reintentos automáticos. El inicio y la llegada ya registrados
son idempotentes en el servidor; la entrega y la ubicación no deben considerarse
idempotentes. El reclamo con respuesta perdida también es ambiguo.

La vista compartida conserva el seguimiento GPS existente durante repartos en
tránsito, con permiso del navegador y pausa en segundo plano. Sus ubicaciones
se envían por ID mediante la API autenticada; no se guardan localmente. Para
entregar se exige la llegada registrada y el PIN del cliente o la confirmación
explícita del efectivo.

El contrato de cuenta no ofrece quitar una asignación, dejar en lugar seguro ni
liberar por ausencia. Esas operaciones no usan el flujo público como fallback;
no existen en la interfaz de cuenta. Tampoco hay historial de entregas
completadas ni hora de reclamo en el listado, por lo que esas métricas no se
inventan.

**Pendiente:** pruebas visuales, de permisos y de cámara en navegador y pruebas
integradas una vez autorizado el despliegue. La API solo se habilita con el
laboratorio sintético local (`--synthetic-driver-lab`); estas pruebas simuladas
no validan concurrencia ni despliegue.

## Adaptación pendiente: `claimVersion`

El contrato anterior mantiene la compatibilidad con el backend operativo actual.
El código fuente nuevo del backend, aún sin compilar, requiere un cambio
incompatible: ver `packages/backend/src/services/driver-claim-version.LIMITS.md`.
Reaplicar únicamente junto con ese backend en un entorno aislado, antes de un
despliegue coordinado; no habilitar liberación de asignaciones por este cambio.

- Validar y conservar el UUID `claimVersion` en lista y detalle; rechazar una
  lectura si las versiones observadas no coinciden.
- Enviar la versión de la vista observada en `start`, `arrive`, `location` y
  `deliver`, incluyendo confirmaciones abiertas y callbacks GPS. No sustituir
  silenciosamente la versión de operaciones pendientes o antiguas.
- Ante 409 invalidar la vista, bloquear acciones y detener GPS y reintentos
  hasta una nueva lectura y decisión explícita; manejar respuestas tardías y
  carreras con consultas, acciones y otras pestañas.
- Cubrir lista, detalle, cuerpos, versiones inválidas, ABA, 409, GPS, modales,
  persistencia y service worker; probar también navegador, móvil y concurrencia
  real en el laboratorio sintético, sin pedidos ni notificaciones reales.

El cliente actual sigue usando el contrato anterior: no envía `claimVersion`.
Por tanto, las cuatro acciones reciben 400 contra el backend nuevo; no se debe
desplegar ese backend con este cliente sin coordinación.

## Liberación bloqueada: falta negociación fiable de versión

`GET /wingslab/driver/delivery/release-capability` solo anuncia `enabled` para
liberación. No declara de forma explícita y versionada que las cuatro acciones
validen `claimVersion` bajo lock. Tampoco basta encontrar un UUID en una lectura:
eso no demuestra el contrato de las mutaciones. Por ello este cliente no consulta
esa capacidad ni muestra o ejecuta liberación, incluso si el servidor la anuncia.
No se usa el endpoint público ni se infiere soporte por versión de servidor.

Para implementar la interfaz hace falta una capacidad independiente y afirmativa
del contrato completo de versión, compatible con backend antiguo y cerrada ante
ausencia, error o respuesta inválida. Después deben adaptarse las cuatro acciones
y sus callbacks pendientes como se describe arriba. Solo con ambas capacidades
afirmativas y una versión observada válida puede ofrecerse la confirmación
accesible de liberación; ante conflicto o resultado incierto hay que bloquear,
detener GPS y refrescar sin reintentar la mutación. La capacidad no autoriza por
sí misma ni elimina los límites de aislamiento del backend.
