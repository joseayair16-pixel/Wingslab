import { NextRequest } from 'next/server';
import { proxy } from './proxy';

describe('local reparto root', () => {
  it('rewrites only the separate reparto origin root', () => {
    const request = new NextRequest('http://127.0.0.1:3104/', {
      headers: { host: '127.0.0.1:3104' },
    });
    const destination = proxy(request).headers.get('x-middleware-rewrite');
    expect(destination).not.toBeNull();
    expect(new URL(destination as string).pathname).toBe('/reparto');
  });

  it('does not rewrite the customer origin', () => {
    const request = new NextRequest('http://127.0.0.1:3103/', {
      headers: { host: '127.0.0.1:3103' },
    });
    expect(proxy(request).headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('does not rewrite existing delivery links', () => {
    const request = new NextRequest('http://127.0.0.1:3104/reparto/ver/token', {
      headers: { host: '127.0.0.1:3104' },
    });
    expect(proxy(request).headers.get('x-middleware-rewrite')).toBeNull();
  });
});
