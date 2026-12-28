import { RestaurantStatus } from '@prisma/client';
import { PAYMENT_METHODS } from '@sadel/shared';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createHash } from 'node:crypto';

import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { getDistanceInKm, isRestaurantOpenNow, getNextOpenTime } from '../utils/restaurant';
import { calculateDistanceDeliveryFee } from '../utils/delivery-pricing';
import { isSandboxCardChargingEnabled } from '../services/checkout-sandbox-policy';

const inlineImageDataUrl = /^data:image\/(png|jpe?g|webp|gif);base64,([a-zA-Z0-9+/]+={0,2})$/i;

function inlineImageBytes(source: string): { bytes: Buffer; contentType: string } | null {
  const match = inlineImageDataUrl.exec(source);
  if (!match || match[2].length % 4 !== 0) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.toString('base64') !== match[2]) return null;
  const format = match[1].toLowerCase();
  const contentType = format === 'jpg' ? 'image/jpeg' : `image/${format}`;
  const valid =
    (format === 'png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    ((format === 'jpg' || format === 'jpeg') && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (format === 'gif' && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) ||
    (format === 'webp' && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP');
  return valid ? { bytes, contentType } : null;
}

function inlineImageFingerprint(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 16);
}

function productImagePath(productId: string, ref: string, updatedAt: Date, source: string, variant: 'thumb' | 'full') {
  return `/public/menu/products/${encodeURIComponent(productId)}/images/${ref}?v=${updatedAt.getTime()}&h=${inlineImageFingerprint(source)}&variant=${variant}`;
}

type Thumbnail = { body: Buffer; contentType: 'image/webp' };
const MAX_THUMBNAIL_CACHE_BYTES = 8 * 1024 * 1024;
const thumbnailCache = new Map<string, Thumbnail>();
const thumbnailsInFlight = new Map<string, Promise<Thumbnail>>();
let thumbnailCacheBytes = 0;

function cacheThumbnail(key: string, thumbnail: Thumbnail): void {
  if (thumbnail.body.byteLength > MAX_THUMBNAIL_CACHE_BYTES) return;
  const old = thumbnailCache.get(key);
  if (old) {
    thumbnailCacheBytes -= old.body.byteLength;
    thumbnailCache.delete(key);
  }
  thumbnailCache.set(key, thumbnail);
  thumbnailCacheBytes += thumbnail.body.byteLength;
  while (thumbnailCacheBytes > MAX_THUMBNAIL_CACHE_BYTES) {
    const oldestKey = thumbnailCache.keys().next().value;
    if (oldestKey === undefined) break;
    thumbnailCacheBytes -= thumbnailCache.get(oldestKey)!.body.byteLength;
    thumbnailCache.delete(oldestKey);
  }
}

function getThumbnail(key: string, bytes: Buffer): Promise<Thumbnail> {
  const cached = thumbnailCache.get(key);
  if (cached) {
    thumbnailCache.delete(key);
    thumbnailCache.set(key, cached);
    return Promise.resolve(cached);
  }
  const pending = thumbnailsInFlight.get(key);
  if (pending) return pending;
  const work = (async () => {
    const sharp = (await import('sharp')).default;
    const body = await sharp(bytes, { failOn: 'error', limitInputPixels: 40_000_000 })
      .rotate()
      .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    const thumbnail = { body, contentType: 'image/webp' as const };
    cacheThumbnail(key, thumbnail);
    return thumbnail;
  })();
  thumbnailsInFlight.set(key, work);
  void work.finally(() => {
    if (thumbnailsInFlight.get(key) === work) thumbnailsInFlight.delete(key);
  }).catch(() => undefined);
  return work;
}

type RegionDeliveryConfig = {
  baseDeliveryFee?: number | null;
  deliveryRadius?: number | null;
  pricingModel?: string | null;
  baseRate?: number | null;
  perKmRate?: number | null;
  minDeliveryFee?: number | null;
  maxDeliveryFee?: number | null;
};

type OwnDeliveryRestaurant = {
  hasOwnDelivery: boolean;
  deliveryFee?: number | null;
  deliveryPricingModel?: string | null;
  deliveryBaseRate?: number | null;
  deliveryPerKmRate?: number | null;
  deliveryMinFee?: number | null;
  deliveryMaxFee?: number | null;
};

