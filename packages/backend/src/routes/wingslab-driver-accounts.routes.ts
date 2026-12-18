import { UserRole } from '@prisma/client';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../config/database';
import { getRedis } from '../config/redis';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { authenticate, authorize, getAuthenticatedUser } from '../middleware/auth';
import { createDriverAccountSession, DRIVER_ACCESS_SECONDS, rotateDriverAccountSession, revokeDriverAccountSession, revokeDriverAccountSessionByRefresh, validateDriverAccountSession } from '../services/driver-account-session.service';
import { revokeAllSessionsForUser } from '../services/session-revocation.service';

const password = z.string().min(5).refine(value => Buffer.byteLength(value, 'utf8') <= 72);
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  lastName: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()).optional(),
  phone: z.string().regex(/^\d{10}$/),
  password,
}).strict();
const loginSchema = z.object({
  phone: z.string().regex(/^\d{10}$/),
  password: z.string().min(1).refine(value => Buffer.byteLength(value, 'utf8') <= 72),
}).strict();
const editSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: z.string().regex(/^\d{10}$/).optional(),
}).strict().refine(value => Object.keys(value).length > 0);
const driverSelect = {
  id: true, status: true, availability: true, createdAt: true,
  user: { select: { id: true, name: true, lastName: true, email: true, phone: true, status: true } },
} as const;

// A fixed dummy hash ensures unknown accounts still perform bcrypt work.
const dummyHash = '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxUyxQxI6jY2m2kTz7sjjT0aY6K';
const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.status(status).send({ success: false, error: { code, message } });

async function restaurantFor(request: FastifyRequest) {
  const user = getAuthenticatedUser(request);
  return prisma.restaurant.findFirst({
    where: { id: RESTAURANT_ID, userId: user.sub, status: 'ACTIVE', user: { role: 'RESTAURANT', status: 'ACTIVE' } },
    select: { id: true, region: true },
  });
}

// Separate IP and account limits also apply to loopback; Redis failure fails closed.
async function loginAllowed(ip: string, phone: string): Promise<boolean> {
  const redis = getRedis();
  const keys = [ip, phone].map((v, i) =>
    `wingslab:driver-login:${i}:${crypto.createHash('sha256').update(v).digest('hex')}`);
  // Atomic fixed window: later attempts must not extend the lockout. Repair
  // keys without expiry as well, including leftovers from older deployments.
  const script = `local n = redis.call('INCR', KEYS[1])
    if n == 1 or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], 900) end
    return n`;
  const counts = await Promise.all(keys.map(async key => {
    const count = await redis.eval(script, 1, key);
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) throw new Error('Rate limit unavailable');
    return count;
  }));
  return counts[0] <= 30 && counts[1] <= 10;
}

