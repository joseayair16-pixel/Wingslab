import { scheduledDateFromLocalInput, scheduledLocalInputValue } from '@sadel/shared';

export function mexicoCityDateInputValue(date: Date): string {
  return scheduledLocalInputValue(date).slice(0, 10);
}

export function mexicoCityTimeInputValue(date: Date): string {
  return scheduledLocalInputValue(date).slice(11, 16);
}

/** Convert a wall-clock date/time in Mexico City to an absolute instant. */
export function mexicoCityWallTimeToDate(dateValue: string, timeValue: string): Date {
  return scheduledDateFromLocalInput(`${dateValue}T${timeValue}`) ?? new Date(Number.NaN);
}
