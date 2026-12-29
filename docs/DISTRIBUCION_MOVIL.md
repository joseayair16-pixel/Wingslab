# Distribución móvil y tiendas

> Decisión de producto vigente. Define **qué canal usa cada aplicación** y qué
> identidad tienen los binarios. No autoriza compilar, firmar, publicar ni
> desplegar: esos pasos requieren autorización explícita y se ejecutan en el
> entorno correspondiente.

## Canales por aplicación

| Aplicación | PWA instalable | APK (sideload) | Play Store | App Store |
| --- | --- | --- | --- | --- |
| Comensal | Sí | No | **Sí** | **Sí** |
| Restaurante | Sí | **Sí** | No | No |
| Repartidor | **Sí** | **Sí** | No | No |

Solo el comensal pasa por tiendas. Restaurante y repartidor se distribuyen como
PWA instalable más APK firmado, sin revisión de tienda.

## Principios

1. **Una sola base web.** Los contenedores nativos no reimplementan pantallas:
   cargan la aplicación web del mismo dominio que la PWA.
2. **Capacitor para Android e iOS**, no Trusted Web Activity. TWA solo resuelve
   Android, exige `assetlinks.json` y un dominio HTTPS vivo, y añadiría un
   segundo sistema de build para un único producto. Capacitor ya está en uso en
   `apps/*-android` y comparte configuración entre plataformas.
3. **El repartidor conserva el modelo de enlace con token.** No hay cuentas de
   repartidor (`docs/REPARTO_POR_QR.md`). La interfaz actual
   `/reparto/ver/[token]` es la que se convierte en app; no se recrea
   `web-driver` ni el login de repartidor.
4. **La PWA no depende de la tienda.** Instalar desde el navegador sigue siendo
   un canal válido en todo momento.

## Identidad de las aplicaciones

| Aplicación | applicationId / bundleId | Nombre visible | Alias de firma |
| --- | --- | --- | --- |
| Comensal | `com.wingslab.comensal` | WingsLab | `wingslab-comensal` |
| Restaurante | `com.wingslab.restaurante` | WingsLab Restaurante | `wingslab-restaurante` |
| Repartidor | `com.wingslab.repartidor` | WingsLab Repartidor | `wingslab-repartidor` |

Los `applicationId` anteriores (`app.sadel.*`) eran de la etapa SaDeL. **Nunca se
publicó ninguno**, así que el cambio se hizo antes de que la identidad fuera
irreversible. Una vez publicado un `applicationId` en Play Store no puede
cambiarse: cualquier binario futuro debe conservar el de esta tabla.

### Firma

- Los keystores viven en `android-keystore/`, fuera de git (ignorado por
  `.gitignore`). Las contraseñas no se versionan ni se imprimen.
- Las variables de entorno usan el prefijo `WINGSLAB_*`
  (`WINGSLAB_KEYSTORE_PATH`, `WINGSLAB_KEYSTORE_PASSWORD`,
  `WINGSLAB_CUSTOMER_KEYSTORE_PATH`, `WINGSLAB_CUSTOMER_KEYSTORE_PASSWORD`).
- Los keystores de la etapa SaDeL se conservan sin modificar como respaldo
  histórico. No se reutilizan para la nueva identidad.
- Para Play Store se recomienda **Play App Signing**: Google custodia la clave de
  firma de distribución y la clave local solo firma la subida, de modo que una
  pérdida del keystore local es recuperable.

> **Respaldo obligatorio.** Un keystore perdido sin Play App Signing impide
> actualizar la app publicada. Guarda una copia cifrada fuera del equipo y en un
> gestor de contraseñas antes de la primera publicación.

Las contraseñas de estas claves se guardan localmente en
`android-keystore/wingslab-signing.local.txt` (permisos `600`, ignorado por
git) y no se imprimen ni se copian a documentos. Moverlas al gestor de
contraseñas del equipo y borrar ese archivo cuando estén respaldadas.

### Huellas de la clave de subida

Valores públicos necesarios para registrar cada app en Firebase. No son
secretos, pero solo valen mientras no se rote la clave.

