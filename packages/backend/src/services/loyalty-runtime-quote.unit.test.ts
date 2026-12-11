import { findLoyaltyGift, loyaltyQuote } from './loyalty-runtime.service';
import { RESTAURANT_ID } from '../config/single-restaurant';

const card = (state: 'OPEN' | 'COMPLETED', overrides: object = {}) => ({
  id: state, state, goal: 8, stamps: state === 'OPEN' ? 7 : 8, sequence: 1,
  rewardKind: 'AMOUNT', rewardValue: 10, rewardProductId: null,
  rewardDescription: '$10', terms: '', redemptionState: null, reservedOrderId: null,
  ...overrides,
});

function fixture(cards: object[], gift: object | null = null) {
  return {
    systemSetting: { findUnique: jest.fn().mockResolvedValue({ value: JSON.stringify({ enabled: true, redemptionReady: true, stampStartsAt: null }) }) },
    $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(cards),
    checkoutPaymentIntent: { findMany: jest.fn().mockResolvedValue([]) },
    product: { findFirst: jest.fn().mockResolvedValue(gift), count: jest.fn().mockResolvedValue(0) },
  };
}

describe('cotización de fidelidad', () => {
  it('distingue una recompensa ganada y prioriza la tarjeta completada', async () => {
    const tx = fixture([card('OPEN'), card('COMPLETED')]);
    expect(await loyaltyQuote(tx as any, 'customer', 5000)).toMatchObject({ eligible: true, eligibility: 'earned', cardId: 'COMPLETED' });
  });

  it('identifica una tarjeta que se completaría con la compra', async () => {
    const tx = fixture([card('OPEN')]);
    expect(await loyaltyQuote(tx as any, 'customer', 5000)).toMatchObject({ eligible: true, eligibility: 'completing', cardId: 'OPEN' });
  });

  it('no ofrece recompensa reservada, incompleta o incompatible con promociones', async () => {
    expect(await loyaltyQuote(fixture([card('OPEN', { stamps: 2 })]) as any, 'customer', 5000)).toMatchObject({ eligible: false });
    expect(await loyaltyQuote(fixture([card('COMPLETED', { redemptionState: 'RESERVED' })]) as any, 'customer', 5000)).toMatchObject({ eligible: false });
    expect(await loyaltyQuote(fixture([card('COMPLETED')]) as any, 'customer', 5000, [], true)).toMatchObject({ eligible: false });
  });

  it('rechaza regalo ausente y permite opciones obligatorias en checkout, no en venta presencial', async () => {
    expect(await loyaltyQuote(fixture([card('COMPLETED', { rewardKind: 'PRODUCT', rewardProductId: 'gift' })]) as any, 'customer', 5000)).toMatchObject({ eligible: false });
    const gift = { id: 'gift', name: 'Papas', trackStock: true, stock: 3, optionGroups: [{ minSelection: 1 }] };
    expect(await loyaltyQuote(fixture([card('COMPLETED', { rewardKind: 'PRODUCT', rewardProductId: 'gift' })], gift) as any, 'customer', 5000)).toMatchObject({ eligible: true });
    expect(await findLoyaltyGift(fixture([], gift) as any, 'gift')).toBeNull();
  });

  it('respeta disponibilidad manual con y sin trackStock, sin reservar ni modificar existencias', async () => {
    for (const trackStock of [true, false]) {
      const tx = fixture([], { id: 'gift', name: 'Papas', trackStock, stock: 0, optionGroups: [] });
      expect(await findLoyaltyGift(tx as any, 'gift')).toMatchObject({ id: 'gift', trackStock, stock: 0 });
      expect(tx.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'gift', restaurantId: RESTAURANT_ID, isAvailable: true, deleted: false, sellBy: 'UNIT', isAdultOnly: false },
      }));
    }
  });
});
