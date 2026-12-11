import { assignOwnDelivery } from './delivery-assignment.service';

function fixture(status = 'PREPARING') {
  const query = jest.fn()
    .mockResolvedValueOnce([{ id: 'order', driverId: 'driver', status, paymentMethod: 'CARD', deliveryPin: null, handoverPin: '1234' }])
    .mockResolvedValueOnce([{ orderId: 'order' }]);
  const lock = jest.fn().mockResolvedValue(1);
  const update = jest.fn().mockResolvedValue({});
  const db = { $transaction: async (fn: any) => fn({ $queryRaw: query, $executeRawUnsafe: lock, order: { update } }) };
  return { db, query, lock, update };
}

describe('asignación de reparto propio', () => {
  it('serializa y verifica identidad, pertenencia, estado y modo antes de insertar la autoridad QR', async () => {
    const { db, query, lock, update } = fixture();
    expect(await assignOwnDelivery(db, 'order', { kind: 'driver', subject: 'user' })).toEqual({ orderId: 'order' });
    expect(lock).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', 'own-delivery:order');
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
    const sql = query.mock.calls[0][0].join('?');
    for (const part of ['FOR UPDATE OF o, r, ru, d, u', "'PREPARING', 'READY'", '"supportRestaurantId" IS NULL',
      '"driverId" IS NULL', `u."status" = 'ACTIVE'`, `d."status" = 'ACTIVE'`, `ru."status" = 'ACTIVE'`]) {
      expect(sql).toContain(part);
    }
    expect(query.mock.calls[1][0].join('?')).toContain('ON CONFLICT ("orderId") DO NOTHING');
    expect(update).toHaveBeenCalledWith({ where: { id: 'order' }, data: { deliveredByRestaurant: true } });
  });

  it('prepara PIN para pedidos listos sin exponerlo', async () => {
    const { db, update } = fixture('READY');
    expect(await assignOwnDelivery(db, 'order', { kind: 'restaurant', subject: 'owner', driverId: 'driver' })).toEqual({ orderId: 'order' });
    expect(update.mock.calls[0][0].data.deliveryPin).toBe('1234');
  });

  it('rechaza identidad o pedido no autorizados y reclamos ajenos sin mutar el pedido', async () => {
    const missing = fixture();
    missing.query.mockReset().mockResolvedValueOnce([]);
    await expect(assignOwnDelivery(missing.db, 'order', { kind: 'driver', subject: 'other' })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect(missing.update).not.toHaveBeenCalled();
    const conflict = fixture();
    conflict.query.mockReset().mockResolvedValueOnce([{ driverId: 'driver' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(assignOwnDelivery(conflict.db, 'order', { kind: 'restaurant', subject: 'owner', driverId: 'driver' })).rejects.toMatchObject({ code: 'CLAIM_CONFLICT' });
    expect(conflict.update).not.toHaveBeenCalled();
  });

  it('notifica solo la primera asignación del restaurante', async () => {
    const first = fixture();
    first.query.mockReset().mockResolvedValueOnce([{ driverId: 'driver', driverUserId: 'driver-user' }]).mockResolvedValueOnce([{ orderId: 'order' }]);
    expect(await assignOwnDelivery(first.db, 'order', { kind: 'restaurant', subject: 'owner', driverId: 'driver' }))
      .toEqual({ orderId: 'order', notificationUserId: 'driver-user' });
    const repeated = fixture();
    repeated.query.mockReset().mockResolvedValueOnce([{ driverId: 'driver', driverUserId: 'driver-user' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ orderId: 'order' }]);
    expect(await assignOwnDelivery(repeated.db, 'order', { kind: 'restaurant', subject: 'owner', driverId: 'driver' })).toEqual({ orderId: 'order' });
  });
});
