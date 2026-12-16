// Adaptador nativo para la app Android (Capacitor).
//
// El panel web se sirve igual en el navegador y dentro del WebView de la app.
// Este módulo detecta el bridge de Capacitor y usa sus plugins (FCM, GPS
// nativo, haptics, keep-awake, impresión); fuera del WebView todo se degrada
// al comportamiento web estándar, de modo que la PWA no cambia.
import { finishPushRegistration } from '@sadel/shared';

type PushPermissionState = 'granted' | 'denied' | 'unavailable';

function capacitor(): any {
  if (typeof window === 'undefined') return null;
  return (window as any).Capacitor ?? null;
}

/** ¿Se está ejecutando dentro del WebView nativo de la app Android? */
export function isNativePlatform(): boolean {
  const cap = capacitor();
  return Boolean(cap?.isNativePlatform?.());
}

/**
 * Plugins nativos que usa el panel. El runtime JS de Capacitor solo expone en
 * `Capacitor.Plugins` los que se registran desde JS (normalmente lo hace cada
 * paquete npm al importarse). Como el bundle web no importa los paquetes
 * @capacitor/*, sin este registro el WebView no ve NINGÚN plugin nativo y todo
 * (push, alarma continua, GPS, haptics, impresión, batería) se degrada a web
 * en silencio. `registerPlugin(name)` crea el proxy cuyos métodos viajan al
 * nativo por el bridge; la guarda de `existing` lo hace idempotente.
 */
const BRIDGE_PLUGIN_NAMES = [
  'PushNotifications',
  'App',
  'Geolocation',
  'Haptics',
  'KeepAwake',
  'Printer',
  'ThermalPrinter',
  'OrderAlarm',
  'BatteryHelper',
];

/** Proxies creados por ensureBridgePlugins (no prueban presencia nativa). */
const bridgeRegisteredByUs = new Set<string>();

function ensureBridgePlugins(): void {
  try {
    const cap = capacitor();
    if (!cap || !isNativePlatform() || typeof cap.registerPlugin !== 'function') return;
    const existing = cap.Plugins ?? {};
    for (const name of BRIDGE_PLUGIN_NAMES) {
      if (existing[name]) continue;
      try {
        cap.registerPlugin(name);
        // Ojo: el proxy se crea aunque el nativo no traiga el plugin (las
        // llamadas fallarían con "not implemented", ya contemplado en cada
        // punto de uso con try/catch). Se marca para no confundirlo con un
        // plugin realmente presente (ver hasNativeOrderAlarm).
        bridgeRegisteredByUs.add(name);
      } catch {
        /* un nombre ausente en el nativo simplemente no se expone */
      }
    }
  } catch {
    /* noop */
  }
}

function plugin(name: string): any {
  // El bridge puede inyectarse después del montaje, así que el registro se
  // intenta en cada acceso (barato tras el primero por la guarda `existing`).
  ensureBridgePlugins();
  return capacitor()?.Plugins?.[name] ?? null;
}

// ---------------------------------------------------------------------------
// Push / FCM
// ---------------------------------------------------------------------------

/** Estado del permiso de notificaciones nativo (sin pedir el diálogo). */
export async function checkNativePushPermission(): Promise<boolean> {
  return (await getNativePushPermissionState()) === 'granted';
}

export type NativePushPermissionState = 'granted' | 'prompt' | 'denied' | 'unavailable';

/**
 * Estado crudo del permiso de notificaciones nativo.
 * A diferencia de `checkNativePushPermission` (booleano), distingue entre
 * "Android aún no preguntó" (`prompt`, incluye `prompt-with-rationale`) y
 * "denegado permanente" (`denied`): solo en el primer caso el diálogo del
 * sistema puede mostrarse con `requestNativePushPermission()`.
 */
