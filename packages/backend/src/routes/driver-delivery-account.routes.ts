import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { sendAppError } from '../errors/http';
import { claimQrDelivery } from '../services/qr-delivery-claim.service';
import { claimedOwnDeliveryActionById, readClaimedOwnDeliveryById } from '../services/own-delivery.service';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';
import { DRIVER_DELIVERY_MIGRATIONS, DRIVER_DELIVERY_REASSIGN_MIGRATIONS, DRIVER_DELIVERY_RELEASE_MIGRATIONS, hasAppliedMigrations } from '../services/delivery-migration-readiness';
import { releaseOwnDelivery } from '../services/delivery-release.service';
import { accountDeliverySecurityInterlockSatisfied } from './driver-delivery-account.interlock';
import { assignOwnDelivery, listRestaurantDeliveryAssignments, reassignOwnDelivery } from '../services/delivery-assignment.service';
import { authenticate, authorize, getAuthenticatedUser } from '../middleware/auth';
import { UserRole } from '@prisma/client';
import { validateDriverAccountSession } from '../services/driver-account-session.service';

export function driverDeliveryApiEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.WINGSLAB_DRIVER_DELIVERY_API_ENABLED === '1' &&
    env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION === '1' &&
    env.WINGSLAB_QR_CLAIM_MIGRATION_ENABLED === '1';
}

async function guard(request: FastifyRequest, reply: FastifyReply, enabled: boolean, checkReadiness = true) {
  reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
  if (!enabled) {
    return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
  }
  try {
    await request.jwtVerify();
    const user = request.user as { sub?: unknown; role?: unknown; scope?: unknown; sid?: unknown };
    if (typeof user.sub !== 'string' || !user.sub || user.role !== 'DRIVER' || user.scope !== 'wingslab-driver-account') throw new Error('Invalid scope');
  } catch {
    return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
  }
  try {
    const user = request.user as { sub: string; sid?: unknown };
    if (!await validateDriverAccountSession(user.sid, user.sub)) {
      return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
    }
  } catch {
    return reply.code(503).send({ success: false, error: { code: 'AUTH_UNAVAILABLE', message: 'No se pudo verificar la sesión.' } });
  }
  if (!checkReadiness) return;
  try {
    if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_MIGRATIONS)) throw new Error('Migration unavailable');
  } catch {
    return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
  }
}

function subject(request: FastifyRequest): string {
  return (request.user as { sub: string }).sub;
}

const idParams = z.object({ id: z.string().min(1).max(200) });
const actionParams = idParams.extend({ action: z.enum(['start', 'arrive', 'location', 'deliver']) });

