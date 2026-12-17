'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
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
  return (
    <dialog ref={dialogRef} onClose={() => setResult(null)} aria-labelledby="card-result-title"
      aria-describedby="card-result-description"
      className="m-auto w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-[28px] border border-neutral-200/80 bg-white p-0 text-neutral-950 shadow-[0_24px_80px_rgba(0,0,0,0.22)] backdrop:bg-neutral-950/65 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white">
      <div aria-hidden="true" className="h-1.5 bg-gradient-to-r from-red-800 via-red-600 to-orange-400" />
      <div className="p-6 sm:p-7">
      <div className="flex items-center gap-3.5">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300">
          <Check className="h-7 w-7" strokeWidth={2.5} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-red-700 dark:text-red-400">Pago aprobado</p>
          <h2 id="card-result-title" className="mt-1 text-xl font-black tracking-tight">Pago confirmado</h2>
        </div>
      </div>
      <p id="card-result-description" className="mt-5 text-sm leading-6 text-neutral-600 dark:text-zinc-300">
        {result === 'ORDER_CREATED'
          ? 'Tu pago fue aprobado y tu pedido está disponible en Mis pedidos.'
          : 'Tu pago fue aprobado. Estamos terminando de registrar tu pedido; consulta Mis pedidos en unos momentos.'}
      </p>
      <button type="button" autoFocus onClick={() => dialogRef.current?.close()}
        className="mt-6 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white shadow-[0_8px_20px_-10px_rgba(185,28,28,0.7)] transition-colors hover:bg-red-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-200 dark:focus-visible:ring-red-900">
        Aceptar
      </button>
      <Link href="/cuenta#pedidos" className="mt-2 flex min-h-11 w-full items-center justify-center rounded-2xl text-sm font-semibold text-neutral-600 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-neutral-300 dark:text-zinc-300">
        Ver mis pedidos
      </Link>
      </div>
    </dialog>
  );
}
