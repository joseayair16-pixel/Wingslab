import {
  buildRestaurantSeoDescription,
  buildRestaurantSeoTitle,
  getWingslabApiUrl,
  getWingslabSiteUrl,
  normalizeSeoText,
  WINGSLAB_PUBLIC_PROFILE,
} from '@sadel/shared';
import type { Metadata } from 'next';
import type { PublicRestaurantDetail } from './public-menu-types';
import {
  isPlaceholderPublicText,
  resolvePublicPhone,
  resolvePublicRestaurantDescription,
  resolvePublicRestaurantName,
  resolvePublicSeoDescription,
  resolvePublicSeoTitle,
  sanitizePublicRestaurantProfile,
} from './public-restaurant-profile';

const FALLBACK_SHARE_IMAGE = WINGSLAB_PUBLIC_PROFILE.shareImagePath;
const SHARE_IMAGE_WIDTH = 1200;
const SHARE_IMAGE_HEIGHT = 630;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPublicRestaurant(value: unknown): value is PublicRestaurantDetail {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.description !== 'string' ||
    typeof value.address !== 'string' ||
    typeof value.status !== 'string' ||
    typeof value.isOpen !== 'boolean' ||
    typeof value.hasOwnDelivery !== 'boolean' ||
    !Array.isArray(value.categories)
  ) return false;

  return value.categories.every((category) =>
    isRecord(category) &&
    typeof category.id === 'string' &&
    typeof category.name === 'string' &&
    Array.isArray(category.products) &&
    category.products.every((product) =>
      isRecord(product) &&
      typeof product.id === 'string' &&
      typeof product.name === 'string' &&
      typeof product.description === 'string' &&
      typeof product.price === 'number'
    )
  );
}

function withoutInlineMedia(restaurant: PublicRestaurantDetail, apiUrl: string): PublicRestaurantDetail {
  const withoutDataUrl = (value: string | null | undefined) =>
    value?.trim().toLowerCase().startsWith('data:') ? null : value;
  const absoluteMediaUrl = (value: string | null | undefined) => {
    const safe = withoutDataUrl(value);
    return safe?.startsWith('/public/menu/products/') ? new URL(safe, apiUrl).toString() : safe;
  };

  return {
    ...restaurant,
    logo: withoutDataUrl(restaurant.logo),
    coverImage: withoutDataUrl(restaurant.coverImage),
    categories: restaurant.categories.map((category) => ({
      ...category,
      products: category.products.map((product) => ({
        ...product,
        image: absoluteMediaUrl(product.image),
        images: product.images?.map(image => absoluteMediaUrl(image)).filter((image): image is string => Boolean(image)),
      })),
    })),
  };
}

