import { registerRestaurantWebPushV2 } from './restaurant-web-push-v2';

const KEY = 'sadel.restaurant.push.v2.web.pending';
const token = `e30.${Buffer.from(JSON.stringify({
  sid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
})).toString('base64url')}.signature`;

describe('restaurant Web Push V2 registration', () => {
  const values = new Map<string, string>();
  const requestLock = jest.fn(async (_name: string, _options: unknown, work: () => Promise<unknown>) => work());

  beforeEach(() => {
    values.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { locks: { request: requestLock } },
    });
    requestLock.mockClear();
  });

  it('persists before sending and clears only after a valid revision response', async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    const request = jest.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path.startsWith('/notifications/web-push-v2/revision')) {
        return Response.json({ success: true, revision: '0' });
      }
      expect(JSON.parse(values.get(KEY) || 'null')).toMatchObject({ expectedRevision: '0' });
      return Response.json({ success: true, status: 'applied', revision: '1' });
    });
    const binding = await registerRestaurantWebPushV2({
      token, endpoint: 'https://web.push.apple.com/device',
      p256dh: 'p'.repeat(87), auth: 'a'.repeat(22), request,
      isSessionCurrent: () => true,
    });
    expect(binding).toMatch(/^[0-9a-f-]{36}$/i);
    expect(calls.map(call => call.path.split('?')[0])).toEqual([
      '/notifications/web-push-v2/revision', '/notifications/web-push-v2',
    ]);
    expect(values.has(KEY)).toBe(false);
    expect(requestLock).toHaveBeenCalledTimes(1);
  });

  it('replays the exact durable operation after an ambiguous network failure', async () => {
    let postCalls = 0;
    let operation: Record<string, unknown> | null = null;
    const request = jest.fn(async (path: string, _init?: RequestInit) => {
      if (path.startsWith('/notifications/web-push-v2/revision')) {
        return Response.json({ success: true, revision: '3' });
      }
      postCalls += 1;
      const current = JSON.parse(values.get(KEY) || 'null') as Record<string, unknown>;
      operation ??= current;
      expect(current).toEqual(operation);
      if (postCalls === 1) throw new Error('connection lost');
      return Response.json({ success: true, status: 'replayed', revision: '4' });
    });
    const args = {
      token, endpoint: 'https://web.push.apple.com/device',
      p256dh: 'p'.repeat(87), auth: 'a'.repeat(22), request,
      isSessionCurrent: () => true,
    };
    await expect(registerRestaurantWebPushV2(args)).rejects.toThrow('connection lost');
    expect(values.has(KEY)).toBe(true);
    await registerRestaurantWebPushV2(args);
    expect(postCalls).toBe(2);
    expect(values.has(KEY)).toBe(false);
  });

  it('reconciles a changed browser subscription before replacing the pending payload', async () => {
    values.set(KEY, JSON.stringify({
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      operationId: '11111111-1111-4111-8111-111111111111',
      expectedRevision: '2',
      endpoint: 'https://web.push.apple.com/device',
      payloadHash: '0'.repeat(64),
    }));
    const request = jest.fn(async (path: string, init?: RequestInit) => {
      if (path === '/notifications/web-push-v2/revision') {
        return Response.json({ success: true, revision: '4' });
      }
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ expectedRevision: '4', p256dh: 'q'.repeat(87), auth: 'b'.repeat(22) });
      expect(body.operationId).not.toBe('11111111-1111-4111-8111-111111111111');
      return Response.json({ success: true, status: 'applied', revision: '5' });
    });
    await registerRestaurantWebPushV2({
      token, endpoint: 'https://web.push.apple.com/device',
      p256dh: 'q'.repeat(87), auth: 'b'.repeat(22), request,
      isSessionCurrent: () => true,
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(values.has(KEY)).toBe(false);
  });
});
