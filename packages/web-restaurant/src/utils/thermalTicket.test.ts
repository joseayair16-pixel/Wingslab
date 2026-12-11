import {
  buildPrinterTestTicket,
  buildThermalTicket,
  thermalSafeText,
  wrapThermalText,
} from './thermalTicket';

/* eslint-disable no-control-regex -- el test necesita reconocer los comandos ESC/POS. */
// Quita los comandos ESC/POS para poder analizar el texto visible.
function visible(ticket: string): string {
  return ticket
    .replace(/\x1dV\x42\x00/g, '')
    .replace(/\x1b@/g, '')
    .replace(/\x1b[aE!dt]./g, '');
}
/* eslint-enable no-control-regex */

const store = { name: 'WingsLab', address: 'Av. Juárez 123, Centro', phone: '4591153960' };

const order = {
  createdAt: '2026-12-11T15:40:00Z',
  fulfillmentType: 'PICKUP',
  paymentMethod: 'CARD',
  customer: { user: { name: 'Jose', lastName: 'Lopez', phone: '4591153960' } },
  items: [
    { quantity: 1, unitPrice: 80, product: { name: 'Papas Gajo' } },
    {
      quantity: 2,
      unitPrice: 30,
      product: { name: 'Té Frío' },
      options: [{ name: 'Sin hielo', price: 0 }],
      specialInstructions: 'Servir bien frío',
    },
  ],
  notes: 'Cliente frecuente',
  subtotal: 140,
  deliveryFee: 0,
  totalAmount: 140,
};

describe('comanda térmica ESC/POS', () => {
  it('incluye tienda, folio, cliente y productos', () => {
    const ticket = visible(buildThermalTicket(order, store, 5, { paperWidth: '80mm' }));
    expect(ticket).toContain('WINGSLAB');
    expect(ticket).toContain('Av. Juárez 123, Centro');
    expect(ticket).toContain('Tel: 4591153960');
    expect(ticket).toContain('PARA RECOGER');
    expect(ticket).toContain('#05');
    expect(ticket).toContain('CLIENTE: Jose Lopez');
    expect(ticket).toContain('PAGO: TARJETA');
    expect(ticket).toContain('2x Té Frío');
    expect(ticket).toContain('+ Sin hielo');
    expect(ticket).toContain('NOTA: Servir bien frío');
    expect(ticket).toContain('NOTAS: Cliente frecuente');
    expect(ticket).toContain('TOTAL');
    expect(ticket).toContain('$140.00');
  });

  it('respeta el ancho de 58 mm sin desbordar líneas', () => {
    const ticket = visible(buildThermalTicket(order, store, 5, { paperWidth: '58mm' }));
    const lines = ticket.split('\n').filter((line) => line.trim().length > 0);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(32);
  });

  it('respeta el ancho de 80 mm con 48 columnas', () => {
    const ticket = visible(buildThermalTicket(order, store, 5, { paperWidth: '80mm' }));
    const lines = ticket.split('\n').filter((line) => line.trim().length > 0);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(48);
  });

  it('calcula el precio de la línea con cantidad y precio unitario', () => {
    const ticket = visible(buildThermalTicket(order, store, 1, { paperWidth: '80mm' }));
    expect(ticket).toMatch(/2x Té Frío\s+\$60\.00/);
    expect(ticket).toMatch(/1x Papas Gajo\s+\$80\.00/);
  });

  it.each(['58mm', '80mm'] as const)('conserva nombres largos, peso y transferencia en %s', (paperWidth) => {
    const name = 'Alitas especiales con salsa extraordinariamenteextralarga y papas';
    const ticket = visible(buildThermalTicket({
      ...order,
      paymentMethod: 'TRANSFER',
      items: [{ quantity: 2, unitPrice: 25, weightG: 750, product: { name } }],
    }, store, 1, { paperWidth }));
    const product = ticket.split('PAGO: TRANSFERENCIA')[1].split('PIEZAS')[0];
    expect(product.replace(/[\s-]+/g, '')).toContain(`2x${name.replace(/\s/g, '')}(750g)`);
    expect(product).toContain('$50.00');
    expect(Math.max(...ticket.split('\n').map((line) => line.length))).toBeLessThanOrEqual(paperWidth === '58mm' ? 32 : 48);
  });

  it('omite pesos ausentes o inválidos', () => {
    const ticket = visible(buildThermalTicket({
      ...order, items: [{ quantity: 1, unitPrice: 10, weightG: -1, name: 'Papas' }],
    }, store));
    expect(ticket).not.toContain('(-1 g)');
  });

  it('incluye la dirección solo cuando el pedido es a domicilio', () => {
    const pickup = visible(buildThermalTicket(order, store, 1, { paperWidth: '80mm' }));
    expect(pickup).not.toContain('DIR:');
    const delivery = visible(buildThermalTicket({
      ...order,
      fulfillmentType: 'DELIVERY',
      address: { street: 'Calle 1', number: '25', apartment: '2', neighborhood: 'Centro', city: 'Morelia' },
    }, store, 1, { paperWidth: '80mm' }));
    expect(delivery).toContain('DOMICILIO');
    expect(delivery).toContain('DIR: Calle 1 25, Depto. 2, Centro, Morelia');
  });

  it('termina con avance de papel y corte', () => {
    const ticket = buildThermalTicket(order, store, 1);
    expect(ticket.endsWith('\x1dV\x42\x00')).toBe(true);
    expect(ticket.startsWith('\x1b@')).toBe(true);
  });

  it('no permite inyectar comandos desde los datos del cliente', () => {
    const ticket = visible(buildThermalTicket({
      ...order,
      notes: 'normal \x1b@ corte \x1dV\x00',
      customer: { user: { name: 'Ana \x1bE1', lastName: 'López' } },
    }, store, 1));
    expect(ticket).toContain('NOTAS: normal');
    expect(ticket).toContain('corte');
    expect(ticket).not.toContain('\x1b');
  });

  it('elimina emojis y símbolos que la térmica no puede imprimir', () => {
    expect(thermalSafeText('Alitas 🔥🔥 BBQ\u00a0✅')).toBe('Alitas BBQ');
  });

  it('parte palabras largas sin perder caracteres', () => {
    const lines = wrapThermalText('AAAAAAAAAABBBBBBBBBBCCCCCCCCCC', 10);
    expect(lines).toEqual(['AAAAAAAAAA', 'BBBBBBBBBB', 'CCCCCCCCCC']);
  });

  it('genera un ticket de prueba corto', () => {
    const ticket = visible(buildPrinterTestTicket(store, { paperWidth: '58mm' }));
    expect(ticket).toContain('PRUEBA OK');
    expect(ticket).toContain('WINGSLAB');
    expect(Math.max(...ticket.split('\n').map((line) => line.length))).toBeLessThanOrEqual(32);
  });
});
