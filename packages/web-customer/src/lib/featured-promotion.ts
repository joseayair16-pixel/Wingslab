type PromotionProduct = {
  price: number;
  unitPrice?: number | null;
  sellBy?: string;
  discountPrice?: number | null;
  promoType?: string | null;
  promoBuyQuantity?: number | null;
  promoPayQuantity?: number | null;
};

export type MultiBuyInfo = {
  isMultiBuy: boolean;
  buy?: number;
  pay?: number;
  basePrice: number;
  effectiveUnitPrice: number;
  discountPercent: number;
  savingsPerGroup: number;
};

/** One eligibility and price calculation shared by product cards and featured promotions. */
export function getMultiBuyInfo(product: PromotionProduct): MultiBuyInfo {
  const basePrice = product.discountPrice ?? product.price;
  const buy = product.promoBuyQuantity ?? 0;
  const pay = product.promoPayQuantity ?? 0;
  const isMultiBuy = product.sellBy !== 'WEIGHT' && product.promoType === 'MULTI_BUY' &&
    Number.isInteger(buy) && Number.isInteger(pay) && buy > 0 && pay > 0 && pay < buy;
  if (!isMultiBuy) {
    return { isMultiBuy: false, basePrice, effectiveUnitPrice: basePrice, discountPercent: 0, savingsPerGroup: 0 };
  }
  return {
    isMultiBuy: true,
    buy,
    pay,
    basePrice,
    effectiveUnitPrice: (basePrice * pay) / buy,
    discountPercent: Math.round((1 - pay / buy) * 100),
    savingsPerGroup: basePrice * (buy - pay),
  };
}

export function featuredPromotion(product: PromotionProduct) {
  const normal = product.sellBy === 'WEIGHT' ? (product.unitPrice ?? product.price) : product.price;
  const discount = product.discountPrice;
  const hasDiscount = discount != null && Number.isFinite(discount) && discount > 0 && normal > discount;
  const promotion = getMultiBuyInfo(product);
  const multi = promotion.isMultiBuy;
  return {
    normal,
    current: hasDiscount ? discount : normal,
    hasDiscount,
    badge: multi ? `${promotion.buy} x ${promotion.pay}` : hasDiscount ? `-${Math.round((1 - discount / normal) * 100)}%` : null,
    unit: product.sellBy === 'WEIGHT' ? ' / kg' : '',
    multi,
  };
}
