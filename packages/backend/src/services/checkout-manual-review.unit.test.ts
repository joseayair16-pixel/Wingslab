import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import {
  decodeManualReviewCursor,
  encodeManualReviewCursor,
  listManualReviewPayments,
  listManualReviewPaymentsPage,
  manualReviewRefundIdempotencyKey,
  resolveManualReviewPayment,
} from './checkout-manual-review';

const INTENT_ID = '8148d68d-73eb-4365-b96c-be7d555f7aee';
const OTHER_INTENT_ID = '2f9a5f2c-6f4b-4d5a-9c3e-7b21a1e0abcd';
const RESTAURANT_ID = 'restaurant-1';

function fixture(intent: Record<string, unknown> = {}) {
  const tx = {
    checkoutPaymentIntent: {
      findUnique: jest.fn().mockResolvedValue({
        restaurantId: RESTAURANT_ID, state: 'MANUAL_REVIEW', reviewDecision: null,
        providerOrderId: 'provider-1', ...intent,
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    manualReviewRefund: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    auditLog: { create: jest.fn().mockResolvedValue(undefined) },
  };
  const db = { $transaction: jest.fn(fn => fn(tx)) } as unknown as PrismaClient;
  return { db, tx };
}

beforeEach(() => jest.clearAllMocks());

test('la bandeja solo expone intentos sin resolver del restaurante con datos mínimos', async () => {
  const row = {
    id: INTENT_ID, customerId: 'customer-1', amountCents: 14000,
    providerOrderId: 'provider-1', declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date('2026-01-01T00:00:00Z'),
  };
  const findMany = jest.fn().mockResolvedValue([row]);
  const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;

  await expect(listManualReviewPayments(db, RESTAURANT_ID)).resolves.toEqual([{
    intentId: INTENT_ID, amountCents: 14000,
    declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: row.createdAt,
  }]);
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { restaurantId: RESTAURANT_ID, state: 'MANUAL_REVIEW', reviewDecision: null },
    take: 100,
  }));
  // No customer/provider IDs, snapshot (address/phone), or stock data leave the service.
  expect(JSON.stringify(findMany.mock.calls[0][0].select)).not.toMatch(/customerId|providerOrderId|snapshot|stock/);
});

describe('paginación segura de la bandeja', () => {
  const row = (id: string, iso: string) => ({
    id, customerId: 'customer-1', amountCents: 14000, providerOrderId: `provider-${id}`,
    declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date(iso),
  });

  test('el cursor es opaco, estable y se rechaza si está malformado', () => {
    const cursor = encodeManualReviewCursor({ createdAt: '2026-01-01T00:00:00.000Z', id: INTENT_ID });
    expect(cursor).not.toContain(INTENT_ID);
    expect(decodeManualReviewCursor(cursor)).toEqual({ createdAt: '2026-01-01T00:00:00.000Z', id: INTENT_ID });
    for (const bad of ['', 'no-es-base64', Buffer.from('{}').toString('base64url'),
      Buffer.from(JSON.stringify({ createdAt: 'no-fecha', id: INTENT_ID })).toString('base64url'),
      Buffer.from(JSON.stringify({ createdAt: '2026-01-01T00:00:00Z', id: 1 })).toString('base64url')]) {
      expect(decodeManualReviewCursor(bad)).toBeNull();
    }
  });

  test('con cursor usa keyset sobre (createdAt, id), limita y emite nextCursor', async () => {
    const first = row(INTENT_ID, '2026-01-01T00:00:00.000Z');
    const boundary = encodeManualReviewCursor({ createdAt: first.createdAt.toISOString(), id: first.id });
    const older = row(OTHER_INTENT_ID, '2025-12-31T00:00:00.000Z');
    const oldest = row('11111111-2222-4333-8444-555555555555', '2025-12-30T00:00:00.000Z');
    const findMany = jest.fn().mockResolvedValue([older, oldest]);
    const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;

    const result = await listManualReviewPaymentsPage(db, RESTAURANT_ID, { limit: 1, cursor: boundary });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0].intentId).toBe(OTHER_INTENT_ID);
    expect(result.items[0]).not.toHaveProperty('customerId');
    expect(result.items[0]).not.toHaveProperty('providerOrderId');
    expect(result.nextCursor).not.toBeNull();
    expect(decodeManualReviewCursor(result.nextCursor!)).toEqual({
      createdAt: older.createdAt.toISOString(), id: OTHER_INTENT_ID,
    });
    expect(result.total).toBeNull();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        restaurantId: RESTAURANT_ID, state: 'MANUAL_REVIEW', reviewDecision: null,
        OR: [
          { createdAt: { lt: new Date(first.createdAt.toISOString()) } },
          { createdAt: new Date(first.createdAt.toISOString()), id: { lt: INTENT_ID } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 2,
    }));
    expect(JSON.stringify(findMany.mock.calls[0][0].select)).not.toMatch(/snapshot|stock/);
  });

  test('sin más filas el nextCursor es null y no hay datos inventados', async () => {
    const findMany = jest.fn().mockResolvedValue([row(INTENT_ID, '2026-01-01T00:00:00.000Z')]);
    const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;
    const cursor = encodeManualReviewCursor({ createdAt: '2025-12-31T00:00:00.000Z', id: '00000000-0000-0000-0000-000000000000' });

    const result = await listManualReviewPaymentsPage(db, RESTAURANT_ID, { limit: 5, cursor });

    expect(result).toMatchObject({ status: 'ok', nextCursor: null, total: null });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6 }));
  });

  test('un cursor inválido falla cerrado sin consultar la base', async () => {
    const findMany = jest.fn();
    const db = { checkoutPaymentIntent: { findMany } } as unknown as PrismaClient;
    await expect(listManualReviewPaymentsPage(db, RESTAURANT_ID, { cursor: 'basura' }))
      .resolves.toEqual({ status: 'invalid_cursor' });
    expect(findMany).not.toHaveBeenCalled();
  });

  test('con offset usa skip/take y devuelve el total sin cursor', async () => {
    const findMany = jest.fn().mockResolvedValue([row(INTENT_ID, '2026-01-01T00:00:00.000Z')]);
    const count = jest.fn().mockResolvedValue(7);
    const db = { checkoutPaymentIntent: { findMany, count } } as unknown as PrismaClient;

    const result = await listManualReviewPaymentsPage(db, RESTAURANT_ID, { limit: 2, offset: 4 });

    expect(result).toMatchObject({ status: 'ok', total: 7, nextCursor: null });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 4, take: 2 }));
    expect(count).toHaveBeenCalledWith({
      where: { restaurantId: RESTAURANT_ID, state: 'MANUAL_REVIEW', reviewDecision: null },
    });
  });
});

