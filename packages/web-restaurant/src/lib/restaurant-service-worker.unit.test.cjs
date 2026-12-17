const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '../../public');
const source = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');

function precacheUrls() {
  const match = source.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  assert.ok(match, 'PRECACHE_URLS must be declared');
  return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
}

test('restaurant worker only precaches files that exist in public', () => {
  const missing = precacheUrls().filter((url) => {
    if (url === '/' || url.includes('?')) return false;
    return !fs.existsSync(path.join(PUBLIC, url));
  });

  assert.deepEqual(missing, [], `missing precache files: ${missing.join(', ')}`);
});

test('restaurant push updates legacy images and preserves custom images and order data', async () => {
  for (const [icon, badge, expectedIcon, expectedBadge] of [
    [undefined, undefined, '/wingslab-oficial-192.png', '/wingslab-oficial-192.png'],
    ['/app-icon-192.png', '/badge.png', '/wingslab-oficial-192.png', '/wingslab-oficial-192.png'],
    ['https://example.com/custom.png', '/custom.png', 'https://example.com/custom.png', '/custom.png'],
  ]) {
    const handlers = {};
    let shown;
    const self = {
      location: { origin: 'https://restaurant.example' },
      addEventListener(name, handler) { handlers[name] = handler; },
      registration: { async showNotification(title, options) { shown = { title, options }; } },
    };
    vm.runInNewContext(source, { self, URL });
    let completed;
    handlers.push({ data: { json: () => ({ icon, badge, data: { orderId: '123' } }) }, waitUntil: (p) => { completed = p; } });
    await completed;
    assert.equal(shown.options.icon, expectedIcon);
    assert.equal(shown.options.badge, expectedBadge);
    assert.equal(shown.options.data.orderId, '123');
  }
});