async function fetchPublicRestaurant(): Promise<PublicRestaurantDetail | null> {
  try {
    const apiUrl = getWingslabApiUrl();
    const response = await fetch(new URL('/menu', apiUrl), {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return null;

    const payload: unknown = await response.json();
    if (!isRecord(payload) || payload.success !== true || !isPublicRestaurant(payload.data)) return null;
    return sanitizePublicRestaurantProfile(withoutInlineMedia(payload.data, apiUrl));
  } catch {
    // SEO generation must not make the public menu unavailable when the API is down.
    return null;
  }
}

let inFlightPublicRestaurant: Promise<PublicRestaurantDetail | null> | null = null;

/** Fetches only the unauthenticated public menu; concurrent page/metadata renders share it. */
export function getPublicRestaurant(): Promise<PublicRestaurantDetail | null> {
  if (inFlightPublicRestaurant) return inFlightPublicRestaurant;

  const request = fetchPublicRestaurant();
  inFlightPublicRestaurant = request;
  void request.finally(() => {
    if (inFlightPublicRestaurant === request) inFlightPublicRestaurant = null;
  });
  return request;
}

function publicBusinessName(restaurant: PublicRestaurantDetail | null): string {
  return resolvePublicRestaurantName(restaurant);
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/** Only emit crawlable HTTP(S) images; memory-storage data URLs are never social images. */
export function resolveShareImage(
  restaurant: PublicRestaurantDetail | null,
  siteUrl: string,
): string {
  const fallback = new URL(FALLBACK_SHARE_IMAGE, siteUrl).toString();
  // A dedicated 1200x630 brand card is preferred over a square logo or a
  // legacy image from the old project. Only a real cover photo can override it.
  const candidates = [restaurant?.coverImage];

  for (const candidate of candidates) {
    if (!candidate || candidate.trim().toLowerCase().startsWith('data:')) continue;
    try {
      const imageUrl = new URL(candidate, siteUrl);
      if (imageUrl.username || imageUrl.password || !['https:', 'http:'].includes(imageUrl.protocol)) continue;
      if (imageUrl.protocol === 'http:' && !isLoopback(imageUrl.hostname)) continue;
      return imageUrl.toString();
    } catch {
      // Ignore malformed configured URLs and use the next safe image.
    }
  }

  return fallback;
}

export function createStorefrontMetadata(
  restaurant: PublicRestaurantDetail | null,
  siteUrl: string,
): Metadata {
  const name = publicBusinessName(restaurant);
  const title = buildRestaurantSeoTitle({
    ...(restaurant ?? {}),
    name,
    seoTitle: resolvePublicSeoTitle(restaurant),
  });
  const description = buildRestaurantSeoDescription({
    ...(restaurant ?? {}),
    description: resolvePublicRestaurantDescription(restaurant),
    seoDescription: resolvePublicSeoDescription(restaurant),
  });
  const shareImage = resolveShareImage(restaurant, siteUrl);
  const canonicalUrl = siteUrl.replace(/\/+$/, '');
  const shareAlt = `${name} — alitas y sándwiches de pollo en Ciudad Altamirano, Guerrero`;

  return {
    title: { absolute: title },
    description,
    keywords: [...WINGSLAB_PUBLIC_PROFILE.keywords],
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      siteName: name,
      locale: 'es_MX',
      url: canonicalUrl,
      title,
      description,
      images: [{
        url: shareImage,
        width: SHARE_IMAGE_WIDTH,
        height: SHARE_IMAGE_HEIGHT,
        type: 'image/png',
        alt: shareAlt,
      }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [shareImage],
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-image-preview': 'large',
        'max-snippet': -1,
        'max-video-preview': -1,
      },
    },
  };
}

function safeSocialUrl(value: string | null | undefined, allowedHosts: string[]): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !allowedHosts.includes(url.hostname.toLowerCase())) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const SCHEMA_DAYS = [
  'https://schema.org/Sunday',
  'https://schema.org/Monday',
  'https://schema.org/Tuesday',
  'https://schema.org/Wednesday',
  'https://schema.org/Thursday',
  'https://schema.org/Friday',
  'https://schema.org/Saturday',
];

function buildOpeningHours(restaurant: PublicRestaurantDetail) {
  return (restaurant.operatingHours ?? [])
    .filter((shift) =>
      Number.isInteger(shift.dayOfWeek) &&
      shift.dayOfWeek >= 0 && shift.dayOfWeek < SCHEMA_DAYS.length &&
      !shift.isClosed &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.openTime) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.closeTime)
    )
    .map((shift) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: SCHEMA_DAYS[shift.dayOfWeek],
      opens: shift.openTime,
      closes: shift.closeTime,
    }));
}

/**
 * The seed uses 00:00–23:59 every day. Publishing that as "open 24 hours"
 * would be worse than omitting the hours until the owner configures them.
 */
function isSeedAllDaySchedule(restaurant: PublicRestaurantDetail): boolean {
  const shifts = restaurant.operatingHours ?? [];
  if (shifts.length < 7) return false;
  const openDays = new Set(shifts.filter((shift) => !shift.isClosed).map((shift) => shift.dayOfWeek));
  if (openDays.size !== 7) return false;

  const minutes = (time: string) => {
    const [hours, mins] = time.split(':').map(Number);
    return hours * 60 + mins;
  };
  const active = shifts.filter((shift) => !shift.isClosed);
  return active.every((shift) => {
    if (!/^\d\d:\d\d$/.test(shift.openTime) || !/^\d\d:\d\d$/.test(shift.closeTime)) return false;
    const open = minutes(shift.openTime);
    const close = minutes(shift.closeTime);
    const duration = close > open ? close - open : 24 * 60 - open + close;
    return duration >= 20 * 60;
  });
}

