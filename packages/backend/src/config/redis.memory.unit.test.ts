import { InMemoryRedis } from './redis.memory';

test('InMemoryRedis models ZADD NX without replacing or corrupting queue members', async () => {
  const redis = new InMemoryRedis();

  await expect(redis.zadd('queue', 'NX', 100, 'order-a')).resolves.toBe(1);
  await expect(redis.zadd('queue', 'NX', 200, 'order-a')).resolves.toBe(0);
  await expect(redis.zrange('queue', 0, -1)).resolves.toEqual(['order-a']);
  await expect(redis.zrank('queue', 'order-a')).resolves.toBe(0);
  await expect(redis.zadd('queue', 50, 'order-b')).resolves.toBe(1);
  await expect(redis.zrange('queue', 0, -1)).resolves.toEqual(['order-b', 'order-a']);
});
