import {
  JOB_GROUPS, PRODUCTION_COMMERCIAL_JOBS, configuredJobSelection,
  validateJobSelection, startSelectedJobs, JobStarters,
} from './policy';

test('remaining job groups are explicit and every job is disabled', () => {
  expect(Object.keys(JOB_GROUPS).sort()).toEqual(['externalStorage', 'maintenance', 'notifications', 'orderLifecycle']);
  expect(Object.values(validateJobSelection()).every(value => value === false)).toBe(true);
});
test.each(['billing', 'billingOverdue', 'driverBillingCutoff', 'driverBillingOverdue', 'jitDispatch', 'cleanupProofs'])('removed job %s cannot be requested', name => {
  expect(() => validateJobSelection({ [name]: false })).toThrow('Invalid job selection');
});
test('jobs outside the local/staging grants fail before invoking a starter', () => {
  const start = jest.fn();
  const starters = Object.fromEntries(Object.values(JOB_GROUPS).flat().map(name => [name, start])) as unknown as JobStarters;
  expect(() => startSelectedJobs({ orderTimeout: true }, starters)).toThrow();
  expect(start).not.toHaveBeenCalled();
});

const railwayProduction = (): NodeJS.ProcessEnv => ({
  WINGSLAB_DEPLOYMENT_TARGET: 'railway',
  WINGSLAB_PROFILE: 'railway',
  WINGSLAB_ENVIRONMENT: 'production',
  WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
  WINGSLAB_PRODUCTION_JOBS: PRODUCTION_COMMERCIAL_JOBS.join(','),
  WINGSLAB_PRODUCTION_JOBS_CONFIRM: 'production',
});

test('Railway production starts only the explicitly listed commercial jobs', () => {
  const env = railwayProduction();
  const configured = configuredJobSelection(env);
  expect(Object.keys(configured).filter(name => configured[name as keyof typeof configured])).toEqual(
    [...PRODUCTION_COMMERCIAL_JOBS],
  );
  expect(validateJobSelection(configured, env)).toMatchObject({
    orderTimeout: true,
    orderReviewTimeout: true,
    restaurantHours: true,
    pickupReady: true,
    ownDeliveryTimeout: true,
    driverPickupAlert: true,
    stuckOrder: true,
    customerPickupReminder: true,
    customerArrivalReminder: true,
    overduePreparation: true,
    scheduledDeliveryReminder: true,
    orderRing: true,
    notificationRetry: false,
    cleanupPushSubscriptions: false,
    cleanupOrphanMedia: false,
  });

  const start = jest.fn();
  const starters = Object.fromEntries(Object.values(JOB_GROUPS).flat().map(name => [name, start])) as unknown as JobStarters;
  startSelectedJobs(configured, starters, env);
  expect(start).toHaveBeenCalledTimes(PRODUCTION_COMMERCIAL_JOBS.length);
});

test('Railway production jobs are off by default and require exact confirmation', () => {
  const env = railwayProduction();
  delete env.WINGSLAB_PRODUCTION_JOBS;
  delete env.WINGSLAB_PRODUCTION_JOBS_CONFIRM;
  expect(Object.values(configuredJobSelection(env)).every(value => value !== true)).toBe(true);

  env.WINGSLAB_PRODUCTION_JOBS = 'orderTimeout';
  expect(() => configuredJobSelection(env)).toThrow('WINGSLAB_PRODUCTION_JOBS_CONFIRM=production');
  env.WINGSLAB_PRODUCTION_JOBS_CONFIRM = 'staging';
  expect(() => configuredJobSelection(env)).toThrow('WINGSLAB_PRODUCTION_JOBS_CONFIRM=production');
});

test.each([
  ['duplicate', 'orderTimeout,orderTimeout'],
  ['unlisted cleanup job', 'cleanupOrphanMedia'],
  ['external push retry', 'notificationRetry'],
  ['unknown', 'billing'],
])('production rejects %s job selections', (_label, jobs) => {
  const env = railwayProduction();
  env.WINGSLAB_PRODUCTION_JOBS = jobs;
  expect(() => configuredJobSelection(env)).toThrow();
});

test('production job settings cannot be carried into local or staging', () => {
  const env = railwayProduction();
  env.WINGSLAB_ENVIRONMENT = 'staging';
  expect(() => configuredJobSelection(env)).toThrow('only valid in the authorized Railway production profile');
});

test('a production allowlist without Railway runtime authorization is rejected', () => {
  const env = railwayProduction();
  env.WINGSLAB_RUNTIME_AUTHORIZED = '';
  expect(() => configuredJobSelection(env)).toThrow('only valid in the authorized Railway production profile');
});

