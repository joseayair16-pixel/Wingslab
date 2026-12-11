'use client';

import { useEffect, useRef } from 'react';
import { formatCurrency } from '@sadel/shared';
import type { CartSnapshot } from '../store/cartStore';

export type CartOwnerConflict = {
  current: CartSnapshot;
  target: CartSnapshot;
  owner: string;
};

type Props = {
  conflict: CartOwnerConflict | null;
  onChoose: (choice: 'current' | 'target') => void;
};

function toMoney(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function summarize(snapshot: CartSnapshot) {
  return snapshot.items.reduce(
    (summary, item) => {
      const options = (item.selectedOptions || []).reduce((sum, option) => sum + toMoney(option.price), 0);
      return {
        count: summary.count + Math.max(0, item.quantity),
        total: summary.total + (toMoney(item.price) + options) * Math.max(0, item.quantity),
      };
    },
    { count: 0, total: 0 },
  );
}

/**
 * Decide explícitamente qué carrito conservar al iniciar sesión. Nunca se
 * combinan productos: elegir uno descarta el otro.
 */
export default function CartOwnerConflictModal({ conflict, onChoose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (conflict && !element.open) element.showModal();
    else if (!conflict && element.open) element.close();
  }, [conflict]);

  if (!conflict) return null;

  const visitor = summarize(conflict.current);
  const account = summarize(conflict.target);
  const buttonClass =
    'w-full rounded-2xl border px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900';

  return (
    <dialog
      ref={dialog}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[28px] border-0 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-zinc-900 dark:text-white"
      aria-labelledby="wl-cart-owner-title"
      aria-describedby="wl-cart-owner-body"
      onCancel={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <div className="px-6 pb-2 pt-6">
        <h2 id="wl-cart-owner-title" className="text-lg font-black tracking-[-0.02em]">
          Elige qué carrito conservar
        </h2>
        <p id="wl-cart-owner-body" className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          Hay productos en el carrito de visitante y en el de tu cuenta. Elige uno para continuar; el otro se descartará. No se combinan.
        </p>
      </div>

      <div className="space-y-3 px-6 pb-6 pt-3">
        <button type="button" className={`${buttonClass} border-red-200 bg-red-50/60 hover:bg-red-50 dark:border-red-900/50 dark:bg-red-950/30 dark:hover:bg-red-950/50`} onClick={() => onChoose('current')}>
          <span className="block text-sm font-bold">Carrito de visitante</span>
          <span className="mt-0.5 block text-xs text-neutral-600 dark:text-neutral-300">
            {visitor.count} {visitor.count === 1 ? 'producto' : 'productos'} · {formatCurrency(visitor.total)}
          </span>
          <span className="mt-1 block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Agregado en este dispositivo antes de iniciar sesión.</span>
        </button>

        <button type="button" className={`${buttonClass} border-neutral-200 bg-white hover:bg-neutral-50 dark:border-zinc-700 dark:bg-zinc-800/60 dark:hover:bg-zinc-800`} onClick={() => onChoose('target')}>
          <span className="block text-sm font-bold">Carrito de mi cuenta</span>
          <span className="mt-0.5 block text-xs text-neutral-600 dark:text-neutral-300">
            {account.count} {account.count === 1 ? 'producto' : 'productos'} · {formatCurrency(account.total)}
          </span>
          <span className="mt-1 block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Guardado en este dispositivo con tu cuenta.</span>
        </button>

        <p className="pt-1 text-center text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          Debes elegir una opción para continuar comprando.
        </p>
      </div>
    </dialog>
  );
}
