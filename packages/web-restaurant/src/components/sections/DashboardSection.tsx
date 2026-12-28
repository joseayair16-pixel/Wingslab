'use client';
import { Bike, CalendarDays, Pause, Play, Power, PackageCheck, ReceiptText, Ticket, TrendingUp, Users, Wallet } from 'lucide-react';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { isActiveOrderStatus } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { useSharedClock } from '../../lib/clock';
import { AssignDriver } from './AssignDriver';
import { DeliveryAssignmentChoice } from '../DeliveryAssignmentChoice';
import { ReassignDriver } from './ReassignDriver';
import { ReleaseDriver } from './ReleaseDriver';
import { assignmentLabel, canAssignDriver, canReassignDriver, deliveryQrAvailability, parseAssignments, type AssignmentState, type DeliveryAssignment } from '../../lib/driver-assignment';
import { useReassignCapability } from '../../lib/use-reassign-capability';

function incrementRef(ref: { current: number }): void {
  ref.current += 1;
}

function useRestaurantReport(apiBase: string, token: string, query: string) {
  const requestJson = useRestaurantRequestJson();
  const [result, setResult] = useState<{ data: any; query: string; apiBase: string; token: string } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true); setError('');
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('La consulta tardó demasiado. Comprueba tu conexión e intenta de nuevo.')), 12000); });
    const request = requestJson<{ success: boolean; data: any }>({ apiBase, path: `/restaurant-panel/reportes?${query}`, token, timeoutMs: 10000, retry: { attempts: 0 }, fallbackMessage: 'No se pudo cargar el reporte.' });
    void Promise.race([request, deadline]).then(result => {
      if (!result?.data?.sales || !result.data.customers || !result.data.operations || !Array.isArray(result.data.topProducts) || !Array.isArray(result.data.promotions)) throw new Error('El reporte recibido está incompleto. Intenta de nuevo.');
      if (active) setResult({ data: result.data, query, apiBase, token });
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'No se pudo cargar el reporte.'); }).finally(() => { clearTimeout(timer); if (active) setLoading(false); });
    return () => { active = false; clearTimeout(timer); };
  }, [apiBase, token, query, attempt, requestJson]);
  const currentResult = result?.apiBase === apiBase && result.token === token ? result : null;
  return { data: currentResult?.query === query ? currentResult.data : null, error, loading: loading || (!!currentResult && currentResult.query !== query && !error), retry: () => setAttempt(value => value + 1) };
}

interface DashboardSectionProps {
  apiBase: string;
  token: string;
  orders: any[];
  profile: any;
  products: any[];
  kitchenClockNow: number;
  isPrintingTicket: boolean;
  unreadMessagesMap: Record<string, number>;
  updatingOperationalStatus: boolean;
  isBusinessOpen: boolean;
  isBusinessPaused: boolean;
  isWithinHours: boolean;
  operationalStatusLabel: string;
  restaurantName: string;
  onTogglePause: () => void;
  onRefreshOrders: () => Promise<boolean>;
  onGenerateAssignmentQr: (orderId: string, isCurrent: () => boolean) => Promise<void>;
  qrBusy: boolean;
  uncertainAssignments: Record<string, boolean>;
  setUncertainAssignments: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onToggleOperational: () => void;
  onSelectOrderForTicket: (order: any) => void;
  onSelectOrderForEtaExtension: (order: any) => void;
  onSetActiveTicketTab: (tab: string) => void;
  onPrintTicket: (order: any) => void;
  onPushToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  formatCurrency: (amount: number) => string;
  formatDate: (date: string) => string;
  getPreparationRemainingMs: (order: any, now: number) => number | null;
  isPreparationTimeUrgent: (order: any, now: number) => boolean;
  getRestaurantCollectionAmount: (order: any, profile?: { id?: string; hasOwnDelivery?: boolean } | null) => number;
}

