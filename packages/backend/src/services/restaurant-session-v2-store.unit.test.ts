import { webcrypto } from 'crypto';
import { createRestaurantSessionV2Store, RESTAURANT_SESSION_V2_KEY, RESTAURANT_SESSION_V2_LOCK, SessionStoreEnvironment } from '../../../shared/src/restaurant-session-v2-store';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function fixture() {
  const values = new Map<string, string>();
  const storage = {
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: jest.fn((key: string) => { values.delete(key); }),
  };
  let tail: Promise<unknown> = Promise.resolve();
  const request = jest.fn((_name: string, _options: unknown, fn: () => unknown) => {
    const next = tail.then(fn); tail = next.catch(() => undefined); return next;
  });
  const env = { storage, locks: { request }, crypto: webcrypto } as unknown as SessionStoreEnvironment;
  return { values, storage, request, env, store: createRestaurantSessionV2Store(env) };
}
const loginReply = (n: string) => ({ status: 200, body: { success: true, data: { token: `access-${n}`, refreshToken: `refresh-${n}`, user: { id: n } } } });
const refreshReply = (n: string) => ({ status: 200, body: { success: true, data: { token: `access-${n}`, refreshToken: `refresh-${n}` } } });
const unauthorized = { status: 401, body: { success: false, error: { code: 'INVALID_REFRESH_TOKEN' } } };

