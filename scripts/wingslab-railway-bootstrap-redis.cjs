#!/usr/bin/env node
const Redis = require('ioredis');

async function main() {
  if (process.env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
      process.env.WINGSLAB_PROFILE !== 'railway' ||
      process.env.WINGSLAB_ENVIRONMENT !== 'staging' ||
      process.env.WINGSLAB_REDIS_BOOTSTRAP_CONFIRM !== 'staging') {
    throw new Error('[WingsLab] Redis identity bootstrap is staging-only and requires explicit confirmation.');
  }
  const instanceId = process.env.WINGSLAB_INSTANCE_ID || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId)) {
    throw new Error('[WingsLab] Redis identity bootstrap requires a valid instance UUID.');
  }
  const url = new URL(process.env.WINGSLAB_REDIS_URL || '');
  const password = decodeURIComponent(url.password);
  if (!['redis:', 'rediss:'].includes(url.protocol) ||
      !url.hostname.endsWith('.railway.internal') || url.port !== '6379' ||
      !decodeURIComponent(url.username) || password.length < 32 ||
      !/^\/\d+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('[WingsLab] Redis identity bootstrap requires a credentialed private Railway Redis URL.');
  }

  const redis = new Redis(url.toString(), { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 10000 });
  try {
    await redis.connect();
    const current = await redis.get('wingslab:identity');
    if (current === instanceId) return;
    if (current !== null || await redis.dbsize() !== 0) {
      throw new Error('[WingsLab] Refusing to adopt a Redis database containing existing keys.');
    }
    const result = await redis.set('wingslab:identity', instanceId, 'NX');
    if (result !== 'OK' && await redis.get('wingslab:identity') !== instanceId) {
      throw new Error('[WingsLab] Redis identity marker could not be initialized.');
    }
  } finally {
    redis.disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error && error.message.startsWith('[WingsLab]')
    ? error.message
    : '[WingsLab] Redis identity bootstrap failed; details withheld.');
  process.exitCode = 1;
});
