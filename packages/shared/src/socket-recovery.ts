import { createSocketSessionHandler, readStoredSession, type ReconnectableSocket } from './web';

type Socket = ReconnectableSocket & {
  connected: boolean;
  on: (event: string, listener: (...args: any[]) => void) => unknown;
  off: (event: string, listener: (...args: any[]) => void) => unknown;
};

/** Middleware rejections and server disconnects do not trigger Socket.IO's manager retry. */
export function installSocketRecovery(params: {
  apiBase: string;
  storageKey: string;
  socket: Socket;
  isActive: () => boolean;
  onLoggedOut: () => void;
  onStatus?: (status: 'reconnecting' | 'idle') => void;
}): () => void {
  const { socket, storageKey } = params;
  const initial = readStoredSession(storageKey);
  const sessionId = window.localStorage.getItem(`${storageKey}.sessionId`);
  let stopped = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stableTimer: ReturnType<typeof setTimeout> | undefined;
  let mode: 'refresh' | 'connect' = 'connect';
  const current = () => {
    const now = readStoredSession(storageKey);
    return !stopped && params.isActive() && !!now.token &&
      window.localStorage.getItem(`${storageKey}.sessionId`) === sessionId &&
      (sessionId !== null || now.token === initial.token);
  };
  const session = createSocketSessionHandler({ ...params, isActive: current });
  const schedule = () => {
    if (!current() || timer) return;
    const delay = [20000, 30000, 60000][Math.min(attempts, 2)];
    attempts = Math.min(attempts + 1, 2);
    timer = setTimeout(() => {
      timer = undefined;
      if (!current() || socket.connected) return;
      if (mode === 'refresh') {
        session({ reason: 'expired' });
        schedule();
      } else {
        socket.auth = { token: readStoredSession(storageKey).token };
        socket.connect();
      }
    }, delay);
  };
  const onSession = (event: { reason?: string }) => {
    if (!current()) return;
    if (event?.reason === 'revoked') {
      if (timer) clearTimeout(timer);
      timer = undefined;
      session(event);
      stopped = true;
    } else if (event?.reason === 'expired') {
      mode = 'refresh';
      if (!timer && attempts === 0) session(event);
      schedule();
    }
  };
  const onError = (error: Error) => {
    const message = String(error?.message || '');
    if (message.includes('UNAUTHORIZED')) onSession({ reason: 'expired' });
    else if (message.includes('AUTH_VALIDATION_ERROR')) {
      mode = 'connect';
      schedule();
    }
  };
  const onDisconnect = (reason: string) => {
    if (stableTimer) clearTimeout(stableTimer);
    stableTimer = undefined;
    if (reason === 'io server disconnect') schedule();
  };
  const onConnect = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (stableTimer) clearTimeout(stableTimer);
    stableTimer = setTimeout(() => { attempts = 0; stableTimer = undefined; }, 60000);
    mode = 'connect';
  };
  socket.on('auth:session', onSession);
  socket.on('connect_error', onError);
  socket.on('disconnect', onDisconnect);
  socket.on('connect', onConnect);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (stableTimer) clearTimeout(stableTimer);
    socket.off('auth:session', onSession);
    socket.off('connect_error', onError);
    socket.off('disconnect', onDisconnect);
    socket.off('connect', onConnect);
  };
}
