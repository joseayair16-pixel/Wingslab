import { createScheduledQueueReconciler } from './scheduled-queue-reconciliation';
import { scheduledEffectHandlers } from './scheduled-effect.job';
import { dequeueRestaurantOrder, enqueueRestaurantOrder } from '../services/order-workflow.service';
import { emitNotification } from '../services/socket.service';
import { sendScheduledEffectPush } from '../services/scheduled-effect-outbox';
import { SCHEDULED_RELEASED } from '../services/scheduled-release-marker';

jest.mock('../services/order-workflow.service', () => ({
  dequeueRestaurantOrder: jest.fn(), enqueueRestaurantOrder: jest.fn(), getRestaurantQueue: jest.fn(),
}));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/scheduled-effect-outbox', () => ({ sendScheduledEffectPush: jest.fn() }));

test('recupera Redis perdido aun con outbox entregado, sin desplazar cabeza ni repetir avisos', async () => {
  const queue = ['head'];
  const order = { id: 'old', status: 'PENDING', restaurantId: 'r', createdAt: new Date(1), scheduledDeliveryAt: new Date() };
  const db: any = {
    order: {
      findMany: jest.fn(async ({ where }: any) => where.status === 'PENDING' ? [{ id: 'old' }] : []),
      findUnique: jest.fn(async () => order),
    },
    orderTracking: { findFirst: jest.fn(async () => ({ id: 'marker' })) },
  };
  (enqueueRestaurantOrder as jest.Mock).mockImplementation(async (_r, id) => {
    if (!queue.includes(id)) queue.push(id);
  });
  const reconcile = createScheduledQueueReconciler(db, scheduledEffectHandlers(db, undefined).QUEUE, jest.fn());
  await reconcile();
  await reconcile();
  expect(queue).toEqual(['head', 'old']);
  expect(enqueueRestaurantOrder).toHaveBeenCalledWith('r', 'old', order.createdAt, { throwOnError: true, onlyIfAbsent: true });
  expect(db.order.findMany.mock.calls[0][0].where.tracking).toEqual({ some: { notes: SCHEDULED_RELEASED } });
  expect(emitNotification).not.toHaveBeenCalled();
  expect(sendScheduledEffectPush).not.toHaveBeenCalled();
});

test('limpia un pedido que cambia de estado durante el encolado y terminales existentes', async () => {
  jest.clearAllMocks();
  const pending = { id: 'race', status: 'PENDING', restaurantId: 'r', createdAt: new Date(), scheduledDeliveryAt: new Date() };
  const terminal = { ...pending, id: 'terminal', status: 'REJECTED' };
  const db: any = {
    order: {
      findMany: jest.fn(async ({ where }: any) => where.status === 'PENDING' ? [{ id: 'race' }] : [{ id: 'terminal' }]),
      findUnique: jest.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce({ ...pending, status: 'CONFIRMED' }).mockResolvedValueOnce(terminal),
    },
    orderTracking: { findFirst: jest.fn().mockResolvedValue({ id: 'marker' }) },
  };
  await createScheduledQueueReconciler(db, scheduledEffectHandlers(db, undefined).QUEUE, jest.fn())();
  expect(dequeueRestaurantOrder).toHaveBeenCalledWith('r', 'race', { throwOnError: true });
  expect(dequeueRestaurantOrder).toHaveBeenCalledWith('r', 'terminal', { throwOnError: true });
});

test('pagina ambas categorías y vuelve a intentar errores al completar el recorrido', async () => {
  const db: any = { order: { findMany: jest.fn(async ({ where }: any) => {
    const ids = where.status === 'PENDING' ? ['a', 'b'] : ['x', 'y'];
    return ids.filter(id => !where.id || id > where.id.gt).slice(0, 1).map(id => ({ id }));
  }) } };
  const queue = jest.fn().mockRejectedValueOnce(new Error('redis')).mockResolvedValue(undefined);
  const onError = jest.fn();
  const reconcile = createScheduledQueueReconciler(db, queue, onError, 1);
  await reconcile();
  await reconcile();
  await reconcile(); // end of both scans
  await reconcile();
  expect(queue.mock.calls.map(([effect]) => effect.orderId)).toEqual(['a', 'x', 'b', 'y', 'a', 'x']);
  expect(onError).toHaveBeenCalledWith(expect.any(Error), 'a');
});
