// Explicit configuration only. Importing this module performs no IO or initialization.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { assertOrigin, assertDeploymentOrigin, browserOrigins } = require('../packages/shared/src/wingslab-policy.cjs');

function assertNoLegacyEnvFiles() {
  const directories = [root, path.join(root, 'packages/backend'),
    ...['restaurant', 'customer'].map(role => path.join(root, `packages/web-${role}`))];
  for (const dir of directories) {
    if (!fs.existsSync(dir)) continue;
    if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('[WingsLab] Linked configuration directory prohibited.');
    for (const name of fs.readdirSync(dir)) {
      if (!/^\.env(?:\.|$)/.test(name) || name.endsWith('.example')) continue;
      const file = path.join(dir, name);
      // lstat: even dangling links are detected; never read their targets.
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() || stat.isFile()) {
        throw new Error('[WingsLab] Legacy environment file/link present. Review locally before authorization.');
      }
    }
  }
}

function assertLocalAuthorization(env = process.env) {
  assertNoLegacyEnvFiles();
  if (Object.keys(env).some(key =>
    /^(FIREBASE_.*|GOOGLE_APPLICATION_CREDENTIALS|VAPID_.*|WHATSAPP_.*|SMS_.*|SMTP_.*|RESEND_.*|AWS_.*|CF_.*|PAYMENT_GATEWAY_.*|NEXT_PUBLIC_GOOGLE_MAPS_API_KEY)$/.test(key) && env[key])) {
    throw new Error('[WingsLab] External service configuration is prohibited in Phase 1. Use a clean environment.');
  }
  if (env.WINGSLAB_ENVIRONMENT !== 'local' || env.WINGSLAB_RUNTIME_AUTHORIZED !== 'reviewed-phase-2b' ||
      env.WINGSLAB_NETWORK_ATTESTED !== 'yes') {
    throw new Error('[WingsLab] Local execution is not authorized. See docs/AISLAMIENTO_WINGSLAB.md.');
  }
  if (env.WINGSLAB_PROFILE !== 'container') throw new Error('[WingsLab] Host execution is not authorized; use the isolated runtime.');
}

