#!/usr/bin/env node
const { PrismaClient } = require('@prisma/client');

const quoteLiteral = (value) => `'${value.replace(/'/g, "''")}'`;
const quoteIdentifier = (value) => {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    throw new Error('[WingsLab] Invalid PostgreSQL identifier.');
  }
  return `"${value}"`;
};

function readInputs() {
  if (process.env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
      process.env.WINGSLAB_PROFILE !== 'railway' ||
      process.env.WINGSLAB_ENVIRONMENT !== 'staging' ||
      process.env.WINGSLAB_POSTGRES_BOOTSTRAP_CONFIRM !== 'staging') {
    throw new Error('[WingsLab] PostgreSQL identity bootstrap is staging-only and requires explicit confirmation.');
  }
  const instanceId = process.env.WINGSLAB_INSTANCE_ID || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId)) {
    throw new Error('[WingsLab] PostgreSQL bootstrap requires a valid instance UUID.');
  }
  const adminUrl = new URL(process.env.WINGSLAB_IDENTITY_DATABASE_URL || '');
  const runtimeUrl = new URL(process.env.WINGSLAB_DATABASE_URL || '');
  const adminPassword = decodeURIComponent(adminUrl.password);
  const runtimePassword = decodeURIComponent(runtimeUrl.password);
  const databaseName = decodeURIComponent(runtimeUrl.pathname.replace(/^\/+/, ''));
  const allowedPostgresQuery = (url) => {
    const query = [...url.searchParams.entries()];
    return query.length === 0 ||
      (query.length === 1 && query[0][0] === 'sslmode' && query[0][1] === 'require');
  };
  if (!['postgres:', 'postgresql:'].includes(adminUrl.protocol) ||
      !['postgres:', 'postgresql:'].includes(runtimeUrl.protocol) ||
      !adminUrl.hostname.endsWith('.railway.internal') ||
      adminUrl.hostname !== runtimeUrl.hostname ||
      adminUrl.port !== '5432' || runtimeUrl.port !== '5432' ||
      !decodeURIComponent(adminUrl.username) || adminPassword.length < 32 ||
      decodeURIComponent(adminUrl.username) === 'wingslab_runtime' ||
      decodeURIComponent(runtimeUrl.username) !== 'wingslab_runtime' ||
      runtimePassword.length < 32 || runtimePassword !== process.env.WINGSLAB_APP_DB_PASSWORD ||
      adminUrl.pathname !== runtimeUrl.pathname || !databaseName ||
      !allowedPostgresQuery(adminUrl) || !allowedPostgresQuery(runtimeUrl) ||
      adminUrl.hash || runtimeUrl.hash) {
    throw new Error('[WingsLab] PostgreSQL bootstrap requires matching private admin/runtime URLs and a new runtime credential.');
  }
  return { instanceId, adminUrl, runtimeUrl, databaseName };
}

async function main() {
  const { instanceId, adminUrl, runtimeUrl, databaseName } = readInputs();
  const appPassword = decodeURIComponent(runtimeUrl.password);
  const prisma = new PrismaClient({ datasourceUrl: adminUrl.toString(), log: [] });
  try {
    const identity = await prisma.$queryRaw`
      SELECT current_database() AS database, current_user AS username`;
    if (identity.length !== 1 ||
        identity[0].database !== databaseName ||
        identity[0].username !== decodeURIComponent(adminUrl.username)) {
      throw new Error('[WingsLab] PostgreSQL admin identity mismatch.');
    }
    const existing = await prisma.$queryRaw`
      SELECT
        (SELECT count(*)::int FROM pg_catalog.pg_tables WHERE schemaname = 'public') AS tables,
        (SELECT count(*)::int FROM pg_catalog.pg_namespace WHERE nspname = 'wingslab_identity') AS identity_schema`;
    if (existing.length !== 1 || existing[0].tables !== 0 || existing[0].identity_schema !== 0) {
      throw new Error('[WingsLab] Refusing to bootstrap a non-empty or previously identified database.');
    }
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `CREATE ROLE ${quoteIdentifier('wingslab_runtime')} LOGIN PASSWORD ${quoteLiteral(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`
      );
      await tx.$executeRawUnsafe('CREATE SCHEMA wingslab_identity');
      await tx.$executeRawUnsafe(`CREATE TABLE wingslab_identity.runtime (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        instance_id uuid NOT NULL
      )`);
      await tx.$executeRawUnsafe(
        `INSERT INTO wingslab_identity.runtime (instance_id) VALUES (${quoteLiteral(instanceId)}::uuid)`
      );
      await tx.$executeRawUnsafe('REVOKE ALL ON SCHEMA wingslab_identity FROM PUBLIC');
      await tx.$executeRawUnsafe('REVOKE ALL ON TABLE wingslab_identity.runtime FROM PUBLIC');
      await tx.$executeRawUnsafe('GRANT USAGE ON SCHEMA wingslab_identity TO wingslab_runtime');
      await tx.$executeRawUnsafe('GRANT SELECT ON TABLE wingslab_identity.runtime TO wingslab_runtime');
      await tx.$executeRawUnsafe(
        `GRANT CONNECT ON DATABASE ${quoteIdentifier(databaseName)} TO wingslab_runtime`
      );
      await tx.$executeRawUnsafe('GRANT USAGE, CREATE ON SCHEMA public TO wingslab_runtime');
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().then(() => {
  console.log('[WingsLab] Staging PostgreSQL identity initialized; no business tables or migrations were created.');
}).catch((error) => {
  console.error(error instanceof Error && error.message.startsWith('[WingsLab]')
    ? error.message
    : '[WingsLab] PostgreSQL identity bootstrap failed; details withheld.');
  process.exitCode = 1;
});
