export type ScheduledShift = { dayOfWeek: number; openTime: string; closeTime: string; isClosed: boolean };

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Mexico_City', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function minutes(value: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function dateKey(date: Date): string {
  const p = Object.fromEntries(dateFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Formats a datetime-local value in the business timezone, independent of the device. */
export function scheduledLocalInputValue(date: Date): string {
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(dateTimeFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Interprets a datetime-local value as Mexico City wall time, not device-local time. */
export function scheduledDateFromLocalInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const target = Date.UTC(year, month - 1, day, hour, minute);
  const calendarCheck = new Date(target);
  if (calendarCheck.getUTCFullYear() !== year || calendarCheck.getUTCMonth() !== month - 1 ||
      calendarCheck.getUTCDate() !== day || calendarCheck.getUTCHours() !== hour || calendarCheck.getUTCMinutes() !== minute) return null;
  let instant = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(dateTimeFormatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    const adjustment = target - represented;
    instant += adjustment;
    if (adjustment === 0) return new Date(instant);
  }
  const result = new Date(instant);
  return scheduledLocalInputValue(result) === value ? result : null;
}

/** Shared business-hours rule for client feedback and authoritative API validation. */
export function isWithinScheduledBusinessHours(date: Date, shifts: ScheduledShift[]): boolean {
  if (!Number.isFinite(date.getTime())) return false;
  const parts = Object.fromEntries(timeFormatter.formatToParts(date).map(part => [part.type, part.value]));
  const day = weekdays[parts.weekday];
  const current = Number(parts.hour) * 60 + Number(parts.minute);
  return shifts.some(shift => {
    const open = minutes(shift.openTime);
    const close = minutes(shift.closeTime);
    if (shift.isClosed || open === null || close === null || shift.dayOfWeek < 0 || shift.dayOfWeek > 6) return false;
    if (close > open) return shift.dayOfWeek === day && current >= open && current < close;
    return (shift.dayOfWeek === day && current >= open) ||
      (shift.dayOfWeek === (day + 6) % 7 && current < close);
  });
}

/**
 * Dates customers may schedule: if a shift still opens later today, offer
 * today and the next service date; otherwise offer only the next service date.
 */
export function getAllowedScheduledDateKeys(shifts: ScheduledShift[], now = new Date()): string[] {
  if (!Number.isFinite(now.getTime()) || !shifts.length) return [];
  const dateParts = Object.fromEntries(dateFormatter.formatToParts(now).map(part => [part.type, part.value]));
  const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  const timeParts = Object.fromEntries(timeFormatter.formatToParts(now).map(part => [part.type, part.value]));
  const currentDay = weekdays[timeParts.weekday];
  const currentMinutes = Number(timeParts.hour) * 60 + Number(timeParts.minute);
  const validShifts = shifts.filter(shift => {
    const open = minutes(shift.openTime);
    const close = minutes(shift.closeTime);
    return !shift.isClosed && open !== null && close !== null && open !== close;
  });
  const hasUpcomingShiftToday = validShifts.some(shift =>
    shift.dayOfWeek === currentDay && minutes(shift.openTime)! > currentMinutes
  );

  const findNextServiceDate = (firstOffset: number): string | null => {
    const start = new Date(`${today}T00:00:00Z`);
    for (let offset = firstOffset; offset <= 7; offset += 1) {
      const day = new Date(start.getTime() + offset * 86_400_000);
      if (validShifts.some(shift => shift.dayOfWeek === day.getUTCDay())) {
        return day.toISOString().slice(0, 10);
      }
    }
    return null;
  };

  if (hasUpcomingShiftToday) {
    const nextServiceDate = findNextServiceDate(1);
    return nextServiceDate ? [today, nextServiceDate] : [today];
  }
  const nextServiceDate = findNextServiceDate(1);
  return nextServiceDate ? [nextServiceDate] : [];
}

/** Enforce the same 30-minute opening buffer in API validation and the UI. */
export function isAtLeastMinutesAfterShiftOpen(
  date: Date,
  shifts: ScheduledShift[],
  bufferMinutes = 30,
): boolean {
  if (!Number.isFinite(date.getTime())) return false;
  const parts = Object.fromEntries(timeFormatter.formatToParts(date).map(part => [part.type, part.value]));
  const day = weekdays[parts.weekday];
  const current = Number(parts.hour) * 60 + Number(parts.minute);
  const yesterday = (day + 6) % 7;
  return shifts.some(shift => {
    if (shift.isClosed) return false;
    const open = minutes(shift.openTime);
    const close = minutes(shift.closeTime);
    if (open === null || close === null || open === close) return false;
    if (shift.dayOfWeek === day) {
      if (close > open) return current >= open + bufferMinutes && current < close;
      return current >= open + bufferMinutes;
    }
    return shift.dayOfWeek === yesterday && close < open &&
      current < close && current + 1_440 >= open + bufferMinutes;
  });
}

/** Validate an appointment minute against a fixed wall-clock interval. */
export function isOnScheduledMinuteInterval(date: Date, intervalMinutes = 10): boolean {
  if (!Number.isFinite(date.getTime()) || !Number.isInteger(intervalMinutes) || intervalMinutes < 1) return false;
  const parts = Object.fromEntries(timeFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return Number(parts.minute) % intervalMinutes === 0;
}

/** True only for one of the customer-facing schedule dates. */
export function isAllowedScheduledDay(date: Date, shifts: ScheduledShift[], now = new Date()): boolean {
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) return false;
  return getAllowedScheduledDateKeys(shifts, now).includes(dateKey(date));
}
