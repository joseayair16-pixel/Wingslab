import { Prisma } from '@prisma/client';
import { evaluateOperationalWindow, OperationalInterval, readOperationalWindow } from './restaurant-operational-history';

const at = (seconds: number) => new Date(seconds * 1000);
const interval = (start: number, end: number | null, overrides: Partial<OperationalInterval> = {}): OperationalInterval => ({
  startedAt: at(start), endedAt: end === null ? null : at(end),
  status: 'ACTIVE', isAcceptingOrders: false, isPaused: false, ...overrides,
});

describe('operational history coverage', () => {
  it('does not infer pre-migration history or gaps', () => {
    expect(evaluateOperationalWindow([interval(2, null)], at(1), at(4), at(5))).toEqual({ covered: false, wasOpen: null });
    expect(evaluateOperationalWindow([interval(1, 2), interval(3, null)], at(1), at(4), at(5))).toEqual({ covered: false, wasOpen: null });
  });
  it('records an opening even if the restaurant subsequently closed', () => {
    expect(evaluateOperationalWindow([
      interval(0, 2), interval(2, 3, { isAcceptingOrders: true }), interval(3, null),
    ], at(1), at(4), at(5))).toEqual({ covered: true, wasOpen: true });
  });
  it('requires active, accepting and not paused simultaneously', () => {
    expect(evaluateOperationalWindow([
      interval(0, 2, { isAcceptingOrders: true, isPaused: true }),
      interval(2, null, { isAcceptingOrders: true, status: 'SUSPENDED' }),
    ], at(1), at(4), at(5))).toEqual({ covered: true, wasOpen: false });
  });
  it('does not count an opening at the excluded end or predict the future', () => {
    expect(evaluateOperationalWindow([interval(0, 4), interval(4, null, { isAcceptingOrders: true })], at(1), at(4), at(5)))
      .toEqual({ covered: true, wasOpen: false });
    expect(evaluateOperationalWindow([interval(0, null)], at(1), at(6), at(5)))
      .toEqual({ covered: false, wasOpen: null });
  });
  it('locks the restaurant before reading the database clock and history', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ id: 'r1' }])
      .mockResolvedValueOnce([{ observedThrough: at(5) }])
      .mockResolvedValueOnce([interval(0, null)]);
    const result = await readOperationalWindow({ $queryRaw: query } as unknown as Prisma.TransactionClient, 'r1', at(1), at(4));
    expect(result).toEqual({ covered: true, wasOpen: false });
    expect(String(query.mock.calls[0][0])).toContain('FOR UPDATE');
    expect(query).toHaveBeenCalledTimes(3);
  });
});
