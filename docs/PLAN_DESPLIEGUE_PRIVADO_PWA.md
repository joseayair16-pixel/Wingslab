# Plan de despliegue privado de WingsLab como PWA

**Estado: propuesta. No autoriza crear cuentas/servicios, contratar recursos, compilar artefactos ni desplegar.**

> **Actualización:** la arquitectura VPS de ~US$24/mes de este borrador queda
> sustituida como opción preferida por Amplify Basic + Railway Hobby. Ver
> [`DESPLIEGUE_AMPLIFY_RAILWAY.md`](DESPLIEGUE_AMPLIFY_RAILWAY.md) para la
> preparación vigente y su bloqueo técnico pendiente. No ejecutar este plan
> antiguo sin una decisión nueva.

## Objetivo y límites

Publicar una versión piloto instalable únicamente para personas autorizadas, manteniendo las tres aplicaciones web actuales (comensal, restaurante y repartidor), el backend compartido, PostgreSQL, Redis y el relay edge. No crear apps nativas, no migrar frameworks, no dividir el backend y no cambiar el flujo comercial. No incluye apertura pública al público general.

La restricción privada aplica al acceso web y API. Si se requiere recibir webhooks públicos de pagos u otros terceros, será una decisión separada: no abrirlos como efecto colateral de este piloto. No habilitar cargos ni notificaciones reales como prueba de despliegue.

## Arquitectura objetivo de menor costo

- Un VPS Linux de inicio, con recursos dimensionados para los contenedores y margen operativo; objetivo de presupuesto **~US$24/mes** para una referencia de 4 GB/2 vCPU. Es un único nodo y, por tanto, un punto único de fallo.
- Ejecutar con el compose/runtime actual y conservar la separación lógica de contenedores y redes: frontend comensal, frontend restaurante, backend, PostgreSQL, Redis y edge. Mantener Postgres/Redis sin puertos públicos.
- Mantener el edge relay como transporte fijo interno. Sus listeners no hablan TLS: enlazarlos solo a loopback del host, nunca a `0.0.0.0` ni directamente a una IP pública.
- Añadir únicamente una **capa de ingreso HTTPS privada** para los orígenes web y API, protegida por VPN corporativa o control de acceso privado ya aprobado. Debe terminar TLS antes de llegar al edge y enrutar solo los hosts autorizados a los puertos loopback. Certificados por DNS-01 o por el proveedor privado; no hacer público el origen para obtenerlos.
- No exponer PostgreSQL, Redis, puertos administrativos, dashboards del proveedor ni el puerto directo del backend. Firewall de host: denegar entrada por defecto; permitir solo el transporte cifrado del mecanismo privado elegido y administración desde una lista restringida.
- La aplicación sigue siendo PWA de navegador; distribución por enlace de instalación privado en Chrome/Android y Safari/iOS. No usar Play Store, App Store ni APK en esta etapa.

### Punto de decisión previo a contratar

Confirmar qué acceso privado ya tiene la organización (VPN/SSO/zero-trust) y si incluye a todos los usuarios del piloto. Si no existe, elegir y aprobar un proveedor de acceso privado antes de aprovisionar. El plan no presupone un proveedor ni activa DNS. Los navegadores deben poder abrir HTTPS y descargar el shell PWA estando dentro de ese acceso.

## Secuencia propuesta