function frontendConfig(role) {
  assertNoLegacyEnvFiles();
  const remote = process.env.WINGSLAB_DEPLOYMENT_TARGET === 'amplify';
  if (process.env.WINGSLAB_CONFIGURED !== 'yes') throw new Error('[WingsLab] Use the explicit WingsLab launcher or the approved Amplify build script.');
  const origin = remote ? assertDeploymentOrigin : assertOrigin;
  const api = origin(process.env.NEXT_PUBLIC_API_URL, 'backend');
  const internalApi = remote
    ? api
    : assertOrigin(process.env.WINGSLAB_INTERNAL_API_URL, 'internalApi', 'container');
  const socket = remote
    ? assertDeploymentOrigin(process.env.NEXT_PUBLIC_SOCKET_URL, 'backend', true)
    : assertOrigin(process.env.NEXT_PUBLIC_SOCKET_URL, 'backend');
  const customer = origin(process.env.NEXT_PUBLIC_CUSTOMER_URL, 'customer');
  const site = origin(process.env.NEXT_PUBLIC_SITE_URL, role);
  // Origen de la PWA de reparto. En producción se sirve desde el host del API
  // para aislarla de la PWA del comensal (scope `/`); puede sobrescribirse con
  // NEXT_PUBLIC_DRIVER_URL cuando exista un hosting dedicado.
  const driver = remote
    ? (process.env.NEXT_PUBLIC_DRIVER_URL
      ? assertDeploymentOrigin(process.env.NEXT_PUBLIC_DRIVER_URL, 'driver')
      : api)
    : (process.env.NEXT_PUBLIC_DRIVER_URL
      ? assertOrigin(process.env.NEXT_PUBLIC_DRIVER_URL, 'driver')
      : assertOrigin(browserOrigins.driver, 'driver'));
  return {
    // Build autocontenido: el runtime copia solo lo que Next tracedó en vez
    // del node_modules completo (1,1 GB en el contexto de build).
    ...(remote ? {} : { output: 'standalone' }),
    env: {
      NEXT_PUBLIC_API_URL: api, NEXT_PUBLIC_SOCKET_URL: socket,
       NEXT_PUBLIC_CUSTOMER_URL: customer, NEXT_PUBLIC_SITE_URL: site,
       NEXT_PUBLIC_DRIVER_URL: driver,
       NEXT_PUBLIC_WINGSLAB_ROLE: role,
       NEXT_PUBLIC_WINGSLAB_ENVIRONMENT: remote
         ? (process.env.WINGSLAB_ENVIRONMENT === 'staging' ? 'staging' : 'production')
         : 'local',
       NEXT_PUBLIC_WINGSLAB_EXTERNAL_SERVICES_ENABLED: remote &&
         process.env.WINGSLAB_ENVIRONMENT === 'staging' &&
         process.env.WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true' &&
         process.env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM === 'staging'
         ? 'true'
         : 'false',
       NEXT_PUBLIC_MP_PUBLIC_KEY: process.env.NEXT_PUBLIC_MP_PUBLIC_KEY || '',
      NEXT_PUBLIC_WINGSLAB_MP_SANDBOX: process.env.NEXT_PUBLIC_WINGSLAB_MP_SANDBOX === 'true' ? 'true' : 'false',
    },
    async rewrites() { return [{ source: '/api/:path*', destination: `${internalApi}/:path*` }]; },
    async headers() {
      return [
        { source: '/:path*', headers: [{
          key: 'Content-Security-Policy',
          value: `default-src 'self'; connect-src 'self' ${api} ${socket.replace('http:', 'ws:')} https://res.cloudinary.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com https://www.googleapis.com https://www.google.com https://www.recaptcha.net https://maps.googleapis.com https://maps.gstatic.com https://*.googleapis.com${role === 'customer' ? ' https://www.gstatic.com https://api.mercadopago.com https://api-static.mercadopago.com https://api.mercadolibre.com https://sdk.mercadopago.com https://secure-fields.mercadopago.com https://secure-fields-stg.mercadopago.com data:' : ''}; img-src 'self' data: blob: ${api} https://res.cloudinary.com https://www.gstatic.com https://www.google.com https://maps.googleapis.com https://maps.gstatic.com https://*.googleapis.com https://*.gstatic.com${role === 'customer' ? ' https://http2.mlstatic.com https://secure-fields.mercadopago.com https://www.mercadolibre.com https://www.mercadolivre.com' : ''}; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''} https://www.gstatic.com https://www.google.com https://www.recaptcha.net https://apis.google.com https://maps.googleapis.com https://maps.gstatic.com${role === 'customer' ? ' https://sdk.mercadopago.com https://www.mercadopago.com/v2/security.js' : ''}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; media-src 'self' blob:; worker-src 'self' blob:; frame-src https://www.google.com https://www.recaptcha.net https://maps.google.com https://*.firebaseapp.com https://*.web.app${role === 'customer' ? ' https://mercadopago.com https://www.mercadopago.com https://www.mercadopago.com.mx https://*.mercadopago.com https://secure-fields.mercadopago.com https://secure-fields-stg.mercadopago.com' : ''}; object-src 'none'; base-uri 'self'; form-action 'self'`,
         }] },
        // El service worker nunca debe quedar retenido en la caché de un CDN:
        // de lo contrario una actualización puede tardar hasta una hora.
        { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }] },
        // El shell de la app debe revalidarse siempre para no quedar atrapado
        // en una versión anterior después de un despliegue.
        ...(role === 'customer'
          ? [
            { source: '/reparto', headers: [{ key: 'Cache-Control', value: 'private, no-cache, no-store, max-age=0, must-revalidate' }] },
            { source: '/reparto/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-cache, no-store, max-age=0, must-revalidate' }] },
          ]
          : [
            { source: '/', headers: [{ key: 'Cache-Control', value: 'private, no-cache, no-store, max-age=0, must-revalidate' }] },
          ]),
        // Los sonidos llevan versión en el nombre: se pueden cachear para siempre.
        { source: '/sounds/:path*', headers: [{
          key: 'Cache-Control',
          value: 'public, max-age=31536000, immutable',
        }] },
      ];
    },
  };
}

