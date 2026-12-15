import { scheduledEffectHandlers } from './scheduled-effect.job';
import { dequeueRestaurantOrder, enqueueRestaurantOrder, getRestaurantQueue } from '../services/order-workflow.service';
import { emitNotification } from '../services/socket.service';
import { sendScheduledEffectPush } from '../services/scheduled-effect-outbox';

jest.mock('../services/order-workflow.service', () => ({
  dequeueRestaurantOrder: jest.fn(), enqueueRestaurantOrder: jest.fn(), getRestaurantQueue: jest.fn(),
}));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/scheduled-effect-outbox', () => ({ sendScheduledEffectPush: jest.fn() }));

const order = {
  id: 'o', status: 'PENDING', restaurantId: 'r', orderReference: 'A', createdAt: new Date(),
  scheduledDeliveryAt: new Date(), totalAmount: 10, paymentMethod: 'CASH',
  restaurant: { userId: 'owner', name: 'Tienda' },
  customer: { userId: 'customer', user: { name: 'Ana', lastName: 'A' } },
};
const effect = { id: 'e', orderId: 'o', decision: 'RELEASE' as const, channel: 'QUEUE' as const, payload: {}, attempts: 1 };
let db: any;
beforeEach(() => {
  jest.resetAllMocks();
  db = { order: { findUnique: jest.fn().mockResolvedValue(order) }, orderTracking: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }) } };
  (enqueueRestaurantOrder as jest.Mock).mockResolvedValue({});
  (dequeueRestaurantOrder as jest.Mock).mockResolvedValue({});
  (getRestaurantQueue as jest.Mock).mockResolvedValue([{ orderId: 'o', position: 1 }]);
});

test('encola idempotentemente y retira si cambió el estado durante el encolado', async () => {
  db.order.findUnique.mockResolvedValueOnce(order).mockResolvedValueOnce({ ...order, status: 'REJECTED' });
  await scheduledEffectHandlers(db, {} as any).QUEUE(effect);
  expect(enqueueRestaurantOrder).toHaveBeenCalledWith('r', 'o', order.createdAt, { throwOnError: true, onlyIfAbsent: true });
  expect(dequeueRestaurantOrder).toHaveBeenCalledWith('r', 'o', { throwOnError: true });
});

test('efecto antiguo no resucita ni avisa un pedido rechazado', async () => {
  db.order.findUnique.mockResolvedValue({ ...order, status: 'REJECTED' });
  const handlers = scheduledEffectHandlers(db, {} as any);
  await handlers.QUEUE(effect);
  await handlers.SOCKET(effect);
  await handlers.PUSH(effect);
  expect(enqueueRestaurantOrder).not.toHaveBeenCalled();
  expect(dequeueRestaurantOrder).toHaveBeenCalled();
  expect(emitNotification).not.toHaveBeenCalled();
  expect(sendScheduledEffectPush).not.toHaveBeenCalled();
});

test('no libera sin marcador y propaga error de Redis para reintentar', async () => {
  db.orderTracking.findFirst.mockResolvedValueOnce(null);
  const handlers = scheduledEffectHandlers(db, {} as any);
  await handlers.QUEUE(effect);
  expect(enqueueRestaurantOrder).not.toHaveBeenCalled();
  (enqueueRestaurantOrder as jest.Mock).mockRejectedValueOnce(new Error('redis'));
  await expect(handlers.QUEUE(effect)).rejects.toThrow('redis');
});

test('rechazo automático avisa al cliente y socket no disponible se reintenta', async () => {
  db.order.findUnique.mockResolvedValue({ ...order, status: 'REJECTED' });
  const rejected = { ...effect, decision: 'REJECT' as const };
  await expect(scheduledEffectHandlers(db, undefined).SOCKET(rejected)).rejects.toThrow('Socket');
  const handlers = scheduledEffectHandlers(db, {} as any);
  await handlers.SOCKET(rejected);
  await handlers.PUSH(rejected);
  expect(emitNotification).toHaveBeenCalledWith(expect.anything(), 'customer', 'CUSTOMER', 'order:rejected', expect.anything(), expect.anything());
  expect(sendScheduledEffectPush).toHaveBeenCalledWith('customer', expect.objectContaining({ tag: 'scheduled-reject-o' }));
});