export async function getNativePushPermissionState(): Promise<NativePushPermissionState> {
  const PN = plugin('PushNotifications');
  if (!PN) return 'unavailable';
  try {
    const res = await PN.checkPermissions();
    const receive = res?.receive;
    if (receive === 'granted') return 'granted';
    if (receive === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unavailable';
  }
}

/**
 * Pide el permiso de notificaciones nativo (Android 13+ muestra el diálogo).
 * En el WebView el `Notification.requestPermission()` web no existe, por eso
 * se delega al plugin.
 */
export async function requestNativePushPermission(): Promise<PushPermissionState> {
  const PN = plugin('PushNotifications');
  if (!PN) return 'unavailable';
  try {
    const perm = await PN.requestPermissions();
    return perm?.receive === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Registra el token FCM en el backend. El listener de `registration` debe
 * registrarse antes de llamar a `register()` porque el evento llega una vez.
 *
 * Se envía también el `versionCode` nativo: el backend lo usa para saber si el
 * dispositivo soporta la alarma continua por Foreground Service (y, si no,
 * seguir enviando la notificación normal).
 */
export function registerNativePush(
  apiBase: string,
  authToken: string,
  isSessionCurrent?: () => boolean,
  authenticatedRequest?: (path: string, init: RequestInit) => Promise<Response>,
): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    const PN = plugin('PushNotifications');
    if (!PN) return resolve({ ok: false, reason: 'NOT_SUPPORTED' });

    let settled = false;
    const finish = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ok, reason });
    };

    const timeout = window.setTimeout(() => finish(false, 'TIMEOUT'), 20000);

    let regHandler: any = null;
    let regErrHandler: any = null;
    const cleanup = () => {
      window.clearTimeout(timeout);
      try { regHandler?.remove?.(); } catch { /* noop */ }
      try { regErrHandler?.remove?.(); } catch { /* noop */ }
    };

    regHandler = PN.addListener('registration', async ({ value }: { value: string }) => {
      if (!value) return;
      try {
        const init: RequestInit = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            token: value,
            platform: 'android',
            ...(await nativeAppVersion()),
          }),
        };
        const res = authenticatedRequest
          ? await authenticatedRequest('/notifications/fcm-token', init)
          : await fetch(`${apiBase}/notifications/fcm-token`, init);
        if (res.ok) {
          const result = await res.json();
          if (!await finishPushRegistration({ apiBase, prefix: 'sadel.restaurant', kind: 'fcm', identifier: value, authToken, bindingId: result.bindingId, isSessionCurrent })) {
            finish(false, 'SESSION_CHANGED');
            return;
          }
          persistNativeFcmToken(value);
        }
        finish(res.ok, res.ok ? undefined : 'SERVER_REJECTED');
      } catch {
        finish(false, 'NETWORK');
      }
    });

    regErrHandler = PN.addListener('registrationError', () => {
      finish(false, 'REGISTRATION_FAILED');
    });

    try {
      PN.register();
    } catch {
      finish(false, 'REGISTER_CALL_FAILED');
    }
  });
}

/** Foreground FCM is the recovery channel when the realtime socket is down. */
export function onNativePushReceived(handler: (message: { data?: Record<string, string>; title?: string; body?: string }) => void): () => void {
  const PN = plugin('PushNotifications');
  if (!PN || typeof PN.addListener !== 'function') return () => undefined;
  try {
    const listener = PN.addListener('pushNotificationReceived', (message: any) => {
      const data = message?.data && typeof message.data === 'object' ? message.data : {};
      handler({ data, title: message?.title, body: message?.body });
    });
    return () => { try { listener?.then ? void listener.then((h: any) => h?.remove?.()) : listener?.remove?.(); } catch { /* noop */ } };
  } catch {
    return () => undefined;
  }
}

/**
 * Clave local del token FCM para el restaurante.
 */
export const NATIVE_FCM_TOKEN_KEY = 'sadel.restaurant.fcm_device_token';

export function readNativeFcmToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(NATIVE_FCM_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function persistNativeFcmToken(token: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(NATIVE_FCM_TOKEN_KEY, token);
    }
  } catch {}
}