export const DashboardSection = React.memo(function DashboardSection({
  apiBase, token, orders, profile, products, kitchenClockNow, isPrintingTicket,
  unreadMessagesMap, updatingOperationalStatus, isBusinessOpen, isBusinessPaused,
  isWithinHours, operationalStatusLabel, restaurantName,
  onTogglePause, onToggleOperational, onSelectOrderForTicket, onRefreshOrders,
  onSelectOrderForEtaExtension, onSetActiveTicketTab, onPrintTicket,
  onPushToast,
  formatCurrency, formatDate, getPreparationRemainingMs, isPreparationTimeUrgent,
  getRestaurantCollectionAmount,
  onGenerateAssignmentQr, qrBusy, uncertainAssignments, setUncertainAssignments,
}: DashboardSectionProps) {
  const requestJson = useRestaurantRequestJson();
  const [weekOffset, setWeekOffset] = useState(0);
  const [assignOrderId, setAssignOrderId] = useState<string | null>(null);
  const [choiceOrderId, setChoiceOrderId] = useState<string | null>(null);
  const [checkingQr, setCheckingQr] = useState(false);
  const qrFlight = useRef(false);
  const choiceEpoch = useRef(0);
  const [reassign, setReassign] = useState<{ orderId: string; observed: DeliveryAssignment } | null>(null);
  const [release, setRelease] = useState<{ orderId: string; observed: DeliveryAssignment } | null>(null);
  const scope = `${apiBase}\n${token}\n${profile?.id || ''}`;
  const [assignmentResult, setAssignmentResult] = useState<{ scope: string; value: AssignmentState }>({ scope, value: { state: 'loading' } });
  const assignmentSequence = useRef(0);
  const assignments: AssignmentState = assignmentResult.scope === scope ? assignmentResult.value : { state: 'loading' };
  const loadAssignments = useCallback(async (): Promise<Record<string, DeliveryAssignment> | null> => {
    const sequence = ++assignmentSequence.current;
    setAssignmentResult({ scope, value: { state: 'loading' } });
    try {
      const result = await requestJson<unknown>({ apiBase, token, path: '/wingslab/restaurant/delivery/assignments', retry: { attempts: 0 } });
      const data = parseAssignments(result);
      if (sequence !== assignmentSequence.current) return null;
      setAssignmentResult({ scope, value: { state: 'ready', assignments: data } });
      return data;
    } catch {
      if (sequence === assignmentSequence.current) setAssignmentResult({ scope, value: { state: 'error' } });
      return null;
    }
  }, [apiBase, token, scope, requestJson]);
  const capability = useReassignCapability(apiBase, token, profile?.id, !!profile?.hasOwnDelivery, loadAssignments, onRefreshOrders);
  const releaseCapability = useReassignCapability(apiBase, token, profile?.id, !!profile?.hasOwnDelivery, loadAssignments, onRefreshOrders, 'release');
  const reassignEnabled = capability.enabled;
  useEffect(() => {
    choiceEpoch.current++;
    setAssignOrderId(null);
    setChoiceOrderId(null);
    setReassign(null);
    setRelease(null);
    if (profile?.hasOwnDelivery) void loadAssignments();
    const onVisible = () => { if (document.visibilityState === 'visible' && profile?.hasOwnDelivery) { void loadAssignments(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { incrementRef(choiceEpoch); incrementRef(assignmentSequence); document.removeEventListener('visibilitychange', onVisible); };
  }, [loadAssignments, profile?.hasOwnDelivery]);
  useEffect(() => {
    if (!profile?.hasOwnDelivery || assignOrderId || choiceOrderId || reassign || release) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadAssignments(); }, 30000);
    return () => window.clearInterval(timer);
  }, [loadAssignments, profile?.hasOwnDelivery, assignOrderId, choiceOrderId, reassign, release]);
  const assignOrder = orders.find(order => order.id === assignOrderId);
  const choiceOrder = orders.find(order => order.id === choiceOrderId);
  const choiceQr = choiceOrder
    ? deliveryQrAvailability({ order: choiceOrder, state: assignments, uncertain: uncertainAssignments[choiceOrder.id] })
    : null;
  const reassignOrder = orders.find(order => order.id === reassign?.orderId);
  const releaseOrder = orders.find(order => order.id === release?.orderId);
  const mexicoToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(kitchenClockNow));
  const [selectedDate, setSelectedDate] = useState('');
  const selectedDay = selectedDate || mexicoToday;
  const { data: report, error: reportError, loading: reportLoading, retry: retryReport } = useRestaurantReport(apiBase, token, `weekOffset=${weekOffset}`);
  const { data: today, error: todayError, loading: todayLoading, retry: retryToday } = useRestaurantReport(apiBase, token, `date=${selectedDay}`);
  const weekOptions = useMemo(() => {
    const anchor = new Date(`${mexicoToday}T12:00:00Z`);
    anchor.setUTCDate(anchor.getUTCDate() - (anchor.getUTCDay() + 6) % 7);
    const format = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'short' });
    return Array.from({ length: 7 }, (_, offset) => {
      const start = new Date(anchor); start.setUTCDate(start.getUTCDate() - offset * 7);
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + 6);
      const label = offset === 0 ? 'Esta semana' : offset === 1 ? 'Semana pasada' : `Hace ${offset} semanas`;
      return { offset, label: `${label} · ${format.format(start)} – ${format.format(end)}`, shortLabel: label, range: `${format.format(start)} – ${format.format(end)}` };
    });
  }, [mexicoToday]);
  const dayLabel = useMemo(() => {
    if (selectedDay === mexicoToday) return 'Hoy';
    const yesterday = new Date(`${mexicoToday}T12:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    if (selectedDay === yesterday.toISOString().slice(0, 10)) return 'Ayer';
    return new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${selectedDay}T12:00:00Z`));
  }, [selectedDay, mexicoToday]);
  const activeOrders = useMemo(() => orders.filter(order => isActiveOrderStatus(order.status)), [orders]);
  const stalePendingOrders = useMemo(() => activeOrders.filter(order => order.status === 'PENDING' && kitchenClockNow - new Date(order.createdAt).getTime() > 180000), [activeOrders, kitchenClockNow]);
  const overdueKitchenOrders = useMemo(() => activeOrders.filter(order => {
    if (!['CONFIRMED', 'PREPARING'].includes(order.status)) return false;
    if (profile?.businessType && profile.businessType !== 'RESTAURANT') return !!order.estimatedDeliveryTime && new Date(order.estimatedDeliveryTime).getTime() <= kitchenClockNow;
    const remaining = getPreparationRemainingMs(order, kitchenClockNow);
    return typeof remaining === 'number' && remaining <= 0;
  }), [activeOrders, kitchenClockNow, profile, getPreparationRemainingMs]);
  const wasAutoPausedByInactivity = !isBusinessOpen && profile?.statusChangedBy === 'SYSTEM_ORDER_TIMEOUT_INACTIVITY';
  const columns = [
    { title: 'Por aceptar', tone: 'is-pending', orders: activeOrders.filter(order => order.status === 'PENDING'), emptyText: 'Sin pedidos pendientes' },
    { title: 'En cocina', tone: 'is-kitchen', orders: activeOrders.filter(order => ['CONFIRMED', 'PREPARING'].includes(order.status)), emptyText: 'Sin pedidos en cocina', kitchenColumn: true },
    { title: 'Despacho', tone: 'is-dispatch', orders: activeOrders.filter(order => ['READY', 'PICKED_UP', 'IN_TRANSIT'].includes(order.status)), emptyText: 'Sin pedidos en despacho', isDispatch: true },
  ];
  return (
    <div className="wl-dashboard">
      <section className="wl-dash-hero" aria-labelledby="wl-dashboard-title">
        <div><p className="wl-dash-eyebrow">Estado del negocio</p><h2 id="wl-dashboard-title">{restaurantName}</h2><div className="wl-dash-status"><span className={`wl-dash-status-dot ${profile?.status === 'ACTIVE' && isBusinessOpen && isWithinHours && !isBusinessPaused ? 'is-open' : ''}`} />{operationalStatusLabel}{profile?.autoOpenEnabled && <span className="wl-dash-auto">· Apertura automática</span>}</div></div>
        {profile?.status === 'ACTIVE' && <div className="wl-dash-actions"><button type="button" onClick={onTogglePause} disabled={updatingOperationalStatus || !isBusinessOpen}>{isBusinessPaused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />} {isBusinessPaused ? 'Reanudar pedidos' : 'Pausar pedidos'}</button><button type="button" className="wl-dash-action-strong" onClick={onToggleOperational} disabled={updatingOperationalStatus}><Power aria-hidden="true" /> {isBusinessOpen ? 'Cerrar negocio' : 'Abrir negocio'}</button></div>}
      </section>
      {wasAutoPausedByInactivity && <div className="wl-dash-alert"><div><strong>El negocio se cerró por inactividad</strong><p>Un pedido no se respondió a tiempo. Cuando estés listo, vuelve a abrir tu negocio.</p></div><button type="button" disabled={updatingOperationalStatus} onClick={onToggleOperational}>Reabrir negocio</button></div>}
      {stalePendingOrders.length > 0 && <button type="button" className="wl-dash-alert wl-dash-alert-button" onClick={() => onSelectOrderForTicket(stalePendingOrders[0])}><span><strong>{stalePendingOrders.length === 1 ? '1 pedido lleva más de 3 min sin respuesta' : `${stalePendingOrders.length} pedidos llevan más de 3 min sin respuesta`}</strong><small>Selecciona para atenderlo</small></span><span aria-hidden="true">›</span></button>}
      {overdueKitchenOrders.length > 0 && <button type="button" className="wl-dash-alert wl-dash-alert-button" onClick={() => onSelectOrderForEtaExtension(overdueKitchenOrders[0])}><span><strong>{overdueKitchenOrders.length === 1 ? '1 pedido excedió su tiempo de preparación' : `${overdueKitchenOrders.length} pedidos excedieron su tiempo de preparación`}</strong><small>Selecciona para ajustar el tiempo</small></span><span aria-hidden="true">›</span></button>}
      <section className="wl-dash-panel wl-dash-live-panel" aria-labelledby="wl-live-title"><div className="wl-dash-panel-heading"><div><p className="wl-dash-eyebrow">Operación en vivo</p><h2 id="wl-live-title">Pedidos en curso</h2><p>Atiende los pedidos pendientes de cada etapa.</p></div><span className="wl-dash-live"><i aria-hidden="true" />{activeOrders.length} {activeOrders.length === 1 ? 'pedido activo' : 'pedidos activos'}</span></div>
        {profile?.hasOwnDelivery && assignments.state !== 'ready' && <div className="wl-dash-report-error" role={assignments.state === 'error' ? 'alert' : 'status'}><span>{assignments.state === 'loading' ? 'Actualizando asignaciones de reparto…' : 'No se pudieron cargar las asignaciones. La asignación de pedidos está deshabilitada.'}</span>{assignments.state === 'error' && <button type="button" onClick={() => void loadAssignments()}>Reintentar</button>}</div>}
        {capability.unavailable && <p role="status" className="mt-2 text-sm text-neutral-600">El cambio de repartidor no está disponible en este servidor.</p>}
        {capability.recovering && !reassign && <div className="wl-dash-report-error" role="alert"><span>Actualiza los pedidos y la disponibilidad antes de cambiar de repartidor.</span><button type="button" onClick={() => void capability.refreshAfterConflict()}>Actualizar</button></div>}
        {releaseCapability.recovering && !release && <div role="alert">Actualiza pedidos y disponibilidad antes de liberar. <button type="button" onClick={() => void releaseCapability.refreshAfterConflict()}>Actualizar</button></div>}
        <div className="wl-dash-columns">{columns.map(column => <OrderColumn key={column.title} {...column} assignments={assignments} uncertainAssignments={uncertainAssignments} reassignEnabled={reassignEnabled} releaseEnabled={releaseCapability.enabled} onReleaseDriver={(order: any) => { if (releaseCapability.enabled && order.restaurantId === profile?.id && assignments.state === 'ready' && canReassignDriver(order, assignments, uncertainAssignments[order.id])) setRelease({ orderId: order.id, observed: assignments.assignments[order.id] }); }} onReassignDriver={(order: any) => { if (reassignEnabled && assignments.state === 'ready' && canReassignDriver(order, assignments, uncertainAssignments[order.id])) setReassign({ orderId: order.id, observed: assignments.assignments[order.id] }); }} onSelectOrder={onSelectOrderForTicket} onSelectOrderChat={(order: any) => { onSetActiveTicketTab('chat'); onSelectOrderForTicket(order); }} onPrintTicket={onPrintTicket} isPrintingTicket={isPrintingTicket} unreadMessagesMap={unreadMessagesMap} formatCurrency={formatCurrency} formatDate={formatDate} profile={profile} getRestaurantCollectionAmount={getRestaurantCollectionAmount} kitchenClockNow={kitchenClockNow} onSelectOrderForEtaExtension={onSelectOrderForEtaExtension} getPreparationRemainingMs={getPreparationRemainingMs} isPreparationTimeUrgent={isPreparationTimeUrgent} />)}</div></section>
      <section className="wl-dash-panel wl-dash-today" aria-labelledby="wl-today-title">
        <div className="wl-dash-panel-heading">
          <div><p className="wl-dash-eyebrow">Resumen diario</p><h2 id="wl-today-title">Ventas del día</h2><p>Pedidos creados en la fecha seleccionada y completados · Ciudad de México.</p></div>
          <div className="wl-dash-date-controls"><label className="wl-dash-period"><CalendarDays aria-hidden="true" /> <span>{dayLabel}</span><input type="date" value={selectedDay} max={mexicoToday} aria-label="Fecha del resumen" onChange={event => setSelectedDate(event.target.value)} /></label>{selectedDay !== mexicoToday && <button type="button" onClick={() => setSelectedDate('')}>Ver hoy</button>}</div>
        </div>
        {todayError ? <div className="wl-dash-report-error" role="alert"><span>{todayError}</span><button type="button" onClick={retryToday}>Reintentar</button></div> : !today || todayLoading ? <p role="status" className="wl-dash-report-state">Cargando ventas del día…</p> : <>
          <div className="wl-dash-today-grid">
            <article className="wl-dash-stat-card is-sales">
              <div className="wl-dash-stat-head"><span>Importe vendido</span><span className="wl-dash-stat-icon" aria-hidden="true"><Wallet /></span></div>
              <strong>{formatCurrency(today.sales.net)}</strong>
            </article>
            <article className="wl-dash-stat-card is-completed">
              <div className="wl-dash-stat-head"><span>Pedidos completados</span><span className="wl-dash-stat-icon" aria-hidden="true"><PackageCheck /></span></div>
              <strong>{today.sales.completedOrders}</strong>
            </article>
            <article className="wl-dash-stat-card is-ticket">
              <div className="wl-dash-stat-head"><span>Ticket promedio</span><span className="wl-dash-stat-icon" aria-hidden="true"><ReceiptText /></span></div>
              <strong>{formatCurrency(today.sales.averageTicket)}</strong>
            </article>
          </div>
          <p className="wl-dash-today-note">Solo pedidos completados; no descuenta costos ni representa ganancia neta.</p>
        </>}
      </section>
      {choiceOrder && <DeliveryAssignmentChoice onClose={() => { if (!checkingQr && !qrBusy) setChoiceOrderId(null); }} qrBusy={checkingQr || qrBusy}
        qrAvailable={choiceQr?.available ?? false}
        showQrOption={choiceQr?.showOption ?? false}
        qrUnavailableReason={choiceQr?.reason ?? null}
        onChooseDriver={() => { if (!qrFlight.current && canAssignDriver(choiceOrder, assignments, uncertainAssignments[choiceOrder.id])) { setChoiceOrderId(null); setAssignOrderId(choiceOrder.id); } }}
        onGenerateQr={() => { if (qrFlight.current || !choiceQr?.available) return; qrFlight.current = true; setCheckingQr(true); void (async () => {
          const epoch = choiceEpoch.current;
          try {
            const [data, updated] = await Promise.all([loadAssignments(), onRefreshOrders()]);
            if (epoch !== choiceEpoch.current) return;
            if (!data || !updated || data[choiceOrder.id]) { onPushToast('error', 'No se pudo verificar', 'Actualiza el pedido y sus asignaciones antes de continuar.'); return; }
            setChoiceOrderId(null);
            await onGenerateAssignmentQr(choiceOrder.id, () => epoch === choiceEpoch.current);
          } finally { qrFlight.current = false; setCheckingQr(false); }
        })(); }} />}
      {assignOrder && <AssignDriver apiBase={apiBase} token={token} order={assignOrder} canSubmit={canAssignDriver(assignOrder, assignments, uncertainAssignments[assignOrder.id])} onClose={() => setAssignOrderId(null)} onRefresh={async () => {
        const [data, ordersUpdated] = await Promise.all([loadAssignments(), onRefreshOrders()]);
        return ordersUpdated ? data : null;
      }} onOutcome={() => setUncertainAssignments(current => ({ ...current, [assignOrder.id]: true }))} onConfirmed={() => setUncertainAssignments(current => { const next = { ...current }; delete next[assignOrder.id]; return next; })} />}
      {reassign && reassignOrder && <ReassignDriver apiBase={apiBase} token={token} order={reassignOrder} observed={reassign.observed}
        canSubmit={reassignEnabled && canReassignDriver(reassignOrder, assignments, uncertainAssignments[reassignOrder.id]) && assignments.state === 'ready' && assignments.assignments[reassignOrder.id]?.claimVersion === reassign.observed.claimVersion}
        onClose={() => setReassign(null)} onRefresh={async () => {
          const [data, ordersUpdated] = await Promise.all([loadAssignments(), onRefreshOrders()]);
          return ordersUpdated ? data : null;
        }} onConflictRefresh={capability.refreshAfterConflict} onUncertain={() => setUncertainAssignments(current => ({ ...current, [reassignOrder.id]: true }))}
        onConfirmed={() => setUncertainAssignments(current => { const next = { ...current }; delete next[reassignOrder.id]; return next; })}
        onUnavailable={capability.markUnavailable} />}
      {release && releaseOrder && <ReleaseDriver apiBase={apiBase} token={token} order={releaseOrder} observed={release.observed}
        canSubmit={releaseCapability.enabled && releaseOrder.restaurantId === profile?.id && canReassignDriver(releaseOrder, assignments, uncertainAssignments[releaseOrder.id]) && assignments.state === 'ready' && assignments.assignments[releaseOrder.id]?.claimVersion === release.observed.claimVersion}
        onClose={() => setRelease(null)} onRefresh={async () => { const [data, updated] = await Promise.all([loadAssignments(), onRefreshOrders()]); return updated ? data : null; }}
        onConflictRefresh={releaseCapability.refreshAfterConflict} onUncertain={() => setUncertainAssignments(current => ({ ...current, [releaseOrder.id]: true }))}
        onConfirmed={() => setUncertainAssignments(current => { const next = { ...current }; delete next[releaseOrder.id]; return next; })} onUnavailable={releaseCapability.markUnavailable} />}
      <section className="wl-dash-panel wl-dash-sales" aria-labelledby="business-report-title">
        <div className="wl-dash-panel-heading"><div><p className="wl-dash-eyebrow">Resultados del negocio</p><h2 id="business-report-title">Resumen de ventas</h2><p>Pedidos creados en la semana y completados · Ciudad de México.</p></div><label className="wl-dash-period wl-dash-week-selector"><span className="sr-only">Seleccionar semana</span><select value={weekOffset} onChange={event => setWeekOffset(Number(event.target.value))}>{weekOptions.map(option => <option key={option.offset} value={option.offset}>{option.shortLabel}</option>)}</select><span className="wl-dash-week-range">{weekOptions.find(option => option.offset === weekOffset)?.range}</span></label></div>
        {reportError && <div role="alert" className="wl-dash-report-error"><span>{reportError}{report ? ' Se muestran los datos del periodo anterior.' : ''}</span><button type="button" onClick={retryReport}>Reintentar</button></div>}
        {report && <p role="status" className="wl-dash-updating">{reportLoading ? 'Actualizando resultados; se muestran los datos del periodo anterior…' : ''}</p>}
        {!report ? !reportError && <p role="status" className="wl-dash-report-state">Cargando resultados…</p> : <>
          <div className="wl-dash-sales-layout" aria-busy={reportLoading}>
            <div className="wl-dash-sales-total"><span>Ventas completadas</span><strong>{formatCurrency(report.sales.net)}</strong><small>Incluye pedidos entregados y recogidos de la semana.</small></div>
            <SalesTrend points={report.salesTrend} formatCurrency={formatCurrency} />
          </div>
          <div className="wl-dash-week-metrics" aria-label="Indicadores de la semana">
            <article className="wl-dash-stat-card is-completed">
              <div className="wl-dash-stat-head"><span>Pedidos completados</span><span className="wl-dash-stat-icon" aria-hidden="true"><PackageCheck /></span></div>
              <strong>{report.sales.completedOrders}</strong>
              <small>Entregados o recogidos</small>
            </article>
            <article className="wl-dash-stat-card is-ticket">
              <div className="wl-dash-stat-head"><span>Ticket promedio</span><span className="wl-dash-stat-icon" aria-hidden="true"><ReceiptText /></span></div>
              <strong>{formatCurrency(report.sales.averageTicket)}</strong>
              <small>Por pedido completado</small>
            </article>
            <article className="wl-dash-stat-card is-buyers">
              <div className="wl-dash-stat-head"><span>Compradores</span><span className="wl-dash-stat-icon" aria-hidden="true"><Users /></span></div>
              <strong>{report.customers.uniqueBuyers}</strong>
              <small>Clientes únicos</small>
            </article>
            <article className="wl-dash-stat-card is-delivery">
              <div className="wl-dash-stat-head"><span>Tiempo de entrega</span><span className="wl-dash-stat-icon" aria-hidden="true"><Bike /></span></div>
              <strong>{report.operations.averageOrderDeliveryMinutes == null ? 'Sin datos' : `${report.operations.averageOrderDeliveryMinutes} min`}</strong>
              <small>{report.operations.averageOrderDeliveryMinutes == null ? 'Sin entregas esta semana' : 'Desde aceptado hasta entregado'}</small>
            </article>
          </div>
        </>}
      </section>
      {report && <div className="wl-dash-insight-panels">
        <section className="wl-dash-panel wl-dash-insight">
          <div className="wl-dash-insight-head"><span className="wl-dash-insight-icon" aria-hidden="true"><TrendingUp /></span><h2>Productos más vendidos</h2></div>
          {report.topProducts.length ? <ol>{report.topProducts.slice(0,3).map((product: any) => { const image = products.find((item: any) => item.id === product.productId)?.image; return <li key={product.productId}>{image ? <img src={image} alt="" loading="lazy" /> : <span className="wl-dash-product-placeholder" aria-hidden="true">◈</span>}<span>{product.name}</span><b>{product.units} uds.</b></li>; })}</ol> : <p>Aún no hay ventas completadas en este periodo.</p>}
        </section>
        <section className="wl-dash-panel wl-dash-insight">
          <div className="wl-dash-insight-head"><span className="wl-dash-insight-icon" aria-hidden="true"><Users /></span><h2>Clientes y servicio</h2></div>
          <dl>
            <div><dt>Clientes nuevos</dt><dd>{report.customers.newBuyers}</dd></div>
            <div><dt>Clientes recurrentes</dt><dd>{report.customers.repeatBuyers}</dd></div>
            <div><dt>Tiempo de reparto</dt><dd>{report.operations.averageDeliveryMinutes === null ? '—' : `${report.operations.averageDeliveryMinutes} min`}</dd></div>
          </dl>
        </section>
      </div>}
      {report?.promotions.length > 0 && <details className="wl-dash-panel wl-dash-promotions"><summary><Ticket aria-hidden="true" />Cupones utilizados</summary><ul>{report.promotions.map((promo: any) => <li key={promo.code}><span>{promo.code} · {promo.uses} usos</span><b>{formatCurrency(promo.discount)}</b></li>)}</ul></details>}
    </div>
  );
});

