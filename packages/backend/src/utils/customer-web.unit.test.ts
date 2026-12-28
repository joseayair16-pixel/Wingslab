import { buildCustomerDeliveryUrl, getCustomerWebUrl, getDriverAppUrl } from './customer-web';
import { getWingslabCustomerUrl } from '@sadel/shared';

jest.mock('@sadel/shared', () => ({
  getWingslabCustomerUrl: jest.fn(),
}));

describe('buildCustomerDeliveryUrl', () => {
  const saved = {
    CUSTOMER_WEB_URL: process.env.CUSTOMER_WEB_URL,
    WEBAPP_URL: process.env.WEBAPP_URL,
    DRIVER_APP_URL: process.env.DRIVER_APP_URL,
  };

  beforeEach(() => {
    delete process.env.CUSTOMER_WEB_URL;
    delete process.env.WEBAPP_URL;
    delete process.env.DRIVER_APP_URL;
    jest.mocked(getWingslabCustomerUrl).mockReturnValue('http://127.0.0.1:3103');
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('prefers the configured backend customer origin', () => {
    process.env.CUSTOMER_WEB_URL = 'https://customer.example.com/';
    expect(getCustomerWebUrl()).toBe('https://customer.example.com');
    expect(buildCustomerDeliveryUrl('delivery_token-123')).toBe(
      'https://customer.example.com/reparto/ver/delivery_token-123',
    );
    expect(getWingslabCustomerUrl).not.toHaveBeenCalled();
  });

  it('falls back to the shared customer origin when no backend URL is set', () => {
    expect(buildCustomerDeliveryUrl('delivery_token-123')).toBe(
      'http://127.0.0.1:3103/reparto/ver/delivery_token-123',
    );
  });

  it('uses the isolated driver origin for delivery links when configured', () => {
    process.env.CUSTOMER_WEB_URL = 'https://customer.example.com';
    process.env.DRIVER_APP_URL = 'https://api.example.com/';
    expect(getDriverAppUrl()).toBe('https://api.example.com');
    expect(buildCustomerDeliveryUrl('delivery_token-123')).toBe(
      'https://api.example.com/reparto/ver/delivery_token-123',
    );
  });

  it('encodes the token as one path segment', () => {
    expect(buildCustomerDeliveryUrl('token/with?reserved')).toBe(
      'http://127.0.0.1:3103/reparto/ver/token%2Fwith%3Freserved',
    );
  });
});
