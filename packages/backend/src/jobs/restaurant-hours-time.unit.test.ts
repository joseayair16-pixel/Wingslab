import { getMexicoCityTimeInfo, getMexicoDateKey } from './restaurant-hours-time';

test.each([
  ['2026-01-01T05:59:00Z', 3, '23:59', '2025-12-31'],
  ['2026-01-01T06:00:00Z', 4, '00:00', '2026-01-01'],
  ['2026-06-15T18:30:00Z', 1, '12:30', '2026-06-15'],
])('conserva la fecha y hora de Ciudad de México en %s', (instant, day, time, dateKey) => {
  const date = new Date(instant);
  expect(getMexicoCityTimeInfo(date)).toEqual({
    currentDay: day,
    currentTime: time,
    nowMins: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)),
  });
  expect(getMexicoDateKey(date)).toBe(dateKey);
});

test('reutiliza los formateadores en llamadas sucesivas', () => {
  const constructor = jest.spyOn(Intl, 'DateTimeFormat');
  try {
    for (let i = 0; i < 5; i++) {
      getMexicoCityTimeInfo(new Date('2026-01-01T06:00:00Z'));
      getMexicoDateKey(new Date('2026-01-01T06:00:00Z'));
    }
    expect(constructor).not.toHaveBeenCalled();
  } finally {
    constructor.mockRestore();
  }
});
