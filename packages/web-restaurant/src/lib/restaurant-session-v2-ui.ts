import { RESTAURANT_SESSION_V2_KEY, RestaurantSessionV2, createRestaurantSessionV2Store } from '../../../shared/src/restaurant-session-v2-store';
import { createRestaurantSessionV2Coordinator } from './restaurant-session-v2-coordinator';
import { createRestaurantSessionV2Http } from './restaurant-session-v2-http';
import { createRestaurantSessionV2Login } from './restaurant-session-v2-login';

/** Preparación inactiva. No conectar al panel hasta migrar TODOS sus transportes. */
export type RestaurantSessionV2View = Pick<RestaurantSessionV2, 'generation' | 'revision' | 'token' | 'usuario'>;

export function createRestaurantSessionV2Ui(options: {
  apiBase: string;
  store: ReturnType<typeof createRestaurantSessionV2Store>;
  fetch: typeof fetch;
}) {
  const login = createRestaurantSessionV2Login(options);
  const coordinator = createRestaurantSessionV2Coordinator(options.store);
  const listeners = new Set<(session: RestaurantSessionV2View | null) => void>();

  function read(): RestaurantSessionV2View | null {
    const session = options.store.read();
    if (!session) return null;
    if (session.usuario.role !== 'RESTAURANT' || typeof session.usuario.id !== 'string' || !session.usuario.id) {
      throw new Error('Invalid restaurant identity');
    }
    const { generation, revision, token, usuario } = session;
    return { generation, revision, token, usuario };
  }

  // Siempre releer el store: un resultado asíncrono puede pertenecer a una
  // familia reemplazada desde otra pestaña mientras estaba en vuelo.
  function synchronize() {
    const session = read();
    listeners.forEach(listener => listener(session));
    return session;
  }

  const http = createRestaurantSessionV2Http({
    apiBase: options.apiBase, coordinator, fetch: options.fetch,
    onClosed: () => { synchronize(); },
  });

  return {
    read,
    synchronize,
    subscribe(listener: (session: RestaurantSessionV2View | null) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Conectar al evento storage del navegador; nunca confiar en event.newValue. */
    onStorage(event: Pick<StorageEvent, 'key'>) {
      if (event.key === RESTAURANT_SESSION_V2_KEY || event.key === null) synchronize();
    },
    async login(phone: string, password: string) {
      try {
        const result = await login.login(phone, password);
        // null indica una intención cancelada o reemplazada; no autenticarla.
        const current = synchronize();
        return result && current?.generation === result.generation ? current : null;
      } catch (error) {
        synchronize();
        throw error;
      }
    },
    cancelLogin: login.cancel,
    async logout(expectedGeneration?: string) {
      try { return await http.logout(expectedGeneration); }
      finally { synchronize(); }
    },
    async request(path: string, init?: RequestInit) {
      try { return await http.request(path, init); }
      finally { synchronize(); }
    },
    forGeneration(generation: string) {
      const bound = http.forGeneration(generation);
      return {
        async request(path: string, init?: RequestInit) {
          try { return await bound.request(path, init); }
          finally { synchronize(); }
        },
      };
    },
    isCurrent(generation: string) {
      return read()?.generation === generation;
    },
  };
}
