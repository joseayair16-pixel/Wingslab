# Inicio rápido de WingsLab

Esta guía reemplaza las instrucciones heredadas de SaDeL que anteriormente
estaban en este archivo. No uses `npm run dev`, `docker:up`, `.env.example`,
migraciones manuales ni los puertos antiguos de SaDeL.

## Requisitos

- macOS con Docker Desktop activo y el contexto `desktop-linux`.
- Node.js y npm instalados.
- Configuración local de WingsLab preparada conforme a
  [`AGENTS.md`](AGENTS.md) y
  [`docs/DESARROLLO_WEB_LOCAL.md`](docs/DESARROLLO_WEB_LOCAL.md).

## Iniciar

Desde la raíz del repositorio:

```sh
bash scripts/wingslab-dev.sh all start
```

El comando levanta backend, restaurante y comensal, además de las dependencias
locales requeridas si están detenidas.

| Servicio | URL |
| --- | --- |
| Backend | http://localhost:3101 |
| Restaurante | http://localhost:3102 |
| Comensal | http://localhost:3103 |

Para compilar el backend tras cambios:

```sh
bash scripts/wingslab-dev.sh backend compile
```

Para logs, por ejemplo:

```sh
bash scripts/wingslab-dev.sh customer logs
```

## Documentación vigente

- [`AGENTS.md`](AGENTS.md): reglas y flujo local.
- [`docs/README.md`](docs/README.md): índice y estado de la documentación.
- [`docs/DESARROLLO_WEB_LOCAL.md`](docs/DESARROLLO_WEB_LOCAL.md): desarrollo y
  resolución de problemas.
- [`docs/E2E_MANUAL_RUNBOOK.md`](docs/E2E_MANUAL_RUNBOOK.md): validación manual.
- [`docs/VALIDACION_PREPRODUCCION.md`](docs/VALIDACION_PREPRODUCCION.md):
  criterios de salida a preproducción.

No crees pedidos reales ni envíes notificaciones de prueba sin autorización.
No cambies a producción, reconstruyas imágenes ni edites `runtime.env` como
parte de tareas ordinarias de desarrollo.