export async function registerDriverDeliveryAccountRoutes(fastify: FastifyInstance): Promise<void> {
  // Capture once, just like the public QR routes; changing process.env later
  // cannot enable this API while the public routes remain in legacy mode.
  const enabled = driverDeliveryApiEnabled(process.env) && accountDeliverySecurityInterlockSatisfied();
  const reassignEnabled = enabled && process.env.WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB === '1';
  const releaseEnabled = enabled && (process.env.NODE_ENV !== 'production' ||
    (process.env.WINGSLAB_ENVIRONMENT === 'local' && process.env.WINGSLAB_PROFILE === 'container' &&
      process.env.WINGSLAB_RELEASE_LOCAL_PRODUCTION_MODE === '1') ||
    (process.env.WINGSLAB_ENVIRONMENT === 'staging' && process.env.WINGSLAB_PROFILE === 'railway' &&
      process.env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' && process.env.WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED === '1')) &&
    process.env.WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB === '1' &&
    process.env.WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED === '1';
  const options = { preHandler: (request: FastifyRequest, reply: FastifyReply) => guard(request, reply, enabled),
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  fastify.get('/wingslab/driver/delivery/available', options, async (request, reply) => {
    try {
      const orders = await prisma.$queryRaw<Array<{ id: string; orderReference: string | null; dailyCounter: number | null; status: string; neighborhood: string | null; city: string | null; restaurantLatitude: number | null; restaurantLongitude: number | null; createdAt: Date; cashToCollect: number | null; customerName: string; preparationDeadlineAt: Date | null; deliveryDistanceKm: number | null; paymentMethod: string; paymentStatus: string }>>`
        SELECT o."id", o."orderReference", o."dailyCounter", o."status",
          a."neighborhood", a."city", r."latitude" AS "restaurantLatitude", r."longitude" AS "restaurantLongitude", o."createdAt",
          NULLIF(TRIM(CONCAT_WS(' ', NULLIF(TRIM(cu."name"), ''), NULLIF(TRIM(cu."lastName"), ''))), '') AS "customerName",
          o."preparationDeadlineAt", o."deliveryDistanceKm",
          o."paymentMethod", o."paymentStatus",
          CASE WHEN o."paymentMethod" = 'CASH' AND o."paymentStatus" = 'PENDING'
            THEN o."totalAmount" ELSE NULL END AS "cashToCollect"
        FROM "Order" o
        LEFT JOIN "Address" a ON a."id" = o."addressId"
        JOIN "Customer" c ON c."id" = o."customerId"
        JOIN "User" cu ON cu."id" = c."userId"
        JOIN "Restaurant" r ON r."id" = o."restaurantId"
        JOIN "User" ru ON ru."id" = r."userId"
        JOIN "Driver" d ON d."restaurantId" = r."id"
        JOIN "User" u ON u."id" = d."userId"
        WHERE u."id" = ${subject(request)} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
          AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
          AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
          AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
          AND o."status" IN ('PREPARING', 'READY') AND o."fulfillmentType" = 'DELIVERY'
          AND o."driverId" IS NULL AND o."supportRestaurantId" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "QrDeliveryClaim" c WHERE c."orderId" = o."id")
        ORDER BY o."createdAt" ASC, o."id" ASC
      `;
      return reply.send({ success: true, data: orders });
    } catch (error) { return sendAppError(reply, error); }
  });

  fastify.post('/wingslab/driver/delivery/orders/:id/claim', options, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = z.object({}).strict().safeParse(request.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      const result = await assignOwnDelivery(prisma, params.data.id, { kind: 'driver', subject: subject(request) });
      return reply.send({ success: true, data: result });
    } catch (error) { return sendAppError(reply, error); }
  });

  const restaurantOptions = {
    preHandler: [
      async (_request: FastifyRequest, reply: FastifyReply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
        if (!enabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
      },
      authenticate, authorize([UserRole.RESTAURANT]),
      async (_request: FastifyRequest, reply: FastifyReply) => {
        try {
          if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_MIGRATIONS)) throw new Error('Migration unavailable');
        } catch {
          return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
        }
      },
    ],
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  };
  const releaseReadiness = async () => {
    try { return await hasAppliedMigrations(prisma, DRIVER_DELIVERY_RELEASE_MIGRATIONS); }
    catch { return false; }
  };
  const releaseUnavailable = (reply: FastifyReply) =>
    reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
  const releaseBody = z.object({ expectedVersion: z.string().uuid() }).strict();
  const capabilityOptions = {
    preHandler: [
      async (_request: FastifyRequest, reply: FastifyReply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
      },
      authenticate, authorize([UserRole.RESTAURANT]),
    ],
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  };
  fastify.get('/wingslab/restaurant/delivery/release-capability', capabilityOptions, async (request, reply) => {
    let available = false;
    if (releaseEnabled) {
      try {
        const restaurant = await prisma.restaurant.findFirst({
          where: { id: RESTAURANT_ID, userId: getAuthenticatedUser(request).sub, status: 'ACTIVE',
            hasOwnDelivery: true, user: { role: 'RESTAURANT', status: 'ACTIVE' } },
          select: { id: true },
        });
        available = !!restaurant && await releaseReadiness();
      } catch { /* fail closed */ }
    }
    return reply.send({ success: true, data: { enabled: available } });
  });
  fastify.get('/wingslab/driver/delivery/release-capability', {
    preHandler: (request: FastifyRequest, reply: FastifyReply) => guard(request, reply, true, false),
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    let available = false;
    if (releaseEnabled) {
      try {
        const rows = await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT d."id" FROM "Driver" d
          JOIN "User" u ON u."id" = d."userId"
          JOIN "Restaurant" r ON r."id" = d."restaurantId"
          JOIN "User" ru ON ru."id" = r."userId"
          WHERE u."id" = ${subject(request)} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
            AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
            AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
            AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
        `;
        available = rows.length === 1 && await releaseReadiness();
      } catch { /* fail closed */ }
    }
    return reply.send({ success: true, data: { enabled: available } });
  });
  const closedRelease = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    if (!releaseEnabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
  };
  const requireReleaseReadiness = async (_request: FastifyRequest, reply: FastifyReply) => {
    if (!await releaseReadiness()) return releaseUnavailable(reply);
  };
  for (const kind of ['restaurant', 'driver'] as const) {
    fastify.post(`/wingslab/${kind}/delivery/orders/:id/release`, {
      preHandler: kind === 'restaurant'
        ? [closedRelease, ...restaurantOptions.preHandler, requireReleaseReadiness]
        : [closedRelease, options.preHandler, requireReleaseReadiness],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    }, async (request, reply) => {
      const params = idParams.strict().safeParse(request.params);
      const body = releaseBody.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
      try {
        const actorSubject = kind === 'restaurant' ? getAuthenticatedUser(request).sub : subject(request);
        const result = await releaseOwnDelivery(prisma, params.data.id, { kind, subject: actorSubject }, body.data.expectedVersion);
        return reply.send({ success: true, data: result });
      } catch (error) { return sendAppError(reply, error); }
    });
  }
  fastify.get('/wingslab/restaurant/delivery/reassignment-capability', {
    preHandler: [
      async (_request: FastifyRequest, reply: FastifyReply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
      },
      authenticate, authorize([UserRole.RESTAURANT]),
    ],
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    let available = false;
    if (reassignEnabled) {
      try {
        const restaurant = await prisma.restaurant.findFirst({
          where: { id: RESTAURANT_ID, userId: getAuthenticatedUser(request).sub, status: 'ACTIVE',
            hasOwnDelivery: true, user: { role: 'RESTAURANT', status: 'ACTIVE' } },
          select: { id: true },
        });
        available = !!restaurant && await hasAppliedMigrations(prisma, DRIVER_DELIVERY_REASSIGN_MIGRATIONS);
      } catch {
        // An unavailable ledger must never be interpreted as authorization.
      }
    }
    return reply.send({ success: true, data: { enabled: available } });
  });
  fastify.get('/wingslab/restaurant/delivery/assignments', restaurantOptions, async (request, reply) => {
    try {
      const assignments = await listRestaurantDeliveryAssignments(prisma, getAuthenticatedUser(request).sub);
      return reply.send({ success: true, data: assignments });
    } catch (error) { return sendAppError(reply, error); }
  });
  fastify.post('/wingslab/restaurant/delivery/orders/:id/assign', restaurantOptions, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = z.object({ driverId: z.string().min(1).max(200) }).strict().safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      const result = await assignOwnDelivery(prisma, params.data.id, { kind: 'restaurant', subject: getAuthenticatedUser(request).sub, driverId: body.data.driverId });
      if (result.notificationUserId) {
        await sendPushNotification(result.notificationUserId, {
          title: '🛵 Nuevo pedido asignado',
          body: 'Tienes un reparto asignado. Abre la app de reparto para revisarlo.',
          icon: '/app-icon-192.png',
          badge: '/badge.png',
          vibrate: [500, 200, 500, 200, 500],
          requireInteraction: true,
          tag: `delivery-assignment-${params.data.id}`,
          nativeRing: false,
          data: { orderId: params.data.id, event: 'delivery:assigned', url: '/reparto/' },
        }).catch(() => request.log.warn('No se pudo enviar el aviso de reparto'));
      }
      return reply.send({ success: true, data: { orderId: result.orderId } });
    } catch (error) { return sendAppError(reply, error); }
  });
  fastify.post('/wingslab/restaurant/delivery/orders/:id/reassign', {
    ...restaurantOptions,
    preHandler: [
      async (_request: FastifyRequest, reply: FastifyReply) => {
        if (!reassignEnabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
      },
      ...restaurantOptions.preHandler,
      async (_request: FastifyRequest, reply: FastifyReply) => {
        try {
          if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_REASSIGN_MIGRATIONS)) throw new Error('Migration unavailable');
        } catch {
          return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
        }
      },
    ],
  }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = z.object({ driverId: z.string().min(1).max(200), expectedVersion: z.string().uuid() }).strict().safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      const result = await reassignOwnDelivery(prisma, params.data.id, getAuthenticatedUser(request).sub, body.data.driverId, body.data.expectedVersion);
      if (result.notificationUserId) {
        await sendPushNotification(result.notificationUserId, {
          title: '🛵 Nuevo pedido asignado',
          body: 'Tienes un reparto asignado. Abre la app de reparto para revisarlo.',
          icon: '/app-icon-192.png',
          badge: '/badge.png',
          vibrate: [500, 200, 500, 200, 500],
          requireInteraction: true,
          tag: `delivery-assignment-${params.data.id}`,
          nativeRing: false,
          data: { orderId: params.data.id, event: 'delivery:assigned', url: '/reparto/' },
        }).catch(() => request.log.warn('No se pudo enviar el aviso de reparto'));
      }
      return reply.send({ success: true, data: { orderId: result.orderId, claimVersion: result.claimVersion } });
    } catch (error) { return sendAppError(reply, error); }
  });
  fastify.post('/wingslab/driver/delivery/claim', options, async (request, reply) => {
    const body = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      const claim = await claimQrDelivery(prisma, subject(request), body.data.token);
      return reply.send({ success: true, data: { orderId: claim.orderId } });
    } catch (error) { return sendAppError(reply, error); }
  });

  fastify.get('/wingslab/driver/delivery/orders', options, async (request, reply) => {
    try {
      // Each detail request repeats authorization under lock.
      const orders = await prisma.$queryRaw<Array<{ id: string; claimVersion: string }>>`
        SELECT o."id", c."claimVersion" FROM "QrDeliveryClaim" c
        JOIN "Order" o ON o."id" = c."orderId"
        JOIN "Driver" d ON d."id" = c."driverId" AND d."restaurantId" = o."restaurantId"
        JOIN "User" u ON u."id" = d."userId"
        JOIN "Restaurant" r ON r."id" = o."restaurantId"
        JOIN "User" ru ON ru."id" = r."userId"
        WHERE u."id" = ${subject(request)} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
          AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
          AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
          AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
          AND o."status" IN ('PREPARING', 'READY', 'IN_TRANSIT') AND o."fulfillmentType" = 'DELIVERY'
          AND o."deliveredByRestaurant" = true AND o."driverId" IS NULL AND o."supportRestaurantId" IS NULL
        ORDER BY c."claimedAt" ASC
      `;
      return reply.send({ success: true, data: orders });
    } catch (error) { return sendAppError(reply, error); }
  });

  fastify.get('/wingslab/driver/delivery/orders/:id', options, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PARAMS', message: 'Datos inválidos.' } });
    try {
      const order = await readClaimedOwnDeliveryById(prisma, subject(request), params.data.id);
      return reply.send({ success: true, data: {
        id: order.id, claimVersion: order.claimVersion, orderReference: order.orderReference, dailyCounter: order.dailyCounter,
        status: order.status, driverArrivedAtCustomer: order.driverArrivedAtCustomer,
        totalAmount: order.totalAmount, deliveryFee: order.deliveryFee, paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus, deliveryAddress: order.address, notes: order.notes,
        items: order.items,
        restaurant: { name: order.restaurant.name, phone: order.restaurant.contactPhone,
          address: order.restaurant.address, latitude: order.restaurant.latitude, longitude: order.restaurant.longitude },
        customer: { name: order.customer.user.name, lastName: order.customer.user.lastName, phone: order.customer.user.phone },
      } });
    } catch (error) { return sendAppError(reply, error); }
  });

  fastify.post('/wingslab/driver/delivery/orders/:id/:action', options, async (request, reply) => {
    const params = actionParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PARAMS', message: 'Datos inválidos.' } });
    const body = z.object({ claimVersion: z.string().uuid() }).passthrough().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ success: false, error: { code: 'CLAIM_VERSION_REQUIRED', message: 'Se requiere la versión observada del reparto.' } });
    try {
      const result = await claimedOwnDeliveryActionById(prisma, subject(request), params.data.id, params.data.action, body.data);
      if (result.changed) {
        const order = result.order;
        const action = params.data.action;
        const event = { start: 'order:in-transit', arrive: 'order:driver-arrived', location: 'order:driver-location', deliver: 'order:delivered' }[action];
        const payload = { orderId: order.id, status: order.status, updatedAt: order.updatedAt,
          ...(action === 'location' ? { latitude: order.lastDriverLatitude, longitude: order.lastDriverLongitude } : {}) };
        emitNotification(fastify.io, order.customer.user.id, 'CUSTOMER', event, payload, { orderId: order.id });
        emitNotification(fastify.io, order.restaurant.userId, 'RESTAURANT', event, payload, { orderId: order.id });
        if (action !== 'location') {
          const content = action === 'deliver'
            ? { title: '¡Pedido entregado!', body: 'Gracias por elegir WingsLab. ¡Que disfrutes tu pedido!', vibrate: [800, 200, 800], requireInteraction: true }
            : action === 'start'
              ? { title: '¡Tu pedido va en camino! 🛵', body: 'Tu pedido ya salió del restaurante y va en camino a tu domicilio.', vibrate: [500, 200, 500], requireInteraction: false }
              : { title: '¡Tu repartidor ha llegado! 🛵', body: 'El repartidor ya está en tu domicilio con tu pedido. ¡Sal a recibirlo!', vibrate: [500, 200, 500], requireInteraction: true };
          void sendPushNotification(order.customer.user.id, {
            ...content,
            icon: '/app-icon-192.png', badge: '/badge.png',
            tag: `order-${order.id}`,
            data: { orderId: order.id, event, url: `/?orderId=${order.id}` },
          }).catch(err => fastify.log.error({ err, orderId: order.id, action }, 'No se pudo enviar el push de estado al comensal'));
        }
      }
      return reply.send({ success: true, data: { id: result.order.id, status: result.order.status, paymentStatus: result.order.paymentStatus } });
    } catch (error) { return sendAppError(reply, error); }
  });
}
