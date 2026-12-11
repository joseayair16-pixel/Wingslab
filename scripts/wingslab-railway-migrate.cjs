#!/usr/bin/env node
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');

function requireRailwayMigrationAuthorization() {
  const environment = process.env.WINGSLAB_ENVIRONMENT;
  if (process.env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
      process.env.WINGSLAB_PROFILE !== 'railway' ||
      !['staging', 'production'].includes(environment) ||
      process.env.WINGSLAB_MIGRATION_CONFIRM !== environment) {
    throw new Error('[WingsLab] Migration blocked. Set the Railway profile and WINGSLAB_MIGRATION_CONFIRM to the exact target environment after backup and approval.');
  }
  const instanceId = process.env.WINGSLAB_INSTANCE_ID || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId)) {
    throw new Error('[WingsLab] Migration requires a valid provisioned instance UUID.');
  }
  return instanceId;
}

async function main() {
  const instanceId = requireRailwayMigrationAuthorization();
  const databaseUrl = process.env.WINGSLAB_DATABASE_URL || '';
  const redisUrl = process.env.WINGSLAB_REDIS_URL || '';
  const dbUrl = new URL(databaseUrl);
  const redisParsed = new URL(redisUrl);
  const dbName = decodeURIComponent(dbUrl.pathname.replace(/^\/+/, ''));
  const dbPassword = decodeURIComponent(dbUrl.password);
  const redisPassword = decodeURIComponent(redisParsed.password);
  const dbQuery = [...dbUrl.searchParams.entries()];
  const dbQueryOk = dbQuery.length === 0 ||
    (dbQuery.length === 1 && dbQuery[0][0] === 'sslmode' && dbQuery[0][1] === 'require');
  if (!['postgres:', 'postgresql:'].includes(dbUrl.protocol) ||
      !dbUrl.hostname.endsWith('.railway.internal') || dbUrl.port !== '5432' ||
      !decodeURIComponent(dbUrl.username) || dbPassword.length < 32 || !dbName || !dbQueryOk || dbUrl.hash ||
      !['redis:', 'rediss:'].includes(redisParsed.protocol) ||
      !redisParsed.hostname.endsWith('.railway.internal') || redisParsed.port !== '6379' ||
      !decodeURIComponent(redisParsed.username) || redisPassword.length < 32 ||
      !/^\/\d+$/.test(redisParsed.pathname) || redisParsed.search || redisParsed.hash) {
    throw new Error('[WingsLab] Migrations require credentialed private Railway PostgreSQL and Redis endpoints.');
  }

  const db = new PrismaClient({ datasourceUrl: databaseUrl, log: [] });
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 10000 });
  try {
    const identities = await db.$queryRaw`
      SELECT instance_id, current_database() AS database, current_user AS username
      FROM wingslab_identity.runtime WHERE singleton = true`;
    if (identities.length !== 1 ||
        identities[0].instance_id !== instanceId ||
        identities[0].database !== dbName ||
        identities[0].username !== decodeURIComponent(dbUrl.username)) {
      throw new Error('[WingsLab] PostgreSQL identity verification failed; migrations remain blocked.');
    }
    await redis.connect();
    if (await redis.get('wingslab:identity') !== instanceId) {
      throw new Error('[WingsLab] Redis identity verification failed; migrations remain blocked.');
    }
  } finally {
    await db.$disconnect();
    redis.disconnect();
  }

  const root = path.resolve(__dirname, '..');
  const prismaCli = path.join(root, 'node_modules/prisma/build/index.js');
  const result = spawnSync(process.execPath, [
    prismaCli, 'migrate', 'deploy', '--schema', 'packages/backend/prisma/schema.prisma',
  ], { cwd: root, env: process.env, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

main().catch((error) => {
  console.error(error instanceof Error && error.message.startsWith('[WingsLab]')
    ? error.message
    : '[WingsLab] Migration failed; details withheld.');
  process.exitCode = 1;
});
