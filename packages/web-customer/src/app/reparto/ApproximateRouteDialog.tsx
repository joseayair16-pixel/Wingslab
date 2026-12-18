'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import DeliveryRouteMap from '../../components/DeliveryRouteMap';
import { ensureGoogleMapsScript } from '../../lib/googleMaps';

export default function ApproximateRouteDialog({ latitude, longitude, neighborhood, city, onClose }: {
  latitude: number; longitude: number; neighborhood: string; city: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [destination, setDestination] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const google = await ensureGoogleMapsScript();
      if (cancelled) return;
      if (!google?.maps?.Geocoder) { setError('No se pudo cargar el mapa. Intenta de nuevo más tarde.'); return; }
      try {
        const result = await new google.maps.Geocoder().geocode({ address: `${neighborhood}, ${city}` });
        const location = result.results?.[0]?.geometry?.location;
        const lat = location?.lat();
        const lng = location?.lng();
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Ubicación no disponible');
        if (!cancelled) setDestination({ lat, lng });
      } catch {
        if (!cancelled) setError('No se pudo localizar la zona de entrega.');
      }
    })();
    return () => { cancelled = true; };
  }, [neighborhood, city]);

  return <dialog ref={dialog} aria-labelledby="approximate-route-title" onClose={onClose}
    className="m-auto w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-[28px] bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-zinc-900 dark:text-white">
    <div className="flex items-start justify-between gap-3 p-5">
      <div><h2 id="approximate-route-title" className="text-lg font-bold">Ruta aproximada</h2>
        <p className="mt-1 text-sm text-neutral-500 dark:text-zinc-400">Del restaurante a {neighborhood}, {city}. No muestra la dirección exacta.</p></div>
      <button type="button" onClick={() => dialog.current?.close()} aria-label="Cerrar mapa" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 dark:bg-zinc-800"><X className="h-5 w-5" aria-hidden="true" /></button>
    </div>
    <div className="px-5 pb-5">
      {error ? <p role="alert" className="rounded-2xl bg-neutral-100 p-4 text-sm dark:bg-zinc-800">{error}</p>
        : destination ? <div className="overflow-hidden rounded-2xl"><DeliveryRouteMap origin={{ lat: latitude, lng: longitude, label: 'Restaurante WingsLab', kind: 'restaurant' }} destination={{ ...destination, label: 'Zona aproximada de entrega', kind: 'approximate' }} height={320} /></div>
          : <p role="status" className="rounded-2xl bg-neutral-100 p-4 text-sm dark:bg-zinc-800">Cargando mapa…</p>}
    </div>
  </dialog>;
}