export function clearNativeFcmToken(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(NATIVE_FCM_TOKEN_KEY);
    }
  } catch {}
}

/**
 * Cancela las notificaciones nativas entregadas en la bandeja del sistema Android.
 */
export function cancelDeliveredNativeNotifications(): void {
  const PN = plugin('PushNotifications');
  if (PN && typeof PN.removeAllDeliveredNotifications === 'function') {
    try {
      const p = PN.removeAllDeliveredNotifications();
      if (p?.catch) p.catch(() => {});
    } catch {}
  }
}

/** `versionCode` del APK en ejecución (null si no se puede leer). */
async function nativeAppVersion(): Promise<{ appVersion?: number }> {
  try {
    const App = plugin('App');
    if (!App?.getInfo) return {};
    const info = await App.getInfo();
    const build = Number.parseInt(String(info?.build ?? ''), 10);
    if (!Number.isFinite(build) || build < 0) return {};
    return { appVersion: build };
  } catch {
    return {};
  }
}

/**
 * Escucha el toque de una notificación nativa para navegar al pedido.
 * Devuelve una función de limpieza.
 */
export function onNativeNotificationTap(
  handler: (data: { orderId?: string; action?: string; section?: string }) => void,
): () => void {
  const PN = plugin('PushNotifications');
  const App = plugin('App');
  const cleanups: Array<() => void> = [];

  if (PN) {
    try {
      const h = PN.addListener('pushNotificationActionPerformed', (res: any) => {
        const data = res?.notification?.data ?? {};
        handler({
          orderId: data.orderId,
          action: data.action,
          section: data.section,
        });
      });
      cleanups.push(() => { try { h?.remove?.(); } catch { /* noop */ } });
    } catch { /* noop */ }
  }

  if (App) {
    try {
      const h = App.addListener('appUrlOpen', (res: any) => {
        try {
          const url = new URL(res?.url);
          handler({
            orderId: url.searchParams.get('orderId') ?? undefined,
            section: url.searchParams.get('section') ?? undefined,
          });
        } catch { /* noop */ }
      });
      cleanups.push(() => { try { h?.remove?.(); } catch { /* noop */ } });
    } catch { /* noop */ }
  }

  return () => cleanups.forEach((c) => c());
}


// ---------------------------------------------------------------------------
// Alarma continua de pedidos
// ---------------------------------------------------------------------------

/**
 * ¿El APK incluye el plugin de alarma continua (Foreground Service)? Los APKs
 * antiguos no lo tienen: en ese caso se conserva el bucle de audio web para no
 * perder el aviso.
 *
 * Se consulta primero `isPluginAvailable` (vía oficial, sin efectos
 * secundarios: el nativo inyecta los headers de cada plugin registrado,
 * incluidos los manuales como OrderAlarm) y luego el proxy del bridge.
 */
export function hasNativeOrderAlarm(): boolean {
  try {
    // Plataforma primero: en navegador/PWA no hay bridge nativo, y exigirlo aquí
    // evita que una detección futura por "presencia de plugin" sin contexto
    // nativo dé un falso positivo.
    if (!isNativePlatform()) return false;
    const cap = capacitor();
    if (cap && typeof cap.isPluginAvailable === 'function') {
      try {
        if (cap.isPluginAvailable('OrderAlarm')) return true;
      } catch {
        /* noop */
      }
    }
    // Proxy preexistente (registrado por el runtime, no fabricado aquí):
    // prueba presencia real y conserva el fallback de APKs antiguos.
    if (cap?.Plugins?.['OrderAlarm'] && !bridgeRegisteredByUs.has('OrderAlarm')) {
      return true;
    }
  } catch {
    /* noop */
  }
  return false;
}

/**
 * Margen de gracia antes de recurrir al sonido web, en milisegundos.
 *
 * El socket `order:created` suele llegar antes que el push FCM que arranca la
 * alarma nativa. Sin este margen, esa primera consulta respondería "no está
 * sonando" y se oiría el pitido web justo antes de que arrancara la nativa.
 */
