const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const source = fs.readFileSync(path.join(__dirname, 'checkout-profile-storage.ts'), 'utf8');
const mod = new Module('checkout-profile-storage');
mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, 'checkout-profile-storage.js');
const { checkoutProfileKey, clearLegacyCheckoutProfile, readCheckoutProfile, writeCheckoutProfile } = mod.exports;

function storage() {
  const values = new Map();
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test('aisla cuentas y no guarda datos del visitante', () => {
  const s = storage();
  writeCheckoutProfile(s, 'A', { street: 'Casa A', notes: 'privado', storeNotes: 'tienda', promoCode: 'CUPON', reference: 'instrucción', specialInstructions: 'aparte' });
  assert.deepEqual(readCheckoutProfile(s, 'A'), { street: 'Casa A' });
  assert.deepEqual(readCheckoutProfile(s, 'B'), {});
  assert.deepEqual(readCheckoutProfile(s, null), {});
  writeCheckoutProfile(s, null, { street: 'Visitante' });
  assert.equal(s.values.size, 1);
  assert.notEqual(checkoutProfileKey('A.user.B'), checkoutProfileKey('A'));
});

test('elimina solo la clave antigua sin leerla ni migrarla', () => {
  const s = storage();
  s.setItem('sadel.customer.profile-address', '{"street":"Antigua"}');
  s.setItem('otra-clave', 'intacta');
  clearLegacyCheckoutProfile(s);
  assert.equal(s.getItem('sadel.customer.profile-address'), null);
  assert.equal(s.getItem('otra-clave'), 'intacta');
  assert.deepEqual(readCheckoutProfile(s, 'A'), {});
});

test('filtra datos inesperados al leer y tolera almacenamiento inválido o inaccesible', () => {
  const s = storage();
  s.setItem(checkoutProfileKey('A'), JSON.stringify({ street: 'A', notes: 'secreto', reference: 'instrucción', city: 123 }));
  assert.deepEqual(readCheckoutProfile(s, 'A'), { street: 'A' });
  s.setItem(checkoutProfileKey('A'), '{');
  assert.deepEqual(readCheckoutProfile(s, 'A'), {});
  const blocked = { getItem() { throw Error(); }, setItem() { throw Error(); }, removeItem() { throw Error(); } };
  assert.deepEqual(readCheckoutProfile(blocked, 'A'), {});
  assert.doesNotThrow(() => writeCheckoutProfile(blocked, 'A', {}));
  assert.doesNotThrow(() => clearLegacyCheckoutProfile(blocked));
});
