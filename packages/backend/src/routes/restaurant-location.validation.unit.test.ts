import { restaurantLiveLocationSchema } from './restaurant-orders.routes';
import { restaurantProfileSchema } from './restaurant-panel.routes';

describe('restaurant live-location coordinate validation', () => {
  test.each([
    { coords: [19.4326, -99.1332] },
    { coords: [-90, 180] },
    { coords: [90, -180] },
  ])('accepts valid coordinate pair %j', input => {
    expect(restaurantLiveLocationSchema.safeParse(input).success).toBe(true);
  });

  test.each([
    { coords: [Number.NaN, 0] },
    { coords: [0, Number.POSITIVE_INFINITY] },
    { coords: [-90.01, 0] },
    { coords: [90.01, 0] },
    { coords: [0, -180.01] },
    { coords: [0, 180.01] },
    { coords: ['19.4', '-99.1'] },
    { coords: [19.4] },
    { coords: [19.4, -99.1, 0] },
  ])('rejects invalid coordinate pair %j', input => {
    expect(restaurantLiveLocationSchema.safeParse(input).success).toBe(false);
  });
});

describe('restaurant profile coordinate validation', () => {
  test.each([
    { latitude: 90, longitude: 180 },
    { latitude: -90, longitude: -180 },
  ])('accepts boundary coordinate pair %j', input => {
    expect(restaurantProfileSchema.safeParse(input).success).toBe(true);
  });

  test.each([
    { latitude: Number.NaN, longitude: 0 },
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 181 },
    { latitude: 0 },
    { longitude: 0 },
  ])('rejects invalid or partial coordinate pair %j', input => {
    expect(restaurantProfileSchema.safeParse(input).success).toBe(false);
  });

  test.each(['cards', 'list'])('accepts menu layout %s', (menuLayout) => {
    expect(restaurantProfileSchema.safeParse({ menuLayout }).success).toBe(true);
  });

  test.each(['grid', 'compact', '', 1])('rejects unsupported menu layout %j', (menuLayout) => {
    expect(restaurantProfileSchema.safeParse({ menuLayout }).success).toBe(false);
  });
});
