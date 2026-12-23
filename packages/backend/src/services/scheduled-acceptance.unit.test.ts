import { OrderStatus } from '@prisma/client';

jest.mock('../utils/events', () => ({ appEvents: { emit: jest.fn() } }));
jest.mock('./own-delivery-lock', () => ({ lockOwnDeliveryOrder: jest.fn(async () => undefined) }));
jest.mock('./scheduled-effect-outbox', () => ({ recordScheduledEffects: jest.fn(async () => undefined) }));

import { updateOrderStatusByRestaurant } from './order-workflow.service';

describe('aceptación de pedido programado por el cliente', () => {
  it('conserva la hora programada y su deadline en vez de recalcular la ETA desde ahora', async () => {
    const scheduledDeliveryAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const travelMinutes = 30;
    const order = {
      id: 'order-scheduled-1',
      status: OrderStatus.PENDING,
      createdAt: new Date(),
      updatedAt: new Date(),
      scheduledDeliveryAt,
      scheduledDeliveryCustomerAcceptedAt: null,
      scheduledShiftOpensAt: null,
      fulfillmentType: 'DELIVERY',
      latitude: null,
      longitude: null,
      paymentMethod: 'CASH',
      paymentStatus: 'PENDING',
      restaurant: {
        id: 'restaurant-1',
        userId: 'owner-1',
        name: 'Restaurante de prueba',
        businessType: 'RESTAURANT',
        maxDeliveryTime: travelMinutes,
        latitude: null,
        longitude: null,
        hasOwnDelivery: true,
      },
      customer: { id: 'customer-1', userId: 'customer-user-1' },
      driver: null,
      driverId: null,
    };
    const updatedOrder = { ...order, status: OrderStatus.PREPARING };

    const tx = {
      $queryRaw: jest.fn(async () => []),
      order: {
        findFirst: jest.fn(async () => order),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUniqueOrThrow: jest.fn(async () => updatedOrder),
      },
      orderTracking: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async () => ({})),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    };

    await updateOrderStatusByRestaurant({
      prisma: prisma as any,
      restaurantUserId: 'owner-1',
      orderId: order.id,
      nextStatus: OrderStatus.PREPARING,
      acceptImmediately: true,
      preparationTimeMinutes: 15,
      trackingNote: 'aceptación programada de prueba',
    });

    expect(tx.order.updateMany).toHaveBeenCalledTimes(1);
    const data = tx.order.updateMany.mock.calls[0][0].data;

    expect(data.status).toBe(OrderStatus.PREPARING);
    expect(data.scheduledDeliveryCustomerAcceptedAt).toBeInstanceOf(Date);
    expect(data.estimatedDeliveryTime.getTime()).toBe(scheduledDeliveryAt.getTime());
    expect(data.scheduledDeliveryAt).toBeUndefined();
    expect(data.preparationDeadlineAt.getTime()).toBe(
      scheduledDeliveryAt.getTime() - travelMinutes * 60_000,
    );
    expect(data.preparationTimeMinutes).toBe(1);
    expect(data.etaExtendedMinutes).toBe(0);
  });
});
