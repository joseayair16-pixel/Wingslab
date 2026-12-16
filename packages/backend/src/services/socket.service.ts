/**
 * Socket.io Service - Real-time notifications
 */

import { Server as SocketIOServer, Socket } from 'socket.io';
import { logger } from '../utils/logger';
import { prisma } from '../config/database';
import { businessPrincipalAllowed } from '../config/single-restaurant';

type NotificationMeta = {
  requestId?: string;
  orderId?: string;
};

export type SocketTokenPayload = { sub: string; role: string; scope?: unknown; [claim: string]: unknown };
export type SocketTokenVerifier = (token?: unknown) => SocketTokenPayload | null;

// Only an explicit invalid result revokes access; thrown errors mean the
// session store could not be consulted, not that the user logged out.
export type SocketSessionCheck = (auth: SocketTokenPayload) => Promise<'valid' | 'invalid'>;
export type SocketSessionOptions = {
  checkSession: SocketSessionCheck;
  intervalMs: number;
};

type AuthenticatedSocket = Socket & {
  data: { userId?: string; role?: string };
};

function getRoom(socket: AuthenticatedSocket): string | null {
  if (!socket.data.userId || !socket.data.role) {
    return null;
  }
  return `${socket.data.role}:${socket.data.userId}`;
}

export const setupSocketIO = (
  io: SocketIOServer,
  verifyToken?: SocketTokenVerifier,
  sessionOptions?: SocketSessionOptions,
) => {
  if (sessionOptions && (!Number.isInteger(sessionOptions.intervalMs) ||
      sessionOptions.intervalMs < 1000 || sessionOptions.intervalMs > 2147483647)) {
    throw new Error('Invalid socket session revalidation interval');
  }
  // Credentials remain private to this process, never in socket.data (which
  // adapters can serialize and expose across servers).
  const credentials = new WeakMap<AuthenticatedSocket, { token: unknown; auth: SocketTokenPayload }>();
  // Share only overlapping checks for the same account session; decisions are
  // never cached after the database promise settles.
  const sessionChecksInFlight = new Map<string, Promise<'valid' | 'invalid'>>();
  const checkSession = (auth: SocketTokenPayload): Promise<'valid' | 'invalid'> => {
    if (!sessionOptions) return Promise.resolve('invalid');
    const key = `${String(auth.sid ?? '')}\0${auth.sub}\0${auth.role}`;
    const pending = sessionChecksInFlight.get(key);
    if (pending) return pending;
    const check = sessionOptions.checkSession(auth);
    sessionChecksInFlight.set(key, check);
    void check.finally(() => {
      if (sessionChecksInFlight.get(key) === check) sessionChecksInFlight.delete(key);
    }).catch(() => undefined);
    return check;
  };
  // Autenticacion obligatoria en el handshake: sin JWT valido no hay conexion.
  io.use(async (socket: AuthenticatedSocket, next) => {
    let auth: SocketTokenPayload | null = null;
    try {
      auth = verifyToken?.(socket.handshake.auth?.token) ?? null;
    } catch {
      // Un verificador que falla tampoco debe permitir una conexión anónima.
    }
    if (!auth || typeof auth.sub !== 'string' || !auth.sub ||
        (auth.role !== 'CUSTOMER' && auth.role !== 'RESTAURANT') ||
        auth.scope === 'wingslab-driver-account') {
      logger.warn(`Socket connection rejected (missing/invalid token): ${socket.id}`);
      return next(new Error('UNAUTHORIZED'));
    }
    try {
      if (sessionOptions) {
        if (await checkSession(auth) !== 'valid') return next(new Error('UNAUTHORIZED'));
      } else {
        const user = await prisma.user.findUnique({
          where: { id: auth.sub },
          select: { status: true, role: true },
        });
        if (!user || user.role !== auth.role ||
            (user.status !== 'ACTIVE' && user.status !== 'SUSPENDED')) {
          return next(new Error('UNAUTHORIZED'));
        }
        if (!await businessPrincipalAllowed(prisma, auth)) return next(new Error('UNAUTHORIZED'));
      }
    } catch {
      return next(new Error('AUTH_VALIDATION_ERROR'));
    }
    socket.data.userId = auth.sub;
    socket.data.role = auth.role;
    if (sessionOptions) credentials.set(socket, { token: socket.handshake.auth?.token, auth });
    next();
  });

  io.on('connection', (socket: AuthenticatedSocket) => {
    logger.info(`User connected: ${socket.id}`);

    const credential = credentials.get(socket);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const disconnect = (reason: 'expired' | 'revoked') => {
      if (stopped) return;
      socket.emit('auth:session', { reason });
      socket.disconnect(true);
    };
    const scheduleExpiry = () => {
      const exp = credential?.auth.exp;
      if (typeof exp !== 'number' || !Number.isFinite(exp)) return;
      const remaining = exp * 1000 - Date.now();
      if (remaining <= 0) {
        disconnect('expired');
      } else {
        expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2147483647));
        expiryTimer.unref();
      }
    };
    const schedule = () => {
      if (!stopped && sessionOptions) {
        timer = setTimeout(() => { void revalidate(); }, sessionOptions.intervalMs);
        timer.unref();
      }
    };
    const revalidate = async () => {
      if (!credential || !sessionOptions || stopped) return;
      // Verify the original signed token again so its expiration is enforced.
      let current: SocketTokenPayload | null = null;
      try {
        current = verifyToken?.(credential.token) ?? null;
      } catch {
        // The verifier is expected to be a local, deterministic JWT verifier.
      }
      if (!current || current.sub !== credential.auth.sub || current.role !== credential.auth.role ||
          current.scope === 'wingslab-driver-account') {
        disconnect(typeof credential.auth.exp === 'number' && Date.now() >= credential.auth.exp * 1000
          ? 'expired' : 'revoked');
        return;
      }
      try {
        if (await checkSession(current) === 'invalid') {
          disconnect('revoked');
          return;
        }
      } catch {
        // A transient store failure must not masquerade as a revoked session.
        logger.warn(`Socket session revalidation unavailable: ${socket.id}`);
      }
      schedule();
    };
    if (credential) {
      scheduleExpiry();
      schedule();
    }

    // La sala siempre se deriva del token verificado; lo que envie el cliente se ignora.
    socket.on('join-room', () => {
      try {
        const room = getRoom(socket);
        if (!room) {
          logger.warn(`join-room without authenticated identity from ${socket.id}`);
          return;
        }
        socket.join(room);
        logger.info(`${socket.id} joined room ${room}`);
      } catch (error) {
        logger.error('Error in join-room handler', { socketId: socket.id, error });
      }
    });

    // Leave room
    socket.on('leave-room', () => {
      try {
        const room = getRoom(socket);
        if (!room) return;
        socket.leave(room);
        logger.info(`${socket.id} left room ${room}`);
      } catch (error) {
        logger.error('Error in leave-room handler', { socketId: socket.id, error });
      }
    });

    // Driver location update — solo el propio driver puede emitir su posicion.
    socket.on('driver:location', (data: unknown) => {
      try {
        if (socket.data.role !== 'DRIVER' || !socket.data.userId) {
          logger.warn(`driver:location rejected (not an authenticated driver): ${socket.id}`);
          return;
        }
        const location = data as { latitude?: number; longitude?: number } | null;
        if (
          location &&
          typeof location.latitude === 'number' &&
          Number.isFinite(location.latitude) &&
          typeof location.longitude === 'number' &&
          Number.isFinite(location.longitude)
        ) {
          // Location is published only through the authenticated order action,
          // which checks assignment and targets the customer/restaurant rooms.
          // Never broadcast a driver's coordinates to every connected session.
          return;
        }
      } catch (error) {
        logger.error('Error in driver:location handler', { socketId: socket.id, error });
      }
    });

    // Handle disconnection
    socket.on('disconnect', (reason: string) => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (expiryTimer) clearTimeout(expiryTimer);
      credentials.delete(socket);
      logger.info(`User disconnected: ${socket.id} (${reason})`);
    });

    // Error handling at socket level
    socket.on('error', (error: Error) => {
      logger.error(`Socket error for ${socket.id}:`, error);
    });
  });

  // Global error handling for the io server
  io.engine.on('connection_error', (error: Error) => {
    // Engine.IO errors can contain request/socket objects with circular
    // references. Passing the full object to the JSON logger can crash the
    // backend while rejecting an unauthenticated or malformed connection.
    logger.warn('Socket.io engine connection error', {
      code: typeof (error as Error & { code?: unknown }).code === 'string'
        ? (error as Error & { code: string }).code
        : 'UNKNOWN',
      message: typeof error?.message === 'string' ? error.message.slice(0, 240) : 'Unknown connection error',
    });
  });

  logger.info('Socket.io setup complete');
};

/**
 * Emit notification to specific user
 */
export const emitNotification = (
  io: SocketIOServer,
  userId: string,
  role: string,
  event: string,
  data: unknown,
  meta?: NotificationMeta
) => {
  try {
    const room = `${role}:${userId}`;
    const payload =
      typeof data === 'object' && data !== null
        ? {
            ...(data as Record<string, unknown>),
            meta: {
              requestId: meta?.requestId,
              orderId: meta?.orderId,
              event,
              emittedAt: new Date().toISOString(),
            },
          }
        : {
            data,
            meta: {
              requestId: meta?.requestId,
              orderId: meta?.orderId,
              event,
              emittedAt: new Date().toISOString(),
            },
          };

    io.to(room).emit(event, payload);
    logger.info('Notification emitted', {
      room,
      event,
      requestId: meta?.requestId,
      orderId: meta?.orderId,
    });
  } catch (error) {
    logger.error('Error emitting notification', {
      userId,
      role,
      event,
      error,
    });
  }
};
