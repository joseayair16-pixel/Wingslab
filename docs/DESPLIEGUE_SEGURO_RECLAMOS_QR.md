# Despliegue seguro del esquema de reclamos QR

## Estado y alcance

Plan de despliegue, **no autorización para ejecutarlo**. No activa cuentas de
reparto ni aplica migraciones. La API de cuenta solo se habilita en el
laboratorio sintético local; este plan no la activa.
El backend preparado exige `QrDeliveryClaim` incluso con el flag bearer apagado:
sin tabla o ante un error de BD, el QR público falla cerrado. Por ello **no
desplegar ese backend antes de confirmar la migración**.

La migración `20261202000000_qr_delivery_claim` agrega una tabla, índices y
claves foráneas; no cambia el formato de tokens ni modifica pedidos existentes.
Esto permite mantener el backend anterior mientras se prepara el esquema, pero
no garantiza ausencia de interrupciones: PostgreSQL toma bloqueos DDL sobre las
tablas referenciadas. Ensayar con un esquema y carga representativos, medir
esperas y tener un plan de abortar la operación antes de programarla. No afirmar
disponibilidad continua sin esa evidencia.

## Orden y puntos de control

1. Mantener cerradas las rutas de cuenta y prohibir cualquier escritor de
   `QrDeliveryClaim`, incluidos scripts y otros despliegues. Inventariar todos
   los backends, trabajadores y conexiones que sirven QR y sus versiones;
   confirmar que todos comparten la base y el esquema esperados. Ensayar el plan
   en una base aislada. No cambiar flags para realizar esta transición.
2. Con el backend anterior todavía atendiendo, aplicar la migración mediante el
   proceso de cambios autorizado, solo después de revisar respaldo, bloqueos y
   dependencias. No la ejecuta este documento. Esperar commit y verificar en la
   **base y esquema efectivos de cada instancia**, sin imprimir registros de
   pedidos ni tokens: migración finalizada y no revertida en
   `_prisma_migrations`, tabla e índice presentes, claves foráneas íntegras y
   permisos efectivos de lectura de la tabla para la identidad del backend.
   Ante cualquier discrepancia o error, detener el despliegue del backend nuevo.
3. Verificar en el entorno aislado que el backend anterior funciona con el
   esquema ampliado y que el nuevo funciona con tickets sintéticos sin reclamar.
   Durante el despliegue real, usar señales operativas y comprobaciones aprobadas
   que no creen pedidos ni envíen notificaciones. No consultar ni registrar QR
   reales para probar. Que el esquema exista no habilita reclamos.
4. Desplegar el backend nuevo gradualmente solo tras el punto 2. Comprobar
   disponibilidad y errores; si una instancia apunta a otra base, esquema o
   réplica sin el DDL, retirarla del tráfico. No permitir reclamos durante la
   coexistencia: los binarios anteriores no comprueban su titularidad.
5. Antes de considerar siquiera activar reclamos en un cambio posterior,
   retirar y drenar **todas** las versiones antiguas, impedir su regreso en
   balanceador y herramientas de despliegue, verificar cada instancia y
   escritor, completar las pruebas de concurrencia PostgreSQL y revisar
   `packages/backend/src/services/qr-delivery-claim.LIMITS.md`. El interlock
   debe permanecer cerrado hasta una revisión separada de esos requisitos.

## Rollback

- Antes de que exista o pueda existir cualquier reclamo, volver al binario
  anterior puede ser compatible con la tabla aditiva **solo si** se ha
  demostrado que ningún escritor puede crear reclamos durante toda la
  coexistencia y el rollback. Conservar la migración y los datos; no revertir
  el esquema como parte del rollback de aplicación.
- Una vez permitidos reclamos, o si hay incertidumbre sobre su existencia o
  sobre escritores, **nunca dirigir tráfico a un binario anterior sin
  protección**. Un flag apagado no protege ese binario. Retirar tráfico y
  restaurar un binario revisado que consulte siempre la tabla; si la tabla o
  BD no está disponible, mantener el QR cerrado. No borrar reclamos ni revertir
  la migración para recuperar disponibilidad.
- El control debe existir fuera del binario antiguo (política de despliegue y
  enrutamiento verificable). Esta implementación no puede impedir que un
  operador arranque manualmente una versión anterior con acceso directo a BD.
  Sin ese control no se cumple el requisito de rollback seguro y no se pueden
  habilitar reclamos.

## Por qué no hay fallback previo a migración

La ausencia de tabla, un error de permisos o una conexión a otra base no prueba
que nunca hubo reclamos. Un marcador que solo exista en la misma tabla o se
controle mediante el mismo flag tampoco sobrevive a su borrado, restauración o
rollback. Una consulta previa seguida de una lectura legacy además tendría una
carrera con una migración o un claim concurrente. Un fallback seguro requeriría
un marcador monotónico independiente, durable y consultado sin fallo, más una
transición y exclusión mutua que obliguen a **todos** los binarios y escritores;
no existe ese contrato aquí. Por tanto, mantener el backend anterior sin
claims hasta completar la migración es la vía de compatibilidad; el backend
nuevo sin tabla falla cerrado.

## Verificación sin datos reales

- Ejecutar las pruebas herméticas HTTP
  `npx jest --config jest.hermetic.config.cjs --runInBand src/routes/public-delivery-protection.unit.test.ts src/routes/driver-delivery-account-closed.unit.test.ts`
  desde `packages/backend`. Cubren flag encendido/apagado, reclamos, fallos y
  rutas de cuenta cerradas; los mocks no demuestran bloqueos reales.
- Para PostgreSQL, preparar por separado una instancia aislada en loopback,
  vacía y ya migrada, con usuario y base `qr_claim_test`, conforme a
  `packages/backend/src/services/qr-delivery-claim.postgres.test.ts`. Solo con
  autorización para ese entorno, proporcionar la URL **sin imprimirla** y
  `QR_CLAIM_TEST_ENABLE=1` al proceso de pruebas, y ejecutar desde
  `packages/backend`:
  `npx jest --config jest.qr-postgres.config.cjs --runInBand`. La suite crea
  exclusivamente datos sintéticos y limpia sus propios IDs; no prepara esquema
  ni ejecuta migraciones. No usar una base de WingsLab aunque esté vacía.
- En bases aisladas separadas, reproducir la secuencia completa: backend anterior
  con esquema previo; aplicar la migración de prueba por el proceso autorizado
  mientras sigue atendiendo; verificar el esquema y permisos; probar tickets
  sintéticos con ambos binarios; pasar al nuevo; simular reinicio con el flag
  apagado tras insertar un claim sintético y verificar rechazo de GET y de las
  cuatro acciones. Repetir con tabla ausente, permisos revocados y error de
  conexión: ninguna respuesta debe contener datos del pedido ni haber mutaciones.
  La prueba de tabla ausente debe usar una base aislada diferente, no borrar una
  tabla de un entorno compartido.
- Ejercitar carreras claim/lectura y claim/acción en ambos órdenes de lock,
  rollback de transacción y los demás escritores listados en LIMITS. Probar por
  separado que el enrutador/política bloquea efectivamente el retorno de binarios
  antiguos después de habilitar claims. Si no hay entorno o evidencia, registrar
  la prueba como pendiente, no como aprobada.