type SalesTrendPoint = { from: string; to: string; sales: number; completedOrders: number };
function SalesTrend({ points, formatCurrency }: { points?: SalesTrendPoint[]; formatCurrency: (amount: number) => string }) {
  const [selectedFrom, setSelectedFrom] = useState<string | null>(null);
  const detailId = useId();
  const plotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectedFrom) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && plotRef.current?.contains(target) && target.closest('.wl-dash-chart-point, .wl-dash-point-detail')) return;
      setSelectedFrom(null);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [selectedFrom]);
  if (!Array.isArray(points) || !points.length) return <p className="wl-dash-chart-empty">La evolución de ventas no está disponible.</p>;
  const max = Math.max(0, ...points.map(point => point.sales));
  const floor = 116, top = 18, left = 20, width = 380;
  const coordinates = points.map((point, index) => ({ ...point, x: left + (index / Math.max(1, points.length - 1)) * width, y: max > 0 ? floor - (point.sales / max) * (floor - top) : floor }));
  const selected = coordinates.find(point => point.from === selectedFrom);
  const line = coordinates.map(point => `${point.x},${point.y}`).join(' ');
  const area = `${left},${floor} ${line} ${left + width},${floor}`;
  const fullDate = (value: string) => new Date(value).toLocaleString('es-MX', { timeZone:'America/Mexico_City', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
  const weekday = (value: string, style: 'long' | 'short') => new Intl.DateTimeFormat('es-MX', { timeZone:'America/Mexico_City', weekday:style }).format(new Date(value));
  return <div className="wl-dash-chart">
    <div className="wl-dash-chart-top"><span>Ventas por día</span><span>{max > 0 ? `Máximo ${formatCurrency(max)}` : 'Sin ventas en el periodo'}</span></div>
    <div className="wl-dash-chart-plot">
      <div ref={plotRef} className="wl-dash-chart-interactive" onKeyDown={event => { if (event.key === 'Escape') setSelectedFrom(null); }}>
      <svg viewBox="0 0 420 132" role="img" aria-label="Evolución diaria de importes de pedidos completados">
        <defs><linearGradient id="wl-dashboard-sales-gradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#f20d12" stopOpacity=".22" /><stop offset="100%" stopColor="#f20d12" stopOpacity="0" /></linearGradient></defs>
        {[18,51,83,116].map(y => <line key={y} x1={left} x2={left+width} y1={y} y2={y} className="wl-dash-chart-grid" />)}
        <polygon points={area} fill="url(#wl-dashboard-sales-gradient)" />
        <polyline points={line} fill="none" stroke="#e10b11" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {coordinates.map(point => <circle key={point.from} cx={point.x} cy={point.y} r="4" fill="#e10b11" stroke="var(--wl-admin-surface)" strokeWidth="2" />)}
      </svg>
      {coordinates.map(point => <button key={point.from} type="button" className="wl-dash-chart-point"
        style={{ left: `${point.x / 420 * 100}%`, top: `${point.y / 132 * 100}%` }}
        aria-label={`Ver ventas del ${weekday(point.from, 'long')}`}
        aria-pressed={selected?.from === point.from} aria-controls={detailId}
        onClick={() => setSelectedFrom(current => current === point.from ? null : point.from)} />)}
      <div id={detailId} aria-live="polite">
        {selected && <div className={`wl-dash-point-detail${selected.x > 210 ? ' is-left' : ''}`} style={{ left: `${selected.x / 420 * 100}%`, top: `${selected.y / 132 * 100}%` }}>
          <span>{new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(selected.from))}</span>
          <strong>{formatCurrency(selected.sales)}</strong>
          <span>{selected.completedOrders} {selected.completedOrders === 1 ? 'pedido completado' : 'pedidos completados'}</span>
        </div>}
      </div>
      </div>
      <div className="wl-dash-weekdays" aria-hidden="true">{coordinates.map(point => <span key={point.from} style={{ left: `${point.x / 420 * 100}%` }}><span className="wl-dash-weekday-full">{weekday(point.from, 'long')}</span><span className="wl-dash-weekday-short">{weekday(point.from, 'short').replace('.', '')}</span></span>)}</div>
    </div>
    <details className="wl-dash-chart-details"><summary>Ver datos de la gráfica</summary><div className="wl-dash-chart-table" role="table" aria-label="Ventas por intervalo">{points.map(point => <div key={point.from} role="row"><span role="cell">{fullDate(point.from)} – {fullDate(point.to)}</span><b role="cell">{formatCurrency(point.sales)} · {point.completedOrders} {point.completedOrders === 1 ? 'pedido' : 'pedidos'}</b></div>)}</div></details>
  </div>;
}

