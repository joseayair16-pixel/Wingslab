import cron from 'node-cron';
import { prisma } from '../config/database';
import { respondToCancellationRequest, getActiveSinceMs, getRestaurantQueue, dequeueRestaurantOrder, getFirstInQueue, updateOrderStatusByRestaurant } from '../services/order-workflow.service';
import { readReviewQueue } from '../services/review-queue';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';
import { expireReviewedOrders, startOrderTimeoutJob } from './order-timeout.job';

jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../config/database', () => ({ prisma: { order: { findMany: jest.fn() } } }));
jest.mock('../services/order-workflow.service', () => ({
  respondToCancellationRequest: jest.fn(),
  getActiveSinceMs: jest.fn(),
  getRestaurantQueue: jest.fn(),
  dequeueRestaurantOrder: jest.fn(),
  getFirstInQueue: jest.fn(),
  updateOrderStatusByRestaurant: jest.fn(),
}));
jest.mock('../services/review-queue', () => ({ readReviewQueue: jest.fn() }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));

test('el vencimiento de revisión avisa al comensal y activa el siguiente pedido', async () => {
  jest.clearAllMocks();
  const startedAt = new Date(Date.now() - 6 * 60_000);
  (prisma.order.findMany as jest.Mock).mockResolvedValue([
    {
      id: 'scheduled',
      createdAt: startedAt,
      scheduledDeliveryAt: null,
      restaurant: { id: 'r', userId: 'owner' },
      customer: { userId: 'customer' },
      tracking: [{ createdAt: startedAt }],
    },
  ]);
  (updateOrderStatusByRestaurant as jest.Mock).mockResolvedValue({});
  (dequeueRestaurantOrder as jest.Mock).mockResolvedValue({ nextOrderId: 'next', queueLength: 1 });
  (sendPushNotification as jest.Mock).mockResolvedValue(undefined);
  await expireReviewedOrders({ io: {} } as any);
  expect(updateOrderStatusByRestaurant).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'scheduled', nextStatus: 'REJECTED' }));
  expect(emitNotification).toHaveBeenCalledWith(expect.anything(), 'owner', 'RESTAURANT', 'order:queue-next',
    { orderId: 'next', queueLength: 1 }, expect.objectContaining({ orderId: 'next' }));
  expect(sendPushNotification).toHaveBeenCalledWith('customer', expect.objectContaining({
    data: expect.objectContaining({ orderId: 'scheduled', event: 'order:rejected' }),
  }));
  jest.clearAllMocks();
});

test('cancellation sweep fetches only used fields and preserves the five-minute boundary', async () => {
  const now = new Date('2026-01-01T12:00:00Z');
  jest.useFakeTimers().setSystemTime(now);
  try {
    const findMany = prisma.order.findMany as jest.Mock;
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'due', cancellationRequestedAt: new Date(now.getTime() - 300000), restaurant: { userId: 'restaurant' } },
      { id: 'early', cancellationRequestedAt: new Date(now.getTime() - 299999), restaurant: { userId: 'restaurant' } },
    ]);
    (respondToCancellationRequest as jest.Mock).mockResolvedValue({ customerUserId: 'customer', driverUserId: null });

    const fastify = { io: {} } as any;
    startOrderTimeoutJob(fastify);
    const tick = (cron.schedule as jest.Mock).mock.calls[0][1];
    await tick();

    expect(findMany.mock.calls[1][0]).toEqual({
      where: { cancellationRequestedAt: { not: null }, status: { in: ['PENDING', 'CONFIRMED', 'PREPARING'] } },
      select: { id: true, cancellationRequestedAt: true, restaurant: { select: { userId: true } } },
    });
    expect(respondToCancellationRequest).toHaveBeenCalledTimes(1);
    expect(respondToCancellationRequest).toHaveBeenCalledWith(
      prisma, 'due', 'restaurant', true, 'Auto-aprobado por falta de respuesta del restaurante.',
    );
    expect(emitNotification).toHaveBeenCalledTimes(1);
    expect(sendPushNotification).toHaveBeenCalledWith('customer', expect.objectContaining({
      data: expect.objectContaining({ orderId: 'due', event: 'order:cancellation-approved' }),
    }));
  } finally {
    jest.useRealTimers();
  }
});

