/** Adaptador aislado: el llamador crea el socket con autoConnect y reconexión
 * desactivados; este adaptador controla los reintentos. */
export interface RestaurantSocketSnapshot {
  generation: string;
  revision: string;
  token: string;
}

export interface RestaurantSocket {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

export interface RestaurantSocketDependencies {
  read(): RestaurantSocketSnapshot | null;
  /** Renovación coordinada por el store. null significa que no se aplicó. */
  refresh(generation: string): Promise<RestaurantSocketSnapshot | null>;
  /** Debe comprobar atómicamente la identidad antes de cerrar. */
  close(snapshot: RestaurantSocketSnapshot): Promise<unknown>;
  createSocket(token: string): RestaurantSocket;
}

export function createRestaurantSessionV2Socket(deps: RestaurantSocketDependencies) {
  let epoch = 0;
  let active: { socket: RestaurantSocket; snapshot: RestaurantSocketSnapshot; cleanup: () => void } | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryGeneration: string | undefined;
  let attempts = 0;

  const same = (a: RestaurantSocketSnapshot | null, b: RestaurantSocketSnapshot) =>
    !!a && a.generation === b.generation && a.revision === b.revision && a.token === b.token;

  function dispose() {
    const previous = active;
    active = null;
    if (previous) {
      previous.cleanup();
      previous.socket.disconnect();
    }
  }

  function disconnect() {
    epoch++;
    if (retry) clearTimeout(retry);
    retry = undefined;
    retryGeneration = undefined;
    attempts = 0;
    dispose();
  }

  function schedule(run: number, generation: string) {
    if (retry || run !== epoch || deps.read()?.generation !== generation) return;
    const delay = [20000, 30000, 60000][Math.min(attempts++, 2)];
    retryGeneration = generation;
    retry = setTimeout(() => {
      retry = undefined;
      retryGeneration = undefined;
      const latest = deps.read();
      if (run === epoch && latest?.generation === generation) {
        dispose();
        open(latest, run, false);
      }
    }, delay);
  }

  function open(snapshot: RestaurantSocketSnapshot, run: number, refreshed: boolean) {
    if (run !== epoch || !same(deps.read(), snapshot)) return;
    const socket = deps.createSocket(snapshot.token);
    const current = () => run === epoch && active?.socket === socket && same(deps.read(), snapshot);
    const stop = () => { if (active?.socket === socket) dispose(); };
    const reconcileStale = () => {
      stop();
      schedule(run, snapshot.generation);
    };

    const onSession = (event: { reason?: unknown } | null) => {
      if (!current()) { reconcileStale(); return; }
      if (event?.reason !== 'expired' && event?.reason !== 'revoked') return;
      stop();
      if (event.reason === 'revoked') {
        // close debe aplicar CAS también dentro de su propia coordinación.
        void deps.close(snapshot).catch(() => {});
        return;
      }
      // Una sola renovación por connect explícito, incluso si el servidor
      // vuelve a emitir expired inmediatamente después de reconectar.
      if (refreshed) { schedule(run, snapshot.generation); return; }
      void (async () => {
        try {
          const next = await deps.refresh(snapshot.generation);
          if (run === epoch && next && next.generation === snapshot.generation && same(deps.read(), next)) {
            open(next, run, true);
          } else {
            schedule(run, snapshot.generation);
          }
        } catch {
          // Offline o respuesta ambigua: conservar sesión y reintentar con backoff.
          schedule(run, snapshot.generation);
        }
      })();
    };
    const onConnect = () => { if (!current()) reconcileStale(); else attempts = 0; };
    const onDisconnect = () => {
      if (!current()) reconcileStale();
      else { stop(); schedule(run, snapshot.generation); }
    };
    const onError = (error: { message?: unknown } | null) => {
      if (!current()) { reconcileStale(); return; }
      const message = String(error?.message || '');
      if (message.includes('UNAUTHORIZED')) onSession({ reason: 'expired' });
      else { stop(); schedule(run, snapshot.generation); }
    };
    socket.on('auth:session', onSession);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onError);
    active = {
      socket,
      snapshot,
      cleanup: () => {
        socket.off('auth:session', onSession);
        socket.off('connect', onConnect);
        socket.off('disconnect', onDisconnect);
        socket.off('connect_error', onError);
      },
    };
    socket.connect();
  }

  function connect() {
    disconnect();
    const snapshot = deps.read();
    if (snapshot) open(snapshot, epoch, false);
  }

  /** La vista debe invocarlo cuando cambia el registro, incluso en esta pestaña. */
  function synchronize() {
    const latest = deps.read();
    if (retry && latest?.generation === retryGeneration) return;
    if ((!latest && !active) || (active && same(latest, active.snapshot))) return;
    connect();
  }

  return { connect, disconnect, synchronize };
}
