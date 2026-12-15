import type { PrismaClient } from '@prisma/client';
import { listManualReviewPayments, listManualReviewPaymentsPage, resolveManualReviewPayment } from './checkout-manual-review';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const OWN_RESTAURANT = 'restaurant-1';
const OTHER_RESTAURANT = 'restaurant-2';
const OWN_INTENT = '8148d68d-73eb-4365-b96c-be7d555f7aee';
const FOREIGN_INTENT = '2f9a5f2c-6f4b-4d5a-9c3e-7b21a1e0abcd';

const sharedRows = [
  {
    id: OWN_INTENT, customerId: 'customer-1', amountCents: 14000, providerOrderId: 'provider-1',
    declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date(NOW.getTime() - 2000),
    restaurantId: OWN_RESTAURANT, state: 'MANUAL_REVIEW', reviewDecision: null,
  },
  {
    id: FOREIGN_INTENT, customerId: 'customer-2', amountCents: 9000, providerOrderId: 'provider-2',
    declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date(NOW.getTime() - 1000),
    restaurantId: OTHER_RESTAURANT, state: 'MANUAL_REVIEW', reviewDecision: null,
  },
];

/** Mock que aplica el filtro de restaurante como lo haría la base de datos. */
function scopedFindMany() {
  return jest.fn(async (args: { where: { restaurantId: string; state: string; reviewDecision: unknown } }) =>
    sharedRows
      .filter((row) =>
        row.restaurantId === args.where.restaurantId &&
        row.state === args.where.state &&
        row.reviewDecision === args.where.reviewDecision)
      .map((row) => ({
        id: row.id, customerId: row.customerId, amountCents: row.amountCents,
        providerOrderId: row.providerOrderId, declineReason: row.declineReason, createdAt: row.createdAt,
      })));
}

beforeEach(() => {
  jest.useFakeTimers({ toFake: ['Date'] });
  jest.setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('la bandeja solo muestra los intentos del restaurante autenticado', async () => {
  const findMany = scopedFindMany();
  const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;

  const mine = await listManualReviewPayments(db, OWN_RESTAURANT);
  expect(mine.map((item) => item.intentId)).toEqual([OWN_INTENT]);
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { restaurantId: OWN_RESTAURANT, state: 'MANUAL_REVIEW', reviewDecision: null },
  }));

  const theirs = await listManualReviewPayments(db, OTHER_RESTAURANT);
  expect(theirs.map((item) => item.intentId)).toEqual([FOREIGN_INTENT]);
  expect(theirs).not.toEqual(mine);
});

test('la página siguiente usa keyset estable y mantiene el filtro de restaurante y revisión abierta', async () => {
  const findMany = jest.fn().mockResolvedValue([
    {
      id: FOREIGN_INTENT, customerId: 'customer-2', amountCents: 9000, providerOrderId: 'provider-2',
      declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date(NOW.getTime() - 3000),
    },
  ]);
  const db = {
    checkoutPaymentIntent: { findMany, count: jest.fn() },
  } as unknown as PrismaClient;

  const firstCursor = Buffer.from(JSON.stringify({
    createdAt: new Date(NOW.getTime() - 2000).toISOString(), id: OWN_INTENT,
  })).toString('base64url');
  const page = await listManualReviewPaymentsPage(db, OWN_RESTAURANT, { cursor: firstCursor, limit: 1 });

  expect(page).toMatchObject({ status: 'ok', items: [{ intentId: FOREIGN_INTENT }], nextCursor: null });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: {
      restaurantId: OWN_RESTAURANT,
      state: 'MANUAL_REVIEW',
      reviewDecision: null,
      OR: [
        { createdAt: { lt: new Date(NOW.getTime() - 2000) } },
        { createdAt: new Date(NOW.getTime() - 2000), id: { lt: OWN_INTENT } },
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 2,
  }));
  expect(db.checkoutPaymentIntent.count).not.toHaveBeenCalled();
});

test('rechaza cursores malformados sin consultar la base', async () => {
  const findMany = jest.fn();
  const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;
  await expect(listManualReviewPaymentsPage(db, OWN_RESTAURANT, { cursor: 'not-a-cursor' }))
    .resolves.toEqual({ status: 'invalid_cursor' });
  expect(findMany).not.toHaveBeenCalled();
});

test('la bandeja rechaza resolver un intento que pertenece a otro restaurante', async () => {
  const foreign = sharedRows.find((row) => row.id === OWN_INTENT)!;
  const tx = {
    checkoutPaymentIntent: {
      findUnique: jest.fn().mockResolvedValue({ ...foreign, restaurantId: OTHER_RESTAURANT }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    manualReviewRefund: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    auditLog: { create: jest.fn().mockResolvedValue(undefined) },
  };
  const db = { $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)) } as unknown as PrismaClient;

  const result = await resolveManualReviewPayment(db, {
    intentId: OWN_INTENT,
    restaurantId: OWN_RESTAURANT,
    decision: 'refund',
    actorUserId: 'staff-1',
    note: '  fuera de horario  ',
    ipAddress: '127.0.0.1',
  });

  expect(result).toEqual({ status: 'not_found' });
  expect(tx.checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
  expect(tx.manualReviewRefund.createMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});
