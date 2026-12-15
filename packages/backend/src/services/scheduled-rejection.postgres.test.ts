/** Run only with scripts/wingslab-test-scheduled-rejection.sh. */
import { OrderStatus, PrismaClient } from '@prisma/client';
import { rejectScheduledOrdersForLateOpening, SCHEDULED_NO_OPEN_REJECTED, SCHEDULED_RELEASED } from './scheduled-no-open';
import { updateOrderStatusByRestaurant } from './order-workflow.service';
import { getOperationalWindow } from './restaurant-operational-history';
import { scheduledShiftOpening } from './scheduled-shift';

jest.mock('../utils/events', () => ({ appEvents: { emit: jest.fn() } }));
jest.mock('../config/single-restaurant', () => ({ RESTAURANT_ID: 'scheduled-test-restaurant' }));

const restaurant = { id: 'scheduled-test-restaurant', userId: 'owner' };
let db: PrismaClient;
const opening = new Date('2025-01-06T10:00:00.000Z');
const deadline = new Date(opening.getTime() + 15 * 60_000);

beforeAll(async () => {
  const value = process.env.QR_CLAIM_TEST_DATABASE_URL || '';
  const url = new URL(value);
  if (process.env.QR_CLAIM_TEST_ENABLE !== '1' || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' || !url.port || url.username !== 'qr_claim_test' ||
      url.pathname !== '/qr_claim_test' || url.search) throw new Error('Refusing non-dedicated database');
  const generated = process.env.SCHEDULED_TEST_PRISMA_CLIENT || '';
  if (!generated.endsWith('/client') || !generated.includes('wingslab-scheduled.'))
    throw new Error('Refusing unexpected generated client');
  const Client = require(generated).PrismaClient as typeof PrismaClient;
  db = new Client({ datasources: { db: { url: value } } });
  const [identity] = await db.$queryRaw<any[]>`
    SELECT current_database() database, current_user username,
      (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Restaurant") restaurants,
      (SELECT count(*) FROM "Order") orders`;
  if (identity.database !== 'qr_claim_test' || identity.username !== 'qr_claim_test' ||
      identity.users !== 0n || identity.restaurants !== 0n || identity.orders !== 0n)
    throw new Error('Refusing nonempty or unexpected database');
  await db.user.createMany({ data: ['owner', 'customer'].map(id => ({
    id, email: `${id}@example.invalid`, password: 'synthetic', phone: id, name: id,
    role: id === 'owner' ? 'RESTAURANT' as const : 'CUSTOMER' as const, region: 'test',
  })) });
  await db.restaurant.create({ data: { ...restaurant, name: 'Synthetic', description: 'Test',
    address: 'Test', latitude: 0, longitude: 0, region: 'test', contactPhone: 'test',
    email: 'test@example.invalid', isAcceptingOrders: false } });
  await db.customer.create({ data: { id: 'customer-id', userId: 'customer' } });
});
afterAll(async () => { await db?.$disconnect(); });

async function order(id: string, shift: Date | null = opening) {
  await db.order.create({ data: { id, orderReference: id, restaurantId: restaurant.id, customerId: 'customer-id',
    subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod: 'CASH',
    estimatedDeliveryTime: new Date('2025-01-06T11:00:00Z'), scheduledDeliveryAt: new Date('2025-01-06T11:00:00Z'),
    scheduledShiftOpensAt: shift, status: 'PENDING', fulfillmentType: 'PICKUP' } });
}
async function history(rows: Array<{ start: Date; end: Date | null; open: boolean }>) {
  await db.$executeRaw`DELETE FROM "RestaurantOperationalInterval" WHERE "restaurantId" = ${restaurant.id}`;
  for (const row of rows) {
    await db.$executeRaw`INSERT INTO "RestaurantOperationalInterval"
      ("restaurantId", "startedAt", "endedAt", "status", "isAcceptingOrders", "isPaused")
      VALUES (${restaurant.id}, ${row.start}, ${row.end}, 'ACTIVE', ${row.open}, false)`;
  }
}
const closed = () => history([{ start: opening, end: null, open: false }]);
const run = (now = deadline) => rejectScheduledOrdersForLateOpening(db, restaurant, now);
const status = async (id: string) => (await db.order.findUniqueOrThrow({ where: { id } })).status;

test('trigger registra apertura y cierre y la lectura observa ambos estados', async () => {
  await db.restaurant.update({ where: { id: restaurant.id }, data: { isAcceptingOrders: true } });
  await db.restaurant.update({ where: { id: restaurant.id }, data: { isAcceptingOrders: false } });
  const rows = await db.$queryRaw<any[]>`SELECT * FROM "RestaurantOperationalInterval"
    WHERE "restaurantId" = ${restaurant.id} ORDER BY "id"`;
  expect(rows.slice(-2).map(r => r.isAcceptingOrders)).toEqual([true, false]);
  expect(rows[rows.length - 2].endedAt).not.toBeNull();
  expect(rows[rows.length - 1].endedAt).toBeNull();
});

