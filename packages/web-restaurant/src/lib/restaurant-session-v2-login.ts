import { createRestaurantSessionV2Store } from '../../../shared/src/restaurant-session-v2-store';

/**
 * Preparación aislada para el panel V2. No importar desde la interfaz hasta
 * que todas sus solicitudes, socket y push usen la misma familia V2.
 */
export function createRestaurantSessionV2Login(options: {
  apiBase: string;
  store: ReturnType<typeof createRestaurantSessionV2Store>;
  fetch: typeof fetch;
  timeoutMs?: number;
}) {
  const endpoint = options.apiBase.replace(/\/+$/, '') + '/auth/restaurant-login';

  return {
    login(phone: string, password: string) {
      return options.store.login(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(1, options.timeoutMs ?? 15000));
        try {
          const response = await options.fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, password }), signal: controller.signal,
          });
          let body: any = null;
          try { body = await response.json(); } catch (error) {
            if (controller.signal.aborted) throw error;
          }
          // Nunca publicar en el panel una identidad de otro rol.
          if (response.status === 200 && body?.success === true &&
              (body?.data?.user?.role !== 'RESTAURANT' ||
               typeof body?.data?.user?.id !== 'string' || !body.data.user.id)) {
            throw new Error('Invalid restaurant identity');
          }
          return { status: response.status, body };
        } finally {
          clearTimeout(timer);
        }
      });
    },
    cancel: options.store.cancelLogin,
    read: options.store.read,
    /** Capturar al iniciar push; una rotación dentro de la familia es válida. */
    isCurrent(generation: string) {
      return options.store.read()?.generation === generation;
    },
  };
}
