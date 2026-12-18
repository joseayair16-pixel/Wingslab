import { determineUrgency, isTransientError } from './notification.service';
import { computePushTtlSeconds } from './notification-retry.service';

describe('clasificación de errores de envío push', () => {
  it('considera transitorios solo errores de red y del servidor', () => {
    expect(isTransientError({ message: 'network request failed' })).toBe(true);
    expect(isTransientError({ message: 'ETIMEDOUT' })).toBe(true);
    expect(isTransientError({ statusCode: 429 })).toBe(true);
    expect(isTransientError({ statusCode: 503 })).toBe(true);
  });

  it('no reintenta errores definitivos aunque el mensaje diga timeout', () => {
    expect(isTransientError({ statusCode: 400, message: 'request timeout' })).toBe(false);
    expect(isTransientError({ statusCode: 401, message: 'timeout' })).toBe(false);
    expect(isTransientError({ statusCode: 410 })).toBe(false);
    expect(isTransientError(null)).toBe(false);
  });
});

describe('prioridad y vigencia de avisos de pedido', () => {
  it('marca como alta prioridad todo aviso transaccional de pedido', () => {
    expect(determineUrgency({ title: 'Pedido aceptado', body: '', data: { orderId: 'order', event: 'order:accepted' } })).toBe('high');
    expect(determineUrgency({ title: 'En camino', body: '', data: { orderId: 'order', event: 'order:in-transit' } })).toBe('high');
    expect(determineUrgency({ title: 'Campaña', body: '', vibrate: [300, 100, 300] })).toBe('normal');
  });

  it('acorta el TTL de estados efímeros para no entregar avisos obsoletos horas después', () => {
    expect(computePushTtlSeconds({ title: 'Aceptado', body: '', data: { orderId: 'order', event: 'order:accepted' } })).toBe(15 * 60);
    expect(computePushTtlSeconds({ title: 'Entregado', body: '', data: { orderId: 'order', event: 'order:delivered' } })).toBe(30 * 60);
  });
});
