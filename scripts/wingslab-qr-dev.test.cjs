'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { processEnvironment, browserOrigins } = require('../config/wingslab.cjs');

const flags = ['WINGSLAB_DRIVER_DELIVERY_API_ENABLED', 'WINGSLAB_QR_CLAIM_BEARER_PROTECTION',
  'WINGSLAB_QR_CLAIM_MIGRATION_ENABLED'];
const config = { version: 1, profile: 'container', origins: browserOrigins,
  authorization: { build: true, runtime: true, networkVerified: true } };
const lab = { driverDeliveryLab: 'reviewed-synthetic-lab' };

test('refresh recovery key is explicitly passed only to the backend', () => {
  const configured = { ...config, backend: { refreshRecoveryKey: 'synthetic-key' } };
  assert.equal(processEnvironment(configured, 'backend', 'start').WINGSLAB_REFRESH_RECOVERY_KEY, 'synthetic-key');
  assert.equal(processEnvironment(configured, 'restaurant', 'start').WINGSLAB_REFRESH_RECOVERY_KEY, undefined);
  assert.equal(processEnvironment(configured, 'customer', 'start').WINGSLAB_REFRESH_RECOVERY_KEY, undefined);
});

test('QR flags are absent by default, including when inherited from the host', () => {
  const previous = flags.map(key => process.env[key]);
  try {
    flags.forEach(key => { process.env[key] = '1'; });
    for (const role of ['backend', 'customer', 'restaurant']) {
      for (const action of ['start', 'build']) {
        const env = processEnvironment(config, role, action);
        flags.forEach(key => assert.equal(env[key], undefined));
        assert.equal(env.WINGSLAB_DRIVER_DELIVERY_LAB, undefined);
      }
    }
  } finally {
    flags.forEach((key, i) => previous[i] === undefined ? delete process.env[key] : process.env[key] = previous[i]);
  }
});

test('only the explicit synthetic lab on container backend start enables every QR gate', () => {
  const env = processEnvironment(config, 'backend', 'start', lab);
  flags.forEach(key => assert.equal(env[key], '1'));
  assert.equal(env.WINGSLAB_DRIVER_DELIVERY_LAB, '1');
  assert.equal(env.WINGSLAB_ENVIRONMENT, 'local');
  assert.equal(env.WINGSLAB_PROFILE, 'container');
  for (const [cfg, role, action, options] of [
    [config, 'backend', 'build', lab],
    [config, 'customer', 'start', lab],
    [config, 'restaurant', 'start', lab],
    [{ ...config, profile: 'host' }, 'backend', 'start', lab],
    [config, 'backend', 'start', { driverDeliveryLab: true }],
    [config, 'backend', 'start', { driverDeliveryLab: 'reviewed-isolated-qr-development' }],
    [{ ...config, authorization: {} }, 'backend', 'start', lab],
  ]) assert.throws(() => processEnvironment(cfg, role, action, options));
  // A retired option name is ignored, never treated as lab authorization.
  const legacy = processEnvironment(config, 'backend', 'start', { localQrAuthorization: 'reviewed-synthetic-lab' });
  flags.forEach(key => assert.equal(legacy[key], undefined));
  assert.equal(legacy.WINGSLAB_DRIVER_DELIVERY_LAB, undefined);
});

test('local launcher does not declare release or reassignment safe, even for the synthetic lab', () => {
  const unsafeFlags = [
    'WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB',
    'WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB',
    'WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED',
  ];
  const previous = unsafeFlags.map(key => process.env[key]);
  try {
    unsafeFlags.forEach(key => { process.env[key] = '1'; });
    for (const options of [{}, lab]) {
      const env = processEnvironment(config, 'backend', 'start', options);
      assert.equal(env.NODE_ENV, 'production');
      unsafeFlags.forEach(key => assert.equal(env[key], undefined));
    }
  } finally {
    unsafeFlags.forEach((key, i) => previous[i] === undefined ? delete process.env[key] : process.env[key] = previous[i]);
  }
});

test('explicit local writer declaration is restricted to container backend start', () => {
  const options = { driverDeliveryLab: 'local-writers-controlled' };
  const env = processEnvironment(config, 'backend', 'start', options);
  for (const key of [...flags, 'WINGSLAB_DRIVER_DELIVERY_LAB', 'WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB',
    'WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB', 'WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED',
    'WINGSLAB_RELEASE_LOCAL_PRODUCTION_MODE']) assert.equal(env[key], '1');
  assert.equal(env.NODE_ENV, 'production');
  for (const [cfg, role, action] of [[config, 'backend', 'build'], [config, 'customer', 'start'],
    [{ ...config, profile: 'host' }, 'backend', 'start']]) {
    assert.throws(() => processEnvironment(cfg, role, action, options));
  }
});
