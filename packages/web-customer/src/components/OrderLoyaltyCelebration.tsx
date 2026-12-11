'use client';

import { getWingslabApiUrl, readStoredSession, requestJson } from '@sadel/shared';
import { useEffect, useRef, useState } from 'react';
import { LoyaltyCard } from '../../../shared/src/loyalty-card';
import logo from '../assets/wingslab-wordmark.png';

type Receipt = { stamps: number; goal: number; reward: string; terms: string };

/** The server verifies ownership and the stamp for this specific order. */
export function OrderLoyaltyCelebration({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let alive = true;
    const session = readStoredSession('sadel.customer');
    if (!session.token || !session.user?.id) { closeRef.current(); return; }
    const key = `wingslab.loyalty.celebrated.${session.user.id}.${orderId}`;
    try { if (localStorage.getItem(key)) { closeRef.current(); return; } } catch { /* Storage is optional. */ }
    void requestJson<{ success: boolean; data: Receipt | null }>({
      apiBase: session.apiBase || getWingslabApiUrl(),
      path: `/customer/lealtad/pedidos/${encodeURIComponent(orderId)}/sello`,
      token: session.token,
    }).then(result => {
      if (!alive) return;
      const current = readStoredSession('sadel.customer');
      if (current.user?.id !== session.user?.id || !current.token) { closeRef.current(); return; }
      const value = result.data;
      if (!result.success || !value || !Number.isInteger(value.goal) || value.goal < 2 || value.goal > 30 ||
          !Number.isInteger(value.stamps) || value.stamps < 1 || value.stamps > value.goal ||
          typeof value.reward !== 'string' || typeof value.terms !== 'string') { closeRef.current(); return; }
      setReceipt(value);
      try { localStorage.setItem(key, '1'); } catch { /* The card is still usable without storage. */ }
    }).catch(() => { if (alive) closeRef.current(); });
    return () => { alive = false; };
  }, [orderId]);

  useEffect(() => {
    if (receipt && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [receipt]);

  if (!receipt) return null;
  return <dialog ref={dialog} onClose={onClose} aria-labelledby="order-loyalty-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[28px] bg-white p-5 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-zinc-900 dark:text-white">
    <div className="text-center">
      <p className="text-xs font-bold uppercase tracking-widest text-red-700 dark:text-red-400">Tu fidelidad</p>
      <h2 id="order-loyalty-title" className="mt-2 text-xl font-black">{receipt.stamps === receipt.goal ? '¡Completaste tu tarjeta!' : '¡Recibiste un sello!'}</h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-zinc-300">Esta compra sumó a tu tarjeta WingsLab.</p>
    </div>
    <div className="my-5"><LoyaltyCard logoUrl={logo.src} fallbackLogoUrl={logo.src} logoOnDark goal={receipt.goal} stamps={receipt.stamps} reward={receipt.reward} animateStamp={receipt.stamps} /></div>
    <p className="text-center text-sm font-semibold text-neutral-700 dark:text-zinc-300">{receipt.stamps} de {receipt.goal} sellos</p>
    <button type="button" autoFocus onClick={() => dialog.current?.close()} className="mt-5 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">Continuar</button>
  </dialog>;
}
