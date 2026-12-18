import { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { prisma } from '../config/database';
import sharp from 'sharp';
import { createHash } from 'node:crypto';

describe('public menu service fee', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false }); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it.each([8, 0])('returns the configured fee %s without exposing private fields', async (fee) => {
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
      id: 'wingslab', name: 'WingsLab', status: 'ACTIVE', isAcceptingOrders: true,
      isPaused: false, operatingHours: [], categories: [], storeCategories: [],
      serviceFee: fee, region: 'test', hasOwnDelivery: true, userId: 'private-owner',
    } as never);
    jest.spyOn(prisma.region, 'findUnique').mockResolvedValue(null);
    const response = await app.inject('/menu');
    expect(response.statusCode).toBe(200);
    expect(response.json().data.serviceFee).toBe(fee);
    expect(response.json().data.menuLayout).toBe('cards');
    expect(response.json().data).not.toHaveProperty('userId');
  });

  it('publishes the configured menu layout with a safe card fallback', async () => {
    for (const [configured, expected] of [['list', 'list'], ['cards', 'cards'], [undefined, 'cards'], ['unexpected', 'cards']] as const) {
      jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
        id: 'wingslab', name: 'WingsLab', status: 'ACTIVE', isAcceptingOrders: true,
        isPaused: false, operatingHours: [], categories: [], storeCategories: [],
        serviceFee: 0, region: 'test', hasOwnDelivery: true, userId: 'private-owner',
        menuLayout: configured,
      } as never);
      jest.spyOn(prisma.region, 'findUnique').mockResolvedValue(null);
      const response = await app.inject('/menu');
      expect(response.statusCode).toBe(200);
      expect(response.json().data.menuLayout).toBe(expected);
    }
  });

  it('announces only cash and card as accepted payment methods', async () => {
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
      id: 'wingslab', name: 'WingsLab', status: 'ACTIVE', isAcceptingOrders: true,
      isPaused: false, operatingHours: [], categories: [], storeCategories: [],
      serviceFee: 0, region: 'test', hasOwnDelivery: true, userId: 'private-owner',
      acceptsCash: true, acceptsCard: true,
    } as never);
    jest.spyOn(prisma.region, 'findUnique').mockResolvedValue(null);

    const response = await app.inject('/menu');
    expect(response.statusCode).toBe(200);
    expect(response.json().data.acceptedPaymentMethods).toEqual(['CASH', 'CREDIT_CARD']);
  });

  it('serves legacy inline images as versioned cached media URLs', async () => {
    const png = await sharp({ create: { width: 1, height: 1, channels: 4, background: '#ff0000' } }).png().toBuffer();
    const updatedAt = new Date('2026-12-10T00:00:00.000Z');
    const source = `data:image/png;base64,${png.toString('base64')}`;
    const fingerprint = createHash('sha256').update(source).digest('hex').slice(0, 16);
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([{ source, updatedAt }] as never);

    const thumb = await app.inject(`/public/menu/products/p1/images/i0?v=${updatedAt.getTime()}&h=${fingerprint}&variant=thumb`);
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers['content-type']).toContain('image/webp');
    expect(thumb.headers['cache-control']).toContain('immutable');
    expect(thumb.body.length).toBeLessThan(1_000);

    const original = await app.inject(`/public/menu/products/p1/images/i0?v=${updatedAt.getTime()}&h=${fingerprint}&variant=full`);
    expect(original.statusCode).toBe(200);
    expect(original.headers['content-type']).toContain('image/png');
    expect(original.rawPayload.equals(png)).toBe(true);

    const stale = await app.inject(`/public/menu/products/p1/images/i0?v=${updatedAt.getTime()}&h=${'0'.repeat(16)}&variant=thumb`);
    expect(stale.statusCode).toBe(404);
  });

  it('keeps the public product shape while replacing inline catalog media with URLs', async () => {
    const updatedAt = new Date('2026-12-10T00:00:00.000Z');
    const inline = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
      id: 'wingslab', name: 'WingsLab', status: 'ACTIVE', isAcceptingOrders: true,
      isPaused: false, operatingHours: [], storeCategories: [], hasOwnDelivery: true,
      region: 'test', categories: [{
        id: 'cat', name: 'Category', products: [{
          id: 'p1', name: 'Dish', description: 'Test dish', price: 10,
          image: null, images: [inline], updatedAt, optionGroups: [],
        }],
      }],
    } as never);
    jest.spyOn(prisma.region, 'findUnique').mockResolvedValue(null);
    const response = await app.inject('/menu');
    const product = response.json().data.categories[0].products[0];
    expect(response.statusCode).toBe(200);
    expect(product.name).toBe('Dish');
    const fingerprint = createHash('sha256').update(inline).digest('hex').slice(0, 16);
    expect(product.image).toBe(`/public/menu/products/p1/images/i0?v=1796860800000&h=${fingerprint}&variant=thumb`);
    expect(product.images).toEqual([`/public/menu/products/p1/images/i0?v=1796860800000&h=${fingerprint}&variant=full`]);
    expect(JSON.stringify(product)).not.toContain('data:image');
  });
});
