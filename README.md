# WingsLab

WingsLab es una plataforma local-first para pedidos y operación de restaurante,
con aplicaciones web para comensales y restaurantes, una API backend y servicios
auxiliares para persistencia y tiempo real.

> Este repositorio conserva documentación y artefactos históricos de SaDeL.
> Para instrucciones vigentes, empieza por [`AGENTS.md`](AGENTS.md) y
> [`docs/README.md`](docs/README.md). No uses guías antiguas de despliegue,
> Docker o configuración como si describieran el entorno actual.

## Desarrollo local

Requisitos: macOS, Docker Desktop con el contexto `desktop-linux`, Node.js y npm.

```sh
bash scripts/wingslab-dev.sh all start
```

Servicios web/API:

| Servicio | URL local |
| --- | --- |
| Backend | http://localhost:3101 |
| Restaurante | http://localhost:3102 |
| Comensal | http://localhost:3103 |

Para cambios de backend:

```sh
bash scripts/wingslab-dev.sh backend compile
```

Consulta [`docs/DESARROLLO_WEB_LOCAL.md`](docs/DESARROLLO_WEB_LOCAL.md) para
detalles del ciclo de desarrollo. No ejecutes comandos de producción, limpiezas
de imágenes, migraciones manuales o flujos que generen pedidos/notificaciones
reales sin autorización explícita.

## Componentes principales

- `packages/backend`: API Fastify, Prisma, PostgreSQL y Redis.
- `packages/web-customer`: aplicación web para comensales.
- `packages/web-restaurant`: panel web para restaurantes.
- `packages/shared`: código compartido entre paquetes.
- `infrastructure/runtime`: runtime local/aislado basado en Docker Compose.
- `scripts/wingslab-dev.sh`: entrada recomendada para desarrollo local.

Las aplicaciones Android y algunas carpetas auxiliares se conservan como
material heredado o trabajo pendiente; no forman parte del flujo web local
descrito arriba.

## Configuración y seguridad

La configuración local vive en archivos ignorados por git. Usa los ejemplos
aprobados y las instrucciones del protocolo; nunca copies secretos a `.env`,
documentación, capturas o commits. No publiques credenciales ni el contenido de
`config/wingslab.local.json`.

## Validación

Las pruebas herméticas del backend pueden ejecutarse con:

```sh
cd packages/backend
WINGSLAB_MODE=test NODE_ENV=test ../../node_modules/.bin/jest \
  --config jest.hermetic.config.cjs --runInBand
```

Consulta [`docs/VALIDACION_PREPRODUCCION.md`](docs/VALIDACION_PREPRODUCCION.md)
antes de considerar cualquier lanzamiento. La validación local no autoriza ni
sustituye una publicación.
