'use client';

import styles from './ManualReviewSection.module.css';

import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { AlertCircle, Check, CheckCircle2, Clock3, CreditCard, Loader2, RefreshCw, RotateCcw, ShieldCheck, X } from 'lucide-react';
import {
  actionLabel, availableActions, createConfirmationState, doneLabel, errorMessageOf,
  formatAmount, formatDate, isRowBusy, reduceConfirmation, shortReference,
  stateLabel, summarizeManualReview,
  type ManualReviewPayment, type ReviewAction,
} from '../../lib/manual-review';

/**
 * Bandeja de revisión de pagos. Componente presentacional: NO hace peticiones.
 * Los datos y las decisiones llegan por props; el adaptador HTTP vive en
 * ManualReviewPanel y usa el contrato del panel de restaurante.
 *
 * `onRequestRefund` solo notifica la decisión: esta pantalla nunca ejecuta un
 * cobro ni un reembolso real.
 */
export type ManualReviewSectionProps = {
  payments: readonly ManualReviewPayment[];
  onResolve: (payment: ManualReviewPayment) => void | Promise<void>;
  onRequestRefund: (payment: ManualReviewPayment) => void | Promise<void>;
  loading?: boolean;
  error?: string | null;
  notice?: string | null;
  onRefresh?: () => void | Promise<void>;
  onLoadMore?: () => void | Promise<void>;
  hasMore?: boolean;
  /** 'pending' deshabilita las decisiones mientras el backend no esté listo. */
  readiness?: 'ready' | 'pending';
  titleId?: string;
};

