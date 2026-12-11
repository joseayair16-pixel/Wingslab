# Activación local de reasignación y liberación

La opción `--local-driver-writers-controlled` es una declaración explícita del
operador, no una detección automática de aislamiento. Usa la base y servicios
configurados para el backend local compartido; no crea una base desechable ni
bloquea redes, proveedores externos, otros procesos, SQL directo o binarios
antiguos. La autorización de red existente no demuestra control de escritores.

Antes de usarla, identificar la base y esquema efectivos sin mostrar credenciales,
respaldar y revisar todas las migraciones pendientes; inventariar y detener o
controlar todos los escritores, jobs, instancias y posibles rollbacks antiguos.
Revisar `packages/backend/src/services/delivery-release.LIMITS.md` y
`delivery-race-review.LIMITS.md`. Sin evidencia suficiente, no activarla.
Las migraciones pueden tomar bloqueos y modificar datos; `migrate deploy`
aplica todas las pendientes, no solamente las de reparto. No usar reset ni
`db push`. La disponibilidad del ledger no prueba integridad del esquema.

Una vez completadas esas comprobaciones y migraciones por el operador:

```sh
bash scripts/wingslab-dev.sh backend compile
bash scripts/wingslab-dev.sh backend start --local-driver-writers-controlled
```

`compile` puede reiniciar inmediatamente el backend de desarrollo ya activo;
el segundo comando recrea su contenedor y puede iniciar servicios compartidos.
No ejecutar antes de preparar la base. La opción habilita los flags de cuenta,
reasignación y liberación, y declara control de escritores; no lo verifica.
La ruta release admite `NODE_ENV=production` únicamente mediante el opt-in
local, además de los interlocks y readiness existentes. Para volver a cerrar
las capacidades, iniciar `bash scripts/wingslab-dev.sh backend start --standard`,
tras evaluar las consecuencias para reclamos existentes: no volver a
un binario antiguo que ignore claims o la barrera account-only.
