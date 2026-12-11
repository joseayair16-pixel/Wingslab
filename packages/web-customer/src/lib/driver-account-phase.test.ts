import { describe, expect, it } from '@jest/globals';
import { driverAccountPhase } from './driver-account-phase';

describe('fases de entrega de cuenta', () => {
  it.each([
    ['PREPARING', 'preparing'],
    ['READY', 'pickup'],
    ['IN_TRANSIT', 'transit'],
    ['PICKED_UP', 'waiting'],
    ['desconocido', 'waiting'],
  ])('%s solo habilita la fase %s', (status, phase) => {
    expect(driverAccountPhase(status)).toBe(phase);
  });
});
