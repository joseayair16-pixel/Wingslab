const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

function setup() {
  const source = fs.readFileSync(path.join(__dirname, 'googleMaps.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = new Module('googleMaps');
  mod._compile(compiled, 'googleMaps.js');
  let script = null;
  let appended = 0;
  global.window = { setTimeout, clearTimeout };
  global.document = {
    querySelector: () => script,
    createElement: () => ({ dataset: {}, remove() { if (script === this) script = null; } }),
    head: { appendChild(value) { script = value; appended++; } },
  };
  return {
    maps: mod.exports,
    setScript(value) { script = value; },
    getScript() { return script; },
    appended: () => appended,
  };
}

test('rechecks for a layout script after asynchronous config fetch', async () => {
  const env = setup();
  const originalFetch = global.fetch;
  let resolveFetch;
  global.fetch = () => new Promise((resolve) => { resolveFetch = resolve; });
  try {
    const loading = env.maps.ensureGoogleMapsScript();
    env.setScript({});
    resolveFetch({ ok: true, json: async () => ({ enabled: true, apiKey: 'fake' }) });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(env.appended(), 0);
    window.google = { maps: { Map: function Map() {} } };
    assert.equal(await loading, window.google);
    assert.equal(env.appended(), 0);
  } finally {
    global.fetch = originalFetch;
    delete global.window;
    delete global.document;
  }
});

test('failure restores callbacks and allows a clean retry', async () => {
  const env = setup();
  const previous = () => {};
  window.__onSadelMapsLoaded = previous;
  try {
    const first = env.maps.ensureGoogleMapsScript('fake');
    const firstScript = env.getScript();
    firstScript.onerror();
    assert.equal(await first, null);
    assert.equal(window.__onSadelMapsLoaded, previous);
    assert.equal(window.gm_authfailure, undefined);
    const second = env.maps.ensureGoogleMapsScript('fake');
    assert.notEqual(env.getScript(), firstScript);
    window.google = { maps: { Map: function Map() {} } };
    window.__onSadelMapsLoaded();
    assert.equal(await second, window.google);
    assert.equal(window.__onSadelMapsLoaded, previous);
    assert.equal(window.gm_authfailure, undefined);
  } finally {
    delete global.window;
    delete global.document;
  }
});

test('waits for the Map constructor after the Google callback', async () => {
  const env = setup();
  try {
    const loading = env.maps.ensureGoogleMapsScript('fake');
    window.google = { maps: {} };
    window.__onSadelMapsLoaded();
    window.google.maps.Map = function Map() {};
    assert.equal(await loading, window.google);
  } finally {
    delete global.window;
    delete global.document;
  }
});
