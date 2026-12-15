import {
  isScheduledTimeInHours, nextScheduledTime, scheduledDateFromLocalInput,
  scheduledLocalInputValue, scheduledTimeError, scheduledTimeOptions, type ScheduleShift,
} from './scheduled-order';
import { getAllowedScheduledDateKeys } from '@sadel/shared';

const shift = (dayOfWeek: number, openTime: string, closeTime: string): ScheduleShift =>
  ({ dayOfWeek, openTime, closeTime, isClosed: false });

it('elige la apertura de hoy si aún no abre', () => {
  expect(nextScheduledTime([shift(0, '12:00', '22:00')], new Date('2026-12-13T16:00:00Z'))?.toISOString())
    .toBe('2026-12-13T18:30:00.000Z');
});

it('salta días cerrados y encuentra la apertura del martes', () => {
  expect(nextScheduledTime([shift(2, '12:00', '22:00')], new Date('2026-12-14T05:00:00Z'))?.toISOString())
    .toBe('2026-12-15T18:30:00.000Z');
});

it('contempla turnos nocturnos y respeta el cierre exclusivo', () => {
  const shifts = [shift(0, '22:00', '02:00')];
  expect(isScheduledTimeInHours(new Date('2026-12-14T07:59:00Z'), shifts)).toBe(true);
  expect(isScheduledTimeInHours(new Date('2026-12-14T08:00:00Z'), shifts)).toBe(false);
});

it('no propone horarios inexistentes ni turnos ya terminados', () => {
  expect(nextScheduledTime([], new Date('2026-12-13T18:00:00Z'))).toBeNull();
  expect(nextScheduledTime([{ ...shift(0, '12:00', '22:00'), isClosed: true }], new Date('2026-12-13T18:00:00Z'))).toBeNull();
});

it('deja margen de al menos 15 minutos', () => {
  const now = new Date('2026-12-13T18:00:35Z');
  const next = nextScheduledTime([shift(0, '12:00', '22:00')], now)!;
  expect(next.getTime() - now.getTime()).toBeGreaterThanOrEqual(15 * 60_000);
});

it('cuando está cerrado no propone una hora dentro de un turno que ya empezó', () => {
  const now = new Date('2026-12-14T06:32:00Z'); // lunes, 00:32 en CDMX
  const next = nextScheduledTime([shift(1, '00:20', '23:59'), shift(2, '00:20', '23:59')], now);
  expect(next?.toISOString()).toBe('2026-12-15T06:50:00.000Z'); // martes, 00:50
});

it('propone la apertura de hoy cuando todavía no inicia el turno', () => {
  const now = new Date('2026-12-14T05:00:00Z'); // lunes, 23:00 del domingo
  const next = nextScheduledTime([shift(1, '00:20', '23:59')], now);
  expect(next?.toISOString()).toBe('2026-12-14T06:50:00.000Z'); // lunes, 00:50
});

it('solo ofrece dos fechas: hoy si abre más tarde y la siguiente apertura', () => {
  const now = new Date('2026-12-14T12:00:00Z'); // lunes, 06:00 CDMX
  const hours = [shift(1, '07:00', '23:00'), shift(2, '08:00', '22:00')];
  expect(getAllowedScheduledDateKeys(hours, now)).toEqual(['2026-12-14', '2026-12-15']);
});

it('si la apertura de hoy ya pasó, ofrece solo la próxima fecha de apertura', () => {
  const now = new Date('2026-12-14T14:00:00Z'); // lunes, 08:00 CDMX
  const hours = [shift(1, '07:00', '23:00'), shift(3, '08:00', '22:00')];
  expect(getAllowedScheduledDateKeys(hours, now)).toEqual(['2026-12-16']);
});

it('genera minutos de 10 en 10, desde apertura + 30 y antes del cierre', () => {
  const hours = [shift(1, '07:00', '09:00')];
  const now = Date.parse('2026-12-14T12:00:00Z');
  expect(scheduledTimeOptions('2026-12-14', hours, new Date(now))).toEqual([
    '07:30', '07:40', '07:50',
    '08:00', '08:10', '08:20', '08:30', '08:40', '08:50',
  ]);
  expect(scheduledTimeError('2026-12-14T13:15:00.000Z', hours, now)).toMatch(/30 minutos después/);
  expect(scheduledTimeError('2026-12-14T13:35:00.000Z', hours, now)).toMatch(/intervalos de 10/);
  expect(scheduledTimeError('2026-12-14T13:30:00.000Z', hours, now)).toBeNull();
});

it('redondea hacia arriba al siguiente minuto terminado en cero tras la apertura + 30', () => {
  const now = new Date('2026-12-14T05:00:00Z');
  expect(scheduledTimeOptions('2026-12-14', [shift(1, '00:01', '02:00')], now)[0]).toBe('00:40');
});

it('interpreta y muestra datetime-local en Ciudad de México, independientemente de la zona del dispositivo', () => {
  const instant = scheduledDateFromLocalInput('2026-12-13T12:00');
  expect(instant?.toISOString()).toBe('2026-12-13T18:00:00.000Z');
  expect(scheduledLocalInputValue(new Date('2026-12-13T18:00:00.000Z'))).toBe('2026-12-13T12:00');
  expect(scheduledDateFromLocalInput('2026-02-31T12:00')).toBeNull();
});

it('rechaza pasado, fuera de horario y fechas superiores a 14 días', () => {
  const now = Date.parse('2026-12-13T17:30:00Z');
  const hours = [shift(0, '12:00', '22:00')];
  expect(scheduledTimeError('2026-12-13T17:00:00Z', hours, now)).toMatch(/15 minutos/);
  expect(scheduledTimeError('2026-12-14T05:00:00Z', hours, now)).toMatch(/horario/);
  expect(scheduledTimeError('2026-12-28T18:00:00Z', hours, now)).toMatch(/14 días/);
  expect(scheduledTimeError('2026-12-13T18:30:00Z', hours, now)).toBeNull();
});

it('permite hoy o el siguiente día de apertura, no semanas posteriores', () => {
  const now = Date.parse('2026-12-13T16:00:00Z');
  const hours = [shift(0, '12:00', '22:00'), shift(2, '12:00', '22:00')];
  expect(scheduledTimeError('2026-12-13T18:30:00Z', hours, now)).toBeNull();
  expect(scheduledTimeError('2026-12-15T18:30:00Z', hours, now)).toBeNull();
  expect(scheduledTimeError('2026-12-20T18:30:00Z', hours, now)).toMatch(/próximo día/);
});