function resolveDeliveryPricing(
  restaurant: OwnDeliveryRestaurant,
  regionConfig: RegionDeliveryConfig | null | undefined,
  distanceKm: number | null
) {
  if (restaurant.hasOwnDelivery) {
    const pricingModel = restaurant.deliveryPricingModel || 'fixed';
    const distanceFee = calculateDistanceDeliveryFee({
      pricingModel,
      distanceKm,
      baseRate: restaurant.deliveryBaseRate,
      perKmRate: restaurant.deliveryPerKmRate,
      minDeliveryFee: restaurant.deliveryMinFee,
      maxDeliveryFee: restaurant.deliveryMaxFee,
    });
    return {
      pricingModel,
      baseRate: restaurant.deliveryBaseRate ?? null,
      perKmRate: restaurant.deliveryPerKmRate ?? null,
      minDeliveryFee: restaurant.deliveryMinFee ?? null,
      maxDeliveryFee: restaurant.deliveryMaxFee ?? null,
      effectiveDeliveryFee: distanceFee !== null ? distanceFee : (restaurant.deliveryFee || 0),
    };
  }

  const pricingModel = regionConfig?.pricingModel || 'fixed';
  const distanceFee = calculateDistanceDeliveryFee({
    pricingModel,
    distanceKm,
    baseRate: regionConfig?.baseRate,
    perKmRate: regionConfig?.perKmRate,
    minDeliveryFee: regionConfig?.minDeliveryFee,
    maxDeliveryFee: regionConfig?.maxDeliveryFee,
  });
  return {
    pricingModel,
    baseRate: regionConfig?.baseRate ?? null,
    perKmRate: regionConfig?.perKmRate ?? null,
    minDeliveryFee: regionConfig?.minDeliveryFee ?? null,
    maxDeliveryFee: regionConfig?.maxDeliveryFee ?? null,
    effectiveDeliveryFee: distanceFee !== null ? distanceFee : (regionConfig?.baseDeliveryFee || 0),
  };
}

/**
 * Métodos de pago que un restaurante acepta de forma efectiva.
 * - Efectivo: habilitado si `acceptsCash` (default true) no fue desactivado.
 * - Tarjeta: habilitada únicamente si el restaurante la activó.
 */
function resolveAcceptedPaymentMethods(restaurant: {
  acceptsCash?: boolean | null;
  acceptsCard?: boolean | null;
}): string[] {
  return PAYMENT_METHODS.filter(method =>
    method === 'CASH' ? restaurant.acceptsCash !== false : restaurant.acceptsCard === true
  );
}

