import { buildCustomerDeliveryUrl } from './customer-web';
import { getWingslabCustomerUrl } from '@sadel/shared';

jest.mock('@sadel/shared', () => ({
  getWingslabCustomerUrl: jest.fn(),
}));

describe('buildCustomerDeliveryUrl', () => {
  beforeEach(() => {
    jest.mocked(getWingslabCustomerUrl).mockReturnValue('http://127.0.0.1:3103');
  });

  it('keeps existing delivery links on the customer origin during migration', () => {
    expect(buildCustomerDeliveryUrl('delivery_token-123')).toBe(
      'http://127.0.0.1:3103/reparto/ver/delivery_token-123',
    );
  });

  it('encodes the token as one path segment', () => {
    expect(buildCustomerDeliveryUrl('token/with?reserved')).toBe(
      'http://127.0.0.1:3103/reparto/ver/token%2Fwith%3Freserved',
    );
  });
});
