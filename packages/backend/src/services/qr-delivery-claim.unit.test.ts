import { claimQrDelivery } from './qr-delivery-claim.service';
import { hashToken } from '../utils/crypto';
import { RESTAURANT_ID } from '../config/single-restaurant';

const token = 'a'.repeat(43);
function fixture() {
  const query = jest.fn()
    .mockResolvedValueOnce([{ orderId: 'order' }])
    .mockResolvedValueOnce([{ orderId: 'order', driverId: 'driver' }])
    .mockResolvedValueOnce([{ valid: true }])
    .mockResolvedValueOnce([{ orderId: 'order', driverId: 'driver', claimedAt: new Date(0) }]);
  const lock = jest.fn(async () => 1);
  const db = { $transaction: jest.fn(async (fn: any) => fn({ $queryRaw: query, $executeRawUnsafe: lock })) };
  return { db, query };
}

describe('reclamo QR aislado', () => {
  it('valida alcance y estado bajo bloqueo y no guarda el bearer ni modifica el pedido', async () => {
    const { db, query } = fixture();
    expect(await claimQrDelivery(db, 'user', token)).toEqual({
      orderId: 'order', driverId: 'driver', claimedAt: new Date(0),
    });
    const [sql, ...params] = query.mock.calls[1];
    const text = sql.join('?');
    expect(params).toEqual([hashToken(token), 'order', RESTAURANT_ID, 'user']);
    expect(text).toContain('FOR UPDATE OF t, o, r, ru, d, u');
    for (const check of ['"expiresAt"', '"hasOwnDelivery"', '"fulfillmentType"', '"deliveredByRestaurant"',
      '"driverId" IS NULL', '"supportRestaurantId" IS NULL', "'READY', 'IN_TRANSIT'",
      `u."role" = 'DRIVER'`, `d."status" = 'ACTIVE'`]) expect(text).toContain(check);
    expect(query.mock.calls[3][0].join('?')).toContain('ON CONFLICT ("orderId")');
    expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  });

  it('rechaza tokens malformados sin consultar la base', async () => {
    const { db } = fixture();
    await expect(claimQrDelivery(db, 'user', 'bad')).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza identidad, pedido o token no autorizados sin insertar', async () => {
    const { db, query } = fixture();
    query.mockReset().mockResolvedValueOnce([]);
    await expect(claimQrDelivery(db, 'user', token)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rechaza un token que venció mientras esperaba el bloqueo', async () => {
    const { db, query } = fixture();
    query.mockReset().mockResolvedValueOnce([{ orderId: 'order' }]).mockResolvedValueOnce([{ orderId: 'order', driverId: 'driver' }]).mockResolvedValueOnce([]);
    await expect(claimQrDelivery(db, 'user', token)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('rechaza el reclamo existente de otro repartidor', async () => {
    const { db, query } = fixture();
    query.mockReset().mockResolvedValueOnce([{ orderId: 'order' }]).mockResolvedValueOnce([{ orderId: 'order', driverId: 'other' }])
      .mockResolvedValueOnce([{ valid: true }]).mockResolvedValueOnce([]);
    await expect(claimQrDelivery(db, 'other-user', token)).rejects.toMatchObject({ code: 'CLAIM_CONFLICT' });
    expect(query.mock.calls[3][0].join('?')).toContain('WHERE "QrDeliveryClaim"."driverId" = EXCLUDED."driverId"');
  });
});
