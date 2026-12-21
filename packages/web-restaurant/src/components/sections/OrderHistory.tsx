'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRequestErrorMessage } from '@sadel/shared';
import { History as HistoryIcon, X } from 'lucide-react';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { historyRange, type HistoryPeriod } from '../../lib/order-history';

type HistoryOrder = { id: string; orderReference: string; dailyCounter?: number | null; status: string; createdAt: string; totalAmount: number };
type HistoryPage<T> = { items: T[]; page: number; limit: number; total: number; totalPages: number };
const labels: Record<string, string> = { DELIVERED: 'Entregado', COMPLETED: 'Completado', REJECTED: 'Rechazado', CANCELLED: 'Cancelado' };

export function OrderHistory<T extends HistoryOrder>({ apiBase, token, renderDetail }: { apiBase: string; token: string; renderDetail: (order: T) => React.ReactNode }) {
  const requestJson = useRestaurantRequestJson();
  const [period, setPeriod] = useState<HistoryPeriod>('30');
  const [dates, setDates] = useState(() => historyRange('30'));
  const [status, setStatus] = useState('ALL');
  const [fulfillment, setFulfillment] = useState('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<HistoryPage<T> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<T | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const validDates = Boolean(dates.from && dates.to && dates.from <= dates.to);
  const call = useCallback((query: URLSearchParams) => requestJson<{ success: true; data: HistoryPage<T> }>({ apiBase, token, path: `/restaurant-panel/historial-pedidos?${query}`, retry: { attempts: 0 }, fallbackMessage: 'No se pudo cargar el historial.' }), [apiBase, token, requestJson]);

  useEffect(() => { const timer = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 350); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => {
    if (!validDates) { setData(null); setLoading(false); setError(''); return; }
    let current = true;
    setLoading(true); setError(''); setData(null);
    const query = new URLSearchParams({ ...dates, status, fulfillment, search: debouncedSearch, page: String(page), limit: '25' });
    void call(query).then(result => {
      if (!current) return;
      if (result.data.totalPages > 0 && page > result.data.totalPages) { setPage(result.data.totalPages); return; }
      setData(result.data);
    }).catch(reason => { if (current) setError(getRequestErrorMessage(reason, 'No se pudo cargar el historial.')); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [call, dates, status, fulfillment, debouncedSearch, page, version, validDates]);
  useEffect(() => {
    if (!selected) return;
    closeRef.current?.focus();
    return () => { returnFocus.current?.focus(); };
  }, [selected]);

  return <div className="space-y-4">
    <p className="wl-orders-overview-note">Consulta pedidos finalizados. El historial no modifica las órdenes activas. Las fechas del listado se muestran en hora de Ciudad de México.</p>
    <div className="wl-orders-toolbar wl-orders-toolbar--history">
      <label className="wl-orders-search"><span>Buscar en historial</span><span className="wl-orders-search-field"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></svg><input type="search" maxLength={100} placeholder="Orden, cliente, teléfono o producto" value={search} onChange={event => setSearch(event.target.value)} /></span></label>
      <label className="wl-orders-filter"><span>Periodo</span><select value={period} onChange={event => { const value = event.target.value as HistoryPeriod; setPeriod(value); if (value !== 'custom') setDates(historyRange(value)); setPage(1); }}><option value="30">Últimos 30 días</option><option value="today">Hoy</option><option value="yesterday">Ayer</option><option value="week">Esta semana</option><option value="month">Este mes</option><option value="custom">Personalizado</option></select></label>
      {period === 'custom' && <><label className="wl-orders-filter"><span>Desde</span><input type="date" value={dates.from} onChange={event => { setDates(previous => ({ ...previous, from: event.target.value })); setPage(1); }} /></label><label className="wl-orders-filter"><span>Hasta</span><input type="date" value={dates.to} onChange={event => { setDates(previous => ({ ...previous, to: event.target.value })); setPage(1); }} /></label></>}
      <label className="wl-orders-filter"><span>Estado</span><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="ALL">Todos</option><option value="DELIVERED">Entregados</option><option value="REJECTED">Rechazados</option><option value="CANCELLED">Cancelados</option></select></label>
      <label className="wl-orders-filter"><span>Tipo de entrega</span><select value={fulfillment} onChange={event => { setFulfillment(event.target.value); setPage(1); }}><option value="ALL">Todos</option><option value="DELIVERY">A domicilio</option><option value="PICKUP">Para recoger</option></select></label>
    </div>
    {!validDates && <p role="alert">Selecciona un rango de fechas válido.</p>}
    {loading && <p role="status">Cargando historial…</p>}
    {error && <div role="alert"><p>{error}</p><button type="button" className="wl-orders-refresh" onClick={() => setVersion(value => value + 1)}>Reintentar</button></div>}
    {data && !loading && <><p>{data.total} {data.total === 1 ? 'pedido' : 'pedidos'}</p>{data.items.length === 0 ? <p>No hay pedidos para estos filtros.</p> : <div className="wl-orders-list space-y-2">{data.items.map(order => <article key={order.id} className="wl-order-card rounded-xl border border-neutral-200 bg-white px-5 py-4"><button type="button" className="wl-order-summary" aria-haspopup="dialog" onClick={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setSelected(order); }}><span className="wl-order-summary-primary"><strong>{order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : order.orderReference}</strong><span>{labels[order.status] || order.status}</span><span>{new Date(order.createdAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}</span></span><span className="wl-order-summary-billing">{new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(order.totalAmount)}</span><span>Ver detalle →</span></button></article>)}</div>}<nav aria-label="Páginas del historial" className="flex items-center gap-3"><button type="button" className="wl-orders-refresh" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Anterior</button><span>Página {data.page} de {Math.max(1, data.totalPages)}</span><button type="button" className="wl-orders-refresh" disabled={page >= data.totalPages} onClick={() => setPage(value => value + 1)}>Siguiente</button></nav></>}
    {selected && <div className="wl-comanda-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}><section className="wl-comanda-modal wl-comanda-modal--history" role="dialog" aria-modal="true" aria-labelledby="history-ticket-title" onKeyDown={event => { if (event.key === 'Escape') setSelected(null); if (event.key === 'Tab') { const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)')); if (!buttons.length) { event.preventDefault(); return; } if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1].focus(); } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0].focus(); } } }}><div className="wl-comanda-heading"><div className="wl-comanda-heading-info"><span className="wl-comanda-heading-icon"><HistoryIcon aria-hidden="true" /></span><div className="min-w-0"><span className="wl-comanda-eyebrow">Historial · Solo lectura</span><div className="wl-comanda-title"><h2 id="history-ticket-title">{selected.orderReference}</h2><span className={`wl-comanda-status-pill is-${selected.status.toLowerCase()}`}><i aria-hidden="true" />{labels[selected.status] || selected.status}</span></div></div></div><button ref={closeRef} type="button" className="wl-comanda-close" aria-label="Cerrar detalle del pedido" onClick={() => setSelected(null)}><X aria-hidden="true" /><span>Cerrar</span></button></div><div className="wl-comanda-content"><div className="wl-comanda-body">{renderDetail(selected)}</div></div><div className="wl-comanda-actions wl-comanda-actions--history"><div className="wl-comanda-footer-total"><span>Total del pedido</span><strong>{new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(selected.totalAmount)}</strong></div></div></section></div>}
  </div>;
}
