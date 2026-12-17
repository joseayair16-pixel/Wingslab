import { normalizeSeoText, WINGSLAB_PUBLIC_PROFILE } from '@sadel/shared';
import type { PublicRestaurantDetail } from './public-menu-types';

/**
 * Values that belong to the old SaDeL demo or to the local seed. They must
 * never leak into the public storefront, share cards or search results.
 */
const PLACEHOLDER_PATTERNS = [
  /fictici/i,
  /fictional/i,
  /desarrollo local/i,
  /ciudad de pruebas/i,
  /calle ficticia/i,
  /melchor ocampo/i,
  /morelia/i,
  /michoac[aá]n/i,
  /^5500000001$/,
];

export function isPlaceholderPublicText(value: string | null | undefined): boolean {
  const normalized = normalizeSeoText(value);
  if (!normalized) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function resolvePublicRestaurantName(restaurant: PublicRestaurantDetail | null): string {
  const name = normalizeSeoText(restaurant?.name);
  if (!name || /^wingslabs?$/i.test(name) || isPlaceholderPublicText(name)) {
    return WINGSLAB_PUBLIC_PROFILE.name;
  }
  return name;
}

export function resolvePublicRestaurantAddress(restaurant: PublicRestaurantDetail | null): string {
  const address = normalizeSeoText(restaurant?.address);
  if (!address || isPlaceholderPublicText(address)) {
    return WINGSLAB_PUBLIC_PROFILE.locationLabel;
  }
  return address;
}

export function resolvePublicRestaurantDescription(restaurant: PublicRestaurantDetail | null): string {
  const description = normalizeSeoText(restaurant?.description);
  return description && !isPlaceholderPublicText(description)
    ? description
    : WINGSLAB_PUBLIC_PROFILE.description;
}

export function resolvePublicSeoTitle(restaurant: PublicRestaurantDetail | null): string {
  const configured = normalizeSeoText(restaurant?.seoTitle);
  return configured && !isPlaceholderPublicText(configured)
    ? configured
    : WINGSLAB_PUBLIC_PROFILE.seoTitle;
}

export function resolvePublicSeoDescription(restaurant: PublicRestaurantDetail | null): string {
  const configured = normalizeSeoText(restaurant?.seoDescription);
  return configured && !isPlaceholderPublicText(configured)
    ? configured
    : WINGSLAB_PUBLIC_PROFILE.seoDescription;
}

export function resolvePublicPhone(restaurant: PublicRestaurantDetail | null): string | null {
  const phone = normalizeSeoText(restaurant?.contactPhone);
  if (!phone || isPlaceholderPublicText(phone) || /^0+$/.test(phone)) return null;
  return phone;
}

/**
 * Removes seed/SaDeL placeholders before the profile reaches SSR or the RSC
 * payload, so an old local snapshot cannot leak through the initial HTML.
 */
export function sanitizePublicRestaurantProfile(restaurant: PublicRestaurantDetail): PublicRestaurantDetail {
  return {
    ...restaurant,
    name: resolvePublicRestaurantName(restaurant),
    description: resolvePublicRestaurantDescription(restaurant),
    address: resolvePublicRestaurantAddress(restaurant),
    regionName: WINGSLAB_PUBLIC_PROFILE.locationLabel,
    seoTitle: resolvePublicSeoTitle(restaurant),
    seoDescription: resolvePublicSeoDescription(restaurant),
    contactPhone: resolvePublicPhone(restaurant),
  };
}
