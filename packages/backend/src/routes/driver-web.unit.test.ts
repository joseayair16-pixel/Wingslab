import { resolveDriverWebProxyTarget, rewriteDriverWebLocation } from './driver-web.routes';

describe('driver web proxy helpers', () => {
  it('only forwards the driver app, its Next assets and public static files', () => {
    expect(resolveDriverWebProxyTarget('/reparto')).toEqual({ pathname: '/reparto', query: '' });
    expect(resolveDriverWebProxyTarget('/reparto/')).toEqual({ pathname: '/reparto/', query: '' });
    expect(resolveDriverWebProxyTarget('/reparto/ver/token?_rsc=abc')).toEqual({
      pathname: '/reparto/ver/token', query: '?_rsc=abc',
    });
    expect(resolveDriverWebProxyTarget('/_next/static/chunks/app.js')).toEqual({
      pathname: '/_next/static/chunks/app.js', query: '',
    });
    expect(resolveDriverWebProxyTarget('/sw.js')).toEqual({ pathname: '/sw.js', query: '' });
    expect(resolveDriverWebProxyTarget('/app-icon-192.png')).toEqual({ pathname: '/app-icon-192.png', query: '' });
    expect(resolveDriverWebProxyTarget('/seguimiento-moto.webp')).toEqual({ pathname: '/seguimiento-moto.webp', query: '' });
    expect(resolveDriverWebProxyTarget('/seguimiento-moto-mapa.png')).toEqual({ pathname: '/seguimiento-moto-mapa.png', query: '' });
    expect(resolveDriverWebProxyTarget('/restaurant-panel/pedidos')).toBeNull();
    expect(resolveDriverWebProxyTarget('/api/public/delivery-ticket/x')).toBeNull();
    expect(resolveDriverWebProxyTarget('//evil.example/reparto')).toBeNull();
  });

  it('rewrites absolute upstream redirects to the dedicated driver origin', () => {
    expect(rewriteDriverWebLocation(
      'https://customer.example.com/reparto/ver/token',
      'https://customer.example.com',
      'https://api.example.com',
    )).toBe('https://api.example.com/reparto/ver/token');
    expect(rewriteDriverWebLocation('/reparto/ver/token', 'https://customer.example.com', 'https://api.example.com'))
      .toBe('/reparto/ver/token');
  });
});
