import { buildRequestContext } from './request-context';

describe('request log privacy', () => {
  it('redacts query parameters and excludes phone numbers', () => {
    const context = buildRequestContext({
      id: 'req-test',
      headers: {},
      method: 'GET',
      url: '/search?phone=5555555555&token=secret',
      routeOptions: { url: '/search' },
      user: { sub: 'user', role: 'CUSTOMER', phone: '5555555555' },
    } as any);
    expect(context).toMatchObject({ url: '/search?[withheld]', route: '/search', actorId: 'user' });
    expect(JSON.stringify(context)).not.toMatch(/5555555555|secret/);
  });

  it('redacts delivery capability even if no route template is available', () => {
    const context = buildRequestContext({
      id: 'req-test',
      headers: {},
      method: 'GET',
      url: '/public/delivery-ticket/secret-token?code=secret',
      routeOptions: {},
    } as any);
    expect(context.url).toBe('/public/delivery-ticket/[withheld]?[withheld]');
    expect(context.route).toBe(context.url);
    expect(JSON.stringify(context)).not.toContain('secret');
  });
});
