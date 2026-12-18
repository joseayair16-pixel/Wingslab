import type { CapacitorConfig } from '@capacitor/cli';

// Origen remoto de la app. Se define por entorno (`WINGSLAB_APP_ORIGIN`) para no
// codificar un dominio de producción en el repositorio. Sin valor, la app queda
// deshabilitada a propósito.
const appOrigin =
  process.env.WINGSLAB_APP_ORIGIN ?? 'https://wingslab-disabled.invalid';
const isLocalOrigin = appOrigin.startsWith('http://');

const config: CapacitorConfig = {
  appId: 'com.wingslab.repartidor',
  appName: 'WingsLab Repartidor',
  webDir: 'www',
  server: {
    url: appOrigin,
    // La app del repartidor comparte dominio con el comensal y vive bajo
    // /reparto/. Sin appStartPath el WebView abriría la tienda del comensal.
    appStartPath: '/reparto/',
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
      // Motivo: en primer plano el aviso lo pone el propio panel (socket.io +
      // UI) y la alarma continua suena en el Foreground Service; si además el
      // plugin pintara una notificación del sistema habría dos sonidos. En
      // segundo plano Android muestra la notificación con el canal y el .wav
      // correctos. Un único sonido en cada situación.
      presentationOptions: ['badge'],
    },
  },
};

export default config;