function denyOperation() {
  throw new Error('[WingsLab] Administration, migrations, publication and external integrations are blocked in Phase 1. Resource identity and operation-specific authorization must be implemented and reviewed first.');
}

const ALLOWED_CONFIG_PATHS = [
  path.join(root, 'config/wingslab.local.json'),        // container profile (runtime)
  path.join(root, 'config/wingslab.local.host.json'),  // host profile (local tooling)
];

function readLocalConfiguration(file = ALLOWED_CONFIG_PATHS[0]) {
  const resolved = path.resolve(file);
  if (!ALLOWED_CONFIG_PATHS.includes(resolved)) throw new Error('[WingsLab] Unapproved configuration path.');
  for (const part of [path.join(root, 'config'), resolved]) {
    if (fs.lstatSync(part).isSymbolicLink()) throw new Error('[WingsLab] Configuration links are prohibited.');
  }
  if (!fs.lstatSync(resolved).isFile()) throw new Error('[WingsLab] Configuration must be regular.');
  if (!fs.realpathSync(resolved).startsWith(root + path.sep)) throw new Error('[WingsLab] Configuration outside workspace.');
  try { return JSON.parse(fs.readFileSync(resolved, 'utf8')); } catch {
    throw new Error('[WingsLab] Invalid local JSON configuration (content withheld).');
  }
}

