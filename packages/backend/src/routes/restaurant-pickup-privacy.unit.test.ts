import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as workflow from '../services/order-workflow.service';
import * as notifications from '../services/notification.service';
import * as sockets from '../services/socket.service';
import { customerOrderDetailSelect, customerOrderListSelect, driverScopedOrderSelect } from '../services/order-selects';
import { restaurantOrderResponse } from '../services/restaurant-order-response';
import { AppError } from '../errors/app-error';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

describe('contrato de privacidad del PIN de recolección', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authorization: string;
  const order = { id: 'o1', pickupPin: '0042', handoverPin: '5678', deliveryPin: '1234',
    customer: { user: { id: 'customer' } }, restaurant: { userId: 'owner' } };

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: true, enableJobs: false });
    authorization = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
  });
  beforeEach(() => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ id: 'restaurant', userId: 'owner', status: 'ACTIVE' } as never);
    jest.spyOn(notifications, 'sendPushNotification').mockResolvedValue({ success: true, totalSent: 1, totalAttempted: 1 });
    jest.spyOn(sockets, 'emitNotification').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('expone indicador y conserva otros PIN sin mutar el objeto, incluso sin PIN antiguo', () => {
    expect(restaurantOrderResponse(order)).toMatchObject({ hasPickupPin: true, handoverPin: '5678', deliveryPin: '1234' });
    expect(restaurantOrderResponse(order)).not.toHaveProperty('pickupPin');
    expect(restaurantOrderResponse({ pickupPin: null }).hasPickupPin).toBe(false);
    expect(order.pickupPin).toBe('0042');
    expect(customerOrderListSelect.pickupPin).toBe(true);
    expect(customerOrderDetailSelect.pickupPin).toBe(true);
    expect(driverScopedOrderSelect).not.toHaveProperty('pickupPin');
  });

  it('protege listado y detalle del restaurante', async () => {
    jest.spyOn(prisma.order, 'findMany').mockResolvedValue([order] as never);
    jest.spyOn(workflow, 'getRestaurantScopedOrder').mockResolvedValue(order as never);
    for (const url of ['/restaurant-panel/pedidos?status=READY', '/restaurant-panel/pedidos/o1']) {
      const response = await app.inject({ method: 'GET', url, headers: { authorization } });
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain('0042');
      expect(response.body).not.toContain('"pickupPin"');
      expect(response.body).toContain('"hasPickupPin":true');
      expect(response.body).toContain('5678');
    }
  });

  it('protege respuesta y evento compartido al completar', async () => {
    jest.spyOn(workflow, 'completePickupByRestaurant').mockResolvedValue(order as never);
    const emit = jest.fn();
    jest.spyOn(app.io, 'to').mockReturnValue({ emit } as never);
    const response = await app.inject({ method: 'PATCH', url: '/restaurant-panel/pedidos/o1/marcar-recogido', headers: { authorization }, payload: { pin: '0042' } });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('0042');
    expect(JSON.stringify(emit.mock.calls)).not.toContain('0042');
    expect(emit).toHaveBeenCalledWith('order:updated', expect.objectContaining({ hasPickupPin: true, handoverPin: '5678' }));
  });

  it('avisa del cambio sin incluir el PIN en push ni evento', async () => {
    jest.spyOn(workflow, 'completePickupByRestaurant').mockRejectedValue(new AppError(403, 'PIN_RESET', 'PIN actualizado'));
    jest.spyOn(prisma.order, 'findUnique').mockResolvedValue(order as never);
    const response = await app.inject({ method: 'PATCH', url: '/restaurant-panel/pedidos/o1/marcar-recogido', headers: { authorization }, payload: {} });
    expect(response.statusCode).toBe(403);
    expect(JSON.stringify(jest.mocked(notifications.sendPushNotification).mock.calls)).not.toContain('0042');
    expect(JSON.stringify(jest.mocked(sockets.emitNotification).mock.calls.map((call) => call.slice(1)))).not.toContain('0042');
  });
});
