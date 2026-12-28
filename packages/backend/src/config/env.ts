import { assertConnection, assertDeploymentOrigin, assertOrigin } from '@sadel/shared';
import { railwayProductionWebPushConfirmed, webPushEnabled as isWebPushEnabled } from './isolation';

export type BackendConfiguration = Readonly<{
  profile: 'host' | 'container' | 'railway'; environment: 'local' | 'staging' | 'production';
  instanceId: string; databaseUrl: string; redisUrl: string; databaseName: string; databaseUser: string;
  databasePoolSize: number;
  port: number; host: '127.0.0.1' | '0.0.0.0'; corsOrigins: readonly string[];
  customerWebUrl: string; restaurantPanelUrl: string; driverAppUrl: string;
  jwtSecret: string; encryptionKey: string; storageProvider: 'memory' | 'cloudinary';
  firebaseAuth: Readonly<{ projectId: string; clientEmail: string; privateKey: string }> | null;
  /** Reserved for a future QR migration; does not change generated links. */
  deliveryQrOrigin: string;
}>;
let configuration: BackendConfiguration | undefined;
let identityVerified = false;
const LOCAL_FRONTEND_PORTS = [3100, 3102, 3103, 3104];

export function getLocalCorsOrigins(): string[] {
  return LOCAL_FRONTEND_PORTS.flatMap((port) => [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ]);
}

export function isHermeticTest(): boolean {
  return process.env.WINGSLAB_MODE === 'test';
}

function parseDeliveryQrOrigin(value: string | undefined): string {
  if (value === undefined) return assertOrigin('http://127.0.0.1:3103', 'customer');
  try {
    return assertOrigin(value, 'customer');
  } catch {
    return assertOrigin(value, 'driver');
  }
}

function validInstanceId(value: string | undefined): string {
  const instanceId = value || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId)) {
    throw new Error('[WingsLab] A new instance UUID is required.');
  }
  return instanceId;
}

function parseDatabasePoolSize(value: string | undefined): number {
  const raw = value?.trim();
  if (!raw) return 5;
  const size = Number(raw);
  if (!Number.isInteger(size) || size < 1 || size > 10) {
    throw new Error('[WingsLab] WINGSLAB_DATABASE_POOL_SIZE must be an integer from 1 to 10.');
  }
  return size;
}

function withDatabasePoolSize(databaseUrl: string, size: number): string {
  const url = new URL(databaseUrl);
  url.searchParams.set('connection_limit', String(size));
  return url.toString();
}

function railwayConnection(value: string | undefined, kind: 'postgres' | 'redis'): {
  url: string; name: string; user: string;
} {
  let url: URL;
  try { url = new URL(value || ''); } catch { throw new Error(`[WingsLab] Invalid Railway ${kind} connection.`); }
  const postgres = kind === 'postgres';
  const protocolOk = postgres
    ? ['postgres:', 'postgresql:'].includes(url.protocol)
    : ['redis:', 'rediss:'].includes(url.protocol);
  const expectedPort = postgres ? '5432' : '6379';
  const hostname = url.hostname.toLowerCase();
  const name = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const query = [...url.searchParams.entries()];
  const queryOk = query.length === 0 ||
    (postgres && query.length === 1 && query[0][0] === 'sslmode' && query[0][1] === 'require');
  if (!protocolOk || !hostname.endsWith('.railway.internal') ||
      hostname === 'railway.internal' || url.port !== expectedPort ||
      !user || password.length < 32 || /replace|sample|changeme/i.test(password) ||
      !name || !queryOk || url.hash) {
    throw new Error(`[WingsLab] Railway ${kind} must use a credentialed private .railway.internal URL.`);
  }
  return { url: url.toString(), name, user };
}

function httpsOrigin(value: string | undefined, role: 'customer' | 'restaurant' | 'driver'): string {
  return assertDeploymentOrigin(value, role);
}

