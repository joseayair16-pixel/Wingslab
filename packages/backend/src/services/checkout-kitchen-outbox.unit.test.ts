import type { PrismaClient } from '@prisma/client';
import { dispatchCheckoutKitchenOutbox } from './checkout-kitchen-outbox';
import { enqueueRestaurantOrder } from './order-workflow.service';
import { sendPushNotification } from './notification.service';
import { emitNotification } from './socket.service';

jest.mock('./order-workflow.service', () => ({ enqueueRestaurantOrder: jest.fn() }));
jest.mock('./socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('./notification.service', () => ({ sendPushNotification: jest.fn().mockResolvedValue({ success: true }) }));

const orderId = 'paid-order';
const createdAt = new Date('2026-11-24T12:00:00.000Z');

function fixture() {
  const db = {
    kitchenOrderOutbox: {
      findMany: jest.fn().mockResolvedValue([{ orderId, attempts: 0 }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        orderId, restaurantId: 'restaurant', orderCreatedAt: createdAt,
        status: 'PROCESSING', attempts: 1, leaseUntil: new Date('2026-11-24T12:00:31.000Z'),
      }),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    order: { findUnique: jest.fn().mockResolvedValue({
      id: orderId, restaurantId: 'restaurant', orderReference: 'WL-001', paymentMethod: 'CREDIT_CARD', createdAt,
      scheduledDeliveryAt: null,
      restaurant: { userId: 'restaurant-user' },
    }) },
  } as unknown as PrismaClient;
  return db;
}

beforeEach(() => jest.clearAllMocks());

test('publica pedidos pagados y marca la fila entregada solo después de encolar', async () => {
  const db = fixture();
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({ position: 1, queueLength: 1 });
  const now = new Date('2026-11-24T12:00:01.000Z');
  await expect(dispatchCheckoutKitchenOutbox(db, {} as never, jest.fn(), now)).resolves.toBe(1);
  expect(db.kitchenOrderOutbox.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ orderId, attempts: 0 }),
    data: expect.objectContaining({ status: 'PROCESSING', attempts: { increment: 1 } }),
  }));
  expect(enqueueRestaurantOrder).toHaveBeenCalledWith('restaurant', orderId, createdAt, { throwOnError: true });
  expect(sendPushNotification).toHaveBeenCalledWith('restaurant-user', expect.objectContaining({
    data: expect.objectContaining({ orderId, event: 'order:created' }),
  }), { urgency: 'high' });
  const writes = (db.kitchenOrderOutbox.updateMany as jest.Mock).mock.calls;
  expect(writes.length).toBeGreaterThanOrEqual(2);
  expect(writes[writes.length - 1][0]).toEqual(expect.objectContaining({
    where: expect.objectContaining({ orderId, status: 'PROCESSING', attempts: 1 }),
    data: expect.objectContaining({ status: 'DELIVERED', deliveredAt: expect.any(Date) }),
  }));
});

test('si falla Redis reprograma el outbox con backoff en lugar de perder el pedido', async () => {
  const db = fixture();
  (enqueueRestaurantOrder as jest.Mock).mockRejectedValue(new Error('redis down'));
  const onError = jest.fn();
  await expect(dispatchCheckoutKitchenOutbox(db, undefined, onError, new Date('2026-11-24T12:00:01.000Z'))).resolves.toBe(0);
  expect(onError).toHaveBeenCalledWith(expect.any(Error), orderId);
  const writes = (db.kitchenOrderOutbox.updateMany as jest.Mock).mock.calls;
  expect(writes[writes.length - 1][0]).toEqual(expect.objectContaining({
    where: expect.objectContaining({ orderId, status: 'PROCESSING', attempts: 1 }),
    data: expect.objectContaining({ status: 'PENDING', leaseUntil: null, lastError: expect.any(String), nextAttemptAt: expect.any(Date) }),
  }));
});

