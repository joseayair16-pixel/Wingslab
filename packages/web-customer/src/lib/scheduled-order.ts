import {
  getAllowedScheduledDateKeys,
  isAllowedScheduledDay,
  isAtLeastMinutesAfterShiftOpen,
  isOnScheduledMinuteInterval,
  isWithinScheduledBusinessHours,
  scheduledDateFromLocalInput,
  scheduledLocalInputValue,
  type ScheduledShift,
} from '@sadel/shared';

export type ScheduleShift = ScheduledShift;
export { scheduledDateFromLocalInput, scheduledLocalInputValue };

/** Same Mexico City business-hours boundaries as the order API. */
export const isScheduledTimeInHours = isWithinScheduledBusinessHours;

export function scheduledTimeError(value: string, shifts: ScheduleShift[], now = Date.now()): string | null {
  const date = new Date(value);
  const time = date.getTime();
  if (!value || !Number.isFinite(time)) return 'Selecciona una fecha y hora.';
  if (time < now + 15 * 60_000) return 'Elige una hora con al menos 15 minutos de anticipación.';
  if (time > now + 14 * 24 * 60 * 60_000) return 'Elige una fecha dentro de los próximos 14 días.';
  if (!isScheduledTimeInHours(date, shifts)) return 'Elige una hora dentro del horario de atención.';
  if (!isAtLeastMinutesAfterShiftOpen(date, shifts, 30)) {
    return 'La primera hora disponible es 30 minutos después de la apertura.';
  }
  if (!isOnScheduledMinuteInterval(date, 10)) return 'Elige minutos en intervalos de 10.';
  if (!isAllowedScheduledDay(date, shifts, new Date(now))) return 'Elige hoy o el próximo día de apertura.';
  return null;
}

/** Returns valid 10-minute schedule slots for one Mexico City service date. */
export function scheduledTimeOptions(dateKey: string, shifts: ScheduleShift[], now = new Date()): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isFinite(now.getTime())) return [];
  const options: string[] = [];
  for (let minuteOfDay = 0; minuteOfDay < 1_440; minuteOfDay += 10) {
    const time = `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`;
    const instant = scheduledDateFromLocalInput(`${dateKey}T${time}`);
    if (!instant) continue;
    if (!scheduledTimeError(instant.toISOString(), shifts, now.getTime())) options.push(time);
  }
  return options;
}

/** Earliest valid 10-minute slot on the next service date(s). */
export function nextScheduledTime(shifts: ScheduleShift[], now = new Date()): Date | null {
  if (!shifts.length || !Number.isFinite(now.getTime())) return null;
  const dateKeys = getAllowedScheduledDateKeys(shifts, now);
  for (const dateKey of dateKeys) {
    const firstTime = scheduledTimeOptions(dateKey, shifts, now)[0];
    if (firstTime) return scheduledDateFromLocalInput(`${dateKey}T${firstTime}`);
  }
  return null;
}
