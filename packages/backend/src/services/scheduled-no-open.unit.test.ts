import { OrderStatus } from '@prisma/client';
import { AppError } from '../errors/app-error';
import { rejectScheduledOrdersForLateOpening, SCHEDULED_RELEASED } from './scheduled-no-open';
import { updateOrderStatusByRestaurant } from './order-workflow.service';

jest.mock('./order-workflow.service', () => ({ updateOrderStatusByRestaurant: jest.fn() }));

beforeEach(() => jest.clearAllMocks());

test('escanea el límite inclusivo de 15 minutos y delega cada rechazo al flujo existente', async () => {
  const now = new Date('2026-01-01T12:15:00Z');
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'a' }, { id: 'b' }]) };
  (updateOrderStatusByRestaurant as jest.Mock).mockResolvedValue({});
  expect(await rejectScheduledOrdersForLateOpening(prisma as any, { id: 'r', userId: 'u' }, now)).toBe(2);
  expect(prisma.$queryRaw.mock.calls[0]).toContainEqual(new Date('2026-01-01T12:00:00Z'));
  expect(updateOrderStatusByRestaurant).toHaveBeenCalledWith(expect.objectContaining({
    orderId: 'a', restaurantUserId: 'u', nextStatus: OrderStatus.REJECTED,
    scheduledNoOpenGuard: { restaurantId: 'r', now },
  }));
  expect(SCHEDULED_RELEASED).toBe('Pedido programado liberado para revisión.');
});

test('tolera carreras elegibles pero propaga fallas inesperadas para reintentar', async () => {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'a' }, { id: 'b' }]) };
  (updateOrderStatusByRestaurant as jest.Mock)
    .mockRejectedValueOnce(new AppError(409, 'SCHEDULED_NO_OPEN_INELIGIBLE', 'abrió'))
    .mockResolvedValueOnce({});
  expect(await rejectScheduledOrdersForLateOpening(prisma as any, { id: 'r', userId: 'u' })).toBe(1);
  (updateOrderStatusByRestaurant as jest.Mock).mockRejectedValueOnce(new Error('falló'));
  await expect(rejectScheduledOrdersForLateOpening(prisma as any, { id: 'r', userId: 'u' })).rejects.toThrow('falló');
});
