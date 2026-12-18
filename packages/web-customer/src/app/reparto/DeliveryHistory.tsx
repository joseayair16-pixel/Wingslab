'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DriverDeliveryError, listDriverDeliveryHistory, type DriverHistoryEntry } from '../../lib/driver-delivery-account';
import { clearDriverSession, driverSessionReplaced, readDriverSession } from '../../lib/driver-session';

export default function DeliveryHistory({ darkMode }: { darkMode: boolean }) {
  const router = useRouter();
  const [entries, setEntries] = useState<DriverHistoryEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [retryCursor, setRetryCursor] = useState<string | undefined>();
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [retryPage, setRetryPage] = useState(0);
  const generation = useRef(0);
  const pending = useRef(false);

  const load = useCallback(async (next?: string, targetPage = 0) => {
    if (pending.current) return;
    const session = readDriverSession(localStorage);
    if (!session) { router.replace('/reparto/acceso'); return; }
    const current = ++generation.current;
    pending.current = true;
    setLoading(true);
    setMessage('');
    setRetryCursor(next);
    setRetryPage(targetPage);
    try {
      const page = await listDriverDeliveryHistory(session, next);
      if (current !== generation.current) return;
      if (driverSessionReplaced(localStorage, session) || !readDriverSession(localStorage)) {
        generation.current++;
        pending.current = false;
        setEntries([]);
        setCursor(null);
        setLoading(false);
        setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        return;
      }
      setEntries(page.items);
      setCursor(page.nextCursor);
      setPageIndex(targetPage);
      setPages(previous => {
        const updated = previous.slice(0, targetPage + 1);
        updated[targetPage] = next;
        if (page.nextCursor) updated[targetPage + 1] = page.nextCursor;
        return updated;
      });
    } catch (error) {
      if (current !== generation.current) return;
      if (driverSessionReplaced(localStorage, session)) {
        generation.current++;
        pending.current = false;
        setEntries([]);
        setCursor(null);
        setLoading(false);
        setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
      } else if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
        setEntries([]);
        clearDriverSession(localStorage);
        router.replace('/reparto/acceso');
      } else {
        setMessage(error instanceof DriverDeliveryError && error.kind === 'forbidden'
          ? 'Esta cuenta no tiene acceso al historial.'
          : 'No se pudo cargar el historial. Comprueba tu conexión e intenta de nuevo.');
      }
    } finally {
      if (current === generation.current) { pending.current = false; setLoading(false); }
    }
  }, [router]);

  useEffect(() => {
    void load();
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key && event.key !== 'wingslab_driver_account_session')) return;
      generation.current++;
      pending.current = false;
      setEntries([]);
      setCursor(null);
      setLoading(false);
      setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
    };
    window.addEventListener('storage', onStorage);
    return () => { generation.current++; pending.current = false; window.removeEventListener('storage', onStorage); };
  }, [load]);

  const grouped = entries.reduce<{ key: string; title: string; entries: DriverHistoryEntry[] }[]>((groups, entry) => {
    const date = new Date(entry.confirmedAt);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    const previous = groups[groups.length - 1];
    if (previous?.key === key) previous.entries.push(entry);
    else groups.push({
      key,
      title: new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date),
      entries: [entry],
    });
    return groups;
  }, []);

  const card = darkMode
    ? 'border-zinc-800 bg-zinc-900'
    : 'border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]';
  const muted = darkMode ? 'text-zinc-400' : 'text-neutral-500';

  return (
    <section aria-labelledby="history-heading" className="mt-4 pb-4">
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 id="history-heading" className={`text-xl font-black tracking-tight ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Historial</h2>
          <p className={`mt-0.5 text-sm ${muted}`}>Tus entregas confirmadas, de la más reciente a la más antigua.</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Actualizar historial"
          title="Actualizar historial"
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border transition active:scale-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-200 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
        >
          <RefreshCw className={`h-[18px] w-[18px] ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {loading && (
        <div className="mt-5 space-y-3" aria-busy="true">
          <p role="status" className="sr-only">Cargando historial…</p>
          {[0, 1, 2].map(index => (
            <div key={index} className={`rounded-[22px] border p-4 ${card}`} aria-hidden="true">
              <div className="flex items-center gap-3">
                <div className={`h-11 w-11 rounded-2xl motion-safe:animate-pulse ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className={`h-4 w-28 max-w-full rounded-md motion-safe:animate-pulse ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
                  <div className={`h-3 w-16 rounded-md motion-safe:animate-pulse ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
                </div>
                <div className={`h-6 w-16 rounded-full motion-safe:animate-pulse ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`} />
              </div>
            </div>
          ))}
        </div>
      )}

      {message && (
        <div role="alert" className={`mt-5 rounded-2xl border p-4 text-sm ${darkMode ? 'border-zinc-800 bg-zinc-900 text-zinc-200' : 'border-neutral-200 bg-white text-neutral-700'}`}>
          <p>{message}</p>
          <button
            type="button"
            onClick={() => void load(retryCursor, retryPage)}
            className={`mt-3 inline-flex min-h-11 items-center rounded-xl border px-4 font-bold transition active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-red-300 hover:bg-zinc-800' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}`}
          >
            Reintentar
          </button>
        </div>
      )}

      {!loading && !message && !entries.length && (
        <div className={`mt-5 flex flex-col items-center rounded-[24px] border px-5 py-8 text-center ${card}`}>
          <span className={`grid h-16 w-16 place-items-center rounded-full ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-500'}`}>
            <CalendarDays className="h-7 w-7" aria-hidden="true" />
          </span>
          <p className={`mt-4 text-base font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Aún no hay entregas registradas</p>
          <p className={`mx-auto mt-1 max-w-xs text-sm leading-relaxed ${muted}`}>Cuando completes una entrega aparecerá aquí con su fecha y hora.</p>
        </div>
      )}

      {!loading && !message && entries.length > 0 && (
        <div className="mt-5 space-y-5">
          <div className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[11px] ${darkMode ? 'border-zinc-800 bg-zinc-900/70 text-zinc-400' : 'border-neutral-200/80 bg-white/80 text-neutral-500'}`}>
            <span className={`inline-flex items-center gap-2 font-bold ${darkMode ? 'text-zinc-200' : 'text-neutral-700'}`}>
              <span className={`rounded-lg px-2 py-1 tabular-nums ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}>Página {pageIndex + 1}</span>
              <span>{entries.length} {entries.length === 1 ? 'entrega' : 'entregas'}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />Hora de Ciudad de México
            </span>
          </div>

          {grouped.map(group => (
            <div key={group.key}>
              <div className="mb-2 flex items-center justify-between gap-3 px-1">
                <h3 className={`text-xs font-bold capitalize ${muted}`}>{group.title}</h3>
                <span className={`shrink-0 text-[10px] font-semibold ${muted}`}>
                  {group.entries.length} {group.entries.length === 1 ? 'entrega' : 'entregas'}
                </span>
              </div>
              <ul className={`overflow-hidden rounded-[24px] border ${darkMode ? 'divide-y divide-zinc-800 border-zinc-800 bg-zinc-900' : 'divide-y divide-neutral-100 border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
                {group.entries.map(entry => (
                  <li key={entry.orderId} className="flex items-center gap-3.5 px-4 py-4">
                    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-emerald-950/70 text-emerald-400' : 'bg-emerald-50 text-emerald-700'}`}>
                      <Check className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={`break-words text-sm font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>
                        {entry.dailyCounter != null ? `Pedido #${String(entry.dailyCounter).padStart(2, '0')}` : entry.orderReference?.trim() ? `Pedido ${entry.orderReference}` : 'Entrega confirmada'}
                      </p>
                      <p className={`mt-0.5 text-xs ${muted}`}>
                        <time dateTime={entry.confirmedAt}>
                          {new Date(entry.confirmedAt).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' })}
                        </time>
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${darkMode ? 'bg-emerald-950/70 text-emerald-400' : 'bg-emerald-50 text-emerald-700'}`}>
                      Entregada
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {(pageIndex > 0 || cursor) && (
            <nav aria-label="Páginas del historial" className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading || pageIndex === 0}
                onClick={() => void load(pages[pageIndex - 1], pageIndex - 1)}
                className={`flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl border text-sm font-bold transition active:scale-[0.98] disabled:opacity-40 ${darkMode ? 'border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />Anteriores
              </button>
              <button
                type="button"
                disabled={loading || !cursor}
                onClick={() => { if (cursor) void load(cursor, pageIndex + 1); }}
                className={`flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl border text-sm font-bold transition active:scale-[0.98] disabled:opacity-40 ${darkMode ? 'border-red-900/50 bg-red-950/30 text-red-300 hover:bg-red-950/50' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}`}
              >
                Más antiguas<ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          )}
        </div>
      )}
    </section>
  );
}
