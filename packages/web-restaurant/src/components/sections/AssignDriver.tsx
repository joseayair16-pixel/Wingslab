'use client';

import { ApiRequestError, getRequestErrorMessage } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { useEffect, useRef, useState } from 'react';
import { parseAssignableDrivers, type AssignableDriver, type DeliveryAssignment } from '../../lib/driver-assignment';

export function AssignDriver({ apiBase, token, order, onClose, onRefresh, onOutcome, onConfirmed, canSubmit }: {
  apiBase: string; token: string; order: { id: string; orderReference: string; dailyCounter?: number | null };
  onClose: () => void; onRefresh: () => Promise<Record<string, DeliveryAssignment> | null>;
  onOutcome: () => void; onConfirmed: () => void; canSubmit: boolean;
}) {
  const requestJson = useRestaurantRequestJson();
  const dialog = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const [drivers, setDrivers] = useState<AssignableDriver[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    dialog.current?.showModal();
    return () => { if (dialog.current?.open) dialog.current.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setDrivers([]); setSelected('');
    requestJson<unknown>({ apiBase, token, path: '/wingslab/restaurant/drivers', retry: { attempts: 0 } })
      .then(result => { const available = parseAssignableDrivers(result); if (active) setDrivers(available); })
      .catch(reason => { if (active) setError(getRequestErrorMessage(reason, 'No se pudieron cargar los repartidores.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiBase, token, attempt, requestJson]);

  async function assign() {
    if (!selected || flight.current || uncertain || !canSubmit) return;
    flight.current = true; setBusy(true); setError('');
    // Mantener el bloqueo incluso si se abandona la sección durante el POST.
    onOutcome();
    try {
      const result = await requestJson<{ success: boolean; data?: { orderId?: string } }>({ apiBase, token, path: `/wingslab/restaurant/delivery/orders/${encodeURIComponent(order.id)}/assign`,
        retry: { attempts: 0 }, options: { method: 'POST', body: JSON.stringify({ driverId: selected }) } });
      if (!result?.success || result.data?.orderId !== order.id) throw new Error('Respuesta de asignación inválida.');
      setUncertain(true);
      const assignments = await onRefresh();
      if (assignments?.[order.id]?.driverId === selected) { onConfirmed(); onClose(); }
      else setError('No se pudo verificar el repartidor asignado. Actualiza y consulta al equipo antes de volver a intentar.');
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status && reason.status >= 400 && reason.status < 500) {
        setUncertain(true);
        setError(`${getRequestErrorMessage(reason, 'No se pudo asignar el repartidor.')} Actualiza los pedidos antes de intentar de nuevo.`);
      } else {
        setUncertain(true);
        setError('No se pudo confirmar la asignación. Actualiza los pedidos y verifica el repartidor antes de volver a intentar.');
      }
    } finally {
      flight.current = false; setBusy(false);
    }
  }

  async function reconcile() {
    if (flight.current) return;
    flight.current = true; setBusy(true);
    try {
      const assignments = await onRefresh();
      if (assignments?.[order.id]?.driverId === selected) { onConfirmed(); onClose(); }
      else setError('No se pudo verificar una asignación para este pedido. Consulta al equipo de reparto antes de volver a intentar.');
    } catch {
      setError('No se pudieron actualizar los pedidos. Comprueba tu conexión y vuelve a intentar la consulta.');
    } finally { flight.current = false; setBusy(false); }
  }

  return <dialog ref={dialog} aria-labelledby="assign-driver-title"
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border-0 bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/50"
    onCancel={event => { if (busy) event.preventDefault(); }}
    onClose={() => { if (!busy) onClose(); }}>
    <div className="flex items-start justify-between gap-3">
      <div><h2 id="assign-driver-title" className="text-lg font-bold">Asignar repartidor</h2>
        <p className="mt-1 text-sm text-neutral-600">Pedido {order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : order.orderReference}</p></div>
      <button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose} className="min-h-11 min-w-11 text-xl">×</button>
    </div>
    {loading ? <p role="status" className="mt-5 text-sm">Cargando repartidores…</p> : !error && !drivers.length ? <p className="mt-5 text-sm">No hay cuentas activas. Agrega o activa un repartidor en la sección Repartidores.</p> : null}
    {!loading && !uncertain && drivers.length > 0 && <label className="mt-5 block text-sm font-semibold">Repartidor
      <select value={selected} onChange={event => setSelected(event.target.value)} disabled={busy || Boolean(error)}
        className="mt-2 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-3 text-base">
        <option value="">Selecciona una cuenta</option>
        {drivers.map(driver => <option key={driver.id} value={driver.id}>{[driver.user.name, driver.user.lastName].filter(Boolean).join(' ')}{driver.user.phone ? ` · ${driver.user.phone}` : ''}</option>)}
      </select></label>}
    {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {!canSubmit && !uncertain && <p role="status" className="mt-4 text-sm">No se puede verificar la disponibilidad. Actualiza las asignaciones antes de continuar.</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-2">
      {uncertain ? <button type="button" disabled={busy} onClick={() => void reconcile()} className="min-h-11 w-full rounded-xl bg-neutral-900 px-4 font-bold text-white disabled:opacity-50 sm:w-auto">{busy ? 'Actualizando…' : 'Actualizar pedidos'}</button>
        : error ? <button type="button" onClick={() => setAttempt(value => value + 1)} className="min-h-11 w-full rounded-xl border px-4 font-bold sm:w-auto">Reintentar</button>
        : <button type="button" disabled={busy || loading || !selected || !canSubmit} onClick={() => void assign()} className="min-h-11 w-full rounded-xl bg-red-600 px-4 font-bold text-white disabled:opacity-50 sm:w-auto">{busy ? 'Asignando…' : 'Asignar repartidor'}</button>}
    </div>
  </dialog>;
}
