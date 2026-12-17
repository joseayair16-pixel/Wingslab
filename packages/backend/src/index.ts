// Force America/Mexico_City timezone for consistent billing date calculations
process.env.TZ = 'America/Mexico_City';

import { prisma } from './config/database';
import { closeRedis } from './config/redis';
import { initializeDatabase } from './config/database';
import { initializeRedis } from './config/redis';
import { loadEnvironment, getBackendConfiguration, markServiceIdentityVerified } from './config/env';
import { logger } from './utils/logger';
import { verifyMercadoPagoTestAccount } from './services/mercado-pago-test-account';
import { isTestAccountCredentialVerificationAllowed } from './services/checkout-sandbox-policy';
import type { FastifyInstance } from 'fastify';

let fastify: FastifyInstance | null = null;
let shuttingDown = false;

async function startServer() {
  try {
    loadEnvironment();
    delete process.env.WINGSLAB_MP_TEST_ACCOUNT_VERIFIED;
    const mpToken = process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN || '';
    if (mpToken.startsWith('APP_USR-')) {
      if (!isTestAccountCredentialVerificationAllowed(process.env) || !await verifyMercadoPagoTestAccount(mpToken)) {
        throw new Error('[WingsLab] Mercado Pago sandbox requires a verified test seller account.');
      }
      process.env.WINGSLAB_MP_TEST_ACCOUNT_VERIFIED = 'true';
    }
    const config = getBackendConfiguration();
    await initializeDatabase(config);
    await initializeRedis(config);
    markServiceIdentityVerified();
    const { buildApp } = await import('./app.js');
    fastify = await buildApp();

    await fastify.listen({ port: config.port, host: config.host });

    logger.info('WingsLab backend: service identities verified; external capabilities disabled.');
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down gracefully...`);
  const deadline = setTimeout(() => {
    logger.error('Graceful shutdown exceeded 10 seconds; exiting to unblock restart.');
    process.exit(1);
  }, 10_000);
  deadline.unref();

  // 1. Stop accepting new connections
  if (fastify) {
    try {
      await fastify.close();
      logger.info('HTTP server closed');
    } catch (err) {
      logger.error('Error closing HTTP server:', err);
    }
  }

  // 2. Disconnect database
  try {
    await prisma.$disconnect();
    logger.info('Database disconnected');
  } catch (err) {
    logger.error('Error disconnecting database:', err);
  }

  // 3. Close Redis
  try {
    await closeRedis();
    logger.info('Redis disconnected');
  } catch (err) {
    logger.error('Error closing Redis:', err);
  }

  logger.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
