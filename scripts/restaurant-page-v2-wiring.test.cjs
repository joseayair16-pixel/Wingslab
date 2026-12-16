const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const source = readFileSync(join(__dirname, '../packages/web-restaurant/src/app/page.tsx'), 'utf8');

function effectContaining(marker) {
  const end = source.indexOf(marker);
  assert.notEqual(end, -1, `No se encontró ${marker}`);
  const start = source.lastIndexOf('  useEffect(() => {', end);
  assert.notEqual(start, -1);
  return source.slice(start, end);
}

test('el panel v2 está habilitado para prueba controlada y la carga inicial incluye v2', () => {
  assert.match(source, /const restaurantSessionV2PanelReady = true;/);
  const effect = effectContaining('void loadDashboard();');
  assert.doesNotMatch(effect, /if\s*\(\s*v2\s*\)\s*return/);
  assert.match(effect, /if\s*\(!token\s*\|\|\s*sessionUser\?\.role !== 'RESTAURANT'\)/);
});

test('v2 usa el login real del panel y mantiene push bloqueado', () => {
  assert.doesNotMatch(source, /<h1>Inicio de sesión de restaurante<\/h1>/);
  assert.match(source, /return <LegacyHome v2Login=/);
  assert.match(source, /if \(v2Login\) \{/);
  assert.match(source, /const restaurantSessionV2PushReady = false;/);
  assert.match(source, /if \(v2 && !restaurantSessionV2PushReady\) return \{ ok: false, reason: 'BLOCKED' \};/);
});

test('el efecto de socket legacy no toca socket ni sesión legacy en v2', () => {
  const effect = effectContaining("const getSocketToken = () => readStoredSession(storageKey).token");
  assert.match(effect, /useEffect\(\(\) => \{\s*if \(v2\) return;/);
  assert.ok(effect.indexOf('if (v2) return;') < effect.indexOf('socketRef.current'));
});

test('los flujos QR comprueban la familia entre pasos y antes de efectos', () => {
  const start = source.indexOf('const OrdersSection = memo(');
  assert.notEqual(start, -1);
  const qr = source.slice(start);
  const first = qr.indexOf('let response = await restaurantAuthenticatedRequest');
  const renew = qr.indexOf("if (!window.confirm('El QR venció.", first);
  const renewalRequest = qr.indexOf('const renewal = await restaurantAuthenticatedRequest', renew);
  const second = qr.indexOf('const response = await restaurantAuthenticatedRequest', renewalRequest);
  assert.ok(first >= 0 && renew > first && renewalRequest > renew && second > renewalRequest);
  assert.match(qr.slice(first, renew), /if \(!isSessionCurrent\(\)\) return;/);
  assert.match(qr.slice(renew, renewalRequest), /if \(!isSessionCurrent\(\)\) return;/);
  assert.match(qr.slice(renewalRequest, second), /const res = await response\.json\(\);\s*if \(!isSessionCurrent\(\)\) return;/);
  assert.match(qr.slice(second), /const res = await response\.json\(\);\s*if \(!isSessionCurrent\(\)\) return;/);
  assert.match(qr.slice(0, first), /const isSessionCurrent = captureSessionGuard\(\);/);
});
