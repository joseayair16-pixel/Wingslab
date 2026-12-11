# Arquitectura de WingsLab — mapa del repositorio

Este documento describe los límites principales del código actual; no es un
diagrama exhaustivo de todos los flujos de negocio. Para operación local,
consulta [`DESARROLLO_WEB_LOCAL.md`](DESARROLLO_WEB_LOCAL.md). Los registros
históricos de fases están identificados en [`README.md`](README.md).

## Componentes

```text
Navegador
  ├── Comensal (3103) ─┐
  └── Restaurante (3102) ─┼── Backend Fastify (3101)
                          │      ├── PostgreSQL / Prisma
                          │      └── Redis
                          └── Socket.IO / recursos externos configurados
```

- `packages/web-customer`: aplicación Next.js del comensal.
- `packages/web-restaurant`: aplicación Next.js del restaurante.
- `packages/backend`: API Fastify, autenticación, reglas de negocio y acceso a
  datos.
- `packages/shared`: contratos y utilidades compartidas.
- `infrastructure/runtime/`: definición de runtime y redes locales aisladas.
- `config/wingslab.cjs`: políticas de entorno/configuración.
- `scripts/wingslab-dev.sh`: flujo de desarrollo local soportado.

## Datos y comunicación

- PostgreSQL es la persistencia principal y Prisma define el esquema.
- Redis se utiliza para estado compartido, límites y coordinación; no sustituye
  a la base de datos como registro durable del negocio.
- El backend es el límite de confianza: valida payloads, tokens, roles y
  permisos. El frontend no debe considerarse autoridad de acceso.
- La comunicación en tiempo real se implementa con Socket.IO además de HTTP.
- Las integraciones externas (por ejemplo, Firebase, mapas y pagos) requieren
  configuración propia y deben probarse solo en el entorno autorizado.

## Seguridad y operación

El runtime local aísla los servicios mediante redes Docker y configuración
explícita. Los archivos `*.local.json`, secretos de runtime, keystores y datos
locales están fuera de git. No deben exponerse ni copiarse a imágenes o logs.

La topología local no equivale a producción. No publicar ni inferir una
arquitectura de producción a partir de este esquema; consulta primero los
criterios de [`VALIDACION_PREPRODUCCION.md`](VALIDACION_PREPRODUCCION.md).

## Componentes heredados

El repositorio conserva `infrastructure/docker/`, `apps/*-android` y
documentos de SaDeL. No son el camino de desarrollo web vigente salvo que una
tarea autorice expresamente trabajar en ellos. Android está bloqueado mientras
no tenga identidad de aplicación, proyecto Firebase y firma independientes.
