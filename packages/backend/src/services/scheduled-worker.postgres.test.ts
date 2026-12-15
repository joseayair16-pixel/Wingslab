/** Run only with scripts/wingslab-test-scheduled-worker.sh. */
import type { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { enqueueRestaurantOrder, getRestaurantQueue } from './order-workflow.service';
import { recordScheduledEffects, dispatchScheduledEffects } from './scheduled-effect-outbox';
import { scheduledEffectHandlers } from '../jobs/scheduled-effect.job';
import { createScheduledQueueReconciler } from '../jobs/scheduled-queue-reconciliation';
import { SCHEDULED_RELEASED } from './scheduled-release-marker';
import { emitNotification } from './socket.service';
import { sendPushNotification } from './notification.service';

jest.mock('../config/redis', () => ({ getRedis: () => mockRedis }));
jest.mock('./socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('./notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../utils/events', () => ({ appEvents: { emit: jest.fn() } }));
jest.mock('../config/single-restaurant', () => ({ RESTAURANT_ID: 'scheduled-worker-restaurant' }));

let mockRedis: Redis;
let db: PrismaClient;
const restaurantId = 'scheduled-worker-restaurant';
const errors = jest.fn();
const io = {} as any;

beforeAll(async () => {
  const dbUrl = new URL(process.env.QR_CLAIM_TEST_DATABASE_URL || '');
  const redisUrl = new URL(process.env.QR_AUTH_TEST_REDIS_URL || '');
  const generated = process.env.SCHEDULED_TEST_PRISMA_CLIENT || '';
  if (process.env.QR_CLAIM_TEST_ENABLE !== '1' ||
      !['postgres:', 'postgresql:'].includes(dbUrl.protocol) || dbUrl.hostname !== '127.0.0.1' ||
      !dbUrl.port || dbUrl.username !== 'qr_claim_test' || dbUrl.pathname !== '/qr_claim_test' || dbUrl.search ||
      redisUrl.protocol !== 'redis:' || redisUrl.hostname !== '127.0.0.1' || !redisUrl.port ||
      redisUrl.pathname !== '/15' || redisUrl.username || redisUrl.password || redisUrl.search ||
      !generated.endsWith('/client') || !generated.includes('wingslab-scheduled.')) {
    throw new Error('Refusing unexpected integration services');
  }
  const Client = require(generated).PrismaClient as typeof PrismaClient;
  db = new Client({ datasources: { db: { url: dbUrl.toString() } } });
  const [identity] = await db.$queryRaw<any[]>`SELECT current_database() database, current_user username,
    (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Order") orders`;
  if (identity.database !== 'qr_claim_test' || identity.username !== 'qr_claim_test' ||
      identity.users !== 0n || identity.orders !== 0n) throw new Error('Refusing nonempty database');
  mockRedis = new Redis(redisUrl.toString(), { maxRetriesPerRequest: 1 });
  if (await mockRedis.dbsize() !== 0) throw new Error('Refusing nonempty Redis');
  await db.user.createMany({ data: ['owner', 'customer'].map(id => ({
    id, email: `${id}@example.invalid`, password: 'synthetic', phone: id, name: id,
    role: id === 'owner' ? 'RESTAURANT' as const : 'CUSTOMER' as const, region: 'test',
  })) });
  await db.restaurant.create({ data: { id: restaurantId, userId: 'owner', name: 'Synthetic',
    description: 'Test', address: 'Test', latitude: 0, longitude: 0, region: 'test',
    contactPhone: 'test', email: 'test@example.invalid', isAcceptingOrders: false } });
  await db.customer.create({ data: { id: 'customer-id', userId: 'customer' } });
  (sendPushNotification as jest.Mock).mockResolvedValue({ totalAttempted: 1, totalSent: 1 });
});
afterAll(async () => { await mockRedis?.quit(); await db?.$disconnect(); });

async function order(id: string, status: 'PENDING' | 'REJECTED' = 'PENDING', released = true) {
  await db.order.create({ data: { id, orderReference: id, restaurantId, customerId: 'customer-id',
    subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod: 'CASH',
    createdAt: new Date('2025-01-01T00:00:00Z'), estimatedDeliveryTime: new Date('2025-01-02T00:00:00Z'),
    scheduledDeliveryAt: new Date('2025-01-02T00:00:00Z'), status, fulfillmentType: 'PICKUP' } });
  if (released) await db.orderTracking.create({ data: { orderId: id, status, notes: SCHEDULED_RELEASED } });
}
const queue = async () => (await getRestaurantQueue(restaurantId)).map(x => x.orderId);
const reconcile = () => createScheduledQueueReconciler(db, scheduledEffectHandlers(db, io).QUEUE, errors);
const channels = ['QUEUE', 'SOCKET', 'PUSH'] as const;
async function record(id: string, decision: 'RELEASE' | 'REJECT') {
  return recordScheduledEffects(db, id, decision, channels.map(channel => ({ channel, payload: {} })));
}
async function retryPending() {
  await (db as any).scheduledEffectOutbox.updateMany({
    where: { status: 'PENDING' }, data: { nextAttemptAt: new Date(0) },
  });
  return dispatchScheduledEffects(db, scheduledEffectHandlers(db, io), errors);
}

test('Lua real recupera pérdida de clave sin desplazar cabeza, duplicar ni notificar; retira terminal', async () => {
  await order('recover');
  await record('recover', 'RELEASE');
  const first = await dispatchScheduledEffects(db, scheduledEffectHandlers(db, io), errors);
  expect(first + await retryPending()).toBe(3);
  expect(await queue()).toEqual(['recover']);
  await mockRedis.del(`restaurant:queue:${restaurantId}`);
  await enqueueRestaurantOrder(restaurantId, 'head', new Date('2026-01-01T00:00:00Z'), { throwOnError: true });
  const active = await mockRedis.get('restaurant:queue:active:head');
  jest.clearAllMocks();
  const run = reconcile();
  await run(); await run();
  expect(await queue()).toEqual(['head', 'recover']);
  expect(await mockRedis.get('restaurant:queue:active:head')).toBe(active);
  expect(emitNotification).not.toHaveBeenCalled();
  expect(sendPushNotification).not.toHaveBeenCalled();
  await db.order.update({ where: { id: 'recover' }, data: { status: 'REJECTED' } });
  await run();
  expect(await queue()).toEqual(['head']);
  expect(errors).not.toHaveBeenCalled();
});

test('outbox RELEASE y REJECT persiste y despacha una vez por canal con proveedores simulados', async () => {
  await order('release');
  await order('reject', 'REJECTED', false);
  expect(await record('release', 'RELEASE')).toBe(3);
  expect(await record('release', 'RELEASE')).toBe(0);
  expect(await record('reject', 'REJECT')).toBe(3);
  expect(await record('reject', 'REJECT')).toBe(0);
  await enqueueRestaurantOrder(restaurantId, 'reject', new Date(), { throwOnError: true });
  jest.clearAllMocks();
  const first = await dispatchScheduledEffects(db, scheduledEffectHandlers(db, io), errors);
  expect(first + await retryPending()).toBe(6);
  expect(await dispatchScheduledEffects(db, scheduledEffectHandlers(db, io), errors)).toBe(0);
  expect((await queue())).toContain('release');
  expect((await queue())).not.toContain('reject');
  expect(emitNotification).toHaveBeenCalledTimes(2);
  expect(sendPushNotification).toHaveBeenCalledTimes(2);
  const rows = await (db as any).scheduledEffectOutbox.findMany({ where: { orderId: { in: ['release', 'reject'] } } });
  expect(rows).toHaveLength(6);
  expect(rows.every((r: any) => r.status === 'DELIVERED' && r.attempts >= 1)).toBe(true);
});

test('dos dispatchers concurrentes compiten por cada efecto sin duplicar entrega normal', async () => {
  await order('race');
  await record('race', 'RELEASE');
  jest.clearAllMocks();
  const handlers = scheduledEffectHandlers(db, io);
  const result = await Promise.all([
    dispatchScheduledEffects(db, handlers, errors),
    dispatchScheduledEffects(db, handlers, errors),
  ]);
  expect(result[0] + result[1] + await retryPending()).toBe(3);
  expect(emitNotification).toHaveBeenCalledTimes(1);
  expect(sendPushNotification).toHaveBeenCalledTimes(1);
  expect((await queue()).filter(id => id === 'race')).toHaveLength(1);
});
