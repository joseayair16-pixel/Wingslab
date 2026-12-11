# Resumen del proyecto

WingsLab es un monorepo de aplicaciones web y servicios para la operación de
pedidos de restaurantes. El proyecto conserva código, configuraciones y
documentación de una etapa anterior llamada SaDeL; esos materiales no deben
tomarse automáticamente como descripción del sistema vigente.

## Estado actual

- Desarrollo local web mediante `bash scripts/wingslab-dev.sh`.
- Backend: Fastify + TypeScript.
- Persistencia: PostgreSQL mediante Prisma; Redis para estado compartido y
  coordinación.
- Frontends activos en el flujo documentado: comensal y restaurante, ambos con
  Next.js.
- Entorno y runtime local: `infrastructure/runtime/` y `config/wingslab.cjs`.
- Las aplicaciones Android se conservan, pero su build está bloqueado hasta
  definir identidades, Firebase y firma independientes.

## Puertos locales

| Servicio | Puerto |
| --- | ---: |
| Backend | 3101 |
| Restaurante | 3102 |
| Comensal | 3103 |

## Comandos recomendados

```sh
bash scripts/wingslab-dev.sh all start
bash scripts/wingslab-dev.sh backend compile
```

El flujo soportado y las restricciones se describen en [`AGENTS.md`](AGENTS.md)
y [`docs/DESARROLLO_WEB_LOCAL.md`](docs/DESARROLLO_WEB_LOCAL.md). Para conocer
qué documentos siguen vigentes, consulta [`docs/README.md`](docs/README.md).

Este archivo es un resumen de orientación, no una especificación de
arquitectura, un runbook de producción ni una autorización para desplegar.