const OrderColumn = React.memo(function OrderColumn({
  title, tone, orders, emptyText,
  onSelectOrder, onSelectOrderChat, onPrintTicket, isPrintingTicket,
  unreadMessagesMap, formatCurrency, formatDate, profile, getRestaurantCollectionAmount,
  kitchenColumn, kitchenClockNow, onSelectOrderForEtaExtension, getPreparationRemainingMs, isPreparationTimeUrgent,
  isDispatch, onReassignDriver, reassignEnabled, onReleaseDriver, releaseEnabled, assignments, uncertainAssignments,
}: any) {
  return (
    <div className={`wl-dash-column ${tone || ''}`}>
      <div className="wl-dash-column-head">
        <div className="wl-dash-column-title">
          <span className="wl-dash-column-dot" aria-hidden="true" />
          <h3>{title}</h3>
        </div>
        <span className="wl-dash-column-count">{orders.length}</span>
      </div>
      <div className="wl-dash-column-body">
        {orders.map((order: any) => (
          <div key={order.id} onClick={() => onSelectOrder(order)} role="button" tabIndex={0} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelectOrder(order); } }}
            className="wl-dashboard-order relative cursor-pointer rounded-xl border border-black/5 bg-white p-3 shadow-sm transition-all duration-200"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-bold text-neutral-900">
                  {(order as any).dailyCounter ? `#${String((order as any).dailyCounter).padStart(2, '0')}` : order.orderReference.slice(-6)}
                </p>
                {order.id.startsWith('mock-order-') && (
                  <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[9px] font-bold text-sky-800 shrink-0 animate-pulse">SIMULACIÓN</span>
                )}
                {unreadMessagesMap[order.id] > 0 && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onSelectOrderChat(order); }}
                    className="inline-flex items-center gap-0.5 rounded-full bg-rose-500 px-1.5 py-0.5 text-[9px] font-black text-white animate-pulse shadow-sm transition hover:bg-rose-600 active:scale-95"
                  >
                    💬 {unreadMessagesMap[order.id]}
                  </button>
                )}
              </div>
              <p className="text-xs font-bold text-neutral-900">{formatCurrency(getRestaurantCollectionAmount(order, profile))}</p>
            </div>
            <p className="mt-1 truncate text-xs text-neutral-500">👤 {order.customer?.user?.name || 'Cliente'}</p>
            {kitchenColumn && (
              <KitchenOrderActions order={order} kitchenClockNow={kitchenClockNow}
                onExtendEta={onSelectOrderForEtaExtension} getPreparationRemainingMs={getPreparationRemainingMs}
                isPreparationTimeUrgent={isPreparationTimeUrgent} profile={profile}
              />
            )}
            {isDispatch && (
              <DispatchOrderActions order={order} />
            )}
            {assignmentLabel(order, assignments, uncertainAssignments[order.id]) && <p className="mt-2 text-xs font-semibold text-neutral-700" role="status">{assignmentLabel(order, assignments, uncertainAssignments[order.id])}</p>}
            {reassignEnabled && profile?.hasOwnDelivery && order.restaurantId === profile.id && canReassignDriver(order, assignments, uncertainAssignments[order.id]) && <div>
              <button type="button" onClick={event => { event.stopPropagation(); onReassignDriver(order); }}
                className="mt-2 min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-bold text-neutral-800">Consultar cambio de repartidor</button>
            </div>}
            {releaseEnabled && profile?.hasOwnDelivery && order.restaurantId === profile.id && canReassignDriver(order, assignments, uncertainAssignments[order.id]) && <button type="button" onClick={event => { event.stopPropagation(); onReleaseDriver(order); }} className="mt-2 min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-bold">Liberar repartidor</button>}
            <div className="mt-2.5 flex items-center justify-between border-t border-dashed border-neutral-100 pt-2">
              <span className="text-[10px] text-neutral-400">
                {profile?.businessType !== 'RESTAURANT' && order.estimatedDeliveryTime ? formatDate(order.estimatedDeliveryTime) : formatDate(order.createdAt)}
              </span>
              <div className="flex items-center gap-2">
                {profile?.enableTicketPrinting !== false && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onPrintTicket(order); }}
                    disabled={isPrintingTicket}
                    className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 transition-colors" title="Imprimir comanda"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>
                  </button>
                )}
                {!kitchenColumn && !isDispatch && <span className="text-[10px] font-bold text-sky-600">Ver →</span>}
              </div>
            </div>
          </div>
        ))}
        {orders.length === 0 && <div className="wl-dash-column-empty">{emptyText}</div>}
      </div>
    </div>
  );
});

