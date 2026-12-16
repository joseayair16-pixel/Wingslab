'use client';

import { ApiRequestError, getRequestErrorMessage } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { useEffect, useRef, useState } from 'react';
import { isClaimVersion, parseAssignableDrivers, reassignConfirmed, type AssignableDriver, type DeliveryAssignment } from '../../lib/driver-assignment';

export function ReassignDriver({ apiBase, token, order, observed, canSubmit, onClose, onRefresh, onConflictRefresh, onUncertain, onConfirmed, onUnavailable }: {
  apiBase: string; token: string; order: { id: string; orderReference: string; dailyCounter?: number | null };
  observed: DeliveryAssignment; canSubmit: boolean; onClose: () => void;
  onRefresh: () => Promise<Record<string, DeliveryAssignment> | null>;
  onConflictRefresh: () => Promise<Record<string, DeliveryAssignment> | null>;
  onUncertain: () => void; onConfirmed: () => void; onUnavailable: () => void;
}) {
  const requestJson = useRestaurantRequestJson();
  const dialog = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const [drivers, setDrivers] = useState<AssignableDriver[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'select' | 'uncertain' | 'conflict' | 'unavailable'>('select');
  const [returnedVersion, setReturnedVersion] = useState<string>();

  useEffect(() => {
    dialog.current?.showModal();
    return () => { if (dialog.current?.open) dialog.current.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    requestJson<unknown>({ apiBase, token, path: '/wingslab/restaurant/drivers', retry: { attempts: 0 } })
      .then(result => { const data = parseAssignableDrivers(result); if (active) setDrivers(data.filter(driver => driver.id !== observed.driverId)); })
      .catch(reason => { if (active) setError(getRequestErrorMessage(reason, 'No se pudieron cargar los repartidores.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiBase, token, attempt, observed.driverId, requestJson]);

  async function refresh(kind: 'uncertain' | 'conflict', version?: string) {
    try {
      const assignments = await (kind === 'conflict' ? onConflictRefresh() : onRefresh());
      if (kind === 'conflict' && assignments) { onClose(); return; }
      if (kind === 'uncertain' && reassignConfirmed(assignments?.[order.id], selected, observed.claimVersion, version)) {
        onConfirmed(); onClose(); return;
      }
      setError(kind === 'conflict'
        ? 'No se pudo actualizar el pedido. Vuelve a consultar antes de intentar un cambio.'
        : 'No se pudo confirmar el cambio. Consulta al equipo de reparto antes de volver a intentar.');
    } catch {
      setError('No se pudieron actualizar los pedidos. Comprueba tu conexión y vuelve a consultar.');
    }
  }

  async function submit() {
    if (flight.current || phase !== 'select' || !canSubmit || !selected || selected === observed.driverId || !drivers.some(driver => driver.id === selected)) return;
    flight.current = true; setBusy(true); setError('');
    try {
      const result = await requestJson<{ success: boolean; data?: { orderId?: string; claimVersion?: string } }>({
        apiBase, token, path: `/wingslab/restaurant/delivery/orders/${encodeURIComponent(order.id)}/reassign`,
        retry: { attempts: 0 }, options: { method: 'POST', body: JSON.stringify({ driverId: selected, expectedVersion: observed.claimVersion }) },
      });
      if (!result?.success || result.data?.orderId !== order.id || !isClaimVersion(result.data.claimVersion) || result.data.claimVersion === observed.claimVersion) throw new Error('Respuesta inválida.');
      setReturnedVersion(result.data.claimVersion);
      onUncertain(); setPhase('uncertain');
      await refresh('uncertain', result.data.claimVersion);
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 404) {
        onUnavailable(); setPhase('unavailable');
        setError('El cambio de repartidor no está disponible en este servidor.');
      } else if (reason instanceof ApiRequestError && reason.status === 409) {
        setPhase('conflict');
        setError('El pedido o su asignación cambiaron. Actualiza y revisa antes de intentar de nuevo.');
        await refresh('conflict');
      } else {
        onUncertain(); setPhase('uncertain');
        setError('No se pudo confirmar el cambio. Actualiza y consulta al equipo de reparto antes de volver a intentar.');
      }
    } finally { flight.current = false; setBusy(false); }
  }

  async function reconcile() {
    if (flight.current || (phase !== 'uncertain' && phase !== 'conflict')) return;
    flight.current = true; setBusy(true); setError('');
    try { await refresh(phase, returnedVersion); } finally { flight.current = false; setBusy(false); }
  }

  return <dialog ref={dialog} aria-labelledby="reassign-driver-title"
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border-0 bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/50"
    onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => { if (!busy) onClose(); }}>
    <div className="flex items-start justify-between gap-3">
      <div><h2 id="reassign-driver-title" className="text-lg font-bold">Cambiar repartidor</h2>
        <p className="mt-1 text-sm text-neutral-600">Pedido {order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : order.orderReference}</p></div>
      <button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose} className="min-h-11 min-w-11 text-xl">×</button>
    </div>
    <p className="mt-4 text-sm">Actual: <strong>{observed.driverName}</strong></p>
    <p className="mt-2 text-sm text-neutral-600">La disponibilidad del cambio depende del servidor y se comprobará al confirmar. Coordina el cambio con ambos repartidores.</p>
    {phase === 'select' && (loading ? <p role="status" className="mt-4 text-sm">Cargando repartidores…</p> : !error && !drivers.length ? <p className="mt-4 text-sm">No hay otro repartidor activo disponible.</p> : null)}
    {phase === 'select' && !loading && drivers.length > 0 && <label className="mt-4 block text-sm font-semibold">Nuevo repartidor
      <select value={selected} onChange={event => setSelected(event.target.value)} disabled={busy || !!error} className="mt-2 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-3 text-base">
        <option value="">Selecciona una cuenta</option>
        {drivers.map(driver => <option key={driver.id} value={driver.id}>{[driver.user.name, driver.user.lastName].filter(Boolean).join(' ')}{driver.user.phone ? ` · ${driver.user.phone}` : ''}</option>)}
      </select></label>}
    {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {phase === 'select' && !canSubmit && <p role="status" className="mt-4 text-sm">La información cambió o no se puede verificar. Cierra y actualiza los pedidos antes de continuar.</p>}
    <div className="mt-5">
      {phase === 'uncertain' || phase === 'conflict' ? <button type="button" disabled={busy} onClick={() => void reconcile()} className="min-h-11 w-full rounded-xl bg-neutral-900 px-4 font-bold text-white disabled:opacity-50">{busy ? 'Actualizando…' : 'Actualizar pedidos'}</button>
        : phase === 'unavailable' ? null
        : error ? <button type="button" onClick={() => setAttempt(value => value + 1)} className="min-h-11 w-full rounded-xl border px-4 font-bold">Reintentar carga</button>
        : <button type="button" disabled={busy || loading || !selected || !canSubmit} onClick={() => void submit()} className="min-h-11 w-full rounded-xl bg-red-600 px-4 font-bold text-white disabled:opacity-50">{busy ? 'Consultando y cambiando…' : 'Confirmar cambio'}</button>}
    </div>
  </dialog>;
}
