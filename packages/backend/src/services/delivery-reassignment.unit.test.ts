import { reassignOwnDelivery } from './delivery-assignment.service';

const version = '00000000-0000-4000-8000-000000000001';

function fixture(eligible: boolean, currentVersion = version) {
  let owner = 'old';
  const query = jest.fn(async (parts: TemplateStringsArray, ...values: any[]) => {
    const sql = parts.join('?');
    if (sql.includes('SELECT o."id"')) return eligible ? [{ id: 'order', driverUserId: 'new-user' }] : [];
    if (sql.includes('SELECT "driverId"')) return values[1] === currentVersion && values[2] !== owner
      ? [{ driverId: owner, claimVersion: currentVersion }] : [];
    if (values[2] !== currentVersion) return [];
    owner = values[0];
    currentVersion = 'rotated';
    return [{ orderId: 'order', claimVersion: currentVersion }];
  });
  const lock = jest.fn().mockResolvedValue(1);
  const audit = jest.fn().mockResolvedValue(1);
  const db = { $transaction: (fn: any) => fn({ $queryRaw: query, $executeRawUnsafe: lock, $executeRaw: audit }) };
  return { db, query, lock, audit, owner: () => owner };
}

test('reasigna con lock y CAS, conservando siempre un reclamo', async () => {
  const f = fixture(true);
  expect(await reassignOwnDelivery(f.db, 'order', 'owner', 'new', version)).toEqual({ orderId: 'order', claimVersion: 'rotated', notificationUserId: 'new-user' });
  expect(f.owner()).toBe('new');
  expect(f.lock.mock.invocationCallOrder[0]).toBeLessThan(f.query.mock.invocationCallOrder[0]);
  const sql = f.query.mock.calls[0][0].join('?');
  for (const part of ["'PREPARING', 'READY'", 'FOR UPDATE OF o, r, ru, d, u', `d."status" = 'ACTIVE'`, `u."status" = 'ACTIVE'`, `ru."status" = 'ACTIVE'`]) expect(sql).toContain(part);
  expect(sql).not.toContain('IN_TRANSIT');
  expect(f.query.mock.calls[1][0].join('?')).toContain('"claimVersion" = ?::uuid');
  expect(f.audit).toHaveBeenCalledTimes(1);
  await expect(reassignOwnDelivery(f.db, 'order', 'owner', 'other', version)).rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
  expect(f.owner()).toBe('new');
});

test('un pedido cancelado, en tránsito o no autorizado no modifica el reclamo', async () => {
  const f = fixture(false);
  await expect(reassignOwnDelivery(f.db, 'order', 'owner', 'new', version)).rejects.toMatchObject({ code: 'REASSIGN_UNAVAILABLE' });
  expect(f.owner()).toBe('old');
  expect(f.query).toHaveBeenCalledTimes(1);
});
