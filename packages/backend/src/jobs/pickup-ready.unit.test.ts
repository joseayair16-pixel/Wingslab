import cron from 'node-cron';
import { prisma } from '../config/database';
import { sendPushNotification } from '../services/notification.service';
import { emitNotification } from '../services/socket.service';
import { startPickupReadyJob } from './pickup-ready.job';

jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../config/database', () => ({
  prisma: { order: { findMany: jest.fn(), update: jest.fn() }, orderTracking: { create: jest.fn() } },
}));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2026-01-01T12:00:00Z'));
});

afterEach(() => jest.useRealTimers());

test('el cron conserva avisos pero nunca completa recogidas antiguas ni modifica pagos', async () => {
  const findMany = prisma.order.findMany as jest.Mock;
  findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 'card', orderReference: 'C', restaurant: { userId: 'owner', name: 'Local' } },
    { id: 'cash', orderReference: 'E', restaurant: { userId: 'owner', name: 'Local' } },
  ]);
  startPickupReadyJob({ io: {} } as any);
  const callback = (cron.schedule as jest.Mock).mock.calls[0][1];
  await callback();

  expect(findMany).toHaveBeenCalledTimes(2);
  expect(findMany.mock.calls[0][0].where).toMatchObject({
    fulfillmentType: 'PICKUP', status: 'PREPARING', nearlyReadySentAt: null,
    pickupReadyAt: { lte: new Date('2026-01-01T12:03:00Z') },
  });
  expect(findMany.mock.calls[1][0].where).toEqual({
    fulfillmentType: 'PICKUP', status: 'READY', readyAt: { lte: new Date('2026-01-01T11:30:00Z') },
  });
  expect(sendPushNotification).toHaveBeenCalledTimes(2);
  expect(sendPushNotification).toHaveBeenCalledWith('owner', expect.objectContaining({ tag: 'unclaimed-card' }));
  expect(prisma.order.update).not.toHaveBeenCalled();
  expect(prisma.orderTracking.create).not.toHaveBeenCalled();
  expect(emitNotification).not.toHaveBeenCalled();
});

test('aviso casi listo permanece activo sin completar el pedido', async () => {
  (prisma.order.findMany as jest.Mock).mockResolvedValueOnce([{
    id: 'preparing', orderReference: 'P', pickupReadyAt: new Date('2026-01-01T12:02:00Z'),
    customer: { userId: 'customer', user: { id: 'customer', name: 'Cliente' } },
    restaurant: { id: 'r', name: 'Local', userId: 'owner', businessType: 'RESTAURANT' },
  }]).mockResolvedValueOnce([]);
  startPickupReadyJob({ io: {} } as any);
  await (cron.schedule as jest.Mock).mock.calls[0][1]();

  expect(prisma.order.update).toHaveBeenCalledTimes(1);
  expect(prisma.order.update).toHaveBeenCalledWith({
    where: { id: 'preparing' }, data: { nearlyReadySentAt: new Date('2026-01-01T12:00:00Z') },
  });
  expect(sendPushNotification).toHaveBeenCalledWith('customer', expect.objectContaining({ tag: 'nearly-ready-preparing' }));
  expect(emitNotification).toHaveBeenCalledWith(expect.anything(), 'customer', 'CUSTOMER', 'order:nearly-ready', expect.anything(), expect.anything());
  expect(prisma.orderTracking.create).not.toHaveBeenCalled();
});
