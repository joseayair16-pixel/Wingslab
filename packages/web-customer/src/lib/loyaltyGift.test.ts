import { giftExtrasCents, isGiftSelectionCurrent, loyaltySelectionNeedsReview } from './loyaltyGift';

describe('selección del regalo', () => {
  const option = { id: 'o1', groupId: 'g1', groupName: 'Salsa', name: 'Picante', price: 10 };
  const selection = { cardId: 'c1', productId: 'p1', userId: 'u1', options: [option], instructions: 'aparte' };
  const identity = { cardId: 'c1', productId: 'p1', userId: 'u1' };
  const product = { id: 'p1', optionGroups: [{ id: 'g1', name: 'Salsa', minSelection: 1, maxSelection: 1, options: [{ id: 'o1', name: 'Picante', price: 10, isAvailable: true }] }] };

  it('acepta una selección válida y rechaza cambios de usuario, tarjeta o producto', () => {
    expect(isGiftSelectionCurrent(selection, identity, product)).toBe(true);
    for (const changed of [{ ...identity, userId: 'u2' }, { ...identity, cardId: 'c2' }, { ...identity, productId: 'p2' }]) {
      expect(isGiftSelectionCurrent(selection, changed, product)).toBe(false);
    }
  });

  it('rechaza opciones agotadas, precios nuevos, duplicados y límites modificados', () => {
    const group = product.optionGroups[0];
    expect(isGiftSelectionCurrent(selection, identity, { ...product, optionGroups: [{ ...group, options: [{ ...group.options[0], isAvailable: false }] }] })).toBe(false);
    expect(isGiftSelectionCurrent(selection, identity, { ...product, optionGroups: [{ ...group, options: [{ ...group.options[0], price: 11 }] }] })).toBe(false);
    expect(isGiftSelectionCurrent({ ...selection, options: [option, option] }, identity, product)).toBe(false);
    expect(isGiftSelectionCurrent({ ...selection, options: [] }, identity, product)).toBe(false);
    expect(isGiftSelectionCurrent(selection, identity, { ...product, optionGroups: [{ ...group, maxSelection: 0 }] })).toBe(false);
    expect(isGiftSelectionCurrent(selection, identity, { ...product, isAvailable: false })).toBe(false);
    expect(isGiftSelectionCurrent(selection, identity, { ...product, optionGroups: [{ ...group, name: 'Otra salsa' }] })).toBe(false);
  });

  it('exige revisar una selección no aplicada y redondea cada extra como el servidor', () => {
    expect(loyaltySelectionNeedsReview('c1', false)).toBe(true);
    expect(loyaltySelectionNeedsReview('c1', true)).toBe(false);
    expect(loyaltySelectionNeedsReview(null, false)).toBe(false);
    expect(giftExtrasCents([{ price: 0.006 }, { price: 0.006 }])).toBe(2);
  });
});
