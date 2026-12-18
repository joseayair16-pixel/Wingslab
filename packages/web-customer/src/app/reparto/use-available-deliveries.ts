'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  claimAvailableDriverDelivery,
  DriverDeliveryError,
  listAvailableDriverDeliveries,
  type AvailableDriverDelivery,
} from '../../lib/driver-delivery-account';
import {
  clearDriverSession,
  driverSessionReplaced,
  readDriverSession,
  type DriverSession,
} from '../../lib/driver-session';

export type AvailableDeliveriesController = {
  orders: AvailableDriverDelivery[];
  loading: boolean;
  busy: string | null;
  message: string;
  refresh: (silent?: boolean) => Promise<void>;
  claim: (id: string) => Promise<void>;
};

/**
 * Datos de pedidos disponibles compartidos entre el inicio y la pestaña de
 * pedidos. Conserva las reglas de sesión, reclamo y refresco del panel.
 */
export function useAvailableDeliveries({
  enabled,
  onClaimed,
  onBusyChange,
}: {
  enabled: boolean;
  onClaimed: (id: string) => void;
  onBusyChange: (busy: boolean) => void;
}): AvailableDeliveriesController {
  const router = useRouter();
  const [orders, setOrders] = useState<AvailableDriverDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const alive = useRef(false);
  const pending = useRef(false);
  const refreshing = useRef(false);
  const generation = useRef(0);

  const handleError = useCallback((error: unknown, session: DriverSession) => {
    if (!alive.current) return;
    if (driverSessionReplaced(localStorage, session)) {
      setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
      return;
    }
    if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
      clearDriverSession(localStorage);
      router.replace('/reparto/acceso');
      return;
    }
    setMessage(error instanceof DriverDeliveryError && error.kind === 'conflict'
      ? 'Otro repartidor pudo tomar el pedido o su estado cambió. Actualiza la lista.'
      : error instanceof DriverDeliveryError && error.kind === 'forbidden'
        ? 'Esta cuenta no tiene acceso a los pedidos disponibles.'
        : 'No se pudo confirmar la operación. Actualiza y revisa también tus entregas antes de intentar de nuevo.');
  }, [router]);

  const refresh = useCallback(async (silent = false) => {
    if (pending.current || refreshing.current) return;
    refreshing.current = true;
    const current = ++generation.current;
    const session = readDriverSession(localStorage);
    if (!session) { refreshing.current = false; router.replace('/reparto/acceso'); return; }
    if (!silent) { setLoading(true); setMessage(''); }
    try {
      const result = await listAvailableDriverDeliveries(session);
      if (alive.current && current === generation.current) {
        if (driverSessionReplaced(localStorage, session)) {
          setOrders([]);
          setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        } else if (readDriverSession(localStorage)) { setOrders(result); setMessage(''); }
      }
    } catch (error) {
      if (current === generation.current && alive.current) { setOrders([]); handleError(error, session); }
    } finally {
      refreshing.current = false;
      if (alive.current && current === generation.current) setLoading(false);
    }
  }, [handleError, router]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; generation.current++; };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const refreshVisible = () => { if (document.visibilityState === 'visible') void refresh(true); };
    void refresh(true);
    const timer = window.setInterval(refreshVisible, 5000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [enabled, refresh]);

  const claim = useCallback(async (id: string) => {
    if (pending.current || loading) return;
    const session = readDriverSession(localStorage);
    if (!session) { router.replace('/reparto/acceso'); return; }
    pending.current = true;
    onBusyChange(true);
    generation.current++;
    setBusy(id);
    setMessage('');
    try {
      await claimAvailableDriverDelivery(session, id);
      if (!alive.current) return;
      if (driverSessionReplaced(localStorage, session)) {
        setOrders([]);
        setMessage('La sesión cambió. Recarga el panel para verificar la cuenta actual.');
        return;
      }
      if (!readDriverSession(localStorage)) return;
      setOrders([]);
      onClaimed(id);
    } catch (error) {
      if (!alive.current) return;
      setOrders([]);
      handleError(error, session);
    } finally {
      pending.current = false;
      onBusyChange(false);
      if (alive.current) setBusy(null);
    }
  }, [handleError, loading, onBusyChange, onClaimed, router]);

  return { orders, loading, busy, message, refresh, claim };
}
