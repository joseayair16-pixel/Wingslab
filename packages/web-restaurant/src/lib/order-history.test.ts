import { historyRange } from './order-history';

describe('rangos del historial', () => {
  const now = new Date('2026-03-01T18:00:00Z');

  it('incluye hoy en los últimos 30 días, incluso al cruzar meses', () => {
    expect(historyRange('30', now)).toEqual({ from: '2026-01-31', to: '2026-03-01' });
  });

  it('calcula ayer, semana desde lunes y mes en fecha de México', () => {
    expect(historyRange('today', now)).toEqual({ from: '2026-03-01', to: '2026-03-01' });
    expect(historyRange('yesterday', now)).toEqual({ from: '2026-02-28', to: '2026-02-28' });
    expect(historyRange('week', now)).toEqual({ from: '2026-02-23', to: '2026-03-01' });
    expect(historyRange('month', now)).toEqual({ from: '2026-03-01', to: '2026-03-01' });
  });

  it('usa la fecha de Ciudad de México cerca de medianoche UTC', () => {
    expect(historyRange('today', new Date('2026-03-01T02:00:00Z'))).toEqual({
      from: '2026-02-28', to: '2026-02-28',
    });
  });
});