function parseRailwayConfiguration(env: Record<string, string | undefined>): BackendConfiguration {
  const environment = env.WINGSLAB_ENVIRONMENT;
  if (environment !== 'staging' && environment !== 'production') {
    throw new Error('[WingsLab] Railway requires WINGSLAB_ENVIRONMENT=staging or production.');
  }
  if (env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' || env.WINGSLAB_PROFILE !== 'railway') {
    throw new Error('[WingsLab] Railway deployment must opt in with WINGSLAB_DEPLOYMENT_TARGET and WINGSLAB_PROFILE.');
  }
  const instanceId = validInstanceId(env.WINGSLAB_INSTANCE_ID);
  const jwtSecret = env.WINGSLAB_JWT_SECRET || '';
  const encryptionKey = env.WINGSLAB_DATABASE_ENCRYPTION_KEY || '';
  if (jwtSecret.length < 32 || encryptionKey.length < 32 || jwtSecret === encryptionKey ||
      /replace|sample|changeme/i.test(jwtSecret + encryptionKey)) {
    throw new Error('[WingsLab] Railway requires independent non-placeholder JWT and encryption keys.');
  }
  const database = railwayConnection(env.WINGSLAB_DATABASE_URL, 'postgres');
  const databasePoolSize = parseDatabasePoolSize(env.WINGSLAB_DATABASE_POOL_SIZE);
  const redis = railwayConnection(env.WINGSLAB_REDIS_URL, 'redis');
  const customerWebUrl = httpsOrigin(env.WINGSLAB_CUSTOMER_WEB_URL, 'customer');
  const restaurantPanelUrl = httpsOrigin(env.WINGSLAB_RESTAURANT_PANEL_URL, 'restaurant');
  // La PWA de reparto debe tener un origen propio para no ser capturada por el
  // alcance `/` de la PWA del comensal. En Railway puede servirse desde el mismo
  // host del API (proxy interno) o desde otro origen HTTPS explícito.
  const driverAppUrl = httpsOrigin(env.WINGSLAB_DRIVER_APP_URL || env.WINGSLAB_CUSTOMER_WEB_URL, 'driver');
  const corsOrigins = (env.WINGSLAB_CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  const requiredCors = [customerWebUrl, restaurantPanelUrl];
  if (new Set(corsOrigins).size !== corsOrigins.length ||
      corsOrigins.length !== requiredCors.length ||
      requiredCors.some((origin) => !corsOrigins.includes(origin)) ||
      corsOrigins.some((origin) => assertDeploymentOrigin(origin, 'customer') !== origin)) {
    throw new Error('[WingsLab] WINGSLAB_CORS_ORIGINS must exactly list the HTTPS customer and restaurant origins.');
  }
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('[WingsLab] Railway must provide a valid PORT.');
  }
  const storageProvider = env.WINGSLAB_STORAGE_PROVIDER || 'cloudinary';
  if (storageProvider !== 'cloudinary') {
    throw new Error('[WingsLab] Railway runtime requires Cloudinary storage.');
  }
  if (![env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET].every((value) => value?.trim())) {
    throw new Error('[WingsLab] Railway Cloudinary credentials are required.');
  }
  const firebaseValues = [
    env.WINGSLAB_FIREBASE_AUTH_PROJECT_ID?.trim() || '',
    env.WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL?.trim() || '',
    env.WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY?.replace(/\\n/g, '\n').trim() || '',
  ];
  if (!firebaseValues.every(Boolean)) {
    throw new Error('[WingsLab] Railway requires the complete Firebase Admin credential set for phone-token verification.');
  }
  const mpToken = env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN?.trim() || '';
  const mpWebhook = env.WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET?.trim() || '';
  const mpPublicKey = env.WINGSLAB_MP_PUBLIC_KEY?.trim() || '';
  const productionRuntime = env.RAILWAY_ENVIRONMENT_NAME === 'production' || environment === 'production';
  const productionCardConfirmed = env.WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM === 'production';
  if (productionRuntime) {
    if (mpToken || mpWebhook || mpPublicKey || env.WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM) {
      if (!productionCardConfirmed ||
          env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
          env.WINGSLAB_PROFILE !== 'railway' ||
          env.RAILWAY_ENVIRONMENT_NAME !== 'production' ||
          !/^(TEST-|APP_USR-)/.test(mpToken) ||
          !mpWebhook ||
          !/^(TEST-|APP_USR-)/.test(mpPublicKey)) {
        throw new Error('[WingsLab] Railway production test card payments require complete test credentials and the exact production confirmation.');
      }
    }
  } else {
    if ((mpToken || mpWebhook) &&
        (environment !== 'staging' || !/^TEST-/.test(mpToken) || !mpWebhook)) {
      throw new Error('[WingsLab] Mercado Pago sandbox credentials are permitted only as a complete TEST set in staging.');
    }
    if (mpPublicKey && !/^(TEST-|APP_USR-)/.test(mpPublicKey)) {
      throw new Error('[WingsLab] Mercado Pago public key is invalid.');
    }
    if (env.WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM) {
      throw new Error('[WingsLab] Production checkout confirmation is permitted only in Railway production.');
    }
  }
  if (env.WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true' &&
      (environment !== 'staging' || env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM !== 'staging')) {
    throw new Error('[WingsLab] External messaging integrations require a separate staging-only opt-in.');
  }
  if (env.WINGSLAB_WEB_PUSH_ENABLED === 'true' &&
      ((env.RAILWAY_ENVIRONMENT_NAME === 'production' && !railwayProductionWebPushConfirmed(env)) ||
        (env.RAILWAY_ENVIRONMENT_NAME !== 'production' && environment !== 'staging'))) {
    throw new Error('[WingsLab] Production Web Push requires its separate exact confirmation.');
  }
  if (env.WINGSLAB_DRIVER_DELIVERY_ENABLED === 'true' &&
      (environment !== 'staging' || env.WINGSLAB_DRIVER_DELIVERY_CONFIRM !== 'staging')) {
    throw new Error('[WingsLab] QR/account-scoped driver routes require a separate staging-only opt-in.');
  }
  const firebaseAuth = firebaseValues.every(Boolean)
    ? Object.freeze({ projectId: firebaseValues[0], clientEmail: firebaseValues[1], privateKey: firebaseValues[2] })
    : null;
  return Object.freeze({
    profile: 'railway', environment, instanceId, databaseUrl: withDatabasePoolSize(database.url, databasePoolSize),
    databasePoolSize, redisUrl: redis.url,
    databaseName: database.name, databaseUser: database.user, port, host: '0.0.0.0',
    corsOrigins: Object.freeze(corsOrigins), customerWebUrl, restaurantPanelUrl, driverAppUrl,
    jwtSecret, encryptionKey, storageProvider, deliveryQrOrigin: customerWebUrl, firebaseAuth,
  });
}

