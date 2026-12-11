import type { CapacitorConfig } from '@capacitor/cli';

// Origen remoto de la app. Se define por entorno (`WINGSLAB_APP_ORIGIN`) para no
// codificar un dominio de producción en el repositorio. Sin valor, la app queda
// deshabilitada a propósito.
const appOrigin =
  process.env.WINGSLAB_APP_ORIGIN ?? 'https://wingslab-disabled.invalid';
const isLocalOrigin = appOrigin.startsWith('http://');

const config: CapacitorConfig = {
  appId: 'com.wingslab.restaurante',
  appName: 'WingsLab Restaurante',
  webDir: 'www',
  server: {
    url: appOrigin,
    cleartext: isLocalOrigin,
    androidScheme: 'https',
    errorPath: 'offline.html',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    PushNotifications: {
      // Sin 'alert'/'banner'/'list': el plugin NO crea una notificación propia
      // cuando la app está en primer plano.
      //
      //Motivo: en primer plano el aviso lo pone el propio panel (socket.io +
      // UI + sonido) y, si además el plugin pintara una notificación del
      // sistema, el mismo sonido se oiría dos veces. En segundo plano Android
      // muestra la notificación él mismo con el canal y el .wav correctos
      // (notifica/llegue/rezagado/mensaje), que es lo que debe sonar cuando la
      // app no está abierta. Un único sonido en cada situación.
      presentationOptions: ['badge'],
    },
  },
};

export default config;
