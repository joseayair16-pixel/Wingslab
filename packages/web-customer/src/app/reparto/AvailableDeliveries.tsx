'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banknote, Bike, CheckCircle2, Clock3, CreditCard, MapPin, PackageSearch, RefreshCw, Route, UserRound, X } from 'lucide-react';
import { claimAvailableDriverDelivery, DriverDeliveryError, listAvailableDriverDeliveries, type AvailableDriverDelivery } from '../../lib/driver-delivery-account';
import { clearDriverSession, driverSessionReplaced, readDriverSession, type DriverSession } from '../../lib/driver-session';
import ApproximateRouteDialog from './ApproximateRouteDialog';

const paymentLabels: Record<string, string> = { CASH: 'Efectivo', CREDIT_CARD: 'Tarjeta' };
const formatTime = (value: string) => new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(new Date(value));

export default function AvailableDeliveries({ darkMode, active, onClaimed, onBusyChange }: { darkMode: boolean; active: boolean; onClaimed: (id: string) => void; onBusyChange: (busy: boolean) => void }) {
  const router = useRouter();
  const [orders, setOrders] = useState<AvailableDriverDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<AvailableDriverDelivery | null>(null);
  const [showRoute, setShowRoute] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const alive = useRef(false);
  const pending = useRef(false);
  const refreshing = useRef(false);
  const generation = useRef(0);

  const handleError = useCallback((error: unknown, session: DriverSession) => {
    if (!alive.current) return;
    if (driverSessionReplaced(localStorage, session)) {
      setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
      return;
    }
    if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
      clearDriverSession(localStorage);
      router.replace('/reparto/acceso');
      return;
    }
    setMessage(error instanceof DriverDeliveryError && error.kind === 'conflict'
      ? 'Otro repartidor pudo tomar el pedido o su estado cambió. Actualiza la lista.'
      : error instanceof DriverDeliveryError && error.kind === 'forbidden'
        ? 'Esta cuenta no tiene acceso a los pedidos disponibles.'
        : 'No se pudo confirmar la operación. Actualiza y revisa también tus entregas antes de intentar de nuevo.');
  }, [router]);

  const refresh = useCallback(async (silent = false) => {
    if (pending.current || refreshing.current) return;
    refreshing.current = true;
    const current = ++generation.current;
    const session = readDriverSession(localStorage);
    if (!session) { refreshing.current = false; router.replace('/reparto/acceso'); return; }
    if (!silent) { setLoading(true); setMessage(''); }
    try {
      const result = await listAvailableDriverDeliveries(session);
      if (alive.current && current === generation.current) {
        if (driverSessionReplaced(localStorage, session)) {
          setOrders([]);
          setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        } else if (readDriverSession(localStorage)) { setOrders(result); setMessage(''); }
      }
    } catch (error) {
      if (current === generation.current && alive.current) { setOrders([]); handleError(error, session); }
    } finally {
      refreshing.current = false;
      if (alive.current && current === generation.current) setLoading(false);
    }
  }, [handleError, router]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; generation.current++; };
  }, []);

  useEffect(() => {
    if (!active) return;
    const refreshVisible = () => { if (document.visibilityState === 'visible') void refresh(true); };
    void refresh();
    const timer = window.setInterval(refreshVisible, 5000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [active, refresh]);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  const claim = async (id: string) => {
    if (pending.current || loading) return;
    const session = readDriverSession(localStorage);
    if (!session) { router.replace('/reparto/acceso'); return; }
    pending.current = true;
    onBusyChange(true);
    generation.current++;
    setBusy(id);
    setMessage('');
    try {
      await claimAvailableDriverDelivery(session, id);
      if (!alive.current) return;
      if (driverSessionReplaced(localStorage, session)) {
        setOrders([]);
        setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        return;
      }
      if (!readDriverSession(localStorage)) return;
      setOrders([]);
      onClaimed(id);
    } catch (error) {
      if (!alive.current) return;
      setOrders([]);
      handleError(error, session);
    } finally {
      pending.current = false;
      onBusyChange(false);
      if (alive.current) setBusy(null);
    }
  };

  return (
    <section aria-labelledby="available-heading" className={`mt-5 rounded-[28px] border p-5 shadow-sm ${darkMode ? 'border-zinc-800 bg-zinc-900 text-white' : 'border-neutral-200 bg-white text-neutral-900'}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-red-600">Para repartir</p>
          <h2 id="available-heading" className="mt-1 text-xl font-black tracking-tight">Pedidos disponibles</h2>
          <p className={`mt-1 text-sm ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>En cocina o listos para recoger.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || !!busy} className="min-h-11 rounded-full border border-neutral-400 px-4 text-sm font-bold disabled:opacity-50">Actualizar</button>
      </div>
      {message && <p role="status" className={`mt-4 rounded-2xl p-3 text-sm ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}>{message}</p>}
      {loading ? <p role="status" className="mt-5 text-sm">Consultando pedidos…</p> : !orders.length && !message ? (
        <div className={`mt-5 flex flex-col items-center rounded-3xl border px-5 py-8 text-center ${darkMode ? 'border-zinc-700 bg-zinc-800/60' : 'border-neutral-200 bg-neutral-50'}`}>
          <div role="status" aria-live="polite" aria-atomic="true">
            <span className={`relative mx-auto flex h-16 w-16 items-center justify-center rounded-full ${darkMode ? 'bg-red-950/50 text-red-300' : 'bg-red-50 text-red-700'}`}>
              <span aria-hidden="true" className={`absolute inset-0 rounded-full motion-safe:animate-pulse ${darkMode ? 'bg-red-500/10' : 'bg-red-500/5'}`} />
              <PackageSearch aria-hidden="true" className="relative h-8 w-8" strokeWidth={1.8} />
            </span>
            <h3 className={`mt-4 text-base font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Aún no hay entregas disponibles</h3>
            <p className={`mx-auto mt-2 max-w-xs text-sm leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>
              Cuando haya nuevos pedidos aparecerán aquí. La lista se actualiza automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading || !!busy}
            className={`mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-4 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-wait disabled:opacity-60 ${darkMode ? 'border-zinc-600 bg-zinc-900 text-zinc-100 hover:bg-zinc-700' : 'border-neutral-300 bg-white text-neutral-800 shadow-sm hover:bg-neutral-100'}`}
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Consultar ahora
          </button>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {orders.map(order => (
            <li key={order.id} className={`rounded-2xl border p-4 ${darkMode ? 'border-zinc-700 bg-zinc-800/60' : 'border-neutral-200 bg-neutral-50'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-extrabold">{order.dailyCounter ? `Pedido #${order.dailyCounter}` : `Pedido · ${order.orderReference.slice(-6)}`}</p>
                  <p className={`mt-1 text-xs font-bold ${order.status === 'READY' ? 'text-emerald-600' : 'text-amber-600'}`}>{order.status === 'READY' ? 'Listo para recoger' : 'En preparación'}</p>
                </div>
                {order.createdAt && <time dateTime={order.createdAt} className={`shrink-0 text-xs ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>{new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(new Date(order.createdAt))}</time>}
              </div>
              <p className={`mt-3 text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>{[order.neighborhood, order.city].filter(Boolean).join(', ') || 'Zona no disponible'}</p>
              <p className={`mt-1 text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>{order.customerName || 'Cliente no disponible'} · {order.deliveryDistanceKm !== null ? `${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(order.deliveryDistanceKm)} km estimados` : 'Distancia no disponible'}</p>
              {order.status === 'PREPARING' && <p className={`mt-1 text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>{order.preparationDeadlineAt ? `Listo aprox. ${formatTime(order.preparationDeadlineAt)}` : 'Hora de recogida por confirmar'}</p>}
              <p className={`mt-1 text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>Pago: {paymentLabels[order.paymentMethod ?? ''] || 'No disponible'}</p>
              {order.cashToCollect !== null && <p className={`mt-1 text-sm font-semibold ${darkMode ? 'text-zinc-200' : 'text-neutral-800'}`}>Cobrar en efectivo: {new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(order.cashToCollect)}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setSelected(order)} disabled={!!busy} className={`min-h-12 flex-1 rounded-xl border px-3 text-sm font-bold transition active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50 ${darkMode ? 'border-zinc-600 bg-zinc-900 text-zinc-100 hover:bg-zinc-700' : 'border-neutral-200 bg-white text-neutral-800 shadow-sm hover:border-neutral-300 hover:bg-neutral-50'}`}>Ver pedido</button>
                <button type="button" onClick={() => void claim(order.id)} disabled={!!busy} className="min-h-12 flex-1 rounded-xl bg-red-700 px-3 text-sm font-bold text-white shadow-sm transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50">{busy === order.id ? 'Tomando…' : 'Tomar entrega'}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <dialog ref={dialog} onClose={() => { setShowRoute(false); setSelected(null); }} aria-labelledby="available-detail-heading" className={`m-auto max-h-[min(90dvh,760px)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[28px] p-0 shadow-2xl backdrop:bg-black/60 ${darkMode ? 'bg-zinc-900 text-white' : 'bg-white text-neutral-900'}`}>
        {selected && <>
          <div className={`border-b px-5 pb-5 pt-5 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[.14em] text-red-600">Detalle de entrega</p>
                <h3 id="available-detail-heading" className="mt-1 text-2xl font-black tracking-tight">{selected.dailyCounter ? `Pedido #${selected.dailyCounter}` : `Pedido · ${selected.orderReference.slice(-6)}`}</h3>
              </div>
              <button type="button" aria-label="Cerrar detalle" onClick={() => dialog.current?.close()} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}><X className="h-5 w-5" aria-hidden="true" /></button>
            </div>
            <p className={`mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${selected.status === 'READY' ? (darkMode ? 'bg-emerald-950 text-emerald-300' : 'bg-emerald-50 text-emerald-700') : (darkMode ? 'bg-amber-950 text-amber-300' : 'bg-amber-50 text-amber-800')}`}>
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
                <div className="min-w-0"><p className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>Distancia estimada</p><p className="mt-0.5 text-sm font-bold">{selected.deliveryDistanceKm !== null ? `${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(selected.deliveryDistanceKm)} km` : 'No disponible'}</p></div>
              </div>
              {selected.neighborhood && selected.city && selected.restaurantLatitude !== null && selected.restaurantLongitude !== null && <>
                <p className={`mt-3 text-xs leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>Ruta aproximada del restaurante a la zona de entrega.</p>
                <button type="button" onClick={() => setShowRoute(true)} className={`mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-600 bg-zinc-900 text-white hover:bg-zinc-700' : 'border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100'}`}>Ver ruta en mapa</button>
              </>}
            </div>
            {selected.cashToCollect !== null && <div className={`mt-5 flex items-center gap-3 rounded-2xl p-4 ${darkMode ? 'bg-amber-950/40 text-amber-200' : 'bg-amber-50 text-amber-900'}`}><Banknote className="h-5 w-5 shrink-0" aria-hidden="true" /><div><p className="text-xs font-semibold">Cobrar en efectivo</p><p className="text-lg font-black">{new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(selected.cashToCollect)}</p></div></div>}
            <p className={`mt-5 text-xs leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>La dirección completa y el contacto estarán disponibles al tomar la entrega. La disponibilidad puede cambiar.</p>
            <button type="button" disabled={!!busy || loading} onClick={() => { const id = selected.id; dialog.current?.close(); void claim(id); }} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50"><Bike className="h-5 w-5" aria-hidden="true" /> Tomar entrega</button>
          </div>
        </>}
      </dialog>
      {showRoute && selected?.neighborhood && selected.city && selected.restaurantLatitude !== null && selected.restaurantLongitude !== null && <ApproximateRouteDialog latitude={selected.restaurantLatitude} longitude={selected.restaurantLongitude} neighborhood={selected.neighborhood} city={selected.city} onClose={() => setShowRoute(false)} />}
    </section>
  );
}
