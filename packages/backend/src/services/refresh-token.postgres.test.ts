/**
 * Run only through scripts/wingslab-test-refresh-postgres.sh, which creates
 * a dedicated disposable PostgreSQL container and never uses application DBs.
 */
import { PrismaClient } from '@prisma/client';
import { hashToken } from '../utils/crypto';

const mockPrisma: any = {};
jest.mock('../config/database', () => ({ prisma: mockPrisma }));

let db: PrismaClient;
let service: typeof import('./refresh-token.service');

beforeAll(async () => {
  const url = new URL(process.env.REFRESH_TEST_DATABASE_URL || '');
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
      !url.port || url.username !== 'refresh_test' || url.pathname !== '/refresh_test' ||
      [...url.searchParams.keys()].some((key) => key !== 'connection_limit')) {
    throw new Error('Refusing non-dedicated refresh test database URL');
  }
  db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const identity = await db.$queryRaw<Array<{ database: string; username: string }>>`
    SELECT current_database() AS database, current_user AS username
  `;
  if (identity[0]?.database !== 'refresh_test' || identity[0]?.username !== 'refresh_test') {
    throw new Error('Unexpected PostgreSQL identity');
  }
  // Refuse an existing schema, even on a database with the expected name.
  const tables = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*) FROM information_schema.tables
    WHERE table_schema = 'public'
  `;
  if (tables[0].count !== 0n) throw new Error('Refusing nonempty test database');
  await db.$executeRawUnsafe(`
    CREATE TABLE "RefreshToken" (
      "id" TEXT PRIMARY KEY, "token" TEXT NOT NULL UNIQUE, "userId" TEXT NOT NULL,
      "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "revokedAt" TIMESTAMP(3)
    )
  `);
  service = require('./refresh-token.service');
});

afterAll(async () => {
  if (db) await db.$disconnect();
});

beforeEach(async () => {
  await db.refreshToken.deleteMany();
  mockPrisma.refreshToken = db.refreshToken;
  mockPrisma.$transaction = db.$transaction.bind(db);
});

it('serializa rotaciones concurrentes y deja exactamente un sucesor activo', async () => {
  const old = await service.createRefreshToken('synthetic-user');
  let reads = 0;
  let release!: () => void;
  const bothRead = new Promise<void>((resolve) => { release = resolve; });
  mockPrisma.refreshToken = {
    ...db.refreshToken,
    findUnique: async (args: any) => {
      const row = await db.refreshToken.findUnique(args);
      if (++reads === 2) release();
      await bothRead;
      return row;
    },
  };
  const results = await Promise.all([
    service.validateAndRotateRefreshToken(old),
    service.validateAndRotateRefreshToken(old),
  ]);
  const winners = results.filter((result) => result !== null);
  expect(winners).toHaveLength(1);
  expect(results.filter((result) => result === null)).toHaveLength(1);
  const rows = await db.refreshToken.findMany({ where: { userId: 'synthetic-user' } });
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.token === hashToken(old))?.revokedAt).not.toBeNull();
  const active = rows.filter((row) => row.revokedAt === null);
  expect(active).toHaveLength(1);
  expect(active[0].token).toBe(hashToken(winners[0]!.refreshToken));
});

it('revierte la revocación si falla la creación del sucesor', async () => {
  const old = await service.createRefreshToken('synthetic-user');
  mockPrisma.$transaction = (fn: any) => db.$transaction((tx) => fn({
    refreshToken: {
      updateMany: tx.refreshToken.updateMany.bind(tx.refreshToken),
      create: async () => { throw new Error('synthetic create failure'); },
    },
  }));
  await expect(service.validateAndRotateRefreshToken(old)).rejects.toThrow('synthetic create failure');
  const rows = await db.refreshToken.findMany({ where: { userId: 'synthetic-user' } });
  expect(rows).toHaveLength(1);
  expect(rows[0].token).toBe(hashToken(old));
  expect(rows[0].revokedAt).toBeNull();
  mockPrisma.$transaction = db.$transaction.bind(db);
  expect(await service.validateAndRotateRefreshToken(old)).not.toBeNull();
});
