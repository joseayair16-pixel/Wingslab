import { releaseScheduledOrders } from './restaurant-hours.job';
import { prisma } from '../config/database';
import { getRedis } from '../config/redis';
import { enqueueRestaurantOrder } from '../services/order-workflow.service';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';
import { readOperationalWindow } from '../services/restaurant-operational-history';
import { SCHEDULED_RELEASED } from '../services/scheduled-release-marker';
import { logger } from '../utils/logger';

jest.mock('../config/database', () => ({ prisma: { $queryRaw: jest.fn(), $transaction: jest.fn() } }));
jest.mock('../config/redis', () => ({ getRedis: jest.fn() }));
jest.mock('../services/order-workflow.service', () => ({ enqueueRestaurantOrder: jest.fn() }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../services/restaurant-operational-history', () => ({ readOperationalWindow: jest.fn() }));
jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const now = new Date('2026-01-01T12:00:00Z');
const opening = new Date('2026-01-01T11:50:00Z');
const order = { id: 'a', orderReference: 'A', createdAt: opening, scheduledDeliveryAt: now, customer: { user: { name: 'A', lastName: '' } } };
let tx: any;

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(now);
  jest.clearAllMocks();
  (getRedis as jest.Mock).mockReturnValue({ set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) });
  (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ id: 'a', scheduledShiftOpensAt: opening }]);
  tx = {
    $queryRaw: jest.fn().mockResolvedValueOnce([{ id: 'r' }]).mockResolvedValueOnce([{ id: 'a' }]).mockResolvedValueOnce([{ scheduledShiftOpensAt: opening }]),
    order: { findFirst: jest.fn().mockResolvedValue(order) },
    orderTracking: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    scheduledEffectOutbox: { createMany: jest.fn().mockResolvedValue({ count: 3 }) },
  };
  (prisma.$transaction as jest.Mock).mockImplementation(async fn => fn(tx));
  (sendPushNotification as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());
const run = () => releaseScheduledOrders({ io: {} } as any, { id: 'r', userId: 'u' });

test('bloquea restaurante antes de pedido y registra efectos en la transacción', async () => {
  await run();
  expect(String(tx.$queryRaw.mock.calls[0][0])).toContain('Restaurant');
  expect(String(tx.$queryRaw.mock.calls[1][0])).toContain('Order');
  expect(tx.orderTracking.create).toHaveBeenCalledWith({ data: { orderId: 'a', status: 'PENDING', notes: SCHEDULED_RELEASED } });
  expect(tx.scheduledEffectOutbox.createMany).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.arrayContaining(['QUEUE', 'SOCKET', 'PUSH'].map(channel => expect.objectContaining({ orderId: 'a', decision: 'RELEASE', channel }))),
    skipDuplicates: true,
  }));
  expect(emitNotification).not.toHaveBeenCalled();
  expect(sendPushNotification).not.toHaveBeenCalled();
});

test('no libera turnos futuros ni legacy y reporta legacy', async () => {
  (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ id: 'legacy', scheduledShiftOpensAt: null }, { id: 'a', scheduledShiftOpensAt: opening }]);
  tx.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'r' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ scheduledShiftOpensAt: new Date(now.getTime() + 1) }]);
  await run();
  expect(logger.warn).toHaveBeenCalled();
  expect(enqueueRestaurantOrder).not.toHaveBeenCalled();
});

test.each([
  [{ covered: false, wasOpen: null }, false],
  [{ covered: true, wasOpen: false }, false],
  [{ covered: true, wasOpen: true }, true],
])('al vencer plazo respeta historial %j', async (history, released) => {
  const old = new Date(now.getTime() - 15 * 60_000);
  tx.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'r' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ scheduledShiftOpensAt: old }]);
  (readOperationalWindow as jest.Mock).mockResolvedValue(history);
  await run();
  expect(!!tx.orderTracking.create.mock.calls.length).toBe(released);
  expect(!!tx.scheduledEffectOutbox.createMany.mock.calls.length).toBe(released);
});

test('reintenta registro de efectos sin reemplazar marca durable', async () => {
  tx.orderTracking.findFirst.mockResolvedValue({ id: 'marker' });
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({ inserted: false });
  await run();
  expect(tx.orderTracking.create).not.toHaveBeenCalled();
  expect(tx.scheduledEffectOutbox.createMany).toHaveBeenCalled();
  expect(emitNotification).not.toHaveBeenCalled();
});

test('fallo al registrar outbox aborta la transacción', async () => {
  tx.scheduledEffectOutbox.createMany.mockRejectedValue(new Error('outbox'));
  await expect(run()).rejects.toThrow('outbox');
  expect(tx.orderTracking.create).toHaveBeenCalled();
  expect(emitNotification).not.toHaveBeenCalled();
});

test('cancelación previa al bloqueo impide liberar', async () => {
  tx.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'r' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  await run();
  expect(enqueueRestaurantOrder).not.toHaveBeenCalled();
});