| applicationId | SHA-1 | SHA-256 |
| --- | --- | --- |
| `com.wingslab.comensal` | `5B:EC:3D:F4:C2:AD:70:25:F2:7A:17:8D:B8:F9:97:D6:E8:A4:77:B7` | `6F:FE:E5:A0:C8:4E:56:44:82:77:B5:45:C0:24:E3:67:96:94:F4:3C:A5:DF:18:32:A7:E6:0F:AB:49:D1:EA:9D` |
| `com.wingslab.restaurante` | `78:36:A3:28:86:D6:A6:DF:3D:D2:39:96:50:B3:5A:00:4F:BB:EA:97` | `41:8A:06:30:A2:86:70:59:8E:D4:33:18:0D:81:3C:1C:D3:27:D5:19:70:6B:51:9A:BF:D7:14:D5:11:97:46:CF` |
| `com.wingslab.repartidor` | `D9:00:BA:DB:F6:E2:C1:2B:9F:4B:6B:C7:74:7A:B9:A8:21:A2:80:00` | `BC:FB:81:44:D1:57:45:F4:1B:00:57:85:19:86:CD:EE:A2:DE:F2:16:90:88:71:B1:81:5B:A6:46:5B:F7:A2:AB` |

Cuando se active Play App Signing habrá que registrar **también** el SHA-1 de
la clave de firma de Google, que Play muestra en la consola.

## Estado actual del repositorio

| Pieza | Estado |
| --- | --- |
| PWA del comensal | `src/app/manifest.ts` + `public/sw.js`; correcta |
| PWA del restaurante | `public/manifest.json` + `public/sw.js`; correcta |
| PWA del repartidor | Entrada instalable en `/reparto`, con manifest propio |
| Contenedor Android | `apps/*-android` con Capacitor; build bloqueado a propósito |
| Contenedor iOS | **No existe**; hay que crear `ios/` antes de App Store |
| Firebase | Configurado con los paquetes `app.sadel.*`; requiere apps nuevas |

## Dependencias pendientes

1. **Firebase por paquete.** Cada `applicationId` necesita su propia app Android
   en Firebase. Los `google-services.json` locales (ignorados por git) siguen
   apuntando a `app.sadel.*`, así que el build fallará hasta registrarlos.
   También se requiere configuración APNs para push en iOS.
2. **Proyecto iOS.** `npx cap add ios`, Xcode, cuenta de Apple Developer,
   App Store Connect, certificados de distribución y etiquetas de privacidad.
3. **Desbloqueo del build.** Los tres `app/build.gradle` lanzan una
   `GradleException` intencional y los scripts `sync`/`build:apk` invocan
   `scripts/blocked-operation.cjs`. Se desbloquean solo con autorización. Las
   dependencias de `apps/*-android` se retiraron como caché regenerable: antes
   de `cap sync` hay que ejecutar `npm install` dentro de cada app.
4. **Origen remoto real.** `capacitor.config.ts` usa
   `https://wingslab-disabled.invalid`. Debe resolverse a un origen HTTPS
   autorizado por entorno, nunca codificado a producción.
5. **Metadatos de tienda.** Política de privacidad pública, formulario de
   seguridad de datos, capturas, descripción, clasificación por edad, y flujo de
   eliminación de cuenta dentro de la app (exigido por Google y Apple).

## Riesgos conocidos

- **Apple 4.2 (minimum functionality).** Un contenedor que solo carga una URL
  remota suele rechazarse. Hay que empaquetar el shell, aportar funciones
  nativas reales (push, deep links, cámara/QR, offline) y justificar el valor
  frente al sitio web.
- **Actualizaciones por sideload.** Un APK instalado a mano no se actualiza
  solo. Restaurante y repartidor necesitan un chequeo de versión contra el
  backend o una distribución controlada, para no acumular instalaciones viejas.
- **PWA del repartidor y tokens.** El enlace de reparto es único por pedido y no
  puede ser un `start_url` fijo. La PWA necesita un `start_url` estable
  (`/reparto`) que recupere el último token del dispositivo y
  permita borrarlo. El token es una capacidad: no debe registrarse en logs ni
  compartirse.
