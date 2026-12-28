import { UserRole } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { sendAppError } from '../errors/http';
import { getRedis } from '../config/redis';
import { authenticate, authorize, getAuthenticatedUser } from '../middleware/auth';
import { MediaUploadKind, uploadImage } from '../services/storage.service';
import { getOrCreateRequestContext } from '../utils/request-context';

const uploadImageSchema = z.object({
  kind: z.enum([
    'restaurant-logo',
    'restaurant-cover',
    'product-image',
    'driver-photo',
    'customer-avatar',
  ] satisfies [MediaUploadKind, ...MediaUploadKind[]]),
  source: z
    .string()
    .min(1, 'La imagen es obligatoria.')
    .max(10 * 1024 * 1024 - 256, 'La imagen es demasiado grande para procesarse.'),
  fileName: z.string().max(200, 'El nombre del archivo es demasiado largo.').optional(),
});

const uploadRolesByKind: Record<MediaUploadKind, readonly UserRole[]> = {
  'restaurant-logo': [UserRole.RESTAURANT],
  'restaurant-cover': [UserRole.RESTAURANT],
  'product-image': [UserRole.RESTAURANT],
  'driver-photo': [UserRole.DRIVER],
  'customer-avatar': [UserRole.CUSTOMER],
  // menu-image is an internal content-management asset, not accepted by this endpoint.
  'menu-image': [],
};

export function canUploadMediaKind(role: UserRole, kind: MediaUploadKind): boolean {
  return uploadRolesByKind[kind].includes(role);
}

async function isSupportedImageDataUrl(source: string): Promise<boolean> {
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([a-zA-Z0-9+/]+={0,2})$/i.exec(source);
  if (!match || match[2].length % 4 !== 0) return false;
  const bytes = Buffer.from(match[2], 'base64');
  // Require canonical base64, preventing ignored characters/trailing garbage.
  if (bytes.length === 0 || bytes.toString('base64') !== match[2]) return false;

  const format = match[1].toLowerCase();
  const signatureMatches = format === 'png'
    ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : format === 'jpg' || format === 'jpeg'
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : format === 'gif'
        ? bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
        : bytes.length >= 12 &&
          bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
          bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!signatureMatches) return false;
  try {
    // Carga perezosa: sharp (~19 MB RSS) solo se carga al procesar imágenes.
    const sharp = (await import('sharp')).default;
    const image = sharp(bytes, { failOn: 'error', limitInputPixels: 40_000_000 });
    const metadata = await image.metadata();
    await image.stats();
    return ['jpeg', 'png', 'webp', 'gif'].includes(metadata.format || '') &&
      Number.isInteger(metadata.width) && Number.isInteger(metadata.height);
  } catch {
    return false;
  }
}

export async function registerUploadRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.register(async function uploadScope(upload) {
    upload.addHook('preHandler', authenticate);
    upload.addHook('preHandler', authorize([UserRole.RESTAURANT, UserRole.CUSTOMER, UserRole.DRIVER]));

    upload.post('/uploads/images', {
      // The global IP ceiling remains active. This additional fixed-window
      // quota is keyed by account to prevent rotating IPs around upload cost.
      preHandler: async (request, reply) => {
        const user = getAuthenticatedUser(request);
        const minute = Math.floor(Date.now() / 60_000);
        const key = `wingslab:upload-quota:v1:${user.sub}:${minute}`;
        try {
          const results = await getRedis().multi().incr(key).expire(key, 120).exec();
          const count = Number(results?.[0]?.[1]);
          if (!Number.isSafeInteger(count) || count < 1) throw new Error('quota counter unavailable');
          if (count > 30) {
            return reply.status(429).send({
              success: false,
              error: { code: 'UPLOAD_RATE_LIMITED', message: 'Se alcanzó el límite temporal de subidas. Intenta de nuevo en un minuto.' },
            });
          }
        } catch {
          return reply.status(503).send({
            success: false,
            error: { code: 'UPLOAD_QUOTA_UNAVAILABLE', message: 'No se pudo verificar el límite de subidas. Intenta nuevamente.' },
          });
        }
      },
    }, async (request, reply) => {
      const parsed = uploadImageSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: parsed.error.issues[0]?.message || 'Datos invalidos.',
          },
        });
      }

      const user = getAuthenticatedUser(request);
      if (!canUploadMediaKind(user.role, parsed.data.kind)) {
        return reply.status(403).send({
          success: false,
          error: {
            code: 'UPLOAD_KIND_FORBIDDEN',
            message: 'Tu tipo de cuenta no puede subir esta clase de imagen.',
          },
        });
      }
      if (!await isSupportedImageDataUrl(parsed.data.source)) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'INVALID_MEDIA_SOURCE',
            message: 'Envía una imagen PNG, JPG, WebP o GIF válida en formato Base64.',
          },
        });
      }
      const requestContext = getOrCreateRequestContext(request);

      try {
        const asset = await uploadImage({
          source: parsed.data.source,
          kind: parsed.data.kind,
          actorId: user.sub,
          requestId: requestContext.requestId,
          fileName: parsed.data.fileName,
        });

        return reply.send({
          success: true,
          data: asset,
        });
      } catch (error) {
        return sendAppError(reply, error);
      }
    });
  });
}
