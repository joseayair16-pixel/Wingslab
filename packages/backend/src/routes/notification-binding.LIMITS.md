# Generaciones de registros push

La migración `20261216000000_push_binding_generation` debe prepararse y
desplegarse antes del código del backend; no se aplica automáticamente. Cada
registro exitoso genera una nueva `bindingId`. Los borrados comparan el
identificador y la generación en la misma sentencia; las solicitudes antiguas
sin generación solo eliminan filas con generación NULL. Esto protege incluso
una reasociación a la misma cuenta.

Los clientes anteriores que no guarden la generación no pueden desvincular una
asociación creada por el backend actualizado. Es una degradación deliberada:
aceptar su borrado sin condición permitiría eliminar una asociación nueva. Se
necesita actualizar clientes y service workers, y vigilar registros huérfanos.
Una respuesta de registro perdida o un almacenamiento local inaccesible también
pueden impedir la desvinculación posterior; nunca habilitar un borrado sin
generación como alternativa.

El service worker del comensal conserva su última generación en IndexedDB y
comprueba la sesión antes de guardarla. Si el cierre concurre con la respuesta,
guarda la generación pendiente en IndexedDB antes de intentar la desvinculación;
la aplicación solicita el reintento al arrancar y al recuperar conexión. Esto
depende de que IndexedDB esté disponible y de que el worker vuelva a ejecutarse.
No cubre un registro aceptado cuya respuesta se pierde antes de conocer la
generación, ni una caída del worker antes de escribir la cola.

Los clientes actuales detectan respuestas tardías de otra sesión, intentan
revocar esa generación y solicitan reconciliar la identidad actual. Es una
mitigación, no una ordenación durable: un registro antiguo aún puede sobrescribir
otro en el backend antes de que llegue su respuesta; si se pierde esa respuesta,
no se puede revocar la generación desconocida. Un cliente anterior no ejecuta
siquiera esa mitigación.

Para una garantía completa se necesita un protocolo versionado y desplegado
coordinadamente: generación de operación durable antes de enviar, control
atómico de orden/identidad en backend (incluidos tombstones para impedir
resurrecciones) y adopción en ambas apps y workers. Durante la transición hay
que bloquear o aislar registros de clientes antiguos para dispositivos
protegidos; mantenerlos con el upsert incondicional actual es incompatible con
la garantía. No debe activarse un supuesto modo seguro antes de completar esa
coordinación. Tampoco cambia aquí la política de cierre remoto sin conexión.

## Primitiva preparatoria (no activa)

`push-registration-fence.service.ts` y la migración
`20261217000000_push_registration_fence` preparan un CAS transaccional por
identificador, con bloqueo y comprobación de sesión, revisión persistente,
tombstone y repetición idempotente de la última operación. El callback debe
mutar la asociación en la misma transacción, nunca hacer red. No hay endpoint
que lo use: las rutas actuales siguen siendo inseguras frente a registros
tardíos. No desplegarlo como solución completa.

Para conectarlo falta: un protocolo explícito para el traspaso de identidad que
persista `operationId` y revisión antes de la red y serialice pestañas/worker;
registrar, borrar y mantener tombstones dentro de esta transacción; integrar
ambas aplicaciones; y rechazar la ruta legacy para identificadores protegidos
con comprobación atómica en la misma transacción. La respuesta de conflicto
no autoriza por sí sola a una sesión antigua a adquirir una revisión nueva.
Las asociaciones antiguas deben permanecer intactas hasta una transición
explícita. Una actualización gradual sin bloquear registros legacy para los
identificadores protegidos no puede garantizar fencing.

## Preparación aislada para restaurante (no activa)

`restaurant-push-v2.service.ts` proporciona una API interna para FCM, no una
ruta HTTP. Comprueba la sesión y el rol persistidos bajo bloqueo mediante el
fence, y modifica la asociación dentro de la misma transacción. El `bindingId`
es el UUID de operación; el reintento idéntico no vuelve a mutar. El borrado
está limitado al dueño autenticado y deja tombstone. El llamador debe obtener
la identidad exclusivamente de una sesión autenticada; no acepta identidad
desde el cuerpo. No soporta Web Push.

`restaurant-push-v2-pending.ts` es solo un coordinador con adaptador inyectado,
no una implementación durable: requiere persistencia transaccional real y
exclusión mutua entre pestañas y workers, incluso durante el envío. Deben
persistirse operación y revisión antes de enviar, y guardar atómicamente la
revisión confirmada al retirar la operación. Un conflicto o cambio de sesión
no autoriza rebase ni se descarta. Resolver handover, pérdida de almacenamiento,
revocación sin conexión y recuperación de operaciones de sesiones anteriores
requiere diseño adicional; el coordinador no garantiza esas propiedades por sí
solo.

Antes de montar cualquier endpoint es imprescindible aplicar las migraciones
`20261216000000_push_binding_generation` y `20261217000000_push_registration_fence`
mediante despliegue coordinado; bloquear atómicamente **todas** las escrituras
y borrados legacy para recursos protegidos, incluidos `unpair` y clientes
antiguos; y diseñar autorización de traspaso que impida a una sesión obsoleta
adquirir una revisión nueva. La revisión de conflicto es información, no
autorización. Integrar cliente, autenticación, pruebas reales de concurrencia y
adopción de apps/workers antes de activar. Las rutas actuales siguen inseguras
frente a registros tardíos; esta preparación no protege recursos en producción.
