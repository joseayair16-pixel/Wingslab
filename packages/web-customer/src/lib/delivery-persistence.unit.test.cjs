const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, '../app/reparto/ver/[token]/DeliveryTicket.tsx'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

test('initial load keeps old active and failed or expired tickets', () => {
  const load = section('const loadAndSyncTicket', '// Sincronización entre pestañas');
  assert.doesNotMatch(load, /scannedAt\s*[<>]|MAX_ACTIVE_AGE|currentList\s*=\s*currentList\.filter/);
  assert.match(load, /No se pudieron leer las entregas guardadas/);
  assert.match(load, /setVerifiedTokens\(prev => prev\.filter/);
  assert.doesNotMatch(source, /dedupeByOrderReference/);
});

test('background failures do not remove or persist a filtered list', () => {
  const sync = section('// Una respuesta fallida', '// Polling del repartidor');
  assert.doesNotMatch(sync, /prev\.filter\(item|MAX_ACTIVE_AGE|console\.error/);
  assert.match(sync, /response\.ok && data\?\.success && data\.data/);
  assert.match(sync, /saved\.map/);
  assert.match(sync, /setVerifiedTokens\(prev => prev\.filter/);
  assert.match(sync, /accountMode/);
});

test('unverified or offline data is identified and invalid storage is not replaced', () => {
  assert.match(source, /addEventListener\('offline', offline\)/);
  assert.match(source, /Hay entregas guardadas cuyo estado no se pudo verificar/);
  const add = section('const addTokenToRoute', '// Agregar desde el campo');
  assert.match(add, /No se pudieron leer las entregas guardadas[\s\S]*?return;/);
  assert.doesNotMatch(source, /console\.error\([^\n]*token/i);
});
