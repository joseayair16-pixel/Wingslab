import type { PrismaClient } from '@prisma/client';
import { dispatchScheduledEffects, recordScheduledEffects, sendScheduledEffectPush } from './scheduled-effect-outbox';
import { sendPushNotification } from './notification.service';

jest.mock('./notification.service', () => ({ sendPushNotification: jest.fn() }));

const now = new Date('2026-12-14T12:00:00Z');
const effect = { id: 'one', orderId: 'order', decision: 'RELEASE' as const, channel: 'QUEUE' as const, payload: {}, attempts: 0 };

function fixture() {
  const store = {
    createMany: jest.fn().mockResolvedValue({ count: 1 }),
    findMany: jest.fn().mockResolvedValue([effect]),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const db = { scheduledEffectOutbox: store } as unknown as PrismaClient;
  const handlers = { QUEUE: jest.fn().mockResolvedValue(undefined), SOCKET: jest.fn(), PUSH: jest.fn() };
  return { store, db, handlers };
}

beforeEach(() => jest.clearAllMocks());

test('registra instantáneas sin sobrescribir eventos existentes', async () => {
  const { db, store } = fixture();
  await recordScheduledEffects(db, 'order', 'REJECT', [{ channel: 'SOCKET', payload: { event: 'rejected' } }]);
  expect(store.createMany).toHaveBeenCalledWith({
    data: [expect.objectContaining({ id: expect.any(String), orderId: 'order', decision: 'REJECT', channel: 'SOCKET', payload: { event: 'rejected' } })],
    skipDuplicates: true,
  });
});

test('reclama por intento y confirma solo con el mismo lease', async () => {
  const { db, store, handlers } = fixture();
  expect(await dispatchScheduledEffects(db, handlers, jest.fn(), { now: () => now })).toBe(1);
  expect(handlers.QUEUE).toHaveBeenCalledWith(expect.objectContaining({ attempts: 1 }));
  expect(handlers.SOCKET).not.toHaveBeenCalled();
  expect(store.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: { id: 'one', status: 'PROCESSING', attempts: 1, leaseUntil: new Date(now.getTime() + 30_000) },
    data: expect.objectContaining({ status: 'DELIVERED' }),
  }));
});

test('fallo de un canal se reprograma sin impedir otros canales', async () => {
  const { db, store, handlers } = fixture();
  store.findMany.mockResolvedValue([effect, { ...effect, id: 'two', channel: 'SOCKET' }]);
  handlers.QUEUE.mockRejectedValue(new Error('down'));
  handlers.SOCKET.mockResolvedValue(undefined);
  const onError = jest.fn();
  expect(await dispatchScheduledEffects(db, handlers, onError, { now: () => now })).toBe(1);
  expect(store.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 'one', attempts: 1 }),
    data: expect.objectContaining({ status: 'PENDING', nextAttemptAt: new Date(now.getTime() + 5000) }),
  }));
  expect(onError).toHaveBeenCalledTimes(1);
});

test('claim perdido y confirmación de worker obsoleto no se cuentan', async () => {
  const { db, store, handlers } = fixture();
  store.updateMany.mockResolvedValueOnce({ count: 0 });
  expect(await dispatchScheduledEffects(db, handlers, jest.fn(), { now: () => now })).toBe(0);
  expect(handlers.QUEUE).not.toHaveBeenCalled();
  store.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect(await dispatchScheduledEffects(db, handlers, jest.fn(), { now: () => now })).toBe(0);
});

test('recupera leases vencidos e incrementa backoff por intento', async () => {
  const { db, store, handlers } = fixture();
  store.findMany.mockResolvedValue([{ ...effect, attempts: 3 }]);
  handlers.QUEUE.mockRejectedValue(new Error('down'));
  await dispatchScheduledEffects(db, handlers, jest.fn(), { now: () => now });
  expect(store.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { OR: expect.arrayContaining([{ status: 'PROCESSING', leaseUntil: { lte: now } }]) },
  }));
  expect(store.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: expect.objectContaining({ attempts: 4 }),
    data: expect.objectContaining({ nextAttemptAt: new Date(now.getTime() + 40_000) }),
  }));
});

test('push no duplica cola de reintento y detecta fallos parciales o proveedor deshabilitado', async () => {
  const send = sendPushNotification as jest.Mock;
  const payload = { title: 'Test', body: 'Test' };
  send.mockResolvedValueOnce({ success: false, reason: 'NO_SUBSCRIPTIONS', totalSent: 0, totalAttempted: 0 })
    .mockResolvedValueOnce({ success: false, reason: 'WEB_PUSH_DISABLED', totalSent: 0, totalAttempted: 0 })
    .mockResolvedValueOnce({ success: true, totalSent: 1, totalAttempted: 2 });
  await expect(sendScheduledEffectPush('user', payload)).resolves.toBeUndefined();
  await expect(sendScheduledEffectPush('user', payload)).rejects.toThrow();
  await expect(sendScheduledEffectPush('user', payload)).rejects.toThrow();
  expect(send).toHaveBeenCalledWith('user', payload, { skipRetryQueue: true });
});
