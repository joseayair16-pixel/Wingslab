'use client';
import { useEffect, useRef } from 'react';

export type CartRecoveryPrompt = { mode: 'recover' | 'unsafe' | 'error'; message?: string } | null;
export default function CartRecoveryModal({ prompt, busy, onRecover, onContinue, onRetry }: {
  prompt: CartRecoveryPrompt; busy: boolean; onRecover: () => void; onContinue: () => void; onRetry: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (prompt && !element.open) element.showModal();
    if (!prompt && element.open) element.close();
  }, [prompt]);
  return <dialog ref={dialog} onCancel={event => event.preventDefault()} aria-labelledby="cart-recovery-title" aria-describedby="cart-recovery-description" className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-white p-6 text-neutral-900 shadow-xl backdrop:bg-black/60 dark:bg-zinc-900 dark:text-white">
    <h2 id="cart-recovery-title" className="text-lg font-bold">Carrito guardado anteriormente</h2>
    <p id="cart-recovery-description" className="mt-3 text-sm leading-relaxed">
      {prompt?.mode === 'recover' ? 'Encontramos un carrito anterior de visitante o de tu cuenta en este dispositivo. Puedes recuperar una copia sin borrar el original.' : prompt?.mode === 'unsafe' ? 'Encontramos datos anteriores, pero no podemos recuperarlos automáticamente sin arriesgar una restauración duplicada. La copia anterior permanece intacta.' : prompt?.message || 'No se pudo comprobar el carrito guardado.'}
    </p>
    {prompt?.mode !== 'error' && <p className="mt-3 text-sm leading-relaxed">Cierra las pestañas antiguas antes de continuar. Las versiones anteriores usan otro carrito: sus cambios posteriores no se sincronizarán ni se recuperarán automáticamente.</p>}
    <div className="mt-5 space-y-2">
      {prompt?.mode === 'recover' && <button type="button" disabled={busy} onClick={onRecover} className="w-full rounded-xl bg-red-600 px-4 py-3 font-bold text-white disabled:opacity-50">Recuperar carrito</button>}
      {prompt?.mode === 'error' ? <button type="button" disabled={busy} onClick={onRetry} className="w-full rounded-xl bg-red-600 px-4 py-3 font-bold text-white disabled:opacity-50">Reintentar</button> : <button type="button" disabled={busy} onClick={onContinue} className="w-full rounded-xl border border-neutral-300 px-4 py-3 font-semibold disabled:opacity-50">Continuar sin recuperar</button>}
      {prompt?.mode === 'recover' && <p className="text-xs text-neutral-500">Si continúas sin recuperar, no se importará automáticamente más adelante.</p>}
    </div>
  </dialog>;
}