export function ManualReviewSection({
  payments,
  onResolve,
  onRequestRefund,
  loading = false,
  error = null,
  notice = null,
  onRefresh,
  onLoadMore,
  hasMore = false,
  readiness = 'ready',
  titleId = 'manual-review-title',
}: ManualReviewSectionProps) {
  const [phases, dispatch] = useReducer(reduceConfirmation, payments, createConfirmationState);
  const submittingIds = useRef(new Set<string>());
  const pending = readiness === 'pending';

  // Mantiene la máquina de estados sincronizada si la lista se recarga.
  useEffect(() => { dispatch({ type: 'SYNC', payments }); }, [payments]);

  const summary = useMemo(() => summarizeManualReview(payments), [payments]);

  const ask = useCallback((payment: ManualReviewPayment, action: ReviewAction) => {
    if (pending || isRowBusy(phases[payment.id]) || availableActions(payment.state).length === 0) return;
    dispatch({ type: 'ASK', id: payment.id, action });
  }, [pending, phases]);

  const cancel = useCallback((payment: ManualReviewPayment) => {
    dispatch({ type: 'CANCEL', id: payment.id });
  }, []);

  const confirm = useCallback(async (payment: ManualReviewPayment, action: ReviewAction) => {
    if (pending || submittingIds.current.has(payment.id)) return;
    submittingIds.current.add(payment.id);
    dispatch({ type: 'SUBMIT', id: payment.id });
    try {
      const handler = action === 'resolve' ? onResolve : onRequestRefund;
      await handler(payment);
      dispatch({ type: 'SUCCESS', id: payment.id });
    } catch (reason) {
      const fallback = action === 'resolve'
        ? 'No se pudo marcar el pago como resuelto.'
        : 'No se pudo registrar la solicitud de reembolso.';
      dispatch({ type: 'FAILURE', id: payment.id, message: errorMessageOf(reason, fallback) });
    } finally {
      submittingIds.current.delete(payment.id);
    }
  }, [pending, onResolve, onRequestRefund]);

  return (
    <section className={styles.root} aria-labelledby={titleId} aria-busy={loading}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.icon}><CreditCard size={20} aria-hidden="true" /></span>
          <div>
            <h1 id={titleId}>Revisión de pagos</h1>
            <p>Pagos acreditados que requieren una decisión manual del restaurante.</p>
          </div>
        </div>
        {onRefresh && (
          <button type="button" className={styles.refresh} onClick={() => void onRefresh()} disabled={loading}>
            <RefreshCw size={16} className={loading ? styles.spin : ''} aria-hidden="true" /> Actualizar
          </button>
        )}
      </header>

      <div className={styles.summary} aria-live="polite">
        <div><span>Pagos en revisión</span><strong>{loading ? '—' : summary.count}</strong></div>
        <div><span>Monto total</span><strong>{loading ? '—' : formatAmount(summary.totalCents)}</strong></div>
      </div>

      {pending && (
        <p className={styles.pending} role="status">
          <ShieldCheck size={16} aria-hidden="true" />
          Bandeja en preparación: las decisiones se habilitarán cuando el backend publique el contrato. No se realizará ningún cargo ni reembolso desde esta pantalla.
        </p>
      )}
      {error && <p className={`${styles.banner} ${styles.bannerError}`} role="alert">{error}</p>}
      {notice && <p className={styles.banner} role="status">{notice}</p>}

      {loading ? (
        <div className={styles.empty} role="status"><Loader2 size={22} className={styles.spin} aria-hidden="true" /><p>Cargando pagos en revisión…</p></div>
      ) : payments.length === 0 ? (
        <div className={styles.empty}>
          <span><CheckCircle2 size={24} aria-hidden="true" /></span>
          <h2>No hay pagos en revisión</h2>
          <p>Los pagos que requieran revisión manual aparecerán aquí.</p>
        </div>
      ) : (
        <ul className={styles.list}>
          {payments.map(payment => {
            const phase = phases[payment.id] ?? { kind: 'idle' as const };
            const actions = availableActions(payment.state);
            const busy = isRowBusy(phase);
            return (
              <li className={styles.card} key={payment.id}>
                <div className={styles.cardTop}>
                  <div className={styles.cardMain}>
                    <span className={styles.reference} title={payment.reference}>{shortReference(payment.reference)}</span>
                    <span className={`${styles.badge} ${phase.kind === 'done' ? styles.badgeDone : ''}`}>
                      {phase.kind === 'done' ? doneLabel(phase.action) : stateLabel(payment.state)}
                    </span>
                  </div>
                  <strong className={styles.amount}>{formatAmount(payment.amountCents, payment.currency)}</strong>
                </div>
                <p className={styles.meta}>
                  <Clock3 size={14} aria-hidden="true" /> {formatDate(payment.createdAt)}
                  {payment.reason ? <span className={styles.reason}> · {payment.reason}</span> : null}
                </p>

                {phase.kind === 'submitting' && (
                  <p className={styles.processing} role="status">
                    <Loader2 size={15} className={styles.spin} aria-hidden="true" /> Procesando {actionLabel(phase.action).toLowerCase()}…
                  </p>
                )}
                {phase.kind === 'done' && (
                  <p className={styles.success} role="status"><CheckCircle2 size={15} aria-hidden="true" /> {doneLabel(phase.action)}.</p>
                )}
                {phase.kind === 'error' && (
                  <div className={styles.rowError} role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    <span>{phase.message}</span>
                    <button type="button" onClick={() => ask(payment, phase.action)} disabled={pending}>Reintentar</button>
                  </div>
                )}
                {phase.kind === 'confirming' && (
                  <div className={styles.confirm} role="group" aria-label={`Confirmar ${actionLabel(phase.action)}`}>
                    <span>¿{actionLabel(phase.action)} este pago?</span>
                    <button type="button" className={styles.confirmYes} onClick={() => void confirm(payment, phase.action)}>
                      <Check size={15} aria-hidden="true" /> Confirmar
                    </button>
                    <button type="button" onClick={() => cancel(payment)}><X size={15} aria-hidden="true" /> Cancelar</button>
                  </div>
                )}
                {(phase.kind === 'idle') && (
                  actions.length === 0 ? (
                    <p className={styles.noActions}>Sin acciones disponibles para este estado.</p>
                  ) : (
                    <div className={styles.actions}>
                      {actions.map(action => (
                        <button
                          key={action}
                          type="button"
                          className={action === 'resolve' ? styles.resolve : styles.refund}
                          onClick={() => ask(payment, action)}
                          disabled={pending || busy}
                          title={pending ? 'Disponible cuando el backend esté listo' : undefined}
                        >
                          {action === 'resolve' ? <Check size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}
                          {actionLabel(action)}
                        </button>
                      ))}
                    </div>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!loading && payments.length > 0 && hasMore && onLoadMore && (
        <div className={styles.actions}>
          <button type="button" onClick={() => void onLoadMore()} disabled={loading}>
            Cargar más pagos
          </button>
        </div>
      )}

      <p className={styles.disclaimer}><ShieldCheck size={14} aria-hidden="true" /> Marcar como resuelto o solicitar un reembolso solo registra la decisión; no ejecuta pagos reales.</p>
    </section>
  );
}
