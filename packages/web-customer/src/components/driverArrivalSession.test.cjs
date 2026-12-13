const assert = require('node:assert/strict');
const test = require('node:test');
const { isArrivalSessionCurrent } = require('./driverArrivalSession.ts');

const expected = { token: 'old', userId: 'customer-a', sessionId: 'session-a' };
const session = (token, id = 'customer-a') => ({ token, user: { id } });

test('resultados HTTP solo pertenecen al token, usuario y sesión originales', () => {
  assert.equal(isArrivalSessionCurrent(session('old'), 'session-a', expected), true);
  assert.equal(isArrivalSessionCurrent(session('new'), 'session-a', expected), false);
  assert.equal(isArrivalSessionCurrent(session('old', 'customer-b'), 'session-a', expected), false);
  assert.equal(isArrivalSessionCurrent(session('old'), 'session-b', expected), false);
  assert.equal(isArrivalSessionCurrent({}, 'session-a', expected), false);
});

test('el socket admite rotación únicamente dentro de la misma sesión identificada', () => {
  assert.equal(isArrivalSessionCurrent(session('new'), 'session-a', expected, true), true);
  assert.equal(isArrivalSessionCurrent(session('new'), 'session-b', expected, true), false);
  assert.equal(isArrivalSessionCurrent(session('new', 'customer-b'), 'session-a', expected, true), false);
  const legacy = { ...expected, sessionId: null };
  assert.equal(isArrivalSessionCurrent(session('old'), null, legacy, true), true);
  assert.equal(isArrivalSessionCurrent(session('new'), null, legacy, true), false);
});
