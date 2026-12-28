import { parseBackendConfiguration } from './env';

const railwayValues = (environment: 'staging' | 'production' = 'staging') => ({
  WINGSLAB_DEPLOYMENT_TARGET: 'railway',
  WINGSLAB_PROFILE: 'railway',
  WINGSLAB_ENVIRONMENT: environment,
  RAILWAY_ENVIRONMENT_NAME: environment,
  PORT: '8080',
  WINGSLAB_DATABASE_POOL_SIZE: '',
  WINGSLAB_INSTANCE_ID: '00000000-0000-4000-8000-000000000001',
  WINGSLAB_JWT_SECRET: 'j'.repeat(48),
  WINGSLAB_DATABASE_ENCRYPTION_KEY: 'e'.repeat(48),
  WINGSLAB_DATABASE_URL: `postgresql://wingslab_runtime:${'p'.repeat(40)}@postgres.railway.internal:5432/railway`,
  WINGSLAB_REDIS_URL: `redis://default:${'r'.repeat(40)}@redis.railway.internal:6379/0`,
  WINGSLAB_CUSTOMER_WEB_URL: 'https://customer.example.com',
  WINGSLAB_RESTAURANT_PANEL_URL: 'https://restaurant.example.com',
  WINGSLAB_CORS_ORIGINS: 'https://customer.example.com,https://restaurant.example.com',
  WINGSLAB_STORAGE_PROVIDER: 'cloudinary',
  CLOUDINARY_CLOUD_NAME: 'wingslab',
  CLOUDINARY_API_KEY: 'cloudinary-key',
  CLOUDINARY_API_SECRET: 'cloudinary-secret',
  WINGSLAB_FIREBASE_AUTH_PROJECT_ID: 'wingslab-stage',
  WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL: 'firebase-admin@wingslab-stage.iam.gserviceaccount.com',
  WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY: 'fake-private-key-for-parse-test',
});

test('Railway staging configuration is explicit, private, and accepts only the two approved web origins', () => {
  const config = parseBackendConfiguration(railwayValues());
  expect(config).toMatchObject({
    profile: 'railway',
    environment: 'staging',
    port: 8080,
    host: '0.0.0.0',
    databaseName: 'railway',
    databaseUser: 'wingslab_runtime',
    databasePoolSize: 5,
    customerWebUrl: 'https://customer.example.com',
    restaurantPanelUrl: 'https://restaurant.example.com',
    driverAppUrl: 'https://customer.example.com',
    corsOrigins: ['https://customer.example.com', 'https://restaurant.example.com'],
    storageProvider: 'cloudinary',
  });
  expect(new URL(config.databaseUrl).searchParams.get('connection_limit')).toBe('5');
});

test('Railway accepts a dedicated HTTPS driver origin to isolate the driver PWA', () => {
  const config = parseBackendConfiguration({
    ...railwayValues(),
    WINGSLAB_DRIVER_APP_URL: 'https://api.example.com',
  });
  expect(config.driverAppUrl).toBe('https://api.example.com');
  expect(config.customerWebUrl).toBe('https://customer.example.com');
  expect(() => parseBackendConfiguration({
    ...railwayValues(),
    WINGSLAB_DRIVER_APP_URL: 'http://api.example.com',
  })).toThrow();
});

test('Railway PostgreSQL pool limit is configurable within the safe bound', () => {
  const values = railwayValues();
  values.WINGSLAB_DATABASE_POOL_SIZE = '3';
  const config = parseBackendConfiguration(values);
  expect(config.databasePoolSize).toBe(3);
  expect(new URL(config.databaseUrl).searchParams.get('connection_limit')).toBe('3');
});

test('Railway production is a separate environment and can use verified TLS for private PostgreSQL', () => {
  const values = railwayValues('production');
  values.WINGSLAB_DATABASE_URL += '?sslmode=require';
  expect(parseBackendConfiguration(values).environment).toBe('production');
});

test('Railway production accepts Web Push only with its separate exact confirmation', () => {
  const values: Record<string, string | undefined> = railwayValues('production');
  values.WINGSLAB_WEB_PUSH_ENABLED = 'true';
  values.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM = 'production';
  expect(parseBackendConfiguration(values).environment).toBe('production');
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM: 'staging',
  })).toThrow();
});

test('a production Railway environment can keep the staging feature profile while separately enabling Web Push', () => {
  const values: Record<string, string | undefined> = railwayValues();
  values.RAILWAY_ENVIRONMENT_NAME = 'production';
  values.WINGSLAB_WEB_PUSH_ENABLED = 'true';
  values.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM = 'production';
  expect(parseBackendConfiguration(values).environment).toBe('staging');
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM: undefined,
  })).toThrow();
});

test('Railway production accepts complete Mercado Pago test card credentials only with its exact confirmation', () => {
  const values: Record<string, string | undefined> = {
    ...railwayValues(),
    RAILWAY_ENVIRONMENT_NAME: 'production',
    WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'APP_USR-test-seller',
    WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET: 'webhook-secret',
    WINGSLAB_MP_PUBLIC_KEY: 'APP_USR-public-key',
    WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: 'production',
  };
  expect(parseBackendConfiguration(values).environment).toBe('staging');
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: undefined,
  })).toThrow();
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_MP_PUBLIC_KEY: undefined,
  })).toThrow();
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET: undefined,
  })).toThrow();
  expect(() => parseBackendConfiguration({
    ...values, WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'real-production-token',
  })).toThrow();
  expect(parseBackendConfiguration({ ...values, WINGSLAB_ENVIRONMENT: 'production' }).environment).toBe('production');
});

test.each([
  ['public PostgreSQL', { WINGSLAB_DATABASE_URL: `postgresql://wingslab_runtime:${'p'.repeat(40)}@db.example.com:5432/railway` }],
  ['public Redis', { WINGSLAB_REDIS_URL: `redis://default:${'r'.repeat(40)}@redis.example.com:6379/0` }],
  ['wildcard CORS', { WINGSLAB_CORS_ORIGINS: '*' }],
  ['an unapproved CORS origin', { WINGSLAB_CORS_ORIGINS: 'https://customer.example.com,https://other.example.com' }],
  ['a mismatched runtime profile', { WINGSLAB_PROFILE: 'container' }],
  ['a production test-card credential', { WINGSLAB_ENVIRONMENT: 'production', WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-token' }],
  ['production checkout confirmation outside production', { WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: 'production' }],
  ['an APP_USR card token outside production', {
    WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'APP_USR-test-seller',
    WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET: 'webhook-secret',
  }],
  ['production external messaging', {
    WINGSLAB_ENVIRONMENT: 'production',
    WINGSLAB_EXTERNAL_SERVICES_ENABLED: 'true',
    WINGSLAB_EXTERNAL_SERVICES_CONFIRM: 'staging',
  }],
  ['production Web Push', { WINGSLAB_ENVIRONMENT: 'production', WINGSLAB_WEB_PUSH_ENABLED: 'true' }],
  ['partial Cloudinary configuration', { CLOUDINARY_API_SECRET: undefined }],
  ['invalid PostgreSQL pool limit', { WINGSLAB_DATABASE_POOL_SIZE: '0' }],
  ['oversized PostgreSQL pool limit', { WINGSLAB_DATABASE_POOL_SIZE: '11' }],
  ['fractional PostgreSQL pool limit', { WINGSLAB_DATABASE_POOL_SIZE: '2.5' }],
])('Railway rejects %s', (_label, overrides) => {
  expect(() => parseBackendConfiguration({ ...railwayValues(), ...overrides })).toThrow();
});
