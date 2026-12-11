/**
 * Opt-in only. Requires a separately provisioned, empty PostgreSQL database,
 * already migrated to the current schema. No migrations or containers are run.
 *
 * QR_CLAIM_TEST_DATABASE_URL=postgresql://qr_claim_test:...@127.0.0.1:PORT/qr_claim_test \
 * QR_CLAIM_TEST_ENABLE=1 npx jest --config jest.qr-postgres.config.cjs --runInBand
 *
 * The database and user must both be named qr_claim_test, and the server must
 * be reached over IPv4 loopback. Never point this at a WingsLab database.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient, OrderStatus } from '@prisma/client';
import { hashToken } from '../utils/crypto';
import { claimQrDelivery } from './qr-delivery-claim.service';
import { assignOwnDelivery, listRestaurantDeliveryAssignments, reassignOwnDelivery } from './delivery-assignment.service';
import { releaseOwnDelivery } from './delivery-release.service';
import { lockOwnDeliveryOrder } from './own-delivery-lock';
import { getOrCreateDeliveryToken } from './delivery-token.service';
import { prepareOwnDelivery, readUnclaimedOwnTicket, unclaimedOwnDeliveryAction, claimedOwnDeliveryActionById, readClaimedOwnDeliveryById, completeUnassignedOwnDeliveryByRestaurant } from './own-delivery.service';
import { cancelOrderByRestaurant, respondToCancellationRequest, updateOrderStatusByRestaurant } from './order-workflow.service';

jest.mock('../config/single-restaurant', () => ({ RESTAURANT_ID: 'qr-test-restaurant' }));
jest.mock('../utils/events', () => ({ appEvents: { emit: jest.fn() } }));

const enabled = process.env.QR_CLAIM_TEST_ENABLE === '1';
const suite = enabled ? describe : describe.skip;
const restaurantId = 'qr-test-restaurant';
const prefix = `qr-test-${randomUUID()}`;
const token = 'a'.repeat(43);
let db: PrismaClient;
let initialized = false;
const ids = {
  restaurantUser: `${prefix}-restaurant-user`,
  customerUser: `${prefix}-customer-user`,
  customer: `${prefix}-customer`,
  user1: `${prefix}-user1`,
  user2: `${prefix}-user2`,
  driver1: `${prefix}-driver1`,
  driver2: `${prefix}-driver2`,
  order: `${prefix}-order`,
};

function dedicatedUrl(): string {
  const value = process.env.QR_CLAIM_TEST_DATABASE_URL;
  if (!value) throw new Error('QR_CLAIM_TEST_DATABASE_URL is required');
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' || !url.port ||
      url.username !== 'qr_claim_test' || url.pathname !== '/qr_claim_test' ||
      [...url.searchParams.keys()].some(key => key !== 'connection_limit')) {
    throw new Error('Refusing non-dedicated QR test database URL');
  }
  return value;
}

suite('QR delivery claim against isolated PostgreSQL', () => {
  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url: dedicatedUrl() } } });
    const identity = await db.$queryRaw<Array<{ database: string; username: string }>>`
      SELECT current_database() AS database, current_user AS username
    `;
    if (identity[0]?.database !== 'qr_claim_test' || identity[0]?.username !== 'qr_claim_test') {
      throw new Error('Refusing unexpected PostgreSQL database identity');
    }
    // Do not touch a database containing application data, even if named correctly.
    const counts = await db.$queryRaw<Array<{ users: bigint; restaurants: bigint; orders: bigint }>>`
      SELECT (SELECT count(*) FROM "User") AS users,
             (SELECT count(*) FROM "Restaurant") AS restaurants,
             (SELECT count(*) FROM "Order") AS orders
    `;
    if (counts[0].users !== 0n || counts[0].restaurants !== 0n || counts[0].orders !== 0n) {
      throw new Error('Refusing non-empty QR test database');
    }
    initialized = true;
    const user = (id: string, role: 'RESTAURANT' | 'CUSTOMER' | 'DRIVER') => ({
      id, email: `${id}@example.invalid`, password: 'not-a-password',
      phone: id, name: 'Synthetic test', role, region: 'test',
    });
    await db.user.createMany({ data: [
      user(ids.restaurantUser, 'RESTAURANT'), user(ids.customerUser, 'CUSTOMER'),
      user(ids.user1, 'DRIVER'), user(ids.user2, 'DRIVER'),
    ] });
    await db.restaurant.create({ data: {
      id: restaurantId, userId: ids.restaurantUser, name: 'Synthetic',
      description: 'Test only', address: 'Test', latitude: 0, longitude: 0,
      region: 'test', contactPhone: 'test', email: 'test@example.invalid', hasOwnDelivery: true,
    } });
    await db.customer.create({ data: { id: ids.customer, userId: ids.customerUser } });
    await db.driver.createMany({ data: [
      { id: ids.driver1, userId: ids.user1, restaurantId, region: 'test', status: 'ACTIVE' },
      { id: ids.driver2, userId: ids.user2, restaurantId, region: 'test', status: 'ACTIVE' },
    ] });
    await db.order.create({ data: {
      id: ids.order, orderReference: prefix, restaurantId, customerId: ids.customer,
      subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0,
      paymentMethod: 'CASH', estimatedDeliveryTime: new Date(),
      status: 'READY', fulfillmentType: 'DELIVERY', deliveredByRestaurant: true,
      deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012',
    } });
    await db.deliveryToken.create({ data: {
      orderId: ids.order, token: hashToken(token), expiresAt: new Date(Date.now() + 3600_000),
    } });
  });

  afterAll(async () => {
    if (!db) return;
    try {
      if (initialized) {
        await db.$executeRaw`DELETE FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`;
        await db.$executeRaw`DELETE FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`;
        await db.$executeRaw`DELETE FROM "DeliveryReassignmentAudit" WHERE "orderId" = ${ids.order}`;
        await db.$executeRaw`DELETE FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
        await db.$executeRaw`DELETE FROM "DeliveryConfirmationAudit" WHERE "orderId" = ${ids.order}`;
        await db.orderTracking.deleteMany({ where: { orderId: ids.order } });
        await db.deliveryToken.deleteMany({ where: { orderId: ids.order } });
        await db.order.deleteMany({ where: { id: ids.order } });
        await db.driver.deleteMany({ where: { id: { in: [ids.driver1, ids.driver2] } } });
        await db.customer.deleteMany({ where: { id: ids.customer } });
        await db.restaurant.deleteMany({ where: { id: restaurantId, userId: ids.restaurantUser } });
        await db.user.deleteMany({ where: { id: { in: [ids.restaurantUser, ids.customerUser, ids.user1, ids.user2] } } });
      }
    } finally {
      await db.$disconnect();
    }
  });

  beforeEach(async () => {
    if (!initialized) return;
    await db.$executeRaw`DELETE FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`;
    await db.$executeRaw`DELETE FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`;
    await db.$executeRaw`DELETE FROM "DeliveryReassignmentAudit" WHERE "orderId" = ${ids.order}`;
    await db.$executeRaw`DELETE FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    await db.orderTracking.deleteMany({ where: { orderId: ids.order } });
    await db.driver.update({ where: { id: ids.driver1 }, data: { status: 'ACTIVE', availability: 'OFFLINE' } });
    await db.user.update({ where: { id: ids.user1 }, data: { status: 'ACTIVE' } });
    await db.driver.update({ where: { id: ids.driver2 }, data: { status: 'ACTIVE', availability: 'OFFLINE' } });
    await db.user.update({ where: { id: ids.user2 }, data: { status: 'ACTIVE' } });
    await db.order.update({ where: { id: ids.order }, data: {
      status: 'READY', driverId: null, deliveredByRestaurant: true, paymentMethod: 'CASH',
      paymentStatus: 'PENDING', deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012',
      cancellationRequestedAt: null, cancellationReason: null, cancelledBy: null,
      driverArrivedAtCustomer: null, pickedUpAt: null, inTransitAt: null, deliveredAt: null,
    } });
    await db.deliveryToken.upsert({
      where: { orderId: ids.order },
      create: { orderId: ids.order, token: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) },
      update: { token: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) },
    });
  });

  it('serializes restaurant assignment against an account claim', async () => {
    await db.order.update({ where: { id: ids.order }, data: { status: 'PREPARING' } });
    const results = await Promise.allSettled([
      assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 }),
      assignOwnDelivery(db, ids.order, { kind: 'restaurant', subject: ids.restaurantUser, driverId: ids.driver2 }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const claims = await db.$queryRaw<Array<{ driverId: string }>>`SELECT "driverId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    expect(claims).toHaveLength(1);
    expect([ids.driver1, ids.driver2]).toContain(claims[0].driverId);
  });

  it('rotates database-controlled claim identity across A → B → A and rejects forged identity', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const b = await reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    const a = await reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver1, b.claimVersion);
    expect(new Set([initial.claimVersion, b.claimVersion, a.claimVersion]).size).toBe(3);
    await expect(reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion))
      .rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    await expect(db.$executeRaw`UPDATE "QrDeliveryClaim" SET "claimVersion" = ${initial.claimVersion}::uuid WHERE "orderId" = ${ids.order}`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "QrDeliveryClaim" SET "claimedAt" = clock_timestamp() WHERE "orderId" = ${ids.order}`).rejects.toThrow();
    expect(await currentClaim()).toEqual({ driverId: ids.driver1, claimVersion: a.claimVersion });
    for (const action of ['start', 'arrive', 'location', 'deliver'] as const) {
      await expect(claimedOwnDeliveryActionById(db, ids.user1, ids.order, action, {
        claimVersion: initial.claimVersion, coords: [0, 0], cashReceived: true,
      })).rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
    expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
  });

  it('rejects forged actors and inactive driver accounts without creating a claim', async () => {
    const attempts = [
      { kind: 'driver' as const, subject: ids.customerUser },
      { kind: 'restaurant' as const, subject: ids.customerUser, driverId: ids.driver1 },
      { kind: 'restaurant' as const, subject: ids.restaurantUser, driverId: 'nonexistent-driver' },
    ];
    for (const actor of attempts) {
      await expect(assignOwnDelivery(db, ids.order, actor)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    }
    await db.driver.update({ where: { id: ids.driver1 }, data: { status: 'INACTIVE' } });
    await expect(assignOwnDelivery(db, ids.order, {
      kind: 'restaurant', subject: ids.restaurantUser, driverId: ids.driver1,
    })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    await db.driver.update({ where: { id: ids.driver1 }, data: { status: 'ACTIVE' } });
    await db.user.update({ where: { id: ids.user1 }, data: { status: 'INACTIVE' } });
    await expect(assignOwnDelivery(db, ids.order, {
      kind: 'driver', subject: ids.user1,
    })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    const claims = await db.$queryRaw<Array<{ orderId: string }>>`SELECT "orderId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    expect(claims).toEqual([]);
  });

  it('concurrent retries by the same driver remain idempotent', async () => {
    const actor = { kind: 'driver' as const, subject: ids.user1 };
    const results = await Promise.all([
      assignOwnDelivery(db, ids.order, actor),
      assignOwnDelivery(db, ids.order, actor),
    ]);
    expect(results).toEqual([{ orderId: ids.order }, { orderId: ids.order }]);
    const claims = await db.$queryRaw<Array<{ driverId: string }>>`SELECT "driverId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    expect(claims).toEqual([{ driverId: ids.driver1 }]);
  });

  it('restaurant projection follows the durable claim, omits terminal orders and retains inactive drivers', async () => {
    await db.order.update({ where: { id: ids.order }, data: { status: 'PREPARING' } });
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    expect(await listRestaurantDeliveryAssignments(db, 'not-owner')).toEqual([]);
    await db.driver.update({ where: { id: ids.driver1 }, data: { status: 'INACTIVE' } });
    for (const status of ['PREPARING', 'READY', 'IN_TRANSIT'] as const) {
      await db.order.update({ where: { id: ids.order }, data: { status } });
      expect(await listRestaurantDeliveryAssignments(db, ids.restaurantUser)).toEqual([{
        orderId: ids.order, driverId: ids.driver1, driverName: 'Synthetic test', status, claimVersion: expect.any(String),
      }]);
    }
    await db.order.update({ where: { id: ids.order }, data: { status: 'DELIVERED' } });
    expect(await listRestaurantDeliveryAssignments(db, ids.restaurantUser)).toEqual([]);
  });

  it('serializes a QR claim against a competing account claim', async () => {
    const results = await Promise.allSettled([
      claimQrDelivery(db, ids.user1, token),
      assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user2 }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const claims = await db.$queryRaw<Array<{ driverId: string }>>`SELECT "driverId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    expect(claims).toHaveLength(1);
  });

  it('allows a PREPARING claim but blocks start until the real restaurant transition to READY', async () => {
    await db.order.update({ where: { id: ids.order }, data: {
      status: 'PREPARING', deliveredByRestaurant: false, paymentMethod: 'CREDIT_CARD', deliveryPin: null,
    } });
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const detail = await readClaimedOwnDeliveryById(db, ids.user1, ids.order);
    expect(detail.status).toBe('PREPARING');
    expect(detail).not.toHaveProperty('deliveryPin');
    await expect(claimedOwnDeliveryActionById(db, ids.user1, ids.order, 'start', { claimVersion: detail.claimVersion })).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
    await updateOrderStatusByRestaurant({
      prisma: db, restaurantUserId: ids.restaurantUser, orderId: ids.order,
      nextStatus: OrderStatus.READY, trackingNote: 'Synthetic READY',
    });
    const ready = await db.order.findUniqueOrThrow({ where: { id: ids.order } });
    expect(ready.deliveryPin).toBeTruthy();
    expect(ready.deliveredByRestaurant).toBe(true);
    await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
    const started = await claimedOwnDeliveryActionById(db, ids.user1, ids.order, 'start', { claimVersion: detail.claimVersion });
    expect(started.order.status).toBe('IN_TRANSIT');
    expect(started.order).not.toHaveProperty('deliveryPin');
  });

  // Pause only after PostgreSQL has granted the real transaction advisory lock.
  function pausedDatabase() {
    let acquired!: () => void;
    let release!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const wrapped = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
        const proxy = new Proxy(tx, {
          get(target, key) {
            if (key === '$executeRawUnsafe') return async (...args: any[]) => {
              const result = await (target.$executeRawUnsafe as any)(...args);
              acquired();
              await gate;
              return result;
            };
            const value = (target as any)[key];
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return fn(proxy);
      }),
    };
    return { wrapped, locked, release };
  }

  it('rejects assignment if an independent cancellation commits before the locked reread', async () => {
    const paused = pausedDatabase();
    const assignment = assignOwnDelivery(paused.wrapped, ids.order, { kind: 'driver', subject: ids.user1 });
    await paused.locked;
    try {
      await db.order.update({ where: { id: ids.order }, data: { status: 'CANCELLED' } });
    } finally {
      paused.release();
    }
    await expect(assignment).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect(await db.$queryRaw`SELECT 1 FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`).toHaveLength(0);
  });

  async function waitForAdvisoryWaiter() {
    for (let i = 0; i < 200; i++) {
      const rows = await db.$queryRaw<Array<{ waiting: bigint }>>`
        SELECT count(*) AS waiting FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      `;
      if (rows[0].waiting > 0n) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('The competing transaction did not wait on the advisory lock');
  }

  it('rejects an action already waiting when reassignment goes A → B → A', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const observed = (await readClaimedOwnDeliveryById(db, ids.user1, ids.order)).claimVersion;
    let acquired!: () => void;
    let proceed!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const gate = new Promise<void>(resolve => { proceed = resolve; });
    const first = db.$transaction(async tx => {
      await lockOwnDeliveryOrder(tx, ids.order);
      acquired();
      await gate;
      const nested = { $transaction: (fn: (inner: any) => Promise<unknown>) => fn(tx) };
      const b = await reassignOwnDelivery(nested, ids.order, ids.restaurantUser, ids.driver2, observed);
      return reassignOwnDelivery(nested, ids.order, ids.restaurantUser, ids.driver1, b.claimVersion);
    });
    await locked;
    const stale = claimedOwnDeliveryActionById(db, ids.user1, ids.order, 'start', { claimVersion: observed })
      .then(value => ({ value }), error => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { proceed(); }
    const renewed = await first;
    expect(renewed.claimVersion).not.toBe(observed);
    expect(await stale).toMatchObject({ error: { code: 'CLAIM_CHANGED' } });
    expect((await currentClaim()).claimVersion).toBe(renewed.claimVersion);
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
    expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
  });

  it.each(['start-first', 'release-first'] as const)('start versus internal release: %s', async firstKind => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const observed = (await currentClaim()).claimVersion;
    const paused = pausedDatabase();
    const start = (client: any) => claimedOwnDeliveryActionById(client, ids.user1, ids.order, 'start', { claimVersion: observed });
    const release = (client: any) => releaseOwnDelivery(client, ids.order, { kind: 'restaurant', subject: ids.restaurantUser }, observed);
    const first = (firstKind === 'start-first' ? start : release)(paused.wrapped);
    await paused.locked;
    const second = (firstKind === 'start-first' ? release : start)(db).then(value => ({ value }), error => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    await first;
    expect(await second).toMatchObject({ error: { code: firstKind === 'start-first' ? 'RELEASE_UNAVAILABLE' : 'CLAIM_UNAVAILABLE' } });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe(firstKind === 'start-first' ? 'IN_TRANSIT' : 'READY');
    expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(firstKind === 'start-first' ? 1 : 0);
    const audits = await db.$queryRaw<any[]>`SELECT "oldVersion", "actorUserId" FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`;
    expect(audits).toEqual(firstKind === 'start-first' ? [] : [{ oldVersion: observed, actorUserId: ids.restaurantUser }]);
    if (firstKind === 'release-first') {
      await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
      expect((await currentClaim()).claimVersion).not.toBe(observed);
      await expect(start(db)).rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    } else {
      expect((await currentClaim()).claimVersion).toBe(observed);
    }
  });

  it('rolls back claim deletion, QR revocation and audit if the release transaction fails', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const wrapped = { $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
      await fn(tx);
      throw new Error('synthetic release rollback');
    }) };
    await expect(releaseOwnDelivery(wrapped, ids.order, { kind: 'driver', subject: ids.user1 }, initial.claimVersion))
      .rejects.toThrow('synthetic release rollback');
    expect(await currentClaim()).toEqual(initial);
    expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(1);
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`).toEqual([]);
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`).toEqual([]);
  });

  it.each(['restaurant', 'driver'] as const)('internal %s release checks authority, version and pickup before writing', async kind => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const actor = { kind, subject: kind === 'restaurant' ? ids.restaurantUser : ids.user1 };
    const wrong = { kind, subject: kind === 'restaurant' ? ids.customerUser : ids.user2 };
    await expect(releaseOwnDelivery(db, ids.order, wrong, initial.claimVersion)).rejects.toMatchObject({ code: 'RELEASE_UNAVAILABLE' });
    await expect(releaseOwnDelivery(db, ids.order, actor, '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ code: 'RELEASE_UNAVAILABLE' });
    await db.order.update({ where: { id: ids.order }, data: { pickedUpAt: new Date() } });
    await expect(releaseOwnDelivery(db, ids.order, actor, initial.claimVersion)).rejects.toMatchObject({ code: 'RELEASE_UNAVAILABLE' });
    await db.order.update({ where: { id: ids.order }, data: { pickedUpAt: null, status: 'IN_TRANSIT' } });
    await expect(releaseOwnDelivery(db, ids.order, actor, initial.claimVersion)).rejects.toMatchObject({ code: 'RELEASE_UNAVAILABLE' });
    expect(await currentClaim()).toEqual(initial);
    expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(1);
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`).toEqual([]);
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`).toEqual([]);
    await db.order.update({ where: { id: ids.order }, data: { status: 'READY' } });
    await expect(releaseOwnDelivery(db, ids.order, actor, initial.claimVersion)).resolves.toEqual({ orderId: ids.order });
    await expect(releaseOwnDelivery(db, ids.order, actor, initial.claimVersion)).rejects.toMatchObject({ code: 'RELEASE_UNAVAILABLE' });
    const audit = await db.$queryRaw<any[]>`SELECT "actorKind", "actorUserId", "oldVersion" FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`;
    expect(audit).toEqual([{ actorKind: kind, actorUserId: actor.subject, oldVersion: initial.claimVersion }]);
  });

  it('serializes two simultaneous internal release requests for the same claim', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const paused = pausedDatabase();
    const release = (client: any) => releaseOwnDelivery(client, ids.order, { kind: 'driver', subject: ids.user1 }, initial.claimVersion);
    const first = release(paused.wrapped);
    await paused.locked;
    const second = release(db).then(value => ({ value }), error => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    await expect(first).resolves.toEqual({ orderId: ids.order });
    expect(await second).toMatchObject({ error: { code: 'RELEASE_UNAVAILABLE' } });
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryReleaseAudit" WHERE "orderId" = ${ids.order}`).toHaveLength(1);
    expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`).toHaveLength(1);
    expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(0);
  });

  it('blocks legacy bearer after release while allowing authenticated QR claim', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    await releaseOwnDelivery(db, ids.order, { kind: 'restaurant', subject: ids.restaurantUser }, initial.claimVersion);
    await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
    await expect(claimQrDelivery(db, ids.user1, token)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    const oldKey = process.env.DATABASE_ENCRYPTION_KEY;
    process.env.DATABASE_ENCRYPTION_KEY = 'isolated-synthetic-delivery-token-test-key';
    try {
      // Mirrors the renewal route's order lock and token issuance.
      const renewed = await db.$transaction(async tx => {
        await lockOwnDeliveryOrder(tx, ids.order);
        return getOrCreateDeliveryToken(tx, ids.order);
      });
      expect(renewed.tokenStr).not.toBe(token);
      await expect(readUnclaimedOwnTicket(db, renewed.tokenStr)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
      for (const action of ['start', 'arrive', 'location', 'deliver'] as const) {
        await expect(unclaimedOwnDeliveryAction(db, renewed.tokenStr, action, { coords: [0, 0], cashReceived: true }))
          .rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
      }
      expect(await claimQrDelivery(db, ids.user1, renewed.tokenStr)).toMatchObject({ orderId: ids.order, driverId: ids.driver1 });
      expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`).toHaveLength(1);
    } finally {
      if (oldKey === undefined) delete process.env.DATABASE_ENCRYPTION_KEY;
      else process.env.DATABASE_ENCRYPTION_KEY = oldKey;
    }
  });

  it.each(['renew-first', 'release-first'] as const)('renewal versus release: %s', async firstKind => {
    const oldKey = process.env.DATABASE_ENCRYPTION_KEY;
    process.env.DATABASE_ENCRYPTION_KEY = 'isolated-synthetic-delivery-token-test-key';
    try {
      await db.deliveryToken.deleteMany({ where: { orderId: ids.order } });
      const old = await getOrCreateDeliveryToken(db, ids.order);
      await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
      const observed = (await currentClaim()).claimVersion;
      const renew = (client: any) => client.$transaction(async (tx: any) => {
        await lockOwnDeliveryOrder(tx, ids.order);
        return getOrCreateDeliveryToken(tx, ids.order);
      });
      const release = (client: any) => releaseOwnDelivery(client, ids.order, { kind: 'restaurant', subject: ids.restaurantUser }, observed);
      const paused = pausedDatabase();
      const first = (firstKind === 'renew-first' ? renew : release)(paused.wrapped);
      await paused.locked;
      const second = (firstKind === 'renew-first' ? release : renew)(db);
      try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
      const a = await first;
      const b = await second;
      const renewed = firstKind === 'renew-first' ? a : b;
      await expect(readUnclaimedOwnTicket(db, old.tokenStr)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
      await expect(readUnclaimedOwnTicket(db, renewed.tokenStr)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
      if (firstKind === 'release-first') expect(await claimQrDelivery(db, ids.user2, renewed.tokenStr)).toMatchObject({ driverId: ids.driver2 });
      expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = ${ids.order}`).toHaveLength(1);
    } finally {
      if (oldKey === undefined) delete process.env.DATABASE_ENCRYPTION_KEY;
      else process.env.DATABASE_ENCRYPTION_KEY = oldKey;
    }
  });

  it.each(['qr', 'restaurant'] as const)('%s winner holds the advisory lock against the competing assignment', async firstKind => {
    const paused = pausedDatabase();
    const qr = (client: any) => claimQrDelivery(client, ids.user1, token);
    const restaurant = (client: any) => assignOwnDelivery(client, ids.order, {
      kind: 'restaurant', subject: ids.restaurantUser, driverId: ids.driver2,
    });
    const first = (firstKind === 'qr' ? qr : restaurant)(paused.wrapped);
    await paused.locked;
    const second = (firstKind === 'qr' ? restaurant : qr)(db).then(
      value => ({ value }), error => ({ error }),
    );
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    await first;
    expect(await second).toMatchObject({ error: { code: 'CLAIM_CONFLICT' } });
    const claims = await db.$queryRaw<Array<{ driverId: string }>>`
      SELECT "driverId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}
    `;
    expect(claims).toEqual([{ driverId: firstKind === 'qr' ? ids.driver1 : ids.driver2 }]);
  });

  // Pause after the actual authorization SELECT has acquired its row locks.
  function pauseAfterAuthorization() {
    let acquired!: () => void;
    let release!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    return {
      locked, release,
      wrapped: {
        $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
          const proxy = new Proxy(tx, {
            get(target, key) {
              if (key === '$queryRaw') return async (...args: any[]) => {
                const result = await (target.$queryRaw as any)(...args);
                if (String(args[0].join('')).includes('FOR UPDATE OF')) {
                  acquired();
                  await gate;
                }
                return result;
              };
              const value = (target as any)[key];
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return fn(proxy);
        }),
      },
    };
  }

  async function waitForRowWaiter() {
    for (let i = 0; i < 200; i++) {
      const rows = await db.$queryRaw<Array<{ waiting: bigint }>>`
        SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
      `;
      if (rows[0].waiting > 0n) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('The competing transaction did not wait on a PostgreSQL lock');
  }

  function pauseCancellationSnapshot(kind: 'approval' | 'restaurant') {
    let reached!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { reached = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const wrapOrder = (order: any) => new Proxy(order, {
      get(target, key) {
        const value = target[key];
        if (key === 'findFirst') return async (...args: any[]) => {
          const result = await value.apply(target, args);
          reached();
          await gate;
          return result;
        };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const wrapped = new Proxy(db, {
      get(target, key) {
        if (key === 'order' && kind === 'approval') return wrapOrder(target.order);
        if (key === '$transaction' && kind === 'restaurant') return (fn: (tx: any) => Promise<any>) =>
          target.$transaction(async tx => fn(new Proxy(tx, {
            get(client, prop) {
              if (prop === 'order') return wrapOrder(client.order);
              const value = (client as any)[prop];
              return typeof value === 'function' ? value.bind(client) : value;
            },
          })));
        const value = (target as any)[key];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return { wrapped, ready, release };
  }

  it.each(['approval', 'restaurant'] as const)(
    '%s cancellation rejects a stale driver snapshot with no side effects', async kind => {
      await db.driver.update({ where: { id: ids.driver1 }, data: { availability: 'BUSY' } });
      await db.order.update({ where: { id: ids.order }, data: {
        status: 'PREPARING', driverId: ids.driver1, cancellationRequestedAt: new Date(),
        updatedAt: new Date('2020-01-01T00:00:00Z'),
      } });
      const paused = pauseCancellationSnapshot(kind);
      const cancellation = (kind === 'approval'
        ? respondToCancellationRequest(paused.wrapped, ids.order, ids.restaurantUser, true)
        : cancelOrderByRestaurant(paused.wrapped, ids.order, ids.restaurantUser, 'Synthetic reason'))
        .then(value => ({ value }), error => ({ error }));
      await paused.ready;
      try {
        await db.order.update({ where: { id: ids.order }, data: { driverId: ids.driver2 } });
      } finally { paused.release(); }
      expect(await cancellation).toMatchObject({ error: { code: kind === 'approval' ? 'ORDER_STATE_CHANGED' : 'ORDER_NOT_CANCELLABLE' } });
      const order = await db.order.findUniqueOrThrow({ where: { id: ids.order } });
      expect(order).toMatchObject({ status: 'PREPARING', driverId: ids.driver2, cancelledBy: null });
      expect(order.cancellationRequestedAt).not.toBeNull();
      expect((await db.driver.findUniqueOrThrow({ where: { id: ids.driver1 } })).availability).toBe('BUSY');
      expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
    },
  );

  it.each(['approval', 'restaurant'] as const)(
    '%s concurrent cancellations commit only once', async kind => {
      await db.order.update({ where: { id: ids.order }, data: {
        status: 'PREPARING', cancellationRequestedAt: new Date(),
        updatedAt: new Date('2020-01-01T00:00:00Z'),
      } });
      const paused = pauseCancellationSnapshot(kind);
      const run = (client: any) => kind === 'approval'
        ? respondToCancellationRequest(client, ids.order, ids.restaurantUser, true)
        : cancelOrderByRestaurant(client, ids.order, ids.restaurantUser, 'Synthetic reason');
      const stale = run(paused.wrapped).then(value => ({ value }), error => ({ error }));
      await paused.ready;
      if (kind === 'restaurant') {
        const second = run(db).then(value => ({ value }), error => ({ error }));
        try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
        expect(await stale).toHaveProperty('value');
        expect(await second).toMatchObject({ error: { code: 'ORDER_NOT_CANCELLABLE' } });
      } else {
        try { await run(db); } finally { paused.release(); }
        expect(await stale).toMatchObject({ error: { code: 'ORDER_STATE_CHANGED' } });
      }
      expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('CANCELLED');
      expect(await db.orderTracking.count({ where: { orderId: ids.order, status: 'CANCELLED' } })).toBe(1);
    },
  );

  async function currentClaim() {
    const rows = await db.$queryRaw<Array<{ driverId: string; claimVersion: string }>>`
      SELECT "driverId", "claimVersion" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}
    `;
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  it.each(['cancel-first', 'release-first'] as const)(
    'restaurant cancellation versus release: %s', async firstKind => {
      await db.order.update({ where: { id: ids.order }, data: { status: 'PREPARING' } });
      await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
      const claim = await currentClaim();
      const paused = pausedDatabase();
      const cancel = (client: any) => cancelOrderByRestaurant(client, ids.order, ids.restaurantUser, 'Synthetic');
      const release = (client: any) => releaseOwnDelivery(client, ids.order, { kind: 'restaurant', subject: ids.restaurantUser }, claim.claimVersion);
      const first = (firstKind === 'cancel-first' ? cancel : release)(paused.wrapped);
      await paused.locked;
      const second = (firstKind === 'cancel-first' ? release : cancel)(db).then(value => ({ value }), error => ({ error }));
      try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
      await first;
      const result = await second;
      if (firstKind === 'cancel-first') expect(result).toMatchObject({ error: { code: 'RELEASE_UNAVAILABLE' } });
      else expect(result).toHaveProperty('value');
      expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('CANCELLED');
      expect(await db.orderTracking.count({ where: { orderId: ids.order, status: 'CANCELLED' } })).toBe(1);
      expect(await db.$queryRaw`SELECT 1 FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`)
        .toHaveLength(firstKind === 'cancel-first' ? 1 : 0);
    },
  );

  it('rejects an already-stale version without changing the claim or exposing the QR', async () => {
    await claimQrDelivery(db, ids.user1, token);
    const initial = await currentClaim();
    await expect(reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, randomUUID()))
      .rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    expect(await currentClaim()).toEqual(initial);
    await claimQrDelivery(db, ids.user1, token);
    expect(await currentClaim()).toEqual(initial);
    await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
  });

  it.each(['PREPARING', 'READY'] as const)('reassignment CAS and stale retry in %s', async status => {
    await db.order.update({ where: { id: ids.order }, data: { status } });
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const updated = await reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    expect(updated.claimVersion).not.toBe(initial.claimVersion);
    await expect(reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion))
      .rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    expect(await currentClaim()).toEqual({ driverId: ids.driver2, claimVersion: updated.claimVersion });
    await expect(readClaimedOwnDeliveryById(db, ids.user1, ids.order)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
  });

  it('serializes concurrent reassignments with the same observed version', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const paused = pausedDatabase();
    const first = reassignOwnDelivery(paused.wrapped, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    await paused.locked;
    const second = reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion)
      .then(value => ({ value }), error => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    const changed = await first;
    expect(await second).toMatchObject({ error: { code: 'CLAIM_CHANGED' } });
    expect(await currentClaim()).toEqual({ driverId: ids.driver2, claimVersion: changed.claimVersion });
  });

  it.each(['claim-first', 'reassign-first'] as const)('QR retry versus reassignment: %s', async firstKind => {
    await claimQrDelivery(db, ids.user1, token);
    const initial = await currentClaim();
    const paused = pausedDatabase();
    const claim = (client: any) => claimQrDelivery(client, ids.user1, token);
    const reassign = (client: any) => reassignOwnDelivery(client, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    const first = (firstKind === 'claim-first' ? claim : reassign)(paused.wrapped);
    await paused.locked;
    const second = (firstKind === 'claim-first' ? reassign : claim)(db)
      .then((value: any) => ({ value }), (error: any) => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    await first;
    const outcome = await second;
    if (firstKind === 'claim-first') expect(outcome).toHaveProperty('value');
    else expect(outcome).toMatchObject({ error: { code: 'CLAIM_CONFLICT' } });
    expect((await currentClaim()).driverId).toBe(ids.driver2);
    await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
  });

  it.each(['start-first', 'reassign-first'] as const)('start versus reassignment: %s', async firstKind => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const paused = pausedDatabase();
    const start = (client: any) => claimedOwnDeliveryActionById(client, ids.user1, ids.order, 'start', { claimVersion: initial.claimVersion });
    const reassign = (client: any) => reassignOwnDelivery(client, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    const first = (firstKind === 'start-first' ? start : reassign)(paused.wrapped);
    await paused.locked;
    const second = (firstKind === 'start-first' ? reassign : start)(db)
      .then((value: any) => ({ value }), (error: any) => ({ error }));
    try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
    await first;
    expect(await second).toMatchObject({ error: { code: firstKind === 'start-first' ? 'REASSIGN_UNAVAILABLE' : 'CLAIM_UNAVAILABLE' } });
    expect((await currentClaim()).driverId).toBe(firstKind === 'start-first' ? ids.driver1 : ids.driver2);
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe(firstKind === 'start-first' ? 'IN_TRANSIT' : 'READY');
  });

  it('rolls back claim and version when a reassignment transaction fails after update', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const wrapped = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
        const value = await fn(tx);
        void value;
        throw new Error('synthetic rollback');
      }),
    };
    await expect(reassignOwnDelivery(wrapped, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion))
      .rejects.toThrow('synthetic rollback');
    expect(await currentClaim()).toEqual(initial);
    const audit = await db.$queryRaw<any[]>`SELECT "newVersion" FROM "DeliveryReassignmentAudit" WHERE "orderId" = ${ids.order}`;
    expect(audit).toEqual([]);
  });

  it('records authoritative actor, drivers and versions once; failed audit rolls back', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const failing = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx =>
        fn(new Proxy(tx, { get(target, key) {
          if (key === '$executeRaw') return () => { throw new Error('synthetic audit failure'); };
          const value = (target as any)[key];
          return typeof value === 'function' ? value.bind(target) : value;
        } }))),
    };
    await expect(reassignOwnDelivery(failing, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion))
      .rejects.toThrow('synthetic audit failure');
    expect(await currentClaim()).toEqual(initial);
    const result = await reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
    await expect(reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion))
      .rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
    const audit = await db.$queryRaw<any[]>`SELECT * FROM "DeliveryReassignmentAudit" WHERE "orderId" = ${ids.order}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ orderId: ids.order, restaurantId, actorUserId: ids.restaurantUser,
      oldDriverId: ids.driver1, newDriverId: ids.driver2,
      oldVersion: initial.claimVersion, newVersion: result.claimVersion, recordedAt: expect.any(Date) });
    expect(Object.keys(audit[0]).sort()).toEqual(['actorUserId', 'newDriverId', 'newVersion', 'oldDriverId', 'oldVersion', 'orderId', 'recordedAt', 'restaurantId'].sort());
  });

  it('a real database audit constraint failure rolls back the reassignment', async () => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    const failing = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
        await tx.$executeRawUnsafe('ALTER TABLE "DeliveryReassignmentAudit" ADD CONSTRAINT "synthetic_reject_audit" CHECK (false) NOT VALID');
        return fn(tx);
      }),
    };
    await expect(reassignOwnDelivery(failing, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion)).rejects.toThrow();
    expect(await currentClaim()).toEqual(initial);
    expect(await db.$queryRaw<any[]>`SELECT "newVersion" FROM "DeliveryReassignmentAudit" WHERE "orderId" = ${ids.order}`).toEqual([]);
  });

  it.each(['deactivate-first', 'reassign-first'] as const)('driver deactivation versus reassignment: %s', async firstKind => {
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    if (firstKind === 'reassign-first') {
      const paused = pauseAfterAuthorization();
      const first = reassignOwnDelivery(paused.wrapped, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
      await paused.locked;
      const deactivation = db.driver.update({ where: { id: ids.driver2 }, data: { status: 'INACTIVE' } })
        .then(value => ({ value }), error => ({ error }));
      try { await waitForRowWaiter(); } finally { paused.release(); }
      await first;
      expect(await deactivation).toHaveProperty('value');
      expect((await currentClaim()).driverId).toBe(ids.driver2);
      await expect(readClaimedOwnDeliveryById(db, ids.user2, ids.order)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    } else {
      let locked!: () => void, release!: () => void;
      const ready = new Promise<void>(resolve => { locked = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const first = db.$transaction(async tx => {
        await tx.driver.update({ where: { id: ids.driver2 }, data: { status: 'INACTIVE' } });
        locked();
        await gate;
      });
      await ready;
      const second = reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion)
        .then(value => ({ value }), error => ({ error }));
      try { await waitForRowWaiter(); } finally { release(); }
      await first;
      expect(await second).toMatchObject({ error: { code: 'REASSIGN_UNAVAILABLE' } });
      expect(await currentClaim()).toEqual(initial);
    }
  });

  it.each(['cancel-first', 'reassign-first'] as const)('PREPARING cancellation versus reassignment: %s', async firstKind => {
    await db.order.update({ where: { id: ids.order }, data: { status: 'PREPARING' } });
    await assignOwnDelivery(db, ids.order, { kind: 'driver', subject: ids.user1 });
    const initial = await currentClaim();
    if (firstKind === 'reassign-first') {
      const paused = pauseAfterAuthorization();
      const first = reassignOwnDelivery(paused.wrapped, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion);
      await paused.locked;
      const second = cancelOrderByRestaurant(db, ids.order, ids.restaurantUser, 'Synthetic cancellation')
        .then(value => ({ value }), error => ({ error }));
      try { await waitForRowWaiter(); } finally { paused.release(); }
      await first;
      expect(await second).toHaveProperty('value');
      expect((await currentClaim()).driverId).toBe(ids.driver2);
    } else {
      let locked!: () => void, release!: () => void;
      const ready = new Promise<void>(resolve => { locked = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const first = db.$transaction(async tx => {
        await tx.order.update({ where: { id: ids.order }, data: { status: 'CANCELLED' } });
        locked();
        await gate;
      });
      await ready;
      const second = reassignOwnDelivery(db, ids.order, ids.restaurantUser, ids.driver2, initial.claimVersion)
        .then(value => ({ value }), error => ({ error }));
      try { await waitForRowWaiter(); } finally { release(); }
      await first;
      expect(await second).toMatchObject({ error: { code: 'REASSIGN_UNAVAILABLE' } });
      expect(await currentClaim()).toEqual(initial);
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('CANCELLED');
  });

  it.each(['cancel-first', 'prepare-first'] as const)(
    'serializes QR preparation against an independent cancellation: %s',
    async first => {
      const previousKey = process.env.DATABASE_ENCRYPTION_KEY;
      process.env.DATABASE_ENCRYPTION_KEY = 'synthetic-qr-race-test-key';
      await db.deliveryToken.deleteMany({ where: { orderId: ids.order } });
      await db.order.update({ where: { id: ids.order }, data: {
        deliveredByRestaurant: false, paymentMethod: 'CREDIT_CARD', deliveryPin: null, handoverPin: '5678',
      } });
      let reached!: () => void;
      let release!: () => void;
      const paused = new Promise<void>(resolve => { reached = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const wrapped = {
        $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
          const order = new Proxy(tx.order, {
            get(target, key) {
              const value = (target as any)[key];
              if (key === (first === 'cancel-first' ? 'findFirst' : 'updateMany')) {
                return async (...args: any[]) => {
                  const result = await value.apply(target, args);
                  reached();
                  await gate;
                  return result;
                };
              }
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return fn(new Proxy(tx, {
            get(target, key) {
              if (key === 'order') return order;
              const value = (target as any)[key];
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }));
        }),
      };
      const preparation = prepareOwnDelivery(wrapped, ids.restaurantUser, ids.order)
        .then(value => ({ value }), error => ({ error }));
      try {
        await paused;
        if (first === 'cancel-first') {
          await db.order.update({ where: { id: ids.order }, data: { status: 'CANCELLED' } });
          release();
          expect(await preparation).toMatchObject({ error: { code: 'ORDER_STATE_CHANGED' } });
          const order = await db.order.findUniqueOrThrow({ where: { id: ids.order } });
          expect(order).toMatchObject({ status: 'CANCELLED', deliveredByRestaurant: false, deliveryPin: null });
          expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(0);
          expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
        } else {
          const cancellation = db.order.update({ where: { id: ids.order }, data: { status: 'CANCELLED' } })
            .then(value => ({ value }), error => ({ error }));
          try { await waitForRowWaiter(); } finally { release(); }
          const result = await preparation;
          expect(result).toHaveProperty('value');
          expect(await cancellation).toHaveProperty('value');
          expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('CANCELLED');
          const issuedToken = (result as any).value.token.tokenStr;
          await expect(readUnclaimedOwnTicket(db, issuedToken)).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
        }
      } finally {
        release();
        await preparation;
        if (previousKey === undefined) delete process.env.DATABASE_ENCRYPTION_KEY;
        else process.env.DATABASE_ENCRYPTION_KEY = previousKey;
      }
    },
  );

  it.each([
    ['driver', 'claim-first'], ['driver', 'prepare-first'],
    ['restaurant', 'claim-first'], ['restaurant', 'prepare-first'],
  ] as const)('QR preparation versus %s account assignment: %s', async (actorKind, firstKind) => {
    const previousKey = process.env.DATABASE_ENCRYPTION_KEY;
    process.env.DATABASE_ENCRYPTION_KEY = 'synthetic-qr-race-test-key';
    await db.deliveryToken.deleteMany({ where: { orderId: ids.order } });
    await db.order.update({ where: { id: ids.order }, data: { deliveredByRestaurant: false } });
    const paused = pausedDatabase();
    const prepare = (client: any) => prepareOwnDelivery(client, ids.restaurantUser, ids.order);
    const assign = (client: any) => assignOwnDelivery(client, ids.order, actorKind === 'driver'
      ? { kind: 'driver', subject: ids.user1 }
      : { kind: 'restaurant', subject: ids.restaurantUser, driverId: ids.driver1 });
    const claimFirst = firstKind === 'claim-first';
    const first = (claimFirst ? assign : prepare)(paused.wrapped)
      .then(value => ({ value }), error => ({ error }));
    let second: Promise<any> | undefined;
    try {
      await paused.locked;
      second = (claimFirst ? prepare : assign)(db)
        .then(value => ({ value }), error => ({ error }));
      try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
      const firstResult = await first;
      const secondResult = await second;
      expect(firstResult).toHaveProperty('value');
      expect((await currentClaim()).driverId).toBe(ids.driver1);
      if (claimFirst) {
        expect(secondResult).toMatchObject({ error: { code: 'CLAIM_CONFLICT', statusCode: 409 } });
        expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(0);
        expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
      } else {
        expect(secondResult).toHaveProperty('value');
        const issuedToken = (firstResult as any).value.token.tokenStr;
        expect(issuedToken).toEqual(expect.any(String));
        await expect(readUnclaimedOwnTicket(db, issuedToken)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
      }
      await expect(prepare(db)).rejects.toMatchObject({ code: 'CLAIM_CONFLICT', statusCode: 409 });
    } finally {
      paused.release();
      await first;
      if (second) await second;
      if (previousKey === undefined) delete process.env.DATABASE_ENCRYPTION_KEY;
      else process.env.DATABASE_ENCRYPTION_KEY = previousKey;
    }
  });

  // Mirrors the database writes of the account DELETE route; no HTTP or notifications.
  async function deactivate(afterDriver?: () => Promise<void>) {
    return db.$transaction(async tx => {
      await tx.driver.updateMany({ where: { id: ids.driver1, restaurantId, userId: ids.user1 }, data: { status: 'INACTIVE', availability: 'OFFLINE' } });
      if (afterDriver) await afterDriver();
      await tx.user.updateMany({ where: { id: ids.user1, role: 'DRIVER' }, data: { status: 'INACTIVE' } });
      await tx.refreshToken.deleteMany({ where: { userId: ids.user1 } });
    });
  }

  it.each(['claim', 'action'] as const)('%s authorization first serializes account deactivation', async operation => {
    if (operation === 'action') await claimQrDelivery(db, ids.user1, token);
    const claimVersion = operation === 'action' ? (await currentClaim()).claimVersion : '00000000-0000-4000-8000-000000000001';
    const paused = pauseAfterAuthorization();
    const first = operation === 'claim'
      ? claimQrDelivery(paused.wrapped as any, ids.user1, token)
      : claimedOwnDeliveryActionById(paused.wrapped, ids.user1, ids.order, 'start', { claimVersion });
    await paused.locked;
    const second = deactivate();
    try { await waitForRowWaiter(); } finally { paused.release(); }
    await first;
    await second;
    await expect(claimedOwnDeliveryActionById(db, ids.user1, ids.order, 'start', { claimVersion })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe(operation === 'action' ? 'IN_TRANSIT' : 'READY');
  });

  it.each(['claim', 'action'] as const)('account deactivation first blocks %s authorization', async operation => {
    if (operation === 'action') await claimQrDelivery(db, ids.user1, token);
    const claimVersion = operation === 'action' ? (await currentClaim()).claimVersion : '00000000-0000-4000-8000-000000000001';
    let acquired!: () => void;
    let release!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = deactivate(async () => { acquired(); await gate; });
    await locked;
    const second = operation === 'claim'
      ? claimQrDelivery(db, ids.user1, token)
      : claimedOwnDeliveryActionById(db, ids.user1, ids.order, 'start', { claimVersion });
    const outcome = second.then(value => ({ value }), error => ({ error }));
    try { await waitForRowWaiter(); } finally { release(); }
    await first;
    expect(await outcome).toMatchObject({ error: { code: 'CLAIM_UNAVAILABLE' } });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
    expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
  });

  it.each(['claim', 'action'] as const)('emergency delivery and %s serialize in both lock orders', async operation => {
    for (const emergencyFirst of [false, true]) {
      await db.$executeRaw`DELETE FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
      await db.orderTracking.deleteMany({ where: { orderId: ids.order } });
      await db.order.update({ where: { id: ids.order }, data: { status: 'IN_TRANSIT', driverArrivedAtCustomer: new Date() } });
      await db.deliveryToken.upsert({ where: { orderId: ids.order }, create: { orderId: ids.order, token: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) }, update: { token: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
      if (operation === 'action') await claimQrDelivery(db, ids.user1, token);
      const claimVersion = operation === 'action' ? (await currentClaim()).claimVersion : '00000000-0000-4000-8000-000000000001';
      const paused = pausedDatabase();
      const emergency = (client: any) => completeUnassignedOwnDeliveryByRestaurant(client, ids.restaurantUser, ids.order, { emergency: true, reason: 'Synthetic emergency', cashReceived: true });
      const driver = (client: any) => operation === 'claim'
        ? claimQrDelivery(client, ids.user1, token)
        : claimedOwnDeliveryActionById(client, ids.user1, ids.order, 'deliver', { cashReceived: true, claimVersion });
      const first = emergencyFirst ? emergency(paused.wrapped) : driver(paused.wrapped);
      const secondFn = emergencyFirst ? driver : emergency;
      await paused.locked;
      const second = secondFn(db).then(value => ({ value }), error => ({ error }));
      try { await waitForAdvisoryWaiter(); } finally { paused.release(); }
      await first;
      const outcome = await second;
      if (!emergencyFirst && operation === 'claim') expect(outcome).toHaveProperty('value');
      else expect(outcome).toHaveProperty('error');
      expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('DELIVERED');
      expect(await db.orderTracking.count({ where: { orderId: ids.order, status: 'DELIVERED' } })).toBe(1);
      expect(await db.deliveryToken.count({ where: { orderId: ids.order } })).toBe(0);
    }
  });

  it.each(['read', 'action'] as const)('claim first blocks concurrent bearer %s', async operation => {
    const paused = pausedDatabase();
    const first = claimQrDelivery(paused.wrapped as any, ids.user1, token);
    await paused.locked;
    const second = operation === 'read'
      ? readUnclaimedOwnTicket(db, token)
      : unclaimedOwnDeliveryAction(db, token, 'start');
    const outcome = second.then(value => ({ value }), error => ({ error }));
    try {
      await waitForAdvisoryWaiter();
    } finally {
      paused.release();
    }
    await first;
    expect(await outcome).toMatchObject({ error: { code: 'TOKEN_NOT_FOUND' } });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
  });

  it.each(['read', 'action'] as const)('bearer %s first completes before concurrent claim', async operation => {
    const paused = pausedDatabase();
    const first = operation === 'read'
      ? readUnclaimedOwnTicket(paused.wrapped, token)
      : unclaimedOwnDeliveryAction(paused.wrapped, token, 'start');
    await paused.locked;
    const second = claimQrDelivery(db, ids.user1, token);
    try {
      await waitForAdvisoryWaiter();
    } finally {
      paused.release();
    }
    const result = await first;
    expect(JSON.stringify(result)).not.toMatch(/"deliveryPin"|"handoverPin"|"pickupPin"/);
    expect(JSON.stringify(result)).not.toMatch(/1234|5678|9012/);
    expect(await second).toMatchObject({ orderId: ids.order, driverId: ids.driver1 });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status)
      .toBe(operation === 'action' ? 'IN_TRANSIT' : 'READY');
  });

  it.each([
    ['read', 'rotate'], ['action', 'revoke'], ['claim', 'expire'],
  ] as const)('%s revalidates a token changed by %s while holding the lock', async (operation, change) => {
    const paused = pausedDatabase();
    const pending = operation === 'read'
      ? readUnclaimedOwnTicket(paused.wrapped, token)
      : operation === 'action'
        ? unclaimedOwnDeliveryAction(paused.wrapped, token, 'start')
        : claimQrDelivery(paused.wrapped as any, ids.user1, token);
    const outcome = pending.then(value => ({ value }), error => ({ error }));
    await paused.locked;
    try {
      if (change === 'revoke') await db.deliveryToken.delete({ where: { orderId: ids.order } });
      else await db.deliveryToken.update({
        where: { orderId: ids.order },
        data: change === 'rotate' ? { token: hashToken('b'.repeat(43)) } : { expiresAt: new Date(0) },
      });
    } finally {
      paused.release();
    }
    expect(await outcome).toHaveProperty('error');
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
    expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
    expect(await db.$queryRaw<unknown[]>`SELECT 1 FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`).toHaveLength(0);
  });

  it('rolls back a bearer write if its transaction fails', async () => {
    const rollbackDb = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction(async tx => {
        await fn(tx);
        throw new Error('synthetic rollback');
      }),
    };
    await expect(unclaimedOwnDeliveryAction(rollbackDb, token, 'start')).rejects.toThrow('synthetic rollback');
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).status).toBe('READY');
    expect(await db.orderTracking.count({ where: { orderId: ids.order } })).toBe(0);
    await expect(claimQrDelivery(db, ids.user1, token)).resolves.toMatchObject({ orderId: ids.order });
  });

  it('is idempotent for the same driver and leaves the order unassigned', async () => {
    const first = await claimQrDelivery(db, ids.user1, token);
    const second = await claimQrDelivery(db, ids.user1, token);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ orderId: ids.order, driverId: ids.driver1 });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.order } })).driverId).toBeNull();
  });

  it('serializes competing drivers and persists exactly one claim', async () => {
    const results = await Promise.allSettled([
      claimQrDelivery(db, ids.user1, token), claimQrDelivery(db, ids.user2, token),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'CLAIM_CONFLICT' });
    const claims = await db.$queryRaw<Array<{ driverId: string }>>`
      SELECT "driverId" FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}
    `;
    expect(claims).toHaveLength(1);
    expect([ids.driver1, ids.driver2]).toContain(claims[0].driverId);
  });

  it('rejects expired tokens and ineligible orders without creating claims', async () => {
    await db.deliveryToken.update({ where: { orderId: ids.order }, data: { expiresAt: new Date(0) } });
    await expect(claimQrDelivery(db, ids.user1, token)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    await db.deliveryToken.update({ where: { orderId: ids.order }, data: { expiresAt: new Date(Date.now() + 3600_000) } });
    await db.order.update({ where: { id: ids.order }, data: { status: 'PENDING' } });
    await expect(claimQrDelivery(db, ids.user1, token)).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    const claims = await db.$queryRaw<unknown[]>`SELECT 1 FROM "QrDeliveryClaim" WHERE "orderId" = ${ids.order}`;
    expect(claims).toHaveLength(0);
  });
});
