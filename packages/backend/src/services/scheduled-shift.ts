import { isAtLeastMinutesAfterShiftOpen, scheduledDateFromLocalInput, scheduledLocalInputValue, type ScheduledShift } from '@sadel/shared';

/** Opening of the latest eligible shift, frozen when the checkout is created. */
export function scheduledShiftOpening(date: Date, shifts: ScheduledShift[]): Date | null {
  const local = scheduledLocalInputValue(date);
  if (!local) return null;
  const day = new Date(`${local.slice(0, 10)}T00:00:00Z`);
  const candidates: Date[] = [];
  for (const shift of shifts) {
    if (!isAtLeastMinutesAfterShiftOpen(date, [shift], 30)) continue;
    const openingDay = new Date(day);
    if (shift.dayOfWeek !== openingDay.getUTCDay()) openingDay.setUTCDate(openingDay.getUTCDate() - 1);
    const opening = scheduledDateFromLocalInput(`${openingDay.toISOString().slice(0, 10)}T${shift.openTime}`);
    if (opening && opening <= date) candidates.push(opening);
  }
  return candidates.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
}
