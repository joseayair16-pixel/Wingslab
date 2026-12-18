const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '../../../..');
const publicDir = path.join(root, 'packages/web-customer/public');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('official browser and PWA icons exist at their declared sizes', async () => {
  for (const [name, size] of [
    ['wingslab-oficial-16.png', 16], ['wingslab-oficial-32.png', 32],
    ['wingslab-oficial-180.png', 180], ['wingslab-oficial-192.png', 192],
    ['wingslab-oficial-512.png', 512], ['wingslab-oficial-maskable-512.png', 512],
    ['app-icon-192.png', 192], ['app-icon-512.png', 512],
  ]) {
    const meta = await sharp(path.join(publicDir, name)).metadata();
    assert.equal(meta.width, size, name);
    assert.equal(meta.height, size, name);
    assert.equal(meta.format, 'png', name);
  }
  const apple = await sharp(path.join(publicDir, 'wingslab-oficial-180.png')).metadata();
  assert.equal(apple.hasAlpha, false);
  const manifest = read('packages/web-customer/src/app/manifest.ts');
  assert.match(manifest, /src: '\/app-icon-192\.png'/);
  assert.match(manifest, /src: '\/app-icon-512\.png'/);
  assert.match(manifest, /purpose: 'maskable'/);
  assert.doesNotMatch(manifest, /wingslab-oficial-|wingslab-pwa-/);
  assert.match(read('packages/web-customer/src/lib/driver-manifest.ts'), /src: '\/app-icon-512\.png'/);
  const restaurantManifest = JSON.parse(read('packages/web-restaurant/public/manifest.json'));
  assert.deepEqual(
    restaurantManifest.icons.map(icon => icon.src),
    ['/app-icon-192.png', '/app-icon-512.png', '/app-icon-512.png'],
  );
  assert.equal(restaurantManifest.theme_color, '#f6f6f4');
  const customerLayout = read('packages/web-customer/src/app/layout.tsx');
  assert.match(customerLayout, /app-icon-192\.png/);
  assert.match(customerLayout, /apple-touch-icon-180\.png/);
  assert.doesNotMatch(customerLayout, /wingslab-oficial-(?:16|32|180|192)\.png/);
  // Chrome solo detecta el manifiesto dentro de <head>; evitar streaming a <body>.
  assert.match(read('packages/web-customer/next.config.js'), /htmlLimitedBots:\s*\/\.\*\/,/);
});

test('Android customer adaptive icon resources have correct dimensions', async () => {
  const base = 'apps/customer-android/android/app/src/main/res';
  for (const [density, size] of Object.entries({ ldpi: 36, mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 })) {
    for (const [name, expected] of [
      ['ic_launcher.png', size], ['ic_launcher_round.png', size],
      ['ic_launcher_background.png', Math.round(size * 108 / 48)],
      ['ic_launcher_foreground.png', Math.round(size * 108 / 48)],
    ]) {
      const meta = await sharp(path.join(root, base, `mipmap-${density}`, name)).metadata();
      assert.equal(meta.width, expected, `${density}/${name}`);
      assert.equal(meta.height, expected, `${density}/${name}`);
    }
  }
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const xml = read(`${base}/mipmap-anydpi-v26/${name}`);
    assert.match(xml, /@mipmap\/ic_launcher_foreground/);
    assert.match(xml, /@mipmap\/ic_launcher_background/);
    assert.doesNotMatch(xml, /ic_launcher_monochrome/);
  }
});
