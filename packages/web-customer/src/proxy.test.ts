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

describe('dedicated driver origin redirect', () => {
  const saved = {
    driver: process.env.NEXT_PUBLIC_DRIVER_URL,
    environment: process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT,
  };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_DRIVER_URL = 'https://api.example.test';
    process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT = 'production';
  });

  afterAll(() => {
    if (saved.driver === undefined) delete process.env.NEXT_PUBLIC_DRIVER_URL;
    else process.env.NEXT_PUBLIC_DRIVER_URL = saved.driver;
    if (saved.environment === undefined) delete process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT;
    else process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT = saved.environment;
  });

  it('sends customer-origin delivery links to the driver origin', () => {
    const request = new NextRequest('https://customer.example.test/reparto/ver/token?x=1');
    const response = proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://api.example.test/reparto/ver/token?x=1');
  });

  it('keeps the canonical /reparto entry without trailing slash', () => {
    const request = new NextRequest('https://customer.example.test/reparto');
    const response = proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://api.example.test/reparto');
  });

  it('allows the backend internal proxy to render the original driver page', () => {
    const request = new NextRequest('https://customer.example.test/reparto/ver/token', {
      headers: { 'x-wingslab-driver-proxy': '1' },
    });
    const response = proxy(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not redirect locally, where reparto still shares the local server', () => {
    process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT = 'local';
    const request = new NextRequest('http://127.0.0.1:3103/reparto/ver/token');
    const response = proxy(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });
});
