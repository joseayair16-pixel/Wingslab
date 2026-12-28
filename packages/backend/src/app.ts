import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyJwt from '@fastify/jwt';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyCompress from '@fastify/compress';
import Fastify, { FastifyInstance } from 'fastify';
import { Server as SocketIOServer } from 'socket.io';
import crypto from 'node:crypto';
import http from 'http';
import { createAdapter } from '@socket.io/redis-adapter';

import './config/env';
import { validateEnvironment } from './config/env';
import { assertJobsDisabled } from './config/isolation';
import { assertServiceIdentityVerified, isHermeticTest } from './config/env';
import { configuredJobSelection, JobSelection, startSelectedJobs, validateJobSelection } from './jobs/policy';
import { prisma } from './config/database';
import { getRedis } from './config/redis';
import { errorHandler } from './middleware/error.handler';
import { setupRoutes } from './routes';
import { registerDriverWebRoutes } from './routes/driver-web.routes';
import { registerSingleRestaurantBoundary } from './middleware/single-restaurant';
import { setupSocketIO } from './services/socket.service';
import { verifySocketAccountSession } from './services/account-session.service';
import { setupNotificationSubscribers } from './subscribers/notification.subscriber';
import { buildRequestContext, getOrCreateRequestContext } from './utils/request-context';
import { logger } from './utils/logger';
import { registerOrderReviewTimeout, startOrderTimeoutJob } from './jobs/order-timeout.job';
import { startRestaurantHoursJob } from './jobs/restaurant-hours.job';
import { startDriverPickupAlertJob } from './jobs/driver-pickup-alert.job';
import { startStuckOrderJob } from './jobs/stuck-order.job';
import { startOwnDeliveryTimeoutJob } from './jobs/own-delivery-timeout.job';
import { startPickupReadyJob } from './jobs/pickup-ready.job';
import { startCustomerPickupReminderJob } from './jobs/customer-pickup-reminder.job';
import { startCustomerArrivalReminderJob } from './jobs/customer-arrival-reminder.job';
import { startOverduePreparationJob } from './jobs/overdue-preparation.job';
import { startScheduledDeliveryReminderJob } from './jobs/scheduled-delivery-reminder.job';
import { startCleanupOrphanMediaJob } from './jobs/cleanup-orphan-media.job';
import { startCleanupPushSubscriptionsJob } from './jobs/cleanup-push-subscriptions.job';
import { startNotificationRetryJob } from './jobs/notification-retry.job';
import { reconcileSubmittedCheckoutPayments, sweepExpiredCheckoutPayments } from './services/checkout-payment-intent';
import { settleVerifiedCheckoutPayment } from './services/checkout-settlement.service';
import { dispatchCheckoutKitchenOutbox } from './services/checkout-kitchen-outbox';
import { processCheckoutRefundOutbox } from './services/checkout-refund-outbox';
import { processManualReviewRefundOutbox } from './services/checkout-manual-review-refund-outbox';
import { startOrderRingJob } from './jobs/order-ring.job';
import { requestLifecycleLogLevel } from './utils/request-logging';

declare module 'fastify' {
  interface FastifyInstance {
    io: SocketIOServer;
  }
}

type BuildAppOptions = {
  enableRateLimit?: boolean;
  enableSocketIO?: boolean;
  // Los trabajos de fondo (jobs/crons) acceden a la BD al arrancar. En tests
  // se desactivan para que el suite sea hermético y no dependa de Postgres.
  enableJobs?: boolean;
  jobs?: JobSelection;
};

const NODE_ENV = process.env.NODE_ENV || 'development';

function configuredCorsOrigins(): string[] {
  const configured = process.env.CORS_ORIGIN?.trim();
  if (!configured || configured === '*') {
    if (NODE_ENV === 'production') {
      throw new Error('[WingsLab] Production requires explicit CORS_ORIGIN values; wildcard CORS is forbidden.');
    }
    return ['*'];
  }
  const origins = configured.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!origins.length || origins.includes('*') || new Set(origins).size !== origins.length) {
    throw new Error('[WingsLab] CORS_ORIGIN must be an explicit, unique origin list.');
  }
  return origins;
}

