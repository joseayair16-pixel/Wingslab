import { AppError } from '../errors/app-error';
import { hashToken } from '../utils/crypto';
import { getOrCreateDeliveryToken } from './delivery-token.service';
import { computeInTransitEta } from './order-workflow.service';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { PaymentMethod } from '@sadel/shared';
import { driverActiveOrderListSelect } from './order-selects';
import { generateDeliveryPin } from './delivery-pin';
import { lockOwnDeliveryOrder } from './own-delivery-lock';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { recordDeliveryConfirmation } from './delivery-confirmation-audit.service';
import { z } from 'zod';

function requireClaimVersion(body: any): string {
  const parsed = z.string().uuid().safeParse(body?.claimVersion);
  if (!parsed.success) throw new AppError(400, 'CLAIM_VERSION_REQUIRED', 'Se requiere la versión observada del reparto.');
  return parsed.data.toLowerCase();
}

// Never use a raw `include` here: `customer.user` would carry the password
// hash and the whole User row into HTTP responses. This is the reviewed
// driver-facing projection, passed to Prisma as `select`, never as `include`.
const select = {
  ...driverActiveOrderListSelect,
  restaurant: {
    select: { ...driverActiveOrderListSelect.restaurant.select, hasOwnDelivery: true, userId: true, contactPhone: true },
  },
  customer: { select: { user: { select: { ...driverActiveOrderListSelect.customer.select.user.select, id: true, lastName: true } } } },
};
function allowed(order: any) {
  if (!order) throw new AppError(404, 'DELIVERY_NOT_AUTHORIZED', 'Pedido de reparto propio no encontrado.');
  if (!order.restaurant.hasOwnDelivery || order.fulfillmentType !== 'DELIVERY' ||
      order.driverId || order.supportRestaurantId) {
    throw new AppError(409, 'INVALID_DELIVERY_MODE', 'Este enlace solo admite reparto propio.');
  }
  if (!['READY', 'IN_TRANSIT'].includes(order.status)) throw new AppError(409, 'INVALID_ORDER_STATE', 'El pedido no está disponible para reparto.');
}
export async function resolveOwnTicket(db: any, token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Enlace de reparto no válido.');
  const row = await db.deliveryToken.findUnique({ where: { token: hashToken(token) }, include: { order: { select } } });
  if (!row) throw new AppError(404, 'TOKEN_NOT_FOUND', 'El enlace de reparto ya no está disponible.');
  if (new Date(row.expiresAt) <= new Date()) throw new AppError(410, 'TOKEN_EXPIRED', 'El enlace de reparto venció.');
  allowed(row.order);
  if (!row.order.deliveredByRestaurant) throw new AppError(409, 'DELIVERY_NOT_PREPARED', 'El restaurante aún no asignó el reparto propio.');
  return row;
}
export async function prepareOwnDelivery(db: any, restaurantUserId: string, orderId: string) {
  return db.$transaction(async (tx: any) => {
    await lockOwnDeliveryOrder(tx, orderId);
    const order = await tx.order.findFirst({ where: { id: orderId, restaurant: { userId: restaurantUserId } }, select });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado para tu restaurante.');
    allowed(order);
    if (order.status !== 'READY') throw new AppError(409, 'INVALID_ORDER_STATE', 'Marca el pedido listo antes de generar el QR.');
    const claims = await tx.$queryRaw`
      SELECT "orderId" FROM "QrDeliveryClaim" WHERE "orderId" = ${orderId}
    `;
    if (claims.length) throw new AppError(409, 'CLAIM_CONFLICT', 'El pedido ya tiene un reclamo.');
    // Historical cancellation writers do not all take the advisory lock.
    // Acquire the row lock and reject a stale snapshot before creating a token.
    const updated = await tx.order.updateMany({
      where: {
        id: orderId, status: OrderStatus.READY, updatedAt: order.updatedAt,
        fulfillmentType: 'DELIVERY', driverId: null, supportRestaurantId: null,
      },
      data: {
        deliveredByRestaurant: true,
        ...(order.paymentMethod !== PaymentMethod.CASH && !order.deliveryPin
          ? { deliveryPin: order.handoverPin || generateDeliveryPin() } : {}),
      },
    });
    if (updated.count !== 1) throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió. Consulta su estado antes de volver a intentarlo.');
    const token = await getOrCreateDeliveryToken(tx, orderId);
    if (!order.deliveredByRestaurant) {
      await tx.orderTracking.create({ data: { orderId, status: 'READY', notes: 'Reparto propio asignado mediante QR.' } });
    }
    return { order: await tx.order.findUniqueOrThrow({ where: { id: orderId }, select }), token };
  });
}

