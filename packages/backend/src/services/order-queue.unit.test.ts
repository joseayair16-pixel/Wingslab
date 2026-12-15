import { InMemoryRedis } from '../config/redis.memory';
import { getRedis } from '../config/redis';
import {
  dequeueRestaurantOrder, enqueueRestaurantOrder, getActiveSinceMs, getRestaurantQueue,
} from './order-workflow.service';

jest.mock('../config/redis', () => ({ getRedis: jest.fn() }));

let redis: InMemoryRedis;

beforeEach(() => {
  redis = new InMemoryRedis();
  (getRedis as jest.Mock).mockReturnValue(redis);
  jest.useFakeTimers({ toFake: ['Date'] });
  jest.setSystemTime(100_000);
});

afterEach(() => jest.useRealTimers());

test('liberar pedidos antiguos conserva la cabeza y ordena los pendientes por creación', async () => {
  await enqueueRestaurantOrder('r', 'head', new Date(5000));
  jest.setSystemTime(101_000);
  await enqueueRestaurantOrder('r', 'late', new Date(4000), { onlyIfAbsent: true });
  await enqueueRestaurantOrder('r', 'early', new Date(1000), { onlyIfAbsent: true });
  await enqueueRestaurantOrder('r', 'middle', new Date(3000), { onlyIfAbsent: true });
  expect((await getRestaurantQueue('r')).map((entry) => entry.orderId))
    .toEqual(['head', 'early', 'middle', 'late']);
  expect(await getActiveSinceMs('head')).toBe(100_000);
  expect(await getActiveSinceMs('early')).toBeNull();
  expect(await enqueueRestaurantOrder('r', 'head', new Date(0), { onlyIfAbsent: true }))
    .toEqual({ position: 1, queueLength: 4, inserted: false });
  expect(await getActiveSinceMs('head')).toBe(100_000);
});

test('retirar un pendiente o un ausente no reinicia la revisión ni anuncia siguiente', async () => {
  await enqueueRestaurantOrder('r', 'head', new Date(1000));
  await enqueueRestaurantOrder('r', 'waiting', new Date(2000));
  jest.setSystemTime(110_000);
  expect(await dequeueRestaurantOrder('r', 'waiting')).toEqual({ nextOrderId: null, queueLength: 1 });
  expect(await dequeueRestaurantOrder('r', 'missing')).toEqual({ nextOrderId: null, queueLength: 1 });
  expect(await getActiveSinceMs('head')).toBe(100_000);
});

test('solo retirar la cabeza activa al siguiente, incluso con llamadas concurrentes', async () => {
  await enqueueRestaurantOrder('r', 'head', new Date(1000));
  await enqueueRestaurantOrder('r', 'next', new Date(2000));
  jest.setSystemTime(110_000);
  const results = await Promise.all([
    dequeueRestaurantOrder('r', 'head'),
    dequeueRestaurantOrder('r', 'head'),
  ]);
  expect(results).toEqual([
    { nextOrderId: 'next', queueLength: 1 },
    { nextOrderId: null, queueLength: 1 },
  ]);
  expect(await getActiveSinceMs('next')).toBe(110_000);
});