export const NATIVE_ALARM_GRACE_MS = 1200;

/**
 * ¿Está sonando AHORA la alarma continua nativa?
 *
 * No se deduce de la plataforma: se pregunta al propio plugin `OrderAlarm`
 * (`isRinging`, que lee el estado del Foreground Service). Así la web solo se
 * calla cuando la alarma nativa está confirmada, y en cualquier otro caso
 * —APK antigua sin plugin, plugin que falla, o push que nunca llegó y el
 * servicio no arrancó— devuelve `false` y la web sigue sonando como
 * alternativa, de modo que ningún pedido nuevo se queda sin aviso.
 *
 * En navegador y PWA devuelve `false` de inmediato, sin esperas ni cambios.
 */
export async function isNativeOrderAlarmRinging(options?: { graceMs?: number }): Promise<boolean> {
  if (!isNativePlatform()) return false;

  const probe = async (): Promise<boolean> => {
    try {
      const Alarm = plugin('OrderAlarm');
      if (!Alarm || typeof Alarm.isRinging !== 'function') return false;
      const result = await Alarm.isRinging();
      return Boolean(result?.ringing);
    } catch {
      // Sin plugin o con error: la web asume que nadie más va a avisar.
      return false;
    }
  };

  if (await probe()) return true;

  const graceMs = Math.max(0, options?.graceMs ?? NATIVE_ALARM_GRACE_MS);
  if (graceMs <= 0) return false;
  await new Promise((resolve) => setTimeout(resolve, graceMs));
  return probe();
}

/**
 * Silencia la alarma nativa del pedido. Si no se indica `orderId` se detiene
 * toda. Es un no-op en navegador y en APKs sin el plugin.
 */
export function stopNativeOrderAlarm(orderId?: string): void {
  const Alarm = plugin('OrderAlarm');
  if (!Alarm) return;
  try {
    const promise = orderId ? Alarm.stop({ orderId }) : Alarm.stop({});
    if (promise?.catch) promise.catch(() => { /* noop */ });
  } catch { /* noop */ }
}

/**
 * ¿El panel nativo está en segundo plano (app cerrada, minimizada o con la
 * pantalla apagada)?
 *
 * El WebView sigue ejecutando JavaScript con la app en segundo plano, así que
 * los sonidos que reproduce la web se oirían junto a la notificación del
 * sistema, que ya suena con su propio canal. Cuando esto es `true` el sonido lo
 * pone Android y la web debe callarse para que solo se oiga una vez.
 */
export function isNativeAppInBackground(): boolean {
  if (!isNativePlatform()) return false;
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'visible';
}

// ---------------------------------------------------------------------------
// Geolocalización nativa
// ---------------------------------------------------------------------------

/**
 * Vigila la posición usando el plugin nativo, normalizando posición y errores
 * a las interfaces DOM para reutilizar la lógica existente. Devuelve `null`
 * si no hay plugin nativo (para caer al `navigator.geolocation`).
 */
