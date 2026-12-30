import { FastifyInstance } from 'fastify';
import { UserRole } from '@prisma/client';
import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as marketing from '../services/restaurant-marketing.service';
import * as loyaltyRuntime from '../services/loyalty-runtime.service';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

describe('WingsLab customer support and stamp card', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false }); });
  beforeEach(() => {
    jest.spyOn(prisma.user,'findUnique').mockImplementation(async (args: any) => ({status:'ACTIVE',role:args?.where?.id==='owner'?'RESTAURANT':'CUSTOMER'}) as never);
    jest.spyOn(prisma.restaurant,'findUnique').mockResolvedValue({id:'wingslab',userId:'owner',status:'ACTIVE'} as never);
    jest.spyOn(prisma.customer,'findUnique').mockResolvedValue({id:'customer'} as never);
    jest.spyOn(prisma.supportTicket,'create').mockResolvedValue({id:'report',status:'PENDING'} as never);
    jest.spyOn(prisma.supportTicket,'findMany').mockResolvedValue([]);
    jest.spyOn(prisma.supportTicket,'findUnique').mockResolvedValue({id:'report'} as never);
    jest.spyOn(prisma.supportTicket,'update').mockResolvedValue({id:'report',status:'RESOLVED',response:'Listo'} as never);
    jest.spyOn(prisma.order,'findFirst').mockResolvedValue(null);
  });
  afterEach(()=>jest.restoreAllMocks());
  afterAll(async()=>{await app.close();});
  const auth=(role:UserRole)=>({authorization:`Bearer ${app.jwt.sign({sub:role===UserRole.CUSTOMER?'customer':'owner',role,phone:'5500000010'})}`});
  it('does not let a customer read or respond to the restaurant inbox', async()=>{
    for(const method of ['GET','PATCH'] as const){const r=await app.inject({method,url:'/restaurant-panel/soporte'+(method==='PATCH'?'/report':''),headers:auth(UserRole.CUSTOMER),...(method==='PATCH'?{payload:{status:'RESOLVED',response:'Listo'}}:{})});expect(r.statusCode).toBe(403);}
    expect(prisma.supportTicket.findMany).not.toHaveBeenCalled();expect(prisma.supportTicket.update).not.toHaveBeenCalled();
  });
  it('rejects reports linked to another customer order',async()=>{
    const r=await app.inject({method:'POST',url:'/customer/support/tickets',headers:auth(UserRole.CUSTOMER),payload:{type:'ORDER',description:'Problema con mi pedido',orderNumber:'other-order'}});
    expect(r.statusCode).toBe(400);expect(prisma.order.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({customerId:'customer',orderReference:'other-order'})}));expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });
  it('creates a report and restricts its customer history to the authenticated customer',async()=>{
    const headers=auth(UserRole.CUSTOMER);
    expect((await app.inject({method:'POST',url:'/customer/support/tickets',headers,payload:{type:'APP',subject:'Ayuda',description:'No puedo consultar mi perfil'}})).statusCode).toBe(200);
    expect(prisma.supportTicket.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({customerId:'customer',type:'APP'})}));
    expect((await app.inject({url:'/customer/support/tickets',headers})).statusCode).toBe(200);
    expect(prisma.supportTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{customerId:'customer'}}));
  });
  it('restaurant can answer, but cannot save empty responses',async()=>{
    const headers=auth(UserRole.RESTAURANT);
    expect((await app.inject({method:'PATCH',url:'/restaurant-panel/soporte/report',headers,payload:{status:'RESOLVED',response:'   '}})).statusCode).toBe(400);
    expect((await app.inject({method:'PATCH',url:'/restaurant-panel/soporte/report',headers,payload:{status:'RESOLVED',response:'Listo'}})).statusCode).toBe(200);
    expect(prisma.supportTicket.update).toHaveBeenCalledTimes(1);
  });
  it('paginates and filters reports without exposing customer credentials', async () => {
    jest.spyOn(prisma.supportTicket, 'count').mockResolvedValue(23);
    jest.spyOn(prisma.supportTicket, 'groupBy').mockResolvedValue([] as never);
    const r = await app.inject({ url: '/restaurant-panel/soporte/lista?page=2&limit=10&status=PENDING&type=ORDER&search=pollo', headers: auth(UserRole.RESTAURANT) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ total: 23, page: 2, limit: 10 });
    expect(prisma.supportTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 10, take: 10, where: expect.objectContaining({ status: 'PENDING', type: 'ORDER' }), select: expect.objectContaining({ customer: { select: { user: { select: { name: true, lastName: true } } } } }) }));
  });
  it('scopes review lists to WingsLab and validates filters and roles', async () => {
    const find = jest.spyOn(prisma.review, 'findMany').mockResolvedValue([]);
    jest.spyOn(prisma.review, 'count').mockResolvedValue(0);
    jest.spyOn(prisma.review, 'aggregate').mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } } as never);
    const r = await app.inject({ url: '/restaurant-panel/resenas?page=2&rating=5', headers: auth(UserRole.RESTAURANT) });
    expect(r.statusCode).toBe(200);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ skip: 10, take: 10, where: expect.objectContaining({ restaurantId: expect.any(String), rating: 5 }) }));
    expect((await app.inject({ url: '/restaurant-panel/resenas?rating=9', headers: auth(UserRole.RESTAURANT) })).statusCode).toBe(400);
    expect((await app.inject({ url: '/restaurant-panel/resenas', headers: auth(UserRole.CUSTOMER) })).statusCode).toBe(403);
  });
  it('counts only eligible purchases since activation without creating stamp records',async()=>{
    jest.spyOn(marketing,'getLoyaltyConfiguration').mockResolvedValue({enabled:true,pointsPer100:1,stampGoal:8,stampStartsAt:'2026-11-15T00:00:00Z',rewardDescription:'Regalo'});
    jest.spyOn(prisma.order,'findMany').mockResolvedValue([{id:'old',totalAmount:100,createdAt:new Date('2026-11-14')},{id:'new',totalAmount:100,createdAt:new Date('2026-11-16')}] as never);
    const r=await app.inject({url:'/customer/lealtad',headers:auth(UserRole.CUSTOMER)});
    expect(r.statusCode).toBe(200);expect(r.json().data).toMatchObject({stamps:1,stampGoal:8,redemptionEnabled:false});
    expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({OR:[{status:{in:['DELIVERED','COMPLETED']}},{status:'PICKED_UP',fulfillmentType:'PICKUP'}]})}));
  });
  it('returns the configured product image only for the restaurant reward', async () => {
    jest.spyOn(marketing, 'getLoyaltyConfiguration').mockResolvedValue({ enabled: true, pointsPer100: 1, stampGoal: 8, rewardKind: 'PRODUCT', rewardProductId: 'gift', rewardDescription: 'Regalo' });
    jest.spyOn(prisma.order, 'findMany').mockResolvedValue([]);
    const product = jest.spyOn(prisma.product, 'findFirst').mockResolvedValue({ image: 'https://example.com/gift.png' } as never);
    const response = await app.inject({ url: '/customer/lealtad', headers: auth(UserRole.CUSTOMER) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ rewardKind: 'PRODUCT', rewardProductImage: 'https://example.com/gift.png' });
    expect(product).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'gift', restaurantId: expect.any(String), deleted: false }), select: { image: true } }));
  });
  it('keeps showing the completed card while its reward is available', async () => {
    jest.spyOn(marketing, 'getLoyaltyConfiguration').mockResolvedValue({ enabled: true, redemptionReady: true } as never);
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma) as never);
    const completedCard = {
      id: 'card-2', sequence: 2, goal: 6, stamps: 6, state: 'COMPLETED',
      rewardKind: 'PRODUCT', rewardValue: null, rewardProductId: 'gift', rewardDescription: 'Malteada Tradicional de regalo', terms: '',
      completedAt: new Date('2026-12-30T18:00:00Z'), redemptionState: null, reservedOrderId: null,
    };
    jest.spyOn(loyaltyRuntime, 'loyaltyState').mockResolvedValue({
      program: { enabled: true, programVersion: 2, stampGoal: 6, rewardKind: 'PRODUCT', rewardProductId: 'gift', rewardValue: null, rewardDescription: 'Malteada Tradicional de regalo', stampTerms: '', stampStartsAt: null, redemptionReady: true },
      list: [completedCard], reserved: false, available: [completedCard], open: undefined, next: completedCard, eligible: true,
    } as never);
    jest.spyOn(prisma.loyaltyStamp, 'findMany').mockResolvedValue(Array.from({ length: 6 }, (_, i) => ({ id: `stamp-${i}`, source: 'ONLINE', earnedAt: new Date('2026-12-30T18:00:00Z'), order: null, visit: null })) as never);
    jest.spyOn(prisma.product, 'findFirst').mockResolvedValue({ image: 'https://example.com/gift.png' } as never);
    const response = await app.inject({ url: '/customer/lealtad', headers: auth(UserRole.CUSTOMER) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      stamps: 6, stampGoal: 6, cardState: 'completed', cardSequence: 2,
      availableRewards: 1, completedCount: 1,
      rewardDescription: 'Malteada Tradicional de regalo', rewardProductImage: 'https://example.com/gift.png',
      history: [expect.objectContaining({ sequence: 2, stamps: 6, goal: 6, redeemed: false, reserved: false })],
    });
    expect(response.json().data.stampDetails).toHaveLength(6);
  });
  it('only returns a verified order stamp for the authenticated customer when loyalty is enabled', async () => {
    jest.spyOn(marketing, 'getLoyaltyConfiguration').mockResolvedValue({ enabled: true } as never);
    const find = jest.spyOn(prisma.loyaltyStamp, 'findFirst').mockResolvedValue({
      id: 'stamp-2', card: { id: 'card', goal: 3, rewardDescription: 'Regalo', terms: '' },
    } as never);
    jest.spyOn(prisma.loyaltyStamp, 'findMany').mockResolvedValue([{ id: 'stamp-1' }, { id: 'stamp-2' }] as never);
    const response = await app.inject({ url: '/customer/lealtad/pedidos/order-1/sello', headers: auth(UserRole.CUSTOMER) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ stamps: 2, goal: 3, reward: 'Regalo', terms: '' });
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ orderId: 'order-1', source: 'ONLINE', card: expect.objectContaining({ customerId: 'customer', restaurantId: expect.any(String) }) }) }));
  });
  it('reconciles the loyalty ledger before looking up the order stamp', async () => {
    jest.spyOn(marketing, 'getLoyaltyConfiguration').mockResolvedValue({ enabled: true, redemptionReady: true } as never);
    const reconcile = jest.spyOn(loyaltyRuntime, 'loyaltyState').mockResolvedValue(null);
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma) as never);
    const find = jest.spyOn(prisma.loyaltyStamp, 'findFirst').mockResolvedValue(null);
    const response = await app.inject({ url: '/customer/lealtad/pedidos/order-1/sello', headers: auth(UserRole.CUSTOMER) });
    expect(response.statusCode).toBe(200);
    expect(reconcile).toHaveBeenCalledWith(prisma, 'customer');
    expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(find.mock.invocationCallOrder[0]);
  });
  it('does not show a stamp when the program is paused or the order has no verified stamp', async () => {
    const config = jest.spyOn(marketing, 'getLoyaltyConfiguration').mockResolvedValue({ enabled: false } as never);
    const find = jest.spyOn(prisma.loyaltyStamp, 'findFirst').mockResolvedValue(null);
    const url = '/customer/lealtad/pedidos/order-1/sello';
    expect((await app.inject({ url, headers: auth(UserRole.CUSTOMER) })).json().data).toBeNull();
    expect(find).not.toHaveBeenCalled();
    config.mockResolvedValue({ enabled: true } as never);
    expect((await app.inject({ url, headers: auth(UserRole.CUSTOMER) })).json().data).toBeNull();
  });
});
