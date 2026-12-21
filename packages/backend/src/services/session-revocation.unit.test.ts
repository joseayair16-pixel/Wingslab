import { revokeAllSessionsForUser } from './session-revocation.service';

const sql = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?');

it('revocar todas las sesiones elimina también las suscripciones push del usuario', async () => {
  const executeRaw = jest.fn().mockResolvedValue(1);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  await revokeAllSessionsForUser('user-1', {
    $executeRaw: executeRaw,
    refreshToken: { updateMany },
  } as never);

  const statements = executeRaw.mock.calls.map(sql);
  expect(statements).toEqual(expect.arrayContaining([
    expect.stringContaining('UPDATE "AccountSession"'),
    expect.stringContaining('UPDATE "WingslabDriverSession"'),
    expect.stringContaining('DELETE FROM "PushSubscription"'),
    expect.stringContaining('DELETE FROM "FcmToken"'),
  ]));
  for (const call of executeRaw.mock.calls.filter(entry => sql(entry).includes('DELETE FROM'))) {
    expect(call.slice(1)).toEqual(['user-1']);
  }
  expect(updateMany).toHaveBeenCalledWith({
    where: { userId: 'user-1', revokedAt: null },
    data: { revokedAt: expect.any(Date) },
  });
});