function processEnvironment(config, role, action, options = {}) {
  if (config.version !== 1 || !['host', 'container'].includes(config.profile)) throw new Error('[WingsLab] Invalid configuration version/profile.');
  if (action === 'build' ? config.authorization?.build !== true :
    (config.authorization?.runtime !== true || config.authorization?.networkVerified !== true)) {
    throw new Error('[WingsLab] This operation has not been authorized.');
  }
  if (!['backend', 'restaurant', 'customer'].includes(role)) throw new Error('[WingsLab] Unknown process.');
  if (config.role && config.role !== role) throw new Error('[WingsLab] Configuration is authorized for a different role.');
  const lab = options.driverDeliveryLab;
  if (lab !== undefined && (!['reviewed-synthetic-lab', 'local-writers-controlled'].includes(lab) || role !== 'backend' ||
      config.profile !== 'container' || action !== 'start')) {
    throw new Error('[WingsLab] Invalid synthetic driver-delivery lab authorization.');
  }
  // Closed allowlist. Never spread process.env or arbitrary config properties.
  const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8',
    NEXT_TELEMETRY_DISABLED: '1', CHECKPOINT_DISABLE: '1',
    WINGSLAB_INTERNAL_API_URL: assertOrigin('http://172.30.240.21:3101', 'internalApi', 'container'),
    NODE_ENV: 'production', // Optimization mode, never resource identity/authorization.
    WINGSLAB_CONFIGURED: 'yes', WINGSLAB_ENVIRONMENT: 'local', WINGSLAB_PROFILE: config.profile,
    WINGSLAB_RUNTIME_AUTHORIZED: action === 'build' ? '' : 'reviewed-phase-2b',
    WINGSLAB_NETWORK_ATTESTED: config.authorization.networkVerified ? 'yes' : '',
    NEXT_PUBLIC_API_URL: assertOrigin(config.origins?.backend, 'backend'),
    NEXT_PUBLIC_SOCKET_URL: assertOrigin(config.origins?.backend, 'backend'),
    NEXT_PUBLIC_CUSTOMER_URL: assertOrigin(config.origins?.customer, 'customer'),
    NEXT_PUBLIC_SITE_URL: assertOrigin(config.origins?.[role], role), NEXT_PUBLIC_WINGSLAB_ROLE: role,
  };
  if (role === 'backend') {
    // Explicit synthetic-lab opt-in. It is the only path that emits the QR
    // flags, and the backend still requires its independent interlock, the
    // local container identity and the per-request migration ledger.
    if (lab !== undefined) {
      Object.assign(env, {
        WINGSLAB_DRIVER_DELIVERY_LAB: '1',
        WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1',
        WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1',
        WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1',
      });
    }
    // Explicit operator declaration, not an isolation or writer check.
    if (lab === 'local-writers-controlled') {
      Object.assign(env, {
        WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB: '1',
        WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB: '1',
        WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED: '1',
        WINGSLAB_RELEASE_LOCAL_PRODUCTION_MODE: '1',
      });
    }
    Object.assign(env, {
      WINGSLAB_INSTANCE_ID: config.instanceId || '', WINGSLAB_DATABASE_URL: config.backend?.databaseUrl || '',
      WINGSLAB_REDIS_URL: config.backend?.redisUrl || '', WINGSLAB_JWT_SECRET: config.backend?.jwtSecret || '',
      WINGSLAB_DATABASE_ENCRYPTION_KEY: config.backend?.encryptionKey || '',
      WINGSLAB_REFRESH_RECOVERY_KEY: config.backend?.refreshRecoveryKey || '',
      WINGSLAB_STORAGE_PROVIDER: config.backend?.storageProvider === 'memory' ? 'memory' : 'cloudinary',
    });
    // Cloudinary solo se injecta desde la configuración explícita, nunca desde el entorno heredado.
    const cloudinary = config.backend?.cloudinary || {};
    for (const [field, name] of [
      ['cloudName', 'CLOUDINARY_CLOUD_NAME'],
      ['apiKey', 'CLOUDINARY_API_KEY'],
      ['apiSecret', 'CLOUDINARY_API_SECRET'],
      ['publicFolder', 'CLOUDINARY_PUBLIC_FOLDER'],
      ['privateFolder', 'CLOUDINARY_PRIVATE_FOLDER'],
    ]) {
      if (typeof cloudinary[field] === 'string' && cloudinary[field].trim()) {
        env[name] = cloudinary[field].trim();
      }
    }
    // Separate Firebase Admin credential for SMS-token verification; do not
    // inherit ambient FIREBASE_* or Google service-account variables.
    const firebaseAuth = config.backend?.firebaseAuth || {};
    for (const [field, name] of [
      ['projectId', 'WINGSLAB_FIREBASE_AUTH_PROJECT_ID'],
      ['clientEmail', 'WINGSLAB_FIREBASE_AUTH_CLIENT_EMAIL'],
      ['privateKey', 'WINGSLAB_FIREBASE_AUTH_PRIVATE_KEY'],
    ]) {
      if (typeof firebaseAuth[field] === 'string' && firebaseAuth[field].trim()) {
        env[name] = firebaseAuth[field].trim();
      }
    }
    // Web Push is the only external capability explicitly opt-in for local
    // PWA/browser delivery. It remains isolated from Firebase, WhatsApp, SMS,
    // email and every other provider.
    const webPush = config.backend?.webPush || {};
    if (webPush.enabled === true) {
      const publicKey = typeof webPush.publicKey === 'string' ? webPush.publicKey.trim() : '';
      const privateKey = typeof webPush.privateKey === 'string' ? webPush.privateKey.trim() : '';
      const contact = typeof webPush.contact === 'string' ? webPush.contact.trim() : '';
      if (!publicKey || !privateKey || !/^mailto:.+@.+\..+$/.test(contact)) {
        throw new Error('[WingsLab] Web Push requires its own VAPID key pair and mailto contact in local config.');
      }
      if (action === 'start') {
        Object.assign(env, {
          WINGSLAB_WEB_PUSH_ENABLED: 'true',
          WINGSLAB_WEB_PUSH_RETRY_JOB_ENABLED: webPush.retryJobEnabled === true ? 'true' : 'false',
          WINGSLAB_WEB_PUSH_PUBLIC_KEY: publicKey,
          WINGSLAB_WEB_PUSH_PRIVATE_KEY: privateKey,
          WINGSLAB_WEB_PUSH_CONTACT: contact,
        });
      }
    }
    // Mercado Pago sandbox is opt-in per environment. Credentials come only
    // from the explicit local JSON configuration, never from the ambient env.
    const mercadoPago = config.mercadoPago || {};
    if (mercadoPago.sandbox === true) {
      const token = typeof mercadoPago.accessToken === 'string' ? mercadoPago.accessToken.trim() : '';
      const webhookSecret = typeof mercadoPago.webhookSecret === 'string' ? mercadoPago.webhookSecret.trim() : '';
      // APP_USR credentials are accepted here only as candidates: backend
      // startup independently verifies the account is a Mercado Pago test user.
      const publicKey = typeof mercadoPago.publicKey === 'string' ? mercadoPago.publicKey.trim() : '';
      if (/^(TEST-|APP_USR-)/.test(token) && webhookSecret) {
        Object.assign(env, {
          WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: token,
          WINGSLAB_MP_SANDBOX_WEBHOOK_SECRET: webhookSecret,
          WINGSLAB_MP_SANDBOX_PLATFORM_ID: typeof mercadoPago.platformId === 'string' ? mercadoPago.platformId.trim() : '',
          WINGSLAB_MP_PUBLIC_KEY: /^(TEST-|APP_USR-)/.test(publicKey) ? publicKey : '',
          WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
          WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
          // The explicit test-credential config block is the sole authorization
          // source for card charges; never inherit this from the host environment.
          WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'true',
        });
      }
    }
  }
  if (role === 'customer') {
    const mercadoPago = config.mercadoPago || {};
    if (mercadoPago.sandbox === true) {
      const publicKey = typeof mercadoPago.publicKey === 'string' ? mercadoPago.publicKey.trim() : '';
      if (/^(TEST-|APP_USR-)/.test(publicKey)) {
        env.NEXT_PUBLIC_MP_PUBLIC_KEY = publicKey;
        env.NEXT_PUBLIC_WINGSLAB_MP_SANDBOX = 'true';
      } else {
        env.NEXT_PUBLIC_MP_PUBLIC_KEY = '';
        env.NEXT_PUBLIC_WINGSLAB_MP_SANDBOX = 'false';
      }
    }
    const firebase = config.firebase || {};
    for (const [field, name] of [
      ['apiKey', 'WINGSLAB_FIREBASE_WEB_API_KEY'],
      ['authDomain', 'WINGSLAB_FIREBASE_WEB_AUTH_DOMAIN'],
      ['projectId', 'WINGSLAB_FIREBASE_WEB_PROJECT_ID'],
      ['appId', 'WINGSLAB_FIREBASE_WEB_APP_ID'],
    ]) {
      env[name] = typeof firebase[field] === 'string' ? firebase[field].trim() : '';
    }
    const phoneAuthTest = firebase.phoneAuthTest || {};
    if (action === 'start' && phoneAuthTest.enabled === true) {
      const testPhoneNumber = typeof phoneAuthTest.phoneNumber === 'string'
        ? phoneAuthTest.phoneNumber.trim()
        : '';
      if (config.profile !== 'container' || !/^\+52\d{10}$/.test(testPhoneNumber)) {
        throw new Error('[WingsLab] Local Firebase phone test mode requires one explicit Mexican test number.');
      }
      env.WINGSLAB_FIREBASE_PHONE_AUTH_TEST_MODE = 'true';
      env.WINGSLAB_FIREBASE_TEST_PHONE_NUMBER = testPhoneNumber;
    }
  }
  if (role === 'customer' || role === 'restaurant') {
    const maps = config.googleMaps || {};
    const apiKey = typeof maps.apiKey === 'string' ? maps.apiKey.trim() : '';
    if (maps.enabled === true && !apiKey) {
      throw new Error('[WingsLab] Google Maps cannot be enabled without an API key in local role configuration.');
    }
    env.WINGSLAB_GOOGLE_MAPS_ENABLED = maps.enabled === true && apiKey ? 'true' : 'false';
    if (env.WINGSLAB_GOOGLE_MAPS_ENABLED === 'true') env.WINGSLAB_GOOGLE_MAPS_API_KEY = apiKey;
  }
  return env;
}

module.exports = { assertNoLegacyEnvFiles, assertLocalAuthorization, frontendConfig, denyOperation,
  readLocalConfiguration, processEnvironment, browserOrigins };