- **Dos identidades en el teléfono.** Al cambiar el `applicationId`, la app
  nueva es distinta de la anterior: hay que desinstalar la vieja y volver a
  iniciar sesión en los equipos de prueba.

## Prueba local del APK (restaurante)

El origen remoto se fija al sincronizar, no al compilar. Para probar contra el
backend local:

```sh
cd apps/restaurant-android
WINGSLAB_APP_ORIGIN=http://localhost:3102 npm run sync
adb reverse tcp:3102 tcp:3102
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Comprobaciones ya realizadas (diciembre de 2026):

- `assembleDebug`: correcto, 7.5 MB.
- `assembleRelease`: correcto, 6.2 MB, firmado con `wingslab-restaurante`.
- `aapt2`: `package=com.wingslab.restaurante`, etiqueta `WingsLab Restaurante`,
  `targetSdk 36`.
- `apksigner`: el SHA-256 del firmante coincide con la huella de la clave nueva.

El tráfico en claro solo se habilita en depuración
(`android/app/src/debug/AndroidManifest.xml`); el build de release lo mantiene
bloqueado.

**Push no funciona todavía.** Durante estas compilaciones se apartó
`google-services.json` porque sus paquetes son los antiguos. Para validar el
build no hace falta; para usar push hay que registrar las apps en Firebase.

Las tres aplicaciones nativas arrancan en `versionCode 1` / `versionName 1.0.0`.
Es correcto porque los nuevos `applicationId` aún no están publicados.

## PWA del repartidor (implementada; falta prueba de dispositivo)

- La página de entrada canónica es `/reparto`, con manifest propio en
  `/reparto/manifest.webmanifest` e `id`/`start_url`/`scope` `/reparto`. El
  comensal conserva su manifest raíz (alcance `/`); en producción la PWA de
  reparto se sirve desde el origen del API (`WINGSLAB_DRIVER_APP_URL`) para
  aislarla de la PWA del comensal.
- `/reparto` reabre el reparto activo más reciente desde la lista local que ya
  mantiene `/reparto/ver/[token]`. No crea identidad de repartidor ni comparte
  el token a un nuevo backend.
- También permite pegar el enlace/token del restaurante cuando no hay una
  entrega guardada. Se valida el formato URL-safe antes de navegar.
- El service worker del comensal ya no precachea ni sirve rutas `/reparto`. En
  el origen de reparto, el service worker se registra con alcance `/reparto` y
  precachea `/reparto`; conserva navegación network-first y, sin red, una ruta
  profunda de reparto cae en `/reparto` (no en el inicio del comensal). No se
  cachean respuestas privadas de `/api/`.
- Los enlaces viejos del dominio del comensal (`/reparto` y `/reparto/...`)
  redirigen 307 al origen de reparto.
- El CTA global de instalación muestra el nombre “WingsLab Repartidor” dentro
  de `/reparto`.

**Pendiente para considerar la PWA lista:** probar `Add to Home Screen`,
apertura de enlaces compartidos, permisos de cámara/ubicación, notificaciones,
modo standalone y recuperación offline en Android e iOS. El manifest reutiliza
los iconos web disponibles, que todavía deben revisarse como identidad visual
específica del repartidor.

## Fases

| Fase | Contenido | Requiere |
| --- | --- | --- |
| 0 | Documento, branding y renombrado de identidad | Nada (hecho) |
| 1 | Desbloquear Gradle y compilar APK de prueba del restaurante | Hecho |
| 2 | PWA del repartidor sobre `/reparto` | Implementada; falta verificación en dispositivos |
| 2b | APK del repartidor | Requiere Firebase propio y autorización para desbloquearlo |
| 3 | Comensal: AAB en Play Store y proyecto iOS | Cuentas, Firebase y firma |
| 4 | Actualizaciones, push, privacidad y monitoreo | Fases anteriores |

Nada de este documento sustituye los criterios de
[`VALIDACION_PREPRODUCCION.md`](VALIDACION_PREPRODUCCION.md).
