const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const reparto = join(__dirname, '../app/reparto');
const read = path => readFileSync(join(reparto, path), 'utf8');

test('account dashboard requires server verification and handles expiration and failures', () => {
  const page = read('page.tsx');
  assert.match(page, /readDriverSession\(localStorage\)/);
  assert.match(page, /ensureDriverSession\(localStorage, session\)/);
  assert.match(page, /getDriverProfile\(current\)/);
  assert.match(page, /error instanceof DriverAuthError && error\.status === 401/);
  assert.match(page, /state === 'ready'.*<DeliveryTicket accountMode \/>/);
  assert.match(page, /state === 'error'/);
});

test('account mode uses the shared dashboard and isolates stored legacy tickets and QR claims', () => {
  const ticket = read('ver/[token]/DeliveryTicket.tsx');
  const load = ticket.slice(ticket.indexOf('const loadAndSyncTicket'), ticket.indexOf('// Sincronización entre pestañas'));
  assert.ok(load.indexOf('if (accountMode)') < load.indexOf("localStorage.getItem('sadel_scanned_deliveries')"));
  assert.match(ticket, /typeof window === 'undefined' \|\| accountMode/);
  const add = ticket.slice(ticket.indexOf('const addTokenToRoute'), ticket.indexOf('// Agregar desde el campo de texto'));
  assert.ok(add.indexOf('if (accountMode)') < add.indexOf('await fetch('));
  assert.match(add, /accountController\.current\?\.claim\(rawToken\)/);
  assert.match(ticket, /accountController\.current\?\.sendLocation\(tokenToPost, \[lat, lng\]\)/);
});

test('legacy token page and scanner remain connected to the shared view', () => {
  const page = read('ver/[token]/page.tsx');
  const ticket = read('ver/[token]/DeliveryTicket.tsx');
  assert.match(page, /<DeliveryTicket token=\{token\} \/>/);
  assert.match(ticket, /import\('html5-qrcode'\)/);
  assert.match(ticket, /addTokenToRoute\(decodedToken, 'scanner'\)/);
  assert.match(read('acceso/page.tsx'), /router\.replace\('\/reparto'\)/);
});

test('session timers and delayed failures check for replacement before redirecting or clearing', () => {
  const page = read('page.tsx');
  const access = read('acceso/page.tsx');
  const available = read('use-available-deliveries.ts');
  assert.match(page, /window\.setTimeout\(\(\) => setAttempt/);
  assert.ok(page.indexOf('driverSessionReplaced(localStorage, expected)') < page.indexOf('clearDriverSession(localStorage)'));
  assert.match(access, /driverSessionReplaced\(localStorage, current\)/);
  assert.match(access, /logoutDriver\(localStorage, session\)/);
  assert.ok(available.indexOf('driverSessionReplaced(localStorage, session)') < available.indexOf("router.replace('/reparto/acceso')"));
});

test('account QR failures leave the camera running and offer explicit retry', () => {
  const ticket = read('ver/[token]/DeliveryTicket.tsx');
  const add = ticket.slice(ticket.indexOf('const addTokenToRoute'), ticket.indexOf('const cleanToken =', ticket.indexOf('const addTokenToRoute')));
  assert.ok(add.indexOf('await accountController.current?.claim(rawToken)') < add.indexOf('stopScanner()'));
  assert.match(add, /if \(claimed && version === addModalVersion\.current/);
  assert.match(ticket, /scanGate\.current\.begin\(\)/);
  assert.match(ticket, /scanGate\.current\.finish\(claimed\)/);
  assert.match(ticket, /Reintentar escaneo/);
});

test('account preparation remains active, shows waiting UI and never starts account GPS', () => {
  const ticket = read('ver/[token]/DeliveryTicket.tsx');
  const active = ticket.slice(ticket.indexOf('const getActiveOrdered'), ticket.indexOf('// Optimizar la ruta'));
  assert.match(active, /deliveries\.filter\(\(d\) => !d\.delivered\)/);
  assert.match(active, /reorderByTokens\(active, routeOrder\)/);
  const tracking = ticket.slice(ticket.indexOf('const activeTrackingTokens'), ticket.indexOf('useEffect(() => {', ticket.indexOf('const activeTrackingTokens')));
  assert.match(tracking, /driverAccountPhase\(d\.data\.status\) === 'transit'/);
  assert.match(ticket, /accountPhase === 'preparing' \? 'En preparación'/);
  assert.match(ticket, /accountPhase === 'preparing' \|\| accountPhase === 'waiting'/);
  const start = ticket.indexOf('{waitingOnKitchen && currentTicket && (');
  const end = ticket.indexOf('{currentDelivered && currentTicket && (', start);
  assert.ok(start >= 0 && end > start, 'el modal de espera debe existir antes del modal de entrega completada');
  const waiting = ticket.slice(start, end);
  assert.match(waiting, /Actualizar estado/);
  assert.match(waiting, /loadAndSyncTicket/);
  assert.doesNotMatch(waiting, /handleLlegue|handleDeliver|handleLlegueRestaurante/);
});

test('account PIN is kept on failure, cleared on success, cancellation and unauthorized', () => {
  const ticket = read('ver/[token]/DeliveryTicket.tsx');
  const deliver = ticket.slice(ticket.indexOf('const executeDeliver'), ticket.indexOf('// ── ESPERA SIN CONTACTO'));
  const account = deliver.slice(deliver.indexOf('if (accountMode)'), deliver.indexOf('\n    try {'));
  assert.match(account, /await accountController\.current\?\.act\(targetToken, command\)/);
  assert.doesNotMatch(account.slice(0, account.indexOf('await accountController')), /setPin\(''\)/);
  assert.match(account, /if \(confirmed\) \{\s*setPin\(''\)/);
  assert.match(account, /if \(confirmed\) \{[\s\S]*setSelectedToken\(null\)/);
  assert.match(ticket, /state\.status === 'unauthorized'\) setPin\(''\)/);
  const modal = ticket.slice(ticket.indexOf('{showConfirmModal &&'));
  assert.equal((modal.match(/setPin\(''\);\s*setShowConfirmModal\(false\)/g) || []).length, 2);
});
