import { FastifyInstance } from 'fastify';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { countDriverConfirmationsToday } from '../services/delivery-confirmation-audit.service';
import { DRIVER_DELIVERY_COUNT_MIGRATIONS, hasAppliedMigrations } from '../services/delivery-migration-readiness';
import { driverDeliveryApiEnabled } from './driver-delivery-account.routes';
import { accountDeliverySecurityInterlockSatisfied } from './driver-delivery-account.interlock';
import { validateDriverAccountSession } from '../services/driver-account-session.service';
import { z } from 'zod';
import { Prisma } from '@prisma/client';

const historyQuery = z.object({
  limit: z.string().regex(/^(?:[1-9]|[1-4][0-9]|50)$/).optional(),
  cursor: z.string().min(1).max(200).optional(),
}).strict();
const summaryQuery = z.object({ period: z.enum(['day', 'week', 'month']) }).strict();

export async function registerDriverDeliveryCountRoutes(app: FastifyInstance): Promise<void> {
  const enabled = driverDeliveryApiEnabled(process.env) && accountDeliverySecurityInterlockSatisfied();
  app.get('/wingslab/driver/delivery/history/summary', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    if (!enabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
    let user: { sub?: unknown; role?: unknown; scope?: unknown; sid?: unknown };
    try {
      await request.jwtVerify();
      user = request.user as typeof user;
      if (typeof user.sub !== 'string' || !user.sub || user.role !== 'DRIVER' || user.scope !== 'wingslab-driver-account') throw new Error();
    } catch {
      return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
    }
    const query = summaryQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      if (!await validateDriverAccountSession(user.sid, user.sub)) {
        return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      }
      if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_COUNT_MIGRATIONS)) throw new Error('Migration unavailable');
      const drivers = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT d."id" FROM "Driver" d
        JOIN "User" u ON u."id" = d."userId"
        JOIN "Restaurant" r ON r."id" = d."restaurantId"
        JOIN "User" ru ON ru."id" = r."userId"
        WHERE u."id" = ${user.sub} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
          AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
          AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
          AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
      `;
      if (drivers.length !== 1) return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      // confirmedAt is a UTC timestamp without time zone. Convert local calendar
      // boundaries to the same representation; week starts on Monday.
      const period = query.data.period;
      const rows = await prisma.$queryRaw<Array<{ count: bigint; start: Date; end: Date }>>`
        WITH local_time AS (
          SELECT CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City' AS now
        ), local_bounds AS (
          SELECT date_trunc(${period}::text, now) AS start,
            date_trunc(${period}::text, now) + CASE ${period}::text
              WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '1 week' ELSE interval '1 month' END AS "end"
          FROM local_time
        ), bounds AS (
          SELECT (start AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'UTC' AS start,
                 ("end" AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'UTC' AS "end"
          FROM local_bounds
        )
        SELECT b.start, b."end", count(a."orderId")::bigint AS count
        FROM bounds b LEFT JOIN "DeliveryConfirmationAudit" a
          ON a."restaurantId" = ${RESTAURANT_ID} AND a."actorUserId" = ${user.sub}
          AND a."actorType" = 'AUTHENTICATED_DRIVER'
          AND a."confirmedAt" >= b.start AND a."confirmedAt" < b."end"
        GROUP BY b.start, b."end"
      `;
      const { start, end } = rows[0];
      const count = Number(rows[0].count);
      if (!Number.isSafeInteger(count)) throw new Error('Delivery count exceeds safe integer range');
      return reply.send({ success: true, data: { period, count, start: start.toISOString(), end: end.toISOString() } });
    } catch {
      return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
    }
  });
  app.get('/wingslab/driver/delivery/count-today', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    if (!enabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
    let user: { sub?: unknown; role?: unknown; scope?: unknown; sid?: unknown };
    try {
      await request.jwtVerify();
      user = request.user as typeof user;
      if (typeof user.sub !== 'string' || !user.sub || user.role !== 'DRIVER' || user.scope !== 'wingslab-driver-account') throw new Error();
    } catch {
      return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
    }
    try {
      if (!await validateDriverAccountSession(user.sid, user.sub)) {
        return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      }
      if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_COUNT_MIGRATIONS)) throw new Error('Migration unavailable');
      const drivers = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT d."id" FROM "Driver" d
        JOIN "User" u ON u."id" = d."userId"
        JOIN "Restaurant" r ON r."id" = d."restaurantId"
        JOIN "User" ru ON ru."id" = r."userId"
        WHERE u."id" = ${user.sub} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
          AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
          AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
          AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
      `;
      if (drivers.length !== 1) return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      const count = await countDriverConfirmationsToday(prisma, {
        restaurantId: RESTAURANT_ID, actorUserId: user.sub as string, timeZone: 'America/Mexico_City',
      });
      return reply.send({ success: true, data: { count } });
    } catch {
      return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
    }
  });

  app.get('/wingslab/driver/delivery/history', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    if (!enabled) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'No disponible.' } });
    let user: { sub?: unknown; role?: unknown; scope?: unknown; sid?: unknown };
    try {
      await request.jwtVerify();
      user = request.user as typeof user;
      if (typeof user.sub !== 'string' || !user.sub || user.role !== 'DRIVER' || user.scope !== 'wingslab-driver-account') throw new Error();
    } catch {
      return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
    }
    const query = historyQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD', message: 'Datos inválidos.' } });
    try {
      if (!await validateDriverAccountSession(user.sid, user.sub)) {
        return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      }
      if (!await hasAppliedMigrations(prisma, DRIVER_DELIVERY_COUNT_MIGRATIONS)) throw new Error('Migration unavailable');
      const drivers = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT d."id" FROM "Driver" d
        JOIN "User" u ON u."id" = d."userId"
        JOIN "Restaurant" r ON r."id" = d."restaurantId"
        JOIN "User" ru ON ru."id" = r."userId"
        WHERE u."id" = ${user.sub} AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
          AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID}
          AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
          AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
      `;
      if (drivers.length !== 1) return reply.code(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Sesión inválida.' } });
      const limit = Number(query.data.limit ?? '20');
      const cursor = query.data.cursor ?? null;
      const cursorFilter = cursor === null ? Prisma.empty : Prisma.sql`
          AND (a."confirmedAt", a."orderId") < (
            SELECT c."confirmedAt", c."orderId" FROM "DeliveryConfirmationAudit" c
            WHERE c."orderId" = ${cursor} AND c."restaurantId" = ${RESTAURANT_ID}
              AND c."actorUserId" = ${user.sub} AND c."actorType" = 'AUTHENTICATED_DRIVER'
          )`;
      const rows = await prisma.$queryRaw<Array<{ orderId: string; orderReference: string | null; dailyCounter: number | null; confirmedAt: Date }>>(Prisma.sql`
        SELECT a."orderId", o."orderReference", o."dailyCounter", a."confirmedAt"
        FROM "DeliveryConfirmationAudit" a
        JOIN "Order" o ON o."id" = a."orderId" AND o."restaurantId" = a."restaurantId"
        WHERE a."restaurantId" = ${RESTAURANT_ID} AND a."actorUserId" = ${user.sub}
          AND a."actorType" = 'AUTHENTICATED_DRIVER'
          ${cursorFilter}
        ORDER BY a."confirmedAt" DESC, a."orderId" DESC
        LIMIT ${limit + 1}
      `);
      const items = rows.slice(0, limit);
      return reply.send({ success: true, data: { items, nextCursor: rows.length > limit ? items[items.length - 1].orderId : null } });
    } catch {
      return reply.code(503).send({ success: false, error: { code: 'DELIVERY_UNAVAILABLE', message: 'Reparto no disponible.' } });
    }
  });
}
