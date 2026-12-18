'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Banknote,
  Bike,
  CheckCircle2,
  ChevronRight,
  Clock3,
  CreditCard,
  MapPin,
  PackageSearch,
  RefreshCw,
  Route,
  UserRound,
  X,
} from 'lucide-react';
import type { AvailableDriverDelivery } from '../../lib/driver-delivery-account';
import ApproximateRouteDialog from './ApproximateRouteDialog';
import type { AvailableDeliveriesController } from './use-available-deliveries';

const paymentLabels: Record<string, string> = { CASH: 'Efectivo', CREDIT_CARD: 'Tarjeta' };
const formatTime = (value: string) => new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
const formatDistance = (km: number) => `${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(km)} km`;

export default function AvailableDeliveries({ darkMode, controller }: { darkMode: boolean; controller: AvailableDeliveriesController }) {
  const { orders, loading, busy, message, refresh, claim } = controller;
  const [selected, setSelected] = useState<AvailableDriverDelivery | null>(null);
  const [showRoute, setShowRoute] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  const card = darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]';
  const muted = darkMode ? 'text-zinc-400' : 'text-neutral-500';

  return (
    <section aria-labelledby="available-heading" className="mt-4 pb-4">
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 id="available-heading" className={`text-xl font-black tracking-tight ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Pedidos disponibles</h2>
          <p className={`mt-0.5 text-sm ${muted}`}>
            {loading && !orders.length
              ? 'Consultando pedidos…'
              : orders.length
                ? `${orders.length} ${orders.length === 1 ? 'pedido listo' : 'pedidos listos'} para tomar`
                : 'En cocina o listos para recoger'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading || !!busy}
          aria-label="Actualizar pedidos disponibles"
          title="Actualizar pedidos"
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border transition active:scale-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-200 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
        >
          <RefreshCw className={`h-[18px] w-[18px] ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {message && (
        <p role="status" className={`mt-3 rounded-2xl border px-4 py-3 text-sm font-medium ${darkMode ? 'border-amber-900/40 bg-amber-950/20 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {message}
        </p>
      )}

      {loading && !orders.length ? (
        <div className="mt-4 space-y-3" aria-hidden="true">
          {[0, 1, 2].map(index => (
            <div key={index} className={`rounded-[24px] border p-4 ${card}`}>
              <div className={`h-5 w-28 rounded-full ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
              <div className={`mt-3 h-6 w-40 rounded-lg ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
              <div className={`mt-2 h-4 w-52 max-w-full rounded-lg ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
              <div className={`mt-4 h-12 w-full rounded-2xl ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
            </div>
          ))}
        </div>
      ) : !orders.length && !message ? (
        <div className={`mt-4 flex flex-col items-center rounded-[28px] border px-5 py-8 text-center ${darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.06] bg-white'}`}>
          <div role="status" aria-live="polite" aria-atomic="true">
            <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-500'}`}>
              <PackageSearch aria-hidden="true" className="h-8 w-8" strokeWidth={1.8} />
            </span>
            <h3 className={`mt-4 text-base font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Aún no hay entregas disponibles</h3>
            <p className={`mx-auto mt-1.5 max-w-xs text-sm leading-relaxed ${muted}`}>
              Cuando haya nuevos pedidos aparecerán aquí. La lista se actualiza automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading || !!busy}
            className={`mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-4 text-sm font-bold transition active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-60 ${darkMode ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-800 hover:bg-neutral-50'}`}
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Consultar ahora
          </button>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {orders.map(order => {
            const ready = order.status === 'READY';
            const cash = order.cashToCollect !== null;
            return (
              <li key={order.id} className={`rounded-[24px] border p-4 ${card}`}>
                <button
                  type="button"
                  onClick={() => setSelected(order)}
                  className="w-full rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/50 active:opacity-80"
                  aria-label={`Ver detalle del ${order.dailyCounter ? `pedido #${order.dailyCounter}` : 'pedido disponible'}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide ${ready
                      ? darkMode ? 'bg-emerald-950/50 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                      : darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                      {ready ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />}
                      {ready ? 'Listo para recoger' : 'En preparación'}
                    </span>
                    {order.createdAt && (
                      <time dateTime={order.createdAt} className={`shrink-0 text-xs font-semibold ${muted}`}>
                        {formatTime(order.createdAt)}
                      </time>
                    )}
                  </div>

                  <div className="mt-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`text-lg font-black tracking-tight ${darkMode ? 'text-white' : 'text-neutral-900'}`}>
                        {order.dailyCounter ? `Pedido #${order.dailyCounter}` : `Pedido · ${order.orderReference.slice(-6)}`}
                      </p>
                      <p className={`mt-0.5 truncate text-sm font-semibold ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>
                        {order.customerName || 'Cliente no disponible'}
                      </p>
                    </div>
                    <ChevronRight className={`mt-1 h-5 w-5 shrink-0 ${darkMode ? 'text-zinc-600' : 'text-neutral-300'}`} aria-hidden="true" />
                  </div>

                  <div className="mt-3 space-y-2">
                    <p className={`flex items-center gap-2 text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>
                      <MapPin className={`h-4 w-4 shrink-0 ${muted}`} aria-hidden="true" />
                      <span className="truncate">{[order.neighborhood, order.city].filter(Boolean).join(', ') || 'Zona no disponible'}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                        <Route className="h-3.5 w-3.5" aria-hidden="true" />
                        {order.deliveryDistanceKm !== null ? `${formatDistance(order.deliveryDistanceKm)} aprox.` : 'Distancia no disponible'}
                      </span>
                      {cash ? (
                        <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-extrabold ${darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                          <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                          Cobrar {new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(order.cashToCollect as number)}
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                          {order.paymentMethod === 'CASH' ? <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> : <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />}
                          {paymentLabels[order.paymentMethod ?? ''] || 'Pago no disponible'}
                        </span>
                      )}
                    </div>
                    {!ready && (
                      <p className={`text-xs font-medium ${muted}`}>
                        {order.preparationDeadlineAt ? `Listo aproximadamente a las ${formatTime(order.preparationDeadlineAt)}` : 'Hora de recogida por confirmar'}
                      </p>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void claim(order.id)}
                  disabled={!!busy || loading}
                  className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white shadow-[0_8px_20px_-10px_rgba(185,28,28,0.8)] transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-wait disabled:opacity-50"
                >
                  {busy === order.id
                    ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                    : <Bike className="h-[18px] w-[18px]" aria-hidden="true" />}
                  {busy === order.id ? 'Tomando…' : 'Tomar entrega'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <dialog
        ref={dialog}
        onClose={() => { setShowRoute(false); setSelected(null); }}
        aria-labelledby="available-detail-heading"
        className={`m-auto max-h-[min(90dvh,760px)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[28px] p-0 shadow-2xl backdrop:bg-black/60 ${darkMode ? 'border border-zinc-800 bg-zinc-900 text-white' : 'bg-white text-neutral-900'}`}
      >
        {selected && <>
          <div className={`border-b px-5 pb-5 pt-5 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[.14em] text-red-600">Detalle de entrega</p>
                <h3 id="available-detail-heading" className="mt-1 text-2xl font-black tracking-tight">
                  {selected.dailyCounter ? `Pedido #${selected.dailyCounter}` : `Pedido · ${selected.orderReference.slice(-6)}`}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Cerrar detalle"
                onClick={() => dialog.current?.close()}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'}`}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <p className={`mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${selected.status === 'READY'
              ? darkMode ? 'bg-emerald-950 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
              : darkMode ? 'bg-amber-950 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
              {selected.status === 'READY' ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Clock3 className="h-4 w-4" aria-hidden="true" />}
              {selected.status === 'READY' ? 'Listo para recoger' : 'En preparación'}
            </p>
          </div>
          <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">
            <dl className="space-y-4">
              {[
                { icon: UserRound, label: 'Cliente', value: selected.customerName || 'Nombre no disponible' },
                { icon: MapPin, label: 'Zona de entrega', value: [selected.neighborhood, selected.city].filter(Boolean).join(', ') || 'Zona no disponible' },
                { icon: Clock3, label: 'Recogida', value: selected.status === 'READY' ? 'Ya está listo' : selected.preparationDeadlineAt ? `Aproximadamente a las ${formatTime(selected.preparationDeadlineAt)}` : 'Hora por confirmar' },
                { icon: CreditCard, label: 'Pago', value: `${paymentLabels[selected.paymentMethod ?? ''] || 'Método no disponible'}${selected.paymentStatus === 'COMPLETED' ? ' · Pagado' : selected.paymentStatus === 'PENDING' ? ' · Pendiente' : ''}` },
              ].map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex items-start gap-3">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-600'}`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 pt-0.5"><dt className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>{label}</dt><dd className="mt-0.5 break-words text-sm font-bold">{value}</dd></div>
                </div>
              ))}
            </dl>
            <div className={`mt-5 rounded-2xl border p-4 ${darkMode ? 'border-zinc-700 bg-zinc-800/60' : 'border-neutral-200 bg-neutral-50'}`}>
              <div className="flex items-center gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${darkMode ? 'bg-zinc-900 text-red-400' : 'bg-white text-red-600'}`}><Route className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0"><p className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>Distancia estimada</p><p className="mt-0.5 text-sm font-bold">{selected.deliveryDistanceKm !== null ? formatDistance(selected.deliveryDistanceKm) : 'No disponible'}</p></div>
              </div>
              {selected.neighborhood && selected.city && selected.restaurantLatitude !== null && selected.restaurantLongitude !== null && <>
                <p className={`mt-3 text-xs leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>Ruta aproximada del restaurante a la zona de entrega.</p>
                <button type="button" onClick={() => setShowRoute(true)} className={`mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-600 bg-zinc-900 text-white hover:bg-zinc-700' : 'border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100'}`}>Ver ruta en mapa</button>
              </>}
            </div>
            {selected.cashToCollect !== null && <div className={`mt-5 flex items-center gap-3 rounded-2xl p-4 ${darkMode ? 'bg-amber-950/40 text-amber-200' : 'bg-amber-50 text-amber-900'}`}><Banknote className="h-5 w-5 shrink-0" aria-hidden="true" /><div><p className="text-xs font-semibold">Cobrar en efectivo</p><p className="text-lg font-black">{new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(selected.cashToCollect)}</p></div></div>}
            <p className={`mt-5 text-xs leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>La dirección completa y el contacto estarán disponibles al tomar la entrega. La disponibilidad puede cambiar.</p>
            <button
              type="button"
              disabled={!!busy || loading}
              onClick={() => { const id = selected.id; dialog.current?.close(); void claim(id); }}
              className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50"
            >
              <Bike className="h-5 w-5" aria-hidden="true" /> Tomar entrega
            </button>
          </div>
        </>}
      </dialog>
      {showRoute && selected?.neighborhood && selected.city && selected.restaurantLatitude !== null && selected.restaurantLongitude !== null && <ApproximateRouteDialog latitude={selected.restaurantLatitude} longitude={selected.restaurantLongitude} neighborhood={selected.neighborhood} city={selected.city} onClose={() => setShowRoute(false)} />}
    </section>
  );
}