export async function registerPublicRoutes(fastify: FastifyInstance): Promise<void> {

  // Legacy data URLs remain stored unchanged. Serve them on demand so the menu
  // JSON contains cacheable URLs rather than Base64, without migrating media or
  // invoking an external storage provider.
  fastify.get('/public/menu/products/:id/images/:ref', async (request, reply) => {
    const parsed = z.object({
      id: z.string().min(1).max(128),
      ref: z.string().regex(/^(image|i(?:0|[1-9]\d?))$/),
    }).safeParse(request.params);
    const query = z.object({
      v: z.coerce.number().int().positive(),
      h: z.string().regex(/^[a-f0-9]{16}$/),
      variant: z.enum(['thumb', 'full']).default('full'),
    }).safeParse(request.query);
    if (!parsed.success || !query.success) {
      return reply.status(400).send({ success: false, error: { code: 'INVALID_MEDIA_REQUEST', message: 'Imagen no válida.' } });
    }

    const sourceRows = parsed.data.ref === 'image'
      ? await prisma.$queryRaw<Array<{ source: string | null; updatedAt: Date }>>`
        SELECT p."image" AS "source", p."updatedAt"
        FROM "Product" p
        JOIN "Restaurant" r ON r."id" = p."restaurantId"
        JOIN "MenuCategory" c ON c."id" = p."categoryId"
        WHERE p."id" = ${parsed.data.id} AND p."restaurantId" = ${RESTAURANT_ID}
          AND p."isAvailable" = true AND p."deleted" = false
          AND r."status" = ${RestaurantStatus.ACTIVE}::"RestaurantStatus" AND c."deleted" = false
        LIMIT 1`
      : await prisma.$queryRaw<Array<{ source: string | null; updatedAt: Date }>>`
        SELECT p."images"[${Number(parsed.data.ref.slice(1)) + 1}] AS "source", p."updatedAt"
        FROM "Product" p
        JOIN "Restaurant" r ON r."id" = p."restaurantId"
        JOIN "MenuCategory" c ON c."id" = p."categoryId"
        WHERE p."id" = ${parsed.data.id} AND p."restaurantId" = ${RESTAURANT_ID}
          AND p."isAvailable" = true AND p."deleted" = false
          AND r."status" = ${RestaurantStatus.ACTIVE}::"RestaurantStatus" AND c."deleted" = false
        LIMIT 1`;
    const product = sourceRows[0];
    if (!product || product.updatedAt.getTime() !== query.data.v ||
        !product.source || inlineImageFingerprint(product.source) !== query.data.h) {
      return reply.status(404).send({ success: false, error: { code: 'IMAGE_NOT_FOUND', message: 'Imagen no disponible.' } });
    }
    const source = product.source;
    if (!source.startsWith('data:')) {
      return reply.status(404).send({ success: false, error: { code: 'IMAGE_NOT_FOUND', message: 'Imagen no disponible.' } });
    }
    const image = inlineImageBytes(source);
    if (!image) {
      return reply.status(404).send({ success: false, error: { code: 'IMAGE_NOT_FOUND', message: 'Imagen no disponible.' } });
    }
    let body = image.bytes;
    if (query.data.variant === 'thumb') {
      try {
        const thumbnail = await getThumbnail(
          `${parsed.data.id}:${query.data.v}:${query.data.h}:${parsed.data.ref}`,
          image.bytes,
        );
        body = thumbnail.body;
      } catch {
        return reply.status(422).send({
          success: false,
          error: { code: 'INVALID_STORED_IMAGE', message: 'La imagen guardada no se puede procesar.' },
        });
      }
    }
    return reply
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .type(query.data.variant === 'thumb' ? 'image/webp' : image.contentType)
      .send(body);
  });

  fastify.get('/menu', async (request, reply) => {
    const params = z.object({ id: z.string().default(RESTAURANT_ID) }).safeParse(request.params);
    const query = z.object({
      latitude: z.coerce.number().optional(),
      longitude: z.coerce.number().optional(),
    }).safeParse(request.query);

    if (!params.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'INVALID_PARAMS',
          message: params.error.issues[0]?.message || 'Parametros invalidos.',
        },
      });
    }

    const restaurant = await prisma.restaurant.findFirst({
      where: {
        id: RESTAURANT_ID,
        status: RestaurantStatus.ACTIVE,
      },
      include: {
        operatingHours: {
          orderBy: { dayOfWeek: 'asc' },
        },
        categories: {
          where: { deleted: false },
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
          include: {
            products: {
              where: {
                isAvailable: true,
                deleted: false,
              },
              orderBy: { createdAt: 'asc' },
              include: {
                optionGroups: {
                  include: {
                    options: {
                      orderBy: { createdAt: 'asc' },
                    },
                  },
                },
              },
            },
          },
        },
        storeCategories: {
          include: {
            category: true,
          },
        },
      },
    });

    if (!restaurant) {
      return reply.status(404).send({
        success: false,
        error: {
          code: 'RESTAURANT_NOT_FOUND',
          message: 'No se encontro el restaurante.',
        },
      });
    }

    const isOpen = isRestaurantOpenNow(
      restaurant.status,
      restaurant.isAcceptingOrders,
      restaurant.isPaused,
      restaurant.operatingHours
    );

    const regionConfig = await prisma.region.findUnique({
      where: { code: restaurant.region },
      select: {
        name: true,
        baseDeliveryFee: true,
        deliveryRadius: true,
        pricingModel: true,
        baseRate: true,
        perKmRate: true,
        minDeliveryFee: true,
        maxDeliveryFee: true,
      },
    });

    const distanceKm = query.success && query.data.latitude !== undefined && query.data.longitude !== undefined
      ? getDistanceInKm(
          { latitude: query.data.latitude, longitude: query.data.longitude },
          { latitude: restaurant.latitude, longitude: restaurant.longitude },
        )
      : null;

    return reply.send({
      success: true,
      data: {
        // Explicit public projection: never spread the full Restaurant model
        // (it contains userId, billing emails, platform fees and the encrypted
        // bank account). Only fields the storefront actually renders are here.
        id: restaurant.id,
        name: restaurant.name.trim() || 'WingsLab',
        description: restaurant.description,
        seoTitle: restaurant.seoTitle,
        seoDescription: restaurant.seoDescription,
        address: restaurant.address,
        latitude: restaurant.latitude,
        longitude: restaurant.longitude,
        logo: restaurant.logo,
        coverImage: restaurant.coverImage,
        contactPhone: restaurant.contactPhone,
        email: restaurant.email,
        instagram: restaurant.instagram,
        facebook: restaurant.facebook,
        tiktok: restaurant.tiktok,
        status: restaurant.status,
        isAcceptingOrders: restaurant.isAcceptingOrders,
        isPaused: restaurant.isPaused,
        hasOwnDelivery: restaurant.hasOwnDelivery,
        supportsNetworkDelivery: restaurant.supportsNetworkDelivery,
        pickupOnly: restaurant.pickupOnly,
        acceptsCard: restaurant.acceptsCard,
        businessType: restaurant.businessType,
        menuLayout: restaurant.menuLayout === 'list' ? 'list' : 'cards',
        operatingHours: restaurant.operatingHours.map(({ dayOfWeek, shiftIndex, openTime, closeTime, isClosed }) => ({
          dayOfWeek,
          shiftIndex,
          openTime,
          closeTime,
          isClosed,
        })),
        minDeliveryTime: restaurant.minDeliveryTime,
        maxDeliveryTime: restaurant.maxDeliveryTime,
        serviceFee: restaurant.serviceFee,
        deliveryFee: restaurant.deliveryFee,
        deliveryRadius: restaurant.deliveryRadius,
        enableTicketPrinting: restaurant.enableTicketPrinting,
        promoFreeDeliveryThreshold: restaurant.promoFreeDeliveryThreshold,
        promoMinOrderAmount: restaurant.promoMinOrderAmount,
        promoMinOrderPercent: restaurant.promoMinOrderPercent,
        acceptedPaymentMethods: resolveAcceptedPaymentMethods(restaurant),
        regionName: regionConfig?.name || null,
        isOpen,
        nextOpenTime: !isOpen && !restaurant.isPaused ? getNextOpenTime(restaurant.operatingHours) : null,
        // `deliveryRadius` is already in the public projection above; the
        // region fallback is applied through `resolveDeliveryPricing` below.
        ...resolveDeliveryPricing(restaurant, regionConfig, distanceKm),
        distanceKm,
        categories: restaurant.categories?.filter((category) => category.products?.length > 0).map(category => ({
          ...category,
          products: category.products.map(product => {
            const version = product.updatedAt;
            const images = product.images.map((image, index) =>
              image.startsWith('data:')
                ? productImagePath(product.id, `i${index}`, version, image, 'full')
                : image
            );
            const firstInlineImageIndex = product.images.findIndex(image => image.startsWith('data:'));
            const primaryInlineIndex = product.image ? product.images.indexOf(product.image) : -1;
            const image = product.image?.startsWith('data:')
              ? primaryInlineIndex >= 0
                ? productImagePath(product.id, `i${primaryInlineIndex}`, version, product.image, 'thumb')
                : productImagePath(product.id, 'image', version, product.image, 'thumb')
              : product.image || (firstInlineImageIndex >= 0
                ? productImagePath(product.id, `i${firstInlineImageIndex}`, version, product.images[firstInlineImageIndex], 'thumb')
                : images[0] || null);
            return { ...product, image, images };
          }),
        })) || [],
        storeCategories: restaurant.storeCategories?.map(sc => sc.category) || [],
      },
    });
  });

  fastify.get('/checkout/config', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const publicKey = process.env.WINGSLAB_MP_PUBLIC_KEY?.trim() || '';
    const cardPaymentsEnabled = isSandboxCardChargingEnabled(process.env) &&
      /^(TEST-|APP_USR-)/.test(publicKey);
    return reply.send({ success: true, data: {
      cardPaymentsEnabled,
      publicKey: cardPaymentsEnabled ? publicKey : null,
    } });
  });

  fastify.get('/settings', async () => ({ success: true, data: {
    businessName: 'WingsLab', restaurantWelcomeImage: '', driverWelcomeImage: '',
    promoModalEnabled: false, promoModalImage: '', restaurantPromoModalEnabled: false,
    restaurantPromoModalImage: '',
    socialInstagram: '', socialFacebook: '', socialTiktok: '',
  } }));

  fastify.get('/app/version', async (request, reply) => {
    try {
      const setting = await prisma.systemSetting.findUnique({
        where: { key: 'comensalAppVersion' },
      });

      if (!setting) {
        return reply.send({
          success: true,
          data: null,
        });
      }

      let version: unknown = null;
      try {
        version = JSON.parse(setting.value);
      } catch {
        return reply.send({
          success: true,
          data: null,
        });
      }

      return reply.send({
        success: true,
        data: version,
      });
    } catch (error) {
      return reply.status(500).send({
        success: false,
        error: { message: 'Error al obtener la version de la app.' },
      });
    }
  });

  fastify.get('/app/restaurant-version', async (request, reply) => {
    try {
      const setting = await prisma.systemSetting.findUnique({
        where: { key: 'restaurantAppVersion' },
      });

      if (!setting) {
        return reply.send({
          success: true,
          data: null,
        });
      }

      let version: unknown = null;
      try {
        version = JSON.parse(setting.value);
      } catch {
        return reply.send({
          success: true,
          data: null,
        });
      }

      return reply.send({
        success: true,
        data: version,
      });
    } catch (error) {
      return reply.status(500).send({
        success: false,
        error: { message: 'Error al obtener la version de la app.' },
      });
    }
  });

}