/**
 * Locks the order and re-reads the bearer so every unclaimed action observes
 * the same snapshot. Claims must take the same order lock before inserting.
 */
async function lockedUnclaimedTicket(tx: any, token: string) {
  const initial = await resolveOwnTicket(tx, token);
  await lockOwnDeliveryOrder(tx, initial.order.id);
  const row = await resolveOwnTicket(tx, token);
  if (row.order.id !== initial.order.id) throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió.');
  const claims = await tx.$queryRaw`
    SELECT "orderId" FROM "QrDeliveryClaim" WHERE "orderId" = ${row.order.id}
    UNION ALL
    SELECT "orderId" FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${row.order.id}
  `;
  if (claims.length) throw new AppError(404, 'TOKEN_NOT_FOUND', 'El enlace de reparto ya no está disponible.');
  return row;
}

export async function readUnclaimedOwnTicket(db: any, token: string) {
  return db.$transaction(async (tx: any) => {
    const row = await lockedUnclaimedTicket(tx, token);
    return withoutDeliveryPins(row.order);
  });
}

// Preserve the public GET projection, but obtain it before releasing the
// shared claim lock. Do not expose the token or return this row directly.
export async function readUnclaimedPublicTicket(db: any, token: string) {
  return db.$transaction(async (tx: any) => {
    const authorized = await lockedUnclaimedTicket(tx, token);
    const row = await tx.deliveryToken.findUnique({
      where: { token: hashToken(token) },
      include: { order: { include: {
        items: { select: {
          id: true, quantity: true, weightG: true, specialInstructions: true,
          product: { select: { name: true, image: true } },
          options: { select: { name: true } },
        } },
        restaurant: { select: {
          name: true, contactPhone: true, businessType: true, address: true, latitude: true, longitude: true,
          hasOwnDelivery: true,
        } },
        supportRestaurant: { select: { id: true, name: true } },
        address: true,
        customer: { include: { user: { select: { id: true, name: true, lastName: true, phone: true } } } },
      } } },
    });
    if (!row || row.id !== authorized.id || row.order.id !== authorized.order.id) {
      throw new AppError(404, 'TOKEN_NOT_FOUND', 'El enlace de reparto ya no está disponible.');
    }
    if (new Date(row.expiresAt) <= new Date()) throw new AppError(410, 'TOKEN_EXPIRED', 'El enlace de reparto venció.');
    allowed(row.order);
    if (!row.order.deliveredByRestaurant) throw new AppError(409, 'DELIVERY_NOT_PREPARED', 'El restaurante aún no asignó el reparto propio.');
    return row;
  });
}

export async function unclaimedOwnDeliveryAction(db: any, token: string, action: 'start' | 'arrive' | 'location' | 'deliver', body: any = {}) {
  if (!['start', 'arrive', 'location', 'deliver'].includes(action)) {
    throw new AppError(400, 'DELIVERY_ACTION_BLOCKED', 'Operación no válida.');
  }
  return db.$transaction(async (tx: any) => {
    const row = await lockedUnclaimedTicket(tx, token);
    const result = await applyOwnDeliveryAction(tx, row.order, action, body, row.id);
    return { ...result, order: withoutDeliveryPins(result.order) };
  });
}

/**
 * Internal only. The caller must authenticate a DRIVER session with the
 * wingslab-driver-account scope. Do not expose while legacy QR handlers exist.
 */
