import { normalizePushImages } from './notification.service';

describe('identidad de imágenes Web Push', () => {
  it('reemplaza rutas antiguas y conserva el resto del payload', () => {
    const payload = {
      title: 'Pedido',
      body: 'Listo',
      icon: '/app-icon-192.png?v=1',
      badge: '/badge.png',
      data: { orderId: '123' },
    };
    expect(normalizePushImages(payload)).toEqual({
      ...payload,
      icon: '/wingslab-pwa-192.png',
      badge: '/wingslab-pwa-192.png',
    });
    expect(payload.icon).toBe('/app-icon-192.png?v=1');
  });

  it('mantiene imágenes personalizadas y proporciona defaults', () => {
    expect(normalizePushImages({ title: 'Pedido', body: '', icon: 'https://example.com/icon.png' }))
      .toMatchObject({ icon: 'https://example.com/icon.png', badge: '/wingslab-pwa-192.png' });
  });
});
