export type HistoryPeriod = '30' | 'today' | 'yesterday' | 'week' | 'month' | 'custom';

const mexicoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function historyRange(period: Exclude<HistoryPeriod, 'custom'>, now = new Date()) {
  const parts = Object.fromEntries(mexicoDateFormatter.formatToParts(now).map(part => [part.type, part.value]));
  const end = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const start = new Date(end);
  if (period === '30') start.setUTCDate(start.getUTCDate() - 29);
  if (period === 'yesterday') { start.setUTCDate(start.getUTCDate() - 1); end.setUTCDate(end.getUTCDate() - 1); }
  if (period === 'week') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (period === 'month') start.setUTCDate(1);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