test('staging keeps its existing restaurant-hours default', () => {
  const env: NodeJS.ProcessEnv = {
    WINGSLAB_DEPLOYMENT_TARGET: 'railway',
    WINGSLAB_PROFILE: 'railway',
    WINGSLAB_ENVIRONMENT: 'staging',
    WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
  };
  expect(configuredJobSelection(env)).toEqual({ restaurantHours: true });
});

test('the review timeout needs an explicit opt-in on Railway production with the staging feature profile', () => {
  const env: NodeJS.ProcessEnv = {
    WINGSLAB_DEPLOYMENT_TARGET: 'railway',
    WINGSLAB_PROFILE: 'railway',
    WINGSLAB_ENVIRONMENT: 'staging',
    WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
    RAILWAY_ENVIRONMENT_NAME: 'production',
  };
  expect(configuredJobSelection(env).orderReviewTimeout).toBeUndefined();
  expect(configuredJobSelection({ ...env, RAILWAY_ENVIRONMENT_NAME: 'staging', WINGSLAB_ORDER_REVIEW_TIMEOUT_ENABLED: 'true' }).orderReviewTimeout).toBeUndefined();
  const optedIn = { ...env, WINGSLAB_ORDER_REVIEW_TIMEOUT_ENABLED: 'true' };
  expect(configuredJobSelection(optedIn)).toMatchObject({ orderReviewTimeout: true, restaurantHours: true });
  expect(validateJobSelection(configuredJobSelection(optedIn), optedIn).orderReviewTimeout).toBe(true);
  expect(() => validateJobSelection({ orderReviewTimeout: true }, env)).toThrow();
});

test('reviewed local container keeps its existing order-review timeout', () => {
  const env: NodeJS.ProcessEnv = {
    WINGSLAB_PROFILE: 'container',
    WINGSLAB_RUNTIME_AUTHORIZED: 'reviewed-phase-2b',
  };
  const selection = configuredJobSelection(env);
  expect(selection.orderReviewTimeout).toBe(true);
  expect(validateJobSelection(selection, env).orderReviewTimeout).toBe(true);
  expect(validateJobSelection({}, { WINGSLAB_PROFILE: 'host' }).orderReviewTimeout).toBe(false);
});

test('notification retries are opt-in only when the isolated Web Push capability is configured', () => {
  const previous = {
    enabled: process.env.WINGSLAB_WEB_PUSH_ENABLED,
    configured: process.env.WINGSLAB_CONFIGURED,
    authorized: process.env.WINGSLAB_RUNTIME_AUTHORIZED,
    attested: process.env.WINGSLAB_NETWORK_ATTESTED,
    publicKey: process.env.WINGSLAB_WEB_PUSH_PUBLIC_KEY,
    privateKey: process.env.WINGSLAB_WEB_PUSH_PRIVATE_KEY,
    contact: process.env.WINGSLAB_WEB_PUSH_CONTACT,
    retryEnabled: process.env.WINGSLAB_WEB_PUSH_RETRY_JOB_ENABLED,
  };
  try {
    expect(() => validateJobSelection({ notificationRetry: true })).toThrow();
    Object.assign(process.env, {
      WINGSLAB_WEB_PUSH_ENABLED: 'true', WINGSLAB_CONFIGURED: 'yes',
      WINGSLAB_RUNTIME_AUTHORIZED: 'reviewed-phase-2b', WINGSLAB_NETWORK_ATTESTED: 'yes',
      WINGSLAB_WEB_PUSH_PUBLIC_KEY: 'public', WINGSLAB_WEB_PUSH_PRIVATE_KEY: 'private',
      WINGSLAB_WEB_PUSH_CONTACT: 'mailto:notifications@wingslab.local',
    });
    process.env.WINGSLAB_WEB_PUSH_RETRY_JOB_ENABLED = 'true';
    expect(validateJobSelection({ notificationRetry: true }).notificationRetry).toBe(true);
    expect(() => validateJobSelection({ orderTimeout: true })).toThrow();
  } finally {
    for (const [key, value] of Object.entries({
      WINGSLAB_WEB_PUSH_ENABLED: previous.enabled, WINGSLAB_CONFIGURED: previous.configured,
      WINGSLAB_RUNTIME_AUTHORIZED: previous.authorized, WINGSLAB_NETWORK_ATTESTED: previous.attested,
      WINGSLAB_WEB_PUSH_PUBLIC_KEY: previous.publicKey, WINGSLAB_WEB_PUSH_PRIVATE_KEY: previous.privateKey,
      WINGSLAB_WEB_PUSH_CONTACT: previous.contact,
      WINGSLAB_WEB_PUSH_RETRY_JOB_ENABLED: previous.retryEnabled,
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
