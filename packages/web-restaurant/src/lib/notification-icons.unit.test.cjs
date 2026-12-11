const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const app of ['web-restaurant', 'web-customer']) {
  test(`${app} uses the official icon for default and legacy notification images`, () => {
    const source = fs.readFileSync(path.join(__dirname, '../../..', app, 'public/sw.js'), 'utf8');
    const context = {
      self: { location: { origin: 'https://wingslab.example' }, addEventListener() {} },
      URL,
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    for (const value of [undefined, '/wingslab-pwa-192.png', '/app-icon-192.png', '/badge.png']) {
      assert.equal(context.notificationImage(value), '/wingslab-oficial-192.png');
    }
    assert.equal(context.notificationImage('https://example.com/custom.png'), 'https://example.com/custom.png');
  });
}
