import { parseBackendConfiguration } from './env';

const env = {
  WINGSLAB_PROFILE: 'container',
  WINGSLAB_INSTANCE_ID: '00000000-0000-4000-8000-000000000001',
  WINGSLAB_JWT_SECRET: 'j'.repeat(40),
  WINGSLAB_DATABASE_ENCRYPTION_KEY: 'e'.repeat(40),
  WINGSLAB_STORAGE_PROVIDER: 'memory',
  WINGSLAB_DATABASE_URL: `postgresql://wingslab_local:${'p'.repeat(40)}@172.30.240.10:5432/wingslab_local`,
  WINGSLAB_REDIS_URL: `redis://default:${'r'.repeat(40)}@172.30.240.11:6379/0`,
};

test('reserves the customer origin by default and accepts approved local origins', () => {
  expect(parseBackendConfiguration(env).deliveryQrOrigin).toBe('http://127.0.0.1:3103');
  for (const origin of ['http://127.0.0.1:3103', 'http://127.0.0.1:3104']) {
    expect(parseBackendConfiguration({ ...env, WINGSLAB_DELIVERY_QR_ORIGIN: origin }).deliveryQrOrigin).toBe(origin);
  }
});

test.each([
  '', 'https://example.com', 'http://localhost:3104', 'http://127.0.0.1:3102',
  'http://user:password@127.0.0.1:3104', 'http://127.0.0.1:3104/path',
  'http://127.0.0.1:3104/?token=secret', 'http://127.0.0.1:3104/#fragment',
])('rejects unapproved delivery QR origin %s', (origin) => {
  expect(() => parseBackendConfiguration({ ...env, WINGSLAB_DELIVERY_QR_ORIGIN: origin })).toThrow();
});
