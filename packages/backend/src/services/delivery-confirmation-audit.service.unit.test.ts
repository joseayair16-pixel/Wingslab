import { countDriverConfirmationsToday, recordDeliveryConfirmation } from './delivery-confirmation-audit.service';

describe('delivery confirmation audit', () => {
  const confirmation = {
    orderId: 'order', restaurantId: 'restaurant', actorUserId: 'user',
    actorType: 'AUTHENTICATED_DRIVER' as const, confirmedAt: new Date('2026-12-03T12:00:00Z'),
  };
  const db = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
  };
  beforeEach(() => jest.resetAllMocks());

  it('records the authenticated actor using the supplied transaction', async () => {
    db.$executeRaw.mockResolvedValue(1);
    await recordDeliveryConfirmation(db, confirmation);
    const [sql, ...values] = db.$executeRaw.mock.calls[0];
    expect(sql.join('?')).toContain('JOIN "Driver"');
    expect(values).toContain(confirmation.actorUserId);
    expect(values).toContain(confirmation.confirmedAt);
  });

  it('fails closed if the order or actor does not match', async () => {
    db.$executeRaw.mockResolvedValue(0);
    await expect(recordDeliveryConfirmation(db, confirmation)).rejects.toThrow('mismatch');
  });

  it.each(['RESTAURANT', 'RESTAURANT_EMERGENCY'] as const)(
    'records %s only through the restaurant-owner SQL predicate',
    async (actorType) => {
      db.$executeRaw.mockResolvedValue(1);
      await recordDeliveryConfirmation(db, { ...confirmation, actorType });
      const [sql, ...values] = db.$executeRaw.mock.calls[0];
      expect(sql.join('?')).toContain("IN ('RESTAURANT', 'RESTAURANT_EMERGENCY') AND r.\"userId\" =");
      expect(values).toContain(actorType);
      db.$executeRaw.mockResolvedValue(0);
      await expect(recordDeliveryConfirmation(db, { ...confirmation, actorType })).rejects.toThrow('mismatch');
    },
  );

  it('propagates uniqueness and transaction errors', async () => {
    db.$executeRaw.mockRejectedValue(new Error('duplicate'));
    await expect(recordDeliveryConfirmation(db, confirmation)).rejects.toThrow('duplicate');
  });

  it('counts only audited driver confirmations using explicit local-day boundaries', async () => {
    db.$queryRaw.mockResolvedValue([{ count: 2n }]);
    expect(await countDriverConfirmationsToday(db, {
      restaurantId: 'restaurant', actorUserId: 'user', timeZone: 'America/New_York',
      now: new Date('2026-03-08T12:00:00Z'),
    })).toBe(2);
    const [sql, ...values] = db.$queryRaw.mock.calls[0];
    expect(sql.join('?')).toContain("= 'AUTHENTICATED_DRIVER'");
    expect(sql.join('?')).toContain('AT TIME ZONE');
    expect(values).toContain('America/New_York');
  });

  it('rejects missing or invalid timezones without querying', async () => {
    await expect(countDriverConfirmationsToday(db, {
      restaurantId: 'restaurant', actorUserId: 'user', timeZone: '',
    })).rejects.toThrow();
    await expect(countDriverConfirmationsToday(db, {
      restaurantId: 'restaurant', actorUserId: 'user', timeZone: 'invalid/timezone',
    })).rejects.toThrow();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});
