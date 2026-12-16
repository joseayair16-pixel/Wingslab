'use client';

import { ApiRequestError } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { Package, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { releaseConfirmed, type DeliveryAssignment } from '../../lib/driver-assignment';

export function ReleaseDriver({ apiBase, token, order, observed, canSubmit, onClose, onRefresh, onConflictRefresh, onUncertain, onConfirmed, onUnavailable }: {
  apiBase: string; token: string; order: { id: string; orderReference: string; dailyCounter?: number | null };
  observed: DeliveryAssignment; canSubmit: boolean; onClose: () => void;
  onRefresh: () => Promise<Record<string, DeliveryAssignment> | null>;
  onConflictRefresh: () => Promise<Record<string, DeliveryAssignment> | null>;
  onUncertain: () => void; onConfirmed: () => void; onUnavailable: () => void;
}) {
  const requestJson = useRestaurantRequestJson();
  const dialog = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const receipt = useRef<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'confirm' | 'uncertain' | 'conflict' | 'unavailable'>('confirm');
  const [acknowledged, setAcknowledged] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { dialog.current?.showModal(); return () => { if (dialog.current?.open) dialog.current.close(); }; }, []);

  async function refresh(conflict = false, confirmed = false) {
    try {
      const data = await (conflict ? onConflictRefresh() : onRefresh());
      if (conflict && data) { onClose(); return; }
      if ((confirmed || receipt.current) && releaseConfirmed(receipt.current, order.id, data)) { onConfirmed(); onClose(); return; }
    } catch { /* keep the operation blocked */ }
    setMessage(conflict ? 'No se pudo actualizar. Consulta de nuevo antes de continuar.' : 'No se pudo verificar el resultado. Consulta al equipo de reparto antes de volver a intentar.');
  }
  async function submit() {
    if (flight.current || phase !== 'confirm' || !canSubmit || !acknowledged) return;
    flight.current = true; setBusy(true);
    try {
      const result = await requestJson<{ success: boolean; data?: { orderId?: string } }>({
        apiBase, token, path: `/wingslab/restaurant/delivery/orders/${encodeURIComponent(order.id)}/release`,
        retry: { attempts: 0 }, options: { method: 'POST', body: JSON.stringify({ expectedVersion: observed.claimVersion }) },
      });
      if (result?.success !== true || result.data?.orderId !== order.id) throw new Error('Respuesta inválida');
      receipt.current = result;
      onUncertain(); setPhase('uncertain');
      await refresh(false, true);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404) {
        onUnavailable(); setPhase('unavailable'); setMessage('La liberación no está disponible en este servidor.');
      } else if (error instanceof ApiRequestError && error.status === 409) {
        setPhase('conflict'); setMessage('El pedido o su asignación cambiaron. Actualiza antes de continuar.');
        await refresh(true);
      } else {
        onUncertain(); setPhase('uncertain');
        setMessage('No se pudo confirmar la liberación. Consulta al equipo de reparto antes de volver a intentar.');
      }
    } finally { flight.current = false; setBusy(false); }
  }
  async function reconcile() {
    if (flight.current) return;
    flight.current = true; setBusy(true);
    try { await refresh(phase === 'conflict'); } finally { flight.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="release-driver-title" aria-describedby="release-driver-description" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-[28px] border border-black/5 bg-white p-6 text-neutral-900 shadow-[0_24px_80px_rgba(15,15,15,0.25)] backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white" onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => { if (!busy) onClose(); }}>
    <button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose} className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"><X className="h-5 w-5" aria-hidden="true" /></button>
    <div className="flex flex-col items-center text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"><Package className="h-6 w-6" aria-hidden="true" /></span>
      <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.16em] text-red-600 dark:text-red-400">Pedido {order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : order.orderReference}</p>
      <h2 id="release-driver-title" className="mt-1.5 text-xl font-bold tracking-tight">¿Liberar pedido?</h2>
      <p id="release-driver-description" className="mt-2 text-sm leading-relaxed text-neutral-500 dark:text-zinc-400">Quedará disponible para otro repartidor. El QR anterior dejará de funcionar.</p>
    </div>
    <div className="mt-5 rounded-2xl bg-neutral-50 px-4 py-3 dark:bg-zinc-800">
      <p className="text-xs font-semibold text-neutral-500 dark:text-zinc-400">Repartidor actual</p>
      <p className="mt-1 break-words text-sm font-bold">{observed.driverName}</p>
    </div>
    {phase === 'confirm' && <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl text-sm leading-relaxed text-neutral-600 dark:text-zinc-300"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-red-600" /> Ya coordiné el cambio con el repartidor.</label>}
    {phase === 'confirm' && !canSubmit && <p role="status" className="mt-4 text-sm text-neutral-600 dark:text-zinc-300">La información cambió o no se puede verificar. Cierra y actualiza los pedidos.</p>}
    {message && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{message}</p>}
    {phase === 'confirm' ? <button type="button" disabled={busy || !canSubmit || !acknowledged} onClick={() => void submit()} className="mt-5 min-h-12 w-full rounded-2xl bg-red-600 px-4 text-sm font-bold text-white transition hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Liberando…' : 'Sí, liberar pedido'}</button> : phase !== 'unavailable' && <button type="button" disabled={busy} onClick={() => void reconcile()} className="mt-5 min-h-12 w-full rounded-2xl bg-neutral-900 px-4 text-sm font-bold text-white transition hover:bg-neutral-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">Actualizar pedidos</button>}
    <button type="button" disabled={busy} onClick={onClose} className="mt-2 min-h-11 w-full rounded-2xl text-sm font-bold text-neutral-500 transition hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800">Cancelar</button>
  </dialog>;
}
