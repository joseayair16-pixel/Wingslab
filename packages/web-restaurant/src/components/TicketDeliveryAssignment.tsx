'use client';

import { useRestaurantRequestJson } from '../lib/restaurant-authenticated-context';
import { Bike, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { parseAssignments, type DeliveryAssignment } from '../lib/driver-assignment';

export type TicketAssignmentResult = { state: 'loading' } | { state: 'error' } | { state: 'ready'; assignment: DeliveryAssignment | null };

/** QR claims are authoritative; legacy order.driver does not represent account assignments. */
export function useTicketDeliveryAssignment(apiBase: string, token: string, orderId: string | null) {
  const requestJson = useRestaurantRequestJson();
  const [result, setResult] = useState<{ scope: string; value: TicketAssignmentResult }>({ scope: '', value: { state: 'loading' } });
  const [attempt, setAttempt] = useState(0);
  const scope = `${apiBase}\n${token}\n${orderId ?? ''}`;

  useEffect(() => {
    if (!orderId || !token) return;
    let active = true;
    let sequence = 0;
    setResult({ scope, value: { state: 'loading' } });
    const refresh = async () => {
      const current = ++sequence;
      try {
        const response = await requestJson<unknown>({ apiBase, token, path: '/wingslab/restaurant/delivery/assignments', retry: { attempts: 0 } });
        const assignments = parseAssignments(response);
        if (active && current === sequence) setResult({ scope, value: { state: 'ready', assignment: assignments[orderId] ?? null } });
      } catch {
        if (active && current === sequence) setResult({ scope, value: { state: 'error' } });
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    void refresh();
    const timer = window.setInterval(onVisible, 10000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [apiBase, token, orderId, attempt, scope, requestJson]);
  return { result: result.scope === scope ? result.value : { state: 'loading' } as TicketAssignmentResult, retry: () => setAttempt(value => value + 1) };
}

export function TicketDeliveryAssignment({ result, retry, onReassign, onRelease }: { result: TicketAssignmentResult; retry: () => void; onReassign?: () => void; onRelease?: () => void }) {
  return (
    <section aria-label="Asignación de reparto" className="my-3 rounded-2xl border border-neutral-200/80 bg-neutral-50/70 px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-800/60">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"><Bike className="h-[18px] w-[18px]" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-neutral-500 dark:text-zinc-400">Reparto</p>
          <p role="status" className="mt-0.5 break-words text-sm font-bold text-neutral-900 dark:text-white">
            {result.state === 'loading' ? 'Consultando asignación…' : result.state === 'error' ? 'No se pudo consultar la asignación' : result.assignment ? result.assignment.driverName : 'Sin repartidor asignado'}
          </p>
          {result.state === 'ready' && result.assignment && <p className="mt-0.5 text-xs text-neutral-600 dark:text-zinc-300">{result.assignment.status === 'IN_TRANSIT' ? 'En entrega' : 'Asignado · pendiente de recolección'}</p>}
        </div>
        {result.state === 'error' && <button type="button" onClick={retry} className="flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-bold text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 dark:text-red-300"><RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar</button>}
      </div>
      {(onReassign || onRelease) && (
        <div className="mt-2.5 flex flex-wrap gap-2 border-t border-neutral-200/70 pt-2.5 dark:border-zinc-700">
          {onReassign && <button type="button" onClick={onReassign} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-700 shadow-sm transition hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 active:scale-[0.98] dark:border-red-900 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950/40"><Bike className="h-4 w-4" aria-hidden="true" />Cambiar repartidor</button>}
          {onRelease && <button type="button" onClick={onRelease} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-bold text-neutral-700 shadow-sm transition hover:border-red-200 hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 active:scale-[0.98] dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-red-800 dark:hover:bg-red-950/40 dark:hover:text-red-300">Liberar pedido</button>}
        </div>
      )}
    </section>
  );
}
