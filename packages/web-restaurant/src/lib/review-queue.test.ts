import { reviewQueueIds, type ReviewQueueOrder } from './review-queue';

const order = (id: string, queued: boolean | null, eligible: boolean | null, position: number | null, status = 'PENDING'): ReviewQueueOrder =>
  ({ id, status, reviewQueue: { queued, eligible, position } });

describe('authoritative review queue', () => {
  it('shows only the server head first, regardless of list or creation order', () => {
    const orders = [order('older-closed', false, false, null), order('second', true, false, 2), order('head', true, true, 1)];
    expect(reviewQueueIds({ available: true, headOrderId: 'head' }, orders)).toEqual(['head', 'second']);
  });

  it('fails closed on reload with missing, unavailable or unknown queue data', () => {
    const orders = [order('a', true, true, 1)];
    expect(reviewQueueIds(undefined, orders)).toEqual([]);
    expect(reviewQueueIds({ available: false, headOrderId: 'a' }, orders)).toEqual([]);
    expect(reviewQueueIds({ available: true, headOrderId: null }, orders)).toEqual([]);
    expect(reviewQueueIds({ available: true, headOrderId: 'missing' }, orders)).toEqual([]);
    expect(reviewQueueIds({ available: true, headOrderId: 'a' }, [order('a', null, null, null)])).toEqual([]);
  });

  it('never promotes a later order if the head is unreleased or no longer pending', () => {
    const queue = { available: true, headOrderId: 'a' };
    expect(reviewQueueIds(queue, [order('a', false, false, null), order('b', true, false, 2)])).toEqual([]);
    expect(reviewQueueIds(queue, [order('a', true, true, 1, 'PREPARING'), order('b', true, false, 2)])).toEqual([]);
  });

  it('changes head only after a new authoritative snapshot, including release after socket reconnect', () => {
    const before = [order('scheduled', false, false, null), order('normal', true, true, 1)];
    expect(reviewQueueIds({ available: true, headOrderId: 'normal' }, before)).toEqual(['normal']);
    const after = [order('scheduled', true, true, 1), order('normal', true, false, 2)];
    expect(reviewQueueIds({ available: true, headOrderId: 'scheduled' }, after)).toEqual(['scheduled', 'normal']);
  });
});
