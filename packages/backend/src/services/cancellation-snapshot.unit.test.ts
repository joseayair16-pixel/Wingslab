import { cancelOrderByRestaurant, respondToCancellationRequest } from './order-workflow.service';

const snapshot = {
  id: 'order', status: 'PREPARING', updatedAt: new Date('2026-01-01T00:00:00Z'),
  driverId: 'old-driver', driver: { userId: 'old-user' }, customer: { userId: 'customer' },
  cancellationReason: 'reason', paymentMethod: 'CASH', paymentStatus: 'PENDING', clientOrderKey: null,
};

test.each(['approval', 'restaurant'] as const)('%s rechaza una instantánea modificada antes de efectos secundarios', async (kind) => {
  const tx = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    order: { findFirst: jest.fn().mockResolvedValue(snapshot), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    orderTracking: { create: jest.fn() },
    driver: { updateMany: jest.fn() },
  };
  const prisma = {
    order: { findFirst: jest.fn().mockResolvedValue(snapshot) },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const action = kind === 'approval'
    ? respondToCancellationRequest(prisma as any, 'order', 'owner', true)
    : cancelOrderByRestaurant(prisma as any, 'order', 'owner', 'reason');
  await expect(action).rejects.toMatchObject({ statusCode: 409 });
  expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ updatedAt: snapshot.updatedAt }),
  }));
  expect(tx.orderTracking.create).not.toHaveBeenCalled();
  expect(tx.driver.updateMany).not.toHaveBeenCalled();
});