1. **Aprobación y límites del piloto:** autorizar proveedor/región, dominio, grupo de usuarios, presupuesto máximo mensual y ventana. Definir si el comensal participa; hasta entonces, mantener los tres orígenes bajo la misma barrera privada.
2. **Revisión del artefacto y esquema:** identificar commit/imagen inmutable, perfiles de compose y variables públicas de origen. Comparar migraciones pendientes con la base del entorno destino. No aplicar migraciones automáticamente; respaldar y seguir el proceso de despliegue aprobado. Para QR/reclamos, seguir además [`DESPLIEGUE_SEGURO_RECLAMOS_QR.md`](DESPLIEGUE_SEGURO_RECLAMOS_QR.md) y mantener cerradas funciones no autorizadas.
3. **Aprovisionamiento mínimo:** crear un VPS dentro del presupuesto ya aprobado, activar firewall y acceso administrativo restringido; configurar Docker y almacenamiento persistente. No cargar datos reales hasta que se verifiquen los backups y la restauración.
4. **Secretos y red:** provisionar secretos mediante un mecanismo fuera del repositorio, con permisos mínimos; no reutilizar el archivo local ni imprimir credenciales. Levantar primero base/cache/redes internas, luego backend y frontends con el perfil autorizado. Verificar que la app resuelve los hosts internos previstos y que solo el ingreso privado es alcanzable.
5. **HTTPS y orígenes PWA:** asignar hosts privados separados para comensal, restaurante y reparto, y un host API; configurar los `API_BASE_URL` de frontend para esos nombres HTTPS. Verificar `manifest`, `start_url`, `scope`, iconos y service workers ya existentes. No cachear API autenticada, respuestas privadas, tokens ni información personal.
6. **Datos y operación:** habilitar persistencia, backups cifrados fuera del VPS con retención acordada, alertas de espacio/CPU/memoria y prueba de restauración en entorno aislado. Mantener Postgres/Redis internos. Añadir un procedimiento de rollback que conserve esquema y datos; no borrar volúmenes al revertir.
7. **Acceso controlado:** invitar únicamente al grupo aprobado, activar MFA en el proveedor de acceso/administración y asignar roles existentes. Repartir solo los enlaces PWA privados; revocar usuarios desde el control de acceso. No copiar tokens ni datos de prueba a documentación.
8. **Aceptación mínima antes de invitar:** comprobar por HTTPS los tres shells y health del backend, que un usuario no autorizado no llega a ellos ni a API, que el service worker solo conserva activos públicos, que un usuario autorizado puede instalar la PWA y que las actualizaciones se propagan. Solo lecturas y cuentas de prueba ya autorizadas; ningún pedido, pago, envío push ni webhook real.
9. **Ventana piloto y revisión de costo:** observar errores, p95, reinicios, disco, conexiones PostgreSQL y latencia de cada origen desde el propio VPS y desde un cliente autorizado. El diagnóstico local encontró que el harness contaminaba latencias; no usar aquellas cifras como SLO. Revisar facturación estimada/real y capacidad antes de ampliar el grupo.

## Seguridad, disponibilidad y costo

- **Costo mínimo:** un VPS de referencia 4 GB/2 vCPU (~US$24/mes en AWS Lightsail según tarifa publicada consultada); añadir dominio si hace falta, almacenamiento de backups y el costo que aplique al acceso privado. No se requiere balanceador público ni CDN para un piloto restringido.
- **Trade-off explícito:** un nodo reduce costo pero no ofrece alta disponibilidad. El mantenimiento de OS, Docker, Postgres, Redis, TLS y restauración queda a cargo del equipo. Si la indisponibilidad de un VPS no es aceptable, aprobar redundancia y presupuesto aparte antes de contratar.
- No cambiar a base gestionada en esta fase si el objetivo es preservar el compose y bajar costo; evaluar ese cambio por separado cuando haya evidencia de operación o disponibilidad que lo requiera.
- Mantener límites de gasto/alertas en el proveedor y no habilitar servicios de pago opcionales sin aprobación explícita.

## Condiciones de salida del piloto

- Acceso HTTPS privado probado y usuarios no autorizados bloqueados.
- Backups y restauración demostrados; migraciones y rollback revisados.
- Tres PWA servidas desde orígenes aprobados, sin errores de manifest/service worker y sin caché de datos privados.
- Operación estable medida desde staging; la petición local de 63 s sigue sin causa retrospectiva demostrada y debe vigilarse con trazas/métricas del entorno destino.
- Revisión y aceptación explícita de costo mensual, limitación de un único nodo y cualquier integración pública que se necesite más adelante.

**No ejecutar el plan hasta recibir autorización explícita para el proveedor, el gasto y la ventana de despliegue.**
