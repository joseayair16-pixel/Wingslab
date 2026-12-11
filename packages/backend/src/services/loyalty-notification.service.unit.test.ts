import { cancelLoyaltyVisitNotifications, enqueueLoyaltyNotification, loyaltyNotification } from './loyalty-notification.service';
import type { Prisma } from '@prisma/client';

describe('notificaciones de fidelidad', () => {
  const tx = {
    customer: { findUniqueOrThrow: jest.fn() },
    notificationRetry: { upsert: jest.fn(), deleteMany: jest.fn() },
  };
  beforeEach(() => {
    jest.clearAllMocks();
    tx.customer.findUniqueOrThrow.mockResolvedValue({ userId: 'user-1' });
    tx.notificationRetry.upsert.mockResolvedValue({});
    tx.notificationRetry.deleteMany.mockResolvedValue({ count: 3 });
  });
  const client = () => tx as unknown as Prisma.TransactionClient;

  it('describe el progreso y distingue tarjeta completa y recompensa', () => {
    expect(loyaltyNotification('stamp', 'v', 4, 5).body).toContain('Te falta 1 sello');
    expect(loyaltyNotification('stamp', 'v', 2, 5).body).toContain('Te faltan 3 sellos');
    expect(loyaltyNotification('completed', 'v').title).toContain('completa');
    expect(loyaltyNotification('reward', 'v').title).toContain('aplicada');
  });

  it('encola con identidad estable y sin refrescar avisos duplicados', async () => {
    await enqueueLoyaltyNotification(client(), 'customer', 'stamp', 'visit', 2, 5);
    const arg = tx.notificationRetry.upsert.mock.calls[0][0];
    expect(arg.where.dedupeKey).toBe('loyalty:user-1:stamp:visit');
    expect(arg.update).toEqual({});
    expect(JSON.parse(arg.create.payload).body).toContain('3 sellos');
  });

  it('propaga errores de cola para revertir la transacción', async () => {
    tx.notificationRetry.upsert.mockRejectedValueOnce(new Error('db'));
    await expect(enqueueLoyaltyNotification(client(), 'customer', 'reward', 'visit')).rejects.toThrow('db');
  });

  it('elimina solo avisos pendientes de la visita anulada', async () => {
    await cancelLoyaltyVisitNotifications(client(), 'customer', 'visit');
    expect(tx.notificationRetry.deleteMany).toHaveBeenCalledWith({ where: { dedupeKey: { in: [
      'loyalty:user-1:stamp:visit', 'loyalty:user-1:completed:visit', 'loyalty:user-1:reward:visit',
    ] } } });
  });
});
