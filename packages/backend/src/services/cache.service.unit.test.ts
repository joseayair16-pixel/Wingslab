import { getCached, getOrLoadCached, invalidateCache } from './cache.service';
import { getRedis } from '../config/redis';

async function flushMicrotasksUntil(check: () => boolean) {
  for (let attempts = 0; attempts < 10 && !check(); attempts += 1) await Promise.resolve();
  expect(check()).toBe(true);
}

describe('read-through Redis cache', () => {
  const prefix = 'cache-unit-test';
  const id = `${process.pid}-${Date.now()}`;

  it('coalesces concurrent misses and applies a TTL', async () => {
    let resolve: ((value: { title: string }) => void) | undefined;
    const loader = jest.fn(() => new Promise<{ title: string }>((done) => { resolve = done; }));
    const first = getOrLoadCached(prefix, id, 15, loader);
    const second = getOrLoadCached(prefix, id, 15, loader);
    await flushMicrotasksUntil(() => Boolean(resolve));
    resolve!({ title: 'public' });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { title: 'public' }, { title: 'public' },
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(await getCached<{ title: string }>(prefix, id)).toEqual({ title: 'public' });
    expect(await getRedis().ttl(`cache:${prefix}:${id}`)).toBeGreaterThan(0);
  });

  it('does not repopulate an invalidated entry from an older in-flight read', async () => {
    const staleId = `${id}-stale`;
    let resolve: ((value: { revision: number }) => void) | undefined;
    const oldRead = getOrLoadCached(prefix, staleId, 15, () =>
      new Promise<{ revision: number }>((done) => { resolve = done; }));
    await flushMicrotasksUntil(() => Boolean(resolve));
    await invalidateCache(prefix, staleId);
    resolve!({ revision: 1 });
    await oldRead;

    const fresh = await getOrLoadCached(prefix, staleId, 15, async () => ({ revision: 2 }));
    expect(fresh).toEqual({ revision: 2 });
    expect(await getCached<{ revision: number }>(prefix, staleId)).toEqual({ revision: 2 });
  });
});
