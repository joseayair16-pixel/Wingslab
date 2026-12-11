import { cardReservationSchema, createOrderSchema } from './order.routes';
import { RESTAURANT_ID } from '../config/single-restaurant';

const validOrder = {
  restaurantId: RESTAURANT_ID,
  items: [{ productId: 'product-1', quantity: 1 }],
  fulfillmentType: 'DELIVERY',
  paymentMethod: 'CASH',
  deliveryAddress: {
    street: 'Calle Uno',
    number: '10',
    neighborhood: 'Centro',
    city: 'CDMX',
    state: 'CDMX',
    zipCode: '06000',
    country: 'MX',
    latitude: 19.43,
    longitude: -99.13,
  },
};

describe('new order payment API contract', () => {
  it.each(['TRANSFER', 'DEBIT_CARD', 'DIGITAL_WALLET'])(
    'rejects retired payment method %s',
    paymentMethod => {
      expect(createOrderSchema.safeParse({ ...validOrder, paymentMethod }).success).toBe(false);
    },
  );

  it('accepts cash for the standard order endpoint', () => {
    expect(createOrderSchema.safeParse(validOrder).success).toBe(true);
  });

  it('rejects proof references in both order creation contracts', () => {
    expect(createOrderSchema.safeParse({
      ...validOrder,
      paymentProofUrl: 'https://example.invalid/proof.jpg',
    }).success).toBe(false);

    const { paymentMethod: _paymentMethod, ...cardOrder } = validOrder;
    expect(cardReservationSchema.safeParse({
      ...cardOrder,
      requestKey: '550e8400-e29b-41d4-a716-446655440000',
      paymentProofUrl: 'https://example.invalid/proof.jpg',
    }).success).toBe(false);
  });
});
