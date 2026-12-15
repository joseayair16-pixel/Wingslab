import type { PrismaClient } from '@prisma/client';
import { fetchMercadoPagoOrder, refundAccreditedMercadoPagoOrder } from './mercado-pago-orders';
import { processManualReviewRefundOutbox } from './checkout-manual-review-refund-outbox';

jest.mock('./mercado-pago-orders', () => ({
  fetchMercadoPagoOrder: jest.fn(),
  refundAccreditedMercadoPagoOrder: jest.fn(),
}));

function fixture() {
  const manualReviewRefund = {
    findMany: jest.fn().mockResolvedValue([{ id: 'outbox-1', intentId: 'intent-1' }]),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: jest.fn().mockResolvedValue({
      id: 'outbox-1', intentId: 'intent-1', providerOrderId: 'provider-1', idempotencyKey: 'stable-key',
    }),
    findUnique: jest.fn().mockResolvedValue({ attempts: 1 }),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const checkoutPaymentIntent = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
  const tx = { manualReviewRefund, checkoutPaymentIntent };
  const db = {
    manualReviewRefund,
    checkoutPaymentIntent,
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
  } as unknown as PrismaClient;
  return { db, manualReviewRefund, checkoutPaymentIntent };
}

const accreditedOrder = {
  id: 'provider-1', external_reference: 'intent-1', status: 'processed', status_detail: 'accredited',
};

beforeEach(() => jest.clearAllMocks());

test('sin credenciales no reclama ni consulta el outbox', async () => {
  const { db, manualReviewRefund } = fixture();
  await expect(processManualReviewRefundOutbox(db, undefined, jest.fn())).resolves.toBe(0);
  expect(manualReviewRefund.findMany).not.toHaveBeenCalled();
});

test('reembolsa sin pedido con la clave estable y cierra intento y outbox', async () => {
  const { db, manualReviewRefund, checkoutPaymentIntent } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockResolvedValue(accreditedOrder);
  (refundAccreditedMercadoPagoOrder as jest.Mock).mockResolvedValue({ status_detail: 'refunded' });

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn())).resolves.toBe(1);
  expect(fetchMercadoPagoOrder).toHaveBeenCalledWith('sandbox-token', 'provider-1');
  expect(refundAccreditedMercadoPagoOrder).toHaveBeenCalledWith('sandbox-token', accreditedOrder, 'stable-key');
  expect(manualReviewRefund.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 'outbox-1', state: 'PROCESSING', leaseUntil: expect.any(Date) }),
    data: expect.objectContaining({ state: 'REFUNDED', refundedAt: expect.any(Date) }),
  }));
  expect(checkoutPaymentIntent.updateMany).toHaveBeenCalledWith({
    where: { id: 'intent-1', reviewDecision: 'REFUND' }, data: { state: 'REFUNDED' },
  });
});

test('reintenta con la misma clave estable: nunca duplica el reembolso', async () => {
  const { db } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockResolvedValue(accreditedOrder);
  (refundAccreditedMercadoPagoOrder as jest.Mock).mockResolvedValue({ status_detail: 'refunded' });

  await processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn());
  await processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn());

  expect(refundAccreditedMercadoPagoOrder).toHaveBeenCalledTimes(2);
  const keys = (refundAccreditedMercadoPagoOrder as jest.Mock).mock.calls.map(call => call[2]);
  expect(new Set(keys)).toEqual(new Set(['stable-key']));
});

test('reconcilia un reembolso ya confirmado sin volver a cobrar', async () => {
  const { db } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockResolvedValue({ ...accreditedOrder, status: 'refunded' });

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn())).resolves.toBe(1);
  expect(refundAccreditedMercadoPagoOrder).not.toHaveBeenCalled();
});

test('si la orden del proveedor es ajena al intento, no reembolsa y aplica backoff', async () => {
  const { db, manualReviewRefund } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockResolvedValue({ ...accreditedOrder, external_reference: 'another-intent' });
  const onError = jest.fn();

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', onError)).resolves.toBe(0);
  expect(refundAccreditedMercadoPagoOrder).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith(expect.any(Error), 'intent-1');
  expect(manualReviewRefund.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 'outbox-1', state: 'PROCESSING', leaseUntil: expect.any(Date) }),
    data: expect.objectContaining({ state: 'PENDING', leaseUntil: null, nextAttemptAt: expect.any(Date) }),
  }));
});

test('un fallo de red conserva la solicitud pendiente para reintentar', async () => {
  const { db, manualReviewRefund } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockRejectedValue(new Error('network'));

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn())).resolves.toBe(0);
  expect(refundAccreditedMercadoPagoOrder).not.toHaveBeenCalled();
  expect(manualReviewRefund.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 'outbox-1', state: 'PROCESSING', leaseUntil: expect.any(Date) }),
    data: expect.objectContaining({ state: 'PENDING', leaseUntil: null, nextAttemptAt: expect.any(Date) }),
  }));
});

test('si otro worker ya reclamó el registro, no consulta al proveedor', async () => {
  const { db, manualReviewRefund } = fixture();
  manualReviewRefund.updateMany.mockResolvedValueOnce({ count: 0 });

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn())).resolves.toBe(0);
  expect(fetchMercadoPagoOrder).not.toHaveBeenCalled();
  expect(manualReviewRefund.findUniqueOrThrow).not.toHaveBeenCalled();
});

test('una respuesta tardía no completa una solicitud cuyo lease ya pertenece a otro worker', async () => {
  const { db, manualReviewRefund, checkoutPaymentIntent } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockResolvedValue(accreditedOrder);
  (refundAccreditedMercadoPagoOrder as jest.Mock).mockResolvedValue({ status_detail: 'refunded' });
  manualReviewRefund.updateMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 });

  await expect(processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn())).resolves.toBe(0);
  expect(checkoutPaymentIntent.updateMany).not.toHaveBeenCalled();
});

test('un error tardío no libera el lease reclamado por otro worker', async () => {
  const { db, manualReviewRefund } = fixture();
  (fetchMercadoPagoOrder as jest.Mock).mockRejectedValue(new Error('network'));
  manualReviewRefund.updateMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 });

  await processManualReviewRefundOutbox(db, 'sandbox-token', jest.fn());
  expect(manualReviewRefund.updateMany).toHaveBeenCalledTimes(2);
  expect(manualReviewRefund.updateMany.mock.calls[1][0]).toMatchObject({
    where: { id: 'outbox-1', state: 'PROCESSING', leaseUntil: expect.any(Date) },
  });
});