export async function claimedOwnDeliveryAction(db: any, subject: string, token: string, action: 'start' | 'arrive' | 'location' | 'deliver', body: any = {}) {
  if (!subject) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
  const claimVersion = requireClaimVersion(body);
  return db.$transaction(async (tx: any) => {
    const initial = await resolveOwnTicket(tx, token);
    await lockOwnDeliveryOrder(tx, initial.order.id);
    const row = await resolveOwnTicket(tx, token);
    if (row.order.id !== initial.order.id) throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió.');
    const owners = await tx.$queryRaw`
      SELECT c."orderId", c."claimVersion" FROM "QrDeliveryClaim" c
      JOIN "Driver" d ON d."id" = c."driverId"
      JOIN "User" u ON u."id" = d."userId"
      JOIN "Restaurant" r ON r."id" = d."restaurantId"
      JOIN "User" ru ON ru."id" = r."userId"
      WHERE c."orderId" = ${row.order.id} AND u."id" = ${subject}
        AND r."id" = ${RESTAURANT_ID} AND r."id" = ${row.order.restaurantId}
        AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
        AND ru."status" = 'ACTIVE' AND ru."role" = 'RESTAURANT'
        AND u."status" = 'ACTIVE' AND u."role" = 'DRIVER' AND d."status" = 'ACTIVE'
      FOR UPDATE OF c, d, u, r, ru
    `;
    if (!owners[0]) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
    if (owners[0].claimVersion?.toLowerCase() !== claimVersion) throw new AppError(409, 'CLAIM_CHANGED', 'El reparto cambió; actualiza la información.');
    return applyOwnDeliveryAction(tx, row.order, action, body, row.id);
  });
}

/**
 * Internal primitives only. They are not safe to expose until the legacy
 * bearer routes and all competing writers have been integrated and tested.
 * The subject must come from a verified wingslab-driver-account session.
 */
async function lockedClaimedOrder(tx: any, subject: string, orderId: string, allowPreparing = false) {
  if (!subject || !orderId) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
  await lockOwnDeliveryOrder(tx, orderId);
  const owners = await tx.$queryRaw`
    SELECT c."orderId", c."claimVersion" FROM "QrDeliveryClaim" c
    JOIN "Order" o ON o."id" = c."orderId"
    JOIN "Driver" d ON d."id" = c."driverId" AND d."restaurantId" = o."restaurantId"
    JOIN "User" u ON u."id" = d."userId"
    JOIN "Restaurant" r ON r."id" = o."restaurantId"
    JOIN "User" ru ON ru."id" = r."userId"
    WHERE c."orderId" = ${orderId} AND u."id" = ${subject}
      AND r."id" = ${RESTAURANT_ID} AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
      AND ru."status" = 'ACTIVE' AND ru."role" = 'RESTAURANT'
      AND u."status" = 'ACTIVE' AND u."role" = 'DRIVER' AND d."status" = 'ACTIVE'
    FOR UPDATE OF c, o, d, u, r, ru
  `;
  if (!owners[0]) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
  const order = await tx.order.findUnique({ where: { id: orderId }, select });
  if (allowPreparing && order?.status === 'PREPARING') {
    if (!order.restaurant.hasOwnDelivery || order.fulfillmentType !== 'DELIVERY' || order.driverId || order.supportRestaurantId) {
      throw new AppError(409, 'INVALID_DELIVERY_MODE', 'Este enlace solo admite reparto propio.');
    }
  } else {
    allowed(order);
  }
  if (!order.deliveredByRestaurant) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
  return { order, claimVersion: owners[0].claimVersion as string };
}

// Never return order verification PINs to the driver.
function withoutDeliveryPins(order: any) {
  const { deliveryPin: _deliveryPin, handoverPin: _handoverPin, pickupPin: _pickupPin, ...safe } = order;
  return safe;
}

export async function readClaimedOwnDeliveryById(db: any, subject: string, orderId: string) {
  return db.$transaction(async (tx: any) => {
    const { order, claimVersion } = await lockedClaimedOrder(tx, subject, orderId, true);
    return { ...withoutDeliveryPins(order), claimVersion };
  });
}