function buildMenuSections(restaurant: PublicRestaurantDetail): JsonRecord[] {
  const sections: JsonRecord[] = [];

  for (const category of restaurant.categories) {
    const name = normalizeSeoText(category.name);
    const items: JsonRecord[] = [];

    for (const product of category.products) {
      if (product.isAdultOnly) continue;
      const productName = normalizeSeoText(product.name);
      const price = product.discountPrice != null && product.discountPrice > 0
        ? product.discountPrice
        : product.price;
      if (!productName || !Number.isFinite(price) || price <= 0) continue;

      const item: JsonRecord = {
        '@type': 'MenuItem',
        name: productName,
        offers: {
          '@type': 'Offer',
          price: price.toFixed(2),
          priceCurrency: 'MXN',
        },
      };
      const description = normalizeSeoText(product.description);
      if (description) item.description = description;
      items.push(item);
    }

    if (!name || !items.length) continue;
    sections.push({
      '@type': 'MenuSection',
      name,
      hasMenuItem: items,
    });
  }

  return sections;
}

export function createRestaurantStructuredData(
  restaurant: PublicRestaurantDetail | null,
  siteUrl: string,
): JsonRecord {
  const name = publicBusinessName(restaurant);
  const canonicalUrl = siteUrl.replace(/\/+$/, '');
  const shareImage = resolveShareImage(restaurant, siteUrl);
  const logoUrl = new URL(WINGSLAB_PUBLIC_PROFILE.logoPath, siteUrl).toString();
  const description = buildRestaurantSeoDescription({
    ...(restaurant ?? {}),
    name,
    description: resolvePublicRestaurantDescription(restaurant),
    seoDescription: resolvePublicSeoDescription(restaurant),
  });
  const address: JsonRecord = {
    '@type': 'PostalAddress',
    addressLocality: WINGSLAB_PUBLIC_PROFILE.addressLocality,
    addressRegion: WINGSLAB_PUBLIC_PROFILE.addressRegion,
    addressCountry: WINGSLAB_PUBLIC_PROFILE.countryCode,
  };
  const streetAddress = normalizeSeoText(restaurant?.address);
  if (
    streetAddress &&
    streetAddress !== WINGSLAB_PUBLIC_PROFILE.locationLabel &&
    !isPlaceholderPublicText(streetAddress)
  ) {
    address.streetAddress = streetAddress;
  }

  const menuSections = restaurant ? buildMenuSections(restaurant) : [];
  const hasMenu: JsonRecord | string = menuSections.length
    ? {
        '@type': 'Menu',
        name: `Menú de ${name}`,
        url: canonicalUrl,
        hasMenuSection: menuSections,
      }
    : canonicalUrl;

  const structuredData: JsonRecord = {
    '@context': 'https://schema.org',
    '@type': restaurant?.businessType === 'STORE' ? 'Store' : 'Restaurant',
    '@id': `${canonicalUrl}/#restaurant`,
    name,
    url: canonicalUrl,
    description,
    image: [shareImage, logoUrl],
    logo: logoUrl,
    hasMenu,
    servesCuisine: [...WINGSLAB_PUBLIC_PROFILE.cuisines],
    priceRange: '$$',
    currenciesAccepted: 'MXN',
    address,
    areaServed: [
      { '@type': 'City', name: WINGSLAB_PUBLIC_PROFILE.city },
      { '@type': 'AdministrativeArea', name: WINGSLAB_PUBLIC_PROFILE.state },
    ],
  };

  const phone = resolvePublicPhone(restaurant);
  if (phone) structuredData.telephone = phone;

  const sameAs = [
    safeSocialUrl(restaurant?.instagram, ['instagram.com', 'www.instagram.com']),
    safeSocialUrl(restaurant?.facebook, ['facebook.com', 'www.facebook.com']),
    safeSocialUrl(restaurant?.tiktok, ['tiktok.com', 'www.tiktok.com']),
  ].filter((value): value is string => value !== null);
  if (!sameAs.length) sameAs.push(WINGSLAB_PUBLIC_PROFILE.instagram);
  structuredData.sameAs = sameAs;

  if (restaurant && !isSeedAllDaySchedule(restaurant)) {
    const openingHours = buildOpeningHours(restaurant);
    if (openingHours.length) structuredData.openingHoursSpecification = openingHours;
  }

  return structuredData;
}

export function serializeStructuredData(value: JsonRecord): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export async function generateStorefrontMetadata(): Promise<Metadata> {
  const [restaurant, siteUrl] = await Promise.all([
    getPublicRestaurant(),
    Promise.resolve(getWingslabSiteUrl()),
  ]);
  return createStorefrontMetadata(restaurant, siteUrl);
}