test('deadline inclusivo, una sola transición y outbox durable', async () => {
  await closed(); await order('deadline');
  expect(await run(new Date(deadline.getTime() - 1))).toBe(0);
  expect(await status('deadline')).toBe('PENDING');
  expect(await run()).toBe(1);
  expect(await run()).toBe(0);
  expect(await status('deadline')).toBe('REJECTED');
  expect(await db.orderTracking.count({ where: { orderId: 'deadline', notes: SCHEDULED_NO_OPEN_REJECTED } })).toBe(1);
  const effects = await db.$queryRaw<any[]>`SELECT channel FROM "ScheduledEffectOutbox" WHERE "orderId" = 'deadline' ORDER BY channel`;
  expect(effects.map(x => x.channel)).toEqual(['PUSH', 'QUEUE', 'SOCKET']);
});

test('apertura parcial, historial desconocido, huecos y marcador de liberación impiden rechazo', async () => {
  await order('unknown'); await order('released'); await order('no-shift', null);
  await db.orderTracking.create({ data: { orderId: 'released', status: 'PENDING', notes: SCHEDULED_RELEASED } });
  await history([{ start: new Date(opening.getTime() + 1), end: null, open: false }]);
  expect(await run()).toBe(0);
  await history([{ start: opening, end: new Date(opening.getTime() + 1000), open: false },
    { start: new Date(opening.getTime() + 2000), end: null, open: false }]);
  expect(await run()).toBe(0);
  await history([{ start: opening, end: new Date(opening.getTime() + 1000), open: true },
    { start: new Date(opening.getTime() + 1000), end: null, open: false }]);
  expect(await getOperationalWindow(db, restaurant.id, opening, deadline)).toEqual({ covered: true, wasOpen: true });
  expect(await run()).toBe(0);
  await closed();
  expect(await run()).toBe(1);
  expect(await status('unknown')).toBe('REJECTED');
  expect(await status('released')).toBe('PENDING');
  expect(await status('no-shift')).toBe('PENDING');
});

test('aceptación y rechazo concurrentes solo producen una decisión', async () => {
  await closed(); await order('race');
  const results = await Promise.allSettled([
    run(),
    updateOrderStatusByRestaurant({ prisma: db, restaurantUserId: restaurant.userId, orderId: 'race',
      nextStatus: OrderStatus.CONFIRMED, trackingNote: 'aceptación sintética' }),
  ]);
  const final = await status('race');
  expect(final).toBe('REJECTED');
  expect(await db.orderTracking.count({ where: { orderId: 'race', status: { in: ['CONFIRMED', 'REJECTED'] } } })).toBe(1);
  expect(results[1].status).toBe('rejected');
});

test('aceptación manual respeta plazo, historial y liberación sin depender del cron', async () => {
  const accept = (id: string, immediate = false) => updateOrderStatusByRestaurant({
    prisma: db, restaurantUserId: restaurant.userId, orderId: id,
    nextStatus: immediate ? OrderStatus.PREPARING : OrderStatus.CONFIRMED,
    acceptImmediately: immediate, trackingNote: 'aceptación sintética',
  });
  await closed();
  await order('expired-manual');
  await expect(accept('expired-manual')).rejects.toMatchObject({ code: 'SCHEDULED_NO_OPEN_EXPIRED' });
  expect(await status('expired-manual')).toBe('PENDING');
  await order('expired-immediate');
  await expect(accept('expired-immediate', true)).rejects.toMatchObject({ code: 'SCHEDULED_NO_OPEN_EXPIRED' });
  await order('future-opening', new Date(Date.now() + 60_000));
  await accept('future-opening');
  await order('before-deadline', new Date(Date.now() - 60_000));
  await accept('before-deadline');
  await order('manual-released');
  await db.orderTracking.create({ data: { orderId: 'manual-released', status: 'PENDING', notes: SCHEDULED_RELEASED } });
  await accept('manual-released');
  await history([{ start: new Date(opening.getTime() + 1), end: null, open: false }]);
  await order('manual-unknown');
  await accept('manual-unknown');
  await history([{ start: opening, end: null, open: true }]);
  await order('manual-opened');
  await accept('manual-opened');
});

test('turno nocturno conserva la apertura del día anterior en el rechazo', async () => {
  const shift = scheduledShiftOpening(new Date('2025-01-07T07:00:00Z'),
    [{ dayOfWeek: 1, openTime: '22:00', closeTime: '02:00' }]);
  expect(shift?.toISOString()).toBe('2025-01-07T04:00:00.000Z');
  await history([{ start: shift!, end: null, open: false }]);
  await order('night', shift);
  expect(await run(new Date(shift!.getTime() + 15 * 60_000))).toBe(1);
  expect(await status('night')).toBe('REJECTED');
});
