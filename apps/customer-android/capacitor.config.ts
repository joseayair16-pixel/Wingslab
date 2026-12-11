import type { CapacitorConfig } from '@capacitor/cli';

// Origen remoto de la app. Se define por entorno (`WINGSLAB_APP_ORIGIN`) para no
// codificar un dominio de producción en el repositorio. Sin valor, la app queda
// deshabilitada a propósito.
const appOrigin =
  process.env.WINGSLAB_APP_ORIGIN ?? 'https://wingslab-disabled.invalid';
const isLocalOrigin = appOrigin.startsWith('http://');

const config: CapacitorConfig = {
  appId: 'com.wingslab.comensal',
  appName: 'WingsLab',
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
      // Sin 'alert': el plugin NO crea una notificación propia del sistema
      // cuando la app está en primer plano.
      //
      // Motivo: en primer plano el aviso lo pone la propia web (socket.io +
      // UI + sonido propio). Si además el plugin pintara una notificación del
      // sistema, el usuario recibiría DOS avisos por el mismo pedido (uno del
      // panel y otro del sistema), y el sonido se oiría dos veces. En segundo
      // plano o con la app cerrada Android muestra la notificación con el
      // canal y el .wav correctos, que es lo que debe sonar. Un único aviso en
      // cada situación — igual que en las apps de restaurante y repartidor.
      presentationOptions: ['badge'],
    },
  },
};

export default config;
