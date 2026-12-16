'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getRequestErrorMessage } from '@sadel/shared';
import { useRestaurantRequestJson } from '../lib/restaurant-authenticated-context';
import { ManualReviewSection } from './sections/ManualReviewSection';
import {
  MANUAL_REVIEW_ENDPOINTS,
  parseManualReviewPage,
  errorMessageOf,
  type ManualReviewPayment,
  type ReviewAction,
} from '../lib/manual-review';

/** Adaptador HTTP de la bandeja de revisión. Nunca ejecuta cobros ni reembolsos. */
export default function ManualReviewPanel({ apiBase, token }: { apiBase: string; token: string }) {
  const requestJson = useRestaurantRequestJson();
  const [payments, setPayments] = useState<ManualReviewPayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const load = useCallback(async (cursor?: string | null, append = false) => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (cursor) params.set('cursor', cursor);
      const response = await requestJson<unknown>({ apiBase, path: `${MANUAL_REVIEW_ENDPOINTS.list}?${params.toString()}`, token, fallbackMessage: 'No se pudo cargar la bandeja de revisión.' });
      const page = parseManualReviewPage(response, { assumedState: 'MANUAL_REVIEW' });
      setPayments(current => {
        if (!append) return page.items;
        const merged = new Map(current.map(payment => [payment.id, payment]));
        for (const payment of page.items) merged.set(payment.id, payment);
        return [...merged.values()];
      });
      setNextCursor(page.nextCursor);
    } catch (cause) {
      if (!append) {
        setPayments([]);
        setNextCursor(null);
      }
      setError(errorMessageOf(cause));
    } finally {
      setLoading(false);
    }
  }, [apiBase, token, requestJson]);

  useEffect(() => { void load(null, false); }, [load, reloadKey]);

  const decide = useCallback(async (payment: ManualReviewPayment, action: ReviewAction) => {
    try {
      await requestJson({
        apiBase,
        path: MANUAL_REVIEW_ENDPOINTS.resolve(payment.id),
        token,
        options: { method: 'POST', body: JSON.stringify({ decision: action === 'refund' ? 'refund' : 'mark_resolved' }) },
        fallbackMessage: 'No se pudo registrar la decisión.',
      });
      setNotice(action === 'refund'
        ? 'Reembolso solicitado. Se confirmará cuando el proveedor lo procese.'
        : 'Pago marcado como resuelto.');
      setError(null);
      setReloadKey(key => key + 1);
    } catch (cause) {
      setError(getRequestErrorMessage(cause) || errorMessageOf(cause));
      throw cause;
    }
  }, [apiBase, token, requestJson]);

  const empty = useMemo(() => payments.length === 0, [payments]);
  if (!token || (empty && !loading && !error)) return null;

  return (
    <div className="wl-settings-panel-list mt-4" id="wl-manual-review">
      <ManualReviewSection
        payments={payments}
        onResolve={payment => decide(payment, 'resolve')}
        onRequestRefund={payment => decide(payment, 'refund')}
        loading={loading}
        error={error}
        notice={notice}
        onRefresh={() => setReloadKey(key => key + 1)}
        onLoadMore={nextCursor ? () => load(nextCursor, true) : undefined}
        hasMore={Boolean(nextCursor)}
      />
    </div>
  );
}
