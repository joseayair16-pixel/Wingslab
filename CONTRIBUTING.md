# Contribuir a WingsLab

Gracias por contribuir. Antes de editar, lee [`AGENTS.md`](AGENTS.md), que
define el flujo local y las restricciones del repositorio.

## Flujo de trabajo

1. Confirma el alcance y revisa `git status`; puede haber cambios locales ajenos
   a tu tarea.
2. Trabaja únicamente en los paquetes necesarios y conserva el estilo existente.
3. Ejecuta las pruebas y comprobaciones pertinentes al cambio.
4. Revisa el diff, `git diff --check` y las rutas/documentos afectados.
5. Resume qué cambió, qué se validó y qué quedó pendiente.

No hagas commit, push, despliegues ni limpieza de imágenes salvo solicitud
explícita. No ejecutes comandos destructivos sobre datos, volúmenes, backups o
artefactos locales sin autorización.

## Desarrollo local

El comando soportado para iniciar los servicios web y sus dependencias es:

```sh
bash scripts/wingslab-dev.sh all start
```

Para backend, sigue además las instrucciones en
[`docs/DESARROLLO_WEB_LOCAL.md`](docs/DESARROLLO_WEB_LOCAL.md).

## Seguridad y datos

- No imprimas credenciales ni el contenido de `config/wingslab.local.json`.
- No agregues secretos, tokens, datos personales o dumps a git.
- No crees pedidos reales ni envíes notificaciones de prueba sin autorización.
- No cambies a producción, reconstruyas imágenes ni edites `runtime.env` para
  un cambio de código ordinario.
- Trata archivos ignorados y no versionados como posible trabajo local del
  usuario; inspecciónalos antes de modificar o quitar.

## Pruebas

Elige pruebas proporcionales al cambio y reporta cualquier suite que no se haya
podido ejecutar. Los flujos que requieran servicios, cuentas, dispositivos o
proveedores reales deben realizarse únicamente con autorización y en el entorno
apropiado.