/** Pure validation: does not initialize clients, read files or mutate the process. */
export function parseBackendConfiguration(env: Record<string, string | undefined>): BackendConfiguration {
  const profile = env.WINGSLAB_PROFILE;
  if (profile === 'railway') return parseRailwayConfiguration(env);
  if (env.WINGSLAB_DEPLOYMENT_TARGET === 'railway') {
    throw new Error('[WingsLab] Railway deployment target and runtime profile do not match.');
  }
  if (profile !== 'host' && profile !== 'container') throw new Error('[WingsLab] Invalid runtime profile.');
  const instanceId = validInstanceId(env.WINGSLAB_INSTANCE_ID);
  const jwtSecret = env.WINGSLAB_JWT_SECRET || '';
  const encryptionKey = env.WINGSLAB_DATABASE_ENCRYPTION_KEY || '';
  if (jwtSecret.length < 32 || encryptionKey.length < 32 || jwtSecret === encryptionKey ||
      /replace|sample|changeme/i.test(jwtSecret + encryptionKey)) throw new Error('[WingsLab] New independent keys required.');
  const storageProvider = env.WINGSLAB_STORAGE_PROVIDER || 'cloudinary';
  if (storageProvider !== 'memory' && storageProvider !== 'cloudinary') {
    throw new Error('[WingsLab] Invalid storage provider. Use "memory" or "cloudinary".');
  }
  const firebaseProjectId = env.WINGSLAB_FIREBASE_AUTH_PROJECT_ID?.trim() || '';
  const firebaseClientEmail = env.WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL?.trim() || '';
  const firebasePrivateKey = env.WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY?.replace(/\\n/g, '\n').trim() || '';
  const firebaseAuthValues = [firebaseProjectId, firebaseClientEmail, firebasePrivateKey];
  if (firebaseAuthValues.some(Boolean) && !firebaseAuthValues.every(Boolean)) {
    throw new Error('[WingsLab] Firebase Auth requires project ID, client email, and private key together.');
  }
  const databaseUrl = assertConnection(env.WINGSLAB_DATABASE_URL, 'postgres', profile);
  const databasePoolSize = parseDatabasePoolSize(env.WINGSLAB_DATABASE_POOL_SIZE);
  const redisUrl = assertConnection(env.WINGSLAB_REDIS_URL, 'redis', profile);
  const database = new URL(databaseUrl);
  return Object.freeze({ profile, environment: 'local', instanceId, jwtSecret, encryptionKey, storageProvider,
    databaseName: database.pathname.slice(1), databaseUser: decodeURIComponent(database.username),
    port: 3101, host: profile === 'container' ? '0.0.0.0' : '127.0.0.1',
    corsOrigins: Object.freeze([]),
    customerWebUrl: assertOrigin('http://127.0.0.1:3103', 'customer'),
    restaurantPanelUrl: assertOrigin('http://127.0.0.1:3102', 'restaurant'),
    driverAppUrl: env.WINGSLAB_DRIVER_APP_URL
      ? assertOrigin(env.WINGSLAB_DRIVER_APP_URL, 'driver')
      : assertOrigin('http://127.0.0.1:3103', 'customer'),
    deliveryQrOrigin: parseDeliveryQrOrigin(env.WINGSLAB_DELIVERY_QR_ORIGIN),
    firebaseAuth: firebaseAuthValues.every(Boolean)
      ? Object.freeze({ projectId: firebaseProjectId, clientEmail: firebaseClientEmail, privateKey: firebasePrivateKey })
      : null,
    databaseUrl: withDatabasePoolSize(databaseUrl, databasePoolSize), databasePoolSize, redisUrl,
  });
}

