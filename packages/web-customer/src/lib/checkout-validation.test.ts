import { restaurantAvailabilityValidationMessage } from './checkout-validation';

const NOW = Date.parse('2026-12-14T12:00:00.000Z'); // lunes, 06:00 en CDMX
const HOURS = [{ dayOfWeek: 1, openTime: '07:00', closeTime: '23:00', isClosed: false }];
const SCHEDULED = '2026-12-14T14:00:00.000Z'; // lunes, 08:00 en CDMX

describe('checkout restaurant availability', () => {
  it('allows a regular order while the restaurant is open', () => {
    expect(restaurantAvailabilityValidationMessage(true, null, HOURS, NOW)).toBeNull();
  });

  it('allows a closed restaurant when a valid schedule was selected in the cart', () => {
    expect(restaurantAvailabilityValidationMessage(false, SCHEDULED, HOURS, NOW)).toBeNull();
  });

  it('requires scheduling when the restaurant is closed', () => {
    expect(restaurantAvailabilityValidationMessage(false, null, HOURS, NOW))
      .toMatch(/cerrado.*fecha y hora/i);
  });

  it('revalidates the schedule instead of letting an invalid date reach payment', () => {
    expect(restaurantAvailabilityValidationMessage(false, '2026-12-15T05:30:00.000Z', HOURS, NOW))
      .toMatch(/horario de atención/i);
  });

  it('asks the customer to update a schedule if the restaurant opens before checkout', () => {
    expect(restaurantAvailabilityValidationMessage(true, SCHEDULED, HOURS, NOW))
      .toMatch(/ya abrió/i);
  });
});