test('worker con lease vencido no sobrescribe una recuperación posterior', async () => {
  const db = fixture();
  const updateMany = db.kitchenOrderOutbox.updateMany as jest.Mock;
  updateMany.mockReset();
  updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({ position: 1, queueLength: 1 });
  const onError = jest.fn();
  await expect(dispatchCheckoutKitchenOutbox(db, {} as never, onError, new Date('2026-11-24T12:00:01.000Z'))).resolves.toBe(0);
  expect(updateMany).toHaveBeenCalledTimes(2);
  expect(onError).not.toHaveBeenCalled();
});

test('reclama un procesamiento vencido con un nuevo número de intento', async () => {
  const db = fixture();
  const now = new Date('2026-11-24T12:00:01.000Z');
  (db.kitchenOrderOutbox.findMany as jest.Mock).mockResolvedValue([{ orderId, attempts: 2 }]);
  (db.kitchenOrderOutbox.findUniqueOrThrow as jest.Mock).mockResolvedValue({
    orderId, restaurantId: 'restaurant', orderCreatedAt: createdAt,
    status: 'PROCESSING', attempts: 3, leaseUntil: new Date(now.getTime() + 30_000),
  });
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({ position: 1, queueLength: 1 });
  await expect(dispatchCheckoutKitchenOutbox(db, undefined, jest.fn(), now)).resolves.toBe(1);
  expect(db.kitchenOrderOutbox.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ OR: expect.arrayContaining([
      expect.objectContaining({ status: 'PROCESSING', leaseUntil: { lte: now } }),
    ]) }),
  }));
  expect(db.kitchenOrderOutbox.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: expect.objectContaining({ attempts: 3, leaseUntil: new Date(now.getTime() + 30_000) }),
  }));
});

test('pedido pagado programado avisa como programado sin entrar a la cola', async () => {
  const db = fixture();
  (db.order.findUnique as jest.Mock).mockResolvedValue({
    id: orderId, restaurantId: 'restaurant', orderReference: 'WL-002', dailyCounter: 2, paymentMethod: 'CREDIT_CARD', createdAt,
    scheduledDeliveryAt: new Date('2026-12-14T18:00:00.000Z'),
    restaurant: { userId: 'restaurant-user' },
  });
  const io = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) } as never;
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({ position: 1, queueLength: 1 });
  await expect(dispatchCheckoutKitchenOutbox(db, io, jest.fn(), new Date('2026-11-24T12:00:01.000Z'))).resolves.toBe(1);
  expect(enqueueRestaurantOrder).not.toHaveBeenCalled();
  expect(sendPushNotification).toHaveBeenCalledWith('restaurant-user', expect.objectContaining({
    body: expect.stringMatching(/^Pedido #2 programado para /),
    tag: `scheduled-order-${orderId}`, data: expect.objectContaining({ event: 'order:scheduled' }),
  }), { urgency: 'high' });
  expect(emitNotification).toHaveBeenCalledWith(io, 'restaurant-user', 'RESTAURANT', 'order:scheduled',
    expect.objectContaining({ orderId, dailyCounter: 2 }), expect.any(Object));
});

test('pedido programado sin consecutivo no expone la referencia interna', async () => {
  const db = fixture();
  (db.order.findUnique as jest.Mock).mockResolvedValue({
    id: orderId, restaurantId: 'restaurant', orderReference: 'INTERNAL-REF', dailyCounter: null,
    paymentMethod: 'CREDIT_CARD', createdAt, scheduledDeliveryAt: new Date('2026-12-14T18:00:00.000Z'),
    restaurant: { userId: 'restaurant-user' },
  });
  await expect(dispatchCheckoutKitchenOutbox(db, undefined, jest.fn(), new Date('2026-11-24T12:00:01.000Z'))).resolves.toBe(1);
  expect(sendPushNotification).toHaveBeenCalledWith('restaurant-user', expect.objectContaining({
    body: expect.stringMatching(/^Pedido \(número no disponible\) programado para /),
  }), { urgency: 'high' });
});
