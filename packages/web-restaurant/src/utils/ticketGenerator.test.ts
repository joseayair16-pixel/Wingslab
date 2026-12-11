import { generateTicketHtml } from './ticketGenerator';

it('prepara una comanda térmica con datos completos y texto escapado', () => {
  const html = generateTicketHtml({
    createdAt: '2026-12-11T12:00:00Z',
    fulfillmentType: 'DELIVERY',
    paymentMethod: 'CASH',
    customer: { user: { name: 'Ana', lastName: 'López García', phone: '1234567890' } },
    address: { street: 'Calle 1', number: '25', apartment: '2', neighborhood: 'Centro', city: 'Morelia', reference: 'Puerta azul' },
    items: [{ quantity: 2, unitPrice: 25, product: { name: '<Alitas>' }, specialInstructions: 'Sin sal' }],
    subtotal: 50, totalAmount: 50,
  }, 'WingsLab', 3, {
    paperWidth: '58mm',
    store: { address: 'Av. Juárez 123, Centro', phone: '3511234567' },
  });
  expect(html).toContain('ORDEN #03');
  expect(html).toContain('Ana López García');
  expect(html).toContain('Depto. 2');
  expect(html).toContain('Puerta azul');
  expect(html).toContain('&lt;Alitas&gt;');
  expect(html).toContain('Sin sal');
  expect(html).toContain('width: 58mm');
  expect(html).toContain('Av. Juárez 123, Centro');
  expect(html).toContain('Tel: 3511234567');
});

it('muestra transferencia y peso, y permite ajustar nombres largos sin truncarlos', () => {
  const name = 'Alitas extraordinariamenteextralargas & especiales';
  const html = generateTicketHtml({
    paymentMethod: 'TRANSFER',
    items: [
      { quantity: 1, unitPrice: 30, weightG: 750, product: { name } },
      { quantity: 1, unitPrice: 10, weightG: 0, name: 'Papas' },
    ],
  }, 'WingsLab', 1, { paperWidth: '58mm' });
  expect(html).toContain('TRANSFERENCIA');
  expect(html).toContain('Alitas extraordinariamenteextralargas &amp; especiales (750 g)');
  expect(html).toContain('>Papas</span>');
  expect(html).toContain('min-width: 0; overflow-wrap: anywhere');
});
