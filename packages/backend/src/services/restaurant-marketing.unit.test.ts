const mockState = { value: '' };
const mockTransaction = jest.fn();
const mockCustomerFindMany = jest.fn();
const mockSubscriptionFindFirst = jest.fn();
const mockSendPushNotification = jest.fn();
const mockIsVapidConfigured = jest.fn();

jest.mock('../config/database', () => ({
  prisma: {
    $transaction: (...args: unknown[]) => mockTransaction(...args),
    customer: { findMany: (...args: unknown[]) => mockCustomerFindMany(...args) },
    pushSubscription: { findFirst: (...args: unknown[]) => mockSubscriptionFindFirst(...args) },
    systemSetting: { findUnique: jest.fn(async () => ({ value: mockState.value })) },
  },
}));
jest.mock('./notification.service', () => ({
  isVapidConfigured: () => mockIsVapidConfigured(),
  sendPushNotification: (...args: unknown[]) => mockSendPushNotification(...args),
}));
jest.mock('./loyalty-runtime.service', () => ({ readProgram: jest.fn(), reconcileLoyalty: jest.fn() }));

import { deleteCampaign, sendCampaign } from './restaurant-marketing.service';

const campaign = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Aviso local',
  body: 'Mensaje aprobado',
  segment: 'subscribed' as const,
  targetUrl: '/',
  promoCode: null,
  status: 'DRAFT' as const,
  scheduledAt: null,
  recipientCount: 1,
  blockedReason: null,
  metrics: { sent: 0, failed: 0, opened: null, conversions: null, measurement: 'web_push' },
  createdAt: '2026-12-15T12:00:00.000Z',
  updatedAt: '2026-12-15T12:00:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState.value = JSON.stringify([campaign]);
  const tx = {
    $queryRawUnsafe: jest.fn(),
    systemSetting: {
      findUnique: jest.fn(async () => ({ value: mockState.value })),
      upsert: jest.fn(async ({ create, update }: { create: { value: string }; update: { value: string } }) => {
        mockState.value = update.value || create.value;
      }),
    },
  };
  mockTransaction.mockImplementation(async (callback: (value: typeof tx) => unknown) => callback(tx));
  mockCustomerFindMany.mockResolvedValue([{
    id: 'customer-1',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    orders: [],
    user: {
      id: 'user-1',
      pushSubscriptions: [{ id: 'subscription-1' }],
    },
  }]);
  mockSubscriptionFindFirst.mockResolvedValue({ id: 'subscription-1' });
  mockIsVapidConfigured.mockReturnValue(true);
  mockSendPushNotification.mockResolvedValue({ success: true, totalSent: 1, totalAttempted: 1 });
});

test('sends to active subscriptions based on general notification acceptance', async () => {
  const result = await sendCampaign(campaign.id);

  expect(mockCustomerFindMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { user: { status: 'ACTIVE', pushSubscriptions: { some: {} } } },
  }));
  expect(mockSubscriptionFindFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 'subscription-1', userId: 'user-1', user: { status: 'ACTIVE' } },
  }));
  expect(mockSendPushNotification).toHaveBeenCalledWith('user-1', expect.objectContaining({
    title: campaign.title,
    body: campaign.body,
    data: { url: '/', campaignId: campaign.id },
  }), { webSubscriptionId: 'subscription-1', skipRetryQueue: true, urgency: 'high' });
  expect(result).toMatchObject({ status: 'SENT', metrics: { sent: 1, failed: 0, measurement: 'web_push' } });
});

test('does not send or mutate campaign state if Web Push is unavailable', async () => {
  mockIsVapidConfigured.mockReturnValue(false);

  await expect(sendCampaign(campaign.id)).rejects.toMatchObject({ code: 'PUSH_PROVIDER_NOT_CONFIGURED', statusCode: 503 });

  expect(mockSendPushNotification).not.toHaveBeenCalled();
  expect(mockTransaction).not.toHaveBeenCalled();
});


test('deletes a cancelled campaign from the history', async () => {
  mockState.value = JSON.stringify([{ ...campaign, status: 'CANCELLED' }]);

  await expect(deleteCampaign(campaign.id)).resolves.toEqual({ id: campaign.id });

  expect(JSON.parse(mockState.value)).toEqual([]);
});

test('does not delete a campaign while it is sending', async () => {
  const sending = [{ ...campaign, status: 'SENDING' }];
  mockState.value = JSON.stringify(sending);

  await expect(deleteCampaign(campaign.id)).rejects.toMatchObject({ code: 'CAMPAIGN_SENDING', statusCode: 409 });
  expect(JSON.parse(mockState.value)).toEqual(sending);
});
