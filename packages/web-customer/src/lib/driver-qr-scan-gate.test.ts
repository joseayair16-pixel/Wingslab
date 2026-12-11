import { describe, expect, it } from '@jest/globals';
import { DriverQrScanGate } from './driver-qr-scan-gate';

describe('control de fotogramas QR', () => {
  it('bloquea duplicados pendientes y después del error hasta reintentar explícitamente', () => {
    const gate = new DriverQrScanGate();
    expect(gate.begin()).toBe(true);
    expect(gate.begin()).toBe(false);
    gate.finish(false);
    expect(gate.begin()).toBe(false);
    gate.retry();
    expect(gate.begin()).toBe(true);
    expect(gate.begin()).toBe(false);
    gate.finish(true);
    expect(gate.begin()).toBe(true);
  });

  it('reintentar mientras hay una solicitud no habilita una segunda solicitud', () => {
    const gate = new DriverQrScanGate();
    expect(gate.begin()).toBe(true);
    gate.retry();
    expect(gate.begin()).toBe(false);
    gate.finish(false);
    expect(gate.begin()).toBe(false);
  });
});