export async function registerWingslabDriverAccountRoutes(app: FastifyInstance) {
  const ownerGuard = [authenticate, authorize([UserRole.RESTAURANT])];

  app.post('/wingslab/restaurant/drivers', { preHandler: ownerGuard, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
    const restaurant = await restaurantFor(request);
    if (!restaurant) return fail(reply, 403, 'FORBIDDEN', 'Restaurante no autorizado o inactivo.');
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'Datos de repartidor inválidos.');
    const { name, lastName, email, phone, password: plain } = parsed.data;
    try {
      // Email uniqueness is global; phone uniqueness is per role, including legacy rows.
      const existing = await prisma.user.findFirst({
        where: { OR: [
          ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }] : []),
          { role: 'DRIVER', OR: [{ phone }, { phoneNormalized: phone }] },
        ] },
        select: { id: true },
      });
      if (existing) return fail(reply, 409, 'ACCOUNT_EXISTS', 'El correo o teléfono ya está registrado.');
      const hash = await bcrypt.hash(plain, 12);
      const user = await prisma.user.create({
        data: {
          name, lastName, email: email ?? null, phone, phoneNormalized: phone, password: hash,
          role: 'DRIVER', status: 'ACTIVE', region: restaurant.region,
          driver: { create: { restaurantId: restaurant.id, region: restaurant.region, status: 'ACTIVE', availability: 'OFFLINE' } },
        },
        select: { driver: { select: driverSelect } },
      });
      return reply.status(201).send({ success: true, data: user.driver });
    } catch (error: any) {
      if (error?.code === 'P2002') return fail(reply, 409, 'ACCOUNT_EXISTS', 'El correo o teléfono ya está registrado.');
      return fail(reply, 503, 'ACCOUNT_UNAVAILABLE', 'No se pudo crear la cuenta.');
    }
  });

  app.get('/wingslab/restaurant/drivers', { preHandler: ownerGuard }, async (request, reply) => {
    const restaurant = await restaurantFor(request);
    if (!restaurant) return fail(reply, 403, 'FORBIDDEN', 'Restaurante no autorizado o inactivo.');
    const drivers = await prisma.driver.findMany({ where: { restaurantId: restaurant.id }, select: driverSelect, orderBy: { createdAt: 'desc' } });
    const userIds = drivers.map(driver => driver.user.id);
    const deliveryStats = userIds.length ? await prisma.deliveryConfirmationAudit.groupBy({
      by: ['actorUserId'],
      where: {
        restaurantId: restaurant.id,
        actorUserId: { in: userIds },
        actorType: 'AUTHENTICATED_DRIVER',
        order: { restaurantId: restaurant.id, status: 'DELIVERED' },
      },
      _count: { _all: true },
      _max: { confirmedAt: true },
    }) : [];
    const statsByUser = new Map(deliveryStats.map(row => [row.actorUserId, row]));
    return { success: true, data: drivers.map(driver => ({
      ...driver,
      deliveriesConfirmed: statsByUser.get(driver.user.id)?._count._all ?? 0,
      lastDeliveryAt: statsByUser.get(driver.user.id)?._max.confirmedAt ?? null,
    })) };
  });

  app.get<{ Params: { id: string }; Querystring: { cursor?: string } }>('/wingslab/restaurant/drivers/:id/deliveries', { preHandler: ownerGuard }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const restaurant = await restaurantFor(request);
    if (!restaurant) return fail(reply, 403, 'FORBIDDEN', 'Restaurante no autorizado o inactivo.');
    const query = z.object({ cursor: z.string().min(1).max(100).optional() }).strict().safeParse(request.query);
    if (!query.success) return fail(reply, 400, 'INVALID_INPUT', 'Paginación inválida.');
    const driver = await prisma.driver.findFirst({
      where: { id: request.params.id, restaurantId: restaurant.id, user: { role: 'DRIVER' } },
      select: { userId: true },
    });
    if (!driver) return fail(reply, 404, 'NOT_FOUND', 'Repartidor no encontrado.');
    const where = {
      restaurantId: restaurant.id, actorUserId: driver.userId, actorType: 'AUTHENTICATED_DRIVER' as const,
      order: { restaurantId: restaurant.id, status: 'DELIVERED' as const },
    };
    if (query.data.cursor) {
      const cursor = await prisma.deliveryConfirmationAudit.findFirst({
        where: { ...where, orderId: query.data.cursor }, select: { orderId: true },
      });
      if (!cursor) return fail(reply, 400, 'INVALID_INPUT', 'Paginación inválida. Actualiza el historial.');
    }
    const records = await prisma.deliveryConfirmationAudit.findMany({
      where,
      select: { orderId: true, confirmedAt: true, order: { select: { orderReference: true, dailyCounter: true } } },
      orderBy: [{ confirmedAt: 'desc' }, { orderId: 'desc' }],
      take: 21,
      ...(query.data.cursor ? { cursor: { orderId: query.data.cursor }, skip: 1 } : {}),
    });
    const page = records.slice(0, 20);
    return { success: true, data: {
      deliveries: page.map(record => ({ id: record.orderId, reference: record.order.orderReference,
        dailyCounter: record.order.dailyCounter, confirmedAt: record.confirmedAt })),
      nextCursor: records.length > 20 ? page[page.length - 1].orderId : null,
    } };
  });

  app.patch<{ Params: { id: string } }>('/wingslab/restaurant/drivers/:id', { preHandler: ownerGuard }, async (request, reply) => {
    const restaurant = await restaurantFor(request);
    if (!restaurant) return fail(reply, 403, 'FORBIDDEN', 'Restaurante no autorizado o inactivo.');
    const parsed = editSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'Datos de repartidor inválidos.');
    try {
      const result = await prisma.$transaction(async tx => {
        const driver = await tx.driver.findFirst({
          where: { id: request.params.id, restaurantId: restaurant.id, user: { role: 'DRIVER' } },
          select: { userId: true },
        });
        if (!driver) return { kind: 'not-found' as const };
        const { name, lastName, phone } = parsed.data;
        if (phone) {
          const duplicate = await tx.user.findFirst({
            where: { id: { not: driver.userId }, role: 'DRIVER', OR: [{ phone }, { phoneNormalized: phone }] },
            select: { id: true },
          });
          if (duplicate) return { kind: 'duplicate' as const };
        }
        const updated = await tx.user.updateMany({
          where: { id: driver.userId, role: 'DRIVER', driver: { id: request.params.id, restaurantId: restaurant.id } },
          data: { name, lastName, ...(phone ? { phone, phoneNormalized: phone } : {}) },
        });
        if (updated.count !== 1) return { kind: 'not-found' as const };
        const data = await tx.driver.findFirst({
          where: { id: request.params.id, restaurantId: restaurant.id, userId: driver.userId },
          select: driverSelect,
        });
        return data ? { kind: 'ok' as const, data } : { kind: 'not-found' as const };
      }, { isolationLevel: 'Serializable' });
      if (result.kind === 'not-found') return fail(reply, 404, 'NOT_FOUND', 'Repartidor no encontrado.');
      if (result.kind === 'duplicate') return fail(reply, 409, 'ACCOUNT_EXISTS', 'El teléfono ya está registrado.');
      return { success: true, data: result.data };
    } catch (error: any) {
      if (error?.code === 'P2002') return fail(reply, 409, 'ACCOUNT_EXISTS', 'El teléfono ya está registrado.');
      return fail(reply, 503, 'ACCOUNT_UNAVAILABLE', 'No se pudo actualizar la cuenta.');
    }
  });

  app.delete<{ Params: { id: string } }>('/wingslab/restaurant/drivers/:id', { preHandler: ownerGuard }, async (request, reply) => {
    const restaurant = await restaurantFor(request);
    if (!restaurant) return fail(reply, 403, 'FORBIDDEN', 'Restaurante no autorizado o inactivo.');
    const driver = await prisma.driver.findFirst({ where: { id: request.params.id, restaurantId: restaurant.id }, select: { userId: true } });
    if (!driver) return fail(reply, 404, 'NOT_FOUND', 'Repartidor no encontrado.');
    const changed = await prisma.$transaction(async tx => {
      const result = await tx.driver.updateMany({
        where: { id: request.params.id, restaurantId: restaurant.id, userId: driver.userId },
        data: { status: 'INACTIVE', availability: 'OFFLINE' },
      });
      if (result.count !== 1) return false;
      await tx.user.updateMany({ where: { id: driver.userId, role: 'DRIVER' }, data: { status: 'INACTIVE' } });
      await revokeAllSessionsForUser(driver.userId, tx);
      return true;
    });
    if (!changed) return fail(reply, 404, 'NOT_FOUND', 'Repartidor no encontrado.');
    return { success: true };
  });

  app.post('/auth/wingslab-driver/login', { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'Datos de acceso inválidos.');
    try {
      if (!await loginAllowed(request.ip, parsed.data.phone)) return fail(reply, 429, 'RATE_LIMITED', 'Demasiados intentos. Intenta más tarde.');
    } catch {
      return fail(reply, 503, 'AUTH_UNAVAILABLE', 'No se pudo verificar el límite de acceso.');
    }
    try {
      const users = await prisma.user.findMany({
        where: { role: 'DRIVER', OR: [{ phoneNormalized: parsed.data.phone }, { phone: parsed.data.phone }] },
        take: 2,
        select: { id: true, password: true, status: true, driver: { select: { id: true, status: true, restaurantId: true, restaurant: { select: { status: true, user: { select: { status: true, role: true } } } } } } },
      });
      const user = users.length === 1 ? users[0] : null;
      const matches = await bcrypt.compare(parsed.data.password, user?.password || dummyHash);
      if (!matches || !user || user.status !== 'ACTIVE' || user.driver?.status !== 'ACTIVE' ||
          user.driver.restaurantId !== RESTAURANT_ID || user.driver.restaurant?.status !== 'ACTIVE' ||
          user.driver.restaurant.user.status !== 'ACTIVE' || user.driver.restaurant.user.role !== 'RESTAURANT') {
        return fail(reply, 401, 'INVALID_CREDENTIALS', 'Credenciales inválidas o cuenta no disponible.');
      }
      const session = await createDriverAccountSession(user.id, user.password);
      if (!session) return fail(reply, 401, 'INVALID_CREDENTIALS', 'Credenciales inválidas o cuenta no disponible.');
      const token = app.jwt.sign({ sub: user.id, role: 'DRIVER', scope: 'wingslab-driver-account', sid: session.id }, { expiresIn: DRIVER_ACCESS_SECONDS });
      return { success: true, data: { token, expiresIn: DRIVER_ACCESS_SECONDS, refreshToken: session.refreshToken, refreshExpiresAt: session.refreshExpiresAt.toISOString() } };
    } catch {
      return fail(reply, 503, 'AUTH_UNAVAILABLE', 'No se pudo iniciar sesión.');
    }
  });

  app.post('/auth/wingslab-driver/refresh', { config: { rateLimit: { max: 60, timeWindow: '15 minutes' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const parsed = z.object({ refreshToken: z.string().length(43), activity: z.boolean().optional() }).strict().safeParse(request.body);
    if (!parsed.success) return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
    try {
      const session = await rotateDriverAccountSession(parsed.data.refreshToken, parsed.data.activity === true);
      if (!session) return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
      const token = app.jwt.sign({ sub: session.userId, role: 'DRIVER', scope: 'wingslab-driver-account', sid: session.id }, { expiresIn: DRIVER_ACCESS_SECONDS });
      return { success: true, data: { token, expiresIn: DRIVER_ACCESS_SECONDS, refreshToken: session.refreshToken,
        refreshExpiresAt: session.refreshExpiresAt.toISOString(), absoluteExpiresAt: session.absoluteExpiresAt.toISOString() } };
    } catch {
      return fail(reply, 503, 'AUTH_UNAVAILABLE', 'No se pudo renovar la sesión.');
    }
  });

  app.post('/auth/wingslab-driver/logout', { config: { rateLimit: { max: 60, timeWindow: '15 minutes' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    let principal: { sub?: unknown; role?: unknown; scope?: unknown; sid?: unknown } | null = null;
    try { principal = await request.jwtVerify(); } catch { /* An expired access token may use the refresh credential. */ }
    try {
      if (principal && typeof principal.sub === 'string' && principal.sub && principal.role === 'DRIVER' &&
          principal.scope === 'wingslab-driver-account' && typeof principal.sid === 'string' && /^[0-9a-f-]{36}$/.test(principal.sid)) {
        await revokeDriverAccountSession(principal.sid, principal.sub);
        return { success: true };
      }
      const parsed = z.object({ refreshToken: z.string().length(43) }).strict().safeParse(request.body);
      if (parsed.success && await revokeDriverAccountSessionByRefresh(parsed.data.refreshToken)) return { success: true };
      return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
    } catch {
      return fail(reply, 503, 'AUTH_UNAVAILABLE', 'No se pudo cerrar la sesión.');
    }
  });

  app.get('/auth/wingslab-driver/me', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    let principal: { sub: string; role: string; scope: string; sid: string };
    try { principal = await request.jwtVerify(); } catch { return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.'); }
    if (!principal.sub || principal.role !== 'DRIVER' || principal.scope !== 'wingslab-driver-account') {
      return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
    }
    try {
      if (!await validateDriverAccountSession(principal.sid, principal.sub)) return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
    } catch {
      return fail(reply, 503, 'AUTH_UNAVAILABLE', 'No se pudo verificar la sesión.');
    }
    const driver = await prisma.driver.findFirst({
      where: { userId: principal.sub, restaurantId: RESTAURANT_ID, status: 'ACTIVE',
        user: { role: 'DRIVER', status: 'ACTIVE' },
        restaurant: { status: 'ACTIVE', user: { role: 'RESTAURANT', status: 'ACTIVE' } } },
      select: driverSelect,
    });
    if (!driver) return fail(reply, 401, 'UNAUTHORIZED', 'Sesión inválida o expirada.');
    return { success: true, data: driver };
  });
}
