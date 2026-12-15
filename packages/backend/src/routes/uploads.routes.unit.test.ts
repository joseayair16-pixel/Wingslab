import Fastify, { FastifyInstance } from 'fastify';
import fastifyRateLimit from '@fastify/rate-limit';
import { UserRole } from '@prisma/client';
import sharp from 'sharp';
import { registerUploadRoutes, canUploadMediaKind } from './uploads.routes';
import { uploadImage } from '../services/storage.service';

jest.mock('../middleware/auth', () => ({
  authenticate: async (request: any) => {
    request.auditUser = {
      sub: request.headers['x-audit-user'] || 'synthetic-user',
      role: request.headers['x-audit-role'],
    };
    request.user = request.auditUser;
  },
  authorize: () => async () => undefined,
  getAuthenticatedUser: (request: any) => request.auditUser,
}));

jest.mock('../services/storage.service', () => ({
  uploadImage: jest.fn(async () => ({
    url: 'memory://synthetic',
    publicId: 'synthetic',
    provider: 'memory',
    deliveryType: 'upload',
  })),
}));

let validJpeg: string;

describe('upload endpoint role and content validation', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const jpeg = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
    validJpeg = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
    app = Fastify({ bodyLimit: 10 * 1024 * 1024 });
    await app.register(fastifyRateLimit, { max: 300, timeWindow: 60_000 });
    await registerUploadRoutes(app);
    await app.ready();
  });

  beforeEach(() => jest.mocked(uploadImage).mockClear());
  afterAll(async () => app.close());

  test.each([
    [UserRole.RESTAURANT, 'restaurant-logo', true],
    [UserRole.RESTAURANT, 'restaurant-cover', true],
    [UserRole.RESTAURANT, 'product-image', true],
    [UserRole.DRIVER, 'driver-photo', true],
    [UserRole.CUSTOMER, 'customer-avatar', true],
    [UserRole.CUSTOMER, 'product-image', false],
    [UserRole.RESTAURANT, 'customer-avatar', false],
  ] as const)('%s with %s is allowed=%s', async (role, kind, allowed) => {
    const response = await app.inject({
      method: 'POST',
      url: '/uploads/images',
      headers: { 'x-audit-role': role },
      payload: { kind, source: validJpeg },
    });
    expect(response.statusCode).toBe(allowed ? 200 : 403);
    expect(uploadImage).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it('rejects the retired payment-proof upload kind at the API boundary', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/uploads/images',
      headers: { 'x-audit-role': UserRole.CUSTOMER },
      payload: { kind: 'payment-proof', source: validJpeg },
    });
    expect(response.statusCode).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  test.each([
    'data:image/png;base64,/9j/2Q==',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'https://example.invalid/image.jpg',
    'data:image/jpeg;base64,/9j/2Q==garbage',
  ])('rejects unsupported or mismatched image content', async source => {
    const response = await app.inject({
      method: 'POST',
      url: '/uploads/images',
      headers: { 'x-audit-role': UserRole.CUSTOMER },
      payload: { kind: 'customer-avatar', source },
    });
    expect(response.statusCode).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  test('applies a 30/minute per-account upload quota without blocking another account', async () => {
    // The limiter uses a minute bucket derived from Date.now(). Keep the full
    // request burst in one bucket even if a slow CI run crosses a wall-clock
    // minute boundary.
    const dateNow = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1, 12, 0));
    try {
      for (let count = 0; count < 30; count += 1) {
        const response = await app.inject({
          method: 'POST',
          url: '/uploads/images',
          headers: {
            'x-audit-role': UserRole.CUSTOMER,
            'x-audit-user': 'synthetic-quota-user-a',
          },
          payload: { kind: 'customer-avatar', source: validJpeg },
        });
        expect(response.statusCode).toBe(200);
      }
      const limited = await app.inject({
        method: 'POST',
        url: '/uploads/images',
        headers: {
          'x-audit-role': UserRole.CUSTOMER,
          'x-audit-user': 'synthetic-quota-user-a',
        },
        payload: { kind: 'customer-avatar', source: validJpeg },
      });
      const otherUser = await app.inject({
        method: 'POST',
        url: '/uploads/images',
        headers: {
          'x-audit-role': UserRole.CUSTOMER,
          'x-audit-user': 'synthetic-quota-user-b',
        },
        payload: { kind: 'customer-avatar', source: validJpeg },
      });
      expect(limited.statusCode).toBe(429);
      expect(otherUser.statusCode).toBe(200);
    } finally {
      dateNow.mockRestore();
    }
  });
});

describe('upload role policy', () => {
  test('keeps the internal menu-image kind unavailable through the public upload API', () => {
    expect(canUploadMediaKind(UserRole.RESTAURANT, 'menu-image')).toBe(false);
  });
});