// Fail-fast: sin JWT_SECRET la firma de tokens es predecible = toma de cuentas total.
function jwtSecret(): string {
  // La configuración local inyecta WINGSLAB_JWT_SECRET; aceptamos ambos nombres
  // para que el secreto sea estable entre reinicios. Si no, los tokens de
  // registro y sesión se invalidarían en cada despliegue del backend.
  const configured = process.env.JWT_SECRET || process.env.WINGSLAB_JWT_SECRET;
  if (!configured) {
    if (NODE_ENV === 'production') {
      throw new Error('FATAL: JWT_SECRET is required in production.');
    }
    console.warn('[AUTH] JWT_SECRET no configurado — generando secreto efimero de desarrollo. Las sesiones se invalidan al reiniciar.');
  }

  // Nunca usar un secreto hardcodeado. En desarrollo, si falta, se genera uno
  // aleatorio por proceso (sesiones efímeras, seguro por defecto).
  return configured || crypto.randomBytes(32).toString('hex');
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const { enableRateLimit = true, enableSocketIO = true, enableJobs = false } = options;
  assertJobsDisabled(enableJobs);
  const requestedJobs = options.jobs || configuredJobSelection();
  validateJobSelection(requestedJobs);
  assertServiceIdentityVerified();
  if (!isHermeticTest()) validateEnvironment();
  const JWT_SECRET = jwtSecret();

  const httpServer = http.createServer();

  const fastify = Fastify({
    logger: NODE_ENV === 'development',
    bodyLimit: 10485760,
    requestTimeout: 30000,
    // Close idle keep-alive sockets with a FIN instead of destroying them.
    // Dev proxies (Next rewrites) reuse pooled sockets; an abrupt reset makes
    // the next request fail with ECONNRESET/500 even though the backend is up.
    forceCloseConnections: false,
    // La app de reparto en su propio origen llama a `/api/...`; el backend
    // expone sus rutas en la raíz, igual que el rewrite de Next en Amplify.
    rewriteUrl: (req) => {
      const url = req.url || '/';
      if (url === '/api' || url.startsWith('/api?')) return `/${url.slice(4)}`;
      return url.startsWith('/api/') ? url.slice(4) : url;
    },
    // Local runtime trusts only the fixed edge relay. Railway trusts exactly
    // the single ingress hop; do not expose the service port outside Railway's
    // proxy, or a client could spoof X-Forwarded-For and evade rate limits.
    trustProxy: process.env.WINGSLAB_PROFILE === 'railway'
      ? (_address, hop) => hop === 0
      : (address, hop) => hop === 0 && address === '172.30.240.30',
    serverFactory: (handler) => {
      httpServer.on('request', (req, res) => {
        if (req.url?.startsWith('/socket.io')) {
          return;
        }
        handler(req, res);
      });
      return httpServer;
    },
  });

  registerSingleRestaurantBoundary(fastify);
  await fastify.register(fastifyHelmet, {
    // Los frontends (3102/3103/3104) cargan imágenes y media desde este origen.
    // `same-origin` bloquearía los <img> cross-origin con NotSameOrigin.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // The API serves JSON, not executable HTML; keep this policy strict.
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: process.env.WINGSLAB_PROFILE === 'railway'
          ? ["'self'", ...configuredCorsOrigins()]
          : ["'self'", "https:", "wss:", "ws:"],
      },
    },
  });

  await fastify.register(fastifyCompress, {
    global: true,
    threshold: 1024,
  });

  await fastify.register(fastifyCors, {
    origin: (origin, cb) => {
      const allowedOrigins = configuredCorsOrigins();
      if (!origin || allowedOrigins.includes('*')) {
        cb(null, true);
      } else if (allowedOrigins.includes(origin)) {
        cb(null, true);
      } else {
        // An untrusted browser origin should receive no CORS permission, not
        // turn a normal rejected preflight into an unhandled 500 response.
        cb(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });

  await fastify.register(fastifyJwt, {
    secret: JWT_SECRET,
    sign: {
      expiresIn: '7d',
    },
  });

  if (enableRateLimit) {
    await fastify.register(fastifyRateLimit, {
      max: Number(process.env.RATE_LIMIT_MAX || 300),
      timeWindow: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
      cache: 10000,
      allowList: ['127.0.0.1'],
      redis: getRedis(),
      keyGenerator: (request) => {
        return request.ip;
      },
    });
  }

  if (enableSocketIO) {
    // Socket.io se adjunta directamente al httpServer que Fastify comparte por
    // serverFactory (el mismo que ya enruta /socket.io fuera de fastify). Esto
    // elimina la dependencia fastify-socket.io, que no soporta Fastify 5.
    fastify.decorate(
      'io',
      new SocketIOServer(httpServer, {
        cors: {
          origin: configuredCorsOrigins(),
          credentials: true,
        },
        pingInterval: 10000,
        pingTimeout: 5000,
      })
    );
  }

  fastify.addHook('onRequest', async (request, reply) => {
    const requestContext = getOrCreateRequestContext(request);

    reply.header('x-request-id', requestContext.requestId);
    if (requestLifecycleLogLevel(NODE_ENV, 200) === 'info') {
      logger.info('Request started', buildRequestContext(request));
    }
  });

  fastify.addHook('onResponse', async (request, reply) => {
    const requestContext = getOrCreateRequestContext(request);
    const context = buildRequestContext(request);
    const durationMs = Date.now() - requestContext.startedAt;

    reply.header('x-request-id', requestContext.requestId);

    const meta = { ...context, statusCode: reply.statusCode, durationMs };
    const level = requestLifecycleLogLevel(NODE_ENV, reply.statusCode);
    if (level === 'info') {
      logger.info('Request completed', meta);
    } else if (level === 'error') {
      logger.error('Request failed', meta);
    } else if (level === 'warn') {
      logger.warn('Request rejected', meta);
    }
  });

  if (enableSocketIO) {
    if (process.env.REDIS_URL) {
      try {
        const redisClient = getRedis();
        const subClient = redisClient.duplicate();
        fastify.io.adapter(createAdapter(redisClient, subClient));
        logger.info('[Redis] Socket.io Redis adapter configured');
      } catch (err) {
        logger.warn('[Redis] Adapter falló — socket.io sin Redis (1 instancia)');
      }
    } else {
      logger.info('[Redis] REDIS_URL no configurado — socket.io sin adapter');
    }

    setupSocketIO(fastify.io, (token) => {
      if (typeof token !== 'string' || !token) {
        return null;
      }
      try {
        const payload = fastify.jwt.verify<{ sub: string; role: string; scope?: unknown; sid?: unknown; exp?: unknown }>(token);
        if (!payload?.sub || !payload?.role) {
          return null;
        }
        return { sub: payload.sub, role: payload.role, scope: payload.scope, sid: payload.sid, exp: payload.exp };
      } catch {
        return null;
      }
    }, {
      // Todo token de comensal/restaurante debe estar ligado a una sesión viva.
      // Los access tokens legacy sin `sid` se rechazan (relogin obligatorio).
      checkSession: async (auth) =>
        await verifySocketAccountSession(auth.sid, auth.sub, auth.role) ? 'valid' : 'invalid',
      intervalMs: 30_000,
    });
    setupNotificationSubscribers(fastify);
  }

  fastify.addHook('preClose', async () => {
    // Upgraded sockets must disconnect before Fastify waits for HTTP to close.
    if (enableSocketIO && fastify.io) fastify.io.engine.close();
  });

  fastify.addHook('onClose', async () => {
    if (enableSocketIO && fastify.io) {
      await fastify.io.close();
    }
  });

  // Un cuerpo vacío con `Content-Type: application/json` (p. ej. un DELETE
  // enviado por un cliente web que fija la cabecera siempre) es válido y se
  // trata como `{}` en lugar de responder 400 FST_ERR_CTP_EMPTY_JSON_BODY.
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    if (raw.trim() === '') return done(null, {});
    return fastify.getDefaultJsonParser('error', 'error')(request, raw, done);
  });

  await setupRoutes(fastify);
  // Enable only after the checkout intent migration is deployed.
  if (process.env.WINGSLAB_CHECKOUT_RESERVATION_SWEEP === 'true') {
    let running: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (running) return;
      running = sweepExpiredCheckoutPayments(prisma, (err, intentId) => {
        fastify.log.error({ err, intentId }, 'No se pudo liberar la reserva de pago');
      }).catch(err => {
        fastify.log.error({ err }, 'No se pudieron consultar las reservas vencidas');
      }).then(async () => {
        await reconcileSubmittedCheckoutPayments(
          prisma,
          process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN || '',
          {
            onVerified: (intentId, order) => settleVerifiedCheckoutPayment(prisma, fastify.io, intentId, order, err => {
              fastify.log.error({ err, intentId }, 'Pedido pagado reconciliado; pendiente de entregar a cocina');
            }),
            onError: (err, intentId) => {
              fastify.log.error({ err, intentId }, 'No se pudo conciliar el intento de pago; se reintentará');
            },
          },
        );
        await dispatchCheckoutKitchenOutbox(prisma, fastify.io, (err, orderId) => {
          fastify.log.error({ err, orderId }, 'No se pudo entregar el pedido pagado a cocina; se reintentará');
        });
        await processCheckoutRefundOutbox(prisma, process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN, (err, orderId) => {
          fastify.log.error({ err, orderId }, 'No se pudo confirmar un reembolso de tarjeta; se reintentará');
        });
        await processManualReviewRefundOutbox(prisma, process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN, (err, intentId) => {
          fastify.log.error({ err, intentId }, 'No se pudo confirmar un reembolso en revisión manual; se reintentará');
        });
      }).catch(err => {
        fastify.log.error({ err }, 'No se pudieron procesar entregas de pedidos pagados');
      }).finally(() => { running = undefined; });
    }, 60_000);
    timer.unref();
    fastify.addHook('onClose', async () => {
      clearInterval(timer);
      await running;
    });
  }
  startSelectedJobs(requestedJobs, {
    orderTimeout: () => startOrderTimeoutJob(fastify),
    orderReviewTimeout: () => registerOrderReviewTimeout(fastify),
    restaurantHours: () => startRestaurantHoursJob(fastify),
    driverPickupAlert: () => startDriverPickupAlertJob(fastify),
    stuckOrder: () => startStuckOrderJob(fastify),
    pickupReady: () => startPickupReadyJob(fastify), ownDeliveryTimeout: () => startOwnDeliveryTimeoutJob(fastify),
    customerPickupReminder: () => startCustomerPickupReminderJob(fastify), customerArrivalReminder: () => startCustomerArrivalReminderJob(fastify),
    overduePreparation: () => startOverduePreparationJob(fastify), scheduledDeliveryReminder: () => startScheduledDeliveryReminderJob(fastify), cleanupOrphanMedia: () => startCleanupOrphanMediaJob(),
    cleanupPushSubscriptions: () => startCleanupPushSubscriptionsJob(), notificationRetry: () => startNotificationRetryJob(),
    orderRing: () => startOrderRingJob(),
  });

  fastify.setErrorHandler(errorHandler);

  fastify.get('/health', async (_request, reply) => {
    const redis = getRedis();
    const [dbOk, redisOk] = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      redis.ping(),
    ]);

    const ioStatus = fastify.io?.listeners?.('connection')?.length
      ? 'healthy'
      : 'no_listeners';

    const healthy = dbOk.status === 'fulfilled' && redisOk.status === 'fulfilled';
    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      db: dbOk.status === 'fulfilled' ? 'healthy' : 'unreachable',
      redis: redisOk.status === 'fulfilled' ? 'healthy' : 'unreachable',
      socketio: ioStatus,
      timestamp: new Date().toISOString(),
      environment: NODE_ENV,
      uptime: process.uptime(),
    });
  });

  registerDriverWebRoutes(fastify);

  return fastify;
}