test('la clave de idempotencia es estable, válida y distinta por intento', () => {
  const key = manualReviewRefundIdempotencyKey(INTENT_ID);
  expect(z.string().uuid().parse(key)).toBe(key);
  expect(manualReviewRefundIdempotencyKey(INTENT_ID)).toBe(key);
  expect(manualReviewRefundIdempotencyKey(OTHER_INTENT_ID)).not.toBe(key);
});

test('refund crea un solo outbox con clave estable y deja auditoría del personal', async () => {
  const { db, tx } = fixture();
  const result = await resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'refund',
    actorUserId: 'staff-1', note: '  acreditado fuera de horario  ', ipAddress: '127.0.0.1',
  });

  expect(result).toMatchObject({ status: 'resolved', intentId: INTENT_ID, decision: 'refund' });
  expect(tx.checkoutPaymentIntent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: INTENT_ID, restaurantId: RESTAURANT_ID, state: 'MANUAL_REVIEW', reviewDecision: null },
    data: expect.objectContaining({
      state: 'REFUND_PENDING', reviewDecision: 'REFUND', reviewedBy: 'staff-1',
      reviewNote: 'acreditado fuera de horario',
    }),
  }));
  expect(tx.manualReviewRefund.createMany).toHaveBeenCalledTimes(1);
  expect(tx.manualReviewRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({
      intentId: INTENT_ID, restaurantId: RESTAURANT_ID, providerOrderId: 'provider-1',
      idempotencyKey: manualReviewRefundIdempotencyKey(INTENT_ID),
    }),
    skipDuplicates: true,
  }));
  expect(tx.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      userId: 'staff-1', action: 'MANUAL_REVIEW_REFUND_REQUESTED',
      entity: 'CheckoutPaymentIntent', entityId: INTENT_ID, ipAddress: '127.0.0.1',
    }),
  });
});

test('repetir la misma decisión es idempotente: no reencola ni vuelve a auditar', async () => {
  const outboxId = 'outbox-1';
  const { db, tx } = fixture({
    state: 'REFUND_PENDING', reviewDecision: 'REFUND',
  });
  tx.manualReviewRefund.findUnique.mockResolvedValue({ id: outboxId });

  const result = await resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'refund', actorUserId: 'staff-1',
  });

  expect(result).toEqual({ status: 'already_resolved', intentId: INTENT_ID, decision: 'refund', outboxId });
  expect(tx.checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
  expect(tx.manualReviewRefund.createMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

test('una decisión distinta a la ya tomada es conflicto y no escribe', async () => {
  const { db, tx } = fixture({ state: 'RESOLVED', reviewDecision: 'MARK_RESOLVED' });

  const result = await resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'refund', actorUserId: 'staff-1',
  });

  expect(result).toEqual({ status: 'conflict', intentId: INTENT_ID, currentDecision: 'MARK_RESOLVED' });
  expect(tx.checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
  expect(tx.manualReviewRefund.createMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

test('un intento de otro restaurante no se puede resolver', async () => {
  const { db, tx } = fixture({ restaurantId: 'other-restaurant' });

  await expect(resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'mark_resolved', actorUserId: 'staff-1',
  })).resolves.toEqual({ status: 'not_found' });
  expect(tx.checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

test('mark_resolved cierra el intento sin crear reembolso', async () => {
  const { db, tx } = fixture();

  await expect(resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'mark_resolved', actorUserId: 'staff-1',
  })).resolves.toMatchObject({ status: 'resolved', decision: 'mark_resolved', outboxId: null });

  expect(tx.checkoutPaymentIntent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ state: 'RESOLVED', reviewDecision: 'MARK_RESOLVED' }),
  }));
  expect(tx.manualReviewRefund.createMany).not.toHaveBeenCalled();
  expect(tx.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ action: 'MANUAL_REVIEW_RESOLVED', entityId: INTENT_ID }),
  });
});

test('sin orden del proveedor no se puede pedir un reembolso', async () => {
  const { db, tx } = fixture({ providerOrderId: null });

  await expect(resolveManualReviewPayment(db, {
    intentId: INTENT_ID, restaurantId: RESTAURANT_ID, decision: 'refund', actorUserId: 'staff-1',
  })).resolves.toEqual({ status: 'refund_unavailable', intentId: INTENT_ID });
  expect(tx.checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
  expect(tx.manualReviewRefund.createMany).not.toHaveBeenCalled();
});
