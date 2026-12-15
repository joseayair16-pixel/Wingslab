import { featuredPromotion } from './featured-promotion';

it('muestra precio anterior solo con descuento real', () => {
  expect(featuredPromotion({ price: 100, discountPrice: 75 })).toMatchObject({ current: 75, normal: 100, hasDiscount: true, badge: '-25%' });
  expect(featuredPromotion({ price: 100, discountPrice: 100 }).hasDiscount).toBe(false);
});

it('no presenta el precio por grupo como precio por una pieza', () => {
  expect(featuredPromotion({ price: 50, promoType: 'MULTI_BUY', promoBuyQuantity: 2, promoPayQuantity: 1 }))
    .toMatchObject({ current: 50, badge: '2 x 1', hasDiscount: false, multi: true });
});

it('usa el precio por kilo para productos por peso', () => {
  expect(featuredPromotion({ price: 50, unitPrice: 200, sellBy: 'WEIGHT', discountPrice: 150 }))
    .toMatchObject({ current: 150, normal: 200, unit: ' / kg', badge: '-25%' });
});