const KitchenOrderActions = React.memo(function KitchenOrderActions({ order, kitchenClockNow, onExtendEta, getPreparationRemainingMs, isPreparationTimeUrgent, profile }: any) {
  const isPreparing = order.status === 'PREPARING';
  const isStore = profile?.businessType && profile.businessType !== 'RESTAURANT';
  const overdueInfo = useMemo(() => {
    let isOverdue = false;
    let overdueMinutes = 0;
    if (order.scheduledDeliveryAt) {
      const scheduledMs = new Date(order.scheduledDeliveryAt).getTime() - kitchenClockNow;
      if (scheduledMs <= 0) {
        isOverdue = true;
        overdueMinutes = Math.max(1, Math.round(Math.abs(scheduledMs) / 60000));
      }
    } else {
      const remainingMs = getPreparationRemainingMs(order, kitchenClockNow);
      if (typeof remainingMs === 'number') {
        isOverdue = remainingMs <= 0;
        overdueMinutes = Math.max(1, Math.round(Math.abs(remainingMs) / 60000));
      }
    }
    return { isOverdue, overdueMinutes };
  }, [order, kitchenClockNow, getPreparationRemainingMs]);

  const isUrgent = isPreparationTimeUrgent(order, kitchenClockNow);

  return (
    <>
      <div className="mt-2 flex items-center gap-1.5">
        <span className={`inline-block h-2 w-2 rounded-full ${isPreparing ? 'animate-pulse bg-orange-500' : 'bg-sky-400'}`} />
        <span className={`text-[10px] font-semibold uppercase tracking-wide ${isPreparing ? 'text-orange-600' : 'text-sky-600'}`}>
          {isPreparing ? 'Preparando' : 'Confirmado'}
        </span>
      </div>
      {overdueInfo.isOverdue ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onExtendEta(order); }}
          aria-label={`Pedido rezagado, atrasado ${overdueInfo.overdueMinutes} minutos. Reprogramar tiempo`}
          className="mt-2.5 flex min-h-9 w-full items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50 px-2.5 py-2 text-left text-rose-700 transition hover:border-rose-300 hover:bg-rose-100 active:scale-[0.99] dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:border-rose-800 dark:hover:bg-rose-950/50"
        >
          <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="min-w-0 flex-1 truncate text-[11px] font-extrabold leading-none">
            Rezagado <span className="font-semibold text-rose-600/80 dark:text-rose-300/80">· {overdueInfo.overdueMinutes} min</span>
          </span>
          <span className="shrink-0 rounded-lg bg-white px-2 py-1 text-[10px] font-extrabold leading-none text-rose-700 shadow-sm ring-1 ring-rose-200/80 dark:bg-rose-950/50 dark:text-rose-200 dark:ring-rose-800">
            Reprogramar
          </span>
        </button>
      ) : isStore && !order.preparationDeadlineAt ? null : (
        <button type="button" onClick={(e) => { e.stopPropagation(); onExtendEta(order); }}
          className={`absolute top-3 right-3 rounded-lg border px-2 py-1 text-[10px] font-black shadow-sm transition active:scale-95 ${
            isUrgent
              ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 ring-2 ring-rose-200/50 animate-pulse'
              : 'border-sky-100 bg-sky-50 text-sky-700 hover:bg-sky-100'
          }`}
        >
          <CountdownText order={order} />
        </button>
      )}
    </>
  );
});