export async function claimedOwnDeliveryActionById(db: any, subject: string, orderId: string, action: 'start' | 'arrive' | 'location' | 'deliver', body: any = {}) {
  if (!['start', 'arrive', 'location', 'deliver'].includes(action)) {
    throw new AppError(400, 'DELIVERY_ACTION_BLOCKED', 'Operación no válida.');
  }
  const claimVersion = requireClaimVersion(body);
  return db.$transaction(async (tx: any) => {
    const locked = await lockedClaimedOrder(tx, subject, orderId);
    if (locked.claimVersion?.toLowerCase() !== claimVersion) throw new AppError(409, 'CLAIM_CHANGED', 'El reparto cambió; actualiza la información.');
    const order = locked.order;
    const result = await applyOwnDeliveryAction(tx, order, action, body, null, subject);
    return { ...result, order: withoutDeliveryPins(result.order) };
  });
}

export async function completeUnassignedOwnDeliveryByRestaurant(
  db: any,
  restaurantUserId: string,
  orderId: string,
  body: { pin?: string; cashReceived?: boolean; emergency?: boolean; reason?: string } = {},
  options: { auditAccountConfirmation?: boolean } = {},
) {
  return db.$transaction(async (tx: any) => {
    await lockOwnDeliveryOrder(tx, orderId);
    const order = await tx.order.findFirst({
      where: { id: orderId, restaurant: { userId: restaurantUserId } },
      select,
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'No se encontró el pedido de este restaurante.');
    allowed(order);
    if (!order.deliveredByRestaurant) throw new AppError(409, 'DELIVERY_NOT_PREPARED', 'El restaurante aún no preparó el reparto propio.');
    if (order.status !== OrderStatus.IN_TRANSIT) throw new AppError(409, 'INVALID_ORDER_STATE', 'El pedido debe estar en camino para confirmar la entrega.');
    const reason = body.reason?.trim() || '';
    if (body.emergency && reason.length < 10) throw new AppError(400, 'EMERGENCY_REASON_REQUIRED', 'Describe el motivo de emergencia con al menos 10 caracteres.');
    if (!body.emergency && !order.driverArrivedAtCustomer) throw new AppError(409, 'ARRIVAL_REQUIRED', 'Registra primero la llegada al domicilio desde el QR de reparto.');
    if (order.paymentMethod === PaymentMethod.CASH && body.cashReceived !== true) {
      throw new AppError(400, 'CASH_CONFIRMATION_REQUIRED', 'Confirma que recibiste el efectivo del cliente.');
    }
    if (!body.emergency && order.paymentMethod !== PaymentMethod.CASH && (!order.deliveryPin || body.pin !== order.deliveryPin)) {
      throw new AppError(400, 'INVALID_PIN', 'El PIN del cliente no es correcto.');
    }

    const now = new Date();
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        restaurantId: order.restaurantId,
        driverId: null,
        status: OrderStatus.IN_TRANSIT,
        deliveredByRestaurant: true,
        updatedAt: order.updatedAt,
      },
      data: {
        status: OrderStatus.DELIVERED,
        deliveredAt: now,
        actualDeliveryTime: now,
        estimatedDeliveryTime: now,
        ...(order.paymentMethod === PaymentMethod.CASH
          ? { paymentStatus: PaymentStatus.COMPLETED, cashPaymentConfirmedAt: now }
          : {}),
      },
    });
    if (updated.count !== 1) throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió. Consulta su estado antes de volver a intentarlo.');

    // Opt-in is reserved for an account-enabled caller after its migration
    // interlock. Legacy restaurant completion must not depend on the table.
    if (options.auditAccountConfirmation) {
      await recordDeliveryConfirmation(tx, {
        orderId: order.id, restaurantId: order.restaurantId, actorUserId: restaurantUserId,
        actorType: body.emergency ? 'RESTAURANT_EMERGENCY' : 'RESTAURANT', confirmedAt: now,
      });
    }
    await tx.orderTracking.create({ data: { orderId: order.id, status: OrderStatus.DELIVERED, notes: body.emergency ? `Entrega confirmada por emergencia por el restaurante (${restaurantUserId}). Motivo: ${reason}` : 'Entrega propia confirmada por el restaurante con validación del domicilio y pago.' } });
    await tx.deliveryToken.deleteMany({ where: { orderId: order.id } });
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, select });
  });
}

