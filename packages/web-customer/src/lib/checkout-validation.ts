import { scheduledTimeError, type ScheduleShift } from './scheduled-order';

/**
 * The cart allows scheduling while the restaurant is closed. Keep the
 * checkout gate aligned with that rule and revalidate the timestamp before
 * enabling payment/submission.
 */
export function restaurantAvailabilityValidationMessage(
  isOpen: boolean,
  scheduledDeliveryAt: string | null | undefined,
  operatingHours: ScheduleShift[],
  now = Date.now(),
): string | null {
  if (isOpen) {
    return scheduledDeliveryAt
      ? 'El restaurante ya abrió. Regresa al carrito y actualiza el horario del pedido.'
      : null;
  }

  if (!scheduledDeliveryAt) {
    return 'El restaurante está cerrado. Regresa al carrito para elegir una fecha y hora.';
  }

  return scheduledTimeError(scheduledDeliveryAt, operatingHours, now);
}
