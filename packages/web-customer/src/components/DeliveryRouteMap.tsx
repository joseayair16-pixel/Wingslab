'use client';
import { computeDrivingRoute } from '../lib/routes';

/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */

import { useEffect, useRef, useState } from 'react';
import { ensureGoogleMapsScript, getGoogleMaps } from '../lib/googleMaps';
import { buildDriverMapIcon } from '../lib/driver-map-icon';

export type MapPointKind = 'restaurant' | 'delivery' | 'approximate' | 'other';

export type MapPoint = {
  lat: number;
  lng: number;
  label: string;
  kind?: MapPointKind;
  emoji?: string;
  color?: string;
};

type Props = {
  origin: MapPoint | null;
  destination: MapPoint;
  userPos?: { lat: number; lng: number } | null;
  height?: number;
};

const MAP_STYLES: unknown[] = [
  { elementType: 'geometry', stylers: [{ color: '#f7f3ea' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8577' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#f7f3ea' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#dcd6c8' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.arterial', elementType: 'labels.text.fill', stylers: [{ color: '#a89f8a' }] },
  { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#a89f8a' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#d3e0f0' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#a3b4c9' }] },
];

const PIN_STYLES: Record<MapPointKind, { color: string; icon: string }> = {
  restaurant: {
    color: '#bb0a0e',
    icon: '<path d="M12 18l2-6h16l2 6"/><path d="M14 18v11h16V18"/><path d="M19 29v-6h6v6"/><path d="M12 18h20"/>',
  },
  delivery: {
    color: '#1d4ed8',
    icon: '<path d="M12 23l10-8 10 8"/><path d="M15 21v9h14v-9"/><path d="M20 30v-6h4v6"/>',
  },
  approximate: {
    color: '#1d4ed8',
    icon: '<path d="M12 23l10-8 10 8"/><path d="M15 21v9h14v-9"/><path d="M20 30v-6h4v6"/>',
  },
  other: {
    color: '#ef4444',
    icon: '<circle cx="22" cy="21" r="4"/>',
  },
};

function pointKind(point: MapPoint): MapPointKind {
  if (point.kind) return point.kind;
  if (point.emoji === '🏪') return 'restaurant';
  if (point.emoji === '🏠') return 'delivery';
  return 'other';
}

function buildPinIcon(google: any, kind: MapPointKind, fallbackColor?: string) {
  const style = PIN_STYLES[kind];
  const color = kind === 'other' && fallbackColor ? fallbackColor : style.color;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="56" viewBox="0 0 44 56"><path d="M22 1.5C10.7 1.5 1.5 10.7 1.5 22c0 11.2 16.5 29 19.4 32a1.5 1.5 0 0 0 2.2 0c2.9-3 19.4-20.8 19.4-32C42.5 10.7 33.3 1.5 22 1.5Z" fill="${color}" stroke="#ffffff" stroke-width="2.2"/><circle cx="22" cy="21" r="14" fill="#ffffff"/><g fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${style.icon}</g></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    size: new google.maps.Size(44, 56),
    anchor: new google.maps.Point(22, 52),
  };
}

export default function DeliveryRouteMap({ origin, destination, userPos, height = 200 }: Props) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const userMarkerRef = useRef<any>(null);
  const [google, setGoogle] = useState<any>(null);
  const [mapError, setMapError] = useState(false);
  const [routeError, setRouteError] = useState(false);

  useEffect(() => {
    const existing = getGoogleMaps();
    if (existing) {
      setGoogle(existing);
      return;
    }
    let cancelled = false;
    void ensureGoogleMapsScript().then((g) => {
      if (cancelled) return;
      setGoogle(g);
      setMapError(!g);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onAuthError = () => setMapError(true);
    window.addEventListener('wingslab:maps-auth-error', onAuthError);
    return () => window.removeEventListener('wingslab:maps-auth-error', onAuthError);
  }, []);

  useEffect(() => {
    if (!google || !mapRef.current) return;
    const container = mapRef.current;

    const map = new google.maps.Map(container, {
      center: { lat: destination.lat, lng: destination.lng },
      zoom: 15,
      disableDefaultUI: true,
      gestureHandling: 'greedy',
      styles: MAP_STYLES,
    });
    mapInstanceRef.current = map;

    const markers: any[] = [];
    const addMarker = (point: MapPoint) => {
      markers.push(
        new google.maps.Marker({
          position: { lat: point.lat, lng: point.lng },
          map,
          icon: buildPinIcon(google, pointKind(point), point.color),
          title: point.label,
        })
      );
    };

    const bounds = new google.maps.LatLngBounds();
    if (origin) {
      addMarker(origin);
      bounds.extend({ lat: origin.lat, lng: origin.lng });
    }
    addMarker(destination);
    bounds.extend({ lat: destination.lat, lng: destination.lng });

    let directionsRenderer: any = null;
    let cancelled = false;
    setRouteError(false);
    if (origin) {
      void computeDrivingRoute(google, origin, destination).then(result => {
        if (cancelled) return;
        directionsRenderer = new google.maps.Polyline({ map, path: result.path, strokeColor: '#0ea5e9', strokeWeight: 5, strokeOpacity: 0.9 });
      }).catch(() => { if (!cancelled) { setRouteError(true); map.fitBounds(bounds); } });
    }

    let userMarker: any = null;
    if (userPos) {
      userMarker = new google.maps.Marker({
        position: { lat: userPos.lat, lng: userPos.lng },
        map,
        icon: buildDriverMapIcon(google),
        title: 'Tu posición',
      });
      userMarkerRef.current = userMarker;
      bounds.extend({ lat: userPos.lat, lng: userPos.lng });
    }

    if (!origin) {
      map.setCenter({ lat: destination.lat, lng: destination.lng });
      map.setZoom(16);
    } else {
      map.fitBounds(bounds);
    }

    return () => {
      cancelled = true;
      if (userMarkerRef.current) {
        userMarkerRef.current.setMap(null);
        userMarkerRef.current = null;
      }
      markers.forEach((m) => m.setMap(null));
      if (directionsRenderer) directionsRenderer.setMap(null);
      mapInstanceRef.current = null;
      if (container) container.innerHTML = '';
    };
    // El mapa solo se crea cuando cambian el origen/destino estáticos o el
    // script de Google Maps. La posición GPS NO está en las dependencias:
    // mover el marcador por ref evita re-descargar los tiles del mapa en cada
    // fix (ahorro de datos móviles real).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google, origin?.lat, origin?.lng, destination.lat, destination.lng]);

  // Ahorro de datos: la posición llega cada ~8 s; en lugar de re-montar el
  // mapa (tiles descargados de nuevo), solo movemos el marcador del
  // repartidor. El marcador se crea aquí si llega la primera posición después
  // de crearse el mapa (caso típico: el GPS tarda unos segundos).
  useEffect(() => {
    if (!google || !userPos) return;
    if (!userMarkerRef.current) {
      if (!mapInstanceRef.current) return;
      userMarkerRef.current = new google.maps.Marker({
        position: { lat: userPos.lat, lng: userPos.lng },
        map: mapInstanceRef.current,
        icon: buildDriverMapIcon(google),
        title: 'Tu posición',
      });
    } else {
      userMarkerRef.current.setPosition({ lat: userPos.lat, lng: userPos.lng });
    }
  }, [google, userPos]);

  return mapError ? (
    <div
      style={{ width: '100%', height }}
      className="flex flex-col items-center justify-center rounded-[20px] bg-neutral-100 px-6 text-center dark:bg-zinc-900"
    >
      <span className="text-xl">🗺️</span>
      <p className="mt-2 text-xs font-bold text-neutral-600 dark:text-zinc-300">No se pudo cargar el mapa</p>
      <p className="mt-1 text-[10px] text-neutral-500 dark:text-zinc-500">
        Verifica la conexión y la configuración de Google Maps.
      </p>
    </div>
  ) : (
    <div>
      <div className="relative overflow-hidden rounded-[20px]">
        <div ref={mapRef} style={{ width: '100%', height }} className="rounded-[20px]" />
        <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5">
          {origin && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white/95 px-2.5 py-1 text-[10px] font-extrabold text-neutral-800 shadow-sm backdrop-blur dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100">
              <span className="grid h-4 w-4 flex-none place-items-center rounded-full bg-[#bb0a0e] text-white" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 10l1.5-5h13L20 10" /><path d="M5 10v9h14v-9" /><path d="M10 19v-5h4v5" />
                </svg>
              </span>
              Restaurante
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white/95 px-2.5 py-1 text-[10px] font-extrabold text-neutral-800 shadow-sm backdrop-blur dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100">
            <span className="h-2.5 w-2.5 flex-none rounded-full bg-[#1d4ed8]" aria-hidden="true" />
            {pointKind(destination) === 'approximate' ? 'Zona aproximada' : 'Punto de entrega'}
          </span>
        </div>
      </div>
      {routeError && <p role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">No se pudo calcular la ruta. Los puntos del mapa no indican un recorrido.</p>}
    </div>
  );
}
