# API de WingsLab

Esta página es una orientación breve. La referencia contractual completa de
rutas, payloads y permisos debe mantenerse junto a las rutas y esquemas del
backend en `packages/backend/src/`; este documento no sustituye esa fuente.

## Desarrollo local

- Base URL del backend: `http://localhost:3101`
- Comensal: `http://localhost:3103`
- Restaurante: `http://localhost:3102`

El flujo local recomendado se inicia con:

```sh
bash scripts/wingslab-dev.sh all start
```

## Contratos y autenticación

- Las rutas HTTP se registran desde `packages/backend/src/routes/`.
- Los contratos de entrada se validan en el backend; consulta las rutas y
  pruebas asociadas antes de integrar un cliente.
- Las rutas protegidas usan tokens de acceso según el contrato de cada endpoint.
- Salud básica del backend: `GET /health`.
- Los endpoints de autenticación y sus errores públicos están definidos en
  `packages/backend/src/routes/auth.routes.ts`.

No se deben copiar tokens, datos personales ni credenciales a ejemplos,
capturas o logs. Esta aplicación local no es un entorno para probar operaciones
reales de pago, pedidos o notificaciones sin autorización.

## Fuente de verdad

Para cambios de API, revisa conjuntamente:

1. La ruta en `packages/backend/src/routes/`.
2. El servicio o política asociado en `packages/backend/src/`.
3. Las pruebas HTTP/integración correspondientes.
4. El cliente web que consume la ruta.

Las URLs `localhost:3001` y `api.sadel.app` que aparecían en versiones
anteriores de este documento eran del proyecto heredado y ya no aplican.
