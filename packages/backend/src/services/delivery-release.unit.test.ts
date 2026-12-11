import { releaseOwnDelivery } from './delivery-release.service';

const version = '00000000-0000-4000-8000-000000000001';

function fixture() {
  const tx = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ driverId: 'driver', claimVersion: version }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    deliveryToken: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const db = { $transaction: jest.fn((fn: (arg: typeof tx) => unknown) => fn(tx)) };
  return { tx, db };
}

describe('internal delivery release', () => {
  it.each(['restaurant', 'driver'] as const)('locks, authorizes and audits %s release', async kind => {
    const { tx, db } = fixture();
    await expect(releaseOwnDelivery(db, 'order', { kind, subject: 'actor' }, version))
      .resolves.toEqual({ orderId: 'order' });
    expect(tx.$executeRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), 'own-delivery:order');
    const [parts, ...values] = tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = parts.join('?');
    expect(sql).toContain('o."pickedUpAt" IS NULL');
    expect(sql).toContain('c."claimVersion" = ?::uuid');
    expect(sql).toContain('FOR UPDATE OF o, r, ru, c, d, u');
    expect(values).toEqual(expect.arrayContaining(['order', kind, 'actor', version]));
    expect(tx.deliveryToken.deleteMany).toHaveBeenCalledWith({ where: { orderId: 'order' } });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    expect(tx.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.deliveryToken.deleteMany.mock.invocationCallOrder[0]);
    expect(tx.deliveryToken.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(tx.$executeRaw.mock.invocationCallOrder[1]);
  });

  it('does not mutate if the version, state or authorization query fails', async () => {
    const { tx, db } = fixture();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(releaseOwnDelivery(db, 'order', { kind: 'driver', subject: 'actor' }, version)).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.deliveryToken.deleteMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('fails when claim deletion loses its conditional write', async () => {
    const { tx, db } = fixture();
    tx.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    await expect(releaseOwnDelivery(db, 'order', { kind: 'driver', subject: 'actor' }, version)).rejects.toThrow();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('propagates audit failure for transaction rollback', async () => {
    const { tx, db } = fixture();
    tx.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('audit failure'));
    await expect(releaseOwnDelivery(db, 'order', { kind: 'restaurant', subject: 'actor' }, version)).rejects.toThrow('audit failure');
  });
});
