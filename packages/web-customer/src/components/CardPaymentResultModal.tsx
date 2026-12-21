'use client';

import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { takeCardPaymentResult, type ConfirmedCardPayment } from '../lib/card-payment-result';

export default function CardPaymentResultModal() {
  const [result, setResult] = useState<ConfirmedCardPayment | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const sync = () => {
      const next = takeCardPaymentResult();
      if (next) setResult(next);
    };
    sync();
    window.addEventListener('wl:card-payment-result', sync);
    return () => window.removeEventListener('wl:card-payment-result', sync);
  }, []);

  useEffect(() => {
    if (result && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, [result]);

  if (!result) return null;

  const handleAccept = () => {
    dialogRef.current?.close();
    setResult(null);
    if (window.location.pathname !== '/') {
      try { window.sessionStorage.setItem('wl:focus-active-order', '1'); } catch { /* noop */ }
      window.location.assign('/');
      return;
    }
    window.dispatchEvent(new Event('wl:focus-active-order'));
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={() => setResult(null)}
      aria-labelledby="card-result-title"
      aria-describedby="card-result-description"
      className="m-auto w-[calc(100%-2rem)] max-w-[380px] overflow-hidden rounded-[28px] border border-black/5 bg-white p-0 text-neutral-950 shadow-[0_24px_80px_rgba(0,0,0,0.22)] backdrop:bg-neutral-950/65 backdrop:backdrop-blur-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
    >
      <div className="p-6 text-center sm:p-7">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-[22px] bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900/50">
          <Check className="h-8 w-8" strokeWidth={2.5} aria-hidden="true" />
        </span>
        <h2 id="card-result-title" className="mt-4 text-2xl font-black tracking-[-0.03em]">
          Pago confirmado
        </h2>
        <p id="card-result-description" className="mx-auto mt-2 max-w-[17rem] text-sm leading-relaxed text-neutral-500 dark:text-zinc-400">
          {result === 'ORDER_CREATED'
            ? 'Tu pedido ya está registrado. Te llevamos al inicio para que sigas su estado.'
            : 'Tu pago fue aprobado. Te llevamos al inicio para que sigas tu pedido.'}
        </p>
        <button
          type="button"
          autoFocus
          onClick={handleAccept}
          className="mt-6 min-h-12 w-full rounded-2xl bg-[#bb0a0e] px-4 text-sm font-bold text-white shadow-[0_8px_20px_-8px_rgba(187,10,14,0.65)] transition hover:bg-[#94070b] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-200 active:scale-[0.98] dark:bg-red-700 dark:hover:bg-red-800 dark:focus-visible:ring-red-900"
        >
          Aceptar
        </button>
      </div>
    </dialog>
  );
}
