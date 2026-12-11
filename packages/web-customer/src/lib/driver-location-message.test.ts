import { describe, expect, it } from '@jest/globals';
import { driverLocationErrorMessage } from './driver-location-message';

describe('avisos de GPS de cuenta', () => {
  it.each([
    [1, 'Permiso de ubicación denegado'],
    [2, 'GPS no disponible'],
    [3, 'tardó demasiado'],
    [99, 'No se pudo obtener la ubicación'],
  ])('describe el error simulado %s sin exponer datos del navegador', (code, expected) => {
    const simulatedError = { code, message: 'token-secreto 19.123456,-99.123456' };
    const message = driverLocationErrorMessage(simulatedError.code);
    expect(message).toContain(expected);
    expect(message).not.toContain(simulatedError.message);
    expect(message).not.toMatch(/token-secreto|19\.123456|-99\.123456/);
  });
});