describe('restaurant session v2 coordinator', () => {
  it('fences login intent before network, including cancellation with no session', async () => {
    const f = fixture(); const other = createRestaurantSessionV2Store(f.env);
    const gate = deferred<ReturnType<typeof loginReply>>(); const entered = deferred<void>();
    const slow = f.store.login(() => { entered.resolve(); return gate.promise; });
    await entered.promise;
    const winner = await other.login(async () => loginReply('2'));
    gate.resolve(loginReply('1'));
    expect(await slow).toBeNull(); expect(f.store.read()).toEqual(winner);
    const gate2 = deferred<ReturnType<typeof loginReply>>(); const entered2 = deferred<void>();
    const slow2 = f.store.login(() => { entered2.resolve(); return gate2.promise; });
    await entered2.promise; await f.store.close(winner!.generation);
    gate2.resolve(loginReply('3')); expect(await slow2).toBeNull(); expect(f.store.read()).toBeNull();
    const gate3 = deferred<ReturnType<typeof loginReply>>(); const entered3 = deferred<void>();
    const slow3 = f.store.login(() => { entered3.resolve(); return gate3.promise; });
    await entered3.promise; await other.cancelLogin(); gate3.resolve(loginReply('4'));
    expect(await slow3).toBeNull(); expect(f.store.read()).toBeNull();
    expect(f.request.mock.calls.every(c => c[0] === RESTAURANT_SESSION_V2_LOCK)).toBe(true);
  });
  it('persists canonical operation, adapts exact wire contract and retains identity and user', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    let op = '';
    await expect(f.store.refresh(initial.generation, async input => {
      op = input.operation; expect(input.refreshToken).toBe('refresh-1');
      expect(Buffer.from(op, 'base64url').toString('base64url')).toBe(op);
      expect(Buffer.from(op, 'base64url')).toHaveLength(32);
      expect(f.store.read()?.pending?.operationId).toBe(op); throw new Error('lost');
    })).rejects.toThrow('lost');
    const result = await f.store.refresh(initial.generation, async input => {
      expect(input).toEqual({ refreshToken: 'refresh-1', operation: op }); return refreshReply('2');
    });
    expect(result).toMatchObject({ generation: initial.generation, token: 'access-2', refresh: 'refresh-2', usuario: { id: '1' }, pending: null });
    expect(result!.revision).not.toBe(initial.revision);
  });
  it('fences duplicate results and stale 401 after successful rotation', async () => {
    const f = fixture(); const other = createRestaurantSessionV2Store(f.env);
    const initial = (await f.store.login(async () => loginReply('1')))!;
    const gate = deferred<typeof unauthorized>(); const entered = deferred<void>(); let input1: unknown;
    const late = f.store.refresh(initial.generation, input => { input1 = input; entered.resolve(); return gate.promise; });
    await entered.promise;
    const winner = await other.refresh(initial.generation, async input => { expect(input).toEqual(input1); return refreshReply('2'); });
    gate.resolve(unauthorized); expect(await late).toBeNull(); expect(f.store.read()).toEqual(winner);
    expect(await f.store.refresh(initial.generation, async () => unauthorized)).toBeNull(); expect(f.store.read()).toBeNull();
  });
  it('does not resurrect after replacement or close during refresh', async () => {
    for (const action of ['login', 'close'] as const) {
      const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
      const gate = deferred<ReturnType<typeof refreshReply>>(); const entered = deferred<void>();
      const pending = f.store.refresh(initial.generation, () => { entered.resolve(); return gate.promise; });
      await entered.promise;
      const replacement = action === 'login' ? await f.store.login(async () => loginReply('2')) : null;
      if (action === 'close') await f.store.close(initial.generation);
      gate.resolve(refreshReply('3')); expect(await pending).toBeNull(); expect(f.store.read()).toEqual(replacement);
    }
  });
  it('does not cancel a newer in-flight login when the old refresh is rejected', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    const gate = deferred<ReturnType<typeof loginReply>>(); const entered = deferred<void>();
    const login = f.store.login(() => { entered.resolve(); return gate.promise; });
    await entered.promise;
    expect(await f.store.refresh(initial.generation, async () => unauthorized)).toBeNull();
    gate.resolve(loginReply('2'));
    expect(await login).toMatchObject({ refresh: 'refresh-2' });
  });
  it('closes after remote logout using historical refresh and never closes replacement', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    const gate = deferred<{ status: number; body: { success: boolean } }>(); const entered = deferred<void>();
    const logout = f.store.logout(initial.generation, input => {
      expect(input).toEqual({ refreshToken: 'refresh-1' }); expect(f.store.read()).toEqual(initial); entered.resolve(); return gate.promise;
    });
    await entered.promise; const replacement = await f.store.login(async () => loginReply('2'));
    gate.resolve({ status: 200, body: { success: true } }); expect(await logout).toBe(true);
    expect(f.store.read()).toEqual(replacement); expect(await f.store.close(initial.generation)).toBe(false);
  });
  it('retains the local session if remote logout is unconfirmed', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    await expect(f.store.logout(initial.generation, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(f.store.read()).toEqual(initial);
  });
  it('closes the same session if refresh finishes while remote logout is pending', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    const gate = deferred<{ status: number; body: { success: boolean } }>(); const entered = deferred<void>();
    const logout = f.store.logout(initial.generation, () => { entered.resolve(); return gate.promise; });
    await entered.promise;
    expect(await f.store.refresh(initial.generation, async () => refreshReply('2')))
      .toMatchObject({ generation: initial.generation, refresh: 'refresh-2' });
    gate.resolve({ status: 200, body: { success: true } });
    expect(await logout).toBe(true);
    expect(f.store.read()).toBeNull();
  });
  it('preserves ambiguous replies and commit failures for retry', async () => {
    const f = fixture(); const initial = (await f.store.login(async () => loginReply('1')))!;
    let op = '';
    await expect(f.store.refresh(initial.generation, async input => { op = input.operation; return { status: 401, body: {} }; })).rejects.toThrow('Ambiguous');
    await expect(f.store.refresh(initial.generation, async input => {
      expect(input.operation).toBe(op); f.storage.setItem.mockImplementationOnce(() => { throw new Error('quota'); }); return refreshReply('2');
    })).rejects.toThrow('quota');
    expect(f.store.read()?.pending?.operationId).toBe(op);
    expect(await f.store.refresh(initial.generation, async input => { expect(input.operation).toBe(op); return refreshReply('2'); })).toMatchObject({ refresh: 'refresh-2' });
  });
  it('fails closed on unavailable locks, storage, corrupt records and noncanonical operation', async () => {
    const f = fixture(); const noLocks = createRestaurantSessionV2Store({ ...f.env, locks: undefined as any });
    await expect(noLocks.login(async () => loginReply('1'))).rejects.toThrow('Web Locks unavailable');
    const send = jest.fn(async () => loginReply('1'));
    f.storage.setItem.mockImplementationOnce(() => { throw new Error('storage failed'); });
    await expect(f.store.login(send)).rejects.toThrow('storage failed'); expect(send).not.toHaveBeenCalled();
    const initial = (await f.store.login(async () => loginReply('1')))!;
    const record = JSON.parse(f.values.get(RESTAURANT_SESSION_V2_KEY)!);
    record.session.pending = { operationId: 'A'.repeat(42) + 'B' };
    f.values.set(RESTAURANT_SESSION_V2_KEY, JSON.stringify(record));
    const refreshSend = jest.fn();
    await expect(f.store.refresh(initial.generation, refreshSend)).rejects.toThrow('Invalid session record'); expect(refreshSend).not.toHaveBeenCalled();
    f.values.set(RESTAURANT_SESSION_V2_KEY, '{'); expect(() => f.store.read()).toThrow('Invalid session record');
  });
});
