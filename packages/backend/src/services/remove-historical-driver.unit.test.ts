import { removeHistoricalDriver } from './remove-historical-driver';

describe('removeHistoricalDriver', () => {
  const snapshot = { id: 'order', driverId: 'driver-a', updatedAt: new Date('2026-01-01T00:00:00Z') };

  it('conditions the atomic removal on the observed assignment, arrival and version', async () => {
    const result = { id: 'order', customer: { user: { id: 'customer' } } };
    const update = jest.fn().mockResolvedValue(result);
    await expect(removeHistoricalDriver({ order: { update } } as any, snapshot)).resolves.toBe(result);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'order', driverId: 'driver-a', driverArrivedAt: null, updatedAt: snapshot.updatedAt },
      data: { driverId: null },
      include: { customer: { include: { user: true } } },
    });
  });

  it('returns a conflict when the conditional update no longer matches', async () => {
    const update = jest.fn().mockRejectedValue({ code: 'P2025' });
    await expect(removeHistoricalDriver({ order: { update } } as any, snapshot))
      .rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED', statusCode: 409 });
  });

  it('does not disguise other database errors as conflicts', async () => {
    const error = new Error('database unavailable');
    const update = jest.fn().mockRejectedValue(error);
    await expect(removeHistoricalDriver({ order: { update } } as any, snapshot)).rejects.toBe(error);
  });
});
