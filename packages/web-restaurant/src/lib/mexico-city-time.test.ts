import {
  mexicoCityDateInputValue,
  mexicoCityTimeInputValue,
  mexicoCityWallTimeToDate,
} from './mexico-city-time';

describe('Mexico City wall-clock helpers', () => {
  it('builds date and time input values in the business timezone', () => {
    const instant = new Date('2026-12-15T05:30:00.000Z');
    expect(mexicoCityDateInputValue(instant)).toBe('2026-12-14');
    expect(mexicoCityTimeInputValue(instant)).toBe('23:30');
  });

  it('converts a business wall time to the matching instant', () => {
    expect(mexicoCityWallTimeToDate('2026-12-14', '23:30').toISOString())
      .toBe('2026-12-15T05:30:00.000Z');
  });
});
