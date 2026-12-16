import { externalServicesEnabled, webPushEnabled } from './isolation';

const KEYS = [
  'WINGSLAB_DEPLOYMENT_TARGET', 'WINGSLAB_PROFILE', 'WINGSLAB_RUNTIME_AUTHORIZED',
  'WINGSLAB_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'WINGSLAB_EXTERNAL_SERVICES_ENABLED',
  'WINGSLAB_EXTERNAL_SERVICES_CONFIRM', 'WINGSLAB_CONFIGURED',
  'WINGSLAB_WEB_PUSH_ENABLED', 'WINGSLAB_WEB_PUSH_PUBLIC_KEY',
  'WINGSLAB_WEB_PUSH_PRIVATE_KEY', 'WINGSLAB_WEB_PUSH_CONTACT',
  'WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM',
] as const;

test('Railway external messaging remains staging-only; production Web Push needs its separate exact opt-in', () => {
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, {
      WINGSLAB_DEPLOYMENT_TARGET: 'railway',
      WINGSLAB_PROFILE: 'railway',
      WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
      WINGSLAB_ENVIRONMENT: 'staging',
      WINGSLAB_CONFIGURED: 'yes',
      WINGSLAB_EXTERNAL_SERVICES_ENABLED: 'true',
      WINGSLAB_EXTERNAL_SERVICES_CONFIRM: 'staging',
      WINGSLAB_WEB_PUSH_ENABLED: 'true',
      WINGSLAB_WEB_PUSH_PUBLIC_KEY: 'public',
      WINGSLAB_WEB_PUSH_PRIVATE_KEY: 'private',
      WINGSLAB_WEB_PUSH_CONTACT: 'mailto:notifications@example.com',
    });
    expect(externalServicesEnabled()).toBe(true);
    expect(webPushEnabled()).toBe(true);
    process.env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM = '';
    expect(externalServicesEnabled()).toBe(false);
    process.env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM = 'staging';
    process.env.WINGSLAB_ENVIRONMENT = 'production';
    expect(externalServicesEnabled()).toBe(false);
    expect(webPushEnabled()).toBe(false);
    process.env.RAILWAY_ENVIRONMENT_NAME = 'production';
    process.env.WINGSLAB_ENVIRONMENT = 'staging';
    process.env.WINGSLAB_EXTERNAL_SERVICES_ENABLED = 'false';
    expect(webPushEnabled()).toBe(false);
    process.env.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM = 'production';
    expect(externalServicesEnabled()).toBe(false);
    expect(webPushEnabled()).toBe(true);
    process.env.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM = 'yes';
    expect(webPushEnabled()).toBe(false);
  } finally {
    for (const key of KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key]!;
    }
  }
});
