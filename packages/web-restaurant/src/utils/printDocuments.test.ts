import { parsePrintDocuments, selectedPrintDocuments } from '../lib/thermal-printer';
import { generateTicketHtml } from './ticketGenerator';
import { buildThermalTicket } from './thermalTicket';

const order = {
  dailyCounter: 7, fulfillmentType: 'PICKUP', paymentMethod: 'CASH',
  customer: { user: { name: 'Ana', phone: '1234567890' } },
  items: [{ quantity: 2, unitPrice: 50, product: { name: 'Alitas' }, options: [{ name: 'BBQ', price: 5 }], specialInstructions: 'Sin sal' }],
  subtotal: 100, totalAmount: 100,
};
const store = { name: 'WingsLab' };

it('interpreta las tres opciones y usa comanda por defecto', () => {
  expect([null, 'invalid', 'kitchen', 'receipt', 'both'].map(parsePrintDocuments))
    .toEqual(['kitchen', 'kitchen', 'kitchen', 'receipt', 'both']);
});

it('selecciona los documentos en orden y sin duplicados', () => {
  expect(selectedPrintDocuments('kitchen')).toEqual(['kitchen']);
  expect(selectedPrintDocuments('receipt')).toEqual(['receipt']);
  expect(selectedPrintDocuments('both')).toEqual(['kitchen', 'receipt']);
});

it('prepara dos documentos Bluetooth con un corte al final de cada uno', () => {
  const text = selectedPrintDocuments('both')
    .map(document => buildThermalTicket(order, store, 7, { document }))
    .join('');
  expect(text.indexOf('COMANDA DE COCINA')).toBeLessThan(text.indexOf('TICKET DE VENTA'));
  expect(text.split('\x1bd\x03\x1dVB\x00')).toHaveLength(3);
});

it('genera una comanda de cocina sin precios ni pago en ambos formatos', () => {
  for (const text of [
    generateTicketHtml(order, store.name, 7, { document: 'kitchen' }),
    buildThermalTicket(order, store, 7, { document: 'kitchen' }),
  ]) {
    expect(text).toContain('COMANDA DE COCINA');
    expect(text).toContain('Alitas');
    expect(text).toContain('BBQ');
    expect(text).toContain('Sin sal');
    expect(text).not.toContain('$');
    expect(text).not.toContain('EFECTIVO');
    expect(text).not.toContain('1234567890');
  }
});

it('muestra cargos e impuestos en el ticket, nunca en la comanda', () => {
  const charged = { ...order, taxAmount: 8, serviceFee: 4 };
  for (const document of ['kitchen', 'receipt'] as const) {
    const html = generateTicketHtml(charged, store.name, 7, { document });
    const thermal = buildThermalTicket(charged, store, 7, { document });
    if (document === 'receipt') {
      expect(html).toContain('Impuestos:');
      expect(html).toContain('Servicio:');
      expect(thermal).toContain('IMPUESTOS');
      expect(thermal).toContain('SERVICIO');
    } else {
      expect(html).not.toContain('Impuestos:');
      expect(thermal).not.toContain('IMPUESTOS');
    }
  }
});

it('genera un ticket de venta con importes en ambos formatos', () => {
  for (const text of [
    generateTicketHtml(order, store.name, 7, { document: 'receipt' }),
    buildThermalTicket(order, store, 7, { document: 'receipt' }),
  ]) {
    expect(text).toContain('TICKET DE VENTA');
    expect(text).toContain('EFECTIVO');
    expect(text).toContain('$100.00');
  }
});