export function loadEnvironment(): void {
  if (configuration) return;

  // No .env discovery: inherited SaDeL credentials must never be consumed.
  const railway = process.env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' ||
    process.env.WINGSLAB_PROFILE === 'railway';
  if (!railway) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const policy = require('../../../../config/wingslab.cjs');
    policy.assertLocalAuthorization();
  }
  const inherited = Object.keys(process.env).filter((key) =>
    /^(DATABASE_URL|REDIS_URL|JWT_SECRET|DATABASE_ENCRYPTION_KEYS?|FIREBASE_.*|GOOGLE_APPLICATION_CREDENTIALS|VAPID_.*|SMS_.*|SMTP_.*|RESEND_.*|AWS_.*|CF_.*|PAYMENT_GATEWAY_.*)$/.test(key) && process.env[key]
  );
  if (inherited.length) throw new Error('[WingsLab] Legacy service variables present; use a clean process environment.');
  configuration = parseBackendConfiguration(process.env);
  process.env.DATABASE_URL = configuration.databaseUrl;
  process.env.REDIS_URL = configuration.redisUrl;
  process.env.JWT_SECRET = configuration.jwtSecret;
  process.env.DATABASE_ENCRYPTION_KEY = configuration.encryptionKey;
  process.env.PORT = String(configuration.port);
  process.env.CORS_ORIGIN = railway ? configuration.corsOrigins.join(',') : getLocalCorsOrigins().join(',');
  process.env.RESTAURANT_PANEL_URL = configuration.restaurantPanelUrl;
  process.env.DRIVER_APP_URL = configuration.driverAppUrl;
  process.env.CUSTOMER_WEB_URL = configuration.customerWebUrl;
  process.env.WEBAPP_URL = process.env.CUSTOMER_WEB_URL;
  if (railway) {
    process.env.NODE_ENV = 'production';
    process.env.WINGSLAB_CONFIGURED = 'yes';
    process.env.WINGSLAB_RUNTIME_AUTHORIZED = 'railway';
    process.env.WINGSLAB_NETWORK_ATTESTED = 'no';
    process.env.WINGSLAB_DELIVERY_QR_ORIGIN = configuration.deliveryQrOrigin;
    process.env.WINGSLAB_FIREBASE_AUTH_PROJECT_ID = configuration.firebaseAuth?.projectId || '';
    process.env.WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL = configuration.firebaseAuth?.clientEmail || '';
    process.env.WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY = configuration.firebaseAuth?.privateKey || '';
    process.env.WINGSLAB_STORAGE_PROVIDER = configuration.storageProvider;
    process.env.DATABASE_ENCRYPTION_KEYS = process.env.WINGSLAB_DATABASE_ENCRYPTION_KEYS || '';
    process.env.SMS_360NRS_USER = process.env.WINGSLAB_SMS_360NRS_USER || '';
    process.env.SMS_360NRS_PASSWORD = process.env.WINGSLAB_SMS_360NRS_PASSWORD || '';
    process.env.SMS_360NRS_FROM = process.env.WINGSLAB_SMS_360NRS_FROM || 'SADEL';
    process.env.SMS_360NRS_HOST = process.env.WINGSLAB_SMS_360NRS_HOST || 'https://dashboard.360nrs.com';
    process.env.SMTP_HOST = process.env.WINGSLAB_SMTP_HOST || '';
    process.env.SMTP_PORT = process.env.WINGSLAB_SMTP_PORT || '587';
    process.env.SMTP_USER = process.env.WINGSLAB_SMTP_USER || '';
    process.env.SMTP_PASSWORD = process.env.WINGSLAB_SMTP_PASSWORD || '';
    process.env.SMTP_FROM = process.env.WINGSLAB_SMTP_FROM || 'SaDeL <no-reply@sadel.mx>';
    process.env.RESEND_API_KEY = process.env.WINGSLAB_RESEND_API_KEY || '';
    process.env.RESEND_FROM = process.env.WINGSLAB_RESEND_FROM || '';
    process.env.FIREBASE_PROJECT_ID = configuration.firebaseAuth?.projectId || '';
    process.env.FIREBASE_CLIENT_EMAIL = configuration.firebaseAuth?.clientEmail || '';
    process.env.FIREBASE_PRIVATE_KEY = configuration.firebaseAuth?.privateKey || '';

    const cloudinaryValues = [
      process.env.CLOUDINARY_CLOUD_NAME, process.env.CLOUDINARY_API_KEY, process.env.CLOUDINARY_API_SECRET,
    ];
    if (cloudinaryValues.some(Boolean) && !cloudinaryValues.every(Boolean)) {
      throw new Error('[WingsLab] Railway Cloudinary configuration must provide cloud name, API key and API secret together.');
    }
    process.env.CLOUDINARY_PUBLIC_FOLDER = process.env.CLOUDINARY_PUBLIC_FOLDER || 'wingslab/public';
    process.env.CLOUDINARY_PRIVATE_FOLDER = process.env.CLOUDINARY_PRIVATE_FOLDER || 'wingslab/private';

    const webPushRequested = process.env.WINGSLAB_WEB_PUSH_ENABLED === 'true';
    const webPushValues = [
      process.env.WINGSLAB_WEB_PUSH_PUBLIC_KEY,
      process.env.WINGSLAB_WEB_PUSH_PRIVATE_KEY,
      process.env.WINGSLAB_WEB_PUSH_CONTACT,
    ];
    if (webPushRequested && (webPushValues.some((value) => !value?.trim()) ||
        !/^mailto:.+@.+\..+$/.test(process.env.WINGSLAB_WEB_PUSH_CONTACT || ''))) {
      throw new Error('[WingsLab] Railway Web Push requires a complete VAPID key pair and mailto contact.');
    }
    if (webPushRequested && !isWebPushEnabled()) {
      throw new Error('[WingsLab] Railway Web Push opt-in is not authorized for this environment.');
    }
    if (!webPushRequested && webPushValues.some(Boolean)) {
      throw new Error('[WingsLab] Remove unused Railway Web Push credentials or explicitly enable Web Push.');
    }
    const externalEnabled = process.env.WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true';
    if (externalEnabled) {
      const smsValues = [process.env.SMS_360NRS_USER, process.env.SMS_360NRS_PASSWORD];
      if (smsValues.some(Boolean) && !smsValues.every(Boolean)) {
        throw new Error('[WingsLab] 360NRS requires both a username and password.');
      }
      const smtpValues = [process.env.SMTP_HOST, process.env.SMTP_USER, process.env.SMTP_PASSWORD];
      if (smtpValues.some(Boolean) && !smtpValues.every(Boolean)) {
        throw new Error('[WingsLab] SMTP requires host, user and password together.');
      }
      if (process.env.RESEND_API_KEY && !process.env.RESEND_FROM) {
        throw new Error('[WingsLab] Resend requires RESEND_FROM when enabled.');
      }
    } else if ([
      process.env.WINGSLAB_SMS_360NRS_USER, process.env.WINGSLAB_SMS_360NRS_PASSWORD,
      process.env.WINGSLAB_SMTP_HOST, process.env.WINGSLAB_SMTP_USER, process.env.WINGSLAB_SMTP_PASSWORD,
      process.env.WINGSLAB_RESEND_API_KEY,
    ].some(Boolean)) {
      throw new Error('[WingsLab] Remove unused messaging secrets or explicitly approve staging integrations.');
    }

    const mpToken = process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN?.trim() || '';
    const mpWebhook = process.env.WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET?.trim() || '';
    if (mpToken && mpWebhook) {
      process.env.WINGSLAB_CHECKOUT_SANDBOX_ROUTES = 'true';
      process.env.WINGSLAB_CHECKOUT_RESERVATION_SWEEP = 'true';
      process.env.WINGSLAB_CHECKOUT_SANDBOX_CHARGES = 'true';
    }
    if (process.env.WINGSLAB_DRIVER_DELIVERY_ENABLED === 'true') {
      process.env.WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED = '1';
      process.env.WINGSLAB_DRIVER_DELIVERY_API_ENABLED = '1';
      process.env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION = '1';
      process.env.WINGSLAB_QR_CLAIM_MIGRATION_ENABLED = '1';
    }
  } else {
    process.env.WINGSLAB_ENVIRONMENT = 'local';
  }
}

