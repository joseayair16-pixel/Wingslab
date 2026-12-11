# Documentación de WingsLab

Este índice distingue instrucciones operativas vigentes de registros
históricos. Los documentos antiguos se conservan para trazabilidad; que estén en
el repositorio no significa que sus comandos, topología o estado sigan siendo
válidos.

## Empieza aquí

1. [`../AGENTS.md`](../AGENTS.md) — reglas para agentes y flujo local por
   defecto.
2. [`../README.md`](../README.md) — visión general del repositorio.
3. [`DESARROLLO_WEB_LOCAL.md`](DESARROLLO_WEB_LOCAL.md) — iniciar y desarrollar
   con los servicios locales.

## Guías operativas vigentes

- [`DISTRIBUCION_MOVIL.md`](DISTRIBUCION_MOVIL.md) — decisión de canales
  (PWA, APK y tiendas) e identidad de las aplicaciones móviles.
- [`REPARTO_POR_QR.md`](REPARTO_POR_QR.md) — modelo sin cuentas y entrada de la
  PWA del repartidor.
- [`FIREBASE_SMS_SETUP.md`](FIREBASE_SMS_SETUP.md) — configuración de Firebase
  Phone Auth.
- [`OTP_PRODUCCION.md`](OTP_PRODUCCION.md) — controles de OTP y checklist de
  producción.
- [`GOOGLE_MAPS_SETUP.md`](GOOGLE_MAPS_SETUP.md) — configuración de Google Maps.
- [`MERCADO_PAGO_CHECKOUT_API.md`](MERCADO_PAGO_CHECKOUT_API.md) — integración
  de checkout.
- [`REPARTO_POR_QR.md`](REPARTO_POR_QR.md) — flujo de reparto por QR.
- [`DOCKER_IMAGE_HYGIENE.md`](DOCKER_IMAGE_HYGIENE.md) — higiene de imágenes.
- [`E2E_MANUAL_RUNBOOK.md`](E2E_MANUAL_RUNBOOK.md) — pruebas manuales.
- [`VALIDACION_PREPRODUCCION.md`](VALIDACION_PREPRODUCCION.md) — criterios
  previos a una publicación.
- [`API.md`](API.md) — mapa breve de la API; el contrato se mantiene junto al
  código y sus pruebas.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — mapa de componentes actuales.

Los procedimientos que dependen de Firebase, mapas, pagos, dispositivos o
servicios externos requieren configuración y autorización propias. La guía no
autoriza operaciones reales.

## Registros de implementación e historial

Estos documentos son evidencia o contexto de trabajos concretos, no runbooks
vigentes salvo que lo indiquen explícitamente:

- [`AISLAMIENTO_WINGSLAB.md`](AISLAMIENTO_WINGSLAB.md) — registro de fases de
  aislamiento. Sus estados y autorizaciones iniciales son históricos.
- [`FASE_2C_RUNTIME.md`](FASE_2C_RUNTIME.md),
  [`FASE_2D_BASE.md`](FASE_2D_BASE.md),
  [`FASE_2D_ARRANQUE.md`](FASE_2D_ARRANQUE.md),
  [`FASE_3_INTERFACES.md`](FASE_3_INTERFACES.md) y
  [`FASE_3B_RESTAURANTE.md`](FASE_3B_RESTAURANTE.md) — registros de fases.
- [`AUDITORIA_PRODUCCION_2026-11-24.md`](AUDITORIA_PRODUCCION_2026-11-24.md)
  y [`AUDITORIA_OPTIMIZACION_ROBUSTEZ_SEGURIDAD_20261117.md`](AUDITORIA_OPTIMIZACION_ROBUSTEZ_SEGURIDAD_20261117.md)
  — auditorías fechadas; deben reevaluarse antes de usar sus conclusiones.
- [`PRIMER_PEDIDO_PLAN.md`](PRIMER_PEDIDO_PLAN.md),
  [`PRIMER_PEDIDO_RESULTADO.md`](PRIMER_PEDIDO_RESULTADO.md),
  [`TAREA_REPARTO_QR.md`](TAREA_REPARTO_QR.md),
  [`RESTAURANTE_UNICO.md`](RESTAURANTE_UNICO.md),
  [`FIDELIDAD_DISENO_IMPLEMENTACION.md`](FIDELIDAD_DISENO_IMPLEMENTACION.md),
  [`CIERRE_CAPTURA_WHATSAPP.md`](CIERRE_CAPTURA_WHATSAPP.md),
  [`CLIENTE_REFERENCIA_VISUAL_VERIFICACION.md`](CLIENTE_REFERENCIA_VISUAL_VERIFICACION.md),
  [`CONTENIDO_MENU_VERIFICACION_20261115.md`](CONTENIDO_MENU_VERIFICACION_20261115.md)
  y [`VERIFICACION_REPARTO_PERSONALIZACION_CUPONES_20261115.md`](VERIFICACION_REPARTO_PERSONALIZACION_CUPONES_20261115.md)
  — evidencia de entregas o verificaciones puntuales.
- [`ENTREVISTA_SaDeL.md`](ENTREVISTA_SaDeL.md) — dossier de la etapa anterior
  SaDeL; no es la especificación vigente del producto.
- [`../ERROR_400_PAYMENT_PROOF_SOLUTION.md`](../ERROR_400_PAYMENT_PROOF_SOLUTION.md)
  — diagnóstico puntual del flujo de pagos heredado; comprobar el código actual
  antes de reutilizarlo.
- [`../.env.example`](../.env.example) — marcador de que la plantilla raíz es
  heredada; no debe usarse para configurar WingsLab.

Las imágenes de diseño heredadas se guardan separadas del material operativo en
`docs/assets/design-reference/legacy-sadel/`. Las capturas de ejecución, si se
conservan, pertenecen a carpetas `evidence/` ligadas a su informe.

## Documentación heredada de SaDeL

La información en [`API.md`](API.md) y [`ARCHITECTURE.md`](ARCHITECTURE.md) se
ha sustituido por mapas breves de WingsLab. Guías históricas del nivel raíz
(`QUICKSTART.md`, `PROJECT_SUMMARY.md`, `CONTRIBUTING.md`) también se han
actualizado para evitar comandos antiguos. El material restante de SaDeL se
conserva como registro, no como instrucciones.

## Mantenimiento

Al añadir documentación:

- Usa una fecha en el nombre solo para informes que sean una captura fechada.
- Mantén procedimientos duraderos en documentos sin fecha y añade aquí un
  enlace.
- Cuando una guía deje de ser válida, márcala como histórica y enlaza su
  reemplazo; no dejes instrucciones viejas mezcladas con las vigentes.
- Evita guardar capturas, dumps, APKs o artefactos de build en esta carpeta.