test('el barrido conserva programados pendientes y elimina únicamente entradas no pendientes', async () => {
  (cron.schedule as jest.Mock).mockClear();
  const findMany = prisma.order.findMany as jest.Mock;
  findMany.mockReset().mockResolvedValueOnce([{ id: 'normal', createdAt: new Date(), restaurant: { id: 'r' } }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'normal' }, { id: 'programado' }]);
  (getRestaurantQueue as jest.Mock).mockResolvedValue([{ orderId: 'normal' }, { orderId: 'programado' }, { orderId: 'terminado' }]);
  (getFirstInQueue as jest.Mock).mockResolvedValue('programado');
  (dequeueRestaurantOrder as jest.Mock).mockClear();
  startOrderTimeoutJob({ io: {} } as any);
  await (cron.schedule as jest.Mock).mock.calls[0][1]();
  expect(findMany.mock.calls[2][0].where).toEqual({ restaurantId: 'r', status: 'PENDING', id: { in: ['normal', 'programado', 'terminado'] } });
  expect(dequeueRestaurantOrder).toHaveBeenCalledTimes(1);
  expect(dequeueRestaurantOrder).toHaveBeenCalledWith('r', 'terminado');
});

describe('vencimiento de revisión sin depender del panel', () => {
  const now = new Date('2026-01-01T12:00:00Z');
  const sixMinutesAgo = new Date(now.getTime() - 6 * 60_000);

  const pendingOrder = (overrides: Record<string, unknown> = {}) => ({
    id: 'order-1',
    createdAt: sixMinutesAgo,
    scheduledDeliveryAt: null,
    restaurant: { id: 'r', userId: 'owner' },
    customer: { userId: 'customer' },
    tracking: [],
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    (sendPushNotification as jest.Mock).mockResolvedValue(undefined);
    (updateOrderStatusByRestaurant as jest.Mock).mockResolvedValue({});
    (dequeueRestaurantOrder as jest.Mock).mockResolvedValue({ nextOrderId: null, queueLength: 0 });
    (getActiveSinceMs as jest.Mock).mockResolvedValue(null);
    (readReviewQueue as jest.Mock).mockResolvedValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('rechaza la cabeza de la cola aunque el panel nunca haya iniciado la revisión', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([pendingOrder()]);
    (readReviewQueue as jest.Mock).mockResolvedValue(['order-1']);
    (getActiveSinceMs as jest.Mock).mockResolvedValue(sixMinutesAgo.getTime());

    await expireReviewedOrders({ io: {} } as any);

    expect(updateOrderStatusByRestaurant).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'order-1',
      nextStatus: 'REJECTED',
    }));
    expect(dequeueRestaurantOrder).toHaveBeenCalledWith('r', 'order-1');
    expect(emitNotification).toHaveBeenCalledWith(expect.anything(), 'customer', 'CUSTOMER', 'order:rejected',
      { orderId: 'order-1', status: 'REJECTED' }, expect.objectContaining({ orderId: 'order-1' }));
  });

  test('no rechaza pedidos que esperan turno detrás de la cabeza', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([pendingOrder()]);
    (readReviewQueue as jest.Mock).mockResolvedValue(['other', 'order-1']);

    await expireReviewedOrders({ io: {} } as any);

    expect(updateOrderStatusByRestaurant).not.toHaveBeenCalled();
    expect(dequeueRestaurantOrder).not.toHaveBeenCalled();
  });

  test('la ventana arranca al promoverse a la cabeza, no en la creación', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([pendingOrder()]);
    (readReviewQueue as jest.Mock).mockResolvedValue(['order-1']);
    (getActiveSinceMs as jest.Mock).mockResolvedValue(now.getTime() - 60_000);

    await expireReviewedOrders({ io: {} } as any);

    expect(updateOrderStatusByRestaurant).not.toHaveBeenCalled();
  });

  test('rechaza un pedido huérfano de la cola usando su creación', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([pendingOrder()]);
    (readReviewQueue as jest.Mock).mockResolvedValue([]);

    await expireReviewedOrders({ io: {} } as any);

    expect(updateOrderStatusByRestaurant).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'order-1',
      nextStatus: 'REJECTED',
    }));
  });

  test('no muta pedidos si la cola no está disponible', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([pendingOrder()]);
    (readReviewQueue as jest.Mock).mockRejectedValue(new Error('redis down'));

    await expireReviewedOrders({ io: {} } as any);

    expect(updateOrderStatusByRestaurant).not.toHaveBeenCalled();
  });

  test('la consulta de respaldo excluye pedidos programados sin revisión', async () => {
    (prisma.order.findMany as jest.Mock).mockResolvedValue([]);

    await expireReviewedOrders({ io: {} } as any);

    const where = (prisma.order.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.OR[1]).toEqual(expect.objectContaining({
      scheduledDeliveryAt: null,
      tracking: { none: expect.objectContaining({ status: 'PENDING' }) },
    }));
  });
});
