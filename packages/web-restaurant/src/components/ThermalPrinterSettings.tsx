'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  isNativePlatform,
  listPairedThermalPrinters,
  printThermalText,
  type PairedThermalPrinter,
} from '../lib/native';
import { buildPrinterTestTicket, type ThermalPaperWidth } from '../utils/thermalTicket';
import {
  THERMAL_PAPER_WIDTH_KEY,
  THERMAL_PRINTER_KEY,
  THERMAL_PRINTER_NAME_KEY,
} from '../lib/thermal-printer';

type StoreInfo = { name: string; address?: string | null; phone?: string | null };

type Status = { tone: 'info' | 'ok' | 'error'; message: string } | null;

function readLocal(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeLocal(key: string, value: string): boolean {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function describeError(error: unknown): string {
  const message = (error as { message?: unknown })?.message;
  if (typeof message === 'string' && message.trim()) {
    const clean = message.replace(/^Error(?: invoking [^:]+)?:\s*/i, '').trim();
    return clean || 'No se pudo completar la operación.';
  }
  return 'No se pudo completar la operación.';
}

export default function ThermalPrinterSettings({ store }: { store: StoreInfo }) {
  // La detección nativa solo puede hacerse en el cliente: hacerlo durante el
  // render producía diferencias de hidratación entre servidor y WebView.
  const [native, setNative] = useState(false);
  const [devices, setDevices] = useState<PairedThermalPrinter[]>([]);
  const [selected, setSelected] = useState('');
  const [selectedName, setSelectedName] = useState('');
  const [status, setStatus] = useState<Status>(null);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setNative(isNativePlatform());
    setSelected(readLocal(THERMAL_PRINTER_KEY));
    setSelectedName(readLocal(THERMAL_PRINTER_NAME_KEY));
  }, []);

  const paperWidth = (): ThermalPaperWidth => (readLocal(THERMAL_PAPER_WIDTH_KEY) === '58' ? '58mm' : '80mm');

  const refresh = useCallback(async () => {
    setLoading(true);
    setStatus(null);
    try {
      const result = await listPairedThermalPrinters();
      setDevices(result.devices);
      if (!result.enabled) {
        setStatus({ tone: 'error', message: 'El Bluetooth del teléfono está apagado. Actívalo y vuelve a buscar.' });
      } else if (!result.devices.length) {
        setStatus({ tone: 'error', message: 'No hay impresoras Bluetooth clásicas emparejadas. Empareja la tuya en Ajustes de Android y vuelve a buscar.' });
      } else {
        setStatus({ tone: 'ok', message: `${result.devices.length} dispositivo(s) disponible(s).` });
      }
    } catch (error) {
      setStatus({ tone: 'error', message: describeError(error) });
    } finally {
      setLoading(false);
    }
  }, []);

  // Al abrir los ajustes en Android se listan las impresoras ya emparejadas.
  useEffect(() => {
    if (native) void refresh();
  }, [native, refresh]);

  if (!native) {
    return (
      <p className="mt-4 border-t border-neutral-200 pt-4 text-xs text-neutral-500">
        La impresión directa por Bluetooth requiere la app Android actualizada. Desde el navegador se abre el
        diálogo de impresión del sistema.
      </p>
    );
  }

  const choose = (address: string) => {
    const device = devices.find((item) => item.address === address);
    const ok = writeLocal(THERMAL_PRINTER_KEY, address) && writeLocal(THERMAL_PRINTER_NAME_KEY, device?.name || '');
    if (!ok) {
      setStatus({ tone: 'error', message: 'No se pudo guardar la impresora en este teléfono.' });
      return;
    }
    setSelected(address);
    setSelectedName(device?.name || '');
    setStatus(address
      ? { tone: 'ok', message: `Las comandas se imprimirán en ${device?.name || address}.` }
      : { tone: 'info', message: 'Se usará el diálogo de impresión de Android.' });
  };

  const testPrint = async () => {
    if (!selected) return;
    setTesting(true);
    setStatus(null);
    try {
      await printThermalText(selected, buildPrinterTestTicket(store, { paperWidth: paperWidth() }));
      setStatus({ tone: 'ok', message: 'Prueba enviada. Si no salió, revisa que esté encendida y con papel.' });
    } catch (error) {
      setStatus({ tone: 'error', message: describeError(error) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mt-4 border-t border-neutral-200 pt-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-neutral-900">Impresora Bluetooth</p>
          <p className="mt-0.5 text-xs text-neutral-500">
            Empareja una impresora térmica ESC/POS (58 u 80 mm) en Ajustes de Android. Se usa el perfil
            Bluetooth clásico, el común en equipos portátiles.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void refresh()}
          className="shrink-0 rounded-xl border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 disabled:opacity-50"
        >
          {loading ? 'Buscando…' : 'Buscar'}
        </button>
      </div>

      {devices.length > 0 && (
        <label className="mt-3 block text-xs font-semibold text-neutral-600">
          Impresora de este teléfono
          <select
            aria-label="Impresora Bluetooth"
            value={selected}
            onChange={(event) => choose(event.target.value)}
            className="mt-1 block w-full rounded-xl border border-neutral-300 bg-white p-3 text-sm font-normal text-neutral-900"
          >
            <option value="">Diálogo de impresión de Android</option>
            {devices.map((device) => (
              <option key={device.address} value={device.address}>
                {device.name} · {device.address}
              </option>
            ))}
          </select>
        </label>
      )}

      {selected && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={testing}
            onClick={() => void testPrint()}
            className="rounded-xl bg-neutral-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {testing ? 'Enviando…' : 'Imprimir prueba'}
          </button>
          <button type="button" onClick={() => choose('')} className="text-xs font-semibold text-neutral-500 underline">
            Dejar de usar esta impresora
          </button>
          {selectedName && <span className="text-xs text-neutral-500">Activa: {selectedName}</span>}
        </div>
      )}

      {selected && devices.length > 0 && !devices.some((device) => device.address === selected) && (
        <p className="mt-2 text-xs font-medium text-amber-700">
          La impresora guardada ya no está emparejada en este teléfono. Vuelve a emparejarla en Android o elige otra.
        </p>
      )}

      {status && (
        <p
          role="status"
          aria-live="polite"
          className={`mt-2 text-xs font-medium ${
            status.tone === 'error' ? 'text-rose-700' : status.tone === 'ok' ? 'text-emerald-700' : 'text-neutral-600'
          }`}
        >
          {status.message}
        </p>
      )}
    </div>
  );
}