export function getBackendConfiguration(): BackendConfiguration {
  if (!configuration) throw new Error('[WingsLab] Runtime has not been explicitly initialized.');
  return configuration;
}

export function markServiceIdentityVerified(): void { identityVerified = true; }
export function localOtpSimulationAllowed(): boolean {
  return isHermeticTest() || (!!configuration && identityVerified && configuration.profile === 'container');
}
export function assertServiceIdentityVerified(): void {
  if (!isHermeticTest() && !identityVerified) throw new Error('[WingsLab] Service identities have not been verified.');
}

type EnvVar = {
  key: string;
  required: boolean;
  secret: boolean;
};

const REQUIRED_ENV_VARS: EnvVar[] = [
  { key: 'DATABASE_URL', required: true, secret: true },
  { key: 'JWT_SECRET', required: true, secret: true },
  // Clave dedicada para cifrar datos sensibles (cuentas bancarias). Separada de
  // JWT_SECRET para no reutilizar material entre firmas (HS256) y cifrado (AES-GCM).
  { key: 'DATABASE_ENCRYPTION_KEY', required: true, secret: true },
  // Claves históricas (comma-separated) que permiten descifrar datos cifrados
  // con una clave anterior durante una rotación. Nunca se usan para cifrar.
  { key: 'DATABASE_ENCRYPTION_KEYS', required: false, secret: true },
  { key: 'REDIS_URL', required: false, secret: false },
  { key: 'CORS_ORIGIN', required: false, secret: false },
  { key: 'VAPID_PUBLIC_KEY', required: false, secret: false },
  { key: 'VAPID_PRIVATE_KEY', required: false, secret: true },
  { key: 'RATE_LIMIT_MAX', required: false, secret: false },
  { key: 'RATE_LIMIT_WINDOW_MS', required: false, secret: false },
];

const PLACEHOLDER_SECRET_PATTERN =
  /your[_-\s]?(secret|database|key|password|token)|change[_-\s]?in[_-\s]?production|changeme|replace[_-\s]?me|sample[_-\s]?secret/i;

function isPlaceholderSecret(value: string): boolean {
  return PLACEHOLDER_SECRET_PATTERN.test(value);
}

export function validateEnvironment(): void {
  const missing: string[] = [];
  const insecure: string[] = [];

  for (const v of REQUIRED_ENV_VARS) {
    const value = process.env[v.key];
    if (v.required && !value) {
      missing.push(v.key);
    }
    if (v.secret && value && isPlaceholderSecret(value)) {
      insecure.push(v.key);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `FATAL: Missing required environment variables: ${missing.join(', ')}`
    );
  }

  if (insecure.length > 0) {
    throw new Error(
      `FATAL SECURITY ERROR: The following secrets still use placeholder values: ${insecure.join(', ')}. Update them before running in production.`
    );
  }
}

// Deliberately no import-time initialization. Only the approved entry point calls loadEnvironment().
