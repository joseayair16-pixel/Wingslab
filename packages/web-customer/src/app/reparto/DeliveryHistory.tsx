'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, History, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DriverDeliveryError, getDriverDeliveryHistorySummary, listDriverDeliveryHistory, type DriverHistoryEntry } from '../../lib/driver-delivery-account';
import { clearDriverSession, driverSessionReplaced, readDriverSession } from '../../lib/driver-session';

type SummaryPeriod = 'day' | 'week' | 'month';
type HistorySummary = { period: SummaryPeriod; count: number; start: string; end: string };
const periods: { value: SummaryPeriod; label: string }[] = [
  { value: 'day', label: 'Hoy' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
];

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
  const summaryGeneration = useRef(0);
  const [period, setPeriod] = useState<SummaryPeriod>('day');
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryMessage, setSummaryMessage] = useState('');
  const [summaryRefresh, setSummaryRefresh] = useState(0);

  useEffect(() => {
    const session = readDriverSession(localStorage);
    if (!session) { router.replace('/reparto/acceso'); return; }
    const current = ++summaryGeneration.current;
    setSummary(null);
    setSummaryLoading(true);
    setSummaryMessage('');
    void getDriverDeliveryHistorySummary(session, period).then(result => {
      if (current !== summaryGeneration.current) return;
      if (driverSessionReplaced(localStorage, session) || !readDriverSession(localStorage)) {
        summaryGeneration.current++;
        setSummary(null);
        setSummaryLoading(false);
        setSummaryMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        setEntries([]);
        setCursor(null);
        return;
      }
      setSummary(result);
    }).catch(error => {
      if (current !== summaryGeneration.current) return;
      if (driverSessionReplaced(localStorage, session)) {
        summaryGeneration.current++;
        setSummary(null);
        setSummaryLoading(false);
        setSummaryMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        setEntries([]);
        setCursor(null);
      } else if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
        generation.current++;
        pending.current = false;
        setEntries([]);
        setCursor(null);
        clearDriverSession(localStorage);
        router.replace('/reparto/acceso');
      } else {
        setSummaryMessage(error instanceof DriverDeliveryError && error.kind === 'forbidden'
          ? 'Esta cuenta no tiene acceso al resumen.'
          : 'No se pudo cargar el resumen. Comprueba tu conexión e intenta de nuevo.');
      }
    }).finally(() => {
      if (current === summaryGeneration.current) setSummaryLoading(false);
    });
    return () => { summaryGeneration.current++; };
  }, [period, router, summaryRefresh]);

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
        summaryGeneration.current++;
        setSummary(null);
        setSummaryLoading(false);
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
      summaryGeneration.current++;
      pending.current = false;
      setEntries([]);
      setCursor(null);
      setLoading(false);
      setSummary(null);
      setSummaryLoading(false);
      setSummaryMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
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

  return (
    <section aria-labelledby="history-heading" className="mt-5 pb-4">
      <div className={`relative overflow-hidden rounded-[28px] border p-5 shadow-[0_12px_32px_rgba(0,0,0,0.06)] ${darkMode ? 'border-zinc-800 bg-zinc-900 text-white' : 'border-neutral-200 bg-white text-neutral-900'}`}>
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-700 via-red-500 to-orange-300" />
        <div className="flex items-start gap-3.5">
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-red-950/60 text-red-300' : 'bg-red-50 text-red-700'}`}><History className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1"><p className={`text-[11px] font-bold uppercase tracking-widest ${darkMode ? 'text-red-400' : 'text-red-700'}`}>Tu actividad</p><h2 id="history-heading" className="mt-1 text-xl font-black tracking-tight">Historial de entregas</h2><p className={`mt-1 text-sm ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>Tus entregas confirmadas, de la más reciente a la más antigua.</p></div>
          <button type="button" onClick={() => { void load(); setSummaryRefresh(value => value + 1); }} disabled={loading || summaryLoading} aria-label="Actualizar historial y resumen" title="Actualizar historial y resumen" className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-300' : 'border-neutral-200 text-neutral-600'}`}><RefreshCw className={`h-4 w-4 ${loading || summaryLoading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" /></button>
        </div>
      </div>
      <div className={`mt-4 rounded-[24px] border p-4 shadow-sm ${darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-neutral-200 bg-white'}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className={`text-sm font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Resumen de entregas</h3>
            <p className={`mt-1 text-xs ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>El periodo solo aplica a este resumen. El historial completo sigue abajo, por páginas.</p>
          </div>
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${darkMode ? 'bg-red-950/60 text-red-300' : 'bg-red-50 text-red-700'}`}><CalendarDays className="h-5 w-5" aria-hidden="true" /></span>
        </div>
        <div role="group" aria-label="Periodo del resumen" className={`mt-4 grid grid-cols-3 gap-1 rounded-2xl p-1 ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}>
          {periods.map(option => <button key={option.value} type="button" aria-pressed={period === option.value} onClick={() => { if (option.value !== period) { summaryGeneration.current++; setSummary(null); setSummaryLoading(true); setSummaryMessage(''); setPeriod(option.value); } }} className={`min-h-11 rounded-xl text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${period === option.value ? (darkMode ? 'bg-zinc-700 text-white shadow-sm' : 'bg-white text-red-700 shadow-sm') : (darkMode ? 'text-zinc-400' : 'text-neutral-600')}`}>{option.label}</button>)}
        </div>
        <div className="mt-4 min-h-[68px]" aria-live="polite" aria-busy={summaryLoading}>
          {summaryLoading ? <p role="status" className={`text-sm ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>Cargando resumen…</p>
            : summaryMessage ? <div role="alert" className={`text-sm ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}><p>{summaryMessage}</p><button type="button" onClick={() => setSummaryRefresh(value => value + 1)} className={`mt-1 min-h-11 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'text-red-400' : 'text-red-700'}`}>Reintentar resumen</button></div>
              : summary && summary.period === period ? <div className="flex items-end gap-3"><span className={`text-4xl font-black tabular-nums tracking-tight ${darkMode ? 'text-white' : 'text-neutral-900'}`}>{summary.count.toLocaleString('es-MX')}</span><span className={`pb-1 text-sm font-semibold ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>{summary.count === 1 ? 'entrega confirmada' : 'entregas confirmadas'}</span></div> : null}
        </div>
      </div>
      {loading && <p role="status" className={`mt-5 px-1 text-sm ${darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}>Cargando historial…</p>}
      {message && <div role="alert" className={`mt-5 rounded-2xl p-4 text-sm ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}><p>{message}</p><button type="button" onClick={() => void load(retryCursor, retryPage)} className="mt-3 min-h-11 font-bold text-red-600">Reintentar</button></div>}
      {!loading && !message && !entries.length && <div className={`mt-5 rounded-[24px] border p-6 text-center ${darkMode ? 'border-zinc-800 bg-zinc-900 text-zinc-300' : 'border-neutral-200 bg-white text-neutral-600'}`}><CalendarDays className={`mx-auto h-7 w-7 ${darkMode ? 'text-zinc-500' : 'text-neutral-400'}`} aria-hidden="true" /><p className={`mt-3 font-bold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>Aún no hay entregas registradas</p><p className="mt-1 text-sm">Aquí aparecerán tus entregas confirmadas.</p></div>}
      {!loading && !message && entries.length > 0 && <div className="mt-5 space-y-5">
        <div className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[11px] ${darkMode ? 'border-zinc-800 bg-zinc-900/70 text-zinc-400' : 'border-neutral-200/80 bg-white/80 text-neutral-500'}`}>
          <span className={`inline-flex items-center gap-2 font-bold ${darkMode ? 'text-zinc-200' : 'text-neutral-700'}`}><span className={`rounded-lg px-2 py-1 tabular-nums ${darkMode ? 'bg-zinc-800' : 'bg-neutral-100'}`}>Página {pageIndex + 1}</span><span>{entries.length} {entries.length === 1 ? 'entrega' : 'entregas'}</span></span>
          <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />Hora de Ciudad de México</span>
        </div>
        {grouped.map(group => <div key={group.key}>
          <h3 className={`mb-2 px-1 text-xs font-bold capitalize ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>{group.title}</h3>
          <ul className={`overflow-hidden rounded-[22px] border ${darkMode ? 'divide-y divide-zinc-800 border-zinc-800 bg-zinc-900' : 'divide-y divide-neutral-100 border-neutral-200 bg-white'}`}>
            {group.entries.map(entry => <li key={entry.orderId} className="flex items-center gap-3 px-4 py-4">
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-emerald-950/70 text-emerald-400' : 'bg-emerald-50 text-emerald-700'}`}><Check className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1"><p className={`break-words text-sm font-extrabold ${darkMode ? 'text-white' : 'text-neutral-900'}`}>{entry.dailyCounter != null ? `Pedido #${String(entry.dailyCounter).padStart(2, '0')}` : entry.orderReference?.trim() ? `Pedido ${entry.orderReference}` : 'Entrega confirmada'}</p><p className={`mt-1 text-xs ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}><time dateTime={entry.confirmedAt}>{new Date(entry.confirmedAt).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' })}</time></p></div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${darkMode ? 'bg-emerald-950/70 text-emerald-400' : 'bg-emerald-50 text-emerald-700'}`}>Entregada</span>
            </li>)}
          </ul>
        </div>)}
        {(pageIndex > 0 || cursor) && <nav aria-label="Páginas del historial" className="flex items-center gap-2">
          <button type="button" disabled={loading || pageIndex === 0} onClick={() => void load(pages[pageIndex - 1], pageIndex - 1)} className={`flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl border text-sm font-bold disabled:opacity-40 ${darkMode ? 'border-zinc-700 bg-zinc-900 text-white' : 'border-neutral-200 bg-white text-neutral-700'}`}><ChevronLeft className="h-4 w-4" aria-hidden="true" />Anteriores</button>
          <button type="button" disabled={loading || !cursor} onClick={() => { if (cursor) void load(cursor, pageIndex + 1); }} className="flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl bg-red-700 text-sm font-bold text-white disabled:opacity-40">Más antiguas<ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
        </nav>}
      </div>}
    </section>
  );
}
