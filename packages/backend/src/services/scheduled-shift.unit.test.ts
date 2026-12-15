import { scheduledShiftOpening } from './scheduled-shift';

const shift = (dayOfWeek: number, openTime: string, closeTime: string, isClosed = false) =>
  ({ dayOfWeek, openTime, closeTime, isClosed });

test('elige el turno correspondiente y no el primero del día', () => {
  expect(scheduledShiftOpening(new Date('2026-12-14T23:00:00Z'), [
    shift(1, '08:00', '12:00'), shift(1, '16:00', '22:00'),
  ])).toEqual(new Date('2026-12-14T22:00:00Z'));
});

test('la madrugada conserva la apertura del día anterior incluso al cambiar de semana', () => {
  expect(scheduledShiftOpening(new Date('2026-12-14T07:00:00Z'), [
    shift(0, '22:00', '02:00'),
  ])).toEqual(new Date('2026-12-14T04:00:00Z'));
});

test('en turnos solapados elige la apertura elegible más reciente', () => {
  expect(scheduledShiftOpening(new Date('2026-12-14T17:00:00Z'), [
    shift(1, '08:00', '14:00'), shift(1, '10:00', '13:00'),
  ])).toEqual(new Date('2026-12-14T16:00:00Z'));
});

test('ignora turnos cerrados, inválidos o fuera de la ventana de 30 minutos', () => {
  const date = new Date('2026-12-14T14:20:00Z');
  expect(scheduledShiftOpening(date, [
    shift(1, '07:00', '10:00', true), shift(1, '08:00', '10:00'),
    shift(1, '08:00', '08:00'), shift(1, '99:00', '10:00'),
  ])).toBeNull();
});