export async function nativeGeoWatch(
  onPosition: (position: GeolocationPosition) => void,
  onError: (error: GeolocationPositionError) => void,
  options: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number } = {},
): Promise<{ clear: () => void } | null> {
  const Geo = plugin('Geolocation');
  if (!Geo) return null;

  const normalizePosition = (pos: any): GeolocationPosition => {
    return {
      coords: {
        latitude: pos?.coords?.latitude ?? 0,
        longitude: pos?.coords?.longitude ?? 0,
        accuracy: pos?.coords?.accuracy ?? 0,
        altitude: pos?.coords?.altitude ?? null,
        altitudeAccuracy: pos?.coords?.altitudeAccuracy ?? null,
        heading: pos?.coords?.heading ?? null,
        speed: pos?.coords?.speed ?? null,
      },
      timestamp: pos?.timestamp ?? Date.now(),
    } as unknown as GeolocationPosition;
  };

  const normalizeError = (err: any): GeolocationPositionError => {
    let code = 2;
    if (err?.code === 'PERMISSION_DENIED' || err?.code === 1) code = 1;
    else if (err?.code === 'TIMEOUT' || err?.code === 3) code = 3;
    return {
      code,
      message: err?.message ?? 'Error de geolocalización.',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } as GeolocationPositionError;
  };

  try {
    const status = await Geo.checkPermissions();
    if (status?.location === 'denied') {
      const req = await Geo.requestPermissions();
      if (req?.location !== 'granted') {
        onError(normalizeError({ code: 'PERMISSION_DENIED', message: 'Permiso de ubicación denegado.' }));
        return { clear: () => { /* noop */ } };
      }
    }
  } catch { /* noop */ }

  let callbackId: string | null = null;
  try {
    callbackId = await Geo.watchPosition(
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        timeout: options.timeout,
        maximumAge: options.maximumAge,
      },
      (pos: any) => onPosition(normalizePosition(pos)),
      (err: any) => onError(normalizeError(err)),
    );
  } catch {
    onError(normalizeError({ code: 'POSITION_UNAVAILABLE', message: 'No se pudo iniciar el seguimiento.' }));
    return null;
  }

  return {
    clear: () => {
      if (callbackId) {
        try { Geo.clearWatch({ id: callbackId }); } catch { /* noop */ }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Pantalla encendida (keep-awake)
// ---------------------------------------------------------------------------

/** Evita que la pantalla se apague mientras la app está abierta. */
export function nativeKeepAwake(): void {
  const K = plugin('KeepAwake');
  if (!K) return;
  try { K.keepAwake().catch(() => { /* noop */ }); } catch { /* noop */ }
}

/** Permite que la pantalla se apague de nuevo. */
export function nativeAllowSleep(): void {
  const K = plugin('KeepAwake');
  if (!K) return;
  try { K.allowSleep().catch(() => { /* noop */ }); } catch { /* noop */ }
}

// ---------------------------------------------------------------------------
// Haptics / vibración
// ---------------------------------------------------------------------------

/** Vibración nativa (fallback web: navigator.vibrate). */
export function nativeHaptic(pattern: number | number[] = 10): void {
  const H = plugin('Haptics');
  if (!H) return;
  const ms = typeof pattern === 'number' ? pattern : (pattern[0] ?? 10);
  try { H.vibrate({ duration: ms }).catch(() => { /* noop */ }); } catch { /* noop */ }
}

// ---------------------------------------------------------------------------
// Impresión nativa
// ---------------------------------------------------------------------------

/**
 * Imprime un documento HTML usando el diálogo nativo de Android (PrintManager).
 * Retorna `false` si no hay plugin nativo disponible.
 */
export async function nativePrintHtml(html: string): Promise<boolean> {
  const P = plugin('Printer');
  if (!P) return false;
  try {
    await P.printHtml({ name: 'WingsLab Comanda', html });
    return true;
  } catch {
    return false;
  }
}

export type PairedThermalPrinter = { name: string; address: string };

export type PairedThermalPrinterList = {
  /** false cuando el teléfono tiene Bluetooth apagado. */
  enabled: boolean;
  devices: PairedThermalPrinter[];
};

/** Impresoras Bluetooth clásicas ya emparejadas en Android (solo app nativa). */
export async function listPairedThermalPrinters(): Promise<PairedThermalPrinterList> {
  if (!isNativePlatform()) throw new Error('La impresión directa solo está disponible en la app Android.');
  const printer = plugin('ThermalPrinter');
  if (!printer) throw new Error('Actualiza la app Android para imprimir por Bluetooth.');
  const result = await printer.listPaired();
  return {
    enabled: result?.enabled !== false,
    devices: Array.isArray(result?.devices)
      ? result.devices.filter((device: any) => typeof device?.address === 'string')
      : [],
  };
}

/** Envía una comanda ESC/POS a la impresora emparejada, sin diálogos. */
export async function printThermalText(address: string, text: string): Promise<void> {
  if (!isNativePlatform()) throw new Error('La impresión directa solo está disponible en la app Android.');
  const printer = plugin('ThermalPrinter');
  if (!printer) throw new Error('Actualiza la app Android para imprimir por Bluetooth.');
  await printer.printText({ address, text });
}

// ---------------------------------------------------------------------------
// Ajustes de batería (autoinicio en Xiaomi/Samsung/Huawei...)
// ---------------------------------------------------------------------------

/** Abre los ajustes de batería/autoinicio del sistema. */
export function nativeOpenBatterySettings(): void {
  const B = plugin('BatteryHelper');
  if (!B) return;
  try { B.openBatterySettings().catch(() => { /* noop */ }); } catch { /* noop */ }
}

export type AndroidBackButtonHandle = {
  remove: () => void;
};

/**
 * Botón atrás de Android estilo resto de apps: en pantallas internas
 * retrocede; en la raíz, el primer toque avisa (onFirstBackPress) y el
 * segundo dentro de 2 s cierra vía `App.exitApp()`.
 *
 * Sin listener JS, Capacitor solo recorre el historial del WebView (y con
 * historial vacío ni eso): la app nunca se cierra con el botón del sistema.
 * Devuelve null fuera del WebView o sin plugin App (se conserva lo anterior).
 */
export function setupAndroidBackButton(options: {
  isRoot: () => boolean;
  onFirstBackPress: () => void;
  doublePressMs?: number;
}): AndroidBackButtonHandle | null {
  let handle: { remove: () => void } | null = null;
  let removed = false;
  let lastPress = 0;
  try {
    const AppPlugin = plugin('App');
    if (!AppPlugin || typeof AppPlugin.addListener !== 'function') return null;
    const windowMs = Math.max(500, options.doublePressMs ?? 2000);
    const onBack = (event: { canGoBack?: boolean }) => {
      if (removed) return;
      let root = true;
      try {
        root = options.isRoot();
      } catch {
        root = true;
      }
      if (!root && event?.canGoBack) {
        try {
          window.history.back();
        } catch {
          /* noop */
        }
        return;
      }
      const now = Date.now();
      if (now - lastPress < windowMs) {
        lastPress = 0;
        try {
          const done = AppPlugin.exitApp();
          if (done && typeof (done as Promise<void>).catch === 'function') {
            (done as Promise<void>).catch(() => {});
          }
        } catch {
          /* noop */
        }
        return;
      }
      lastPress = now;
      try {
        options.onFirstBackPress();
      } catch {
        /* noop */
      }
    };
    const registered: unknown = AppPlugin.addListener('backButton', onBack);
    if (
      registered &&
      typeof (registered as Promise<{ remove?: () => void }>).then === 'function'
    ) {
      (registered as Promise<{ remove?: () => void }>).then(
        (h) => {
          const removeFn =
            h && typeof h.remove === 'function' ? h.remove.bind(h) : null;
          handle = removeFn ? { remove: () => removeFn() } : null;
        },
        () => {},
      );
    } else if (registered && typeof (registered as { remove?: unknown }).remove === 'function') {
      handle = registered as { remove: () => void };
    }
  } catch {
    return null;
  }
  return {
    remove: () => {
      removed = true;
      try {
        handle?.remove();
      } catch {
        /* noop */
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Versión de la app instalada (para el banner de actualización)
// ---------------------------------------------------------------------------

export type NativeAppVersion = {
  versionName: string;
  versionCode: number;
};

/**
 * Lee la versión de la app nativa instalada (Capacitor App plugin).
 * Devuelve `null` si no hay bridge nativo o el plugin no responde.
 */
export async function getNativeAppVersion(): Promise<NativeAppVersion | null> {
  const App = plugin('App');
  if (!App) return null;
  try {
    const info = await App.getInfo();
    const versionCode = Number.parseInt(String(info?.build ?? ''), 10);
    const versionName = String(info?.version ?? '');
    if (!versionName || !Number.isFinite(versionCode)) return null;
    return { versionName, versionCode };
  } catch {
    return null;
  }
}
