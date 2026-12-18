const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '../app/reparto');
const ticket = readFileSync(join(root, 'ver/[token]/DeliveryTicket.tsx'), 'utf8');
const hook = readFileSync(join(root, 'use-available-deliveries.ts'), 'utf8');

test('navigation preserves the available view and blocks leaving during a claim', () => {
  assert.match(ticket, /hidden=\{section !== 'disponibles'\}/);
  assert.match(ticket, /<AvailableDeliveries darkMode=\{darkMode\} controller=\{available\} \/>/);
  assert.match(ticket, /onBusyChange: setAvailableBusy/);
  assert.match(ticket, /aria-current=\{section === id \? 'page' : undefined\} disabled=\{availableBusy\}/);
  assert.match(hook, /onBusyChange\(true\)/);
  assert.match(hook, /finally \{[\s\S]*onBusyChange\(false\)/);
  assert.match(ticket, /onClaimed: \(id\) => \{ claimedToOpen\.current = id; setSection\('inicio'\); void accountController\.current\?\.refresh\(\); \}/);
  assert.match(ticket, /list\.some\(item => item\.token === id\)/);
});

test('available orders refresh on entering, returning to the app and periodically while visible', () => {
  assert.match(ticket, /enabled: accountMode && \(section === 'inicio' \|\| section === 'disponibles'\)/);
  assert.match(hook, /if \(!enabled\) return/);
  assert.match(hook, /void refresh\(true\)/);
  assert.match(hook, /setInterval\(refreshVisible, 5000\)/);
  assert.match(hook, /addEventListener\('visibilitychange', refreshVisible\)/);
  assert.match(hook, /clearInterval\(timer\)/);
});

test('navigation has safe area, real sections and shared theme preference', () => {
  const nav = ticket.slice(ticket.indexOf('<nav aria-label="Navegación de reparto"'), ticket.indexOf('</nav>', ticket.indexOf('<nav aria-label="Navegación de reparto"')));
  assert.match(nav, /safe-area-inset-bottom/);
  assert.match(nav, /accountMode \? \[\{ id: 'disponibles'/);
  assert.match(nav, /label: 'Pedidos'/);
  assert.match(nav, /label: 'Historial'/);
  assert.match(nav, /label: 'Cuenta'/);
  assert.match(ticket, /role="switch" aria-checked=\{darkMode\}/);
  assert.match(ticket, /<span className="flex-1">Modo oscuro<\/span>/);
  assert.match(ticket, /localStorage\.setItem\('wingslab\.theme', preference\)/);
  assert.match(ticket, /wingslab:theme/);
});

test('QR and detail return controls remain reachable', () => {
  assert.match(ticket, /onClick=\{openAddModal\}/);
  assert.match(ticket, /role="dialog" aria-modal="true" aria-labelledby="add-delivery-title"/);
  assert.match(ticket, /Volver a mis entregas/);
  assert.match(ticket, /setSelectedToken\(null\)/);
});