async function applyOwnDeliveryAction(
  tx: any,
  order: any,
  action: 'start' | 'arrive' | 'location' | 'deliver',
  body: any,
  tokenRecordId: string | null,
  authenticatedDriverId?: string,
) {
  allowed(order);
  const now = new Date();
  const where = {
    id: order.id,
    restaurantId: order.restaurantId,
    status: order.status,
    updatedAt: order.updatedAt,
    driverId: null,
  };
  let data: any;
  let note: string | undefined;
  if (action === 'start') {
    if (order.status === OrderStatus.IN_TRANSIT) return { order, changed: false };
    data = {
      status: OrderStatus.IN_TRANSIT,
      pickedUpAt: now,
      inTransitAt: now,
      estimatedDeliveryTime: computeInTransitEta(order.restaurant, order),
    };
    note = 'Pedido recogido. Reparto propio en camino.';
  } else {
    if (order.status !== OrderStatus.IN_TRANSIT) throw new AppError(409, 'INVALID_ORDER_STATE', 'Primero recoge el pedido e inicia el reparto.');
    if (action === 'location') {
      const [lat, lng] = Array.isArray(body.coords) ? body.coords : [];
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        throw new AppError(400, 'INVALID_COORDINATES', 'Coordenadas no válidas.');
      }
      data = { lastDriverLatitude: lat, lastDriverLongitude: lng, lastDriverLocationAt: now };
    } else if (action === 'arrive') {
      if (order.driverArrivedAtCustomer) return { order, changed: false };
      data = { driverArrivedAtCustomer: now };
      note = 'DRIVER_ARRIVED';
    } else {
      if (!order.driverArrivedAtCustomer) throw new AppError(409, 'ARRIVAL_REQUIRED', 'Registra primero la llegada al domicilio.');
      if (order.paymentMethod === PaymentMethod.CASH && body.cashReceived !== true) {
        throw new AppError(400, 'CASH_CONFIRMATION_REQUIRED', 'Confirma que recibiste el efectivo del cliente.');
      }
      if (order.paymentMethod !== PaymentMethod.CASH && (!order.deliveryPin || body.pin !== order.deliveryPin)) {
        throw new AppError(400, 'INVALID_PIN', 'El PIN del cliente no es correcto.');
      }
      data = {
        status: OrderStatus.DELIVERED,
        deliveredAt: now,
        actualDeliveryTime: now,
        estimatedDeliveryTime: now,
        ...(order.paymentMethod === PaymentMethod.CASH
          ? { paymentStatus: PaymentStatus.COMPLETED, cashPaymentConfirmedAt: now }
          : {}),
      };
      note = 'Entrega confirmada por el repartidor propio.';
    }
  }

  const updated = await tx.order.updateMany({ where, data });
  if (updated.count !== 1) throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió. Consulta su estado antes de repetir.');
  if (action === 'deliver' && authenticatedDriverId) {
    await recordDeliveryConfirmation(tx, {
      orderId: order.id, restaurantId: order.restaurantId, actorUserId: authenticatedDriverId,
      actorType: 'AUTHENTICATED_DRIVER', confirmedAt: now,
    });
  }
  if (note) await tx.orderTracking.create({ data: { orderId: order.id, status: data.status || order.status, notes: note } });

  if (action === 'deliver') {
    if (tokenRecordId) await tx.deliveryToken.delete({ where: { id: tokenRecordId } });
    else await tx.deliveryToken.deleteMany({ where: { orderId: order.id } });
  }

  return { order: await tx.order.findUniqueOrThrow({ where: { id: order.id }, select }), changed: true };
}
