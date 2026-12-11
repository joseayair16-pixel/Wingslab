# Impresión térmica en la app Android del restaurante

## Qué está implementado

- Impresión **directa por Bluetooth clásico** (perfil SPP) con comandos **ESC/POS**,
  el estándar de la mayoría de impresoras térmicas de 58 mm y 80 mm.
- Envío **automático al aceptar un pedido**, cuando el interruptor
  «Impresión de comandas térmicas» está activo en Ajustes.
- Botón de **reimpresión** en el detalle y en el historial del pedido.
- **Impresión de prueba** desde Ajustes para verificar la conexión.
- Ancho de papel configurable: 58 mm (32 columnas) u 80 mm (48 columnas).
- La comanda incluye: nombre, dirección y teléfono de la tienda, folio diario,
  tipo de servicio, fecha, cliente, teléfono, dirección (si es a domicilio),
  forma de pago, productos con opciones y notas, totales y descuentos.
- Acentos correctos mediante CP850; emojis y símbolos no imprimibles se eliminan.
- Los datos del cliente se sanean: una nota no puede inyectar comandos de control
  en la impresora.

## Requisitos en el teléfono

1. Emparejar la impresora desde **Ajustes → Bluetooth** de Android (la app no
   busca dispositivos nuevos, solo usa los ya emparejados).
2. Abrir WingsLab → **Ajustes → Impresión de comandas térmicas**.
3. Pulsar **Buscar**, elegir la impresora y usar **Imprimir prueba**.
4. A partir de ahí, cada pedido aceptado imprime su comanda.

En Android 12 o superior, la primera vez se pide el permiso de **dispositivos
cercanos** (Bluetooth). Si se deniega, la app lo explica y permite reintentar.

## Compatibilidad

Funciona con impresoras que hablan **ESC/POS por Bluetooth clásico (SPP)**, por
ejemplo la mayoría de Xprinter, Epson TM, Star, Bixolon, Goojprt/Zjiang y clones
similares de 58/80 mm.

No funciona con:

- impresoras **solo BLE** (Bluetooth de bajo consumo sin SPP);
- impresoras **USB** o **Wi‑Fi/LAN** (no hay integración todavía);
- modelos con protocolo propietario que no aceptan ESC/POS.

El listado de dispositivos excluye los equipos solo-BLE para no ofrecer una
opción que no puede imprimir.

## Límites conocidos y decisiones

- **No hay confirmación real de impresión.** El sistema confirma que los bytes se
  enviaron al socket, no que el papel salió. Si el envío falla a medias, la app
  avisa y **no reintenta automáticamente** para no duplicar comandas.
- Si el teléfono se queda sin batería o Bluetooth se corta durante el envío, la
  comanda puede quedar incompleta; se recomienda reimprimirla manualmente.
- La preferencia de impresora es **por teléfono** (almacenamiento local), no de
  la cuenta: cada dispositivo elige la suya.
- La app no imprime si el pedido no fue confirmado por el servidor. Si la
  impresión falla, el pedido sigue aceptado.

## Compilar la app

```sh
cd apps/restaurant-android
WINGSLAB_APP_ORIGIN=https://tu-dominio.example npm run build:apk:debug
```

Para probar el panel en la red local, `WINGSLAB_APP_ORIGIN` debe apuntar a la IP
de la computadora (por ejemplo `http://192.168.1.20:3102`) y el teléfono debe
estar en la misma red.

### Estado de Firebase

`google-services.json` todavía declara el paquete anterior
(`app.sadel.restaurant`), mientras la app usa `com.wingslab.restaurante`. La
compilación ahora falla con un mensaje explícito en lugar de un error opaco de
Gradle. Mientras se regenera el archivo en Firebase, se puede compilar para
probar el panel (sin notificaciones push) con:

```sh
npm run build:apk:debug:no-push
```

El APK de depuración queda en
`apps/restaurant-android/android/app/build/outputs/apk/debug/app-debug.apk`.
