'use client';

import { ChevronDown, House, Route as RouteIcon, Store } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ensureGoogleMapsScript } from '../lib/googleMaps';
import { loadIncomingRoute } from '../lib/incomingRoute';

type Props = {
  originLatitude?: number | null;
  originLongitude?: number | null;
  destinationLatitude?: number | null;
  destinationLongitude?: number | null;
};

type Point = { lat: number; lng: number };
type RouteResult = { distanceMeters: number; path: Point[] };
type Preview = { google: any; origin: Point; destination: Point; route: RouteResult | null };

// Estilo de mapa claro y desaturado, igual que el seguimiento del comensal.
const MAP_STYLES: unknown[] = [
  { elementType: 'geometry', stylers: [{ color: '#f7f3ea' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8577' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#f7f3ea' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#dcd6c8' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#8a8577' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry.fill', stylers: [{ color: '#e7ecdd' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#e7e2d4' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#fbf3e4' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#e2d9c4' }] },
  { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#a89f8a' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.arterial', elementType: 'labels.text.fill', stylers: [{ color: '#a89f8a' }] },
  { featureType: 'road.local', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#a89f8a' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit.line', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit.station', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#d3e0f0' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#a3b4c9' }] },
];

const DARK_MAP_STYLES: unknown[] = [
  { elementType: 'geometry', stylers: [{ color: '#202124' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#a1a1aa' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#202124' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#36373c' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#27272a' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#172b3a' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
];

// Pines con etiqueta integrada, con el mismo lenguaje visual del mapa del comensal:
// rojo para el restaurante y azul para el punto de entrega.
function markerIcon(google: any, kind: 'store' | 'delivery') {
  const store = kind === 'store';
  const label = store ? 'Restaurante' : 'Entrega';
  const color = store ? '#e51d2a' : '#079dec';
  const textColor = store ? '#c81722' : '#124275';
  const icon = store
    ? '<path d="M16 12v8m-3-8v4c0 2 6 2 6 0v-4m-3 8v7m7-15c-2 2-3 5-3 8h3v7m0-15v15" />'
    : '<path d="M11 19l8-7 8 7M13 18v8h12v-8m-8 8v-5h4v5" />';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="62" viewBox="0 0 180 62"><rect x="25" y="9" width="150" height="37" rx="14" fill="#000" opacity=".12"/><rect x="25" y="7" width="150" height="37" rx="14" fill="white"/><path d="M21 2C10 2 2 10 2 21c0 12 19 35 19 35s19-23 19-35C40 10 32 2 21 2Z" fill="${color}" stroke="white" stroke-width="3"/><g fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" transform="translate(2 0)">${icon}</g><text x="46" y="31" fill="${textColor}" font-family="Arial,sans-serif" font-size="14" font-weight="700">${label}</text></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(144, 50),
    anchor: new google.maps.Point(17, 45),
  };
}

function toPoint(lat?: number | null, lng?: number | null): Point | null {
  return typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng } : null;
}

function RouteMap({ preview }: { preview: Preview }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const { google, origin, destination, route } = preview;
    const overlays: Array<{ setMap: (map: null) => void }> = [];
    let idleListener: { remove: () => void } | undefined;
    let themeObserver: MutationObserver | undefined;
    let map: any = null;
    try {
      const isDark = () => document.documentElement.classList.contains('dark');
      map = new google.maps.Map(element, {
        center: destination,
        zoom: 15,
        styles: isDark() ? DARK_MAP_STYLES : MAP_STYLES,
        disableDefaultUI: true,
        gestureHandling: 'none',
        keyboardShortcuts: false,
        clickableIcons: false,
        backgroundColor: '#f5f5f5',
      });
      const applyTheme = () => {
        if (map) map.setOptions({ styles: isDark() ? DARK_MAP_STYLES : MAP_STYLES });
      };
      themeObserver = new MutationObserver(applyTheme);
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

      if (route?.path?.length) {
        overlays.push(new google.maps.Polyline({
          map,
          path: route.path,
          strokeColor: '#079dec',
          strokeOpacity: 0.9,
          strokeWeight: 5,
          zIndex: 1,
          clickable: false,
        }));
      }
      overlays.push(new google.maps.Marker({
        map,
        position: origin,
        icon: markerIcon(google, 'store'),
        title: 'Restaurante',
        zIndex: 2,
      }));
      overlays.push(new google.maps.Marker({
        map,
        position: destination,
        icon: markerIcon(google, 'delivery'),
        title: 'Punto de entrega',
        zIndex: 2,
      }));

      if (origin.lat !== destination.lat || origin.lng !== destination.lng) {
        const bounds = new google.maps.LatLngBounds();
        for (const point of [origin, destination, ...(route?.path ?? [])]) bounds.extend(point);
        map.fitBounds(bounds, { top: 62, bottom: 42, left: 42, right: 132 });
        idleListener = google.maps.event.addListenerOnce(map, 'idle', () => {
          if (map.getZoom() > 17) map.setZoom(17);
        });
      } else {
        map.setCenter(origin);
        map.setZoom(16);
      }
    } catch {
      setFailed(true);
    }
    return () => {
      themeObserver?.disconnect();
      idleListener?.remove();
      overlays.forEach((overlay) => overlay.setMap(null));
      element.replaceChildren();
    };
  }, [preview]);

  return failed ? <p className="text-xs text-neutral-600">No se pudo mostrar el mapa.</p> : (
    <>
      <div
        ref={container}
        className="h-48 w-full overflow-hidden rounded-2xl border border-black/[0.05] bg-neutral-100 sm:h-56"
        role="region"
        aria-label="Mapa del restaurante y punto de entrega"
      />
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
        <span className="inline-flex items-center gap-1 rounded-full border border-red-100 bg-red-50 px-2.5 py-1 text-red-800">
          <Store aria-hidden="true" className="h-3.5 w-3.5" />Restaurante
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-100 bg-sky-50 px-2.5 py-1 text-sky-800">
          <House aria-hidden="true" className="h-3.5 w-3.5" />Entrega
        </span>
        {!preview.route && <span className="text-neutral-500">Sin ruta disponible</span>}
      </div>
    </>
  );
}

export function IncomingRouteDistance({ originLatitude, originLongitude, destinationLatitude, destinationLongitude }: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [mapVisibility, setMapVisibility] = useState<'unopened' | 'open' | 'collapsed'>('unopened');
  const expanded = mapVisibility === 'open';
  const mapId = useId();

  useEffect(() => {
    const controller = new AbortController();
    const origin = toPoint(originLatitude, originLongitude);
    const destination = toPoint(destinationLatitude, destinationLongitude);
    setPreview(null);
    setError('');
    setMapVisibility('unopened');
    if (!origin || !destination) {
      setError('Faltan coordenadas válidas del restaurante o de la entrega.');
      setLoading(false);
      return;
    }

    setLoading(true);
    void (async () => {
      try {
        const { google, route } = await loadIncomingRoute(
          ensureGoogleMapsScript, origin, destination, controller.signal,
          (readyGoogle) => setPreview({ google: readyGoogle, origin, destination, route: null }),
        );
        if (controller.signal.aborted) return;
        setError('');
        setPreview({ google, origin, destination, route });
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo calcular la ruta.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [originLatitude, originLongitude, destinationLatitude, destinationLongitude, attempt]);

  useEffect(() => {
    if (!error || loading || !toPoint(originLatitude, originLongitude) || !toPoint(destinationLatitude, destinationLongitude)) return;
    const retryWhenOnline = () => setAttempt(value => value + 1);
    window.addEventListener('online', retryWhenOnline);
    return () => window.removeEventListener('online', retryWhenOnline);
  }, [error, loading, originLatitude, originLongitude, destinationLatitude, destinationLongitude]);

  const distance = preview?.route?.distanceMeters;
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <p role="status" className="flex items-center gap-1 text-xs font-semibold text-neutral-600">
          <RouteIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {loading ? 'Calculando ruta…' : distance == null ? 'Distancia por ruta no disponible' : `${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }).format(distance / 1000)} km por ruta`}
        </p>
        {preview && (
          <button type="button" aria-expanded={expanded} aria-controls={mapId} onClick={() => setMapVisibility(expanded ? 'collapsed' : 'open')} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-bold text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700">
            {expanded ? 'Ocultar mapa' : 'Ver mapa'}<ChevronDown aria-hidden="true" className={`h-3.5 w-3.5 ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
        {!loading && distance == null && toPoint(originLatitude, originLongitude) && toPoint(destinationLatitude, destinationLongitude) && (
          <button type="button" onClick={() => setAttempt(value => value + 1)} className="min-h-11 rounded-lg px-2 text-xs font-bold text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700">Reintentar ruta</button>
        )}
      </div>
      {error && (
        <details className="text-xs text-neutral-600">
          <summary className="w-fit cursor-pointer rounded font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700">Detalles de la ruta</summary>
          <p className="mt-1" role="status">{error}</p>
        </details>
      )}
      <div id={mapId} hidden={!expanded}>
        {mapVisibility !== 'unopened' && preview && <RouteMap preview={preview} />}
      </div>
    </div>
  );
}