const DispatchOrderActions = React.memo(function DispatchOrderActions({ order }: any) {
  const isPickedUp = order.status === 'PICKED_UP';
  const isInTransit = order.status === 'IN_TRANSIT';
  let dotClass = 'bg-emerald-400';
  let textClass = 'text-emerald-600';
  let statusLabel = 'Listo';
  if (isPickedUp) { dotClass = 'bg-teal-400'; textClass = 'text-teal-600'; statusLabel = 'Recogido'; }
  if (isInTransit) { dotClass = 'bg-cyan-400 animate-bounce'; textClass = 'text-cyan-600'; statusLabel = 'En camino 🛵'; }
  return (
    <div className="mt-2 flex items-center gap-1.5">
      <span className={`inline-block h-2 w-2 rounded-full ${dotClass}`} />
      <span className={`text-[10px] font-semibold uppercase tracking-wide ${textClass}`}>{statusLabel}</span>
    </div>
  );
});

const CountdownText: React.FC<{ order: any; className?: string }> = ({ order, className = '' }) => {
  const now = useSharedClock();
  const deadline = order.preparationDeadlineAt ? new Date(order.preparationDeadlineAt).getTime() : NaN;
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const remaining = Number.isFinite(deadline)
    ? `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')} restantes`
    : order.preparationTimeMinutes ? `${order.preparationTimeMinutes} min estimados` : 'Tiempo por definir';
  return <span className={`tabular-nums ${className}`}>{remaining}</span>;
};
