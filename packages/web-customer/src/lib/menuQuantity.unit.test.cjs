const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const source = fs.readFileSync(path.join(__dirname, 'menuQuantity.ts'), 'utf8');
const mod = new Module('menuQuantity');
mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, 'menuQuantity.js');
const { menuProductQuantity } = mod.exports;

test('suma las variantes y pesos del mismo producto, sin incluir otros', () => {
  const state = { restaurantId: 'r', items: [
    { productId: 'p', quantity: 2, weightG: 100 },
    { productId: 'p', quantity: 3, weightG: 200 },
    { productId: 'other', quantity: 7 },
  ] };
  assert.equal(menuProductQuantity(state, true, 'r', 'p'), 5);
  assert.equal(menuProductQuantity(state, true, 'r', 'missing'), 0);
  assert.equal(menuProductQuantity({ ...state, items: [...state.items, { productId: 'other', quantity: 1 }] }, true, 'r', 'p'), 5);
});

test('oculta cantidades antes de hidratar y para otro restaurante', () => {
  const state = { restaurantId: 'r', items: [{ productId: 'p', quantity: 2 }] };
  assert.equal(menuProductQuantity(state, false, 'r', 'p'), 0);
  assert.equal(menuProductQuantity(state, true, 'other', 'p'), 0);
  assert.equal(menuProductQuantity({ restaurantId: null, items: [] }, true, 'r', 'p'), 0);
});
