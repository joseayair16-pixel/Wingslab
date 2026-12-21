import { mutateRestaurantPushV2, mutateRestaurantWebPushV2 } from './restaurant-push-v2.service';
import { withPushRegistrationFence } from './push-registration-fence.service';
import { createPushV2Pending, PendingPushV2, PushV2PendingAdapter } from '../../../web-restaurant/src/lib/restaurant-push-v2-pending';

jest.mock('./push-registration-fence.service', () => ({ withPushRegistrationFence: jest.fn() }));
const fence = jest.mocked(withPushRegistrationFence);
const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const operationId = '11111111-1111-4111-8111-111111111111';
const principal = { userId: 'restaurant', sessionId, role: 'RESTAURANT' };
const register = { token: 'device', operationId, expectedRevision: '0', action: 'register' as const, platform: 'android', appVersion: null };

beforeEach(() => jest.resetAllMocks());

test('validates principal and strictly rejects malformed or extra fields before fencing', async () => {
  expect(await mutateRestaurantPushV2({ ...principal, role: 'CUSTOMER' }, register)).toEqual({ status: 'unauthorized' });
  expect(await mutateRestaurantPushV2(principal, { ...register, userId: 'victim' })).toEqual({ status: 'invalid' });
  expect(await mutateRestaurantPushV2(principal, { ...register, expectedRevision: '9223372036854775807' })).toEqual({ status: 'invalid' });
  expect(fence).not.toHaveBeenCalled();
});

test('register and tombstone execute only through the transactional callback', async () => {
  const tx = { fcmToken: { upsert: jest.fn(), deleteMany: jest.fn() } };
  fence.mockImplementation(async (_input, apply) => {
    await apply(tx as any);
    return { status: 'applied', revision: '1' };
  });
  await mutateRestaurantPushV2(principal, register);
  expect(fence.mock.calls[0][0]).toMatchObject({ sessionId, userId: 'restaurant', tombstone: false, payload: '["register","android",null]' });
  expect(tx.fcmToken.upsert).toHaveBeenCalledWith(expect.objectContaining({
    where: { token: 'device' }, update: expect.objectContaining({ userId: 'restaurant', sessionId, bindingId: operationId }),
  }));
  await mutateRestaurantPushV2(principal, { action: 'remove', token: 'device', operationId, expectedRevision: '1' });
  expect(fence.mock.calls[1][0].tombstone).toBe(true);
  expect(tx.fcmToken.deleteMany).toHaveBeenCalledWith({ where: { token: 'device', userId: 'restaurant' } });
});

test('web subscription register is session-fenced and stores the exact binding operation', async () => {
  const tx = { pushSubscription: { upsert: jest.fn(), deleteMany: jest.fn() } };
  fence.mockImplementation(async (_input, apply) => {
    await apply(tx as any);
    return { status: 'applied', revision: '1' };
  });
  const endpoint = 'https://web.push.apple.com/push/opaque';
  const body = {
    action: 'register', endpoint, p256dh: 'p'.repeat(80), auth: 'a'.repeat(20),
    operationId, expectedRevision: '0',
  };
  expect(await mutateRestaurantWebPushV2(principal, body)).toEqual({
    status: 'applied', revision: '1', bindingId: operationId,
  });
  expect(fence.mock.calls[0][0]).toMatchObject({
    kind: 'web', identifier: endpoint, userId: 'restaurant', sessionId,
    operationId, expectedRevision: '0', tombstone: false,
  });
  expect(tx.pushSubscription.upsert).toHaveBeenCalledWith({
    where: { endpoint },
    create: { endpoint, userId: 'restaurant', sessionId, p256dh: body.p256dh, auth: body.auth, bindingId: operationId },
    update: { userId: 'restaurant', sessionId, p256dh: body.p256dh, auth: body.auth, bindingId: operationId },
  });
});

test('web subscription rejects malformed or non-HTTPS providers before fencing', async () => {
  const body = {
    action: 'register', endpoint: 'http://evil.example/push', p256dh: 'p'.repeat(80),
    auth: 'a'.repeat(20), operationId, expectedRevision: '0',
  };
  expect(await mutateRestaurantWebPushV2(principal, body)).toEqual({ status: 'invalid' });
  expect(fence).not.toHaveBeenCalled();
});

test('lost response retries the exact durable operation; conflict never rebases', async () => {
  let pending: PendingPushV2 | null = null;
  const adapter: PushV2PendingAdapter = {
    exclusive: async work => work(),
    read: async () => pending,
    write: async value => { pending = value; },
    complete: jest.fn(async () => { pending = null; }),
    currentSessionId: async () => sessionId,
    send: jest.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ status: 'conflict', revision: '1' }).mockResolvedValueOnce({ status: 'replayed', revision: '1' }),
  };
  const client = createPushV2Pending(adapter);
  await client.stage({ ...register, sessionId });
  await expect(client.retry()).rejects.toThrow('lost');
  expect((await client.retry()).status).toBe('conflict');
  expect(pending).not.toBeNull();
  expect((await client.retry()).status).toBe('replayed');
  expect(adapter.send).toHaveBeenCalledTimes(3);
  expect(jest.mocked(adapter.send).mock.calls.every(([value]) => value.operationId === operationId && value.expectedRevision === '0')).toBe(true);
  expect(adapter.complete).toHaveBeenCalledWith(expect.objectContaining({ operationId }), '1');
});

test('session changes, failed persistence and invalid responses do not discard pending work', async () => {
  let pending: PendingPushV2 | null = null;
  let current: string | null = sessionId;
  const adapter: PushV2PendingAdapter = {
    exclusive: async work => work(), read: async () => pending,
    write: async value => { pending = value; },
    complete: jest.fn().mockRejectedValue(new Error('disk')),
    currentSessionId: async () => current,
    send: jest.fn().mockResolvedValue({ status: 'applied', revision: '1' }),
  };
  const client = createPushV2Pending(adapter);
  await client.stage({ ...register, sessionId });
  current = 'other';
  expect((await client.retry()).status).toBe('session-changed');
  expect(adapter.send).not.toHaveBeenCalled();
  current = sessionId;
  await expect(client.retry()).rejects.toThrow('disk');
  expect(pending).not.toBeNull();
  jest.mocked(adapter.send).mockResolvedValue({ status: 'applied', revision: '2' });
  await expect(client.retry()).rejects.toThrow('Invalid push revision');
  expect(pending).not.toBeNull();
});
