const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { frontendConfig } = require('../config/wingslab.cjs');

const keys = [
  'NODE_ENV',
  'WINGSLAB_DEPLOYMENT_TARGET',
  'WINGSLAB_CONFIGURED',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_SOCKET_URL',
  'NEXT_PUBLIC_CUSTOMER_URL',
  'NEXT_PUBLIC_SITE_URL',
];
const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));

function withFrontendEnvironment(nodeEnv, run) {
  Object.assign(process.env, {
    NODE_ENV: nodeEnv,
    WINGSLAB_DEPLOYMENT_TARGET: 'amplify',
    WINGSLAB_CONFIGURED: 'yes',
    NEXT_PUBLIC_API_URL: 'https://api.example.test',
    NEXT_PUBLIC_SOCKET_URL: 'wss://api.example.test',
    NEXT_PUBLIC_CUSTOMER_URL: 'https://customer.example.test',
    NEXT_PUBLIC_SITE_URL: 'https://customer.example.test',
  });
  try {
    return run();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

after(() => {
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

test('production frontend CSP omits unsafe-eval while development keeps Next dev compatibility', async () => {
  const production = await withFrontendEnvironment('production', () => frontendConfig('customer').headers());
  const development = await withFrontendEnvironment('development', () => frontendConfig('customer').headers());
  const productionPolicy = production.find(entry => entry.source === '/:path*').headers
    .find(header => header.key === 'Content-Security-Policy').value;
  const developmentPolicy = development.find(entry => entry.source === '/:path*').headers
    .find(header => header.key === 'Content-Security-Policy').value;

  assert.doesNotMatch(productionPolicy, /'unsafe-eval'/);
  assert.match(productionPolicy, /script-src 'self' 'unsafe-inline'/);
  assert.match(developmentPolicy, /'unsafe-eval'/);
});

test('customer CSP always allows the Mercado Pago card SDK, device script and challenge frames', async () => {
  const customer = await withFrontendEnvironment('production', () => frontendConfig('customer').headers());
  const restaurant = await withFrontendEnvironment('production', () => frontendConfig('restaurant').headers());
  const customerPolicy = customer.find(entry => entry.source === '/:path*').headers
    .find(header => header.key === 'Content-Security-Policy').value;
  const restaurantPolicy = restaurant.find(entry => entry.source === '/:path*').headers
    .find(header => header.key === 'Content-Security-Policy').value;

  assert.match(customerPolicy, /script-src[^;]*https:\/\/www\.mercadopago\.com\/v2\/security\.js/);
  assert.match(customerPolicy, /frame-src[^;]*https:\/\/www\.mercadopago\.com\.mx/);
  assert.doesNotMatch(restaurantPolicy, /mercadopago\.com\/v2\/security\.js/);
});

test('service workers are never cached by CDN in either frontend', async () => {
  for (const role of ['customer', 'restaurant']) {
    const entries = await withFrontendEnvironment('production', () => frontendConfig(role).headers());
    const sw = entries.find(entry => entry.source === '/sw.js');
    assert.ok(sw, `${role} must define headers for /sw.js`);
    const cacheControl = sw.headers.find(header => header.key === 'Cache-Control');
    assert.equal(cacheControl?.value, 'no-cache, no-store, must-revalidate');
  }
});
